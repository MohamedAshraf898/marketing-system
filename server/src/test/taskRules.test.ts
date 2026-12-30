import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../db';
import { zonedToUtc } from '../lib/zoned';
import { runMaintenance } from '../services/maintenance';
import { buildWorld, loginAs, proof, tinyPng, type Agent, type World } from './helpers';

let w: World;
let admin: Agent;
let teamA: Agent;
let teamB: Agent;
// a Monday; the default schedule is Mon-Fri 09:00-17:00 UTC
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeAll(async () => {
  w = await buildWorld();
  await prisma.user.updateMany({ data: { createdAt: new Date('2026-01-01T00:00:00Z') } });
  [admin, teamA, teamB] = await Promise.all(['admin@t.test', 'teama@t.test', 'teamb@t.test'].map((e) => loginAs(e)));
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-03-02T09:00:00Z');
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(() => vi.useRealTimers());

const mk = async (extra: object = {}) => {
  const res = await admin.post('/api/tasks').send({ title: 'Videos', projectId: w.projA.id, assigneeIds: [w.teamA.id], reviewerId: w.admin.id, dueDate: '2026-03-02', dueTime: '16:00', ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.item as { id: string; units: number };
};
const setStatus = (agent: Agent, id: string, status: string) => agent.patch(`/api/tasks/${id}`).send({ status });

describe('pieces: a task counts as its number of pieces for the employee', () => {
  it('one task with 2 videos counts as 2 tasks, in My tasks, the workload and the team report', async () => {
    const counts = async () => (await teamA.get('/api/tasks/my-overview')).body.counts;
    const load = async () => (await admin.get('/api/workload?from=2026-03-02&to=2026-03-08')).body.items.find((r: { user: { id: string } }) => r.user.id === w.teamA.id);
    const [c0, l0] = [await counts(), await load()];
    const one = await mk();
    expect(one.units).toBe(1); // no number given = one piece
    const two = await mk({ units: 2 });
    const [c1, l1] = [await counts(), await load()];
    expect(c1.assigned - c0.assigned).toBe(3);
    expect(c1.dueTodayTotal - c0.dueTodayTotal).toBe(3);
    expect(l1.openTasks - l0.openTasks).toBe(3);

    await proof(teamA, two.id);
    expect((await setStatus(teamA, two.id, 'DONE')).status).toBe(200);
    expect((await counts()).dueTodayDone - c0.dueTodayDone).toBe(2);
    await prisma.task.deleteMany({ where: { id: { in: [one.id, two.id] } } });
  });
});

describe('a reviewer before the start', () => {
  it('an old task without a reviewer does not start; the assignee may name one, but nobody else changes the plan', async () => {
    const { id } = await mk();
    await prisma.task.update({ where: { id }, data: { reviewerId: null } });
    const no = await setStatus(teamA, id, 'IN_PROGRESS');
    expect(no.status).toBe(409);
    expect(no.body.error).toMatchObject({ code: 'TASK_REVIEWER_REQUIRED', fields: { taskId: id, status: 'IN_PROGRESS' } });
    const yes = await teamA.patch(`/api/tasks/${id}`).send({ reviewerId: w.admin.id, status: 'IN_PROGRESS' });
    expect(yes.body.item).toMatchObject({ status: 'IN_PROGRESS', reviewer: { id: w.admin.id } });
    await prisma.task.delete({ where: { id } });
  });
});

describe('proof before closing', () => {
  it('needs a file or a link from whoever did the task; the brief does not count; a comment without a link does not count', async () => {
    const { id } = await mk({ description: 'https://brief.example.com' });
    const code = async () => (await setStatus(teamA, id, 'DONE')).body.error?.code;
    expect(await code()).toBe('TASK_PROOF_REQUIRED');
    await teamA.post(`/api/tasks/${id}/comments`).send({ comment: 'All done' });
    expect(await code()).toBe('TASK_PROOF_REQUIRED');
    const bulk = await admin.post('/api/tasks/bulk').send({ ids: [id], action: 'status', status: 'DONE' });
    expect(bulk.body).toMatchObject({ updated: 0, skipped: [{ reason: 'TASK_PROOF_REQUIRED' }] });
    await proof(teamA, id);
    expect((await setStatus(teamA, id, 'DONE')).body.item.status).toBe('DONE');
    await prisma.task.delete({ where: { id } });
  });

  it('a file is proof too, and a subtask closes without any', async () => {
    const { id } = await mk();
    const sub = (await teamA.post('/api/tasks').send({ title: 'A step', parentId: id })).body.item.id;
    expect((await setStatus(teamA, sub, 'DONE')).body.item.status).toBe('DONE');
    const up = await teamA.post('/api/files').field('taskId', id).attach('file', tinyPng(), 'work.png');
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect((await setStatus(teamA, id, 'DONE')).body.item.status).toBe('DONE');
    await prisma.file.deleteMany({ where: { taskId: id } });
    await prisma.task.deleteMany({ where: { OR: [{ parentId: id }, { id }] } });
  });

  it('a new task cannot be created already done', async () => {
    const res = await admin.post('/api/tasks').send({ title: 'x', projectId: w.projA.id, assigneeIds: [w.teamA.id], reviewerId: w.admin.id, dueDate: '2026-03-02', dueTime: '16:00', status: 'DONE' });
    expect(res.body.error.fields.status).toBe('not_allowed');
  });
});

describe('the timer follows the task', () => {
  it('starts with the work, stops for a pause and check-out, comes back, and stops when delivered', async () => {
    const { id } = await mk();
    const entries = () => prisma.timeEntry.findMany({ where: { userId: w.teamA.id, taskId: id }, orderBy: { startedAt: 'asc' } });
    const running = async () => (await entries()).filter((e) => !e.endedAt).length;
    at('2026-03-02T09:00:00Z');
    expect((await teamA.post('/api/attendance/check-in').send({})).status).toBe(201);
    at('2026-03-02T10:00:00Z');
    await setStatus(admin, id, 'IN_PROGRESS'); // the manager moving it starts nobody's timer
    expect(await running()).toBe(0);
    await setStatus(admin, id, 'TODO');
    await setStatus(teamA, id, 'IN_PROGRESS');
    expect(await running()).toBe(1);
    at('2026-03-02T11:00:00Z');
    expect((await teamA.post('/api/attendance/break/start').send({ reason: 'Prayer', backAt: '2026-03-02T11:30:00Z' })).status).toBeLessThan(300);
    expect(await running()).toBe(0);
    at('2026-03-02T11:30:00Z');
    await teamA.post('/api/attendance/break/end').send({});
    expect(await running()).toBe(1);
    at('2026-03-02T17:00:00Z');
    await teamA.post('/api/attendance/check-out').send({});
    expect(await running()).toBe(0);
    at('2026-03-03T09:00:00Z');
    await teamA.post('/api/attendance/check-in').send({});
    expect(await running()).toBe(1);
    at('2026-03-03T10:00:00Z');
    await setStatus(teamA, id, 'REVIEW');
    expect(await running()).toBe(0);
    // 10-11, 11:30-17, next day 9-10
    expect((await entries()).map((e) => e.durationSec / 60)).toEqual([60, 330, 60]);
    expect(Number((await prisma.task.findUniqueOrThrow({ where: { id } })).actualHours)).toBe(7.5);
    await teamA.post('/api/attendance/check-out').send({});
  });

  it('a timer forgotten overnight is closed at the end of the shift', async () => {
    const { id } = await mk({ assigneeIds: [w.teamB.id], projectId: w.projB?.id ?? w.projA.id });
    at('2026-03-04T15:00:00Z');
    const e = await prisma.timeEntry.create({ data: { userId: w.teamB.id, taskId: id, startedAt: new Date(), endedAt: null, durationSec: 0 } });
    at('2026-03-04T23:00:00Z');
    await runMaintenance();
    expect((await prisma.timeEntry.findUniqueOrThrow({ where: { id: e.id } })).endedAt).toBeNull();
    at('2026-03-05T08:00:00Z');
    await runMaintenance();
    expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: e.id } })).toMatchObject({ endedAt: zonedToUtc('2026-03-04', 17 * 60, 'UTC'), durationSec: 7200 });
  });
});

describe('forgotten check-out', () => {
  it('reminds once after the shift, says so the next day, and never invents a time', async () => {
    const count = (type: string) => prisma.notification.count({ where: { userId: w.teamB.id, type } });
    at('2026-03-05T09:00:00Z');
    expect((await teamB.post('/api/attendance/check-in').send({})).status).toBe(201);
    at('2026-03-05T17:10:00Z');
    await runMaintenance();
    expect(await count('CHECKOUT_REMINDER')).toBe(0);
    at('2026-03-05T17:40:00Z');
    await runMaintenance();
    await runMaintenance();
    expect(await count('CHECKOUT_REMINDER')).toBe(1);
    at('2026-03-06T08:00:00Z');
    await runMaintenance();
    await runMaintenance();
    expect(await count('CHECKOUT_MISSED')).toBe(1);
    expect((await prisma.attendance.findFirstOrThrow({ where: { userId: w.teamB.id }, orderBy: { date: 'desc' } })).checkOutAt).toBeNull();
  });
});
