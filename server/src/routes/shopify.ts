import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../auth/middleware';
import { requirePerm, requirePermOrClient } from '../authz/permissions';
import { clientWhere, type Scope } from '../authz/scope';
import { prisma } from '../db';
import { ShopifyApiError } from '../integrations/shopify/admin';
import { ctxOf } from '../lib/context';
import { ApiError, Errors } from '../lib/errors';
import { resolveRange } from '../lib/dates';
import { asyncHandler, idParam, parse, qs } from '../lib/http';
import { audit } from '../services/audit';
import * as shopify from '../services/shopify';

export const shopifyRouter = Router();
shopifyRouter.use(authenticate);

const DAY = 86_400_000;
const toApi = (err: unknown) => (err instanceof ShopifyApiError ? new ApiError(err.isAuth || err.status === 400 || err.status === 404 ? 400 : 502, err.isAuth ? 'SHOPIFY_AUTH' : 'SHOPIFY_ERROR', err.message) : err);
const wrap = <T>(p: Promise<T>) => p.catch((e) => Promise.reject(toApi(e)));

async function assertClientVisible(scope: Scope, clientId: string) {
  const c = await prisma.client.findFirst({ where: { AND: [clientWhere(scope), { id: clientId }] }, select: { id: true } });
  if (!c) throw Errors.notFound();
}

// ── stores per client (staff) ──

shopifyRouter.get(
  '/stores',
  requirePerm('shopify.view'),
  asyncHandler(async (req, res) => {
    const clients = await prisma.client.findMany({
      where: { AND: [clientWhere(req.scope!), { status: { not: 'ARCHIVED' } }] },
      orderBy: { companyName: 'asc' },
      select: { id: true, companyName: true, shopifyStore: true },
      take: 500,
    });
    res.json({ items: clients.map((c) => ({ clientId: c.id, companyName: c.companyName, store: shopify.publicStore(c.shopifyStore) })) });
  }),
);

const secret = z.string().trim().min(10).max(500);
const connectSchema = z.union([
  z.object({ shopDomain: z.string().trim().min(2).max(200), accessToken: secret }).strict(),
  z.object({ shopDomain: z.string().trim().min(2).max(200), appClientId: z.string().trim().min(10).max(200), appClientSecret: secret }).strict(),
]);

shopifyRouter.put(
  '/stores/:clientId',
  requirePerm('shopify.manage'),
  asyncHandler(async (req, res) => {
    const clientId = idParam(req, 'clientId');
    await assertClientVisible(req.scope!, clientId);
    const body = parse(connectSchema, req.body);
    const ctx = ctxOf(req);
    const store = await wrap(shopify.connectStore(clientId, body, ctx.user.id));
    await audit(ctx, 'SHOPIFY_CONNECTED', 'client', clientId, { shop: store.shopDomain, method: store.authType }, { clientId });
    // first sync right away so the dashboard is not empty (errors are stored on the store and shown in the UI)
    const sync = await shopify.syncStore(clientId).catch((e) => ({ clientId, errors: [(e as Error).message] }));
    const fresh = await prisma.shopifyStore.findUnique({ where: { clientId } });
    res.json({ item: shopify.publicStore(fresh), sync });
  }),
);

shopifyRouter.delete(
  '/stores/:clientId',
  requirePerm('shopify.manage'),
  asyncHandler(async (req, res) => {
    const clientId = idParam(req, 'clientId');
    await assertClientVisible(req.scope!, clientId);
    await shopify.disconnectStore(clientId);
    await audit(ctxOf(req), 'SHOPIFY_DISCONNECTED', 'client', clientId, undefined, { clientId });
    res.json({ ok: true });
  }),
);

shopifyRouter.post(
  '/sync',
  requirePerm('shopify.manage'),
  asyncHandler(async (req, res) => {
    const body = parse(z.object({ clientId: z.string().min(1), days: z.number().int().min(1).max(60).optional() }).strict(), req.body ?? {});
    await assertClientVisible(req.scope!, body.clientId);
    res.json({ item: await wrap(shopify.syncStore(body.clientId, { days: body.days })) });
  }),
);

// ── overview (staff: their clients; CLIENT users: their own store) ──

type Totals = { orders: number; revenue: number; discounts: number; refunds: number; itemsSold: number; cancelled: number };
const sumDays = (rows: Totals[]): Totals & { netRevenue: number; aov: number } => {
  const t = rows.reduce<Totals>((a, r) => ({ orders: a.orders + r.orders, revenue: a.revenue + r.revenue, discounts: a.discounts + r.discounts, refunds: a.refunds + r.refunds, itemsSold: a.itemsSold + r.itemsSold, cancelled: a.cancelled + r.cancelled }),
    { orders: 0, revenue: 0, discounts: 0, refunds: 0, itemsSold: 0, cancelled: 0 });
  return { ...t, netRevenue: t.revenue - t.refunds, aov: t.orders ? t.revenue / t.orders : 0 };
};

shopifyRouter.get(
  '/overview',
  requirePermOrClient('shopify.view'),
  asyncHandler(async (req, res) => {
    const scope = req.scope!;
    const clientId = scope.role === 'CLIENT' ? scope.clientId! : qs(req.query, 'clientId');
    if (clientId) await assertClientVisible(scope, clientId);
    const clientFilter: { clientId?: string | { in: string[] } } =
      clientId ? { clientId } : scope.role === 'ADMIN' ? {} : { clientId: { in: scope.visibleClientIds } };

    const stores = await prisma.shopifyStore.findMany({ where: clientFilter, select: { clientId: true, shopName: true, currency: true, timezone: true, lastSyncAt: true, lastSyncError: true, client: { select: { companyName: true } } } });
    // "today" in the store's time zone when there is one store, else UTC
    const tz = stores.length === 1 ? stores[0].timezone : null;
    const range = resolveRange({ from: qs(req.query, 'from'), to: qs(req.query, 'to'), days: qs(req.query, 'days'), ago: qs(req.query, 'ago') }, new Date(`${shopify.storeDay(new Date(), tz)}T12:00:00.000Z`));
    if (!range) throw Errors.validation({ from: 'invalid_range' });
    const { from, to, days, prevFrom } = range;

    const [current, previous, products, orders, metaLinks] = await Promise.all([
      prisma.shopifyDaily.findMany({ where: { ...clientFilter, date: { gte: from, lte: to } }, orderBy: { date: 'asc' } }),
      prisma.shopifyDaily.findMany({ where: { ...clientFilter, date: { gte: prevFrom, lt: from } } }),
      prisma.shopifyProductDaily.groupBy({ by: ['title'], where: { ...clientFilter, date: { gte: from, lte: to } }, _sum: { quantity: true, revenue: true }, orderBy: { _sum: { revenue: 'desc' } }, take: 8 }),
      prisma.shopifyOrder.findMany({ where: clientFilter, orderBy: { placedAt: 'desc' }, take: 8, include: { client: { select: { companyName: true } } } }),
      prisma.metaLink.findMany({ where: { clientId: { in: stores.map((s) => s.clientId) } }, select: { clientId: true, currency: true } }),
    ]);

    // Blended ROAS = store sales / Meta ad spend, only for clients whose ad account bills in the store's currency
    // (EGP sales over USD spend would be a meaningless number).
    const adCurrency = new Map(metaLinks.map((l) => [l.clientId, l.currency?.toUpperCase() ?? null]));
    const sameCurrency = stores.filter((s) => s.currency && adCurrency.get(s.clientId) === s.currency.toUpperCase()).map((s) => s.clientId);
    const currencyMismatch = stores.some((s) => { const c = adCurrency.get(s.clientId); return !!c && !!s.currency && c !== s.currency.toUpperCase(); });
    const spendAgg = sameCurrency.length
      ? await prisma.report.aggregate({ where: { clientId: { in: sameCurrency }, campaign: { platform: 'META' }, date: { gte: from, lte: to } }, _sum: { spend: true } })
      : { _sum: { spend: 0 } };
    const matchedRevenue = current.filter((r) => sameCurrency.includes(r.clientId)).reduce((n, r) => n + r.revenue, 0);

    const byDay = new Map<string, { date: string; revenue: number; orders: number }>();
    for (let i = 0; i < days; i++) {
      const date = new Date(from.getTime() + i * DAY).toISOString().slice(0, 10);
      byDay.set(date, { date, revenue: 0, orders: 0 });
    }
    for (const r of current) {
      const d = byDay.get(r.date.toISOString().slice(0, 10));
      if (d) { d.revenue += r.revenue; d.orders += r.orders; }
    }
    const totals = sumDays(current);
    const spend = spendAgg._sum.spend ?? 0;
    const currencies = [...new Set(stores.map((s) => s.currency).filter((c): c is string => !!c))];
    const isClient = scope.role === 'CLIENT';

    res.json({
      range: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), days },
      currency: currencies.length === 1 ? currencies[0] : null,
      mixedCurrencies: currencies.length > 1,
      totals,
      previous: sumDays(previous),
      series: [...byDay.values()].map((d) => ({ ...d, revenue: Math.round(d.revenue * 100) / 100 })),
      topProducts: products.map((p) => ({ title: p.title, quantity: p._sum.quantity ?? 0, revenue: p._sum.revenue ?? 0 })),
      recentOrders: orders.map((o) => ({
        id: o.id, name: o.name, placedAt: o.placedAt, total: o.total, refunded: o.refunded, items: o.items, financialStatus: o.financialStatus, cancelled: o.cancelled,
        client: isClient ? undefined : o.client.companyName,
      })),
      ads: { metaSpend: spend, blendedRoas: spend > 0 ? matchedRevenue / spend : null, currencyMismatch },
      stores: stores.map((s) => ({
        clientId: s.clientId, client: isClient ? undefined : s.client.companyName, shopName: s.shopName, currency: s.currency, lastSyncAt: s.lastSyncAt,
        // CLIENT users never see internal error text
        hasError: !!s.lastSyncError, error: isClient ? undefined : s.lastSyncError,
      })),
    });
  }),
);
