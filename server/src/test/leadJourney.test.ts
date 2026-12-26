// The three-path form, priority, one lead per phone, the even split, meeting messages, payment status, waiting list.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { prisma } from '../db';
import { app, buildWorld, loginAs, PASSWORD } from './helpers';
import { hashPassword } from '../auth/password';
import { uaeMobile } from '../routes/leads';
import { runMeetingReminders } from '../services/leadMachine';
import { runOfferReminders } from '../services/leadOffer';
import { unitPrice } from '../services/orderPricing';

const LANDING = 'https://mohamedashraf898.github.io';
const ENV = { RESEND_API_KEY: 're_test', MAIL_FROM: 'OG <n@example.org>', NOMOD_API_KEY: 'nk', NOMOD_WEBHOOK_SECRET: 'ns', APP_URL: 'https://system.example.org' };
let mails: { subject: string; html: string; to: string[] }[] = [];
let nomod = 0;
let n = 0;
let am1 = ''; let am2 = '';
let am: Awaited<ReturnType<typeof loginAs>>;
const svc: Record<string, string> = {};

const post = (path: string, b: object) => request(app).post(`/api/public${path}`).set('Origin', LANDING).send(b);
const step1 = (over: Record<string, unknown> = {}) => {
  n++;
  return { v: 3, name: `Lead ${n}`, email: `lead${n}@journey.example.org`, phone: `05${String(10_000_000 + n)}`, emirate: 'DUBAI', callOk: true, projectStage: 'SELLING', locale: 'ar', elapsedMs: 9000, source: {}, ...over };
};
const last = { goal: 'More orders', decision: 'ME', startWhen: 'THIS_WEEK' };
const PATHS = {
  store: { v: 3, projectStage: 'SELLING', offering: 'PRODUCTS', brand: 'Oud House', activity: 'Perfumes', link: 'oud.example', sales: '10K_50K', adSpend: 'NONE', ...last },
  services: { v: 3, projectStage: 'SELLING', offering: 'SERVICES', brand: 'Clean Co', activity: 'Cleaning', adSpend: 'NONE', ...last },
  product: { v: 3, projectStage: 'NOT_STARTED', activity: 'Candles', ready: ['PRODUCT', 'BRAND'], ...last },
  idea: { v: 3, projectStage: 'IDEA', activity: 'A coffee app', ...last },
};
async function send(answers: object, first: Record<string, unknown> = {}) {
  const a = await post('/lead', step1(first));
  expect(a.status).toBe(201);
  const b = await post(`/lead/${a.body.token}/details`, answers);
  return { token: a.body.token as string, res: b, lead: await prisma.lead.findUniqueOrThrow({ where: { formToken: a.body.token } }) };
}

beforeAll(async () => {
  await buildWorld();
  await prisma.user.updateMany({ where: { jobRoles: { has: 'ACCOUNT_MANAGER' } }, data: { takesLeads: false } });
  const passwordHash = await hashPassword(PASSWORD);
  const mk = (name: string, takesLeads: boolean) => prisma.user.create({ data: { name, email: `${name}@og.example.org`, role: 'TEAM', jobRoles: ['ACCOUNT_MANAGER'], passwordHash, takesLeads } });
  am1 = (await mk('jam1', true)).id; am2 = (await mk('jam2', true)).id;
  await mk('jtest', false);
  am = await loginAs('jam1@og.example.org');
  const add = async (k: string, data: object) => { svc[k] = (await prisma.serviceItem.create({ data: { name: k, price: 1, active: true, ...data } })).id; };
  await add('shoot', { price: 750, outsideFee: 250, deliveryDays: 7 });
  await add('store', { price: 999 });
  await add('ads', { price: 1000, priceType: 'MONTHLY', minSpend: 1000, spendIncluded: 5000, overPercent: 20 });
  await add('social', { price: 1500, priceType: 'MONTHLY' });
  await add('design', { price: 80 }); await add('carousel', { price: 200 }); await add('edit', { price: 150 });
  await add('brand', { price: 2500, priceFrom: true });
  await add('machine', { price: 2500, priceType: 'MONTHLY', minSpend: 1000, spendIncluded: 5000, overPercent: 20, salesShare: true });
});
beforeEach(() => {
  mails = [];
  Object.assign(process.env, ENV);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('resend')) { mails.push(JSON.parse(String(init?.body))); return Response.json({ id: `m${mails.length}` }); }
    nomod++;
    return Response.json({ id: `jl-${nomod}`, url: `https://nomod.com/pay/jl-${nomod}` });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); for (const k of Object.keys(ENV)) delete process.env[k]; });

describe('three-path form', () => {
  it('keeps one form of the phone and refuses the rest', async () => {
    for (const p of ['501234567', '0501234567', '971501234567', '+971 50 123 4567', '00971-501234567', '9710501234567']) expect(uaeMobile(p)).toBe('+971501234567');
    for (const p of ['50123456', '401234567', '5012345678', '+20 100 123 4567']) expect(uaeMobile(p)).toBeNull();
    const bad = await post('/lead', step1({ phone: '41234567' }));
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields).toEqual({ phone: 'invalid' });
  });

  it('gives each path its priority; Meta hears only of stores and products ready to start', async () => {
    const got = async (a: object) => { const r = await send(a); expect(r.res.status).toBe(201); return [r.lead.priority, r.res.body.ready, r.res.body.metaLead, r.lead.stage]; };
    expect(await got(PATHS.store)).toEqual([1, true, true, 'NEW']);
    expect(await got({ ...PATHS.product, saidSelling: true })).toEqual([2, true, true, 'NEW']);
    expect(await got(PATHS.services)).toEqual([3, true, false, 'NEW']);
    expect(await got({ ...PATHS.idea, startWhen: 'THIS_MONTH' })).toEqual([4, true, false, 'NEW']);
    expect(await got({ ...PATHS.store, startWhen: 'NOT_READY' })).toEqual([1, false, false, 'DEFERRED']);
    const noLink = await prisma.lead.findFirstOrThrow({ where: { saidSelling: true } });
    expect((await prisma.request.findUniqueOrThrow({ where: { id: noLink.requestId! } })).description).toContain('قال إنه يبيع لكن بلا رابط');
  });

  it('requires what the path shows, and only that', async () => {
    const { token } = await send(PATHS.idea);
    const bad = async (a: object) => (await post(`/lead/${token}/details`, a)).status;
    expect(await bad({ ...PATHS.store, link: '' })).toBe(400);
    expect(await bad({ ...PATHS.store, activity: ' ' })).toBe(400);
    expect(await bad({ ...PATHS.store, brand: '' })).toBe(400);
    expect(await bad({ ...PATHS.product, ready: [] })).toBe(400);
    expect(await bad({ ...PATHS.idea, goal: '' })).toBe(400);
    expect(await bad(PATHS.services)).toBe(201);
  });

  it('sends the welcome at the end, with the calendar only for those ready', async () => {
    const a = await post('/lead', step1());
    expect(mails).toHaveLength(0);
    await post(`/lead/${a.body.token}/details`, PATHS.store);
    expect(mails).toHaveLength(1);
    await send({ ...PATHS.idea, startWhen: 'NOT_READY' });
    expect(mails).toHaveLength(1);
    const { token } = await send(PATHS.idea);
    expect(mails[1]!.html).toContain('طلب مشروعك وصلنا');
    expect((await request(app).get(`/api/public/lead/${token}`).set('Origin', LANDING)).body).toMatchObject({ ready: true, store: false, booked: false });
  });

  it('writes the consent and its time; a refusal shows', async () => {
    const yes = (await send(PATHS.idea)).lead;
    expect(yes.callOk).toBe(true); expect(yes.callOkAt).not.toBeNull();
    const no = (await send(PATHS.idea, { callOk: false })).lead;
    expect(no).toMatchObject({ callOk: false, callOkAt: null, emirate: 'DUBAI' });
    expect((await prisma.request.findUniqueOrThrow({ where: { id: no.requestId! } })).description).toContain('مراسلة بس');
  });

  it('the emirate can be left out; one we already know stays', async () => {
    const phone = '0509991122';
    const none = (await send(PATHS.store, { emirate: undefined })).lead;
    expect(none.emirate).toBeNull();
    await send(PATHS.store, { phone, emirate: 'SHARJAH' });
    expect((await send(PATHS.store, { phone, emirate: undefined })).lead.emirate).toBe('SHARJAH');
    expect((await post('/lead', step1({ emirate: 'MARS' }))).status).toBe(400);
  });

  it('the same phone twice is one lead, updated; a deferred one comes back when ready', async () => {
    const phone = '0509998877';
    const one = await send({ ...PATHS.idea, startWhen: 'NOT_READY' }, { phone });
    const requests = await prisma.request.count();
    const two = await send(PATHS.store, { phone: '+971509998877', email: 'other@journey.example.org' });
    expect(two.lead.id).toBe(one.lead.id);
    expect(await prisma.request.count()).toBe(requests);
    expect(two.lead).toMatchObject({ phone: '+971509998877', stage: 'NEW', priority: 1, brand: 'Oud House', email: 'other@journey.example.org', followUpStoppedAt: null, accountManagerId: one.lead.accountManagerId });
    expect(await prisma.notification.count({ where: { type: 'LEAD_BACK', entityId: one.lead.requestId! } })).toBeGreaterThan(0);
    // a phone corrected in step 1 stays the same lead
    const a = await post('/lead', step1({ phone: '0507770001' }));
    const total = await prisma.lead.count();
    const b = await post('/lead', step1({ phone: '0507770002', token: a.body.token }));
    expect(await prisma.lead.count()).toBe(total);
    expect(await prisma.lead.findUniqueOrThrow({ where: { formToken: b.body.token } })).toMatchObject({ phone: '+971507770002', waId: '971507770002' });
    // the form's token never opens the messages' links, and the first one no longer works
    expect((await request(app).get(`/api/m/stop/${two.token}`)).status).toBe(404);
    expect((await request(app).get(`/api/public/lead/${one.token}`).set('Origin', LANDING)).status).toBe(404);
    // after the offer a form can neither read nor change the contact details
    await prisma.lead.update({ where: { id: one.lead.id }, data: { stage: 'INVOICED' } });
    const three = await send(PATHS.store, { phone, email: 'thief@journey.example.org' });
    expect(three.lead).toMatchObject({ id: one.lead.id, email: 'other@journey.example.org', stage: 'INVOICED' });
    expect((await request(app).get(`/api/public/lead/${three.token}`).set('Origin', LANDING)).body.email).toBe('');
  });
});

describe('priority and split', () => {
  it('four leads in a row give two each, on both pages, and skip who does not take leads', async () => {
    const leads = [];
    for (const a of [PATHS.idea, PATHS.services, PATHS.product, PATHS.store]) leads.push((await send(a)).lead);
    const who = leads.map((l) => l.accountManagerId);
    expect(who.filter((x) => x === am1)).toHaveLength(2);
    expect(who.filter((x) => x === am2)).toHaveLength(2);
    expect(who[0]).not.toBe(who[1]);
    for (const l of leads) expect((await prisma.request.findUniqueOrThrow({ where: { id: l.requestId! } })).assignedToId).toBe(l.accountManagerId);
    const list = (await am.get('/api/leads?pageSize=50')).body.items as { priority: number | null }[];
    const p = list.map((l) => l.priority ?? 99);
    expect(p).toEqual([...p].sort((a, b) => a - b));
    // handing it over on the leads page moves the request too
    const other = who[0] === am1 ? am2 : am1;
    expect((await am.patch(`/api/leads/${leads[0]!.id}`).send({ accountManagerId: other })).status).toBe(200);
    expect((await prisma.request.findUniqueOrThrow({ where: { id: leads[0]!.requestId! } })).assignedToId).toBe(other);
  });
});

describe('the meeting', () => {
  it('reminds a day and an hour before, once each, and again after a move', async () => {
    const { lead, token } = await send(PATHS.store);
    const at = new Date(Date.now() + 3 * 86_400_000);
    await post(`/lead/${token}/booked`, { ref: 'x', meetingAt: at.toISOString() });
    mails = [];
    const before = (min: number) => new Date(at.getTime() - min * 60_000);
    expect(await runMeetingReminders(before(25 * 60))).toBe(0);
    expect(await runMeetingReminders(before(23 * 60))).toBe(1);
    expect(await runMeetingReminders(before(22 * 60))).toBe(0);
    expect(await runMeetingReminders(before(80))).toBe(0);
    expect(await runMeetingReminders(before(40))).toBe(1);
    expect(await runMeetingReminders(before(20))).toBe(0);
    expect(mails).toHaveLength(2);
    process.env.LEAD_MEETING_REMINDERS = 'off';
    await prisma.leadMessage.deleteMany({ where: { leadId: lead.id } });
    expect(await runMeetingReminders(before(40))).toBe(0);
    delete process.env.LEAD_MEETING_REMINDERS;
  });

  it('a no-show gets one new link; the second one is deferred', async () => {
    const { lead, token } = await send(PATHS.store);
    const book = async () => {
      await post(`/lead/${token}/booked`, { ref: 'x', meetingAt: new Date(Date.now() + 3600_000).toISOString() });
      expect((await am.post(`/api/leads/${lead.id}/no-show`)).status).toBe(409); // not over yet
      await prisma.lead.update({ where: { id: lead.id }, data: { meetingAt: new Date(Date.now() - 3600_000) } });
      mails = [];
      return am.post(`/api/leads/${lead.id}/no-show`);
    };
    expect((await book()).body).toMatchObject({ noShows: 1, stage: 'NEW' });
    expect(mails).toHaveLength(1);
    expect(mails[0]!.html).toContain('thanks.html');
    expect((await book()).body).toMatchObject({ noShows: 2, stage: 'DEFERRED' });
    expect(mails).toHaveLength(0);
  });
});

describe('prices, expiry, payment status and the waiting list', () => {
  const offer = async (items: object[], extra: object = {}) => {
    const { lead } = await send(PATHS.store);
    const res = await am.post(`/api/leads/${lead.id}/offer`).send({ items, ...extra });
    return { lead, res };
  };

  it('a test offer for each service comes out at the right price', async () => {
    const total = async (k: string, o: object = {}) => { const { res } = await offer([{ serviceId: svc[k], qty: 1, ...o }]); expect(res.status).toBe(201); return res.body.order.total; };
    expect(await total('shoot')).toBe(750);
    expect(await total('shoot', { outside: true })).toBe(1000);
    expect(await total('store')).toBe(999);
    expect(await total('ads', { adSpend: 1000 })).toBe(1000);
    expect(await total('ads', { adSpend: 5000 })).toBe(1000);
    expect(await total('ads', { adSpend: 8000 })).toBe(1600);
    expect(await total('social')).toBe(1500);
    expect(await total('design')).toBe(80);
    expect(await total('carousel')).toBe(200);
    expect(await total('edit')).toBe(150);
    expect(await total('brand')).toBe(2500);
    expect(await total('brand', { price: 4000 })).toBe(4000);
    expect(await total('machine', { adSpend: 6000, salesShare: 5 })).toBe(2700);
    expect(mails.at(-1)!.html).toContain('5% من المبيعات');
    expect((await offer([{ serviceId: svc.ads, qty: 1, adSpend: 500 }])).res.status).toBe(400);
    // a price or an extra sent for a service that has none is ignored
    expect(await total('store', { price: 1, outside: true, adSpend: 90_000 })).toBe(999);
    expect(unitPrice({ price: 20, priceType: 'PERCENT_OF_SPEND', minSpend: 3000 })).toBe(600);
  });

  it('every offer has a last day, written in it, and is not payable after it', async () => {
    const { lead, res } = await offer([{ serviceId: svc.shoot, qty: 1 }], { validDays: 3 });
    const order = await prisma.serviceOrder.findUniqueOrThrow({ where: { id: res.body.order.id } });
    expect(Math.round((order.expiresAt!.getTime() - Date.now()) / 86_400_000)).toBe(3);
    expect(mails.at(-1)!.html).toContain('العرض صالح حتى');
    expect(mails.at(-1)!.html).toContain('مدة التسليم: 7 يوم');
    expect((await request(app).get(`/api/m/pay/${lead.token}`)).status).toBe(302);
    await prisma.serviceOrder.update({ where: { id: order.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).get(`/api/m/pay/${lead.token}`)).status).toBe(410);
  });

  it('a status set by hand stops the reminder, closes the pay link and makes the lead a client', async () => {
    const day = new Date(); day.setUTCHours(9, 0, 0, 0); // 13:00 in the UAE
    const make = async () => {
      const { lead, res } = await offer([{ serviceId: svc.store, qty: 1 }], { validDays: 30 });
      await prisma.lead.update({ where: { id: lead.id }, data: { offerSentAt: new Date(day.getTime() - 26 * 3600_000) } });
      return { lead, orderId: res.body.order.id as string };
    };
    await prisma.lead.updateMany({ where: { stage: 'INVOICED' }, data: { stage: 'NOT_FIT' } });
    const a = await make(); const b = await make();
    const r = await am.patch(`/api/clients/${a.lead.clientId}/onboarding/payment`).send({ status: 'HALF', method: 'BANK', date: '2026-12-20' });
    expect(r.status).toBe(200);
    expect(r.body.payment).toMatchObject({ paymentStatus: 'HALF', paymentMethod: 'BANK' });
    expect((await prisma.serviceOrder.findUniqueOrThrow({ where: { id: a.orderId } })).status).toBe('DEPOSIT_PAID');
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: a.lead.id } })).stage).toBe('WON');
    mails = [];
    expect(await runOfferReminders(day)).toBe(1); // b only
    expect(mails.map((m) => m.to[0])).toEqual([b.lead.email]);
    const admin = await loginAs('admin@t.test');
    const row = (await admin.get('/api/onboarding?pageSize=50')).body.items.find((c: { id: string }) => c.id === a.lead.clientId);
    expect(row).toMatchObject({ paymentStatus: 'HALF', paymentMethod: 'BANK' });
  });

  it('a full service makes no payment link, takes names, and tells ads, sales and management', async () => {
    const waitingBefore = await offer([{ serviceId: svc.design, qty: 1 }]); // sent before it filled up
    expect((await am.patch(`/api/service-items/${svc.design}/availability`).send({ full: true, deliveryDays: 5 })).status).toBe(200);
    const told = await prisma.notification.findMany({ where: { type: 'SERVICE_FULL', entityId: svc.design }, select: { user: { select: { role: true, id: true } } } });
    expect(told.some((t) => t.user.role === 'ADMIN')).toBe(true);
    expect(told.some((t) => t.user.id === am2)).toBe(true);
    const links = nomod;
    const { lead, res } = await offer([{ serviceId: svc.design, qty: 1 }]);
    expect(res.status).toBe(200);
    expect(res.body.waitlisted).toHaveLength(1);
    expect(nomod).toBe(links);
    const page = await request(app).get(`/api/m/pay/${waitingBefore.lead.token}`);
    expect(page.text).toContain('جدولنا ممتلئ الآن');
    const list = (await am.get('/api/service-items/waiting')).body.items as { id: string; clientId: string; service?: unknown }[];
    expect(list.map((w) => w.clientId)).toEqual(expect.arrayContaining([lead.clientId, waitingBefore.lead.clientId]));
    expect((await am.post(`/api/service-items/waiting/${list[0]!.id}/done`)).status).toBe(200);
    expect((await request(app).get('/api/public/services').set('Origin', LANDING)).body.items.find((s: { id: string }) => s.id === svc.design)).toMatchObject({ full: true, deliveryDays: 5 });
    await am.patch(`/api/service-items/${svc.design}/availability`).send({ full: false });
    expect((await request(app).get(`/api/m/pay/${waitingBefore.lead.token}`)).status).toBe(302);
  });
});
