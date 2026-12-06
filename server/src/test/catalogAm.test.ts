import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { hashPassword } from '../auth/password';
import { runMaintenance } from '../services/maintenance';
import { PASSWORD, buildWorld, loginAs, type Agent } from './helpers';

const DAY = 86_400_000;
const dateOnly = (offsetDays: number) => new Date(`${new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10)}T00:00:00.000Z`);

let w: Awaited<ReturnType<typeof buildWorld>>;
let amId: string;
let omId: string;
let admin: Agent;
let am: Agent;
let om: Agent;
let teamB: Agent;
let alice: Agent;
const t: Record<string, string> = {};

beforeAll(async () => {
  w = await buildWorld();
  const hash = await hashPassword(PASSWORD);
  const amUser = await prisma.user.create({ data: { name: 'Manny AM', email: 'am@t.test', role: 'TEAM', jobRole: 'ACCOUNT_MANAGER', jobRoles: ['ACCOUNT_MANAGER'], passwordHash: hash } });
  const omUser = await prisma.user.create({ data: { name: 'Olga OM', email: 'om@t.test', role: 'TEAM', jobRole: 'OPERATIONS_MANAGER', jobRoles: ['OPERATIONS_MANAGER'], passwordHash: hash } });
  amId = amUser.id;
  omId = omUser.id;
  await prisma.clientAssignment.create({ data: { userId: amId, clientId: w.clientA.id } });
  await prisma.client.update({ where: { id: w.clientA.id }, data: { accountManagerId: amId } });
  await prisma.client.update({ where: { id: w.clientB.id }, data: { accountManagerId: w.admin.id } });
  await prisma.user.update({ where: { id: w.teamA.id }, data: { weeklyCapacityHours: 20 } });

  const mk = (title: string, data: Record<string, unknown>) => prisma.task.create({ data: { title, clientId: w.clientA.id, assignedToId: w.teamA.id, ...data } as never });
  t.overdue = (await mk('A overdue', { dueDate: dateOnly(-3), status: 'IN_PROGRESS', estimatedHours: 6, receivedAt: new Date() })).id;
  t.toReceive = (await mk('A to receive', { dueDate: dateOnly(5) })).id;
  t.received = (await mk('A received', { dueDate: dateOnly(5), receivedAt: new Date() })).id;
  t.unassigned = (await mk('A unassigned', { assignedToId: null })).id;
  t.review = (await mk('A review', { status: 'REVIEW', receivedAt: new Date() })).id;
  t.done = (await mk('A done', { status: 'DONE', dueDate: dateOnly(-3) })).id;
  t.overdueB = (await prisma.task.create({ data: { title: 'B overdue', clientId: w.clientB.id, assignedToId: w.teamB.id, dueDate: dateOnly(-2) } })).id;

  await prisma.taskComment.create({ data: { taskId: t.overdue, userId: w.teamA.id, comment: 'fresh task note' } });
  await prisma.taskComment.create({ data: { taskId: t.overdue, userId: w.teamA.id, comment: 'old task note', createdAt: new Date(Date.now() - 10 * DAY) } });
  await prisma.comment.create({ data: { deliverableId: w.delA.id, clientId: w.clientA.id, userId: w.userA.id, authorType: 'CLIENT', comment: 'client on banner' } });
  await prisma.comment.create({ data: { requestId: w.reqA.id, clientId: w.clientA.id, userId: w.userA.id, authorType: 'CLIENT', comment: 'client on request' } });
  await prisma.comment.create({ data: { requestId: w.reqB.id, clientId: w.clientB.id, userId: w.userB.id, authorType: 'CLIENT', comment: 'beta on request' } });

  [admin, am, om, teamB, alice] = await Promise.all(['admin@t.test', 'am@t.test', 'om@t.test', 'teamb@t.test', 'alice@alpha.test'].map((e) => loginAs(e)));
});

describe('account manager overview', () => {
  it('is only for admins, operations managers and account managers', async () => {
    expect((await teamB.get('/api/account-manager/overview')).status).toBe(403);
    expect((await alice.get('/api/account-manager/overview')).status).toBe(403);
    expect((await am.get('/api/account-manager/overview')).status).toBe(200);
    expect((await om.get('/api/account-manager/overview')).status).toBe(200);
  });

  it('an account manager sees only their own clients, whatever managerId says', async () => {
    const res = await am.get('/api/account-manager/overview').query({ managerId: w.admin.id });
    expect(res.status).toBe(200);
    const b = res.body;
    expect(b.access).toBe('own');
    expect(b.managerId).toBe(amId);
    expect(b.managers).toEqual([]);
    expect(b.clients.map((c: { id: string }) => c.id)).toEqual([w.clientA.id]);

    const ids = (list: Array<{ id: string }>) => list.map((x) => x.id);
    expect(ids(b.overdue)).toEqual([t.overdue]);
    expect(ids(b.toReceive)).toEqual([t.toReceive]);
    expect(ids(b.inReview)).toEqual([t.review]);
    expect(ids(b.pendingDeliverables)).toEqual([w.delA.id]);

    const texts = b.comments.map((c: { comment: string }) => c.comment);
    expect(texts).toEqual(expect.arrayContaining(['fresh task note', 'client on banner', 'client on request']));
    expect(texts).not.toContain('old task note');
    expect(texts).not.toContain('beta on request');
    const banner = b.comments.find((c: { comment: string }) => c.comment === 'client on banner');
    expect(banner.link).toBe(`/deliverables/${w.delA.id}`);
    expect(b.comments.find((c: { comment: string }) => c.comment === 'fresh task note').link).toBe(`/tasks?open=${t.overdue}`);
    expect(b.comments.find((c: { comment: string }) => c.comment === 'client on request').link).toBe(`/requests/${w.reqA.id}`);
    // latest first
    const times = b.comments.map((c: { createdAt: string }) => Date.parse(c.createdAt));
    expect([...times].sort((x, y) => y - x)).toEqual(times);

    const row = b.team.find((r: { user: { id: string } }) => r.user.id === w.teamA.id);
    expect(row).toBeTruthy();
    expect(row.openTasks).toBe(4); // overdue, toReceive, received, review
    expect(row.overdueTasks).toBe(1);
    expect(row.plannedHours).toBe(6);
    expect(row.weeklyCapacityHours).toBe(20);
    expect(b.team.some((r: { user: { id: string } }) => r.user.id === w.teamB.id)).toBe(false);
  });

  it('admins and operations managers can pick any account manager (default: all)', async () => {
    const all = (await admin.get('/api/account-manager/overview')).body;
    expect(all.access).toBe('all');
    expect(all.managers.map((m: { id: string }) => m.id)).toEqual(expect.arrayContaining([amId, w.admin.id]));
    expect(all.overdue.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining([t.overdue, t.overdueB]));

    const onlyAm = (await om.get('/api/account-manager/overview').query({ managerId: amId })).body;
    expect(onlyAm.clients.map((c: { id: string }) => c.id)).toEqual([w.clientA.id]);
    expect(onlyAm.overdue.map((x: { id: string }) => x.id)).toEqual([t.overdue]);

    const onlyAdmin = (await admin.get('/api/account-manager/overview').query({ managerId: w.admin.id })).body;
    expect(onlyAdmin.clients.map((c: { id: string }) => c.id)).toEqual([w.clientB.id]);
    expect(onlyAdmin.comments.map((c: { comment: string }) => c.comment)).toEqual(['beta on request']);
  });
});

describe('overdue alerts reach the account manager and every admin', () => {
  it('notifies assignee, account manager and admins once per task per day', async () => {
    const admin2 = await prisma.user.create({ data: { name: 'Admin Two', email: 'admin2@t.test', role: 'ADMIN', passwordHash: 'x' } });
    await runMaintenance();
    await runMaintenance();
    const c = (userId: string, type: string, taskId = t.overdue) => prisma.notification.count({ where: { userId, type, entityId: taskId } });
    expect(await c(w.teamA.id, 'TASK_OVERDUE')).toBe(1);
    expect(await c(w.teamA.id, 'TASK_OVERDUE_MANAGER')).toBe(0);
    expect(await c(amId, 'TASK_OVERDUE_MANAGER')).toBe(1);
    expect(await c(w.admin.id, 'TASK_OVERDUE_MANAGER')).toBe(1);
    expect(await c(admin2.id, 'TASK_OVERDUE_MANAGER')).toBe(1);
    expect(await c(omId, 'TASK_OVERDUE_MANAGER')).toBe(0);
    const n = await prisma.notification.findFirstOrThrow({ where: { userId: amId, type: 'TASK_OVERDUE_MANAGER', entityId: t.overdue } });
    expect(JSON.parse(n.data!)).toMatchObject({ title: 'A overdue', assignee: 'Team A', client: 'Alpha Co' });
    // client B's account manager (the admin) hears about B; A's account manager does not
    expect(await c(amId, 'TASK_OVERDUE_MANAGER', t.overdueB)).toBe(0);
    expect(await c(w.admin.id, 'TASK_OVERDUE_MANAGER', t.overdueB)).toBe(1);
    // not-overdue and done tasks are never reported
    for (const id of [t.toReceive, t.done]) expect(await prisma.notification.count({ where: { type: 'TASK_OVERDUE_MANAGER', entityId: id } })).toBe(0);

    // a day later it repeats
    await prisma.notification.updateMany({ where: { entityId: t.overdue }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
    await runMaintenance();
    expect(await c(amId, 'TASK_OVERDUE_MANAGER')).toBe(2);
  });

  it('an account manager who is the assignee only gets the assignee reminder', async () => {
    const own = await prisma.task.create({ data: { title: 'AM own', clientId: w.clientA.id, assignedToId: amId, dueDate: dateOnly(-1) } });
    await runMaintenance();
    expect(await prisma.notification.count({ where: { userId: amId, entityId: own.id, type: 'TASK_OVERDUE' } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: amId, entityId: own.id, type: 'TASK_OVERDUE_MANAGER' } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: w.admin.id, entityId: own.id, type: 'TASK_OVERDUE_MANAGER' } })).toBe(1);
  });
});
