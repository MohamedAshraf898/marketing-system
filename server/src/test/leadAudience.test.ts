import crypto from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { prisma } from '../db';
import { runLeadAudience } from '../services/leadAudience';
import { app, buildWorld, loginAs, type Agent } from './helpers';

// The client machine, step 4: the leads who never replied go to Meta every week as a custom audience.
const LANDING = 'https://mohamedashraf898.github.io';
const DAY = 24 * 3600_000;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
let admin: Agent;
let am: Agent;
let n = 0;
let svc = '';

type Call = { url: string; body: Record<string, any> };
let calls: Call[] = [];
let fail: string | null = null;
const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  calls.push({ url: u, body });
  if (fail) return new Response(JSON.stringify({ error: { message: fail, code: 200 } }), { status: 400 });
  if (u.includes('/customaudiences')) return new Response(JSON.stringify({ id: '238500000000001' }));
  if (u.includes('/usersreplace')) return new Response(JSON.stringify({ audience_id: '238500000000001', num_received: body.payload.data.length, num_invalid_entries: 0 }));
  return new Response('{}', { status: 404 });
});
const created = () => calls.filter((c) => c.url.includes('/customaudiences'));
const replaced = () => calls.filter((c) => c.url.includes('/usersreplace'));

const ENV = { LEAD_AUDIENCE_AD_ACCOUNT: '1234567890', LEAD_AUDIENCE_TOKEN: 'meta_test' };

async function newLead(email: string, phone: string, ageDays: number, data: Record<string, unknown> = {}) {
  n += 1;
  const res = await request(app).post('/api/public/lead').set('Origin', LANDING).send({
    name: 'Sara Audience', email, phone, brand: `Brand ${n}`, industry: 'FASHION', needs: [svc], locale: 'ar', elapsedMs: 9000,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return prisma.lead.update({ where: { token: res.body.token }, data: { createdAt: new Date(Date.now() - ageDays * DAY), ...data } });
}

beforeAll(async () => {
  const w = await buildWorld();
  await prisma.user.update({ where: { id: w.teamA.id }, data: { jobRoles: ['ACCOUNT_MANAGER'] } });
  svc = (await prisma.serviceItem.create({ data: { name: 'Photo session', price: 750, active: true } })).id;
  admin = await loginAs('admin@t.test');
  am = await loginAs('teama@t.test');
});
beforeEach(() => {
  calls = [];
  fail = null;
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe('client machine: weekly Meta audience', () => {
  it('does nothing until the ad account is set, and says so on the leads page', async () => {
    expect(await runLeadAudience()).toEqual({ status: 'not_configured' });
    const res = await admin.get('/api/leads/audience');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ configured: false, canSync: true });
    expect((await admin.post('/api/leads/audience/sync').send({})).status).toBe(409);
    expect(calls).toHaveLength(0);
  });

  it('uploads only the leads who never replied, hashed, and replaces the audience every week', async () => {
    Object.assign(process.env, ENV);
    await newLead('  Quiet.One@Shop.Example.org ', '+971 50 444 1001', 10);
    await newLead('quiet.one@shop.example.org', '+971 50 444 1001', 12); // the same person twice: sent once
    await newLead('replied@shop.example.org', '+971 50 444 1002', 10, { repliedAt: new Date() });
    await newLead('booked@shop.example.org', '+971 50 444 1003', 10, { bookedAt: new Date() });
    await newLead('stopped@shop.example.org', '+971 50 444 1004', 10, { optedOutAt: new Date() });
    await newLead('fresh@shop.example.org', '+971 50 444 1005', 3); // the follow-ups still get their week
    await newLead('old@shop.example.org', '+971 50 444 1006', 200);

    const r = await runLeadAudience();
    expect(r).toMatchObject({ status: 'ok', count: 1, audienceId: '238500000000001' });
    expect(created()).toHaveLength(1);
    expect(created()[0]!.url).toContain('/act_1234567890/customaudiences');
    expect(created()[0]!.body).toMatchObject({ subtype: 'CUSTOM', customer_file_source: 'USER_PROVIDED_ONLY' });
    expect(created()[0]!.url).toContain('access_token=meta_test');

    const up = replaced()[0]!.body;
    expect(up.session).toMatchObject({ batch_seq: 1, last_batch_flag: true });
    expect(up.payload.schema).toEqual(['EMAIL', 'PHONE']);
    expect(up.payload.data).toEqual([[sha('quiet.one@shop.example.org'), sha('971504441001')]]);
    expect(JSON.stringify(up)).not.toContain('shop.example.org'); // nothing in the clear

    // within the week: not again
    calls = [];
    expect((await runLeadAudience()).status).toBe('not_due');
    expect(calls).toHaveLength(0);

    // the page shows it; only managers may upload by hand, and it reuses the same audience
    const st = await am.get('/api/leads/audience');
    expect(st.body).toMatchObject({ configured: true, canSync: false, audienceId: '238500000000001', lastStatus: 'ok', lastCount: 1, inAudienceNow: 2 });
    expect((await am.post('/api/leads/audience/sync').send({})).status).toBe(403);
    const now = await admin.post('/api/leads/audience/sync').send({});
    expect(now.status).toBe(200);
    expect(now.body.result).toMatchObject({ status: 'ok', count: 1 });
    expect(created()).toHaveLength(0);
    expect(replaced()).toHaveLength(1);

    // a week later the cron uploads again by itself
    calls = [];
    expect((await runLeadAudience(new Date(Date.now() + 7 * DAY))).status).toBe('ok');
    expect(replaced()).toHaveLength(1);
  });

  it('keeps Meta errors on the page instead of failing the hourly job', async () => {
    Object.assign(process.env, ENV);
    fail = '(#200) The ad account has not accepted the Custom Audience terms';
    const r = await runLeadAudience(new Date(Date.now() + 30 * DAY));
    expect(r).toMatchObject({ status: 'error' });
    const st = await admin.get('/api/leads/audience');
    expect(st.body).toMatchObject({ lastStatus: 'error' });
    expect(st.body.lastError).toContain('Custom Audience terms');

    // once the terms are accepted, the next hourly run uploads; it does not wait a week
    calls = [];
    expect((await runLeadAudience(new Date(Date.now() + 30 * DAY + 20 * 60_000))).status).toBe('not_due');
    fail = '';
    expect((await runLeadAudience(new Date(Date.now() + 30 * DAY + 60 * 60_000))).status).toBe('ok');
  });
});
