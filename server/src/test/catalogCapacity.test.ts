import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../db';
import { runCapacityAlerts, targetPer, weekRange, type JobTarget } from '../services/capacity';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

let w: World;
let admin: Agent;
let teamA: Agent;
let teamB: Agent;

const day = (d: Date) => d.toISOString().slice(0, 10);
const week = weekRange();
const midWeek = new Date(week.from.getTime() + 2 * 86_400_000); // Wednesday 00:00 UTC

beforeAll(async () => {
  w = await buildWorld();
  [admin, teamA, teamB] = await Promise.all(['admin@t.test', 'teama@t.test', 'teamb@t.test'].map((e) => loginAs(e)));
  await prisma.user.update({ where: { id: w.teamA.id }, data: { jobRole: 'DESIGNER', jobRoles: ['DESIGNER'] } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.RESEND_API_KEY;
  delete process.env.STAFF_EMAILS;
  delete process.env.MAIL_FROM;
});

describe('task templates: reviewer, work type, pieces', () => {
  it('a task made from a template inherits reviewer, work type and units', async () => {
    const bad = await admin.post('/api/task-templates').send({ name: 'Bad', taskTitle: 'x', workType: 'PODCAST' });
    expect(bad.status).toBe(400);
    const badReviewer = await admin.post('/api/task-templates').send({ name: 'Bad2', taskTitle: 'x', reviewerId: w.userA.id });
    expect(badReviewer.body.error.fields.reviewerId).toBe('invalid_choice');

    const tpl = await admin.post('/api/task-templates').send({
      name: '3 reels', taskTitle: 'Reels pack', reviewerId: w.admin.id, workType: 'REEL', units: 3, items: [{ title: 'Script' }],
    });
    expect(tpl.status).toBe(201);
    expect(tpl.body.item).toMatchObject({ reviewerId: w.admin.id, workType: 'REEL', units: 3 });

    const applied = await admin.post(`/api/task-templates/${tpl.body.item.id}/apply`).send({ projectId: w.projA.id, assigneeIds: [w.teamA.id] });
    expect(applied.status).toBe(201);
    expect(applied.body.item).toMatchObject({ reviewerId: w.admin.id, workType: 'REEL', units: 3 });
    const sub = await prisma.task.findFirst({ where: { parentId: applied.body.item.id } });
    expect(sub).toMatchObject({ reviewerId: w.admin.id, workType: null, units: null });

    const patched = await admin.patch(`/api/task-templates/${tpl.body.item.id}`).send({ workType: 'STATIC', units: null });
    expect(patched.body.item).toMatchObject({ workType: 'STATIC', units: null });
  });

  it('a task\'s work type and units can be set on create and edit', async () => {
    const t = await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title: 'Carousel', projectId: w.projA.id, assignedToId: w.teamA.id, dueDate: day(week.to), workType: 'CAROUSEL', units: 2 });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    expect(t.body.item).toMatchObject({ workType: 'CAROUSEL', units: 2 });
    const p = await admin.patch(`/api/tasks/${t.body.item.id}`).send({ workType: null, units: 3 });
    expect(p.body.item).toMatchObject({ workType: null, units: 3 });
    // whole pieces only, at least one
    for (const units of [1.5, 0, -1]) expect((await admin.patch(`/api/tasks/${t.body.item.id}`).send({ units })).status).toBe(400);
    expect((await admin.patch(`/api/tasks/${t.body.item.id}`).send({ workType: 'NOPE' })).status).toBe(400);
  });

  it('adds the 9 standard templates once (idempotent) and needs tasks.templates', async () => {
    await prisma.taskTemplate.create({ data: { name: 'Reel Over 1 Minute', taskTitle: 'My own reel' } });
    const first = await admin.post('/api/task-templates/standard').send({});
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(8); // "Reel Over 1 Minute" already existed
    const again = await admin.post('/api/task-templates/standard').send({});
    expect(again.body.created).toBe(0);
    const names = (await prisma.taskTemplate.findMany({ where: { workType: { not: null } }, select: { name: true } })).map((x) => x.name);
    expect(await prisma.taskTemplate.findFirst({ where: { name: 'Reel Under 1 Minute' } })).toMatchObject({ workType: 'REEL', estimatedHours: 1 });
    for (const n of ['Static', 'Carousel', 'Shopify store', 'Landing page', 'Page edit', 'Content plan', 'Free Audit']) expect(names).toContain(n);
    const store = await prisma.taskTemplate.findFirst({ where: { name: 'Shopify store' } });
    expect(store).toMatchObject({ workType: 'SHOPIFY_STORE', estimatedHours: 24 });
    expect(JSON.parse(store!.checklist!).length).toBeGreaterThan(3);

    await prisma.user.update({ where: { id: w.teamB.id }, data: { permissions: JSON.stringify(['tasks.view']) } });
    expect((await teamB.post('/api/task-templates/standard').send({})).status).toBe(403);
    await prisma.user.update({ where: { id: w.teamB.id }, data: { permissions: null } });
  });
});

describe('job profiles + capacity by pieces', () => {
  it('only administrators edit job profiles; members read their own roles', async () => {
    expect((await teamA.put('/api/job-profiles/DESIGNER').send({ weeklyUnitsTarget: 99 })).status).toBe(403);
    const r = await admin.put('/api/job-profiles/DESIGNER').send({ responsibilities: 'Design posts\nReview copy', weeklyUnitsTarget: 10, unitLabel: 'designs' });
    expect(r.status).toBe(200);
    expect(r.body.item).toMatchObject({ jobRole: 'DESIGNER', weeklyUnitsTarget: 10, unitLabel: 'designs' });
    expect((await admin.put('/api/job-profiles/NOPE').send({ weeklyUnitsTarget: 1 })).status).toBe(404);
    expect((await admin.get('/api/job-profiles')).body.items).toHaveLength(8);
    const mine = await teamA.get('/api/job-profiles');
    expect(mine.body.items.map((x: { jobRole: string }) => x.jobRole)).toEqual(['DESIGNER']);
  });

  it('workload shows pieces used against the weekly target', async () => {
    await prisma.task.updateMany({ data: { archivedAt: new Date() } }); // start clean
    const due = new Date(week.from.getTime() + 3 * 86_400_000);
    await prisma.task.create({ data: { title: 'Reels', clientId: w.clientA.id, assignedToId: w.teamA.id, dueDate: due, units: 3 } });
    await prisma.task.create({ data: { title: 'Post', clientId: w.clientA.id, assignedToId: w.teamA.id, dueDate: due, status: 'DONE', completedAt: new Date() } });
    await prisma.task.create({ data: { title: 'Next month', clientId: w.clientA.id, assignedToId: w.teamA.id, dueDate: new Date(week.to.getTime() + 30 * 86_400_000), units: 5 } });
    const res = await admin.get('/api/workload').query({ from: day(week.from), to: day(new Date(week.to.getTime() - 1)) });
    expect(res.status).toBe(200);
    const row = res.body.items.find((x: { user: { id: string } }) => x.user.id === w.teamA.id);
    expect(row).toMatchObject({ pieces: 4, weeklyUnitsTarget: 10, piecesTarget: 10, piecesPercent: 40, unitLabel: 'designs' });

    // a personal target overrides the role's
    const u = await admin.patch(`/api/users/${w.teamA.id}`).send({ weeklyUnitsTarget: 8, responsibilities: 'Own the brand kit' });
    expect(u.status).toBe(200);
    expect(u.body.item).toMatchObject({ weeklyUnitsTarget: 8, responsibilities: 'Own the brand kit' });
    const res2 = await admin.get('/api/workload').query({ from: day(week.from), to: day(new Date(week.to.getTime() - 1)) });
    expect(res2.body.items.find((x: { user: { id: string } }) => x.user.id === w.teamA.id)).toMatchObject({ pieces: 4, weeklyUnitsTarget: 8, piecesPercent: 50 });
  });
});

describe('job book', () => {
  it('shows a member their own book; only administrators open somebody else\'s', async () => {
    const mine = await teamA.get('/api/job-book');
    expect(mine.status).toBe(200);
    const b = mine.body.item;
    expect(b.user.id).toBe(w.teamA.id);
    expect(b.roles[0]).toMatchObject({ jobRole: 'DESIGNER', responsibilities: 'Design posts\nReview copy' });
    expect(b.personalResponsibilities).toBe('Own the brand kit');
    expect(b.weeklyTarget).toMatchObject({ target: 8, source: 'personal' });
    expect(b.month.piecesDone).toBe(1);
    expect(b.month.monthlyTarget).toBeGreaterThanOrEqual(32);

    expect((await teamA.get('/api/job-book').query({ user: w.teamB.id })).status).toBe(404);
    expect((await admin.get('/api/job-book').query({ user: w.teamA.id })).body.item.user.id).toBe(w.teamA.id);
    const client = await loginAs('alice@alpha.test');
    expect((await client.get('/api/job-book')).status).toBe(403);
  });

  it('"email me a copy" needs email to be configured, then mails the member', async () => {
    // emails to the team are off unless STAFF_EMAILS=on
    expect((await teamA.post('/api/job-book/email').send({})).body.error.code).toBe('STAFF_EMAILS_OFF');
    expect((await teamA.get('/api/job-book')).body.canEmail).toBe(false);
    process.env.STAFF_EMAILS = 'on';
    const off = await teamA.post('/api/job-book/email').send({});
    expect(off.status).toBe(400);
    expect(off.body.error.code).toBe('EMAIL_NOT_CONFIGURED');

    process.env.RESEND_API_KEY = 're_test';
    process.env.MAIL_FROM = 'OG <x@og.test>';
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const ok = await teamA.post('/api/job-book/email').send({});
    expect(ok.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(sent.to).toEqual(['teama@t.test']);
    expect(sent.html).toContain('Own the brand kit');
  });
});

describe('job targets: type, period and the monthly target on working days', () => {
  const tg = (amount: number, period: JobTarget['period'], monthlyOverride: number | null = null): JobTarget => ({ amount, kind: 'PIECES', period, monthlyOverride, unitLabel: null, source: 'role' });

  it('a month counts working days only (6 a week -> 26): designer 260, video editor 130', () => {
    expect(targetPer(tg(60, 'WEEKLY'), 6)).toEqual({ daily: 10, weekly: 60, monthly: 260 });
    expect(targetPer(tg(10, 'DAILY'), 6)).toEqual({ daily: 10, weekly: 60, monthly: 260 });
    expect(targetPer(tg(30, 'WEEKLY'), 6).monthly).toBe(130);
    expect(targetPer(tg(5, 'DAILY'), 6).monthly).toBe(130);
    expect(targetPer(tg(8, 'MONTHLY'), 6).monthly).toBe(8);
  });

  it('a monthly target typed by hand wins', () => {
    expect(targetPer(tg(60, 'WEEKLY', 250), 6).monthly).toBe(250);
    expect(targetPer(tg(0, 'WEEKLY', 12), 6).monthly).toBe(12);
  });

  it('job roles and people save the type and period; an accounts target counts the clients they are on, not pieces', async () => {
    const r = await admin.put('/api/job-profiles/MEDIA_BUYER').send({ weeklyUnitsTarget: 10, targetKind: 'ACCOUNTS', targetPeriod: 'MONTHLY' });
    expect(r.status).toBe(200);
    expect(r.body.item).toMatchObject({ weeklyUnitsTarget: 10, targetKind: 'ACCOUNTS', targetPeriod: 'MONTHLY', monthlyTarget: null });
    expect((await admin.put('/api/job-profiles/MEDIA_BUYER').send({ targetKind: 'HOURS' })).status).toBe(400);

    const before = await prisma.user.findUniqueOrThrow({ where: { id: w.teamA.id }, select: { weeklyUnitsTarget: true } });
    const u = await admin.patch(`/api/users/${w.teamA.id}`).send({ weeklyUnitsTarget: 7, targetKind: 'ACCOUNTS', targetPeriod: 'MONTHLY' });
    expect(u.body.item).toMatchObject({ weeklyUnitsTarget: 7, targetKind: 'ACCOUNTS', targetPeriod: 'MONTHLY' });
    const b = (await teamA.get('/api/job-book')).body.item;
    expect(b.target).toMatchObject({ amount: 7, kind: 'ACCOUNTS', period: 'MONTHLY', monthly: 7, source: 'personal' });
    const accounts = await prisma.clientAssignment.count({ where: { userId: w.teamA.id, client: { status: { in: ['ONBOARDING', 'ACTIVE'] } } } });
    expect(b.month).toMatchObject({ done: accounts, monthlyTarget: 7 });
    expect(b.weeklyTarget.target).toBe(0); // not pieces: capacity falls back to hours

    // hand-typed monthly target
    await admin.patch(`/api/users/${w.teamA.id}`).send({ targetKind: 'PIECES', targetPeriod: 'WEEKLY', weeklyUnitsTarget: 60, monthlyTarget: 255 });
    expect((await teamA.get('/api/job-book')).body.item.target).toMatchObject({ kind: 'PIECES', weekly: 60, monthly: 255, monthlyOverride: 255 });

    await admin.patch(`/api/users/${w.teamA.id}`).send({ weeklyUnitsTarget: before.weeklyUnitsTarget, targetKind: null, targetPeriod: null, monthlyTarget: null });
    await admin.put('/api/job-profiles/MEDIA_BUYER').send({ weeklyUnitsTarget: 0, targetKind: 'PIECES', targetPeriod: 'WEEKLY' });
  });
});

describe('CAPACITY_LOW alert', () => {
  it('from Wednesday, a member below half of the target alerts admins and operations managers once a week', async () => {
    await prisma.user.update({ where: { id: w.teamC.id }, data: { jobRole: 'OPERATIONS_MANAGER', jobRoles: ['OPERATIONS_MANAGER'] } });
    await prisma.user.update({ where: { id: w.teamA.id }, data: { weeklyUnitsTarget: 10 } }); // 4 of 10 pieces = below half
    const monday = new Date(week.from.getTime() + 12 * 3_600_000);
    expect(await runCapacityAlerts(monday)).toBe(0);
    expect(await runCapacityAlerts(midWeek)).toBe(1);
    const notes = await prisma.notification.findMany({ where: { type: 'CAPACITY_LOW', entityId: w.teamA.id } });
    expect(notes.map((n) => n.userId).sort()).toEqual([w.admin.id, w.teamC.id].sort());
    expect(JSON.parse(notes[0].data ?? "{}")).toMatchObject({ pieces: 4, target: 10, percent: 40 });
    expect(await runCapacityAlerts(new Date(midWeek.getTime() + 86_400_000))).toBe(0); // de-duplicated

    // at or above half: no alert
    await prisma.notification.deleteMany({ where: { type: 'CAPACITY_LOW' } });
    await prisma.user.update({ where: { id: w.teamA.id }, data: { weeklyUnitsTarget: 8 } });
    expect(await runCapacityAlerts(midWeek)).toBe(0);
  });
});
