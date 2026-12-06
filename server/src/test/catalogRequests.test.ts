import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

let w: World;
let admin: Agent;
let teamA: Agent;
let teamB: Agent;
let teamC: Agent;
let alice: Agent;
let taskId: string;
let otherTaskId: string;

const D = (s: string) => new Date(`${s}T00:00:00Z`);

beforeAll(async () => {
  w = await buildWorld();
  // teamB is client A's account manager, teamC is an operations manager
  await prisma.client.update({ where: { id: w.clientA.id }, data: { accountManagerId: w.teamB.id } });
  await prisma.user.update({ where: { id: w.teamC.id }, data: { jobRole: 'OPERATIONS_MANAGER', jobRoles: ['OPERATIONS_MANAGER'] } });
  const t = await prisma.task.create({ data: { title: 'Write captions', clientId: w.clientA.id, assignedToId: w.teamA.id, createdById: w.admin.id, dueDate: D('2026-12-10') } });
  await prisma.taskAssignee.create({ data: { taskId: t.id, userId: w.teamA.id } });
  taskId = t.id;
  const o = await prisma.task.create({ data: { title: 'Not mine', clientId: w.clientB.id, assignedToId: w.teamB.id, createdById: w.admin.id, dueDate: D('2026-12-10') } });
  otherTaskId = o.id;
  [admin, teamA, teamB, teamC, alice] = await Promise.all(['admin@t.test', 'teama@t.test', 'teamb@t.test', 'teamc@t.test', 'alice@alpha.test'].map((e) => loginAs(e)));
});

describe('staff requests', () => {
  it('clients cannot use it; my open tasks are listed for the picker', async () => {
    expect((await alice.get('/api/staff-requests')).status).toBe(403);
    const mine = await teamA.get('/api/staff-requests/my-tasks');
    expect(mine.body.items.map((x: { id: string }) => x.id)).toEqual([taskId]);
  });

  it('validates postponement requests', async () => {
    expect((await teamA.post('/api/staff-requests').send({ type: 'TASK_POSTPONE', taskId: otherTaskId, requestedDate: '2026-12-20', reason: 'Need time' })).status).toBe(400);
    expect((await teamA.post('/api/staff-requests').send({ type: 'TASK_POSTPONE', taskId, requestedDate: '2026-12-10', reason: 'Need time' })).body.error.code).toBe('DATE_NOT_LATER');
    expect((await teamA.post('/api/staff-requests').send({ type: 'TASK_POSTPONE', taskId, requestedDate: '2026-12-20', reason: '' })).status).toBe(400);
    expect((await teamA.post('/api/staff-requests').send({ type: 'ADVANCE', reason: 'Rent' })).status).toBe(400);
  });

  let postponeId: string;
  it('a postponement notifies the account manager, creator, ops managers and admins', async () => {
    const res = await teamA.post('/api/staff-requests').send({ type: 'TASK_POSTPONE', taskId, requestedDate: '2026-12-20', reason: 'Waiting on client assets' });
    expect(res.status).toBe(201);
    expect(res.body.item).toMatchObject({ type: 'TASK_POSTPONE', status: 'PENDING', requestedDate: '2026-12-20', task: { id: taskId, dueDate: '2026-12-10' }, permissions: { canDecide: false, canCancel: true } });
    postponeId = res.body.item.id;
    for (const u of [w.admin.id, w.teamB.id, w.teamC.id]) expect(await prisma.notification.count({ where: { userId: u, type: 'STAFF_REQUEST_CREATED', entityId: postponeId } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: w.teamA.id, type: 'STAFF_REQUEST_CREATED' } })).toBe(0);
    expect((await teamA.post('/api/staff-requests').send({ type: 'TASK_POSTPONE', taskId, requestedDate: '2026-12-22', reason: 'Again please' })).body.error.code).toBe('ALREADY_REQUESTED');
  });

  it('reviewers see it in their review box; the requester cannot decide it', async () => {
    const review = await teamB.get('/api/staff-requests?box=review');
    expect(review.body.canReview).toBe(true);
    expect(review.body.pendingReview).toBe(1);
    expect(review.body.items[0]).toMatchObject({ id: postponeId, permissions: { canDecide: true } });
    expect((await teamC.get('/api/staff-requests?box=review')).body.items).toHaveLength(1);
    expect((await teamA.post(`/api/staff-requests/${postponeId}/approve`).send({})).status).toBe(403);
  });

  it('approval moves the due date through the task update path and tells the requester', async () => {
    const res = await teamB.post(`/api/staff-requests/${postponeId}/approve`).send({ note: 'OK, last time' });
    expect(res.status).toBe(200);
    expect(res.body.item).toMatchObject({ status: 'APPROVED', reviewer: { id: w.teamB.id }, reviewNote: 'OK, last time' });
    const t = await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(t.dueDate?.toISOString().slice(0, 10)).toBe('2026-12-20');
    expect(await prisma.auditLog.count({ where: { action: 'TASK_DUE_DATE_CHANGED', entityId: taskId, userId: w.teamB.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: w.teamA.id, type: 'STAFF_REQUEST_DECIDED', entityId: postponeId } })).toBe(1);
    expect((await teamC.post(`/api/staff-requests/${postponeId}/reject`).send({})).body.error.code).toBe('INVALID_STATE');
  });

  let advanceId: string;
  it('administrative requests go to admins only, and the amount stays private', async () => {
    const res = await teamA.post('/api/staff-requests').send({ type: 'ADVANCE', amount: 1500, reason: 'Family emergency' });
    expect(res.status).toBe(201);
    expect(res.body.item.amount).toBe(1500);
    advanceId = res.body.item.id;
    expect(await prisma.notification.count({ where: { entityId: advanceId, type: 'STAFF_REQUEST_CREATED' } })).toBe(1);
    expect(await prisma.notification.count({ where: { entityId: advanceId, userId: w.admin.id } })).toBe(1);
    expect((await teamC.get(`/api/staff-requests/${advanceId}`)).status).toBe(404);
    expect((await teamC.post(`/api/staff-requests/${advanceId}/approve`).send({})).status).toBe(404);
    expect((await teamC.get('/api/staff-requests?box=review')).body.items.some((x: { id: string }) => x.id === advanceId)).toBe(false);
    const adminView = await admin.get(`/api/staff-requests/${advanceId}`);
    expect(adminView.body.item).toMatchObject({ amount: 1500, permissions: { canDecide: true } });
  });

  it('the requester can cancel while pending, then nobody can decide it', async () => {
    expect((await teamB.post(`/api/staff-requests/${advanceId}/cancel`).send({})).status).toBe(404);
    const res = await teamA.post(`/api/staff-requests/${advanceId}/cancel`).send({});
    expect(res.body.item.status).toBe('CANCELLED');
    expect((await admin.post(`/api/staff-requests/${advanceId}/approve`).send({})).body.error.code).toBe('INVALID_STATE');
  });

  it('admin rejects with a note; my list shows my requests only', async () => {
    const r = await teamA.post('/api/staff-requests').send({ type: 'EQUIPMENT', reason: 'New laptop charger' });
    const rej = await admin.post(`/api/staff-requests/${r.body.item.id}/reject`).send({ note: 'Use the spare one' });
    expect(rej.body.item).toMatchObject({ status: 'REJECTED', reviewNote: 'Use the spare one' });
    const mine = await teamA.get('/api/staff-requests');
    expect(mine.body.items).toHaveLength(3);
    expect((await teamB.get('/api/staff-requests')).body.items).toHaveLength(0);
    expect(await prisma.auditLog.count({ where: { action: 'STAFF_REQUEST_REJECTED' } })).toBe(1);
  });
});
