import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { runMaintenance } from '../services/maintenance';
import { buildWorld, loginAs, type Agent, type World, proof } from './helpers';

let w: World;
let admin: Agent;
let teamA: Agent;
let teamB: Agent;

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const notifs = (userId: string, type: string, entityId?: string) => prisma.notification.findMany({ where: { userId, type, ...(entityId ? { entityId } : {}) } });

beforeAll(async () => {
  w = await buildWorld();
  [admin, teamA, teamB] = await Promise.all(['admin@t.test', 'teama@t.test', 'teamb@t.test'].map((e) => loginAs(e)));
  // teamB is client A's account manager (not assigned to client A's work)
  await prisma.client.update({ where: { id: w.clientA.id }, data: { accountManagerId: w.teamB.id } });
});

describe('mandatory assignee + due date', () => {
  it('a new top-level task needs an assignee, a reviewer, a due date and an hour', async () => {
    const none = await admin.post('/api/tasks').send({ title: 'Nothing set', projectId: w.projA.id });
    expect(none.status).toBe(400);
    expect(none.body.error.fields).toEqual({ assignedToId: 'required', dueDate: 'required', dueTime: 'required', reviewerId: 'required' });
    const noDue = await admin.post('/api/tasks').send({ title: 'No due', projectId: w.projA.id, assigneeIds: [w.teamA.id] });
    expect(noDue.body.error.fields).toEqual({ dueDate: 'required', dueTime: 'required', reviewerId: 'required' });
    const noOne = await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title: 'No one', projectId: w.projA.id, assigneeIds: [], dueDate: day(2) });
    expect(noOne.body.error.fields).toEqual({ assigneeIds: 'required' });
    const ok = await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title: 'Complete', projectId: w.projA.id, assignedToId: w.teamA.id, dueDate: day(2) });
    expect(ok.status).toBe(201);
    expect(ok.body.item.receivedAt).toBeNull();
    // subtasks inherit: still fine without either
    const sub = await teamA.post('/api/tasks').send({ title: 'A piece', parentId: ok.body.item.id });
    expect(sub.status).toBe(201);
  });
});

describe('"Received"', () => {
  let id: string;
  beforeAll(async () => {
    id = (await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title: 'Reel for launch', projectId: w.projA.id, assigneeIds: [w.teamA.id], dueDate: day(1) })).body.item.id;
  });

  it('only an assignee can mark it received; it is idempotent, logged and tells the creator + account manager', async () => {
    expect((await admin.post(`/api/tasks/${id}/receive`)).status).toBe(403); // the admin is not an assignee
    expect((await teamB.post(`/api/tasks/${id}/receive`)).status).toBe(404); // out of scope
    const r = await teamA.post(`/api/tasks/${id}/receive`);
    expect(r.status).toBe(200);
    expect(r.body.item.receivedAt).toBeTruthy();
    expect(r.body.item.receivedById).toBe(w.teamA.id);
    const first = r.body.item.receivedAt;
    const again = await teamA.post(`/api/tasks/${id}/receive`);
    expect(again.status).toBe(200);
    expect(again.body.item.receivedAt).toBe(first);
    expect(await prisma.auditLog.count({ where: { action: 'TASK_RECEIVED', entityId: id } })).toBe(1);
    expect(await notifs(w.admin.id, 'TASK_RECEIVED', id)).toHaveLength(1);
    expect(await notifs(w.teamB.id, 'TASK_RECEIVED', id)).toHaveLength(1);
    expect(await notifs(w.teamA.id, 'TASK_RECEIVED', id)).toHaveLength(0);
  });

  it('starting the task counts as received', async () => {
    const t = (await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title: 'Static post', projectId: w.projA.id, assigneeIds: [w.teamA.id], dueDate: day(1) })).body.item.id;
    const res = await teamA.patch(`/api/tasks/${t}`).send({ status: 'IN_PROGRESS' });
    expect(res.status).toBe(200);
    expect(res.body.item.receivedAt).toBeTruthy();
    expect(res.body.item.receivedById).toBe(w.teamA.id);
  });

  it('My Tasks counts today\'s done / due and received / not received', async () => {
    const mk = async (title: string) => (await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title, projectId: w.projA.id, assigneeIds: [w.teamA.id], dueDate: day(0) })).body.item.id;
    const a = await mk('Today 1');
    await mk('Today 2');
    await proof(teamA, a);
    await teamA.patch(`/api/tasks/${a}`).send({ status: 'DONE' });
    const o = (await teamA.get('/api/tasks/my-overview')).body.counts;
    expect(o.dueTodayTotal).toBe(2);
    expect(o.dueTodayDone).toBe(1);
    expect(o.received + o.notReceived).toBe(o.assigned);
    expect(o.notReceived).toBeGreaterThanOrEqual(1);
  });
});

describe('not-received alert (maintenance)', () => {
  it('a TODO task assigned 4+ hours ago and not received alerts admins + the account manager once', async () => {
    const id = (await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title: 'Forgotten', projectId: w.projA.id, assigneeIds: [w.teamA.id], dueDate: day(3) })).body.item.id;
    const fresh = (await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title: 'Just assigned', projectId: w.projA.id, assigneeIds: [w.teamA.id], dueDate: day(3) })).body.item.id;
    const received = (await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title: 'Seen', projectId: w.projA.id, assigneeIds: [w.teamA.id], dueDate: day(3) })).body.item.id;
    await teamA.post(`/api/tasks/${received}/receive`);
    const old = new Date(Date.now() - 5 * 3_600_000);
    await prisma.taskAssignee.updateMany({ where: { taskId: { in: [id, received] } }, data: { createdAt: old } });

    await runMaintenance();
    expect(await notifs(w.admin.id, 'TASK_NOT_RECEIVED', id)).toHaveLength(1);
    expect(await notifs(w.teamB.id, 'TASK_NOT_RECEIVED', id)).toHaveLength(1);
    expect(await notifs(w.teamA.id, 'TASK_NOT_RECEIVED', id)).toHaveLength(0);
    expect(await prisma.notification.count({ where: { type: 'TASK_NOT_RECEIVED', entityId: { in: [fresh, received] } } })).toBe(0);

    // once: even after the 24-hour window, no second alert for the same task
    await prisma.notification.updateMany({ where: { type: 'TASK_NOT_RECEIVED' }, data: { createdAt: new Date(Date.now() - 30 * 3_600_000) } });
    await runMaintenance();
    expect(await notifs(w.admin.id, 'TASK_NOT_RECEIVED', id)).toHaveLength(1);
  });
});
