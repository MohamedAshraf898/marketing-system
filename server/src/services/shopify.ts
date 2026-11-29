// Shopify: each client can connect their own store. A scheduled job then pulls, with no manual entry:
//   - daily sales            -> ShopifyDaily rows (orders, revenue, discounts, refunds, items, cancelled)
//   - sales per product      -> ShopifyProductDaily rows (for "top products")
//   - recent orders          -> ShopifyOrder rows (order number, total, status; no customer details are read)
// Only the read_orders scope is needed. Every sync rebuilds the days it read, so running it twice changes nothing.
import type { Prisma } from '@prisma/client';
import { config } from '../config';
import { prisma } from '../db';
import { adminGraphql, clientCredentialsToken, normalizeShopDomain, ShopifyApiError } from '../integrations/shopify/admin';
import { open, seal } from '../lib/secretBox';
import { audit } from './audit';

const DAY = 86_400_000;
const SYSTEM = { ip: null, user: null } as const;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const money = (set: any) => num(set?.shopMoney?.amount);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The calendar day ("2026-11-29") of an instant in the store's time zone (UTC when the zone is unknown). */
export function storeDay(at: Date | string, timeZone?: string | null): string {
  const d = typeof at === 'string' ? new Date(at) : at;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}
const asDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const addDays = (day: string, n: number) => new Date(asDate(day).getTime() + n * DAY).toISOString().slice(0, 10);

// ───────────────────────── connection ─────────────────────────

export type ConnectInput =
  | { shopDomain: string; accessToken: string }
  | { shopDomain: string; appClientId: string; appClientSecret: string };

const SHOP_QUERY = `{ shop { name currencyCode ianaTimezone myshopifyDomain } orders(first: 1) { nodes { id } } }`;

/** Checks the credentials with Shopify (store details + order access), then stores them encrypted and returns the row. */
export async function connectStore(clientId: string, input: ConnectInput, userId: string) {
  const shop = normalizeShopDomain(input.shopDomain);
  if (!shop) throw new ShopifyApiError('Enter the store address, for example brand.myshopify.com.', 400);

  let token: string;
  let scopes: string | null = null;
  let cached: { tokenEnc: string; tokenExpiresAt: Date } | null = null;
  if ('accessToken' in input) {
    token = input.accessToken.trim();
  } else {
    const t = await clientCredentialsToken(shop, input.appClientId.trim(), input.appClientSecret.trim());
    token = t.token;
    scopes = t.scopes || null;
    cached = { tokenEnc: seal(t.token), tokenExpiresAt: t.expiresAt };
  }
  const data = await adminGraphql<{ shop: { name: string; currencyCode: string; ianaTimezone: string; myshopifyDomain: string } }>(shop, token, SHOP_QUERY);

  const secret = 'accessToken' in input ? input.accessToken.trim() : input.appClientSecret.trim();
  const row = {
    shopDomain: data.shop.myshopifyDomain || shop,
    shopName: data.shop.name,
    currency: data.shop.currencyCode,
    timezone: data.shop.ianaTimezone,
    authType: 'accessToken' in input ? 'token' : 'client_credentials',
    appClientId: 'accessToken' in input ? null : input.appClientId.trim(),
    secretEnc: seal(secret),
    secretHint: secret.slice(-4),
    tokenEnc: cached?.tokenEnc ?? null,
    tokenExpiresAt: cached?.tokenExpiresAt ?? null,
    scopes,
    connectedById: userId,
    lastSyncError: null,
  };
  return prisma.shopifyStore.upsert({ where: { clientId }, create: { clientId, ...row }, update: row });
}

/** Removes the connection and the numbers that came from it. */
export async function disconnectStore(clientId: string) {
  await prisma.$transaction([
    prisma.shopifyStore.deleteMany({ where: { clientId } }),
    prisma.shopifyDaily.deleteMany({ where: { clientId } }),
    prisma.shopifyProductDaily.deleteMany({ where: { clientId } }),
    prisma.shopifyOrder.deleteMany({ where: { clientId } }),
  ]);
}

type StoreRow = NonNullable<Awaited<ReturnType<typeof prisma.shopifyStore.findUnique>>>;

/** A token that works now: the permanent one, the cached one, or a fresh one from the client credentials grant. */
async function accessToken(store: StoreRow): Promise<string> {
  if (store.authType === 'token') return open(store.secretEnc);
  if (store.tokenEnc && store.tokenExpiresAt && store.tokenExpiresAt.getTime() > Date.now() + 10 * 60_000) return open(store.tokenEnc);
  const t = await clientCredentialsToken(store.shopDomain, store.appClientId ?? '', open(store.secretEnc));
  await prisma.shopifyStore.update({ where: { id: store.id }, data: { tokenEnc: seal(t.token), tokenExpiresAt: t.expiresAt, scopes: t.scopes || store.scopes } });
  return t.token;
}

/** What staff see about a connection (never a secret). */
export const publicStore = (s: StoreRow | null) =>
  s && {
    shopDomain: s.shopDomain, shopName: s.shopName, currency: s.currency, timezone: s.timezone, authType: s.authType,
    secretHint: s.secretHint, lastSyncAt: s.lastSyncAt, lastSyncError: s.lastSyncError, createdAt: s.createdAt,
  };

// ───────────────────────── sync ─────────────────────────

const ORDERS_QUERY = `query Orders($cursor: String, $q: String!) {
  orders(first: 40, after: $cursor, query: $q, sortKey: CREATED_AT, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt cancelledAt test displayFinancialStatus subtotalLineItemsQuantity
      totalPriceSet { shopMoney { amount } }
      totalDiscountsSet { shopMoney { amount } }
      totalRefundedSet { shopMoney { amount } }
      lineItems(first: 15) { nodes { title quantity discountedTotalSet { shopMoney { amount } } } }
    }
  }
}`;

export interface StoreSyncResult {
  clientId: string;
  orders?: number;
  days?: number;
  partial?: boolean;
  errors: string[];
}

export async function syncStore(clientId: string, opts: { days?: number; now?: Date } = {}): Promise<StoreSyncResult> {
  const store = await prisma.shopifyStore.findUnique({ where: { clientId } });
  if (!store) throw new ShopifyApiError('This client has no Shopify store connected yet.', 400);
  const r: StoreSyncResult = { clientId, errors: [] };
  try {
    const token = await accessToken(store);
    const tz = store.timezone;
    const today = storeDay(opts.now ?? new Date(), tz);
    const days = Math.max(1, opts.days ?? (store.lastSyncAt ? config.shopify.refreshDays : config.shopify.backfillDays));
    const firstDay = addDays(today, -(days - 1));
    // one extra UTC day on each side covers every time zone; orders outside the window are dropped below
    const q = `created_at:>=${addDays(firstDay, -1)} test:false`;

    const orders: any[] = [];
    let cursor: string | null = null;
    let truncated = false;
    for (;;) {
      const data: any = await adminGraphql(store.shopDomain, token, ORDERS_QUERY, { cursor, q });
      orders.push(...(data.orders?.nodes ?? []));
      if (!data.orders?.pageInfo?.hasNextPage) break;
      if (orders.length >= config.shopify.maxOrdersPerSync) { truncated = true; break; }
      cursor = data.orders.pageInfo.endCursor;
    }

    // newest first: when the limit cut the list, the oldest day read may be incomplete, so only rebuild the days after it
    let fromDay = firstDay;
    if (truncated && orders.length) {
      const oldest = storeDay(orders[orders.length - 1].createdAt, tz);
      fromDay = addDays(oldest, 1) > fromDay ? addDays(oldest, 1) : fromDay;
      r.partial = true;
      r.errors.push(`Only the newest ${orders.length} orders were read this time; days before ${fromDay} were left as they were.`);
    }

    const daily = new Map<string, { orders: number; revenue: number; discounts: number; refunds: number; itemsSold: number; cancelled: number }>();
    const products = new Map<string, { date: string; title: string; quantity: number; revenue: number }>();
    const orderRows: Prisma.ShopifyOrderCreateManyInput[] = [];
    for (const o of orders) {
      if (o.test) continue;
      const day = storeDay(o.createdAt, tz);
      if (day < fromDay || day > today) continue;
      const d = daily.get(day) ?? { orders: 0, revenue: 0, discounts: 0, refunds: 0, itemsSold: 0, cancelled: 0 };
      const cancelled = !!o.cancelledAt;
      if (cancelled) d.cancelled += 1;
      else {
        d.orders += 1;
        d.revenue += money(o.totalPriceSet);
        d.discounts += money(o.totalDiscountsSet);
        d.refunds += money(o.totalRefundedSet);
        d.itemsSold += num(o.subtotalLineItemsQuantity);
        for (const li of o.lineItems?.nodes ?? []) {
          const title = String(li.title ?? '—').slice(0, 200);
          const key = `${day}|${title}`;
          const p = products.get(key) ?? { date: day, title, quantity: 0, revenue: 0 };
          p.quantity += num(li.quantity);
          p.revenue += money(li.discountedTotalSet);
          products.set(key, p);
        }
      }
      daily.set(day, d);
      orderRows.push({
        clientId, externalId: String(o.id), name: String(o.name ?? ''), placedAt: new Date(o.createdAt), total: round2(money(o.totalPriceSet)),
        refunded: round2(money(o.totalRefundedSet)), items: num(o.subtotalLineItemsQuantity), financialStatus: o.displayFinancialStatus ?? null, cancelled,
      });
    }

    const window = { gte: asDate(fromDay), lte: asDate(today) };
    const placedFrom = new Date(asDate(fromDay).getTime() - DAY); // matches the query window; rebuilt below
    await prisma.$transaction([
      prisma.shopifyDaily.deleteMany({ where: { clientId, date: window } }),
      prisma.shopifyDaily.createMany({
        data: [...daily.entries()].map(([date, v]) => ({
          clientId, date: asDate(date), orders: v.orders, revenue: round2(v.revenue), discounts: round2(v.discounts), refunds: round2(v.refunds), itemsSold: v.itemsSold, cancelled: v.cancelled,
        })),
      }),
      prisma.shopifyProductDaily.deleteMany({ where: { clientId, date: window } }),
      prisma.shopifyProductDaily.createMany({ data: [...products.values()].map((p) => ({ clientId, date: asDate(p.date), title: p.title, quantity: p.quantity, revenue: round2(p.revenue) })) }),
      prisma.shopifyOrder.deleteMany({ where: { clientId, OR: [{ placedAt: { gte: placedFrom } }, { placedAt: { lt: new Date(Date.now() - 120 * DAY) } }] } }),
      prisma.shopifyOrder.createMany({ data: orderRows, skipDuplicates: true }),
    ]);
    r.orders = orderRows.length;
    r.days = daily.size;
  } catch (err) {
    r.errors.push((err as Error).message);
  }
  await prisma.shopifyStore.update({ where: { clientId }, data: { lastSyncAt: new Date(), lastSyncError: r.errors.length ? r.errors.join(' | ').slice(0, 1000) : null } });
  await audit(SYSTEM, 'SHOPIFY_SYNCED', 'client', clientId, { orders: r.orders, days: r.days, partial: r.partial, errors: r.errors.length }, { clientId });
  return r;
}

let running = false;

/** Scheduled run (hourly): the stores whose last sync is oldest, a few per run so a run stays inside the Worker's limits. */
export async function runScheduledShopifySync(now = new Date()): Promise<StoreSyncResult[]> {
  if (running) return [];
  running = true;
  try {
    const due = new Date(now.getTime() - config.shopify.minHoursBetweenSyncs * 3_600_000);
    const stores = await prisma.shopifyStore.findMany({
      where: { OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: due } }], client: { status: { notIn: ['ARCHIVED', 'CHURNED'] } } },
      orderBy: { lastSyncAt: { sort: 'asc', nulls: 'first' } },
      take: config.shopify.batch,
      select: { clientId: true },
    });
    const results: StoreSyncResult[] = [];
    for (const s of stores) results.push(await syncStore(s.clientId, { now }).catch((err) => ({ clientId: s.clientId, errors: [(err as Error).message] })));
    return results;
  } finally {
    running = false;
  }
}
