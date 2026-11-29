import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JOB_ROLE_PERMISSIONS } from '../../../shared/src/permissions';
import { prisma } from '../db';
import { setGraphFetch } from '../integrations/meta/graph';
import { open } from '../lib/secretBox';
import { runScheduledMetaSync, syncClient } from '../services/meta';
import { buildWorld, loginAs, PASSWORD, type Agent, type World } from './helpers';
import { hashPassword } from '../auth/password';

const TOKEN = 'EAAG-system-user-token-1234567890-abcd';
const CLIENT_TOKEN = 'EAAG-beta-own-token-0987654321-wxyz';
const tokensSeen: string[] = [];
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/** A tiny fake of the Graph API endpoints the sync uses. */
const calls: string[] = [];
const adRanges: string[] = [];
function fakeGraph(url: string): unknown {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/v[\d.]+\//, '');
  calls.push(path);
  if (path === 'act_111/insights' && u.searchParams.get('level') === 'campaign') adRanges.push(String(u.searchParams.get('time_range')));
  const token = u.searchParams.get('access_token');
  tokensSeen.push(String(token));
  if (token !== TOKEN && token !== 'PAGE-TOKEN' && token !== CLIENT_TOKEN) return { __status: 400, error: { message: 'Invalid OAuth access token.', code: 190 } };
  switch (path) {
    case 'me': return token === CLIENT_TOKEN ? { id: '77', name: 'Beta Owner' } : { id: '42', name: 'Agency System User' };
    case 'me/permissions': return { data: ['ads_read', 'pages_show_list', 'pages_read_engagement', 'read_insights', 'instagram_basic', 'instagram_manage_insights', 'business_management'].map((permission) => ({ permission, status: 'granted' })) };
    case 'me/adaccounts': return { data: [{ id: 'act_111', name: 'Alpha Ads', currency: 'USD', account_status: 1 }] };
    case 'me/accounts': return { data: [{ id: 'page_1', name: 'Alpha Page', instagram_business_account: { id: 'ig_1', username: 'alpha' } }] };
    case 'page_1': return u.searchParams.get('fields') === 'access_token' ? { access_token: 'PAGE-TOKEN' } : { followers_count: 5100 };
    case 'act_111/campaigns': return { data: [
      { id: 'c_1', name: 'Spring Sale', objective: 'OUTCOME_SALES', effective_status: 'ACTIVE', daily_budget: '5000' },
      { id: 'c_2', name: 'Leads', objective: 'OUTCOME_LEADS', effective_status: 'PAUSED', lifetime_budget: '100000' },
    ] };
    case 'act_111/ads': return { data: [
      { id: 'ad_1', name: 'Video A', campaign_id: 'c_1', effective_status: 'ACTIVE', creative: { thumbnail_url: 'https://cdn.example/a.jpg', object_type: 'VIDEO', title: 'Spring is here', body: '30% off', call_to_action_type: 'SHOP_NOW' } },
      { id: 'ad_2', name: 'Image B', campaign_id: 'c_1', effective_status: 'PAUSED', creative: { image_url: 'https://cdn.example/b.jpg', object_type: 'PHOTO' } },
    ] };
    case 'act_111/insights': if (u.searchParams.get('level') === 'ad') return { data: [
      { ad_id: 'ad_1', date_start: daysAgo(1), spend: '30', reach: '600', impressions: '1000', clicks: '50', inline_link_clicks: '40', actions: [{ action_type: 'omni_purchase', value: '2' }], action_values: [{ action_type: 'omni_purchase', value: '150' }] },
      { ad_id: 'ad_2', date_start: today, spend: '20.5', reach: '300', impressions: '800', clicks: '30', inline_link_clicks: '20' },
    ] };
    // campaign level (below)
    // eslint-disable-next-line no-fallthrough
    return { data: [
      { campaign_id: 'c_1', date_start: daysAgo(1), spend: '40.5', reach: '900', impressions: '1500', clicks: '80', inline_link_clicks: '60', actions: [{ action_type: 'omni_purchase', value: '3' }, { action_type: 'lead', value: '9' }], action_values: [{ action_type: 'omni_purchase', value: '210' }] },
      { campaign_id: 'c_1', date_start: today, spend: '10', reach: '200', impressions: '300', clicks: '10', inline_link_clicks: '8' },
      { campaign_id: 'c_2', date_start: today, spend: '20', reach: '400', impressions: '500', clicks: '25', actions: [{ action_type: 'lead', value: '4' }] },
    ] };
    case 'page_1/insights': {
      const metric = u.searchParams.get('metric');
      if (metric === 'page_total_media_view_unique') return { __status: 400, error: { message: 'metric deprecated', code: 100 } };
      return { data: [{ values: [{ value: 7, end_time: `${daysAgo(-1)}T08:00:00+0000` }] }] }; // a daily value ends at the start of the next day
    }
    case 'page_1/posts': return { data: [{ id: 'p_1', message: 'Hello', created_time: new Date().toISOString(), reactions: { summary: { total_count: 12 } }, comments: { summary: { total_count: 3 } }, shares: { count: 1 } }] };
    case 'ig_1': return { followers_count: 2300, media_count: 10 };
    case 'ig_1/insights': return { data: [{ name: 'reach', total_value: { value: 50 } }, { name: 'total_interactions', total_value: { value: 9 } }] };
    case 'ig_1/media': return { data: [{ id: 'm_1', caption: 'Reel', media_type: 'VIDEO', media_product_type: 'REELS', timestamp: new Date().toISOString(), like_count: 40, comments_count: 5 }] };
    case 'm_1/insights': return { data: [{ name: 'reach', values: [{ value: 800 }] }, { name: 'views', values: [{ value: 1200 }] }, { name: 'saved', values: [{ value: 7 }] }] };
    default: return { __status: 404, error: { message: `unknown ${path}`, code: 803 } };
  }
}

let w: World;
let admin: Agent, teamA: Agent, teamB: Agent, alice: Agent, accountant: Agent, designer: Agent;

beforeAll(async () => {
  setGraphFetch(async (input) => {
    const body = fakeGraph(String(input)) as any;
    const status = body.__status ?? 200;
    delete body.__status;
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  w = await buildWorld();
  const hash = await hashPassword(PASSWORD);
  await prisma.user.create({ data: { name: 'Accountant', email: 'acc@t.test', role: 'TEAM', jobRole: 'ACCOUNTANT', passwordHash: hash } });
  await prisma.user.create({ data: { name: 'Designer', email: 'des@t.test', role: 'TEAM', jobRole: 'DESIGNER', passwordHash: hash } });
  [admin, teamA, teamB, alice, accountant, designer] = await Promise.all(['admin@t.test', 'teama@t.test', 'teamb@t.test', 'alice@alpha.test', 'acc@t.test', 'des@t.test'].map((e) => loginAs(e)));
});
afterAll(() => setGraphFetch(null));

describe('job roles', () => {
  it('a job role sets the default permissions and is returned by /me', async () => {
    const me = (await accountant.get('/api/me')).body;
    const user = me.user ?? me.item ?? me;
    expect(user.jobRole).toBe('ACCOUNTANT');
    expect([...user.permissions].sort()).toEqual([...JOB_ROLE_PERMISSIONS.ACCOUNTANT].sort());
    const des = (await designer.get('/api/me')).body;
    expect((des.user ?? des.item ?? des).permissions).not.toContain('invoices.view');
  });

  it('admins set the job role and salary; the role resets for non-team users', async () => {
    const res = await admin.patch(`/api/users/${w.teamC.id}`).send({ jobRole: 'VIDEO_EDITOR', monthlySalary: 2000 });
    expect(res.status).toBe(200);
    expect(res.body.item).toMatchObject({ jobRole: 'VIDEO_EDITOR', monthlySalary: 2000 });
    expect(res.body.item.permissions).toEqual(expect.arrayContaining(JOB_ROLE_PERMISSIONS.VIDEO_EDITOR));
    expect((await admin.patch(`/api/users/${w.teamC.id}`).send({ jobRole: 'PILOT' })).status).toBe(400);
    expect((await teamA.patch(`/api/users/${w.teamC.id}`).send({ jobRole: 'DESIGNER' })).status).toBe(403);
  });

  it('a team member can have several job roles: permissions add up, the first is the main one', async () => {
    const res = await admin.patch(`/api/users/${w.teamC.id}`).send({ jobRoles: ['DESIGNER', 'ACCOUNTANT', 'DESIGNER'] });
    expect(res.status).toBe(200);
    expect(res.body.item).toMatchObject({ jobRole: 'DESIGNER', jobRoles: ['DESIGNER', 'ACCOUNTANT'] });
    const both = new Set([...JOB_ROLE_PERMISSIONS.DESIGNER, ...JOB_ROLE_PERMISSIONS.ACCOUNTANT]);
    expect([...res.body.item.permissions].sort()).toEqual([...both].sort());

    // the member's own session sees the combined permissions, and the accountant role opens every client's invoices
    const teamC = await loginAs('teamc@t.test');
    const me = (await teamC.get('/api/me')).body;
    expect((me.user ?? me.item ?? me).jobRoles).toEqual(['DESIGNER', 'ACCOUNTANT']);
    expect((await teamC.get('/api/invoices')).status).toBe(200);

    // the performance filter finds a member by any of their roles
    const hash = await hashPassword(PASSWORD);
    await prisma.user.create({ data: { name: 'Ops2', email: 'ops2@t.test', role: 'TEAM', jobRole: 'OPERATIONS_MANAGER', jobRoles: ['OPERATIONS_MANAGER'], passwordHash: hash } });
    const ops = await loginAs('ops2@t.test');
    const perf = await ops.get('/api/team-performance?jobRole=ACCOUNTANT');
    expect(perf.body.items.map((i: any) => i.user.id)).toContain(w.teamC.id);

    // media buyers run the ads: campaigns, Meta and ad budgets, but no invoices or profit
    const mb = await admin.patch(`/api/users/${w.teamC.id}`).send({ jobRoles: ['MEDIA_BUYER'] });
    expect(mb.body.item.jobRole).toBe('MEDIA_BUYER');
    expect(mb.body.item.permissions).toEqual(expect.arrayContaining(['campaigns.create', 'campaigns.edit', 'meta.manage', 'budgets.manage']));
    expect(mb.body.item.permissions).not.toContain('invoices.view');
    expect(mb.body.item.permissions).not.toContain('profit.view');

    // the older single jobRole field still works; an empty list removes every role
    expect((await admin.patch(`/api/users/${w.teamC.id}`).send({ jobRole: 'WEB_DEVELOPER' })).body.item).toMatchObject({ jobRole: 'WEB_DEVELOPER', jobRoles: ['WEB_DEVELOPER'] });
    expect((await admin.patch(`/api/users/${w.teamC.id}`).send({ jobRoles: [] })).body.item).toMatchObject({ jobRole: null, jobRoles: [] });
    expect((await admin.patch(`/api/users/${w.teamC.id}`).send({ jobRoles: ['PILOT'] })).status).toBe(400);
  });

  it('accountants see the invoices of every client, designers none', async () => {
    await prisma.invoice.create({ data: { clientId: w.clientB.id, invoiceNumber: 'INV-T-1', issueDate: new Date(), dueDate: new Date(), amount: 100, total: 100, status: 'SENT' } });
    expect((await accountant.get('/api/invoices')).body.items.length).toBeGreaterThan(0);
    expect((await designer.get('/api/invoices')).status).toBe(403);
  });
});

describe('Meta automation', () => {
  it('only admins connect; a bad token is rejected; the token is stored encrypted', async () => {
    expect((await teamA.put('/api/meta/connection').send({ token: TOKEN })).status).toBe(403);
    const bad = await admin.put('/api/meta/connection').send({ token: 'not-a-valid-token-xxxxxxxxxxxx' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('META_AUTH');
    const ok = await admin.put('/api/meta/connection').send({ token: TOKEN });
    expect(ok.status).toBe(200);
    expect(ok.body.item).toMatchObject({ connected: true, metaUserName: 'Agency System User', tokenHint: 'abcd', missingScopes: [] });
    const row = await prisma.metaConnection.findUniqueOrThrow({ where: { id: 'singleton' } });
    expect(row.tokenEnc).not.toContain(TOKEN);
    expect(open(row.tokenEnc)).toBe(TOKEN);
    expect(JSON.stringify(ok.body)).not.toContain(TOKEN);
  });

  it('linking a client pulls campaigns, daily results, page + instagram stats and posts', async () => {
    const assets = await admin.get('/api/meta/assets');
    expect(assets.body.item.adAccounts[0]).toMatchObject({ id: 'act_111', name: 'Alpha Ads' });
    const res = await admin.put(`/api/meta/links/${w.clientA.id}`).send({ adAccountId: 'act_111', pageId: 'page_1', instagramId: 'ig_1' });
    expect(res.status).toBe(200);
    expect(res.body.item.pageTokenEnc).toBeUndefined();
    expect(res.body.sync.errors).toEqual([]);

    const camps = await prisma.campaign.findMany({ where: { clientId: w.clientA.id, platform: 'META', campaignExternalId: { not: null } }, orderBy: { name: 'asc' } });
    expect(camps.map((c) => [c.name, c.objective, c.status, c.budget])).toEqual([['Leads', 'LEADS', 'PAUSED', 1000], ['Spring Sale', 'SALES', 'RUNNING', 50]]);
    const spring = camps.find((c) => c.name === 'Spring Sale')!;
    const reports = await prisma.report.findMany({ where: { campaignId: spring.id }, orderBy: { date: 'asc' } });
    expect(reports).toHaveLength(2);
    // purchases win over leads (never added together); link clicks are used; ratios derived on the server
    expect(reports[0]).toMatchObject({ spend: 40.5, clicks: 60, conversions: 3, conversionValue: 210, roas: 5.1852 });
    expect(spring.spent).toBe(50.5);

    const fb = await prisma.socialDaily.findFirst({ where: { clientId: w.clientA.id, channel: 'FACEBOOK', date: new Date(`${today}T00:00:00Z`) } });
    expect(fb).toMatchObject({ followers: 5100, reach: 7 }); // fell back to the older metric name
    const ig = await prisma.socialDaily.findFirst({ where: { clientId: w.clientA.id, channel: 'INSTAGRAM', date: new Date(`${today}T00:00:00Z`) } });
    expect(ig).toMatchObject({ followers: 2300, reach: 50, engagement: 9 });
    const reel = await prisma.socialPost.findFirstOrThrow({ where: { externalId: 'm_1' } });
    expect(reel).toMatchObject({ mediaType: 'REEL', reach: 800, views: 1200, saves: 7, likes: 40 });
    expect(calls).toContain('page_1/insights');

    // creatives: every ad with its image and its own results, ranked by spend, for any period
    const ads = await admin.get(`/api/meta/campaigns/${spring.id}/creatives`).query({ days: 30 });
    expect(ads.status).toBe(200);
    expect(ads.body.items.map((a: any) => [a.name, a.image, a.format, a.results.spend, a.results.conversions])).toEqual([
      ['Video A', 'https://cdn.example/a.jpg', 'VIDEO', 30, 2],
      ['Image B', 'https://cdn.example/b.jpg', 'PHOTO', 20.5, 0],
    ]);
    expect(ads.body.items[0]).toMatchObject({ headline: 'Spring is here', callToAction: 'SHOP_NOW' });
    expect(ads.body.items[0].results.roas).toBe(5);
    // a custom range: only yesterday
    const one = await admin.get(`/api/meta/campaigns/${spring.id}/creatives`).query({ from: daysAgo(1), to: daysAgo(1) });
    expect(one.body.items.map((a: any) => [a.name, a.results.spend])).toEqual([['Video A', 30], ['Image B', 0]]);
    expect((await admin.get(`/api/meta/campaigns/${spring.id}/creatives`).query({ from: 'nope', to: today })).status).toBe(400);
    // the overview takes a custom range too (and refuses a backwards or over-long one)
    const ov = await admin.get('/api/meta/overview').query({ clientId: w.clientA.id, from: daysAgo(1), to: daysAgo(1) });
    expect(ov.body.range).toMatchObject({ from: daysAgo(1), to: daysAgo(1), days: 1 });
    expect(ov.body.ads.totals.spend).toBe(40.5);
    expect((await admin.get('/api/meta/overview').query({ from: today, to: daysAgo(3) })).status).toBe(400);
    expect((await admin.get('/api/meta/overview').query({ from: '2020-01-01', to: today })).status).toBe(400);
    // the client who owns the campaign sees them; another client's campaign is not found
    expect((await alice.get(`/api/meta/campaigns/${spring.id}/creatives`)).status).toBe(200);
  });

  it('a manual sync of one client re-reads 90 days of campaign results; the scheduled one only the last week', async () => {
    adRanges.length = 0;
    expect((await admin.post('/api/meta/sync').send({ clientId: w.clientA.id })).status).toBe(200);
    expect(JSON.parse(adRanges[0]).since).toBe(daysAgo(89));
    adRanges.length = 0;
    await syncClient(w.clientA.id);
    expect(JSON.parse(adRanges[0]).since).toBe(daysAgo(6));
  });

  it('syncing again changes nothing (upserts only)', async () => {
    const before = await Promise.all([prisma.report.count(), prisma.campaign.count(), prisma.socialDaily.count(), prisma.socialPost.count()]);
    const r = await syncClient(w.clientA.id);
    expect(r.errors).toEqual([]);
    expect(await Promise.all([prisma.report.count(), prisma.campaign.count(), prisma.socialDaily.count(), prisma.socialPost.count()])).toEqual(before);
  });

  it('the scheduled run only syncs clients that are due', async () => {
    expect(await runScheduledMetaSync()).toHaveLength(0); // just synced
    await prisma.metaLink.update({ where: { clientId: w.clientA.id }, data: { lastSyncAt: new Date(Date.now() - 24 * 3_600_000) } });
    expect(await runScheduledMetaSync()).toHaveLength(1);
  });

  it('the overview is scoped: team sees assigned clients, clients see only their own', async () => {
    const mine = await teamA.get(`/api/meta/overview?clientId=${w.clientA.id}&days=30`);
    expect(mine.status).toBe(200);
    expect(mine.body.ads.totals.spend).toBe(70.5);
    expect(mine.body.instagram.followers).toBe(2300);
    expect(mine.body.topPosts.length).toBeGreaterThan(0);
    expect((await teamB.get(`/api/meta/overview?clientId=${w.clientA.id}`)).status).toBe(404);
    expect((await teamB.get('/api/meta/overview')).body.ads.totals.spend).toBe(0);
    const portal = await alice.get(`/api/meta/overview?clientId=${w.clientB.id}`); // ignored: a client is pinned to their company
    expect(portal.body.ads.totals.spend).toBe(70.5);
    expect(portal.body.topPosts[0].client).toBeUndefined();
    expect((await designer.get('/api/meta/overview')).status).toBe(403);
  });

  it('a revoked token is reported on the link, not thrown at the scheduler', async () => {
    const row = await prisma.metaConnection.findUniqueOrThrow({ where: { id: 'singleton' } });
    const { seal } = await import('../lib/secretBox');
    await prisma.metaConnection.update({ where: { id: 'singleton' }, data: { tokenEnc: seal('revoked-token') } });
    const r = await syncClient(w.clientA.id);
    expect(r.errors.join()).toMatch(/Invalid OAuth/);
    expect((await prisma.metaLink.findUniqueOrThrow({ where: { clientId: w.clientA.id } })).lastSyncError).toMatch(/Invalid OAuth/);
    await prisma.metaConnection.update({ where: { id: 'singleton' }, data: { tokenEnc: row.tokenEnc } });
  });

  it('a client can have its own Meta token, used only for that client', async () => {
    expect((await teamA.put(`/api/meta/clients/${w.clientB.id}/token`).send({ token: CLIENT_TOKEN })).status).not.toBe(200);
    expect((await admin.put(`/api/meta/clients/${w.clientB.id}/token`).send({ token: 'not-a-valid-token-xxxxxxxxxxxx' })).status).toBe(400);
    const res = await admin.put(`/api/meta/clients/${w.clientB.id}/token`).send({ token: CLIENT_TOKEN });
    expect(res.status).toBe(200);
    expect(res.body.item).toEqual({ tokenHint: 'wxyz', tokenUserName: 'Beta Owner', ownToken: true });
    const stored = await prisma.metaLink.findUniqueOrThrow({ where: { clientId: w.clientB.id } });
    expect(stored.tokenEnc).not.toContain(CLIENT_TOKEN);
    expect(open(stored.tokenEnc!)).toBe(CLIENT_TOKEN);

    // the account list and the sync for client B use B's token; client A still uses the agency token
    tokensSeen.length = 0;
    expect((await admin.get(`/api/meta/assets?clientId=${w.clientB.id}`)).body.item.adAccounts).toHaveLength(1);
    const link = await admin.put(`/api/meta/links/${w.clientB.id}`).send({ adAccountId: 'act_111', pageId: null, instagramId: null });
    expect(link.status).toBe(200);
    expect(tokensSeen.every((t) => t === CLIENT_TOKEN)).toBe(true);
    tokensSeen.length = 0;
    await syncClient(w.clientA.id);
    expect(tokensSeen).not.toContain(CLIENT_TOKEN);

    const links = (await admin.get('/api/meta/links')).body;
    const b = links.items.find((i: any) => i.clientId === w.clientB.id);
    expect(b.link).toMatchObject({ ownToken: true, tokenHint: 'wxyz', tokenUserName: 'Beta Owner', adAccountId: 'act_111' });
    expect(b.link.tokenEnc).toBeUndefined();
    expect(JSON.stringify(links)).not.toContain(CLIENT_TOKEN);

    // without the agency connection, clients with their own token keep syncing
    const agency = await prisma.metaConnection.findUniqueOrThrow({ where: { id: 'singleton' } });
    await prisma.metaConnection.delete({ where: { id: 'singleton' } });
    await prisma.metaLink.updateMany({ data: { lastSyncAt: null } });
    const results = await runScheduledMetaSync();
    expect(results.map((r) => r.clientId)).toEqual([w.clientB.id]);
    expect(results[0].errors).toEqual([]);
    await prisma.metaConnection.create({ data: agency });

    // removing the client's token takes it back to the agency connection; its accounts are picked again
    expect((await admin.delete(`/api/meta/clients/${w.clientB.id}/token`)).status).toBe(200);
    expect(await prisma.metaLink.findUniqueOrThrow({ where: { clientId: w.clientB.id } })).toMatchObject({ tokenEnc: null, adAccountId: null });
  });
});

describe('accounting', () => {
  const month = today.slice(0, 7);

  it('budgets warn at 80% and 100% of the real Meta spend, once per level', async () => {
    expect((await designer.put(`/api/accounting/ad-budgets/${w.clientA.id}`).send({ month, amount: 80 })).status).toBe(403);
    const set = await accountant.put(`/api/accounting/ad-budgets/${w.clientA.id}`).send({ month, amount: 80 });
    expect(set.status).toBe(200);
    expect(set.body.item.alertLevel).toBe(0);
    const row = (await accountant.get(`/api/accounting/ad-budgets?month=${month}`)).body.items.find((i: any) => i.clientId === w.clientA.id);
    expect(row.budget).toBe(80);
    expect(row.spent).toBeGreaterThanOrEqual(70.5);
    expect((await prisma.adBudget.findFirstOrThrow({ where: { clientId: w.clientA.id } })).alertLevel).toBe(80);
    const warned = await prisma.notification.count({ where: { type: 'AD_BUDGET_WARNING', entityId: w.clientA.id } });
    expect(warned).toBeGreaterThan(0);
    await syncClient(w.clientA.id);
    expect(await prisma.notification.count({ where: { type: 'AD_BUDGET_WARNING', entityId: w.clientA.id } })).toBe(warned);
  });

  it('expenses: validation, totals, permissions; salaries are generated once per month', async () => {
    expect((await designer.post('/api/accounting/expenses').send({ date: today, category: 'SOFTWARE', description: 'Figma', amount: 15 })).status).toBe(403);
    expect((await accountant.post('/api/accounting/expenses').send({ date: today, category: 'NOPE', description: 'x', amount: 1 })).status).toBe(400);
    expect((await accountant.post('/api/accounting/expenses').send({ date: today, category: 'SOFTWARE', description: 'Figma', amount: -1 })).status).toBe(400);
    const e = await accountant.post('/api/accounting/expenses').send({ date: today, category: 'FREELANCER', description: 'Photographer', amount: 120.456, clientId: w.clientA.id });
    expect(e.status).toBe(201);
    expect(e.body.item.amount).toBe(120.46);
    await accountant.post('/api/accounting/expenses').send({ date: today, category: 'RENT', description: 'Office', amount: 500 });
    await prisma.user.update({ where: { id: w.teamA.id }, data: { monthlySalary: 1600, weeklyCapacityHours: 40 } });
    const g1 = await accountant.post('/api/accounting/salaries/generate').send({ month });
    expect(g1.body.created).toBeGreaterThanOrEqual(1);
    expect((await accountant.post('/api/accounting/salaries/generate').send({ month })).body.created).toBe(0);
    const list = await accountant.get(`/api/accounting/expenses?from=${month}-01&to=${today}`);
    expect(list.body.totalAmount).toBeGreaterThanOrEqual(120.46 + 500 + 1600);
  });

  it('profit per client = revenue - direct costs - tracked team time', async () => {
    await prisma.invoice.create({ data: { clientId: w.clientA.id, invoiceNumber: 'INV-T-2', issueDate: new Date(), dueDate: new Date(), amount: 1000, tax: 140, total: 1140, status: 'PAID', paidAt: new Date() } });
    await prisma.invoice.create({ data: { clientId: w.clientA.id, invoiceNumber: 'INV-T-3', issueDate: new Date(), dueDate: new Date(), amount: 999, total: 999, status: 'DRAFT' } });
    const start = new Date();
    await prisma.timeEntry.create({ data: { userId: w.teamA.id, clientId: w.clientA.id, startedAt: start, endedAt: new Date(start.getTime() + 2 * 3_600_000), durationSec: 7200 } });
    const res = await accountant.get(`/api/accounting/profit?month=${month}`);
    expect(res.status).toBe(200);
    const a = res.body.items.find((i: any) => i.clientId === w.clientA.id);
    const hourly = 1600 / ((40 * 52) / 12);
    expect(a).toMatchObject({ revenue: 1000, collected: 1140, directCosts: 120.46, hours: 2 });
    expect(a.teamCost).toBeCloseTo(2 * hourly, 1);
    expect(a.profit).toBeCloseTo(1000 - 120.46 - 2 * hourly, 1);
    expect(res.body.totals.overhead).toBe(500);
    expect((await designer.get(`/api/accounting/profit?month=${month}`)).status).toBe(403);
    expect((await alice.get(`/api/accounting/profit?month=${month}`)).status).toBe(403);
    const trend = await accountant.get('/api/accounting/trend?months=3');
    expect(trend.body.items).toHaveLength(3);
    expect(trend.body.items.at(-1).month).toBe(month);
  });
});

describe('team performance (operations manager)', () => {
  it('only operations managers / admins see it; numbers and flags follow visible rules', async () => {
    const hash = await hashPassword(PASSWORD);
    await prisma.user.create({ data: { name: 'Ops', email: 'ops@t.test', role: 'TEAM', jobRole: 'OPERATIONS_MANAGER', passwordHash: hash } });
    const ops = await loginAs('ops@t.test');
    expect((await designer.get('/api/team-performance')).status).toBe(403);
    expect((await alice.get('/api/team-performance')).status).toBe(403);

    const past = new Date(Date.now() - 5 * 86_400_000);
    for (let i = 0; i < 3; i++) {
      const t = await prisma.task.create({ data: { title: `Late ${i}`, clientId: w.clientA.id, status: 'TODO', dueDate: past, createdById: w.admin.id, assignedToId: w.teamB.id } });
      await prisma.taskAssignee.create({ data: { taskId: t.id, userId: w.teamB.id } });
    }
    const res = await ops.get('/api/team-performance');
    expect(res.status).toBe(200);
    const b = res.body.items.find((i: any) => i.user.id === w.teamB.id);
    expect(b.overdue).toBe(3);
    expect(b.flags).toContain('overdue');
    expect(res.body.items[0].flags.length).toBeGreaterThan(0); // people needing attention come first
    expect(res.body.totals.needsAttention).toBeGreaterThan(0);
    expect((await ops.get('/api/team-performance?from=2026-05-02&to=2026-05-01')).status).toBe(400);
  });
});
