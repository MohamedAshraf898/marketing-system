import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../db';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

// Who is free today and tomorrow (account managers fill the gaps). 2026-03-03 is a Tuesday; the default schedule is Mon-Fri,
// 40 h a week = 8 h a day.
let w: World;
let admin: Agent;
let teamA: Agent;
let alice: Agent;
const day = (key: string) => new Date(`${key}T00:00:00.000Z`);

beforeAll(async () => {
  w = await buildWorld();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-03-03T10:00:00Z'));
  [admin, teamA, alice] = await Promise.all(['admin@t.test', 'teama@t.test', 'alice@alpha.test'].map((e) => loginAs(e)));
  const c = w.clientA.id;
  // teamA today: 3 h due today + an overdue task with 2 h estimate and 0.5 h logged (1.5 h left) = 4.5 h; a done task is ignored
  await prisma.task.create({ data: { title: 'Due today', clientId: c, assignedToId: w.teamA.id, status: 'TODO', dueDate: day('2026-03-03'), estimatedHours: 3 } });
  await prisma.task.create({ data: { title: 'Late one', clientId: c, assignedToId: w.teamA.id, status: 'IN_PROGRESS', dueDate: day('2026-03-01'), estimatedHours: 2, actualHours: 0.5 } });
  await prisma.task.create({ data: { title: 'Already done', clientId: c, assignedToId: w.teamA.id, status: 'DONE', dueDate: day('2026-03-03'), estimatedHours: 5 } });
  // tomorrow: a 4 h task shared by teamA and teamB (2 h each) + one without an estimate for teamA
  await prisma.task.create({ data: { title: 'Shared tomorrow', clientId: c, assignedToId: w.teamA.id, status: 'TODO', dueDate: day('2026-03-04'), estimatedHours: 4, assignees: { create: [{ userId: w.teamA.id }, { userId: w.teamB.id }] } } });
  await prisma.task.create({ data: { title: 'No estimate', clientId: c, assignedToId: w.teamA.id, status: 'TODO', dueDate: day('2026-03-04') } });
  // a task due later this week is not today's or tomorrow's work
  await prisma.task.create({ data: { title: 'Friday', clientId: c, assignedToId: w.teamA.id, status: 'TODO', dueDate: day('2026-03-06'), estimatedHours: 6 } });
  // teamB is on approved leave tomorrow
  await prisma.leaveRequest.create({ data: { userId: w.teamB.id, type: 'VACATION', startDate: day('2026-03-04'), endDate: day('2026-03-04'), days: 1, status: 'APPROVED' } });
});

afterAll(() => vi.useRealTimers());

describe('workload: today and tomorrow', () => {
  it('hours per person per day against the hours they work, overdue work lands on today', async () => {
    const r = await admin.get('/api/workload/days');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ today: '2026-03-03', tomorrow: '2026-03-04' });
    const a = r.body.items.find((x: { user: { id: string } }) => x.user.id === w.teamA.id);
    expect(a.today).toMatchObject({ state: 'ROOM', capacityHours: 8, hours: 4.5, freeHours: 3.5, tasks: 2, overdue: 1, noEstimate: 0 });
    expect(a.today.items.map((t: { title: string }) => t.title).sort()).toEqual(['Due today', 'Late one']);
    expect(a.tomorrow).toMatchObject({ state: 'ROOM', hours: 2, tasks: 2, noEstimate: 1 });
  });

  it('leave makes the day OFF; nobody with nothing due is FREE and listed first', async () => {
    const r = await admin.get('/api/workload/days');
    const b = r.body.items.find((x: { user: { id: string } }) => x.user.id === w.teamB.id);
    expect(b.tomorrow).toMatchObject({ state: 'OFF', off: 'LEAVE', capacityHours: 0, freeHours: 0 });
    const c = r.body.items.find((x: { user: { id: string } }) => x.user.id === w.teamC.id);
    expect(c.today).toMatchObject({ state: 'FREE', hours: 0, freeHours: 8 });
    const free = r.body.items.map((x: { today: { freeHours: number } }) => x.today.freeHours);
    expect(free).toEqual([...free].sort((x: number, y: number) => y - x));
  });

  it('full and over: 6 h of 8 is full, 9 h is over', async () => {
    await prisma.task.create({ data: { title: 'Big', clientId: w.clientA.id, assignedToId: w.teamA.id, status: 'TODO', dueDate: day('2026-03-03'), estimatedHours: 1.5 } });
    let a = (await admin.get('/api/workload/days')).body.items.find((x: { user: { id: string } }) => x.user.id === w.teamA.id);
    expect(a.today).toMatchObject({ state: 'FULL', hours: 6 });
    await prisma.task.create({ data: { title: 'Bigger', clientId: w.clientA.id, assignedToId: w.teamA.id, status: 'TODO', dueDate: day('2026-03-03'), estimatedHours: 3 } });
    a = (await admin.get('/api/workload/days')).body.items.find((x: { user: { id: string } }) => x.user.id === w.teamA.id);
    expect(a.today).toMatchObject({ state: 'OVER', hours: 9, freeHours: 0 });
  });

  it('needs workload.view; clients never see it', async () => {
    expect((await alice.get('/api/workload/days')).status).toBe(403);
    expect((await teamA.get('/api/workload/days')).status).toBe(403);
  });
});
