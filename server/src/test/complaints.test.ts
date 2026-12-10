import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { taskIdFromLink } from '../routes/complaints';
import { buildJobBook, jobBookEmail } from '../routes/jobBook';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

// شكاوى الفريق: a team member raises a problem someone else caused; only they and the administrators ever see it.
let w: World;
let admin: Agent;
let teamA: Agent;
let teamB: Agent;
let alice: Agent;
let id: string;
let taskId: string;

beforeAll(async () => {
  w = await buildWorld();
  [admin, teamA, teamB, alice] = await Promise.all(['admin@t.test', 'teama@t.test', 'teamb@t.test', 'alice@alpha.test'].map((e) => loginAs(e)));
  taskId = (await prisma.task.create({ data: { title: 'Late brief', clientId: w.clientA.id, assignedToId: w.teamA.id, status: 'TODO' } })).id;
});

describe('complaints', () => {
  it('reads the task out of a pasted link', () => {
    expect(taskIdFromLink('https://system.ogoperation.com/tasks?open=cmabc12345xyz')).toBe('cmabc12345xyz');
    expect(taskIdFromLink('/tasks/cmabc12345xyz')).toBe('cmabc12345xyz');
    expect(taskIdFromLink('see the drive folder')).toBeNull();
  });

  it('a team member files one about a colleague; administrators are told, nobody else', async () => {
    const r = await teamA.post('/api/complaints').send({
      aboutUserId: w.teamB.id, happenedOn: '2026-03-02', happenedTime: '14:30',
      description: 'The brief came two days late so my design was late too.', taskLink: `https://system.ogoperation.com/tasks?open=${taskId}`,
    });
    expect(r.status).toBe(201);
    id = r.body.item.id;
    expect(r.body.item).toMatchObject({ status: 'NEW', happenedOn: '2026-03-02', happenedTime: '14:30', about: { id: w.teamB.id }, task: { id: taskId, title: 'Late brief' }, analysis: null });
    expect(await prisma.notification.count({ where: { type: 'COMPLAINT_CREATED', entityId: id, userId: w.admin.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { type: 'COMPLAINT_CREATED', entityId: id, userId: { not: w.admin.id } } })).toBe(0);
  });

  it('only the reporter and administrators can see it; the person it is about cannot', async () => {
    expect((await teamA.get('/api/complaints')).body.items.map((x: { id: string }) => x.id)).toContain(id);
    expect((await teamB.get('/api/complaints')).body.items).toHaveLength(0);
    expect((await teamB.get('/api/complaints?box=all')).body.items).toHaveLength(0);
    expect((await teamB.get(`/api/complaints/${id}`)).status).toBe(404);
    expect((await alice.get('/api/complaints')).status).toBe(403);
    const all = await admin.get('/api/complaints');
    expect(all.body).toMatchObject({ box: 'all', open: 1, isAdmin: true, email: 'team@ogoperation.com' });
  });

  it('administrators analyse and close it; the reporter sees the outcome, never the analysis', async () => {
    expect((await teamA.patch(`/api/complaints/${id}`).send({ status: 'CLOSED' })).status).toBe(403);
    const r = await admin.patch(`/api/complaints/${id}`).send({ status: 'CLOSED', analysis: 'Brief was late, checked the chat.', outcome: 'Not counted against you.' });
    expect(r.status).toBe(200);
    expect(r.body.item).toMatchObject({ status: 'CLOSED', analysis: 'Brief was late, checked the chat.', reviewer: { id: w.admin.id } });
    const mine = (await teamA.get(`/api/complaints/${id}`)).body.item;
    expect(mine).toMatchObject({ status: 'CLOSED', outcome: 'Not counted against you.', analysis: null });
    expect(await prisma.notification.count({ where: { type: 'COMPLAINT_UPDATED', userId: w.teamA.id } })).toBe(1);
  });

  it('needs who, a real date and enough words; not about yourself', async () => {
    const base = { happenedOn: '2026-03-02', description: 'Something went wrong with the handover.' };
    expect((await teamA.post('/api/complaints').send(base)).status).toBe(400);
    expect((await teamA.post('/api/complaints').send({ ...base, aboutUserId: w.teamA.id })).status).toBe(400);
    expect((await teamA.post('/api/complaints').send({ ...base, aboutName: 'x', description: 'short' })).status).toBe(400);
    expect((await teamA.post('/api/complaints').send({ ...base, aboutName: 'The printer shop' })).status).toBe(201);
  });

  it('the complaints email is in every job book (page and emailed copy)', async () => {
    expect((await teamA.get('/api/job-book')).body.item.complaintsEmail).toBe('team@ogoperation.com');
    expect(jobBookEmail(await buildJobBook(w.teamA.id)).html).toContain('mailto:team@ogoperation.com');
  });
});
