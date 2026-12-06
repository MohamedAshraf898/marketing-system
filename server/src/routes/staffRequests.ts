// Owner: catalogRequests.  staffRequestsRouter -> /staff-requests
//
// طلبات الفريق: a team member (or admin) asks for something by type.
//   TASK_POSTPONE  - move the due date of a task they are assigned to (later than the current one). Reviewed by the task
//                    client's account manager, the task creator, OPERATIONS_MANAGER members and ADMINs. Approving it sets
//                    the task's due date through the normal task update path (so it shows in the task's activity).
//   SALARY_RAISE / ADVANCE / EQUIPMENT / OTHER - administrative: reviewed by ADMINs (the owner) only.
// Amounts are only ever returned to the requester and ADMINs. The requester can cancel while it is PENDING.
// Client work requests stay in /requests; leave and late appeals stay in Attendance.
import { Router } from 'express';
import { z } from 'zod';
import type { Prisma, StaffRequest, StaffRequestStatus, StaffRequestType } from '@prisma/client';
import { authenticate, staffOnly } from '../auth/middleware';
import { prisma } from '../db';
import { ctxOf, type Ctx } from '../lib/context';
import { isDateOnly, parseDateOnly } from '../lib/dates';
import { Errors } from '../lib/errors';
import { asyncHandler, idParam, pageMeta, paging, parse, qs, qsEnum } from '../lib/http';
import { audit } from '../services/audit';
import { notify } from '../services/notifications';
import { assignedTo, taskInclude } from '../services/tasks';
import { applyTaskPatch } from '../services/taskWrite';

export const staffRequestsRouter = Router();
staffRequestsRouter.use(authenticate, staffOnly);

export const STAFF_REQUEST_TYPES = ['TASK_POSTPONE', 'SALARY_RAISE', 'ADVANCE', 'EQUIPMENT', 'OTHER'] as const satisfies readonly StaffRequestType[];
export const STAFF_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const satisfies readonly StaffRequestStatus[];
const ADMIN_TYPES: StaffRequestType[] = ['SALARY_RAISE', 'ADVANCE', 'EQUIPMENT', 'OTHER'];
const MONEY_TYPES: StaffRequestType[] = ['SALARY_RAISE', 'ADVANCE'];

const dateStr = z.string().refine(isDateOnly, { message: 'invalid_date' }).transform(parseDateOnly);
const reason = z.string().trim().min(3).max(2000);
const createSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('TASK_POSTPONE'), taskId: z.string().min(1).max(64), requestedDate: dateStr, reason }).strict(),
  z.object({ type: z.literal('SALARY_RAISE'), amount: z.number().positive().max(10_000_000).nullish(), reason }).strict(),
  z.object({ type: z.literal('ADVANCE'), amount: z.number().positive().max(10_000_000), reason }).strict(),
  z.object({ type: z.literal('EQUIPMENT'), reason }).strict(),
  z.object({ type: z.literal('OTHER'), reason }).strict(),
]);
const decideSchema = z.object({ note: z.string().trim().max(1000).transform((v) => (v === '' ? null : v)).nullish() }).strict();

const isAdmin = (ctx: Ctx) => ctx.user.role === 'ADMIN';
const dayKey = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

async function isOpsManager(userId: string) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { jobRole: true, jobRoles: true } });
  return !!u && (u.jobRole === 'OPERATIONS_MANAGER' || u.jobRoles.includes('OPERATIONS_MANAGER'));
}

type TaskLite = { id: string; title: string; dueDate: Date | null; createdById: string | null; client: { id: string; companyName: string; accountManagerId: string | null } | null };
const taskSelect = { id: true, title: true, dueDate: true, createdById: true, client: { select: { id: true, companyName: true, accountManagerId: true } } } satisfies Prisma.TaskSelect;

/** Who may decide a request (ADMIN always). */
async function reviewerIds(type: StaffRequestType, task: TaskLite | null): Promise<string[]> {
  const where: Prisma.UserWhereInput[] = [{ role: 'ADMIN' }];
  if (type === 'TASK_POSTPONE') {
    where.push({ role: 'TEAM', OR: [{ jobRole: 'OPERATIONS_MANAGER' }, { jobRoles: { has: 'OPERATIONS_MANAGER' } }] });
    const direct = [task?.createdById, task?.client?.accountManagerId].filter((x): x is string => !!x);
    if (direct.length) where.push({ id: { in: direct }, role: { in: ['ADMIN', 'TEAM'] } });
  }
  const users = await prisma.user.findMany({ where: { status: 'ACTIVE', OR: where }, select: { id: true } });
  return users.map((u) => u.id);
}

/** May this person decide this request? The requester never decides their own (unless ADMIN). */
function canReview(ctx: Ctx, r: StaffRequest, task: TaskLite | null, ops: boolean) {
  if (isAdmin(ctx)) return true;
  if (r.requesterId === ctx.user.id || ADMIN_TYPES.includes(r.type)) return false;
  return ops || (!!task && (task.createdById === ctx.user.id || task.client?.accountManagerId === ctx.user.id));
}

/** Requests (TASK_POSTPONE only) a non-admin reviewer may see in the review box. */
async function reviewWhere(ctx: Ctx, ops: boolean): Promise<Prisma.StaffRequestWhereInput> {
  if (isAdmin(ctx)) return {};
  const base: Prisma.StaffRequestWhereInput = { type: 'TASK_POSTPONE', requesterId: { not: ctx.user.id } };
  if (ops) return base;
  const taskIds = (await prisma.staffRequest.findMany({ where: { ...base, taskId: { not: null } }, select: { taskId: true }, distinct: ['taskId'] })).map((r) => r.taskId!);
  if (!taskIds.length) return { id: '__none__' };
  const mine = await prisma.task.findMany({
    where: { id: { in: taskIds }, OR: [{ createdById: ctx.user.id }, { client: { accountManagerId: ctx.user.id } }] },
    select: { id: true },
  });
  return { ...base, taskId: { in: mine.map((t) => t.id) } };
}

async function hydrate(ctx: Ctx, rows: StaffRequest[], ops: boolean) {
  const userIds = [...new Set(rows.flatMap((r) => [r.requesterId, r.reviewerId]).filter((x): x is string => !!x))];
  const taskIds = [...new Set(rows.map((r) => r.taskId).filter((x): x is string => !!x))];
  const [users, tasks] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, avatar: true, jobTitle: true } }),
    prisma.task.findMany({ where: { id: { in: taskIds } }, select: taskSelect }),
  ]);
  const u = new Map(users.map((x) => [x.id, x]));
  const t = new Map(tasks.map((x) => [x.id, x]));
  return rows.map((r) => {
    const task = r.taskId ? (t.get(r.taskId) ?? null) : null;
    const own = r.requesterId === ctx.user.id;
    const reviewer = r.reviewerId ? u.get(r.reviewerId) : null;
    return {
      id: r.id, type: r.type, status: r.status, reason: r.reason,
      requester: u.get(r.requesterId) ?? { id: r.requesterId, name: '—', avatar: null, jobTitle: null },
      task: task ? { id: task.id, title: task.title, dueDate: dayKey(task.dueDate), client: task.client ? { id: task.client.id, companyName: task.client.companyName } : null } : null,
      requestedDate: dayKey(r.requestedDate),
      // money stays between the requester and the owner (ADMINs)
      amount: own || isAdmin(ctx) ? r.amount : null,
      reviewer: reviewer ? { id: reviewer.id, name: reviewer.name } : null,
      reviewedAt: r.reviewedAt, reviewNote: r.reviewNote, createdAt: r.createdAt,
      permissions: {
        canDecide: r.status === 'PENDING' && canReview(ctx, r, task, ops),
        canCancel: r.status === 'PENDING' && own,
      },
    };
  });
}

/** Own request, or one I may review. Everything else is a 404. */
async function findRequest(ctx: Ctx, id: string, ops: boolean) {
  const r = await prisma.staffRequest.findUnique({ where: { id } });
  if (!r) throw Errors.notFound();
  const task = r.taskId ? await prisma.task.findUnique({ where: { id: r.taskId }, select: taskSelect }) : null;
  if (r.requesterId !== ctx.user.id && !canReview(ctx, r, task, ops) && !isAdmin(ctx)) throw Errors.notFound();
  return { r, task };
}

const subjectOf = (r: { type: StaffRequestType; reason: string }, task: TaskLite | null) => (task ? task.title : r.reason.length > 60 ? `${r.reason.slice(0, 60)}…` : r.reason);
const notPending = () => Errors.conflict('INVALID_STATE', 'Only pending requests can be changed.');

// ───────────────────────── list ─────────────────────────

staffRequestsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const ops = await isOpsManager(ctx.user.id);
    const p = paging(req.query, 20);
    const box = qs(req.query, 'box') === 'review' ? 'review' : 'mine';
    const status = qsEnum(req.query, 'status', STAFF_REQUEST_STATUSES);
    const type = qsEnum(req.query, 'type', STAFF_REQUEST_TYPES);
    const scope = box === 'mine' ? { requesterId: ctx.user.id } : await reviewWhere(ctx, ops);
    const where: Prisma.StaffRequestWhereInput = { AND: [scope, status ? { status } : {}, type ? { type } : {}] };
    const reviewScope = box === 'review' ? scope : await reviewWhere(ctx, ops);
    const [total, rows, pendingReview] = await Promise.all([
      prisma.staffRequest.count({ where }),
      prisma.staffRequest.findMany({ where, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take }),
      prisma.staffRequest.count({ where: { AND: [reviewScope, { status: 'PENDING' }] } }),
    ]);
    const canReviewAny = isAdmin(ctx) || ops || (await prisma.staffRequest.count({ where: reviewScope })) > 0;
    res.json({ items: await hydrate(ctx, rows, ops), meta: pageMeta(p, total), pendingReview, canReview: canReviewAny });
  }),
);

/** My open tasks (for the "postpone" picker). */
staffRequestsRouter.get(
  '/my-tasks',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const rows = await prisma.task.findMany({
      where: { AND: [assignedTo(ctx.user.id), { status: { not: 'DONE' }, archivedAt: null }] },
      select: { id: true, title: true, dueDate: true, client: { select: { companyName: true } } },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 200,
    });
    res.json({ items: rows.map((t) => ({ id: t.id, title: t.title, dueDate: dayKey(t.dueDate), clientName: t.client?.companyName ?? null })) });
  }),
);

staffRequestsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const ops = await isOpsManager(ctx.user.id);
    const { r } = await findRequest(ctx, idParam(req), ops);
    res.json({ item: (await hydrate(ctx, [r], ops))[0] });
  }),
);

// ───────────────────────── create ─────────────────────────

staffRequestsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const body = parse(createSchema, req.body);
    let task: TaskLite | null = null;
    const data: Prisma.StaffRequestUncheckedCreateInput = { type: body.type, requesterId: ctx.user.id, reason: body.reason };
    if (body.type === 'TASK_POSTPONE') {
      const t = await prisma.task.findFirst({ where: { AND: [{ id: body.taskId }, assignedTo(ctx.user.id)] }, select: { ...taskSelect, status: true, archivedAt: true } });
      if (!t) throw Errors.validation({ taskId: 'invalid_choice' });
      if (t.status === 'DONE' || t.archivedAt) throw Errors.conflict('TASK_CLOSED', 'This task is already closed.');
      if (t.dueDate && body.requestedDate <= t.dueDate) throw Errors.badRequest('DATE_NOT_LATER', 'The new date must be after the current due date.', { requestedDate: 'invalid' });
      const open = await prisma.staffRequest.count({ where: { taskId: t.id, requesterId: ctx.user.id, status: 'PENDING' } });
      if (open) throw Errors.conflict('ALREADY_REQUESTED', 'A postponement for this task is already waiting for a decision.');
      task = t;
      Object.assign(data, { taskId: t.id, requestedDate: body.requestedDate });
    } else if (MONEY_TYPES.includes(body.type) && 'amount' in body && body.amount != null) {
      data.amount = body.amount;
    }
    const row = await prisma.staffRequest.create({ data });
    await audit(ctx, 'STAFF_REQUEST_CREATED', 'staff_request', row.id, {
      type: row.type, ...(task ? { taskId: task.id, title: task.title, from: dayKey(task.dueDate), to: dayKey(row.requestedDate) } : {}),
    }, task?.client ? { clientId: task.client.id } : undefined);
    await notify(await reviewerIds(row.type, task), { type: 'STAFF_REQUEST_CREATED', entity: 'staff_request', entityId: row.id, data: { by: ctx.user.name, kind: row.type, subject: subjectOf(row, task) } }, ctx.user.id);
    res.status(201).json({ item: (await hydrate(ctx, [row], await isOpsManager(ctx.user.id)))[0] });
  }),
);

// ───────────────────────── decide / cancel ─────────────────────────

async function decide(ctx: Ctx, id: string, decision: 'APPROVED' | 'REJECTED', note: string | null) {
  const ops = await isOpsManager(ctx.user.id);
  const { r, task } = await findRequest(ctx, id, ops);
  if (!canReview(ctx, r, task, ops)) throw Errors.forbidden();
  if (r.status !== 'PENDING') throw notPending();

  if (decision === 'APPROVED' && r.type === 'TASK_POSTPONE') {
    const full = r.taskId ? await prisma.task.findUnique({ where: { id: r.taskId }, include: taskInclude }) : null;
    if (!full) throw Errors.conflict('TASK_GONE', 'The task no longer exists.');
    // being a reviewer of this request is the permission to move this one date; everything else of the task write path applies
    const elevated: Ctx = { ...ctx, scope: { ...ctx.scope, permissions: new Set([...ctx.scope.permissions, 'tasks.edit_all']) } };
    const flipped = await prisma.staffRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'APPROVED', reviewerId: ctx.user.id, reviewedAt: new Date(), reviewNote: note } });
    if (flipped.count === 0) throw notPending();
    try {
      await applyTaskPatch(elevated, full, { dueDate: r.requestedDate });
    } catch (e) {
      await prisma.staffRequest.update({ where: { id: r.id }, data: { status: 'PENDING', reviewerId: null, reviewedAt: null, reviewNote: null } });
      throw e;
    }
  } else {
    const flipped = await prisma.staffRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: decision, reviewerId: ctx.user.id, reviewedAt: new Date(), reviewNote: note } });
    if (flipped.count === 0) throw notPending();
  }

  await audit(ctx, decision === 'APPROVED' ? 'STAFF_REQUEST_APPROVED' : 'STAFF_REQUEST_REJECTED', 'staff_request', r.id, {
    type: r.type, requesterId: r.requesterId, note, changes: { status: { from: 'PENDING', to: decision } },
    ...(task ? { taskId: task.id, title: task.title, from: dayKey(task.dueDate), to: dayKey(r.requestedDate) } : {}),
  }, task?.client ? { clientId: task.client.id } : undefined);
  await notify([r.requesterId], { type: 'STAFF_REQUEST_DECIDED', entity: 'staff_request', entityId: r.id, data: { kind: r.type, decision, subject: subjectOf(r, task), by: ctx.user.name } }, ctx.user.id);
  const fresh = await prisma.staffRequest.findUniqueOrThrow({ where: { id: r.id } });
  return (await hydrate(ctx, [fresh], ops))[0];
}

staffRequestsRouter.post(
  '/:id/approve',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const body = parse(decideSchema, req.body ?? {});
    res.json({ item: await decide(ctx, idParam(req), 'APPROVED', body.note ?? null) });
  }),
);

staffRequestsRouter.post(
  '/:id/reject',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const body = parse(decideSchema, req.body ?? {});
    res.json({ item: await decide(ctx, idParam(req), 'REJECTED', body.note ?? null) });
  }),
);

staffRequestsRouter.post(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const ops = await isOpsManager(ctx.user.id);
    const { r } = await findRequest(ctx, idParam(req), ops);
    if (r.requesterId !== ctx.user.id) throw Errors.forbidden();
    const flipped = await prisma.staffRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    if (flipped.count === 0) throw notPending();
    await audit(ctx, 'STAFF_REQUEST_CANCELLED', 'staff_request', r.id, { type: r.type });
    const fresh = await prisma.staffRequest.findUniqueOrThrow({ where: { id: r.id } });
    res.json({ item: (await hydrate(ctx, [fresh], ops))[0] });
  }),
);
