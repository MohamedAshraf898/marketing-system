import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { buildWorld, loginAs, tinyPng, type Agent, type World } from './helpers';

let w: World;
let admin: Agent;
let teamA: Agent;
let teamB: Agent;
let teamC: Agent;
let alice: Agent; // CLIENT
let inactiveId: string;

beforeAll(async () => {
  w = await buildWorld();
  [admin, teamA, teamB, teamC, alice] = await Promise.all(['admin@t.test', 'teama@t.test', 'teamb@t.test', 'teamc@t.test', 'alice@alpha.test'].map((e) => loginAs(e)));
  const gone = await prisma.user.create({ data: { name: 'Gone', email: 'gone@t.test', role: 'TEAM', status: 'INACTIVE', passwordHash: 'x' } });
  inactiveId = gone.id;
});

const notifs = (userId: string, type: string) => prisma.notification.count({ where: { userId, type } });

describe('team chat: access', () => {
  it('CLIENT users get 403 everywhere', async () => {
    expect((await alice.get('/api/team-chat/channels')).status).toBe(403);
    expect((await alice.get('/api/team-chat/unread')).status).toBe(403);
    expect((await alice.get('/api/team-chat/people')).status).toBe(403);
    expect((await alice.post('/api/team-chat/groups').send({ name: 'x', memberIds: [] })).status).toBe(403);
    expect((await alice.post('/api/team-chat/direct').send({ userId: w.teamA.id })).status).toBe(403);
  });

  it('people lists active staff only', async () => {
    const r = await teamA.get('/api/team-chat/people');
    expect(r.status).toBe(200);
    const ids = r.body.items.map((p: { id: string }) => p.id);
    expect(ids).toEqual(expect.arrayContaining([w.admin.id, w.teamA.id, w.teamB.id, w.teamC.id]));
    expect(ids).not.toContain(inactiveId);
    expect(ids).not.toContain(w.userA.id);
  });
});

describe('team chat: groups', () => {
  let groupId: string;

  it('creates a group; the creator is its admin; inactive / client users cannot be added', async () => {
    expect((await teamA.post('/api/team-chat/groups').send({ name: 'Bad', memberIds: [inactiveId] })).status).toBe(400);
    expect((await teamA.post('/api/team-chat/groups').send({ name: 'Bad', memberIds: [w.userA.id] })).status).toBe(400);
    const r = await teamA.post('/api/team-chat/groups').send({ name: 'Design', description: 'Design team', memberIds: [w.teamB.id] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    groupId = r.body.item.id;
    expect(r.body.item.kind).toBe('GROUP');
    expect(r.body.item.isAdmin).toBe(true);
    expect(r.body.item.memberCount).toBe(2);
    const list = await teamB.get('/api/team-chat/channels');
    expect(list.body.items.map((c: { id: string }) => c.id)).toContain(groupId);
  });

  it('only members can see it (404 for others, even admins)', async () => {
    expect((await teamC.get(`/api/team-chat/channels/${groupId}/messages`)).status).toBe(404);
    expect((await teamC.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: 'hi' })).status).toBe(404);
    expect((await teamC.post(`/api/team-chat/channels/${groupId}/read`)).status).toBe(404);
    expect((await teamC.patch(`/api/team-chat/groups/${groupId}`).send({ name: 'x' })).status).toBe(404);
    expect((await admin.get(`/api/team-chat/channels/${groupId}/messages`)).status).toBe(404);
    expect((await teamC.get('/api/team-chat/channels')).body.items).toHaveLength(0);
  });

  it('rename and members: group admins only', async () => {
    expect((await teamB.patch(`/api/team-chat/groups/${groupId}`).send({ name: 'Hijack' })).status).toBe(403);
    expect((await teamB.post(`/api/team-chat/groups/${groupId}/members`).send({ userIds: [w.teamC.id] })).status).toBe(403);
    const ren = await teamA.patch(`/api/team-chat/groups/${groupId}`).send({ name: 'Design team', description: null });
    expect(ren.status).toBe(200);
    expect(ren.body.item.name).toBe('Design team');
    expect((await teamA.post(`/api/team-chat/groups/${groupId}/members`).send({ userIds: [inactiveId] })).status).toBe(400);
    const add = await teamA.post(`/api/team-chat/groups/${groupId}/members`).send({ userIds: [w.teamC.id, w.admin.id, w.teamB.id] });
    expect(add.status).toBe(200);
    expect(add.body.item.memberCount).toBe(4);
    // an ADMIN user who is a member can manage the group too
    expect((await admin.patch(`/api/team-chat/groups/${groupId}`).send({ description: 'by admin' })).status).toBe(200);
    // a plain member cannot remove someone else
    expect((await teamB.delete(`/api/team-chat/groups/${groupId}/members/${w.teamC.id}`)).status).toBe(403);
    expect((await teamA.delete(`/api/team-chat/groups/${groupId}/members/${w.teamC.id}`)).status).toBe(200);
    expect((await teamC.get(`/api/team-chat/channels/${groupId}/messages`)).status).toBe(404);
  });

  it('anyone can leave; the last admin leaving hands over admin', async () => {
    expect((await teamB.delete(`/api/team-chat/groups/${groupId}/members/${w.teamB.id}`)).status).toBe(200);
    expect((await teamB.get(`/api/team-chat/channels/${groupId}/messages`)).status).toBe(404);
    expect((await teamA.delete(`/api/team-chat/groups/${groupId}/members/${w.teamA.id}`)).status).toBe(200);
    const left = await prisma.teamChannelMember.findMany({ where: { channelId: groupId } });
    expect(left.map((m) => m.userId)).toEqual([w.admin.id]);
    expect(left[0].isAdmin).toBe(true);
  });

  it('deleting: group admins or ADMIN users only', async () => {
    const g = await teamB.post('/api/team-chat/groups').send({ name: 'Temp', memberIds: [w.teamC.id, w.admin.id] });
    const id = g.body.item.id;
    await teamC.post(`/api/team-chat/channels/${id}/messages`).send({ body: 'hello' });
    expect((await teamC.delete(`/api/team-chat/groups/${id}`)).status).toBe(403);
    expect((await admin.delete(`/api/team-chat/groups/${id}`)).status).toBe(200);
    expect(await prisma.teamChannel.count({ where: { id } })).toBe(0);
    expect(await prisma.teamMessage.count({ where: { channelId: id } })).toBe(0);
    const g2 = await teamB.post('/api/team-chat/groups').send({ name: 'Temp2', memberIds: [] });
    expect((await teamB.delete(`/api/team-chat/groups/${g2.body.item.id}`)).status).toBe(200);
  });
});

describe('team chat: direct messages', () => {
  let dmId: string;

  it('find-or-create is unique per pair (either direction)', async () => {
    const a = await teamA.post('/api/team-chat/direct').send({ userId: w.teamB.id });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    dmId = a.body.item.id;
    expect(a.body.item.kind).toBe('DIRECT');
    expect(a.body.item.name).toBe('Team B');
    const again = await teamA.post('/api/team-chat/direct').send({ userId: w.teamB.id });
    expect(again.status).toBe(200);
    expect(again.body.item.id).toBe(dmId);
    const back = await teamB.post('/api/team-chat/direct').send({ userId: w.teamA.id });
    expect(back.body.item.id).toBe(dmId);
    expect(back.body.item.name).toBe('Team A');
    expect(await prisma.teamChannel.count({ where: { kind: 'DIRECT' } })).toBe(1);
    expect((await teamA.post('/api/team-chat/direct').send({ userId: w.teamA.id })).status).toBe(400);
    expect((await teamA.post('/api/team-chat/direct').send({ userId: inactiveId })).status).toBe(400);
    expect((await teamA.post('/api/team-chat/direct').send({ userId: w.userA.id })).status).toBe(400);
    // DMs are not groups
    expect((await teamA.patch(`/api/team-chat/groups/${dmId}`).send({ name: 'x' })).status).toBe(404);
    expect((await teamC.get(`/api/team-chat/channels/${dmId}/messages`)).status).toBe(404);
  });

  it('DM notification at most once per 10 minutes per sender -> recipient', async () => {
    await teamA.post(`/api/team-chat/channels/${dmId}/messages`).send({ body: 'one' });
    await teamA.post(`/api/team-chat/channels/${dmId}/messages`).send({ body: 'two' });
    await teamA.post(`/api/team-chat/channels/${dmId}/messages`).send({ body: 'three' });
    expect(await notifs(w.teamB.id, 'TEAM_CHAT_DM')).toBe(1);
    expect(await notifs(w.teamA.id, 'TEAM_CHAT_DM')).toBe(0);
    await teamB.post(`/api/team-chat/channels/${dmId}/messages`).send({ body: 'reply' });
    expect(await notifs(w.teamA.id, 'TEAM_CHAT_DM')).toBe(1);
    const n = await prisma.notification.findFirst({ where: { userId: w.teamB.id, type: 'TEAM_CHAT_DM' } });
    expect(n?.entity).toBe('team_chat');
    expect(n?.entityId).toBe(dmId);
  });

  it('unread counts and read (replying marks everything before as read)', async () => {
    expect((await teamB.get('/api/team-chat/unread')).body.total).toBe(0); // teamB replied after reading
    const u = await teamA.get('/api/team-chat/unread');
    expect(u.body.total).toBe(1);
    expect(u.body.items).toEqual([{ channelId: dmId, unread: 1 }]);
    const list = await teamA.get('/api/team-chat/channels');
    const dm = list.body.items.find((c: { id: string }) => c.id === dmId);
    expect(dm.unread).toBe(1);
    expect(dm.lastMessage.body).toBe('reply');
    expect(dm.other.id).toBe(w.teamB.id);
    expect((await teamA.post(`/api/team-chat/channels/${dmId}/read`)).status).toBe(200);
    expect((await teamA.get('/api/team-chat/unread')).body.total).toBe(0);
    await teamA.post(`/api/team-chat/channels/${dmId}/messages`).send({ body: 'four' });
    expect((await teamB.get('/api/team-chat/unread')).body.total).toBe(1);
  });

  it('polling: after= returns only newer messages; edits come back in changed', async () => {
    const page = await teamA.get(`/api/team-chat/channels/${dmId}/messages`);
    expect(page.body.items.map((m: { body: string }) => m.body)).toEqual(['one', 'two', 'three', 'reply', 'four']);
    const last = page.body.items.at(-1).id;
    const since = page.body.serverTime;
    const m = await teamB.post(`/api/team-chat/channels/${dmId}/messages`).send({ body: 'new' });
    const inc = await teamA.get(`/api/team-chat/channels/${dmId}/messages`).query({ after: last, changedSince: since });
    expect(inc.body.items.map((x: { id: string }) => x.id)).toEqual([m.body.item.id]);
    const first = page.body.items[0].id;
    await teamA.patch(`/api/team-chat/channels/${dmId}/messages/${first}`).send({ body: 'one (edited)' });
    const inc2 = await teamB.get(`/api/team-chat/channels/${dmId}/messages`).query({ after: m.body.item.id, changedSince: since });
    expect(inc2.body.items).toHaveLength(0);
    expect(inc2.body.changed.map((x: { body: string }) => x.body)).toEqual(['one (edited)']);
    expect(inc2.body.changed[0].editedAt).toBeTruthy();
  });
});

describe('team chat: messages', () => {
  let groupId: string;

  beforeAll(async () => {
    const g = await teamA.post('/api/team-chat/groups').send({ name: 'Ops', memberIds: [w.teamB.id, w.admin.id] });
    groupId = g.body.item.id;
  });

  it('mentions notify members only (always, not deduped); non-members are ignored', async () => {
    const before = await notifs(w.teamB.id, 'TEAM_CHAT_MENTION');
    const r = await teamA.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: '@Team B @Team C look', mentions: [w.teamB.id, w.teamC.id, w.teamA.id] });
    expect(r.status).toBe(201);
    expect(r.body.item.mentions).toEqual([{ id: w.teamB.id, name: 'Team B' }]);
    await teamA.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: '@Team B again', mentions: [w.teamB.id] });
    expect(await notifs(w.teamB.id, 'TEAM_CHAT_MENTION')).toBe(before + 2);
    expect(await notifs(w.teamC.id, 'TEAM_CHAT_MENTION')).toBe(0);
    expect(await notifs(w.teamA.id, 'TEAM_CHAT_MENTION')).toBe(0);
    expect(await notifs(w.admin.id, 'TEAM_CHAT_MENTION')).toBe(0);
    // plain group messages notify nobody
    await teamA.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: 'no mention' });
    expect(await notifs(w.admin.id, 'TEAM_CHAT_MENTION')).toBe(0);
  });

  it('@all / @everyone notifies every member but the sender', async () => {
    const bBefore = await notifs(w.teamB.id, 'TEAM_CHAT_MENTION');
    const r = await teamA.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: 'Meeting now @all' });
    expect(r.body.item.mentionAll).toBe(true);
    expect(await notifs(w.admin.id, 'TEAM_CHAT_MENTION')).toBe(1);
    expect(await notifs(w.teamB.id, 'TEAM_CHAT_MENTION')).toBe(bBefore + 1);
    expect(await notifs(w.teamA.id, 'TEAM_CHAT_MENTION')).toBe(0);
    await teamB.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: '@everyone thanks' });
    expect(await notifs(w.teamA.id, 'TEAM_CHAT_MENTION')).toBe(1);
    const n = await prisma.notification.findFirst({ where: { userId: w.admin.id, type: 'TEAM_CHAT_MENTION' }, orderBy: { createdAt: 'asc' } });
    expect(JSON.parse(n!.data!)).toMatchObject({ sender: 'Team A', channel: 'Ops' });
    // email-only text: not a mention
    const e = await teamA.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: 'mail me at x@all.com' });
    expect(e.body.item.mentionAll).toBe(false);
  });

  it('edit / delete only my own messages; deleted messages are soft-deleted and hidden', async () => {
    const m = await teamA.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: 'secret text' });
    const id = m.body.item.id;
    expect((await teamB.patch(`/api/team-chat/channels/${groupId}/messages/${id}`).send({ body: 'x' })).status).toBe(403);
    expect((await teamB.delete(`/api/team-chat/channels/${groupId}/messages/${id}`)).status).toBe(403);
    expect((await teamC.delete(`/api/team-chat/channels/${groupId}/messages/${id}`)).status).toBe(404);
    const ed = await teamA.patch(`/api/team-chat/channels/${groupId}/messages/${id}`).send({ body: 'edited text' });
    expect(ed.status).toBe(200);
    expect(ed.body.item.editedAt).toBeTruthy();
    const unreadBefore = (await teamB.get('/api/team-chat/unread')).body.total;
    const del = await teamA.delete(`/api/team-chat/channels/${groupId}/messages/${id}`);
    expect(del.status).toBe(200);
    expect(del.body.item.deleted).toBe(true);
    expect(del.body.item.body).toBe('');
    expect(await prisma.teamMessage.count({ where: { id } })).toBe(1);
    const list = await teamB.get(`/api/team-chat/channels/${groupId}/messages`);
    const row = list.body.items.find((x: { id: string }) => x.id === id);
    expect(row).toMatchObject({ deleted: true, body: '' });
    expect((await teamB.get('/api/team-chat/unread')).body.total).toBe(unreadBefore - 1);
    expect((await teamA.patch(`/api/team-chat/channels/${groupId}/messages/${id}`).send({ body: 'again' })).status).toBe(404);
  });

  it('validation: empty body rejected; members joined later do not see old messages as unread', async () => {
    expect((await teamA.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: '   ' })).status).toBe(400);
    await teamA.post(`/api/team-chat/groups/${groupId}/members`).send({ userIds: [w.teamC.id] });
    const u = await teamC.get('/api/team-chat/unread');
    expect(u.body.total).toBe(0);
    await teamA.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: 'welcome' });
    expect((await teamC.get('/api/team-chat/unread')).body.total).toBe(1);
  });

  it('unauthenticated requests are rejected', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('./helpers');
    expect((await request(app).get('/api/team-chat/unread')).status).toBe(401);
  });
});

const fakeWebm = () => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(1024, 3)]);

describe('team chat: voice messages and attachments', () => {
  let groupId: string;
  let voiceId: string;

  beforeAll(async () => {
    const g = await teamA.post('/api/team-chat/groups').send({ name: 'Voice', memberIds: [w.teamB.id] });
    groupId = g.body.item.id;
  });

  const url = (messageId: string, ch = groupId) => `/api/team-chat/channels/${ch}/messages/${messageId}/attachment`;

  it('sends a voice message (multipart, empty text) with its duration', async () => {
    const r = await teamA.post(`/api/team-chat/channels/${groupId}/messages`)
      .field('body', '')
      .field('audioDurationMs', '3500')
      .attach('file', fakeWebm(), { filename: 'voice.webm', contentType: 'audio/webm;codecs=opus' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    voiceId = r.body.item.id;
    expect(r.body.item.body).toBe('');
    expect(r.body.item.attachment).toEqual({ name: 'voice.webm', mime: 'audio/webm', size: 4 + 1024, voice: true, durationMs: 3500 });
    const list = await teamB.get('/api/team-chat/channels');
    const ch = list.body.items.find((c: { id: string }) => c.id === groupId);
    expect(ch.lastMessage).toMatchObject({ body: '', voice: true, attachmentName: 'voice.webm' });
  });

  it('members download it (Range supported); non-members and other channels get 404', async () => {
    const full = await teamB.get(url(voiceId)).query({ inline: '1' }).buffer(true);
    expect(full.status).toBe(200);
    expect(full.headers['content-type']).toBe('audio/webm');
    expect(full.headers['content-length']).toBe(String(4 + 1024));
    expect(full.headers['content-disposition']).toMatch(/^inline/);
    const part = await teamB.get(url(voiceId)).set('Range', 'bytes=4-');
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 4-1027/${4 + 1024}`);
    expect((await teamC.get(url(voiceId))).status).toBe(404);
    expect((await admin.get(url(voiceId))).status).toBe(404); // not a member, even as ADMIN
    expect((await alice.get(url(voiceId))).status).toBe(403); // clients never reach team chat
    // the message id through a channel the user IS a member of, but that does not hold it
    const own = await teamC.post('/api/team-chat/groups').send({ name: 'Solo', memberIds: [] });
    expect((await teamC.get(url(voiceId, own.body.item.id))).status).toBe(404);
    // a text message has no attachment
    const txt = await teamA.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: 'plain' });
    expect((await teamA.get(url(txt.body.item.id))).status).toBe(404);
  });

  it('voice-only DM notification says "voice" (rendered in the reader\'s language)', async () => {
    const dm = await teamC.post('/api/team-chat/direct').send({ userId: w.admin.id });
    const r = await teamC.post(`/api/team-chat/channels/${dm.body.item.id}/messages`).field('audioDurationMs', '900').attach('file', fakeWebm(), { filename: 'v.webm', contentType: 'audio/webm' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const n = await prisma.notification.findFirst({ where: { userId: w.admin.id, type: 'TEAM_CHAT_DM', entityId: dm.body.item.id } });
    expect(JSON.parse(n!.data!)).toMatchObject({ voice: true, preview: '' });
    const { notificationSentence } = await import('../integrations/email');
    expect(notificationSentence('en', 'TEAM_CHAT_DM', JSON.parse(n!.data!))).toContain('Voice message');
    expect(notificationSentence('ar', 'TEAM_CHAT_DM', JSON.parse(n!.data!))).toContain('رسالة صوتية');
  });

  it('general attachments: an image with a caption and mentions', async () => {
    const r = await teamB.post(`/api/team-chat/channels/${groupId}/messages`)
      .field('body', '@Team A look')
      .field('mentions', JSON.stringify([w.teamA.id]))
      .attach('file', tinyPng(), { filename: 'shot.png', contentType: 'image/png' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.item.attachment).toMatchObject({ name: 'shot.png', mime: 'image/png', voice: false, durationMs: null });
    expect(r.body.item.mentions).toEqual([{ id: w.teamA.id, name: 'Team A' }]);
    const dl = await teamA.get(url(r.body.item.id));
    expect(dl.status).toBe(200);
    expect(dl.headers['content-disposition']).toMatch(/^attachment/);
    // a caption of an attachment may be removed; a plain text message cannot become empty
    expect((await teamB.patch(`/api/team-chat/channels/${groupId}/messages/${r.body.item.id}`).send({ body: '' })).status).toBe(200);
    const txt = await teamB.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: 'text' });
    expect((await teamB.patch(`/api/team-chat/channels/${groupId}/messages/${txt.body.item.id}`).send({ body: '' })).status).toBe(400);
  });

  it('empty body is allowed only with an attachment; disallowed types are rejected and nothing is stored', async () => {
    const count = await prisma.teamMessage.count({ where: { channelId: groupId } });
    expect((await teamA.post(`/api/team-chat/channels/${groupId}/messages`).send({ body: '' })).status).toBe(400);
    expect((await teamA.post(`/api/team-chat/channels/${groupId}/messages`).field('body', '').field('audioDurationMs', '1000')).status).toBe(400);
    const exe = await teamA.post(`/api/team-chat/channels/${groupId}/messages`).attach('file', Buffer.from('MZ\x90\x00'), { filename: 'run.exe', contentType: 'application/octet-stream' });
    expect(exe.status).toBe(400);
    const svg = await teamA.post(`/api/team-chat/channels/${groupId}/messages`).attach('file', Buffer.from('<svg/>'), { filename: 'x.svg', contentType: 'image/svg+xml' });
    expect(svg.status).toBe(400);
    const fake = await teamA.post(`/api/team-chat/channels/${groupId}/messages`).attach('file', Buffer.from('<html><script>1</script></html>'), { filename: 'v.webm', contentType: 'audio/webm' });
    expect(fake.status).toBe(400);
    expect(fake.body.error.code).toBe('FILE_CONTENT_MISMATCH');
    expect((await teamC.post(`/api/team-chat/channels/${groupId}/messages`).attach('file', fakeWebm(), { filename: 'v.webm', contentType: 'audio/webm' })).status).toBe(404);
    expect(await prisma.teamMessage.count({ where: { channelId: groupId } })).toBe(count);
  });

  it('deleting the message removes the attachment', async () => {
    const del = await teamA.delete(`/api/team-chat/channels/${groupId}/messages/${voiceId}`);
    expect(del.status).toBe(200);
    expect(del.body.item.attachment).toBeNull();
    expect((await teamB.get(url(voiceId))).status).toBe(404);
    const row = await prisma.teamMessage.findUnique({ where: { id: voiceId } });
    expect(row?.attachmentKey).toBeNull();
  });
});
