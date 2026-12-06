import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { computeProfit } from '../services/portal';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

// catalogPortal: business model on clients, the portal overview and the net profit calculator.

const day = (offset: number) => new Date(Date.UTC(2026, 2, 1 + offset)); // 2026-03-01 + offset
const RANGE = 'from=2026-03-01&to=2026-03-10';

let w: World;
let admin: Agent, teamA: Agent, teamB: Agent, alice: Agent, bob: Agent;

beforeAll(async () => {
  w = await buildWorld();
  // teamA may see profit; teamB is a plain team member
  await prisma.user.update({ where: { id: w.teamA.id }, data: { permissions: JSON.stringify(['clients.view', 'profit.view']) } });
  await prisma.user.update({ where: { id: w.teamB.id }, data: { permissions: JSON.stringify(['clients.view']) } });
  [admin, teamA, teamB, alice, bob] = await Promise.all(['admin@t.test', 'teama@t.test', 'teamb@t.test', 'alice@alpha.test', 'bob@beta.test'].map((e) => loginAs(e)));

  // client A: a store with 10 days of sales, Meta spend and social numbers
  await prisma.shopifyStore.create({ data: { clientId: w.clientA.id, shopDomain: 'alpha.myshopify.com', shopName: 'Alpha', currency: 'AED', timezone: 'UTC', authType: 'token', secretEnc: 'x', secretHint: '1234' } });
  for (let i = 0; i < 10; i++) {
    await prisma.shopifyDaily.create({ data: { clientId: w.clientA.id, date: day(i), orders: 2, revenue: 200, refunds: i === 0 ? 100 : 0 } });
    await prisma.report.create({ data: { clientId: w.clientA.id, campaignId: w.campA1.id, date: day(i), spend: 50, reach: 1000, impressions: 3000, clicks: 30, conversions: 2, conversionValue: 150 } });
  }
  await prisma.metaLink.create({ data: { clientId: w.clientA.id, adAccountId: 'act_1', currency: 'AED' } });
  await prisma.socialDaily.create({ data: { clientId: w.clientA.id, channel: 'INSTAGRAM', date: day(0), followers: 1000, reach: 500, views: 900, engagement: 40 } });
  await prisma.socialDaily.create({ data: { clientId: w.clientA.id, channel: 'INSTAGRAM', date: day(9), followers: 1120, reach: 700, views: 1100, engagement: 60 } });
});

describe('business model on clients', () => {
  it('is saved on create and update, validated, and shown to the client', async () => {
    const bad = await admin.patch(`/api/clients/${w.clientA.id}`).send({ businessModel: 'SHOP' });
    expect(bad.status).toBe(400);
    const up = await admin.patch(`/api/clients/${w.clientA.id}`).send({ businessModel: 'ECOMMERCE' });
    expect(up.status).toBe(200);
    expect(up.body.item.businessModel).toBe('ECOMMERCE');
    const created = await admin.post('/api/clients').send({ name: 'Lead Gen', companyName: 'Leads LLC', email: 'leads@l.test', businessModel: 'LEADS' });
    expect(created.status).toBe(201);
    expect(created.body.item.businessModel).toBe('LEADS');
    const own = await alice.get(`/api/clients/${w.clientA.id}`);
    expect(own.body.item.businessModel).toBe('ECOMMERCE');
    const me = await alice.get('/api/me');
    expect(me.body.user.client).toMatchObject({ businessModel: 'ECOMMERCE', hasShopify: true });
  });
});

describe('portal overview', () => {
  it('gives an e-commerce client their store chart and sales numbers', async () => {
    const r = await alice.get(`/api/portal/overview?${RANGE}`);
    expect(r.status).toBe(200);
    expect(r.body.model).toBe('ECOMMERCE');
    expect(r.body.shopify.series).toHaveLength(10);
    expect(r.body.shopify.totals).toMatchObject({ sales: 2000, orders: 20, aov: 100 });
    const k = Object.fromEntries(r.body.social.kpis.map((x: { key: string; value: number }) => [x.key, x.value]));
    expect(k).toMatchObject({ sales: 2000, orders: 20, roas: 4, purchases: 20, spend: 500 });
  });

  it('switches the numbers with the business model', async () => {
    await prisma.client.update({ where: { id: w.clientA.id }, data: { businessModel: 'LEADS' } });
    let r = await admin.get(`/api/portal/overview?clientId=${w.clientA.id}&${RANGE}`);
    let k = Object.fromEntries(r.body.social.kpis.map((x: { key: string; value: number }) => [x.key, x.value]));
    expect(k).toMatchObject({ leads: 20, costPerLead: 25, spend: 500, clicks: 300 });
    await prisma.client.update({ where: { id: w.clientA.id }, data: { businessModel: 'AWARENESS' } });
    r = await admin.get(`/api/portal/overview?clientId=${w.clientA.id}&${RANGE}`);
    k = Object.fromEntries(r.body.social.kpis.map((x: { key: string; value: number }) => [x.key, x.value]));
    expect(k).toMatchObject({ reach: 11200, impressions: 30000, followersGrowth: 120, engagement: 100, views: 2000 });
    await prisma.client.update({ where: { id: w.clientA.id }, data: { businessModel: 'ECOMMERCE' } });
  });

  it('keeps every client to their own company', async () => {
    // a client cannot ask for another client's numbers: the clientId is ignored
    const r = await bob.get(`/api/portal/overview?clientId=${w.clientA.id}&${RANGE}`);
    expect(r.status).toBe(200);
    expect(r.body.shopify).toBeNull();
    expect(r.body.social.kpis.find((x: { key: string }) => x.key === 'sales')).toBeUndefined();
    // staff only for clients they can see
    expect((await teamB.get(`/api/portal/overview?clientId=${w.clientA.id}`)).status).toBe(404);
    expect((await admin.get('/api/portal/overview')).status).toBe(400);
  });
});

describe('net profit', () => {
  it('does the math', () => {
    const r = computeProfit(
      { cogsPercent: 40, tabbySharePercent: 50, tabbyFeePercent: 6, tamaraSharePercent: 10, tamaraFeePercent: 5, shippingPerOrder: 10, otherMonthly: 365 },
      { grossSales: 1100, refunds: 100, orders: 10, adSpend: 200, days: 1 },
    );
    // 1000 − 400 − 30 − 5 − 100 − 200 − 12 = 253
    expect(r).toMatchObject({ netSales: 1000, cogs: 400, tabbyFees: 30, tamaraFees: 5, shipping: 100, adSpend: 200, otherCosts: 12, netProfit: 253, netMargin: 25.3, profitPerOrder: 25.3 });
  });

  it('saves settings and calculates from Shopify and Meta', async () => {
    const s = await teamA.put(`/api/profit/settings/${w.clientA.id}`).send({ cogsPercent: 30, tabbySharePercent: 50, tabbyFeePercent: 6, shippingPerOrder: 5, otherMonthly: 0 });
    expect(s.status).toBe(200);
    expect(s.body.item.cogsPercent).toBe(30);
    expect((await teamA.put(`/api/profit/settings/${w.clientA.id}`).send({ cogsPercent: 130 })).status).toBe(400);
    expect((await teamA.put(`/api/profit/settings/${w.clientA.id}`).send({ tabbySharePercent: 80, tamaraSharePercent: 30 })).status).toBe(400);

    const r = await alice.get(`/api/profit/${w.clientA.id}?${RANGE}`);
    expect(r.status).toBe(200);
    // gross 2000, refunds 100 -> net 1900; cogs 570; tabby 1900*0.5*0.06 = 57; shipping 20*5 = 100; ads 500 -> 673
    expect(r.body.result).toMatchObject({ grossSales: 2000, refunds: 100, netSales: 1900, cogs: 570, tabbyFees: 57, shipping: 100, adSpend: 500, netProfit: 673 });
    expect(r.body.canEdit).toBe(true);
  });

  it('keeps profit private to the client and staff with the permission', async () => {
    expect((await bob.get(`/api/profit/${w.clientA.id}`)).status).toBe(404);
    expect((await bob.put(`/api/profit/settings/${w.clientA.id}`).send({ cogsPercent: 1 })).status).toBe(404);
    expect((await bob.get(`/api/profit/settings/${w.clientA.id}`)).status).toBe(404);
    expect((await teamB.get(`/api/profit/${w.clientA.id}`)).status).toBe(403);
    expect((await teamB.get('/api/profit/clients')).status).toBe(403);
    // a client may edit their own inputs
    expect((await alice.put(`/api/profit/settings/${w.clientA.id}`).send({ otherMonthly: 100 })).status).toBe(200);
    const list = await teamA.get('/api/profit/clients');
    expect(list.body.items.map((c: { id: string }) => c.id)).toEqual([w.clientA.id]);
  });
});
