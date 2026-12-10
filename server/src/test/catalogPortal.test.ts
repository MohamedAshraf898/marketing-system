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

describe('client home', () => {
  it('shows sales, ad spend, what each 1 of ads brought - the same spend as the Meta page', async () => {
    const r = await alice.get(`/api/portal/home?${RANGE}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ sales: 2000, salesSource: 'store', spend: 500, perDirham: 4 });
    const metaPage = await alice.get(`/api/meta/overview?${RANGE}`);
    expect(metaPage.body.ads.totals.spend).toBe(500);
  });

  it('weekly target with progress, this week\'s work and the approval count', async () => {
    const { weekStartOf } = await import('../services/portal');
    const todayKey = new Date().toISOString().slice(0, 10); // the store is on UTC
    const today = new Date(`${todayKey}T00:00:00.000Z`);
    expect(weekStartOf(new Date(`${todayKey}T12:00:00.000Z`)).getUTCDay()).toBe(1); // Monday
    await prisma.shopifyDaily.upsert({ where: { clientId_date: { clientId: w.clientA.id, date: today } }, create: { clientId: w.clientA.id, date: today, orders: 3, revenue: 300, refunds: 0 }, update: { revenue: 300 } });
    const design = await prisma.deliverable.create({ data: { name: 'Eid post', clientId: w.clientA.id, type: 'DESIGN', status: 'PENDING_APPROVAL', submittedAt: new Date() } });
    await prisma.deliverable.create({ data: { name: 'Draft, not sent', clientId: w.clientA.id, type: 'VIDEO', status: 'DRAFT' } });

    expect((await alice.get('/api/portal/home?days=7')).body.weekTarget).toMatchObject({ target: null, percent: null });
    expect((await alice.patch(`/api/clients/${w.clientA.id}`).send({ weeklySalesTarget: 1000 })).status).toBe(403); // the client can't set it
    expect((await admin.patch(`/api/clients/${w.clientA.id}`).send({ weeklySalesTarget: 1000 })).body.item.weeklySalesTarget).toBe(1000);

    const r = (await alice.get('/api/portal/home?days=7')).body;
    expect(r.weekTarget).toMatchObject({ target: 1000, achieved: 300, percent: 30 });
    const names = r.work.items.map((x: { name: string }) => x.name);
    expect(names).toContain('Eid post');
    expect(names).not.toContain('Draft, not sent'); // drafts are not "delivered"
    expect(r.work.items[0].id).toBe(design.id); // newest first
    expect(r.work.byType.DESIGN).toBeGreaterThanOrEqual(1);
    expect(r.work.byType.VIDEO).toBeUndefined();
    expect(r.pendingApprovals).toBeGreaterThanOrEqual(1);
  });

  it('upcoming posts: the next 14 days of the content calendar, only what was sent to the client', async () => {
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);
    const sent = await prisma.deliverable.create({ data: { name: 'Sent post design', clientId: w.clientA.id, type: 'DESIGN', status: 'PENDING_APPROVAL', submittedAt: new Date(), createdById: w.teamA.id } });
    await prisma.contentItem.create({ data: { clientId: w.clientA.id, title: 'Sent post', platform: 'INSTAGRAM', contentType: 'POST', status: 'CLIENT_APPROVAL', publishDate: inDays(2), deliverableId: sent.id } });
    await prisma.contentItem.create({ data: { clientId: w.clientA.id, title: 'Unsent idea', status: 'IDEA', publishDate: inDays(1) } });
    const far = await prisma.deliverable.create({ data: { name: 'Far design', clientId: w.clientA.id, type: 'DESIGN', status: 'PENDING_APPROVAL', submittedAt: new Date(), createdById: w.teamA.id } });
    await prisma.contentItem.create({ data: { clientId: w.clientA.id, title: 'Far post', status: 'CLIENT_APPROVAL', publishDate: inDays(30), deliverableId: far.id } });
    const titles = (await alice.get(`/api/portal/home?${RANGE}`)).body.upcoming.map((c: { title: string }) => c.title);
    expect(titles).toContain('Sent post');
    expect(titles).not.toContain('Unsent idea');
    expect(titles).not.toContain('Far post');
  });

  it('keeps every client to their own company; staff pick one', async () => {
    expect((await bob.get(`/api/portal/home?clientId=${w.clientA.id}&${RANGE}`)).body.spend).not.toBe(500);
    expect((await admin.get(`/api/portal/home?clientId=${w.clientA.id}&${RANGE}`)).body.spend).toBe(500);
    expect((await admin.get(`/api/portal/home?${RANGE}`)).status).toBe(400);
  });
});

describe('Meta campaign dates', () => {
  it('"no date" from Meta (the 1970 epoch) is kept empty', async () => {
    const { metaDate } = await import('../services/meta');
    expect(metaDate('1969-12-31T23:59:59+0000')).toBeNull();
    expect(metaDate('1970-01-01T00:00:00+0000')).toBeNull();
    expect(metaDate(undefined)).toBeNull();
    expect(metaDate('2026-11-16T09:02:06+0000')?.toISOString()).toBe('2026-11-16T09:02:06.000Z');
  });
});
