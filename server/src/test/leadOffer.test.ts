import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { prisma } from '../db';
import { signWebhook } from '../integrations/nomod';
import { runOfferReminders } from '../services/leadOffer';
import { app, buildWorld, loginAs, type Agent, type World } from './helpers';

// The client machine, step 3: offer -> 50% link -> reminder -> payment -> portal account, onboarding and registration form.
const LANDING = 'https://mohamedashraf898.github.io';
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const SECRET = 'whsec_' + Buffer.from('nomod-test-secret-32-bytes-long!').toString('base64');
let w: World;
let am: Agent;
let photo = '';
let ads = '';
let n = 0;

type Call = { url: string; method: string; body: Record<string, unknown> };
let calls: Call[] = [];
let paidLinks = new Set<string>();
let links = 0;
const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  calls.push({ url: u, method: init?.method ?? 'GET', body });
  if (u.includes('resend.com')) return new Response(JSON.stringify({ id: `re_${calls.length}` }), { status: 200 });
  if (u.includes('graph.facebook.com')) return new Response(JSON.stringify({ messages: [{ id: `wamid.${calls.length}` }] }), { status: 200 });
  if (u.endsWith('/v1/links')) {
    links++;
    return new Response(JSON.stringify({ id: `lnk-${links}`, url: `https://nomod.com/pay/lnk-${links}` }), { status: 201 });
  }
  const m = /link_id=([^&]+)/.exec(u);
  if (m) return new Response(JSON.stringify({ results: paidLinks.has(m[1]!) ? [{ id: `ch-${m[1]}`, status: 'paid' }] : [] }));
  return new Response('{}', { status: 404 });
});
const emails = () => calls.filter((c) => c.url.includes('resend.com'));
const was = () => calls.filter((c) => c.url.includes('graph.facebook.com'));
const nomodLinks = () => calls.filter((c) => c.url.endsWith('/v1/links'));

const ENV = {
  RESEND_API_KEY: 're_test', MAIL_FROM: 'OG <team@ogoperation.com>', WHATSAPP_TOKEN: 'wa_test', WHATSAPP_PHONE_ID: '123',
  NOMOD_API_KEY: 'nomod_test', NOMOD_WEBHOOK_SECRET: SECRET, APP_URL: 'https://system.example.org',
};

async function newLead() {
  n += 1;
  const res = await request(app).post('/api/public/lead').set('Origin', LANDING).send({
    name: 'Mona Offer', email: `mona${n}@shop.example.org`, phone: `+971 50 333 ${String(1000 + n)}`, brand: `Shop ${n}`,
    industry: 'FASHION', needs: [photo], locale: 'ar', elapsedMs: 9000,
  });
  expect(res.status).toBe(201);
  // the account manager takes it (new leads come with nobody on them)
  const l = (await prisma.lead.findUnique({ where: { token: res.body.token } }))!;
  expect((await am.patch(`/api/leads/${l.id}`).send({ accountManagerId: w.teamA.id })).status).toBe(200);
  return { ...l, accountManagerId: w.teamA.id };
}
const lead = (id: string) => prisma.lead.findUniqueOrThrow({ where: { id } });
const offer = (id: string, items = [{ serviceId: photo, qty: 2 }, { serviceId: ads, qty: 1 }]) => am.post(`/api/leads/${id}/offer`).send({ items });

async function nomodWebhook(linkId: string) {
  const payload = JSON.stringify({ type: 'charge.completed', object_id: `ch-${linkId}`, data: { id: `ch-${linkId}`, status: 'paid', link: { id: linkId } } });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = await signWebhook(SECRET, `msg-${linkId}`, ts, payload);
  return request(app).post('/api/nomod/webhook').set('content-type', 'application/json')
    .set({ 'svix-id': `msg-${linkId}`, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` }).send(payload);
}

beforeAll(async () => {
  w = await buildWorld();
  photo = (await prisma.serviceItem.create({ data: { name: 'Photo session', nameAr: 'جلسة تصوير', price: 750, active: true } })).id;
  ads = (await prisma.serviceItem.create({ data: { name: 'Ads management', nameAr: 'إدارة الإعلانات', price: 20, priceType: 'PERCENT_OF_SPEND', minSpend: 5000, active: true } })).id;
  await prisma.user.update({ where: { id: w.teamA.id }, data: { jobRoles: ['ACCOUNT_MANAGER'] } });
  am = await loginAs('teama@t.test');
});
beforeEach(() => {
  calls = [];
  paidLinks = new Set();
  Object.assign(process.env, ENV);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe('client machine: offer and payment', () => {
  it('turns the picked services into an order, a 50% invoice and a Nomod link, and sends the offer', async () => {
    const l = await newLead();
    calls = [];
    const res = await offer(l.id);
    expect(res.status).toBe(201);
    // 2 x 750 + 20% of 5000 = 2500; first payment 1250
    const order = await prisma.serviceOrder.findUniqueOrThrow({ where: { id: res.body.order.id } });
    expect(order).toMatchObject({ clientId: l.clientId, total: 2500, status: 'AWAITING_DEPOSIT', depositLink: 'https://nomod.com/pay/lnk-' + links });
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: res.body.invoice.id } });
    expect(inv).toMatchObject({ clientId: l.clientId, amount: 1250, total: 1250, status: 'SENT', visibleToClient: true });
    expect((nomodLinks()[0]!.body.items as { amount: string }[])[0]!.amount).toBe('1250.00');
    expect(nomodLinks()[0]!.body.success_url).toBe(`https://system.example.org/api/m/pay/${l.token}?done=1`);

    const after = await lead(l.id);
    expect(after).toMatchObject({ stage: 'INVOICED', orderId: order.id, invoiceId: inv.id, stopReason: 'STAGE' });
    expect(after.offerSentAt).not.toBeNull();

    expect(emails()).toHaveLength(1);
    const mail = emails()[0]!.body as { subject: string; html: string };
    expect(mail.html).toContain('جلسة تصوير × 2');
    expect(mail.html).toContain('1,250');
    expect(mail.html).toContain(`/api/m/pay/${l.token}`);
    expect(was()[0]!.body).toMatchObject({ template: { name: 'og_invoice' } });
    expect(JSON.stringify(was()[0]!.body)).toContain(l.token);

    // the list shows the offer and the funnel
    const list = await am.get('/api/leads');
    const row = list.body.items.find((i: { id: string }) => i.id === l.id);
    expect(row.offer).toMatchObject({ number: order.number, total: 2500, deposit: 1250, hasPayLink: true, status: 'AWAITING_DEPOSIT' });
    expect(row.offer.invoice.number).toBe(inv.invoiceNumber);
    expect(list.body.funnel.offered).toBeGreaterThanOrEqual(1);
  });

  it('the pay link sends the lead to the Nomod checkout; a new offer replaces the unpaid one', async () => {
    const l = await newLead();
    const first = (await offer(l.id)).body;
    const go = await request(app).get(`/api/m/pay/${l.token}`);
    expect(go.status).toBe(302);
    expect(go.headers.location).toBe(`https://nomod.com/pay/lnk-${links}`);

    calls = [];
    const second = await offer(l.id, [{ serviceId: photo, qty: 1 }]);
    expect(second.status).toBe(201);
    expect((await prisma.serviceOrder.findUniqueOrThrow({ where: { id: first.order.id } })).status).toBe('CANCELLED');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: first.invoice.id } })).status).toBe('CANCELLED');
    expect(emails()).toHaveLength(1); // the new offer goes out again
    expect((await request(app).get(`/api/m/pay/${l.token}`)).headers.location).toBe(`https://nomod.com/pay/lnk-${links}`);
    expect((await request(app).get('/api/m/pay/not-a-real-token-123456789')).status).toBe(404);
  });

  it('sends one reminder a day after an unpaid offer, inside sending hours only', async () => {
    const l = await newLead();
    await offer(l.id);
    const sentAt = (await lead(l.id)).offerSentAt!;
    calls = [];
    expect(await runOfferReminders(new Date(sentAt.getTime() + 2 * HOUR))).toBe(0); // too early
    const noonUae = new Date(Date.UTC(sentAt.getUTCFullYear(), sentAt.getUTCMonth(), sentAt.getUTCDate() + 1, 8));
    const at = noonUae.getTime() - sentAt.getTime() < DAY ? new Date(noonUae.getTime() + DAY) : noonUae;
    const night = new Date(at.getTime() + 12 * HOUR); // 00:00 in the UAE
    expect(await runOfferReminders(night)).toBe(0);
    expect(await runOfferReminders(at)).toBeGreaterThanOrEqual(1);
    expect(emails().some((e) => (e.body.to as string[])[0] === l.email)).toBe(true);
    expect(was().some((c) => JSON.stringify(c.body).includes('og_invoice_reminder'))).toBe(true);
    calls = [];
    await runOfferReminders(new Date(at.getTime() + HOUR));
    expect(emails().filter((e) => (e.body.to as string[])[0] === l.email)).toHaveLength(0); // only one
  });

  it('on payment: WON, invoice paid, client onboarding, a portal account, a kickoff item and the welcome with a password link', async () => {
    const l = await newLead();
    const { order } = (await offer(l.id)).body;
    const linkId = `lnk-${links}`;
    calls = [];
    expect((await nomodWebhook(linkId)).status).toBe(200);

    const won = await lead(l.id);
    expect(won.stage).toBe('WON');
    expect(won.paidAt).not.toBeNull();
    expect((await prisma.serviceOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('DEPOSIT_PAID');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: won.invoiceId! } })).status).toBe('PAID');
    const client = await prisma.client.findUniqueOrThrow({ where: { id: l.clientId } });
    expect(client.status).toBe('ONBOARDING');
    expect(client.clientSince).not.toBeNull();
    const items = await prisma.onboardingItem.findMany({ where: { clientId: l.clientId } });
    const kickoff = items.find((i) => i.title.startsWith('Kickoff meeting within 48 hours'))!;
    expect(kickoff.assignedToId).toBe(w.teamA.id);
    expect(kickoff.dueDate!.getTime() - won.paidAt!.getTime()).toBe(2 * DAY);
    expect(items.length).toBeGreaterThan(1);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: won.portalUserId! } });
    expect(user).toMatchObject({ role: 'CLIENT', clientId: l.clientId, email: l.email, status: 'ACTIVE' });
    const mail = emails().find((e) => (e.body.to as string[])[0] === l.email)!.body as { html: string };
    const link = /https:\/\/system\.example\.org\/set-password\?t=([A-Za-z0-9_-]+)/.exec(mail.html);
    expect(link).not.toBeNull();
    expect(was().some((c) => JSON.stringify(c.body).includes('og_portal'))).toBe(true);
    const notified = await prisma.notification.findMany({ where: { type: 'LEAD_PAID', entityId: l.clientId } });
    expect(notified.map((x) => x.userId)).toContain(w.teamA.id);

    // the same webhook again changes nothing
    calls = [];
    expect((await nomodWebhook(linkId)).status).toBe(200);
    expect(emails()).toHaveLength(0);
    expect(await prisma.user.count({ where: { email: l.email } })).toBe(1);
    // the pay link now shows the thank-you page
    const thanks = await request(app).get(`/api/m/pay/${l.token}`);
    expect(thanks.status).toBe(200);
    expect(thanks.text).toContain('وصلت الدفعة');
    // a paid lead cannot get another offer
    expect((await offer(l.id)).status).toBe(409);

    // the password link: shows who it is for, sets the password once, signs them in
    const token = decodeURIComponent(link![1]!);
    expect((await request(app).post('/api/auth/password-link').send({ token })).body.email).toBe(l.email);
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/set-password').send({ token, password: 'short' })).status).toBe(400);
    const set = await agent.post('/api/auth/set-password').send({ token, password: 'N3w-portal-pass!' });
    expect(set.status).toBe(200);
    expect(set.body.user.role).toBe('CLIENT');
    expect((await agent.get('/api/me')).status).toBe(200);
    expect((await request(app).post('/api/auth/set-password').send({ token, password: 'An0ther-pass!!' })).body.error.code).toBe('LINK_EXPIRED');
    expect((await request(app).post('/api/auth/login').send({ email: l.email, password: 'N3w-portal-pass!' })).status).toBe(200);

    // the registration form
    const empty = await agent.get('/api/intake');
    expect(empty.body.intake).toBeNull();
    expect(empty.body.defaults.companyName).toBe(l.brand);
    expect(empty.body.services.map((s: { nameAr: string }) => s.nameAr)).toEqual(['جلسة تصوير', 'إدارة الإعلانات']);
    const form = {
      companyName: l.brand, contactName: 'Mona', contactPhone: '+971500000000', website: 'https://shop.example.org', instagram: '@shop', city: 'Dubai',
      services: 'Photos for the new collection', goal: 'Double the online sales', monthlyAdBudget: 6000, targetMonthlySales: 80000,
      access: { metaBusiness: true, adAccount: true, instagram: true, store: false, analytics: false }, accessNotes: '', notes: '',
    };
    expect((await agent.put('/api/intake').send({ ...form, goal: '' })).status).toBe(400);
    expect((await agent.put('/api/intake').send(form)).status).toBe(200);
    expect((await agent.get('/api/intake')).body.intake.goal).toBe('Double the online sales');
    expect((await prisma.client.findUniqueOrThrow({ where: { id: l.clientId } })).website).toBe('https://shop.example.org');
    expect(await prisma.notification.count({ where: { type: 'CLIENT_INTAKE_SENT', entityId: l.clientId, userId: w.teamA.id } })).toBe(1);
    // staff read it; other clients cannot
    expect((await am.get(`/api/intake?clientId=${l.clientId}`)).body.intake.city).toBe('Dubai');
    expect((await am.put('/api/intake').send(form)).status).toBe(403);
    const otherClient = await loginAs('alice@alpha.test').catch(() => null);
    if (otherClient) expect((await otherClient.get('/api/intake')).body.intake).toBeNull();

    // the funnel counts the payment
    const fun = (await am.get('/api/leads?days=30')).body.funnel;
    expect(fun.paid).toBeGreaterThanOrEqual(1);
    expect(fun.paidTotal).toBeGreaterThanOrEqual(2500);
    expect(fun.per100.paid).toBeGreaterThan(0);
  });

  it('back from the checkout, the pay page asks Nomod and records the payment without waiting for the webhook', async () => {
    const l = await newLead();
    await offer(l.id);
    paidLinks.add(`lnk-${links}`);
    const back = await request(app).get(`/api/m/pay/${l.token}?done=1`);
    expect(back.status).toBe(200);
    expect(back.text).toContain('وصلت الدفعة');
    expect((await lead(l.id)).stage).toBe('WON');
  });

  it('does not take over an email that belongs to staff, and staff can resend the password link', async () => {
    const l = await newLead();
    await prisma.lead.update({ where: { id: l.id }, data: { email: 'teamb@t.test' } });
    await offer(l.id);
    await nomodWebhook(`lnk-${links}`);
    const won = await lead(l.id);
    expect(won.stage).toBe('WON');
    expect(won.portalUserId).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { email: 'teamb@t.test' } })).role).toBe('TEAM');
    expect((await prisma.leadMessage.findMany({ where: { leadId: l.id, step: 'PORTAL' } })).every((m) => m.status === 'SKIPPED')).toBe(true);
    expect((await am.post(`/api/leads/${l.id}/portal-link`)).status).toBe(409);

    const l2 = await newLead();
    await offer(l2.id);
    await nomodWebhook(`lnk-${links}`);
    calls = [];
    expect((await am.post(`/api/leads/${l2.id}/portal-link`)).status).toBe(200);
    expect(emails()).toHaveLength(1);
    expect(await prisma.userToken.count({ where: { userId: (await lead(l2.id)).portalUserId!, usedAt: null } })).toBe(1); // the older link stopped working
  });

  it('without Nomod the offer is saved but its message is skipped (no link to pay)', async () => {
    delete process.env.NOMOD_API_KEY;
    const l = await newLead();
    calls = [];
    const res = await offer(l.id);
    expect(res.status).toBe(201);
    expect(res.body.order.hasPayLink).toBe(false);
    expect(emails()).toHaveLength(0);
    const m = await prisma.leadMessage.findMany({ where: { leadId: l.id, step: 'INVOICE' } });
    expect(m.map((x) => [x.status, x.reason])).toEqual([['SKIPPED', 'NO_PAYMENT_LINK'], ['SKIPPED', 'NO_PAYMENT_LINK']]);
    expect((await am.get('/api/leads')).body.setup.nomod).toBe(false);
  });
});
