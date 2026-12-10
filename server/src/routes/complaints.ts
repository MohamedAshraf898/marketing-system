// complaintsRouter -> /complaints
//
// شكاوى الفريق: when someone else causes a problem that may be counted against a team member, that member raises it with
// the administrators straight away (who, what happened, when, the task link if any). Administrators analyse it, move it
// through NEW -> IN_REVIEW -> CLOSED and may write an outcome the reporter sees.
// Privacy: a complaint is only ever visible to its reporter and to ADMINs. The person it is about never sees it, the
// notification goes to ADMINs only, and the audit log keeps no names or text.
import { Router } from 'express';
import { z } from 'zod';
import type { Complaint, ComplaintStatus, Prisma } from '@prisma/client';
import { authenticate, staffOnly } from '../auth/middleware';
import { prisma } from '../db';
import { ctxOf, type Ctx } from '../lib/context';
import { isDateOnly, parseDateOnly } from '../lib/dates';
import { Errors } from '../lib/errors';
import { asyncHandler, idParam, pageMeta, paging, parse, qs, qsEnum } from '../lib/http';
import { audit } from '../services/audit';
import { notify } from '../services/notifications';

export const complaintsRouter = Router();
complaintsRouter.use(authenticate, staffOnly);

export const COMPLAINT_STATUSES = ['NEW', 'IN_REVIEW', 'CLOSED'] as const satisfies readonly ComplaintStatus[];
/** The complaints mailbox (Zoho), for anything that can't go through the system. Also printed in every job book. */
export const COMPLAINTS_EMAIL = 'team@ogoperation.com';

const text = (max: number) => z.string().trim().max(max).transform((v) => (v === '' ? null : v));
const createSchema = z
  .object({
    aboutUserId: z.string().min(1).max(64).nullish(),
    aboutName: text(120).nullish(),
    happenedOn: z.string().refine(isDateOnly, { message: 'invalid_date' }),
    happenedTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'invalid_time' }).nullish().or(z.literal('').transform(() => null)),
    description: z.string().trim().min(10).max(4000),
    taskLink: text(500).nullish(),
  })
  .strict()
  .refine((b) => !!b.aboutUserId || !!b.aboutName, { path: ['aboutUserId'], message: 'required' });
const updateSchema = z
  .object({ status: z.enum(COMPLAINT_STATUSES), analysis: text(4000).nullable(), outcome: text(2000).nullable() })
  .partial()
  .strict();

const isAdmin = (ctx: Ctx) => ctx.user.role === 'ADMIN';
const dayKey = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** A task id from what was pasted: a link like /tasks?open=ID or /tasks/ID, or the bare id. */
export function taskIdFromLink(link: string | null | undefined): string | null {
  if (!link) return null;
  const m = link.match(/[?&]open=([A-Za-z0-9_-]{8,64})/) ?? link.match(/\/tasks\/([A-Za-z0-9_-]{8,64})/) ?? link.match(/^([A-Za-z0-9_-]{20,64})$/);
  return m ? m[1] : null;
}

async function hydrate(ctx: Ctx, rows: Complaint[]) {
  const userIds = [...new Set(rows.flatMap((r) => [r.reporterId, r.aboutUserId, r.reviewerId]).filter((x): x is string => !!x))];
  const taskIds = [...new Set(rows.map((r) => r.taskId).filter((x): x is string => !!x))];
  const [users, tasks] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, avatar: true, jobTitle: true } }),
    prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true, client: { select: { id: true, companyName: true } } } }),
  ]);
  const u = new Map(users.map((x) => [x.id, x]));
  const t = new Map(tasks.map((x) => [x.id, x]));
  const admin = isAdmin(ctx);
  return rows.map((r) => ({
    id: r.id, status: r.status,
    reporter: u.get(r.reporterId) ?? { id: r.reporterId, name: '—', avatar: null, jobTitle: null },
    about: r.aboutUserId ? (u.get(r.aboutUserId) ?? { id: r.aboutUserId, name: '—', avatar: null, jobTitle: null }) : null,
    aboutName: r.aboutName,
    happenedOn: dayKey(r.happenedOn), happenedTime: r.happenedTime,
    description: r.description,
    task: r.taskId ? (t.get(r.taskId) ?? null) : null,
    taskLink: r.taskLink,
    // the analysis is the administrators' own notes
    analysis: admin ? r.analysis : null,
    outcome: r.outcome,
    reviewer: r.reviewerId ? { id: r.reviewerId, name: u.get(r.reviewerId)?.name ?? '—' } : null,
    reviewedAt: r.reviewedAt, createdAt: r.createdAt,
    permissions: { canManage: admin },
  }));
}

/** Own complaint, or (ADMIN) any. Everything else is a 404. */
async function findComplaint(ctx: Ctx, id: string) {
  const r = await prisma.complaint.findUnique({ where: { id } });
  if (!r || (r.reporterId !== ctx.user.id && !isAdmin(ctx))) throw Errors.notFound();
  return r;
}

const adminIds = async () => (await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })).map((x) => x.id);

// ───────────────────────── list ─────────────────────────

complaintsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const p = paging(req.query, 20);
    // administrators default to every complaint; everybody else only ever gets their own
    const box = isAdmin(ctx) && qs(req.query, 'box') !== 'mine' ? 'all' : 'mine';
    const status = qsEnum(req.query, 'status', COMPLAINT_STATUSES);
    const where: Prisma.ComplaintWhereInput = { AND: [box === 'mine' ? { reporterId: ctx.user.id } : {}, status ? { status } : {}] };
    const [total, rows, open] = await Promise.all([
      prisma.complaint.count({ where }),
      prisma.complaint.findMany({ where, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take }),
      isAdmin(ctx) ? prisma.complaint.count({ where: { status: { not: 'CLOSED' } } }) : Promise.resolve(0),
    ]);
    res.json({ items: await hydrate(ctx, rows), meta: pageMeta(p, total), box, open, isAdmin: isAdmin(ctx), email: COMPLAINTS_EMAIL });
  }),
);

/** Team members to pick "who" from (everyone active on staff except me). */
complaintsRouter.get(
  '/people',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const rows = await prisma.user.findMany({
      where: { role: { in: ['ADMIN', 'TEAM'] }, status: 'ACTIVE', id: { not: ctx.user.id } },
      select: { id: true, name: true, jobTitle: true },
      orderBy: { name: 'asc' },
    });
    res.json({ items: rows });
  }),
);

complaintsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    res.json({ item: (await hydrate(ctx, [await findComplaint(ctx, idParam(req))]))[0] });
  }),
);

// ───────────────────────── create ─────────────────────────

complaintsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const b = parse(createSchema, req.body);
    if (b.aboutUserId) {
      if (b.aboutUserId === ctx.user.id) throw Errors.validation({ aboutUserId: 'invalid_choice' });
      const about = await prisma.user.findFirst({ where: { id: b.aboutUserId, role: { in: ['ADMIN', 'TEAM'] } }, select: { id: true } });
      if (!about) throw Errors.validation({ aboutUserId: 'invalid_choice' });
    }
    const happenedOn = parseDateOnly(b.happenedOn);
    if (happenedOn.getTime() > Date.now() + 24 * 3600 * 1000) throw Errors.validation({ happenedOn: 'in_future' });
    const linkedId = taskIdFromLink(b.taskLink);
    const task = linkedId ? await prisma.task.findUnique({ where: { id: linkedId }, select: { id: true } }) : null;
    const row = await prisma.complaint.create({
      data: {
        reporterId: ctx.user.id, aboutUserId: b.aboutUserId ?? null, aboutName: b.aboutUserId ? null : (b.aboutName ?? null),
        happenedOn, happenedTime: b.happenedTime ?? null, description: b.description, taskId: task?.id ?? null, taskLink: b.taskLink ?? null,
      },
    });
    await audit(ctx, 'COMPLAINT_CREATED', 'complaint', row.id, {});
    // administrators only; the bell sentence names the reporter, never who it is about
    await notify(await adminIds(), { type: 'COMPLAINT_CREATED', entity: 'complaint', entityId: row.id, data: { by: ctx.user.name } }, ctx.user.id);
    res.status(201).json({ item: (await hydrate(ctx, [row]))[0] });
  }),
);

// ───────────────────────── review (ADMIN) ─────────────────────────

complaintsRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    if (!isAdmin(ctx)) throw Errors.forbidden();
    const r = await findComplaint(ctx, idParam(req));
    const b = parse(updateSchema, req.body);
    const data: Prisma.ComplaintUpdateInput = { ...b, reviewerId: ctx.user.id, reviewedAt: new Date() };
    const row = await prisma.complaint.update({ where: { id: r.id }, data });
    const statusChanged = !!b.status && b.status !== r.status;
    await audit(ctx, 'COMPLAINT_UPDATED', 'complaint', r.id, statusChanged ? { changes: { status: { from: r.status, to: b.status } } } : {});
    // the reporter hears when it moves, or when an answer is written for them
    if (r.reporterId !== ctx.user.id && (statusChanged || (b.outcome !== undefined && b.outcome !== r.outcome && !!b.outcome))) {
      await notify([r.reporterId], { type: 'COMPLAINT_UPDATED', entity: 'complaint', entityId: r.id, data: { state: row.status } }, ctx.user.id);
    }
    res.json({ item: (await hydrate(ctx, [row]))[0] });
  }),
);
