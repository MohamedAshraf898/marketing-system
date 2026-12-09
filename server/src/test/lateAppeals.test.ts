import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../db';
import { computeDay, FALLBACK_SCHEDULE } from '../services/attendance';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

let w: World;
let admin: Agent;
let teamA: Agent;
let teamB: Agent;
let alice: Agent;
let lateDayId: string;
let appealId: string;

// 2026-03-02 is a Monday; the default schedule is Mon-Fri 09:00-17:00 UTC with 10 minutes' grace.
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeAll(async () => {
  w = await buildWorld();
  await prisma.user.updateMany({ data: { createdAt: new Date('2026-01-01T00:00:00Z') } });
  [admin, teamA, teamB, alice] = await Promise.all(['admin@t.test', 'teama@t.test', 'teamb@t.test', 'alice@alpha.test'].map((e) => loginAs(e)));
  vi.useFakeTimers({ toFake: ['Date'] });
  // teamA is 25 minutes late on Monday and leaves on time
  at('2026-03-02T09:25:00Z');
  lateDayId = (await teamA.post('/api/attendance/check-in').send({})).body.item.id;
  at('2026-03-02T17:30:00Z');
  await teamA.post('/api/attendance/check-out').send({});
  // teamB is on time
  at('2026-03-03T08:58:00Z');
  await teamB.post('/api/attendance/check-in').send({});
  at('2026-03-03T12:00:00Z');
});

afterAll(() => vi.useRealTimers());

describe('late appeals (تظلم)', () => {
  it('an excused day is never late in the calculation', () => {
    const r = computeDay({ dateKey: '2026-03-02', checkInAt: new Date('2026-03-02T09:40:00Z'), checkOutAt: new Date('2026-03-02T17:00:00Z'), remote: false, breaks: [], onLeave: false, holiday: false, lateExcused: true }, FALLBACK_SCHEDULE);
    expect(r).toMatchObject({ lateMinutes: 0, status: 'PRESENT' });
  });

  it('the history row offers the appeal: late, no appeal yet', async () => {
    const day = (await teamA.get('/api/attendance/me?from=2026-03-01&to=2026-03-31')).body.items.find((d: { id: string }) => d.id === lateDayId);
    expect(day).toMatchObject({ status: 'LATE', lateMinutes: 25, lateExcused: false, lateAppeal: null });
  });

  it('only your own late day can be appealed, with a reason', async () => {
    expect((await alice.post('/api/late-appeals').send({ attendanceId: lateDayId, reason: 'Traffic' })).status).toBe(403);
    expect((await teamB.post('/api/late-appeals').send({ attendanceId: lateDayId, reason: 'Traffic' })).status).toBe(404);
    expect((await teamA.post('/api/late-appeals').send({ attendanceId: lateDayId, reason: '' })).status).toBe(400);
    expect((await teamA.post('/api/late-appeals').send({ attendanceId: lateDayId, reason: 'Traffic', userId: w.teamB.id })).status).toBe(400);
    const onTime = await prisma.attendance.findFirstOrThrow({ where: { userId: w.teamB.id } });
    expect((await teamB.post('/api/late-appeals').send({ attendanceId: onTime.id, reason: 'Just because' })).body.error.code).toBe('NOT_LATE');
  });

  it('appealing notifies the approvers; a second appeal for the same day is refused', async () => {
    const res = await teamA.post('/api/late-appeals').send({ attendanceId: lateDayId, reason: 'Accident on the ring road' });
    expect(res.status).toBe(201);
    expect(res.body.item).toMatchObject({ status: 'PENDING', date: '2026-03-02', lateMinutes: 25, reason: 'Accident on the ring road', permissions: { canDecide: false, canWithdraw: true } });
    appealId = res.body.item.id;
    expect(await prisma.notification.count({ where: { userId: w.admin.id, type: 'LATE_APPEAL_SUBMITTED' } })).toBe(1);
    expect((await teamA.post('/api/late-appeals').send({ attendanceId: lateDayId, reason: 'Again' })).body.error.code).toBe('ALREADY_APPEALED');
    const day = (await teamA.get('/api/attendance/me?from=2026-03-01&to=2026-03-31')).body.items.find((d: { id: string }) => d.id === lateDayId);
    expect(day.lateAppeal).toMatchObject({ id: appealId, status: 'PENDING' });
  });

  it('team members cannot see or decide other people\'s appeals', async () => {
    expect((await teamB.get(`/api/late-appeals/${appealId}`)).status).toBe(404);
    expect((await teamB.get('/api/late-appeals')).body.items).toHaveLength(0);
    expect((await teamB.post(`/api/late-appeals/${appealId}/approve`).send({})).status).toBe(403);
    expect((await teamA.post(`/api/late-appeals/${appealId}/approve`).send({})).status).toBe(403);
  });

  it('the admin sees the queue and approves: the lateness is removed and the person is notified', async () => {
    const list = await admin.get('/api/late-appeals?status=PENDING');
    expect(list.body.pendingCount).toBe(1);
    expect(list.body.items[0]).toMatchObject({ id: appealId, permissions: { canDecide: true } });
    const res = await admin.post(`/api/late-appeals/${appealId}/approve`).send({});
    expect(res.status).toBe(200);
    expect(res.body.item).toMatchObject({ status: 'APPROVED', reviewedBy: { id: w.admin.id } });
    const day = await prisma.attendance.findUniqueOrThrow({ where: { id: lateDayId } });
    expect(day).toMatchObject({ lateExcused: true, lateMinutes: 0, status: 'PRESENT' });
    expect(day.checkInAt?.toISOString()).toBe('2026-03-02T09:25:00.000Z'); // the real time is kept
    expect(await prisma.notification.count({ where: { userId: w.teamA.id, type: 'LATE_APPEAL_APPROVED' } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'LATE_APPEAL_APPROVED', entityId: appealId } })).toBe(1);
    expect((await admin.post(`/api/late-appeals/${appealId}/approve`).send({})).body.error.code).toBe('INVALID_STATE');
    expect((await teamA.post('/api/late-appeals').send({ attendanceId: lateDayId, reason: 'Again' })).body.error.code).toBe('NOT_LATE');
  });

  it('a decision can be changed: rejected or cancelled puts the lateness back, accepted again removes it; who and when are kept', async () => {
    const dayOf = () => prisma.attendance.findUniqueOrThrow({ where: { id: lateDayId } });
    expect((await admin.get(`/api/late-appeals/${appealId}`)).body.item.permissions).toMatchObject({ canDecide: false, canChange: true });
    expect((await teamA.post(`/api/late-appeals/${appealId}/change`).send({ status: 'REJECTED' })).status).toBe(403);
    expect((await admin.post(`/api/late-appeals/${appealId}/change`).send({ status: 'APPROVED' })).body.error.code).toBe('INVALID_STATE');

    const rej = await admin.post(`/api/late-appeals/${appealId}/change`).send({ status: 'REJECTED', reason: 'Accepted by mistake' });
    expect(rej.status).toBe(200);
    expect(rej.body.item).toMatchObject({ status: 'REJECTED', rejectionReason: 'Accepted by mistake', editedBy: { id: w.admin.id }, reviewedBy: { id: w.admin.id } });
    expect(rej.body.item.editedAt).toBeTruthy();
    expect(await dayOf()).toMatchObject({ lateExcused: false, lateMinutes: 25, status: 'LATE' });

    const undo = await admin.post(`/api/late-appeals/${appealId}/change`).send({ status: 'PENDING' });
    expect(undo.body.item).toMatchObject({ status: 'PENDING', reviewedBy: null, rejectionReason: null, editedBy: { id: w.admin.id }, permissions: { canDecide: true, canChange: false } });
    expect(await dayOf()).toMatchObject({ lateExcused: false, status: 'LATE' });
    expect((await admin.post(`/api/late-appeals/${appealId}/change`).send({ status: 'APPROVED' })).body.error.code).toBe('INVALID_STATE'); // pending: use approve

    await admin.post(`/api/late-appeals/${appealId}/approve`).send({});
    expect(await dayOf()).toMatchObject({ lateExcused: true, lateMinutes: 0, status: 'PRESENT' });

    const audits = await prisma.auditLog.findMany({ where: { action: 'LATE_APPEAL_CHANGED', entityId: appealId }, orderBy: { createdAt: 'asc' } });
    expect(audits.map((a) => (JSON.parse(a.metadata ?? '{}') as { changes: { status: { from: string; to: string } } }).changes.status)).toEqual([{ from: 'APPROVED', to: 'REJECTED' }, { from: 'REJECTED', to: 'PENDING' }]);
    expect(audits.every((a) => a.userId === w.admin.id)).toBe(true);
    expect(await prisma.notification.count({ where: { userId: w.teamA.id, type: 'LATE_APPEAL_CHANGED' } })).toBe(2);
  });

  it('rejection keeps the day late; reason optional; a pending appeal can be withdrawn and sent again', async () => {
    at('2026-03-04T09:30:00Z');
    const dayId = (await teamB.post('/api/attendance/check-in').send({})).body.item.id;
    const first = await teamB.post('/api/late-appeals').send({ attendanceId: dayId, reason: 'Bus was late' });
    expect((await teamA.delete(`/api/late-appeals/${first.body.item.id}`)).status).toBe(404);
    expect((await teamB.delete(`/api/late-appeals/${first.body.item.id}`)).status).toBe(204);
    const again = await teamB.post('/api/late-appeals').send({ attendanceId: dayId, reason: 'Bus was late (with photo)' });
    expect(again.status).toBe(201);
    const rej = await admin.post(`/api/late-appeals/${again.body.item.id}/reject`).send({});
    expect(rej.body.item).toMatchObject({ status: 'REJECTED', rejectionReason: null });
    expect((await teamB.delete(`/api/late-appeals/${again.body.item.id}`)).body.error.code).toBe('INVALID_STATE');
    const day = await prisma.attendance.findUniqueOrThrow({ where: { id: dayId } });
    expect(day).toMatchObject({ lateExcused: false, status: 'LATE' });
    expect(await prisma.notification.count({ where: { userId: w.teamB.id, type: 'LATE_APPEAL_REJECTED' } })).toBe(1);
  });

  it('days older than 30 days cannot be appealed', async () => {
    at('2026-04-10T12:00:00Z');
    const old = await prisma.attendance.findFirstOrThrow({ where: { userId: w.teamB.id, status: 'LATE' } });
    await prisma.lateAppeal.deleteMany({ where: { attendanceId: old.id } });
    expect((await teamB.post('/api/late-appeals').send({ attendanceId: old.id, reason: 'Forgot to appeal' })).body.error.code).toBe('APPEAL_TOO_OLD');
  });
});
