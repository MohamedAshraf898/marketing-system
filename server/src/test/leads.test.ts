import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../db';
import { app, buildWorld, loginAs, PASSWORD } from './helpers';
import { hashPassword } from '../auth/password';
import { leadScore, temperature } from '../routes/leads';

const LANDING = 'https://mohamedashraf898.github.io';
let svcA = '';
let svcB = '';

const screen1 = (over: Record<string, unknown> = {}) => ({
  name: 'Ahmed Test', email: 'ahmed@brand.example.org', phone: '+971 50 111 2222', brand: 'Sand & Co',
  industry: 'FASHION', needs: [svcA], locale: 'ar', elapsedMs: 9000,
  source: { utmSource: 'meta', utmCampaign: 'dec-audit', utmContent: 'video-1', fbclid: 'abc' }, ...over,
});
const post = (path: string, b: object, origin = LANDING) => request(app).post(`/api/public${path}`).set('Origin', origin).send(b);

beforeAll(async () => {
  await buildWorld();
  const a = await prisma.serviceItem.create({ data: { name: 'Photo session', nameAr: 'جلسة تصوير', price: 1500, active: true, position: 1 } });
  const b = await prisma.serviceItem.create({ data: { name: 'Ads management', nameAr: 'إدارة الإعلانات', price: 20, priceType: 'PERCENT_OF_SPEND', minSpend: 3000, active: true, position: 2 } });
  await prisma.serviceItem.create({ data: { name: 'Hidden', price: 1, active: false } });
  svcA = a.id; svcB = b.id;
});

describe('lead score', () => {
  it('gives one point per signal and reads 4-5 hot, 2-3 warm, below cold', () => {
    expect(leadScore({ needs: ['DIAGNOSE'] })).toBe(0);
    expect(leadScore({ needs: ['x'] })).toBe(1);
    const all = leadScore({ needs: ['x'], sales: '10K_50K', adSpend: 'UNDER_2K', startWhen: 'THIS_MONTH', step2At: new Date() });
    expect(all).toBe(5);
    expect(leadScore({ needs: ['DIAGNOSE'], sales: 'UNDER_10K', adSpend: 'NONE', startWhen: 'EXPLORING', step2At: new Date() })).toBe(1);
    expect([temperature(5), temperature(4), temperature(3), temperature(2), temperature(1)]).toEqual(['HOT', 'HOT', 'WARM', 'WARM', 'COLD']);
  });
});

describe('client machine: website lead', () => {
  it('lists only the active services, for the landing origin', async () => {
    const res = await request(app).get('/api/public/services').set('Origin', LANDING);
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(LANDING);
    const names = res.body.items.map((i: { name: string }) => i.name);
    expect(names).toContain('Photo session');
    expect(names).not.toContain('Hidden');
  });

  it('screen 1 creates the lead, a LEAD client and a NEW request with the answers and the source', async () => {
    const res = await post('/lead', screen1());
    expect(res.status).toBe(201);
    expect(res.body.token).toMatch(/^[\w-]{30,}$/);
    const lead = await prisma.lead.findUnique({ where: { token: res.body.token } });
    expect(lead).toMatchObject({ stage: 'NEW', score: 1, brand: 'Sand & Co', industry: 'FASHION', utmSource: 'meta', utmCampaign: 'dec-audit', fbclid: 'abc' });
    expect(JSON.parse(lead!.needs)).toEqual([svcA]);
    const client = await prisma.client.findUnique({ where: { id: lead!.clientId } });
    expect(client).toMatchObject({ status: 'LEAD', companyName: 'Sand & Co', leadSource: 'meta' });
    const req = await prisma.request.findUnique({ where: { id: lead!.requestId! } });
    expect(req?.status).toBe('NEW');
    expect(req?.description).toContain('Photo session (1,500 AED)');
    expect(req?.description).toContain('Screen 2 skipped');
    const admins = await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } });
    expect(await prisma.notification.count({ where: { entityId: req!.id, userId: { in: admins.map((a) => a.id) } } })).toBe(admins.length);
  });

  it('screen 2 adds the answers, scores the lead again and flags a hot one', async () => {
    const { body } = await post('/lead', screen1({ email: 'hot@brand.example.org', needs: [svcB] }));
    const res = await post(`/lead/${body.token}/details`, { link: 'instagram.com/sandco', sales: '10K_50K', adSpend: 'UNDER_2K', problem: 'ADS_NOT_SELLING', startWhen: 'THIS_MONTH', message: 'Help' });
    expect(res.status).toBe(201);
    const lead = await prisma.lead.findUnique({ where: { token: body.token } });
    expect(lead).toMatchObject({ score: 5, sales: '10K_50K', problem: 'ADS_NOT_SELLING' });
    expect(lead?.step2At).toBeTruthy();
    const req = await prisma.request.findUnique({ where: { id: lead!.requestId! } });
    expect(req?.description).toContain('Lead score: 5/5 (HOT)');
    expect(req?.description).toContain('Ads management (20% of ad spend)');
    expect(await prisma.notification.count({ where: { entityId: req!.id, type: 'LEAD_HOT' } })).toBeGreaterThan(0);
  });

  it('screen 2 takes several problems, and still takes one', async () => {
    const { body } = await post('/lead', screen1({ email: 'multi@brand.example.org' }));
    const send = (problem: unknown) => post(`/lead/${body.token}/details`, { problem });
    const saved = async () => (await prisma.lead.findUnique({ where: { token: body.token } }))!;
    expect((await send(['ADS_NOT_SELLING', 'NO_TIME_TEAM', 'ADS_NOT_SELLING'])).status).toBe(201);
    const lead = await saved();
    expect(lead.problem).toBe('ADS_NOT_SELLING,NO_TIME_TEAM');
    const req = await prisma.request.findUnique({ where: { id: lead.requestId! } });
    expect(req?.description).toMatch(/Biggest problems: [^,\n]+, [^,\n]+/);
    expect((await send(['ADS_NOT_SELLING', 'NOPE'])).status).toBe(400);
    expect((await send('SITE_NOT_SELLING')).status).toBe(201);
    expect((await saved()).problem).toBe('SITE_NOT_SELLING');
    expect((await send([])).status).toBe(201);
    expect((await saved()).problem).toBeNull();
  });

  it('the new home page: no industry in step 1, the rest in one update of the same lead', async () => {
    const { industry, ...noIndustry } = screen1({ email: 'newhome@brand.example.org', needs: ['DIAGNOSE'] }) as Record<string, unknown>;
    expect(industry).toBe('FASHION');
    const { body, status } = await post('/lead', noIndustry);
    expect(status).toBe(201);
    const row = async () => (await prisma.lead.findUnique({ where: { token: body.token } }))!;
    const agent = await loginAs('admin@t.test');
    const listed = async () => (await agent.get('/api/leads')).body.items.find((i: { email: string }) => i.email === 'newhome@brand.example.org');
    expect((await row()).industry).toBeNull();
    expect((await prisma.request.findUnique({ where: { id: (await row()).requestId! } }))?.description).not.toContain('Field:');
    expect(await listed()).toMatchObject({ incomplete: true, industry: null });
    const count = await prisma.lead.count();
    const answers = { industry: 'FOOD', link: 'instagram.com/x', sales: '10K_50K', adSpend: 'NONE', problem: ['ADS_NOT_SELLING'], goal: 'More orders', decision: 'PARTNER', startWhen: 'THIS_WEEK' };
    expect((await post(`/lead/${body.token}/details`, answers)).status).toBe(201);
    expect((await post(`/lead/${body.token}/details`, { ...answers, goal: 'A new product' })).status).toBe(201);
    expect(await prisma.lead.count()).toBe(count);
    expect(await row()).toMatchObject({ industry: 'FOOD', goal: 'A new product', decision: 'PARTNER' });
    const req = await prisma.request.findUnique({ where: { id: (await row()).requestId! } });
    expect(req?.description).toContain('Goal in three months: A new product');
    expect(req?.description).toContain('Who decides: With a partner');
    expect(await listed()).toMatchObject({ incomplete: false });
    // an older page that sends no industry with the details keeps the one it had
    expect((await post(`/lead/${body.token}/details`, { sales: '10K_50K' })).status).toBe(201);
    expect((await row()).industry).toBe('FOOD');
  });

  it('a booking moves the lead to BOOKED once, and the thank-you page can read the greeting', async () => {
    const { body } = await post('/lead', screen1({ email: 'book@brand.example.org' }));
    const info = await request(app).get(`/api/public/lead/${body.token}`).set('Origin', LANDING);
    expect(info.body).toMatchObject({ firstName: 'Ahmed', email: 'book@brand.example.org', brand: 'Sand & Co', booked: false });
    expect((await post(`/lead/${body.token}/booked`, { ref: 'https://api.calendly.com/scheduled_events/X' })).status).toBe(201);
    await post(`/lead/${body.token}/booked`, { ref: 'second' });
    const lead = await prisma.lead.findUnique({ where: { token: body.token } });
    expect(lead).toMatchObject({ stage: 'BOOKED', bookingRef: 'https://api.calendly.com/scheduled_events/X' });
    expect(await prisma.notification.count({ where: { entityId: lead!.requestId!, type: 'LEAD_BOOKED' } })).toBeGreaterThan(0);
  });

  it('tells every active account manager about a new lead and its booking, not only the lead\'s own', async () => {
    const passwordHash = await hashPassword(PASSWORD);
    const am = (name: string, status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE') => prisma.user.create({
      data: { name, email: `${name}@og.example.org`, role: 'TEAM', jobRoles: ['ACCOUNT_MANAGER'], status, passwordHash },
    });
    const [a1, a2, gone] = [await am('am1'), await am('am2'), await am('am3', 'INACTIVE')];
    const { body } = await post('/lead', screen1({ email: 'allams@brand.example.org' }));
    const lead = await prisma.lead.findUnique({ where: { token: body.token } });
    const own = lead!.accountManagerId;
    const other = own === a1.id ? a2.id : a1.id;
    // the new request reaches the other account manager too, but not the inactive one
    expect(await prisma.notification.count({ where: { entityId: lead!.requestId!, type: 'NEW_REQUEST', userId: other } })).toBe(1);
    expect(await prisma.notification.count({ where: { entityId: lead!.requestId!, userId: gone.id } })).toBe(0);
    // ... and can open it: the lead on the leads page, and the request of the LEAD client, but not another active client
    const otherAgent = await loginAs(own === a1.id ? 'am2@og.example.org' : 'am1@og.example.org');
    expect((await otherAgent.get('/api/leads')).body.items.map((i: { id: string }) => i.id)).toContain(lead!.id);
    expect((await otherAgent.get(`/api/requests/${lead!.requestId}`)).status).toBe(200);
    const active = await prisma.request.findFirst({ where: { client: { status: { not: 'LEAD' } } }, select: { id: true } });
    expect((await otherAgent.get(`/api/requests/${active!.id}`)).status).toBe(404);
    await post(`/lead/${body.token}/booked`, { ref: 'all-ams' });
    const told = await prisma.notification.findMany({ where: { entityId: lead!.requestId!, type: 'LEAD_BOOKED' }, select: { userId: true } });
    const ids = told.map((n) => n.userId);
    expect(ids).toEqual(expect.arrayContaining([a1.id, a2.id]));
    expect(ids).not.toContain(gone.id);
    expect(new Set(ids).size).toBe(ids.length); // the lead's own account manager is told once
    await prisma.user.updateMany({ where: { id: { in: [a1.id, a2.id, gone.id] } }, data: { status: 'INACTIVE' } });
  });

  it('rejects bad input, unknown services, other origins, and drops bots quietly', async () => {
    const bad = await post('/lead', screen1({ email: 'nope', industry: 'CARS', needs: [] }));
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields).toMatchObject({ email: 'invalid', industry: 'invalid', needs: 'invalid' });
    expect((await post('/lead', screen1({ email: 'x@brand.example.org', needs: ['not-a-service'] }))).status).toBe(400);
    expect((await post('/lead', screen1(), 'https://evil.example.com')).status).toBe(403);
    const before = await prisma.lead.count();
    const bot = await post('/lead', screen1({ website: 'http://spam', email: 'bot@spam.example.org' }));
    expect(bot.status).toBe(201);
    expect(bot.body.token).toBeTruthy();
    expect((await post(`/lead/${bot.body.token}/details`, { sales: 'OVER_150K' })).status).toBe(201);
    expect(await prisma.lead.count()).toBe(before);
  });

  it('limits one address to 3 leads an hour', async () => {
    for (let i = 0; i < 3; i++) await post('/lead', screen1({ email: 'flood@brand.example.org' }));
    expect((await post('/lead', screen1({ email: 'flood@brand.example.org' }))).status).toBe(429);
  });
});
