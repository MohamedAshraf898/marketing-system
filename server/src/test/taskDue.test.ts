// Due date + hour: a task is overdue from the minute after its due time (Cairo), and at 6 PM when it has no hour.
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { localDateKey } from '../lib/zoned';
import { doneOnTime, isPastDue, pastDueWhere, taskDeadline, TASK_TZ } from '../services/taskDue';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

let w: World;
let admin: Agent;

beforeAll(async () => {
  w = await buildWorld();
  admin = await loginAs('admin@t.test');
});

const d = (key: string) => new Date(`${key}T00:00:00.000Z`);

describe('task due hour', () => {
  it('the deadline is the hour in Cairo; no hour means 6 PM', () => {
    expect(taskDeadline({ dueDate: d('2026-12-10'), dueTime: '14:30' })!.toISOString()).toBe('2026-12-10T12:30:00.000Z'); // winter, UTC+2
    expect(taskDeadline({ dueDate: d('2026-07-10'), dueTime: '14:30' })!.toISOString()).toBe('2026-07-10T11:30:00.000Z'); // summer time, UTC+3
    expect(taskDeadline({ dueDate: d('2026-12-10'), dueTime: null })!.toISOString()).toBe('2026-12-10T16:00:00.000Z');
    const t = { dueDate: d('2026-12-10'), dueTime: '14:30' };
    expect(isPastDue(t, new Date('2026-12-10T12:30:40Z'))).toBe(false); // still the due minute
    expect(isPastDue(t, new Date('2026-12-10T12:31:00Z'))).toBe(true);
    expect(isPastDue({ dueDate: d('2026-12-10'), dueTime: null }, new Date('2026-12-10T15:59:00Z'))).toBe(false);
    expect(isPastDue({ dueDate: d('2026-12-10'), dueTime: null }, new Date('2026-12-10T16:01:00Z'))).toBe(true);
    expect(doneOnTime(t, new Date('2026-12-10T12:30:59Z'))).toBe(true);
    expect(doneOnTime(t, new Date('2026-12-10T13:00:00Z'))).toBe(false);
  });

  it('the database filter agrees with the rule', async () => {
    const mk = (title: string, key: string, dueTime: string | null) =>
      prisma.task.create({ data: { title, dueDate: d(key), dueTime, clientId: w.clientA.id, projectId: w.projA.id } });
    const a = await mk('due 10:00', '2026-12-10', '10:00');
    const b = await mk('due 15:00', '2026-12-10', '15:00');
    const c = await mk('due no hour', '2026-12-10', null);
    const e = await mk('due yesterday', '2026-12-09', '23:00');
    const at = async (iso: string) =>
      (await prisma.task.findMany({ where: { id: { in: [a.id, b.id, c.id, e.id] }, ...pastDueWhere(new Date(iso)) }, select: { id: true } })).map((x) => x.id).sort();
    expect(await at('2026-12-10T10:00:00Z')).toEqual([a.id, e.id].sort()); // 12:00 Cairo
    expect(await at('2026-12-10T13:01:00Z')).toEqual([a.id, b.id, e.id].sort()); // 15:01 Cairo
    expect(await at('2026-12-10T16:01:00Z')).toEqual([a.id, b.id, c.id, e.id].sort()); // 18:01 Cairo
    await prisma.task.deleteMany({ where: { id: { in: [a.id, b.id, c.id, e.id] } } });
  });

  it('New task and task detail take an hour; the task shows overdue after it', async () => {
    const today = localDateKey(new Date(), TASK_TZ);
    const base = { title: 'Timed', projectId: w.projA.id, assigneeIds: [w.teamA.id], reviewerId: w.admin.id, dueDate: today };
    expect((await admin.post('/api/tasks').send({ ...base, dueTime: '25:00' })).status).toBe(400);
    const early = (await admin.post('/api/tasks').send({ ...base, dueTime: '00:00' })).body.item;
    expect(early).toMatchObject({ dueTime: '00:00', overdue: true });
    const late = (await admin.post('/api/tasks').send({ ...base, dueDate: '2099-12-31', dueTime: '09:15' })).body.item;
    expect(late).toMatchObject({ dueTime: '09:15', overdue: false });
    // change the hour; it shows in Activity with the date
    const changed = (await admin.patch(`/api/tasks/${late.id}`).send({ dueTime: '17:45' })).body.item;
    expect(changed.dueTime).toBe('17:45');
    const row = await prisma.auditLog.findFirst({ where: { entityId: late.id, action: 'TASK_DUE_DATE_CHANGED' }, orderBy: { createdAt: 'desc' } });
    expect(JSON.parse(row!.metadata!)).toMatchObject({ from: '2099-12-31 09:15', to: '2099-12-31 17:45' });
    // no date -> no hour
    expect((await admin.patch(`/api/tasks/${late.id}`).send({ dueDate: null })).body.item).toMatchObject({ dueDate: null, dueTime: null });
    // the overdue filter uses the hour too
    const overdueIds = (await admin.get('/api/tasks?overdue=1&pageSize=100')).body.items.map((x: { id: string }) => x.id);
    expect(overdueIds).toContain(early.id);
  });
});
