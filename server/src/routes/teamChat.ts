// Owner: teamChat. Internal staff chat: group channels + 1:1 direct messages.
//
// Only ADMIN and TEAM users (CLIENT -> 403). Only members of a channel can see or use it (404 otherwise, so its
// existence is never revealed). Group management: group admins or any ADMIN user who is a member; anyone may leave.
// No websockets (Cloudflare Workers): the UI polls.
import { Router } from 'express';
import { z } from 'zod';
import { Prisma, type TeamChannel, type TeamChannelMember } from '@prisma/client';
import { authenticate, staffOnly } from '../auth/middleware';
import { prisma } from '../db';
import { ctxOf, type Ctx } from '../lib/context';
import { Errors } from '../lib/errors';
import { asyncHandler, idParam, parse, qs } from '../lib/http';
import { config } from '../config';
import { storage } from '../storage';
import { sendStored } from '../storage/sendStored';
import { singleFile } from '../storage/uploadMiddleware';
import { validateUpload } from '../storage/uploadRules';
import { notify } from '../services/notifications';
import { AUDIO_MIME } from '../../../shared/src/uploads';

export const teamChatRouter = Router();
teamChatRouter.use(authenticate, staffOnly);

const PAGE = 50;
const DM_NOTIFY_WINDOW_MS = 10 * 60 * 1000;
const NONE = '__none__';
const ALL_RE = /(^|[\s(])@(all|everyone|الكل|الجميع)(?=$|[\s.,!?؟،:;)])/i;

const userSel = { id: true, name: true, avatar: true, jobTitle: true, role: true, status: true } satisfies Prisma.UserSelect;
type UserRow = Prisma.UserGetPayload<{ select: typeof userSel }>;
const personOf = (u: UserRow) => ({ id: u.id, name: u.name, avatar: u.avatar, jobTitle: u.jobTitle, role: u.role, active: u.status === 'ACTIVE' });

const jsonIds = (s: string | null): string[] => {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

const directKey = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** The channel + my membership, or 404. */
async function memberChannel(channelId: string, userId: string) {
  const [channel, me] = await Promise.all([
    prisma.teamChannel.findUnique({ where: { id: channelId } }),
    prisma.teamChannelMember.findUnique({ where: { channelId_userId: { channelId, userId } } }),
  ]);
  if (!channel || !me) throw Errors.notFound();
  return { channel, me };
}

async function groupChannel(channelId: string, userId: string) {
  const r = await memberChannel(channelId, userId);
  if (r.channel.kind !== 'GROUP') throw Errors.notFound();
  return r;
}

const canManage = (ctx: Ctx, me: TeamChannelMember) => me.isAdmin || ctx.user.role === 'ADMIN';

/** Active ADMIN/TEAM users among ids (for adding members / opening DMs). Throws 400 when any id is not one. */
async function activeStaff(ids: string[], field: string): Promise<string[]> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return [];
  const users = await prisma.user.findMany({ where: { id: { in: uniq }, status: 'ACTIVE', role: { in: ['ADMIN', 'TEAM'] } }, select: { id: true } });
  if (users.length !== uniq.length) throw Errors.validation({ [field]: 'invalid_choice' });
  return uniq;
}

type MsgRow = Prisma.TeamMessageGetPayload<object>;

/** Unread messages (by others, not deleted, after my last read / join) per channel. */
async function unreadCounts(userId: string, memberships: TeamChannelMember[]): Promise<Map<string, number>> {
  if (!memberships.length) return new Map();
  const or: Prisma.TeamMessageWhereInput[] = memberships.map((m) => ({ channelId: m.channelId, createdAt: { gt: m.lastReadAt ?? m.joinedAt } }));
  const rows = await prisma.teamMessage.groupBy({ by: ['channelId'], where: { senderId: { not: userId }, deletedAt: null, OR: or }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.channelId, r._count._all]));
}

const isVoice = (r: Pick<MsgRow, 'attachmentMime'>) => !!r.attachmentMime && AUDIO_MIME.includes(r.attachmentMime);

/** The attachment of a message (download: GET /team-chat/channels/:id/messages/:messageId/attachment). */
const attachmentOf = (r: MsgRow) =>
  r.attachmentKey && !r.deletedAt
    ? { name: r.attachmentName ?? 'file', mime: r.attachmentMime ?? 'application/octet-stream', size: r.attachmentSize ?? 0, voice: isVoice(r), durationMs: r.audioDurationMs }
    : null;

/** Messages with their sender and mentioned people (no relations on TeamMessage). */
async function present(rows: MsgRow[]) {
  const ids = new Set<string>();
  for (const r of rows) {
    ids.add(r.senderId);
    if (!r.deletedAt) jsonIds(r.mentions).forEach((id) => ids.add(id));
  }
  const users = ids.size ? await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: userSel }) : [];
  const u = new Map(users.map((x) => [x.id, x]));
  return rows.map((r) => {
    const s = u.get(r.senderId);
    const deleted = !!r.deletedAt;
    return {
      id: r.id, channelId: r.channelId, createdAt: r.createdAt, editedAt: r.editedAt,
      deleted, body: deleted ? '' : r.body,
      mentionAll: deleted ? false : r.mentionAll,
      mentions: deleted ? [] : jsonIds(r.mentions).map((id) => u.get(id)).filter((x): x is UserRow => !!x).map((m) => ({ id: m.id, name: m.name })),
      sender: s ? { id: s.id, name: s.name, avatar: s.avatar, jobTitle: s.jobTitle } : null,
      attachment: attachmentOf(r),
    };
  });
}

/** Full channel summaries for the list / header. */
async function channelSummaries(userId: string, channels: TeamChannel[], memberships: TeamChannelMember[]) {
  if (!channels.length) return [];
  const ids = channels.map((c) => c.id);
  const [allMembers, lasts, counts] = await Promise.all([
    prisma.teamChannelMember.findMany({ where: { channelId: { in: ids } }, orderBy: { joinedAt: 'asc' } }),
    prisma.teamMessage.findMany({ where: { channelId: { in: ids } }, orderBy: [{ channelId: 'asc' }, { createdAt: 'desc' }], distinct: ['channelId'] }),
    unreadCounts(userId, memberships),
  ]);
  const userIds = [...new Set([...allMembers.map((m) => m.userId), ...lasts.map((l) => l.senderId)])];
  const users = await prisma.user.findMany({ where: { id: { in: userIds.length ? userIds : [NONE] } }, select: userSel });
  const u = new Map(users.map((x) => [x.id, x]));
  const mine = new Map(memberships.map((m) => [m.channelId, m]));
  const lastBy = new Map(lasts.map((l) => [l.channelId, l]));
  return channels.map((c) => {
    const members = allMembers.filter((m) => m.channelId === c.id).flatMap((m) => {
      const x = u.get(m.userId);
      return x ? [{ ...personOf(x), isAdmin: m.isAdmin }] : [];
    });
    const last = lastBy.get(c.id);
    const lastSender = last ? u.get(last.senderId) : undefined;
    const other = c.kind === 'DIRECT' ? (members.find((m) => m.id !== userId) ?? null) : null;
    return {
      id: c.id, kind: c.kind, name: c.kind === 'DIRECT' ? (other?.name ?? '') : (c.name ?? ''), description: c.description,
      createdById: c.createdById, createdAt: c.createdAt, lastMessageAt: c.lastMessageAt,
      isAdmin: mine.get(c.id)?.isAdmin ?? false,
      unread: counts.get(c.id) ?? 0,
      memberCount: members.length,
      members,
      other,
      lastMessage: last ? {
        id: last.id, body: last.deletedAt ? '' : last.body, deleted: !!last.deletedAt, createdAt: last.createdAt, senderId: last.senderId, senderName: lastSender?.name ?? '',
        voice: !last.deletedAt && !!last.attachmentKey && isVoice(last),
        attachmentName: !last.deletedAt && last.attachmentKey ? last.attachmentName : null,
      } : null,
    };
  });
}

async function summaryOf(userId: string, channelId: string) {
  const [channel, me] = await Promise.all([
    prisma.teamChannel.findUnique({ where: { id: channelId } }),
    prisma.teamChannelMember.findUnique({ where: { channelId_userId: { channelId, userId } } }),
  ]);
  if (!channel || !me) throw Errors.notFound();
  const [s] = await channelSummaries(userId, [channel], [me]);
  return s;
}

/** GET /team-chat/people -> active staff for pickers and mentions. */
teamChatRouter.get(
  '/people',
  asyncHandler(async (req, res) => {
    const q = qs(req.query, 'q');
    const users = await prisma.user.findMany({
      where: { status: 'ACTIVE', role: { in: ['ADMIN', 'TEAM'] }, ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}) },
      select: userSel,
      orderBy: { name: 'asc' },
      take: 500,
    });
    res.json({ items: users.map(personOf) });
  }),
);

/** GET /team-chat/channels -> my groups and DMs, newest activity first. */
teamChatRouter.get(
  '/channels',
  asyncHandler(async (req, res) => {
    const { user } = ctxOf(req);
    const memberships = await prisma.teamChannelMember.findMany({ where: { userId: user.id } });
    const channels = memberships.length ? await prisma.teamChannel.findMany({ where: { id: { in: memberships.map((m) => m.channelId) } } }) : [];
    const items = await channelSummaries(user.id, channels, memberships);
    const at = (c: (typeof items)[number]) => new Date(c.lastMessageAt ?? c.createdAt).getTime();
    items.sort((a, b) => at(b) - at(a));
    res.json({ items });
  }),
);

/** GET /team-chat/unread -> { total, items: [{ channelId, unread }] }. */
teamChatRouter.get(
  '/unread',
  asyncHandler(async (req, res) => {
    const { user } = ctxOf(req);
    const memberships = await prisma.teamChannelMember.findMany({ where: { userId: user.id } });
    const counts = await unreadCounts(user.id, memberships);
    const items = [...counts.entries()].map(([channelId, unread]) => ({ channelId, unread }));
    res.json({ total: items.reduce((a, i) => a + i.unread, 0), items });
  }),
);

const groupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).nullish(),
  memberIds: z.array(z.string().min(1).max(64)).max(200).default([]),
}).strict();

/** POST /team-chat/groups -> creates a group; the creator is its admin. */
teamChatRouter.post(
  '/groups',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const body = parse(groupSchema, req.body ?? {});
    const memberIds = (await activeStaff(body.memberIds.filter((id) => id !== ctx.user.id), 'memberIds'));
    const channel = await prisma.$transaction(async (tx) => {
      const c = await tx.teamChannel.create({ data: { kind: 'GROUP', name: body.name, description: body.description || null, createdById: ctx.user.id } });
      await tx.teamChannelMember.createMany({ data: [{ channelId: c.id, userId: ctx.user.id, isAdmin: true }, ...memberIds.map((userId) => ({ channelId: c.id, userId }))] });
      return c;
    });
    res.status(201).json({ item: await summaryOf(ctx.user.id, channel.id) });
  }),
);

const groupPatch = z.object({ name: z.string().trim().min(1).max(80).optional(), description: z.string().trim().max(500).nullish() }).strict();

teamChatRouter.patch(
  '/groups/:id',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const { channel, me } = await groupChannel(idParam(req), ctx.user.id);
    if (!canManage(ctx, me)) throw Errors.forbidden();
    const body = parse(groupPatch, req.body ?? {});
    await prisma.teamChannel.update({
      where: { id: channel.id },
      data: { ...(body.name !== undefined ? { name: body.name } : {}), ...(body.description !== undefined ? { description: body.description || null } : {}) },
    });
    res.json({ item: await summaryOf(ctx.user.id, channel.id) });
  }),
);

teamChatRouter.delete(
  '/groups/:id',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const { channel, me } = await groupChannel(idParam(req), ctx.user.id);
    if (!canManage(ctx, me)) throw Errors.forbidden();
    await deleteChannel(channel.id);
    res.json({ ok: true });
  }),
);

async function deleteChannel(id: string) {
  const blobs = await prisma.teamMessage.findMany({ where: { channelId: id, attachmentKey: { not: null } }, select: { attachmentKey: true } });
  await prisma.$transaction([
    prisma.teamMessage.deleteMany({ where: { channelId: id } }),
    prisma.teamChannelMember.deleteMany({ where: { channelId: id } }),
    prisma.teamChannel.delete({ where: { id } }),
  ]);
  await Promise.all(blobs.map((b) => storage.delete(b.attachmentKey!).catch(() => undefined)));
}

const addMembersSchema = z.object({ userIds: z.array(z.string().min(1).max(64)).min(1).max(200) }).strict();

teamChatRouter.post(
  '/groups/:id/members',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const { channel, me } = await groupChannel(idParam(req), ctx.user.id);
    if (!canManage(ctx, me)) throw Errors.forbidden();
    const { userIds } = parse(addMembersSchema, req.body ?? {});
    const ids = await activeStaff(userIds, 'userIds');
    await prisma.teamChannelMember.createMany({ data: ids.map((userId) => ({ channelId: channel.id, userId })), skipDuplicates: true });
    res.json({ item: await summaryOf(ctx.user.id, channel.id) });
  }),
);

/** DELETE /team-chat/groups/:id/members/:userId -> remove a member (admins) or leave (yourself). */
teamChatRouter.delete(
  '/groups/:id/members/:userId',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const { channel, me } = await groupChannel(idParam(req), ctx.user.id);
    const userId = idParam(req, 'userId');
    const self = userId === ctx.user.id;
    if (!self && !canManage(ctx, me)) throw Errors.forbidden();
    const target = await prisma.teamChannelMember.findUnique({ where: { channelId_userId: { channelId: channel.id, userId } } });
    if (!target) throw Errors.notFound();
    await prisma.teamChannelMember.delete({ where: { channelId_userId: { channelId: channel.id, userId } } });
    const left = await prisma.teamChannelMember.findMany({ where: { channelId: channel.id }, orderBy: { joinedAt: 'asc' } });
    if (!left.length) {
      await deleteChannel(channel.id);
      return res.json({ ok: true, deleted: true });
    }
    // never leave a group without an admin: the longest-standing member takes over
    if (!left.some((m) => m.isAdmin)) await prisma.teamChannelMember.update({ where: { channelId_userId: { channelId: channel.id, userId: left[0].userId } }, data: { isAdmin: true } });
    res.json({ ok: true, deleted: false, item: self ? null : await summaryOf(ctx.user.id, channel.id) });
  }),
);

const directSchema = z.object({ userId: z.string().min(1).max(64) }).strict();

/** POST /team-chat/direct {userId} -> the one DM channel of this pair (created on first use). */
teamChatRouter.post(
  '/direct',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const { userId } = parse(directSchema, req.body ?? {});
    if (userId === ctx.user.id) throw Errors.validation({ userId: 'invalid_choice' });
    const key = directKey(ctx.user.id, userId);
    let channel = await prisma.teamChannel.findUnique({ where: { directKey: key } });
    if (!channel) {
      await activeStaff([userId], 'userId');
      try {
        channel = await prisma.$transaction(async (tx) => {
          const c = await tx.teamChannel.create({ data: { kind: 'DIRECT', directKey: key, createdById: ctx.user.id } });
          await tx.teamChannelMember.createMany({ data: [{ channelId: c.id, userId: ctx.user.id }, { channelId: c.id, userId }] });
          return c;
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') channel = await prisma.teamChannel.findUnique({ where: { directKey: key } });
        else throw err;
      }
      if (!channel) throw Errors.conflict();
      return res.status(201).json({ item: await summaryOf(ctx.user.id, channel.id) });
    }
    res.json({ item: await summaryOf(ctx.user.id, channel.id) });
  }),
);

/** GET /team-chat/channels/:id -> one channel's summary (header / members panel). */
teamChatRouter.get(
  '/channels/:id',
  asyncHandler(async (req, res) => {
    const { user } = ctxOf(req);
    res.json({ item: await summaryOf(user.id, idParam(req)) });
  }),
);

/**
 * GET /team-chat/channels/:id/messages              -> the newest 50 (oldest first)
 * GET /team-chat/channels/:id/messages?after=<id|iso> -> newer ones + ones edited/deleted since (polling)
 * GET /team-chat/channels/:id/messages?before=<id>    -> the 50 before that message
 */
teamChatRouter.get(
  '/channels/:id/messages',
  asyncHandler(async (req, res) => {
    const { user } = ctxOf(req);
    const { channel } = await memberChannel(idParam(req), user.id);
    const after = qs(req.query, 'after');
    const before = qs(req.query, 'before');
    const base: Prisma.TeamMessageWhereInput = { channelId: channel.id };
    let rows: MsgRow[];
    if (after) {
      let cursor: { createdAt: Date; id: string };
      const asDate = /^\d{4}-\d{2}-\d{2}T/.test(after) ? new Date(after) : null;
      if (asDate && !Number.isNaN(asDate.getTime())) cursor = { createdAt: asDate, id: '' };
      else {
        const m = await prisma.teamMessage.findFirst({ where: { id: after, channelId: channel.id }, select: { id: true, createdAt: true } });
        if (!m) throw Errors.validation({ after: 'invalid' });
        cursor = m;
      }
      rows = await prisma.teamMessage.findMany({
        where: { ...base, OR: [{ createdAt: { gt: cursor.createdAt } }, ...(cursor.id ? [{ createdAt: cursor.createdAt, id: { gt: cursor.id } }] : [])] },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 200,
      });
    } else {
      let where = base;
      if (before) {
        const m = await prisma.teamMessage.findFirst({ where: { id: before, channelId: channel.id }, select: { createdAt: true } });
        if (!m) throw Errors.validation({ before: 'invalid' });
        where = { ...base, createdAt: { lt: m.createdAt } };
      }
      rows = (await prisma.teamMessage.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: PAGE + 1 })).reverse();
    }
    const hasMore = !after && rows.length > PAGE;
    if (hasMore) rows = rows.slice(1);
    // edits / deletions of already-loaded messages since a moment (polling clients pass changedSince)
    const changedSince = qs(req.query, 'changedSince');
    let changed: MsgRow[] = [];
    const since = changedSince ? new Date(changedSince) : null;
    if (since && !Number.isNaN(since.getTime())) {
      const seen = new Set(rows.map((r) => r.id));
      changed = (await prisma.teamMessage.findMany({ where: { ...base, OR: [{ editedAt: { gt: since } }, { deletedAt: { gt: since } }] }, take: 200 })).filter((r) => !seen.has(r.id));
    }
    res.json({ items: await present(rows), changed: await present(changed), hasMore, serverTime: new Date() });
  }),
);

const MAX_VOICE_MS = 30 * 60 * 1000;
// JSON, or multipart (field "file" + these fields as strings; mentions as a JSON array) for an attachment / voice message
const jsonArray = (v: unknown) => {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return v; }
};
const sendSchema = z.object({
  body: z.string().trim().max(8000).default(''),
  mentions: z.preprocess(jsonArray, z.array(z.string().min(1).max(64)).max(50)).optional(),
  audioDurationMs: z.coerce.number().int().min(0).max(MAX_VOICE_MS).optional(),
}).strict();

/** Mentioned ids that really are members of the channel (others are ignored), never the sender. */
async function cleanMentions(channelId: string, senderId: string, ids: string[] | undefined): Promise<string[]> {
  const uniq = [...new Set(ids ?? [])].filter((id) => id !== senderId);
  if (!uniq.length) return [];
  const rows = await prisma.teamChannelMember.findMany({ where: { channelId, userId: { in: uniq } }, select: { userId: true } });
  return rows.map((r) => r.userId);
}

teamChatRouter.post(
  '/channels/:id/messages',
  singleFile('file'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const { channel } = await memberChannel(idParam(req), ctx.user.id);
    const body = parse(sendSchema, req.body ?? {});
    if (!body.body && !req.file) throw Errors.validation({ body: 'required' }); // text, or an attachment (voice: text optional)
    const upload = req.file ? validateUpload(req.file, config.maxUploadBytes) : null;
    const voice = !!upload && AUDIO_MIME.includes(upload.mime);
    const mentions = await cleanMentions(channel.id, ctx.user.id, body.mentions);
    const mentionAll = channel.kind === 'GROUP' && ALL_RE.test(body.body);
    if (upload) await storage.put(upload.storageKey, req.file!.buffer, { contentType: upload.mime });
    let row: MsgRow;
    try {
      row = await prisma.teamMessage.create({
        data: {
          channelId: channel.id, senderId: ctx.user.id, body: body.body, mentions: mentions.length ? JSON.stringify(mentions) : null, mentionAll,
          ...(upload ? {
            attachmentKey: upload.storageKey, attachmentName: upload.displayName, attachmentMime: upload.mime, attachmentSize: req.file!.size,
            audioDurationMs: voice ? (body.audioDurationMs ?? null) : null,
          } : {}),
        },
      });
    } catch (err) {
      if (upload) await storage.delete(upload.storageKey).catch(() => undefined); // no orphan blobs
      throw err;
    }
    await prisma.$transaction([
      prisma.teamChannel.update({ where: { id: channel.id }, data: { lastMessageAt: row.createdAt } }),
      // the sender has read everything up to their own message
      prisma.teamChannelMember.update({ where: { channelId_userId: { channelId: channel.id, userId: ctx.user.id } }, data: { lastReadAt: row.createdAt } }),
    ]);

    // a voice message without text: the bell / email show "🎤 Voice message" in the reader's language (data.voice)
    const preview = (body.body || (voice ? '' : `📎 ${upload?.displayName ?? ''}`)).replace(/\s+/g, ' ').slice(0, 120);
    const extra = voice ? { voice: true } : {};
    const channelName = channel.kind === 'GROUP' ? (channel.name ?? '') : ctx.user.name;
    const members = (await prisma.teamChannelMember.findMany({ where: { channelId: channel.id }, select: { userId: true } })).map((m) => m.userId);
    const mentioned = new Set(mentionAll ? members : mentions);
    mentioned.delete(ctx.user.id);
    if (mentioned.size) {
      await notify([...mentioned], { type: 'TEAM_CHAT_MENTION', entity: 'team_chat', entityId: channel.id, data: { sender: ctx.user.name, channel: channelName, preview, ...extra } }, ctx.user.id);
    }
    if (channel.kind === 'DIRECT') {
      // at most one DM notification per sender -> recipient per 10 minutes (a mention already told them)
      const others = members.filter((id) => id !== ctx.user.id && !mentioned.has(id));
      if (others.length) {
        const recent = await prisma.notification.findMany({
          where: { userId: { in: others }, type: 'TEAM_CHAT_DM', entityId: channel.id, createdAt: { gt: new Date(Date.now() - DM_NOTIFY_WINDOW_MS) } },
          select: { userId: true },
        });
        const skip = new Set(recent.map((n) => n.userId));
        const to = others.filter((id) => !skip.has(id));
        if (to.length) await notify(to, { type: 'TEAM_CHAT_DM', entity: 'team_chat', entityId: channel.id, data: { sender: ctx.user.name, preview, ...extra } }, ctx.user.id);
      }
    }
    const [item] = await present([row]);
    res.status(201).json({ item });
  }),
);

const editSchema = z.object({ body: z.string().trim().max(8000), mentions: z.array(z.string().min(1).max(64)).max(50).optional() }).strict();

async function ownMessage(ctx: Ctx, channelId: string, messageId: string) {
  const { channel } = await memberChannel(channelId, ctx.user.id);
  const msg = await prisma.teamMessage.findFirst({ where: { id: messageId, channelId: channel.id } });
  if (!msg || msg.deletedAt) throw Errors.notFound();
  if (msg.senderId !== ctx.user.id) throw Errors.forbidden();
  return { channel, msg };
}

/** PATCH /team-chat/channels/:id/messages/:messageId -> edit my own message (no new notifications). */
teamChatRouter.patch(
  '/channels/:id/messages/:messageId',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const { channel, msg } = await ownMessage(ctx, idParam(req), idParam(req, 'messageId'));
    const body = parse(editSchema, req.body ?? {});
    if (!body.body && !msg.attachmentKey) throw Errors.validation({ body: 'required' }); // a caption may be removed, a text not
    const mentions = body.mentions ? await cleanMentions(channel.id, ctx.user.id, body.mentions) : jsonIds(msg.mentions);
    const row = await prisma.teamMessage.update({
      where: { id: msg.id },
      data: { body: body.body, mentions: mentions.length ? JSON.stringify(mentions) : null, mentionAll: channel.kind === 'GROUP' && ALL_RE.test(body.body), editedAt: new Date() },
    });
    const [item] = await present([row]);
    res.json({ item });
  }),
);

/** DELETE /team-chat/channels/:id/messages/:messageId -> soft delete my own message ("message deleted"). */
teamChatRouter.delete(
  '/channels/:id/messages/:messageId',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const { msg } = await ownMessage(ctx, idParam(req), idParam(req, 'messageId'));
    const row = await prisma.teamMessage.update({ where: { id: msg.id }, data: { deletedAt: new Date(), attachmentKey: null } });
    // the attachment goes away with the message (it can no longer be downloaded anyway)
    if (msg.attachmentKey) await storage.delete(msg.attachmentKey).catch(() => undefined);
    const [item] = await present([row]);
    res.json({ item });
  }),
);

/** POST /team-chat/channels/:id/read -> marks the channel read for me. */
teamChatRouter.post(
  '/channels/:id/read',
  asyncHandler(async (req, res) => {
    const { user } = ctxOf(req);
    const { channel } = await memberChannel(idParam(req), user.id);
    const now = new Date();
    await prisma.teamChannelMember.update({ where: { channelId_userId: { channelId: channel.id, userId: user.id } }, data: { lastReadAt: now } });
    res.json({ ok: true, readAt: now });
  }),
);

/** GET /team-chat/channels/:id/messages/:messageId/attachment[?inline=1] -> the message's file (members only, else 404). */
teamChatRouter.get(
  '/channels/:id/messages/:messageId/attachment',
  asyncHandler(async (req, res) => {
    const { user } = ctxOf(req);
    const { channel } = await memberChannel(idParam(req), user.id);
    const msg = await prisma.teamMessage.findFirst({ where: { id: idParam(req, 'messageId'), channelId: channel.id, deletedAt: null } });
    if (!msg?.attachmentKey) throw Errors.notFound();
    await sendStored(req, res, { key: msg.attachmentKey, mime: msg.attachmentMime ?? 'application/octet-stream', fileName: msg.attachmentName ?? 'file', inline: req.query.inline === '1' });
  }),
);
