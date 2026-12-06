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

// minimal webm (EBML magic) - enough for the upload checks
const fakeWebm = () => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2048, 7)]);

describe('chat voice messages', () => {
  let voiceFileId: string;

  it('uploads audio (codec params stripped), sends a voice message with its duration and no text', async () => {
    const up = await alice.post(`/api/chat/${w.clientA.id}/files`).attach('file', fakeWebm(), { filename: 'voice.webm', contentType: 'audio/webm;codecs=opus' });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect(up.body.item.fileType).toBe('audio/webm');
    voiceFileId = up.body.item.id;
    await prisma.notification.deleteMany({ where: { type: 'CHAT_MESSAGE' } }); // let the notification through the 10-minute window
    const m = await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ body: '', fileId: voiceFileId, audioDurationMs: 4200 });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    expect(m.body.item.audioDurationMs).toBe(4200);
    expect(m.body.item.body).toBe('');
    expect(m.body.item.file.fileType).toBe('audio/webm');
    const n = await prisma.notification.findFirst({ where: { type: 'CHAT_MESSAGE' }, orderBy: { createdAt: 'desc' } });
    expect(JSON.parse(n!.data!)).toMatchObject({ voice: true, preview: '' });
    const conv = await teamA.get('/api/chat/conversations');
    expect(conv.body.items.find((c: { clientId: string }) => c.clientId === w.clientA.id).lastMessage.audioDurationMs).toBe(4200);
  });

  it('streams with Content-Length and answers Range requests (Safari)', async () => {
    const full = await teamA.get(`/api/chat/${w.clientA.id}/files/${voiceFileId}`).query({ inline: '1' }).buffer(true);
    expect(full.status).toBe(200);
    expect(full.headers['content-type']).toBe('audio/webm');
    expect(full.headers['content-length']).toBe(String(4 + 2048));
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(full.headers['content-disposition']).toMatch(/^inline/);
    const part = await teamA.get(`/api/chat/${w.clientA.id}/files/${voiceFileId}`).set('Range', 'bytes=0-1').buffer(true);
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 0-1/${4 + 2048}`);
    expect(part.headers['content-length']).toBe('2');
    const bad = await teamA.get(`/api/chat/${w.clientA.id}/files/${voiceFileId}`).set('Range', 'bytes=999999-');
    expect(bad.status).toBe(416);
  });

  it('other companies and unassigned staff cannot fetch it', async () => {
    expect((await bob.get(`/api/chat/${w.clientA.id}/files/${voiceFileId}`)).status).toBe(404);
    expect((await bob.get(`/api/chat/${w.clientB.id}/files/${voiceFileId}`)).status).toBe(404);
    expect((await teamB.get(`/api/chat/${w.clientA.id}/files/${voiceFileId}`)).status).toBe(404);
    // nor attach it to their own conversation
    expect((await bob.post(`/api/chat/${w.clientB.id}/messages`).send({ fileId: voiceFileId, audioDurationMs: 1000 })).status).toBe(400);
  });

  it('rejects disallowed types, mismatched content and empty messages', async () => {
    const exe = await alice.post(`/api/chat/${w.clientA.id}/files`).attach('file', Buffer.from('MZ....'), { filename: 'voice.exe', contentType: 'audio/webm' });
    expect(exe.status).toBe(400);
    const html = await alice.post(`/api/chat/${w.clientA.id}/files`).attach('file', Buffer.from('<html></html>'), { filename: 'v.webm', contentType: 'audio/webm' });
    expect(html.status).toBe(400);
    expect(html.body.error.code).toBe('FILE_CONTENT_MISMATCH');
    const wrongMime = await alice.post(`/api/chat/${w.clientA.id}/files`).attach('file', fakeWebm(), { filename: 'v.webm', contentType: 'text/html' });
    expect(wrongMime.status).toBe(400);
    expect((await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ body: '' })).status).toBe(400);
    expect((await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ body: 'x', audioDurationMs: -5 })).status).toBe(400);
  });

  it('a duration on a non-audio attachment is ignored', async () => {
    const up = await alice.post(`/api/chat/${w.clientA.id}/files`).attach('file', tinyPng(), { filename: 'p.png', contentType: 'image/png' });
    const m = await alice.post(`/api/chat/${w.clientA.id}/messages`).send({ fileId: up.body.item.id, audioDurationMs: 3000 });
    expect(m.status).toBe(201);
    expect(m.body.item.audioDurationMs).toBeNull();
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
