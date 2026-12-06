import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { buildWorld, loginAs, tinyPng, type Agent, type World } from './helpers';

let w: World;
let alice: Agent; // CLIENT of A
let bob: Agent; // CLIENT of B
let admin: Agent;
let teamA: Agent; // assigned to A
let teamB: Agent; // assigned to B
let teamC: Agent; // only campaign A2 (not the whole client)

beforeAll(async () => {
  w = await buildWorld();
  [alice, bob, admin, teamA, teamB, teamC] = await Promise.all(
    ['alice@alpha.test', 'bob@beta.test', 'admin@t.test', 'teama@t.test', 'teamb@t.test', 'teamc@t.test'].map((e) => loginAs(e)),
  );
});

const chatNotifs = (userId: string) => prisma.notification.count({ where: { userId, type: 'CHAT_MESSAGE' } });

describe('chat', () => {
  it('client and staff exchange messages, incremental polling works', async () => {
    const m1 = await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ body: 'Hello, see https://example.org/x' });
    expect(m1.status, JSON.stringify(m1.body)).toBe(201);
    expect(m1.body.item.sender.fromClient).toBe(true);

    const list = await teamA.get(`/api/chat/${w.clientA.id}/messages`);
    expect(list.status).toBe(200);
    expect(list.body.items.map((m: { id: string }) => m.id)).toEqual([m1.body.item.id]);

    const m2 = await teamA.post(`/api/chat/${w.clientA.id}/messages`).send({ body: 'Hi Alice' });
    expect(m2.status).toBe(201);
    const inc = await alice.get(`/api/chat/${w.clientA.id}/messages`).query({ after: m1.body.item.id });
    expect(inc.body.items.map((m: { id: string }) => m.id)).toEqual([m2.body.item.id]);
    const byDate = await alice.get(`/api/chat/${w.clientA.id}/messages`).query({ after: new Date(Date.now() - 60_000).toISOString() });
    expect(byDate.body.items).toHaveLength(2);

    expect((await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ body: '   ' })).status).toBe(400);
  });

  it('unread counts and read receipts', async () => {
    const u = await alice.get('/api/chat/unread');
    expect(u.body.total).toBe(1); // teamA's message
    expect(u.body.items).toEqual([{ clientId: w.clientA.id, unread: 1 }]);
    expect((await alice.post(`/api/chat/${w.clientA.id}/read`)).status).toBe(200);
    expect((await alice.get('/api/chat/unread')).body.total).toBe(0);

    const conv = await admin.get('/api/chat/conversations');
    const a = conv.body.items.find((c: { clientId: string }) => c.clientId === w.clientA.id);
    expect(a.unread).toBe(2);
    expect(a.lastMessage.body).toBe('Hi Alice');
  });

  it('notifies the account manager (or admins), at most once per 10 minutes', async () => {
    // no account manager on A yet -> admins
    expect(await chatNotifs(w.admin.id)).toBe(1);
    await prisma.client.update({ where: { id: w.clientA.id }, data: { accountManagerId: w.teamB.id } });
    await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ body: 'one' });
    await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ body: 'two' });
    await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ body: 'three' });
    expect(await chatNotifs(w.teamB.id)).toBe(1);
    expect(await chatNotifs(w.admin.id)).toBe(1);
    // staff message -> the client's users, deduped too
    await teamA.post(`/api/chat/${w.clientA.id}/messages`).send({ body: 'x' });
    expect(await chatNotifs(w.userA.id)).toBe(1); // already had one from teamA's first message
  });

  it('the account manager can chat even without an assignment; the conversation list shows them', async () => {
    const r = await teamB.get(`/api/chat/${w.clientA.id}/messages`);
    expect(r.status).toBe(200);
    expect(r.body.accountManager.name).toBe('Team B');
    const conv = await teamB.get('/api/chat/conversations');
    expect(conv.body.items.map((c: { clientId: string }) => c.clientId).sort()).toEqual([w.clientA.id, w.clientB.id].sort());
    await prisma.client.update({ where: { id: w.clientA.id }, data: { accountManagerId: null } });
  });

  it('attachments: upload to the conversation, send, download', async () => {
    const up = await alice.post(`/api/chat/${w.clientA.id}/files`).attach('file', tinyPng(), { filename: 'pic.png', contentType: 'image/png' });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const m = await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ body: '', fileId: up.body.item.id });
    expect(m.status).toBe(201);
    expect(m.body.item.file.fileName).toBe('pic.png');
    expect((await teamA.get(`/api/chat/${w.clientA.id}/files/${up.body.item.id}`)).status).toBe(200);
    // another company cannot fetch it, even through its own conversation
    expect((await bob.get(`/api/chat/${w.clientA.id}/files/${up.body.item.id}`)).status).toBe(404);
    expect((await bob.get(`/api/chat/${w.clientB.id}/files/${up.body.item.id}`)).status).toBe(404);
    // a file of another conversation cannot be attached
    const upB = await bob.post(`/api/chat/${w.clientB.id}/files`).attach('file', tinyPng(), { filename: 'b.png', contentType: 'image/png' });
    expect((await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ fileId: upB.body.item.id })).status).toBe(400);
  });
});

describe('chat isolation', () => {
  it('a CLIENT user cannot read, write or mark another company\'s chat', async () => {
    await bob.post(`/api/chat/${w.clientB.id}/messages`).send({ body: 'B secret' });
    expect((await alice.get(`/api/chat/${w.clientB.id}/messages`)).status).toBe(404);
    expect((await alice.post(`/api/chat/${w.clientB.id}/messages`).send({ body: 'intrude' })).status).toBe(404);
    expect((await alice.post(`/api/chat/${w.clientB.id}/read`)).status).toBe(404);
    expect((await alice.post(`/api/chat/${w.clientB.id}/files`).attach('file', tinyPng(), { filename: 'p.png', contentType: 'image/png' })).status).toBe(404);
    const conv = await alice.get('/api/chat/conversations');
    expect(conv.body.items.map((c: { clientId: string }) => c.clientId)).toEqual([w.clientA.id]);
    const unread = await alice.get('/api/chat/unread');
    expect(unread.body.items.every((i: { clientId: string }) => i.clientId === w.clientA.id)).toBe(true);
    expect(await prisma.chatMessage.count({ where: { body: 'intrude' } })).toBe(0);
  });

  it('staff not assigned to a client (nor its account manager) get 404', async () => {
    expect((await teamB.get(`/api/chat/${w.clientA.id}/messages`)).status).toBe(404);
    expect((await teamC.get(`/api/chat/${w.clientA.id}/messages`)).status).toBe(404); // campaign-only access is not enough
    expect((await teamA.post(`/api/chat/${w.clientB.id}/messages`).send({ body: 'x' })).status).toBe(404);
    const conv = await teamA.get('/api/chat/conversations');
    expect(conv.body.items.map((c: { clientId: string }) => c.clientId)).toEqual([w.clientA.id]);
    const unread = await teamA.get('/api/chat/unread');
    expect(unread.body.items.some((i: { clientId: string }) => i.clientId === w.clientB.id)).toBe(false);
  });

  it('unauthenticated requests are rejected', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('./helpers');
    expect((await request(app).get('/api/chat/unread')).status).toBe(401);
  });
});
