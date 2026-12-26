import crypto from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { prisma } from '../db';
import { app, buildWorld, loginAs, type World } from './helpers';
import { sendStep, runLeadFollowUps, storyFor } from '../services/leadMachine';
import { waIdOf } from '../integrations/whatsapp';

const LANDING = 'https://mohamedashraf898.github.io';
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const NOON_UAE = new Date('2026-12-22T08:00:00Z'); // 12:00 in the UAE
let svc = '';
let w: World;
let n = 0;

type Call = { url: string; body: Record<string, unknown> };
let calls: Call[] = [];
const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? '{}'));
  calls.push({ url: String(url), body });
  if (String(url).includes('resend.com')) return new Response(JSON.stringify({ id: `re_${calls.length}` }), { status: 200 });
  return new Response(JSON.stringify({ messages: [{ id: `wamid.${calls.length}` }] }), { status: 200 });
});
const emails = () => calls.filter((c) => c.url.includes('resend.com'));
const was = () => calls.filter((c) => c.url.includes('graph.facebook.com'));

const ENV = {
  RESEND_API_KEY: 're_test', MAIL_FROM: 'OG <hello@ogoperation.com>', WHATSAPP_TOKEN: 'wa_test', WHATSAPP_PHONE_ID: '123',
  WHATSAPP_APP_SECRET: 'app_secret', WHATSAPP_VERIFY_TOKEN: 'verify_me', LEAD_OBJECTION_VIDEO_URL: 'https://video.example.org/omar-1min',
};

async function newLead(over: Record<string, unknown> = {}) {
  n += 1;
  const res = await request(app).post('/api/public/lead').set('Origin', LANDING).send({
    name: 'Sara Test', email: `sara${n}@brand.example.org`, phone: `+971 50 222 ${String(1000 + n)}`, brand: `Brand ${n}`,
    industry: 'BEAUTY', needs: [svc], locale: 'ar', elapsedMs: 9000, ...over,
  });
  expect(res.status).toBe(201);
  return (await prisma.lead.findUnique({ where: { token: res.body.token } }))!;
}
const age = (id: string, ms: number) => prisma.lead.update({ where: { id }, data: { createdAt: new Date(NOON_UAE.getTime() - ms) } });
const msgs = (leadId: string) => prisma.leadMessage.findMany({ where: { leadId }, orderBy: [{ step: 'asc' }, { channel: 'asc' }] });

beforeAll(async () => {
  w = await buildWorld();
  svc = (await prisma.serviceItem.create({ data: { name: 'Photo session', price: 750, active: true } })).id;
  await prisma.user.update({ where: { id: w.teamA.id }, data: { jobRoles: ['ACCOUNT_MANAGER'] } });
});
beforeEach(() => {
  calls = [];
  Object.assign(process.env, ENV);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of [...Object.keys(ENV), 'LEAD_STORIES', 'LEAD_MONTHLY_SLOTS', 'LEAD_PRICING_URL']) delete process.env[k];
});

describe('client machine: messages', () => {
  it('sends the welcome email and WhatsApp the moment the form is sent', async () => {
    const lead = await newLead();
    expect(lead.waId).toBe(waIdOf(lead.phone));
    expect(emails()).toHaveLength(1);
    const mail = emails()[0].body as { to: string[]; subject: string; html: string; reply_to?: string[]; headers: Record<string, string> };
    expect(mail.to).toEqual([lead.email]);
    expect(mail.subject).toContain('Sara');
    expect(mail.html).toContain(`thanks.html?t=${lead.token}`);
    expect(mail.html).not.toContain('background:'); // a plain letter: no coloured header or button
    expect(mail.headers['List-Unsubscribe']).toContain(`/api/m/stop/${lead.token}`);
    expect(lead.accountManagerId).not.toBeNull(); // the next account manager in turn
    expect(mail.reply_to).toEqual(['team@ogoperation.com']);
    expect(was()).toHaveLength(1);
    expect(was()[0].body).toMatchObject({ to: lead.waId, template: { name: 'og_welcome', language: { code: 'ar' } } });
    expect(JSON.stringify(was()[0].body)).toContain(lead.token);
    expect((await msgs(lead.id)).map((m) => [m.step, m.channel, m.status])).toEqual([['WELCOME', 'EMAIL', 'SENT'], ['WELCOME', 'WHATSAPP', 'SENT']]);
  });

  it('names the picked services and prices in the email of a service order, and the diagnosis only for a diagnosis', async () => {
    const ads = (await prisma.serviceItem.create({ data: { name: 'Ads management', nameAr: 'إدارة إعلانات', price: 1000, priceType: 'MONTHLY', active: true } })).id;
    const order = await newLead({ needs: [svc, ads] });
    const mail = emails()[0].body as { html: string; text: string };
    expect(mail.text).toContain('• Photo session: 750 درهم');
    expect(mail.text).toContain('• إدارة إعلانات: 1,000 درهم في الشهر');
    expect(mail.text).toContain('اجتماع الاستشارة');
    expect(mail.text).not.toContain('التشخيص');
    expect(mail.text).toContain(`t=${order.token}&lang=ar&for=order`);
    calls = [];
    await newLead({ needs: [svc, ads], locale: 'en' });
    expect((emails()[0].body as { text: string }).text).toContain('• Ads management: 1,000 AED a month');
    calls = [];
    await newLead({ needs: ['DIAGNOSE'] });
    const diag = (emails()[0].body as { text: string }).text;
    expect(diag).toContain('احجز موعد التشخيص');
    expect(diag).not.toContain('for=order');
    expect(diag).not.toContain('•');
  });

  it('follows up one person once: only their newest request', async () => {
    const first = await newLead({ needs: ['DIAGNOSE'] });
    const second = await newLead({ email: first.email.toUpperCase(), phone: '+971 50 333 9001' }); // same email, another phone
    const third = await newLead({ phone: first.phone, email: 'other@brand.example.org' }); // same phone, another email
    await age(first.id, 27 * HOUR);
    await age(second.id, 26 * HOUR);
    await age(third.id, 25 * HOUR);
    calls = [];
    await runLeadFollowUps(NOON_UAE);
    const f1 = async (id: string) => (await msgs(id)).filter((m) => m.step === 'F1').length;
    expect([await f1(first.id), await f1(second.id), await f1(third.id)]).toEqual([0, 2, 2]); // second and third share nothing
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: first.id } })).stopReason).toBe('NEWER_REQUEST');
  });

  it('stops when they booked on their other request, but not for a booking made before this one', async () => {
    const old = await newLead();
    const fresh = await newLead({ email: old.email, phone: old.phone });
    await age(old.id, 5 * DAY);
    await age(fresh.id, 25 * HOUR);
    await prisma.lead.update({ where: { id: old.id }, data: { bookedAt: new Date(NOON_UAE.getTime() - 4 * DAY) } });
    await runLeadFollowUps(NOON_UAE);
    expect((await msgs(fresh.id)).filter((m) => m.step === 'F1')).toHaveLength(2);
    await prisma.lead.update({ where: { id: old.id }, data: { bookedAt: new Date(NOON_UAE.getTime() + HOUR) } });
    await age(fresh.id, 30 * DAY + HOUR);
    await age(old.id, 31 * DAY);
    calls = [];
    await runLeadFollowUps(NOON_UAE);
    expect((await msgs(fresh.id)).filter((m) => m.step === 'F5')).toHaveLength(0);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: fresh.id } })).stopReason).toBe('OTHER_REQUEST');
  });

  it('records the welcome as skipped when no channel is set up, and sends nothing', async () => {
    for (const k of Object.keys(ENV)) delete process.env[k];
    const lead = await newLead();
    expect(calls).toHaveLength(0);
    expect((await msgs(lead.id)).every((m) => m.status === 'SKIPPED' && m.reason === 'NOT_CONFIGURED')).toBe(true);
  });

  it('sends the day 1 follow-up once, only in UAE daytime', async () => {
    const lead = await newLead();
    await age(lead.id, 25 * HOUR);
    calls = [];
    await runLeadFollowUps(new Date(NOON_UAE.getTime() + 11 * HOUR)); // 23:00 UAE: quiet
    expect(calls).toHaveLength(0);
    await runLeadFollowUps(NOON_UAE);
    const mine = calls.filter((c) => JSON.stringify(c.body).includes(lead.token) || (c.body.to as string[] | string)?.includes?.(lead.email));
    expect(mine).toHaveLength(2);
    calls = [];
    await runLeadFollowUps(NOON_UAE);
    expect(calls.filter((c) => JSON.stringify(c.body).includes(lead.token))).toHaveLength(0);
    expect((await msgs(lead.id)).filter((m) => m.step === 'F1').map((m) => m.status)).toEqual(['SENT', 'SENT']);
  });

  it('never sends a missed step late: only the latest due one goes out', async () => {
    const lead = await newLead();
    await age(lead.id, 8 * DAY); // F1, F2 and F3 are all due
    await runLeadFollowUps(NOON_UAE);
    const rows = await msgs(lead.id);
    expect(rows.filter((m) => m.step === 'F1' || m.step === 'F2').every((m) => m.status === 'SKIPPED' && m.reason === 'LATE')).toBe(true);
    expect(rows.filter((m) => m.step === 'F3').map((m) => m.status)).toEqual(['SENT', 'SENT']);
  });

  it('skips the day 3 story without one that fits, and picks the story by field and problem', async () => {
    const lead = await newLead();
    await age(lead.id, 3 * DAY + HOUR);
    await prisma.leadMessage.createMany({ data: ['EMAIL', 'WHATSAPP'].map((channel) => ({ leadId: lead.id, step: 'F1' as const, channel, status: 'SENT' as const })) });
    await runLeadFollowUps(NOON_UAE);
    expect((await msgs(lead.id)).filter((m) => m.step === 'F2').map((m) => m.reason)).toEqual(['NO_STORY', 'NO_STORY']);

    const stories = JSON.stringify([
      { industries: ['FASHION'], ar: 'قصة أزياء', en: 'Fashion story' },
      { industries: ['BEAUTY'], problems: ['ADS_NOT_SELLING'], ar: 'قصة عطور وإعلانات', en: 'Beauty ads story' },
      { industries: ['BEAUTY'], ar: 'قصة عطور', en: 'Beauty story' },
    ]);
    expect(storyFor({ industry: 'BEAUTY', problem: 'ADS_NOT_SELLING' }, stories)?.en).toBe('Beauty ads story');
    expect(storyFor({ industry: 'BEAUTY', problem: 'NO_TIME_TEAM,ADS_NOT_SELLING' }, stories)?.en).toBe('Beauty ads story');
    expect(storyFor({ industry: 'BEAUTY', problem: null }, stories)?.en).toBe('Beauty story');
    expect(storyFor({ industry: 'FOOD', problem: null }, stories)).toBeNull();
  });

  it('counts the spots left this month for day 14, and skips it without the setting', async () => {
    process.env.LEAD_MONTHLY_SLOTS = '5';
    const won = await newLead();
    await prisma.lead.update({ where: { id: won.id }, data: { stage: 'WON', stageChangedAt: NOON_UAE } });
    const lead = await newLead();
    await age(lead.id, 14 * DAY + HOUR);
    await prisma.leadMessage.createMany({ data: (['F1', 'F2', 'F3'] as const).flatMap((step) => ['EMAIL', 'WHATSAPP'].map((channel) => ({ leadId: lead.id, step, channel, status: 'SENT' as const }))) });
    calls = [];
    await runLeadFollowUps(NOON_UAE);
    const wa = was().find((c) => c.body.to === lead.waId)!;
    expect(wa.body).toMatchObject({ template: { name: 'og_f4_spots' } });
    const left = 5 - (await prisma.lead.count({ where: { stage: 'WON', stageChangedAt: { gte: new Date('2026-11-30T20:00:00Z') } } }));
    expect(JSON.stringify(wa.body)).toContain(`"text":"${left}"`);
  });

  it('a booking stops the follow-ups and sends the confirmation', async () => {
    const lead = await newLead();
    calls = [];
    const res = await request(app).post(`/api/public/lead/${lead.token}/booked`).set('Origin', LANDING).send({ ref: 'cal-1', meetingAt: '2026-12-24T10:00:00.000Z' });
    expect(res.status).toBe(201);
    const after = await prisma.lead.findUnique({ where: { id: lead.id } });
    expect(after).toMatchObject({ stage: 'BOOKED', stopReason: 'BOOKED' });
    expect(was()[0].body).toMatchObject({ template: { name: 'og_booked' } });
    await age(lead.id, 2 * DAY);
    calls = [];
    await runLeadFollowUps(NOON_UAE);
    expect(calls.filter((c) => JSON.stringify(c.body).includes(lead.token) || c.body.to === lead.waId)).toHaveLength(0);
  });

  it('the stop link shows a page, and its button stops everything', async () => {
    const lead = await newLead();
    const page = await request(app).get(`/api/m/stop/${lead.token}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('<form method="post">');
    expect(await prisma.lead.findUnique({ where: { id: lead.id }, select: { optedOutAt: true } })).toEqual({ optedOutAt: null }); // opening is not stopping
    const done = await request(app).post(`/api/m/stop/${lead.token}`).set('Origin', 'https://system.ogoperation.com');
    expect(done.status).toBe(200);
    expect(await prisma.lead.findUnique({ where: { id: lead.id } })).toMatchObject({ stopReason: 'OPTED_OUT' });
    expect((await request(app).get('/api/m/stop/not-a-real-token-at-all-xx')).status).toBe(404);
  });

  it('a WhatsApp reply (signed) stops the follow-ups and tells the account manager; a bad signature is refused', async () => {
    const lead = await newLead();
    const wamid = (await msgs(lead.id)).find((m) => m.channel === 'WHATSAPP')!.providerId!;
    const payload = JSON.stringify({ entry: [{ changes: [{ value: {
      messages: [{ from: lead.waId, type: 'text', text: { body: 'نعم، كلموني بكرة' } }],
      statuses: [{ id: wamid, status: 'failed', errors: [{ code: 131026, title: 'Message undeliverable' }] }],
    } }] }] });
    const sig = `sha256=${crypto.createHmac('sha256', ENV.WHATSAPP_APP_SECRET).update(payload).digest('hex')}`;
    const bad = await request(app).post('/api/m/whatsapp').set('content-type', 'application/json').set('x-hub-signature-256', 'sha256=00').send(payload);
    expect(bad.status).toBe(401);
    const ok = await request(app).post('/api/m/whatsapp').set('content-type', 'application/json').set('x-hub-signature-256', sig).send(payload);
    expect(ok.status).toBe(200);
    const after = await prisma.lead.findUnique({ where: { id: lead.id } });
    expect(after).toMatchObject({ stopReason: 'REPLIED', lastReply: 'نعم، كلموني بكرة' });
    expect(after?.repliedAt).toBeTruthy();
    expect(await prisma.notification.count({ where: { type: 'LEAD_REPLIED', userId: w.teamA.id, entityId: lead.requestId! } })).toBe(1);
    expect((await prisma.leadMessage.findFirst({ where: { providerId: wamid } }))?.status).toBe('FAILED');
  });

  it('answers Meta\'s webhook check only with our verify token', async () => {
    const good = await request(app).get('/api/m/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify_me', 'hub.challenge': '4242' });
    expect(good.status).toBe(200);
    expect(good.text).toBe('4242');
    expect((await request(app).get('/api/m/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' })).status).toBe(403);
  });

  it('defers a lead three days after the day 30 message', async () => {
    const lead = await newLead();
    await age(lead.id, 34 * DAY);
    await prisma.leadMessage.createMany({ data: ['EMAIL', 'WHATSAPP'].map((channel) => ({ leadId: lead.id, step: 'F5' as const, channel, status: 'SENT' as const })) });
    await runLeadFollowUps(NOON_UAE);
    expect(await prisma.lead.findUnique({ where: { id: lead.id } })).toMatchObject({ stage: 'DEFERRED', stopReason: 'FINISHED' });
  });
});

describe('client machine: the leads page', () => {
  it('admins and every account manager see every lead with its messages; others not at all', async () => {
    const lead = await newLead();
    await prisma.lead.update({ where: { id: lead.id }, data: { accountManagerId: w.teamB.id } });
    const admin = await loginAs('admin@t.test');
    const all = await admin.get('/api/leads');
    expect(all.status).toBe(200);
    const row = all.body.items.find((r: { id: string }) => r.id === lead.id);
    expect(row.messages.map((m: { step: string }) => m.step)).toContain('WELCOME');
    expect(all.body.setup).toMatchObject({ email: true, whatsapp: true });

    // every account manager sees every lead, also one assigned to another account manager
    const am = await loginAs('teama@t.test');
    const seen = await am.get('/api/leads');
    expect(seen.status).toBe(200);
    expect(seen.body.items.some((r: { id: string }) => r.id === lead.id)).toBe(true);
    expect((await am.patch(`/api/leads/${lead.id}`).send({ stage: 'MET' })).status).toBe(200);

    expect((await (await loginAs('teamc@t.test')).get('/api/leads')).status).toBe(403);
  });

  it('sets which account manager took the lead, tells them, and moves the LEAD client with it', async () => {
    const lead = await newLead();
    await prisma.user.update({ where: { id: w.teamB.id }, data: { jobRoles: ['ACCOUNT_MANAGER'] } });
    await prisma.lead.update({ where: { id: lead.id }, data: { accountManagerId: w.teamA.id } });
    const am = await loginAs('teama@t.test');
    expect((await am.get('/api/leads')).body.accountManagers.map((m: { id: string }) => m.id).sort()).toEqual([w.teamA.id, w.teamB.id].sort());

    const set = (accountManagerId: string) => am.patch(`/api/leads/${lead.id}`).send({ accountManagerId });
    expect((await set(w.teamC.id)).status).toBe(400); // not an account manager
    expect((await set(w.teamB.id)).status).toBe(200);
    expect(await prisma.lead.findUnique({ where: { id: lead.id } })).toMatchObject({ accountManagerId: w.teamB.id, stage: 'NEW', followUpStoppedAt: null });
    expect((await prisma.client.findUnique({ where: { id: lead.clientId } }))?.accountManagerId).toBe(w.teamB.id);
    const told = () => prisma.notification.findMany({ where: { type: 'LEAD_ASSIGNED', entityId: lead.requestId! }, select: { userId: true } });
    expect(await told()).toEqual([{ userId: w.teamB.id }]);
    // the same one again, or taking it yourself, tells nobody
    await set(w.teamB.id);
    await set(w.teamA.id);
    expect(await told()).toHaveLength(1);

    // an active client keeps its own account manager; a paid lead is changed on the client page
    await prisma.client.update({ where: { id: lead.clientId }, data: { status: 'ACTIVE' } });
    expect((await set(w.teamB.id)).status).toBe(200);
    expect((await prisma.client.findUnique({ where: { id: lead.clientId } }))?.accountManagerId).toBe(w.teamA.id);
    await prisma.lead.update({ where: { id: lead.id }, data: { paidAt: new Date() } });
    expect((await set(w.teamA.id)).status).toBe(409);
    await prisma.user.update({ where: { id: w.teamB.id }, data: { jobRoles: [] } });
  });

  it('a reply to a lead nobody took reaches the account managers; email replies always go to the shared inbox', async () => {
    const lead = await newLead();
    const admin = await loginAs('admin@t.test');
    await admin.post(`/api/leads/${lead.id}/replied`).send({ text: 'Hi' });
    expect(await prisma.notification.count({ where: { type: 'LEAD_REPLIED', userId: w.teamA.id, entityId: lead.requestId! } })).toBe(1);

    const taken = await newLead();
    await admin.patch(`/api/leads/${taken.id}`).send({ accountManagerId: w.teamA.id });
    calls = [];
    await sendStep((await prisma.lead.findUniqueOrThrow({ where: { id: taken.id } })), 'F1');
    expect(emails()[0].body.reply_to).toEqual(['team@ogoperation.com']); // not the account manager's own address
    expect(emails()).toHaveLength(1); // the client's; the team gets none
  });

  it('moving a lead off NEW stops its follow-ups; an email reply can be marked by hand', async () => {
    const lead = await newLead();
    const admin = await loginAs('admin@t.test');
    expect((await admin.patch(`/api/leads/${lead.id}`).send({ stage: 'NOT_FIT' })).status).toBe(200);
    expect(await prisma.lead.findUnique({ where: { id: lead.id } })).toMatchObject({ stage: 'NOT_FIT', stopReason: 'STAGE' });

    const other = await newLead();
    expect((await admin.post(`/api/leads/${other.id}/replied`).send({ text: 'Replied by email' })).status).toBe(200);
    expect(await prisma.lead.findUnique({ where: { id: other.id } })).toMatchObject({ stopReason: 'REPLIED', lastReply: 'Replied by email' });
  });
});

describe('client machine: Zoho Bookings', () => {
  const SECRET = 'zoho-secret-for-tests-0123456789';
  const zoho = (body: Record<string, unknown>, secret = SECRET) =>
    request(app).post('/api/public/bookings/zoho').set('x-og-secret', secret).send(body);
  const notes = (type: string) => prisma.notification.count({ where: { type } });
  beforeEach(() => { process.env.ZOHO_BOOKINGS_SECRET = SECRET; });
  afterEach(() => { delete process.env.ZOHO_BOOKINGS_SECRET; });

  it('refuses calls without the right secret, or when no secret is set', async () => {
    expect((await zoho({ customer_email: 'x@y.org' }, 'wrong-secret-wrong-secret-wrong-1')).status).toBe(401);
    delete process.env.ZOHO_BOOKINGS_SECRET;
    expect((await zoho({ customer_email: 'x@y.org' }, '')).status).toBe(401);
  });

  it('a booking finds the lead by email, records the meeting, stops the follow-ups and confirms once', async () => {
    const lead = await newLead();
    await prisma.lead.update({ where: { id: lead.id }, data: { stage: 'NO_REPLY' } }); // booked late, after the follow-ups
    calls = [];
    const res = await zoho({ event: 'booked', booking_id: 'OG-00012', customer_email: lead.email.toUpperCase(), customer_name: 'Sara Test', iso_start_time: '2026-12-24T14:00:00+04:00' });
    expect(res.body).toMatchObject({ matched: true, leadId: lead.id });
    const after = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(after).toMatchObject({ stage: 'BOOKED', stopReason: 'BOOKED', bookingRef: 'zoho:OG-00012' });
    expect(after.meetingAt?.toISOString()).toBe('2026-12-24T10:00:00.000Z');
    expect(was().map((c) => (c.body as { template?: { name?: string } }).template?.name)).toEqual(['og_booked']);

    // moved: new time, no second confirmation, the staff hear
    calls = [];
    await zoho({ event: 'rescheduled', booking_id: 'OG-00012', customer_email: lead.email, iso_start_time: '2026-12-25T11:00:00+04:00' });
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).meetingAt?.toISOString()).toBe('2026-12-25T07:00:00.000Z');
    expect(calls).toHaveLength(0);
    expect(await notes('LEAD_BOOKING_MOVED')).toBeGreaterThan(0);

    // canceled: the time is cleared and the staff are told to get in touch
    await zoho({ event: 'canceled', booking_id: 'OG-00012', customer_email: lead.email });
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).meetingAt).toBeNull();
    expect(await notes('LEAD_BOOKING_CANCELED')).toBeGreaterThan(0);

    // booked again: a new booking, with its confirmation and the staff told
    calls = [];
    const told = await notes('LEAD_BOOKED');
    await zoho({ event: 'booked', booking_id: 'OG-00013', customer_email: lead.email, iso_start_time: '2026-12-27T11:00:00+04:00' });
    expect(await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).toMatchObject({ stage: 'BOOKED', bookingRef: 'zoho:OG-00013', meetingAt: new Date('2026-12-27T07:00:00.000Z') });
    expect(emails()).toHaveLength(1);
    expect(await notes('LEAD_BOOKED')).toBeGreaterThan(told);
    // Zoho sends the same booking twice: nothing goes out again
    await zoho({ event: 'booked', booking_id: 'OG-00013', customer_email: lead.email, iso_start_time: '2026-12-27T11:00:00+04:00' });
    expect(emails()).toHaveLength(1);
    // the old booking's cancellation arrives late: the new meeting stays
    await zoho({ event: 'canceled', booking_id: 'OG-00012', customer_email: lead.email });
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).meetingAt?.toISOString()).toBe('2026-12-27T07:00:00.000Z');
  });

  it('a cancellation reaches the request that holds the booking, not a newer one', async () => {
    const lead = await newLead();
    await zoho({ event: 'booked', booking_id: 'OG-00020', customer_email: lead.email, iso_start_time: '2026-12-24T14:00:00+04:00' });
    const newer = await newLead({ email: lead.email, phone: lead.phone });
    const res = await zoho({ event: 'canceled', booking_id: 'OG-00020', customer_email: lead.email });
    expect(res.body.leadId).toBe(lead.id);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).bookedAt).toBeNull();
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: newer.id } })).stage).toBe('NEW');
  });

  it('falls back to the phone, and tells the staff about a booking with no lead', async () => {
    const lead = await newLead();
    const res = await zoho({ booking_id: 77, customer_email: 'other@mail.example.org', customer_contact_no: lead.phone.replace(/\s/g, '') });
    expect(res.body).toMatchObject({ matched: true, leadId: lead.id });
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).stage).toBe('BOOKED');

    const none = await zoho({ booking_id: 78, customer_email: 'nobody@mail.example.org', customer_name: 'Walk In', customer_contact_no: '' });
    expect(none.body).toEqual({ matched: false });
    expect(await notes('LEAD_BOOKED_UNKNOWN')).toBeGreaterThan(0);
  });

  it('gives the thank-you page the name, email and phone to fill in the booking form', async () => {
    const lead = await newLead();
    const res = await request(app).get(`/api/public/lead/${lead.token}`).set('Origin', LANDING);
    expect(res.body).toMatchObject({ name: 'Sara Test', email: lead.email, phone: lead.phone, booked: false });
  });
});
