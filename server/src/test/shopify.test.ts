import { defaultPermissionsFor } from '../../../shared/src/permissions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { normalizeShopDomain, setShopifyFetch } from '../integrations/shopify/admin';
import { open } from '../lib/secretBox';
import { runScheduledShopifySync, storeDay } from '../services/shopify';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

const TOKEN = 'shpat_permanent_token_1234567890';
const CC_TOKEN = 'shpat_from_client_credentials_abc';
const TZ = 'Africa/Cairo';
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const money = (amount: number) => ({ shopMoney: { amount: String(amount) } });

const order = (id: number, createdAt: string, total: number, extra: Record<string, unknown> = {}) => ({
  id: `gid://shopify/Order/${id}`, name: `#${1000 + id}`, createdAt, cancelledAt: null, test: false, displayFinancialStatus: 'PAID',
  subtotalLineItemsQuantity: 1, totalPriceSet: money(total), totalDiscountsSet: money(0), totalRefundedSet: money(0),
  lineItems: { nodes: [{ title: 'Mug', quantity: 1, discountedTotalSet: money(total) }] }, ...extra,
});
// page 1 and page 2 of the orders list (newest first)
const PAGE1 = [
  order(1, hoursAgo(0.1), 100, { subtotalLineItemsQuantity: 2, totalDiscountsSet: money(10), lineItems: { nodes: [{ title: 'Shirt', quantity: 2, discountedTotalSet: money(90) }] } }),
  order(2, hoursAgo(0.2), 999, { cancelledAt: hoursAgo(0.1) }), // cancelled: counted apart, not revenue
];
const PAGE2 = [
  order(3, hoursAgo(30), 50, { totalRefundedSet: money(20), displayFinancialStatus: 'PARTIALLY_REFUNDED' }),
  order(4, hoursAgo(30), 77, { test: true }), // a test order: never counted
];

const seen: { url: string; token?: string | null; body: any }[] = [];
function fakeShopify(url: string, init: RequestInit): { status: number; body: unknown } {
  const u = new URL(url);
  const body = init.body ? JSON.parse(String(init.body)) : {};
  const token = new Headers(init.headers).get('x-shopify-access-token');
  seen.push({ url, token, body });
  if (u.host !== 'alpha.myshopify.com') return { status: 404, body: { errors: 'Not Found' } };
  if (u.pathname === '/admin/oauth/access_token') {
    if (body.client_id === 'app-client-id-123' && body.client_secret === 'app-secret-value-xyz' && body.grant_type === 'client_credentials')
      return { status: 200, body: { access_token: CC_TOKEN, scope: 'read_orders', expires_in: 86399 } };
    return { status: 400, body: { error: 'invalid_client', error_description: 'Client authentication failed' } };
  }
  if (!/^\/admin\/api\/[\d-]+\/graphql\.json$/.test(u.pathname)) return { status: 404, body: {} };
  if (token !== TOKEN && token !== CC_TOKEN) return { status: 401, body: { errors: '[API] Invalid API key or access token' } };
  const cost = { cost: { throttleStatus: { currentlyAvailable: 1900 } } };
  if (body.query.includes('shop {')) return { status: 200, body: { data: { shop: { name: 'Alpha Store', currencyCode: 'EGP', ianaTimezone: TZ, myshopifyDomain: 'alpha.myshopify.com' }, orders: { nodes: [] } }, extensions: cost } };
  if (body.query.includes('query Orders')) {
    expect(body.variables.q).toMatch(/^created_at:>=\d{4}-\d{2}-\d{2} test:false$/);
    const second = body.variables.cursor === 'c1';
    return { status: 200, body: { data: { orders: { pageInfo: { hasNextPage: !second, endCursor: second ? null : 'c1' }, nodes: second ? PAGE2 : PAGE1 } }, extensions: cost } };
  }
  return { status: 200, body: { errors: [{ message: 'unknown query' }] } };
}

let w: World;
let admin: Agent, teamA: Agent, teamB: Agent, alice: Agent, bob: Agent;

beforeAll(async () => {
  setShopifyFetch(async (input, init) => {
    const r = fakeShopify(String(input), init ?? {});
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  });
  w = await buildWorld();
  [admin, teamA, teamB, alice, bob] = await Promise.all(['admin@t.test', 'teama@t.test', 'teamb@t.test', 'alice@alpha.test', 'bob@beta.test'].map((e) => loginAs(e)));
  // Meta ad spend for client A today, for blended ROAS
  await prisma.report.create({ data: { clientId: w.clientA.id, campaignId: w.campA1.id, date: new Date(`${storeDay(new Date(), TZ)}T00:00:00.000Z`), spend: 50 } });
  await prisma.metaLink.create({ data: { clientId: w.clientA.id, adAccountId: 'act_1', currency: 'EGP' } });
});
afterAll(() => setShopifyFetch(null));

describe('shopify', () => {
  it('accepts only myshopify.com store addresses', () => {
    expect(normalizeShopDomain('Alpha')).toBe('alpha.myshopify.com');
    expect(normalizeShopDomain('https://alpha.myshopify.com/admin/orders')).toBe('alpha.myshopify.com');
    expect(normalizeShopDomain('evil.com')).toBeNull();
    expect(normalizeShopDomain('alpha.myshopify.com.evil.com')).toBeNull();
    expect(normalizeShopDomain('http://127.0.0.1')).toBeNull();
  });

  it('only people with shopify.manage can connect, and only their own clients', async () => {
    expect((await teamA.put(`/api/shopify/stores/${w.clientA.id}`).send({ shopDomain: 'alpha', accessToken: TOKEN })).status).toBe(403);
    expect((await alice.put(`/api/shopify/stores/${w.clientA.id}`).send({ shopDomain: 'alpha', accessToken: TOKEN })).status).toBe(403);
    expect((await alice.get('/api/shopify/stores')).status).toBe(403);
  });

  it('web developers and operations may see and connect the stores they work on', () => {
    for (const j of ['WEB_DEVELOPER', 'OPERATIONS_MANAGER'] as const) expect(defaultPermissionsFor(j)).toEqual(expect.arrayContaining(['shopify.view', 'shopify.manage']));
    expect(defaultPermissionsFor('DESIGNER')).not.toContain('shopify.view');
  });

  it('rejects wrong credentials and stores nothing', async () => {
    const bad = await admin.put(`/api/shopify/stores/${w.clientA.id}`).send({ shopDomain: 'alpha', accessToken: 'shpat_wrong_token_000000' });
    expect(bad.status).toBe(400);
    expect(bad.body.error?.code ?? bad.body.code).toBe('SHOPIFY_AUTH');
    const badApp = await admin.put(`/api/shopify/stores/${w.clientA.id}`).send({ shopDomain: 'alpha', appClientId: 'app-client-id-123', appClientSecret: 'not-the-secret-000' });
    expect(badApp.status).toBe(400);
    expect((await admin.put(`/api/shopify/stores/${w.clientA.id}`).send({ shopDomain: 'evil.com', accessToken: TOKEN })).status).toBe(400);
    expect(await prisma.shopifyStore.count()).toBe(0);
  });

  it('connects with a permanent token, keeps it encrypted and syncs right away', async () => {
    const res = await admin.put(`/api/shopify/stores/${w.clientA.id}`).send({ shopDomain: 'https://alpha.myshopify.com/admin', accessToken: TOKEN });
    expect(res.status).toBe(200);
    expect(res.body.item).toMatchObject({ shopDomain: 'alpha.myshopify.com', shopName: 'Alpha Store', currency: 'EGP', timezone: TZ, authType: 'token', secretHint: TOKEN.slice(-4), lastSyncError: null });
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    expect(res.body.sync).toMatchObject({ orders: 3, errors: [] });

    const row = await prisma.shopifyStore.findUniqueOrThrow({ where: { clientId: w.clientA.id } });
    expect(row.secretEnc).not.toContain(TOKEN);
    expect(open(row.secretEnc)).toBe(TOKEN);
    // test orders never stored
    expect(await prisma.shopifyOrder.count({ where: { clientId: w.clientA.id } })).toBe(3);
  });

  it('the overview adds up revenue, products, refunds and blended ROAS', async () => {
    const res = await admin.get(`/api/shopify/overview?clientId=${w.clientA.id}&days=7`);
    expect(res.status).toBe(200);
    const b = res.body;
    expect(b.currency).toBe('EGP');
    expect(b.totals).toMatchObject({ orders: 2, revenue: 150, discounts: 10, refunds: 20, itemsSold: 3, cancelled: 1, netRevenue: 130, aov: 75 });
    expect(b.series).toHaveLength(7);
    expect(b.series.reduce((s: number, d: any) => s + d.revenue, 0)).toBe(150);
    expect(b.topProducts[0]).toMatchObject({ title: 'Shirt', quantity: 2, revenue: 90 });
    expect(b.recentOrders.map((o: any) => o.name)).toEqual(['#1001', '#1002', '#1003']);
    expect(b.ads).toEqual({ metaSpend: 50, blendedRoas: 3, currencyMismatch: false });
    // an ad account billed in another currency: no ROAS rather than a wrong one
    await prisma.metaLink.update({ where: { clientId: w.clientA.id }, data: { currency: 'USD' } });
    expect((await admin.get(`/api/shopify/overview?clientId=${w.clientA.id}&days=7`)).body.ads).toEqual({ metaSpend: 0, blendedRoas: null, currencyMismatch: true });
    await prisma.metaLink.update({ where: { clientId: w.clientA.id }, data: { currency: 'EGP' } });
    expect(b.stores[0]).toMatchObject({ client: 'Alpha Co', shopName: 'Alpha Store', hasError: false });

    // a second sync rebuilds the same days instead of adding them twice
    expect((await admin.post('/api/shopify/sync').send({ clientId: w.clientA.id })).status).toBe(200);
    expect((await admin.get(`/api/shopify/overview?clientId=${w.clientA.id}&days=7`)).body.totals.revenue).toBe(150);
  });

  it('each client sees only their own store; team members only their clients', async () => {
    const mine = await alice.get('/api/shopify/overview');
    expect(mine.status).toBe(200);
    expect(mine.body.totals.revenue).toBe(150);
    expect(mine.body.stores[0].client).toBeUndefined();
    expect(mine.body.stores[0].error).toBeUndefined();
    expect(mine.body.recentOrders[0].client).toBeUndefined();
    // a client cannot ask for another client's numbers
    const other = await bob.get(`/api/shopify/overview?clientId=${w.clientA.id}`);
    expect(other.body.totals.revenue).toBe(0);
    expect(other.body.stores).toEqual([]);

    expect((await teamA.get(`/api/shopify/overview?clientId=${w.clientA.id}`)).body.totals.revenue).toBe(150);
    expect((await teamB.get(`/api/shopify/overview?clientId=${w.clientA.id}`)).status).toBe(404);
    expect((await teamB.get('/api/shopify/overview')).body.totals.revenue).toBe(0);
    const list = (await teamB.get('/api/shopify/stores')).body.items;
    expect(list.map((i: any) => i.clientId)).toEqual([w.clientB.id]);
    expect((await teamB.post('/api/shopify/sync').send({ clientId: w.clientA.id })).status).toBe(403);
  });

  it('connects with an app Client ID and secret and gets a fresh token when the old one runs out', async () => {
    const res = await admin.put(`/api/shopify/stores/${w.clientA.id}`).send({ shopDomain: 'alpha', appClientId: 'app-client-id-123', appClientSecret: 'app-secret-value-xyz' });
    expect(res.status).toBe(200);
    expect(res.body.item.authType).toBe('client_credentials');
    expect(JSON.stringify(res.body)).not.toContain('app-secret-value-xyz');

    await prisma.shopifyStore.update({ where: { clientId: w.clientA.id }, data: { tokenExpiresAt: new Date(Date.now() - 1000), lastSyncAt: new Date(Date.now() - 24 * 3_600_000) } });
    seen.length = 0;
    const results = await runScheduledShopifySync();
    expect(results).toEqual([expect.objectContaining({ clientId: w.clientA.id, orders: 3, errors: [] })]);
    expect(seen[0].url).toContain('/admin/oauth/access_token');
    expect(seen.slice(1).every((c) => c.token === CC_TOKEN)).toBe(true);
  });

  it('a revoked token is reported on the store; disconnecting removes the data', async () => {
    await admin.put(`/api/shopify/stores/${w.clientA.id}`).send({ shopDomain: 'alpha', accessToken: TOKEN });
    const { seal } = await import('../lib/secretBox');
    await prisma.shopifyStore.update({ where: { clientId: w.clientA.id }, data: { secretEnc: seal('shpat_revoked_000000000') } });
    const sync = await admin.post('/api/shopify/sync').send({ clientId: w.clientA.id });
    expect(sync.body.item.errors[0]).toMatch(/refused the access token/);
    const ov = (await admin.get(`/api/shopify/overview?clientId=${w.clientA.id}`)).body;
    expect(ov.stores[0]).toMatchObject({ hasError: true });
    const own = (await alice.get('/api/shopify/overview')).body.stores[0];
    expect(own.hasError).toBe(true);
    expect(own).not.toHaveProperty('error');

    expect((await admin.delete(`/api/shopify/stores/${w.clientA.id}`)).status).toBe(200);
    expect(await prisma.shopifyStore.count()).toBe(0);
    expect(await prisma.shopifyDaily.count()).toBe(0);
    expect(await prisma.shopifyOrder.count()).toBe(0);
    const actions = (await prisma.auditLog.findMany({ where: { action: { startsWith: 'SHOPIFY_' } }, select: { action: true } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['SHOPIFY_CONNECTED', 'SHOPIFY_SYNCED', 'SHOPIFY_DISCONNECTED']));
  });
});
