import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../db';
import { hashPassword } from '../auth/password';
import { signWebhook, verifyWebhook } from '../integrations/nomod';
import { splitTotal } from '../routes/catalog';
import { app, buildWorld, loginAs, PASSWORD, type Agent, type World } from './helpers';
import request from 'supertest';

let w: World;
let admin: Agent;
let alice: Agent; // CLIENT of A
let bob: Agent; // CLIENT of B
let teamA: Agent; // TEAM of A, default permissions
let acct: Agent; // ACCOUNTANT (invoices.manage, every client)
let acctId: string;
let reel: string;
let audit: string;
let hidden: string;

const SECRET = `whsec_${Buffer.from('nomod-test-secret-0123456789').toString('base64')}`;

beforeAll(async () => {
  w = await buildWorld();
  const hash = await hashPassword(PASSWORD);
  const a = await prisma.user.create({ data: { name: 'Acct', email: 'acct@t.test', role: 'TEAM', jobRole: 'ACCOUNTANT', passwordHash: hash } });
  acctId = a.id;
  await prisma.client.update({ where: { id: w.clientA.id }, data: { accountManagerId: w.teamA.id } });
  [admin, alice, bob, teamA, acct] = await Promise.all(['admin@t.test', 'alice@alpha.test', 'bob@beta.test', 'teama@t.test', 'acct@t.test'].map((e) => loginAs(e)));
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.NOMOD_API_KEY;
  delete process.env.NOMOD_WEBHOOK_SECRET;
});

describe('menu admin', () => {
  it('only invoices.manage can edit the menu', async () => {
    expect((await teamA.post('/api/service-items').send({ name: 'X', price: 10 })).status).toBe(403);
    expect((await alice.post('/api/service-items').send({ name: 'X', price: 10 })).status).toBe(403);
    const tpl = await prisma.taskTemplate.create({ data: { name: 'Reel tpl', taskTitle: 'Reel', workType: 'REEL', checklist: JSON.stringify(['Script', 'Shoot']), items: { create: [{ title: 'Edit', position: 0, dueOffsetDays: 2 }] } } });
    const r1 = await acct.post('/api/service-items').send({ name: 'Reel', nameAr: 'ريل', price: 333.33, workType: 'REEL', templateId: tpl.id });
    expect(r1.status).toBe(201);
    reel = r1.body.item.id;
    const r2 = await admin.post('/api/service-items').send({ name: 'Free audit', price: 100, workType: 'FREE_AUDIT' });
    audit = r2.body.item.id;
    const r3 = await admin.post('/api/service-items').send({ name: 'Old', price: 50, active: false });
    hidden = r3.body.item.id;
    expect((await admin.post('/api/service-items').send({ name: 'Bad', price: 5, templateId: 'nope' })).status).toBe(400);
    expect((await acct.patch(`/api/service-items/${audit}`).send({ price: 120 })).body.item.price).toBe(120);
  });

  it('clients see the active menu only', async () => {
    const r = await alice.get('/api/service-items?all=1');
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).toEqual([reel, audit]);
    expect(r.body.canManage).toBe(false);
    expect(r.body.paymentMode).toBe('manual');
    expect((await admin.get('/api/service-items?all=1')).body.items).toHaveLength(3);
  });
});

describe('pricing types and the client request form', () => {
  it('monthly and share-of-ad-spend services; the client sees price + delivery and can request one', async () => {
    // a share of the ad spend is a percentage with a minimum spend
    expect((await admin.post('/api/service-items').send({ name: 'Ads bad', price: 20, priceType: 'PERCENT_OF_SPEND' })).body.error.fields.minSpend).toBe('required');
    expect((await admin.post('/api/service-items').send({ name: 'Ads bad', price: 120, priceType: 'PERCENT_OF_SPEND', minSpend: 3000 })).body.error.fields.price).toBe('too_big');
    const ads = (await admin.post('/api/service-items').send({ name: 'Ads management', nameAr: 'إدارة إعلانات', price: 20, priceType: 'PERCENT_OF_SPEND', minSpend: 3000, deliveryDays: 3 })).body.item;
    const social = (await admin.post('/api/service-items').send({ name: 'Monthly social media', price: 2000, priceType: 'MONTHLY' })).body.item;
    expect(ads).toMatchObject({ priceType: 'PERCENT_OF_SPEND', minSpend: 3000, deliveryDays: 3 });

    const menu = (await alice.get('/api/service-items')).body.items as Array<{ id: string; priceType: string; deliveryDays: number | null }>;
    expect(menu.find((i) => i.id === ads.id)).toMatchObject({ priceType: 'PERCENT_OF_SPEND', deliveryDays: 3 });

    // ordering: ad management costs its share of the minimum spend (20% of 3000), monthly = per month
    const order = (await alice.post('/api/service-orders').send({ items: [{ serviceId: ads.id, qty: 1 }, { serviceId: social.id, qty: 2 }] })).body.item;
    expect(order.total).toBe(600 + 4000);

    // the client's New request is linked to the service and shows it back
    const r = (await alice.post('/api/requests').send({ title: 'Ads management', type: 'CAMPAIGN', description: 'Run our ads', serviceItemId: ads.id })).body.item;
    expect(r.serviceItemId).toBe(ads.id);
    expect((await alice.get(`/api/requests/${r.id}`)).body.item.serviceItem).toMatchObject({ id: ads.id, price: 20, minSpend: 3000, deliveryDays: 3 });
    // a hidden service cannot be requested
    expect((await alice.post('/api/requests').send({ title: 'Hidden one', type: 'OTHER', description: 'x x x', serviceItemId: hidden })).body.error.fields.serviceItemId).toBe('invalid_choice');
    await prisma.serviceOrder.delete({ where: { id: order.id } });
    await prisma.serviceItem.deleteMany({ where: { id: { in: [ads.id, social.id] } } });
  });
});

describe('orders, manual payment and confirmation', () => {
  let orderId: string;

  it('a client orders: prices from the menu, total = sum, 50/50 split', async () => {
    expect((await alice.post('/api/service-orders').send({ items: [{ serviceId: hidden, qty: 1 }] })).status).toBe(400);
    const r = await alice.post('/api/service-orders').send({ clientId: w.clientB.id, items: [{ serviceId: reel, qty: 2 }, { serviceId: audit, qty: 1 }], notes: 'asap' });
    expect(r.status).toBe(201);
    orderId = r.body.item.id;
    expect(r.body.item.clientId).toBe(w.clientA.id); // a client always orders for itself
    expect(r.body.item.status).toBe('AWAITING_DEPOSIT');
    expect(r.body.item.total).toBe(786.66);
    expect(r.body.item.deposit + r.body.item.balance).toBeCloseTo(786.66, 2);
    expect(r.body.item.permissions.canPayDeposit).toBe(false); // no Nomod key -> bank transfer
    const s = splitTotal(100.01);
    expect(Math.round((s.deposit + s.balance) * 100)).toBe(10001);
    expect(splitTotal(1000)).toEqual({ deposit: 500, balance: 500 });
  });

  it('isolation: other clients and unassigned staff cannot see it', async () => {
    expect((await bob.get(`/api/service-orders/${orderId}`)).status).toBe(404);
    expect((await bob.get('/api/service-orders')).body.items).toHaveLength(0);
    expect((await alice.get('/api/service-orders')).body.items).toHaveLength(1);
    const tb = await loginAs('teamb@t.test');
    expect((await tb.get(`/api/service-orders/${orderId}`)).status).toBe(404);
    expect((await tb.post('/api/service-orders').send({ clientId: w.clientA.id, items: [{ serviceId: audit, qty: 1 }] })).status).toBe(404);
  });

  it('staff can order on behalf of a client they cover', async () => {
    const r = await teamA.post('/api/service-orders').send({ clientId: w.clientA.id, items: [{ serviceId: audit, qty: 1 }] });
    expect(r.status).toBe(201);
    expect((await teamA.post(`/api/service-orders/${r.body.item.id}/cancel`)).body.item.status).toBe('CANCELLED');
  });

  it('accounting marks the deposit, confirms (tasks created), then the balance', async () => {
    expect((await teamA.post(`/api/service-orders/${orderId}/mark-paid`).send({ part: 'deposit', reference: 'TRX1' })).status).toBe(403);
    expect((await acct.post(`/api/service-orders/${orderId}/confirm`)).status).toBe(409); // deposit not paid yet
    expect((await acct.post(`/api/service-orders/${orderId}/mark-paid`).send({ part: 'balance', reference: 'x' })).status).toBe(409);
    const paid = await acct.post(`/api/service-orders/${orderId}/mark-paid`).send({ part: 'deposit', reference: 'TRX1' });
    expect(paid.body.item.status).toBe('DEPOSIT_PAID');
    const n = await prisma.notification.findMany({ where: { type: 'SERVICE_ORDER_DEPOSIT_PAID' } });
    expect(n.map((x) => x.userId)).toContain(w.admin.id);
    expect(n.map((x) => x.userId)).not.toContain(acctId); // the actor is not notified
    expect((await alice.post(`/api/service-orders/${orderId}/cancel`)).status).toBe(409);

    // onboarding not done -> refused, nothing created
    await prisma.client.update({ where: { id: w.clientA.id }, data: { onboardingStatus: 'IN_PROGRESS' } });
    const refused = await acct.post(`/api/service-orders/${orderId}/confirm`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('ONBOARDING_NOT_DONE');
    await prisma.client.update({ where: { id: w.clientA.id }, data: { onboardingStatus: 'COMPLETED' } });

    expect((await teamA.post(`/api/service-orders/${orderId}/confirm`)).status).toBe(403);
    const c = await acct.post(`/api/service-orders/${orderId}/confirm`);
    expect(c.status).toBe(200);
    expect(c.body.item.status).toBe('CONFIRMED');
    expect(c.body.item.confirmedBy.id).toBe(acctId);
    expect(c.body.item.tasks).toHaveLength(2);
    const tasks = await prisma.task.findMany({ where: { id: { in: c.body.item.tasks.map((t: { id: string }) => t.id) } }, include: { checklist: true } });
    const reelTask = tasks.find((t) => t.title === 'Reel ×2')!;
    expect(reelTask.clientId).toBe(w.clientA.id);
    expect(reelTask.workType).toBe('REEL');
    expect(reelTask.checklist).toHaveLength(2);
    expect(await prisma.task.count({ where: { parentId: reelTask.id } })).toBe(1); // template item -> subtask
    expect(tasks.find((t) => t.title === 'Free audit')!.workType).toBe('FREE_AUDIT');
    expect(await prisma.notification.count({ where: { type: 'SERVICE_ORDER_CONFIRMED', userId: w.teamA.id } })).toBe(1);
    expect((await acct.post(`/api/service-orders/${orderId}/confirm`)).status).toBe(409); // never twice

    const b = await admin.post(`/api/service-orders/${orderId}/mark-paid`).send({ part: 'balance', reference: 'TRX2' });
    expect(b.body.item.status).toBe('BALANCE_PAID');
    const list = await acct.get('/api/service-orders?status=BALANCE_PAID');
    expect(list.body.items.map((o: { id: string }) => o.id)).toEqual([orderId]);
  });
});

describe('Nomod', () => {
  it('pay creates a link for exactly 50%, check polls the charges, webhook marks paid', async () => {
    process.env.NOMOD_API_KEY = 'test-key';
    process.env.NOMOD_WEBHOOK_SECRET = SECRET;
    const calls: Array<{ url: string; body: unknown }> = [];
    let n = 0;
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (!String(url).startsWith('https://api.nomod.com')) return realFetch(url, init);
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      if (String(url).endsWith('/v1/links')) {
        n++;
        return new Response(JSON.stringify({ id: `link-${n}`, url: `https://nomod.com/pay/link-${n}`, status: 'enabled' }), { status: 201 });
      }
      if (String(url).includes('/v1/charges?link_id=link-1')) return new Response(JSON.stringify({ count: 1, results: [{ id: 'ch_1', status: 'paid' }] }));
      return new Response(JSON.stringify({ count: 0, results: [] }));
    });

    const o = (await alice.post('/api/service-orders').send({ items: [{ serviceId: audit, qty: 1 }, { serviceId: reel, qty: 1 }] })).body.item;
    expect(o.paymentMode).toBe('nomod');
    expect(o.permissions.canPayDeposit).toBe(true);
    expect((await alice.post(`/api/service-orders/${o.id}/pay`).send({ part: 'balance' })).status).toBe(409);
    const pay = await alice.post(`/api/service-orders/${o.id}/pay`).send({ part: 'deposit' });
    expect(pay.body.url).toBe('https://nomod.com/pay/link-1');
    const sent = calls[0]!.body as { currency: string; items: Array<{ amount: string }> };
    expect(sent.currency).toBe('AED');
    expect(sent.items[0]!.amount).toBe(o.deposit.toFixed(2));
    // asking again reuses the link
    expect((await alice.post(`/api/service-orders/${o.id}/pay`).send({ part: 'deposit' })).body.url).toBe('https://nomod.com/pay/link-1');
    expect(calls.filter((c) => c.url.endsWith('/v1/links'))).toHaveLength(1);
    expect((await bob.post(`/api/service-orders/${o.id}/pay`).send({ part: 'deposit' })).status).toBe(404);

    const checked = await alice.post(`/api/service-orders/${o.id}/check`).send({ part: 'deposit' });
    expect(checked.body.item.status).toBe('DEPOSIT_PAID');
    expect(checked.body.item.depositRef).toBeNull(); // provider refs are staff-only

    await acct.post(`/api/service-orders/${o.id}/confirm`).expect(200);
    const bal = await alice.post(`/api/service-orders/${o.id}/pay`).send({ part: 'balance' });
    expect(bal.body.url).toBe('https://nomod.com/pay/link-2');
    expect((calls.at(-1)!.body as { items: Array<{ amount: string }> }).items[0]!.amount).toBe(o.balance.toFixed(2));

    // webhook: bad signature refused, good one marks the balance paid
    const payload = JSON.stringify({ event_id: 'e1', object_id: 'ch_2', type: 'charge.completed', data: { id: 'x', status: 'paid', link: { id: 'link-2' } } });
    const bad = await request(app).post('/api/nomod/webhook').set('content-type', 'application/json').set({ 'svix-id': 'm1', 'svix-timestamp': String(Math.floor(Date.now() / 1000)), 'svix-signature': 'v1,AAAA' }).send(payload);
    expect(bad.status).toBe(400);
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = await signWebhook(SECRET, 'm1', ts, payload);
    const good = await request(app).post('/api/nomod/webhook').set('content-type', 'application/json').set({ 'svix-id': 'm1', 'svix-timestamp': ts, 'svix-signature': `v1,zzz v1,${sig}` }).send(payload);
    expect(good.status).toBe(200);
    const row = await prisma.serviceOrder.findUniqueOrThrow({ where: { id: o.id } });
    expect(row.status).toBe('BALANCE_PAID');
    expect(row.balanceRef).toBe('nomod:link-2:ch_2');
    // replay is harmless
    expect((await request(app).post('/api/nomod/webhook').set('content-type', 'application/json').set({ 'svix-id': 'm1', 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` }).send(payload)).status).toBe(200);
  });

  it('signature checks: stale timestamp and missing secret fail', async () => {
    process.env.NOMOD_WEBHOOK_SECRET = SECRET;
    const old = String(Math.floor(Date.now() / 1000) - 3600);
    const sig = await signWebhook(SECRET, 'm', old, '{}');
    expect(await verifyWebhook({ id: 'm', timestamp: old, signature: `v1,${sig}` }, '{}')).toBe(false);
    const now = String(Math.floor(Date.now() / 1000));
    const sig2 = await signWebhook(SECRET, 'm', now, '{}');
    expect(await verifyWebhook({ id: 'm', timestamp: now, signature: `v1,${sig2}` }, '{}')).toBe(true);
    expect(await verifyWebhook({ id: 'm', timestamp: now, signature: `v1,${sig2}` }, '{ }')).toBe(false);
    delete process.env.NOMOD_WEBHOOK_SECRET;
    expect(await verifyWebhook({ id: 'm', timestamp: now, signature: `v1,${sig2}` }, '{}')).toBe(false);
  });
});
