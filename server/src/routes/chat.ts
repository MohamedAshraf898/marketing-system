// Owner: catalogChat. Client <-> agency chat: one conversation per client.
//
// Who may use a client's conversation:
//   CLIENT -> only their own company (scope.clientId)
//   ADMIN  -> every client
//   TEAM   -> clients they are fully assigned to (scope.fullClientIds: assignments; operations managers / accountants
//             cover every client) + clients they are the account manager of
// Anyone else gets 404 (existence is never revealed). No websockets (Cloudflare Workers): the UI polls.
import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { authenticate } from '../auth/middleware';
import { isAdmin, isClient, type Scope } from '../authz/scope';
import { config } from '../config';
import { prisma } from '../db';
import { ctxOf } from '../lib/context';
import { Errors } from '../lib/errors';
import { asyncHandler, idParam, parse, qs } from '../lib/http';
import { storage } from '../storage';
import { singleFile } from '../storage/uploadMiddleware';
import { validateUpload } from '../storage/uploadRules';
import { notify } from '../services/notifications';
import { INLINE_SAFE_MIME } from '../../../shared/src/uploads';

export const chatRouter = Router();
chatRouter.use(authenticate);

const PAGE = 50;
const NOTIFY_WINDOW_MS = 10 * 60 * 1000;
const NONE = '__none__';

const fileSel = { id: true, fileName: true, fileType: true, size: true } satisfies Prisma.FileSelect;
const userSel = { id: true, name: true, avatar: true, role: true, jobTitle: true } satisfies Prisma.UserSelect;

/** Client ids this user may chat in, or null = every client (admin). */
async function chatClientIds(scope: Scope): Promise<string[] | null> {
  if (isAdmin(scope)) return null;
  if (isClient(scope)) return scope.clientId ? [scope.clientId] : [];
  const managed = await prisma.client.findMany({ where: { accountManagerId: scope.userId }, select: { id: true } });
  return [...new Set([...scope.fullClientIds, ...managed.map((c) => c.id)])];
}

const clientIdWhere = (ids: string[] | null): Prisma.ClientWhereInput => (ids === null ? {} : { id: { in: ids.length ? ids : [NONE] } });

/** The client of a conversation, if this user may use it (else 404). */
async function findChatClient(scope: Scope, clientId: string) {
  let allowed: boolean;
  if (isAdmin(scope)) allowed = true;
  else if (isClient(scope)) allowed = !!scope.clientId && scope.clientId === clientId;
  else allowed = scope.fullClientIds.includes(clientId);
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { id: true, companyName: true, name: true, logo: true, accountManagerId: true, accountManager: { select: userSel } },
  });
  if (!client) throw Errors.notFound();
  if (!allowed && !(scope.role === 'TEAM' && client.accountManagerId === scope.userId)) throw Errors.notFound();
  return client;
}

type MsgRow = { id: string; clientId: string; senderId: string; body: string; fileId: string | null; createdAt: Date };

/** Adds the sender and the attachment to raw rows (no relations on ChatMessage). */
async function present(rows: MsgRow[]) {
  const userIds = [...new Set(rows.map((r) => r.senderId))];
  const fileIds = [...new Set(rows.map((r) => r.fileId).filter((x): x is string => !!x))];
  const [users, files] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: userSel }) : [],
    fileIds.length ? prisma.file.findMany({ where: { id: { in: fileIds } }, select: fileSel }) : [],
  ]);
  const u = new Map(users.map((x) => [x.id, x]));
  const f = new Map(files.map((x) => [x.id, x]));
  return rows.map((r) => {
    const s = u.get(r.senderId);
    return {
      id: r.id, clientId: r.clientId, body: r.body, createdAt: r.createdAt,
      sender: s ? { id: s.id, name: s.name, avatar: s.avatar, fromClient: s.role === 'CLIENT', jobTitle: s.role === 'CLIENT' ? null : s.jobTitle } : null,
      file: r.fileId ? (f.get(r.fileId) ?? null) : null,
    };
  });
}

/** Unread counts per client for one user (messages by others after their last read). */
async function unreadCounts(userId: string, clientIds: string[] | null): Promise<Map<string, number>> {
  const reads = await prisma.chatRead.findMany({ where: { userId, ...(clientIds ? { clientId: { in: clientIds } } : {}) }, select: { clientId: true, readAt: true } });
  const readIds = reads.map((r) => r.clientId);
  const or: Prisma.ChatMessageWhereInput[] = reads.map((r) => ({ clientId: r.clientId, createdAt: { gt: r.readAt } }));
  // conversations never opened: everything counts
  if (clientIds === null) or.push({ clientId: { notIn: readIds.length ? readIds : [NONE] } });
  else {
    const never = clientIds.filter((id) => !readIds.includes(id));
    if (never.length) or.push({ clientId: { in: never } });
  }
  if (!or.length) return new Map();
  const rows = await prisma.chatMessage.groupBy({ by: ['clientId'], where: { senderId: { not: userId }, OR: or }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.clientId, r._count._all]));
}

/** GET /chat/unread -> { total, items: [{ clientId, unread }] } (only clients with unread messages). */
chatRouter.get(
  '/unread',
  asyncHandler(async (req, res) => {
    const { scope } = ctxOf(req);
    const ids = await chatClientIds(scope);
    const counts = await unreadCounts(scope.userId, ids);
    const items = [...counts.entries()].map(([clientId, unread]) => ({ clientId, unread }));
    res.json({ total: items.reduce((a, i) => a + i.unread, 0), items });
  }),
);

/** GET /chat/conversations -> every conversation this user may open, newest activity first. */
chatRouter.get(
  '/conversations',
  asyncHandler(async (req, res) => {
    const { scope } = ctxOf(req);
    const ids = await chatClientIds(scope);
    const q = qs(req.query, 'q');
    const clients = await prisma.client.findMany({
      where: { AND: [clientIdWhere(ids), q ? { OR: [{ companyName: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] } : {}] },
      select: { id: true, companyName: true, name: true, logo: true, accountManager: { select: userSel } },
      take: 500,
    });
    const cids = clients.map((c) => c.id);
    const [lasts, counts] = await Promise.all([
      cids.length ? prisma.chatMessage.findMany({ where: { clientId: { in: cids } }, orderBy: [{ clientId: 'asc' }, { createdAt: 'desc' }], distinct: ['clientId'] }) : [],
      unreadCounts(scope.userId, ids),
    ]);
    const presented = new Map((await present(lasts)).map((m) => [m.clientId, m]));
    const items = clients.map((c) => ({
      clientId: c.id, companyName: c.companyName, contactName: c.name, hasLogo: !!c.logo,
      accountManager: c.accountManager ? { id: c.accountManager.id, name: c.accountManager.name, avatar: c.accountManager.avatar, jobTitle: c.accountManager.jobTitle } : null,
      lastMessage: presented.get(c.id) ?? null,
      unread: counts.get(c.id) ?? 0,
    }));
    items.sort((a, b) => {
      const ta = a.lastMessage ? new Date(a.lastMessage.createdAt).getTime() : 0;
      const tb = b.lastMessage ? new Date(b.lastMessage.createdAt).getTime() : 0;
      return tb - ta || a.companyName.localeCompare(b.companyName);
    });
    res.json({ items });
  }),
);

/**
 * GET /chat/:clientId/messages            -> the newest 50 (oldest first)
 * GET /chat/:clientId/messages?after=<id|iso> -> only newer ones (polling)
 * GET /chat/:clientId/messages?before=<id>   -> the 50 before that message (load older)
 */
chatRouter.get(
  '/:clientId/messages',
  asyncHandler(async (req, res) => {
    const { scope } = ctxOf(req);
    const client = await findChatClient(scope, idParam(req, 'clientId'));
    const after = qs(req.query, 'after');
    const before = qs(req.query, 'before');
    const base: Prisma.ChatMessageWhereInput = { clientId: client.id };
    let rows: MsgRow[];
    if (after) {
      let cursor: { createdAt: Date; id: string } | null = null;
      const asDate = /^\d{4}-\d{2}-\d{2}T/.test(after) ? new Date(after) : null;
      if (asDate && !Number.isNaN(asDate.getTime())) cursor = { createdAt: asDate, id: '' };
      else {
        const m = await prisma.chatMessage.findFirst({ where: { id: after, clientId: client.id }, select: { id: true, createdAt: true } });
        if (!m) throw Errors.validation({ after: 'invalid' });
        cursor = m;
      }
      rows = await prisma.chatMessage.findMany({
        where: { ...base, OR: [{ createdAt: { gt: cursor.createdAt } }, ...(cursor.id ? [{ createdAt: cursor.createdAt, id: { gt: cursor.id } }] : [])] },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 200,
      });
    } else {
      let where = base;
      if (before) {
        const m = await prisma.chatMessage.findFirst({ where: { id: before, clientId: client.id }, select: { createdAt: true } });
        if (!m) throw Errors.validation({ before: 'invalid' });
        where = { ...base, createdAt: { lt: m.createdAt } };
      }
      rows = (await prisma.chatMessage.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: PAGE + 1 })).reverse();
    }
    const hasMore = !after && rows.length > PAGE;
    if (hasMore) rows = rows.slice(1);
    const am = client.accountManager;
    res.json({
      items: await present(rows),
      hasMore,
      client: { id: client.id, companyName: client.companyName, contactName: client.name, hasLogo: !!client.logo },
      accountManager: am ? { id: am.id, name: am.name, avatar: am.avatar, jobTitle: am.jobTitle } : null,
    });
  }),
);

const sendSchema = z.object({ body: z.string().trim().max(8000).default(''), fileId: z.string().min(1).max(64).nullish() }).strict();

/** Who hears about a new message: client message -> the account manager (or the admins); staff message -> the client's users. */
async function chatRecipients(client: { id: string; accountManagerId: string | null }, fromClient: boolean): Promise<string[]> {
  if (!fromClient) {
    const users = await prisma.user.findMany({ where: { role: 'CLIENT', clientId: client.id, status: 'ACTIVE' }, select: { id: true } });
    return users.map((u) => u.id);
  }
  if (client.accountManagerId) {
    const am = await prisma.user.findFirst({ where: { id: client.accountManagerId, status: 'ACTIVE' }, select: { id: true } });
    if (am) return [am.id];
  }
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } });
  return admins.map((u) => u.id);
}

chatRouter.post(
  '/:clientId/messages',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const client = await findChatClient(ctx.scope, idParam(req, 'clientId'));
    const body = parse(sendSchema, req.body ?? {});
    if (!body.body && !body.fileId) throw Errors.validation({ body: 'required' });
    if (body.fileId) {
      // only a file uploaded to THIS conversation by this user
      const f = await prisma.file.findFirst({ where: { id: body.fileId, clientId: client.id, uploadedById: ctx.user.id }, select: { id: true } });
      if (!f) throw Errors.validation({ fileId: 'invalid' });
    }
    const row = await prisma.chatMessage.create({ data: { clientId: client.id, senderId: ctx.user.id, body: body.body, fileId: body.fileId ?? null } });
    // the sender has read everything up to their own message
    await prisma.chatRead.upsert({ where: { clientId_userId: { clientId: client.id, userId: ctx.user.id } }, create: { clientId: client.id, userId: ctx.user.id, readAt: row.createdAt }, update: { readAt: row.createdAt } });

    // notify, at most once per recipient per conversation per 10 minutes
    const fromClient = ctx.user.role === 'CLIENT';
    const recipients = (await chatRecipients(client, fromClient)).filter((id) => id !== ctx.user.id);
    if (recipients.length) {
      const recent = await prisma.notification.findMany({
        where: { userId: { in: recipients }, type: 'CHAT_MESSAGE', entityId: client.id, createdAt: { gt: new Date(Date.now() - NOTIFY_WINDOW_MS) } },
        select: { userId: true },
      });
      const skip = new Set(recent.map((n) => n.userId));
      const to = recipients.filter((id) => !skip.has(id));
      const preview = (body.body || (body.fileId ? '📎' : '')).replace(/\s+/g, ' ').slice(0, 120);
      if (to.length) await notify(to, { type: 'CHAT_MESSAGE', entity: 'chat', entityId: client.id, data: { client: client.companyName, sender: ctx.user.name, preview } }, ctx.user.id);
    }
    const [item] = await present([row]);
    res.status(201).json({ item });
  }),
);

/** POST /chat/:clientId/read -> marks the conversation read for the current user. */
chatRouter.post(
  '/:clientId/read',
  asyncHandler(async (req, res) => {
    const { scope } = ctxOf(req);
    const client = await findChatClient(scope, idParam(req, 'clientId'));
    const now = new Date();
    await prisma.chatRead.upsert({ where: { clientId_userId: { clientId: client.id, userId: scope.userId } }, create: { clientId: client.id, userId: scope.userId, readAt: now }, update: { readAt: now } });
    res.json({ ok: true, readAt: now });
  }),
);

/** POST /chat/:clientId/files (multipart "file") -> an attachment for the next message; visible to the client. */
chatRouter.post(
  '/:clientId/files',
  singleFile('file'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const client = await findChatClient(ctx.scope, idParam(req, 'clientId'));
    if (!req.file) throw Errors.badRequest('FILE_REQUIRED', 'Please choose a file to upload.');
    const v = validateUpload(req.file, config.maxUploadBytes);
    await storage.put(v.storageKey, req.file.buffer, { contentType: v.mime });
    try {
      const file = await prisma.file.create({
        data: { fileName: v.displayName, filePath: v.storageKey, fileType: v.mime, size: req.file.size, clientId: client.id, visibleToClient: true, uploadedById: ctx.user.id },
        select: fileSel,
      });
      res.status(201).json({ item: file });
    } catch (err) {
      await storage.delete(v.storageKey).catch(() => undefined);
      throw err;
    }
  }),
);

/** GET /chat/:clientId/files/:fileId -> download an attachment of this conversation (chat access, not file scope). */
chatRouter.get(
  '/:clientId/files/:fileId',
  asyncHandler(async (req, res) => {
    const { scope } = ctxOf(req);
    const client = await findChatClient(scope, idParam(req, 'clientId'));
    const fileId = idParam(req, 'fileId');
    const used = await prisma.chatMessage.findFirst({ where: { clientId: client.id, fileId }, select: { id: true } });
    const file = used ? await prisma.file.findFirst({ where: { id: fileId, clientId: client.id } }) : null;
    if (!file) throw Errors.notFound();
    const { stream, size } = await storage.get(file.filePath);
    const inline = req.query.inline === '1' && INLINE_SAFE_MIME.includes(file.fileType);
    const asciiName = file.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', inline ? file.fileType : file.fileType || 'application/octet-stream');
    res.setHeader('Content-Length', String(size));
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (inline && file.fileType.startsWith('image/')) res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }),
);
