// Owner: Attendance group.  lateAppealsRouter -> /late-appeals
//
// تظلم: a team member who was marked late on a day can appeal it once, with a reason (always for their own record).
// `leave.approve` (ADMIN always) decides appeals; a non-admin approver can never decide their own appeal.
// Approval excuses the lateness: the day keeps its check-in time but counts no late minutes and is no longer LATE,
// so it drops out of the late-day counts in attendance, team reports and performance.
// Withdrawing a pending appeal deletes it, so the person can appeal that day again.
// A decision can be changed later (POST /:id/change): accepted -> rejected or back to pending puts the lateness back,
// rejected -> accepted excuses it. The last person who changed it and when are kept on the appeal, every change is audited.
import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { LEAVE_STATUSES } from '../../../shared/src/enums';
import { authenticate } from '../auth/middleware';
import { requirePerm } from '../authz/permissions';
import { prisma } from '../db';
import { ctxOf, type Ctx } from '../lib/context';
import { Errors } from '../lib/errors';
import { asyncHandler, idParam, pageMeta, paging, parse, qs, qsEnum } from '../lib/http';
import { addDaysKey, keyOf } from '../lib/zoned';
import { loadSchedules, recompute, scheduleOf, todayKeyFor } from '../services/attendance';
import { audit } from '../services/audit';
import { notify, permissionRecipients } from '../services/notifications';

export const lateAppealsRouter = Router();
lateAppealsRouter.use(authenticate);

/** How far back a late day can still be appealed. */
export const APPEAL_WINDOW_DAYS = 30;

const createSchema = z.object({ attendanceId: z.string().min(1).max(64), reason: z.string().trim().min(3).max(1000) }).strict();
const changeSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED', 'PENDING']),
  reason: z.string().trim().max(1000).transform((v) => (v === '' ? null : v)).nullish(),
}).strict();
const rejectSchema = z.object({ reason: z.string().trim().max(1000).transform((v) => (v === '' ? null : v)).nullish() }).strict();

const include = {
  user: { select: { id: true, name: true, avatar: true, jobTitle: true } },
  reviewedBy: { select: { id: true, name: true } },
  editedBy: { select: { id: true, name: true } },
  attendance: { select: { date: true, checkInAt: true } },
} satisfies Prisma.LateAppealInclude;
type Row = Prisma.LateAppealGetPayload<{ include: typeof include }>;

const canApprove = (ctx: Ctx) => ctx.scope.permissions.has('leave.approve');
const canSeeAll = (ctx: Ctx) => canApprove(ctx) || ctx.scope.permissions.has('attendance.view_all');

function dto(r: Row, ctx: Ctx) {
  const own = r.userId === ctx.user.id;
  const decider = canApprove(ctx) && (!own || ctx.user.role === 'ADMIN');
  return {
    id: r.id, attendanceId: r.attendanceId, userId: r.userId, user: r.user, status: r.status,
    date: keyOf(r.attendance.date), checkInAt: r.attendance.checkInAt?.toISOString() ?? null, lateMinutes: r.lateMinutes, reason: r.reason,
    reviewedBy: r.reviewedBy, reviewedAt: r.reviewedAt, rejectionReason: r.rejectionReason,
    editedBy: r.editedBy, editedAt: r.editedAt, createdAt: r.createdAt,
    permissions: {
      canDecide: r.status === 'PENDING' && decider,
      canChange: r.status !== 'PENDING' && decider,
      canWithdraw: r.status === 'PENDING' && own,
    },
  };
}

/** Own appeal, or anybody's for approvers / attendance.view_all. Everything else is a 404. */
async function findAppeal(ctx: Ctx, id: string) {
  const r = await prisma.lateAppeal.findUnique({ where: { id }, include });
  if (!r || (r.userId !== ctx.user.id && !canSeeAll(ctx))) throw Errors.notFound();
  return r;
}

const pending = () => Errors.conflict('INVALID_STATE', 'Only pending appeals can be decided.');

lateAppealsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    if (!ctx.scope.permissions.has('attendance.track') && !canSeeAll(ctx)) throw Errors.forbidden();
    const p = paging(req.query, 20);
    const status = qsEnum(req.query, 'status', LEAVE_STATUSES);
    const wanted = qs(req.query, 'userId');
    const mine = qs(req.query, 'mine') === '1' || !canSeeAll(ctx);
    const where: Prisma.LateAppealWhereInput = {
      ...(mine ? { userId: ctx.user.id } : wanted ? { userId: wanted } : {}),
      ...(status ? { status } : {}),
    };
    const [total, rows, pendingCount] = await Promise.all([
      prisma.lateAppeal.count({ where }),
      prisma.lateAppeal.findMany({ where, include, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take }),
      canApprove(ctx) ? prisma.lateAppeal.count({ where: { status: 'PENDING' } }) : Promise.resolve(null),
    ]);
    res.json({ items: rows.map((r) => dto(r, ctx)), meta: pageMeta(p, total), pendingCount });
  }),
);

lateAppealsRouter.post(
  '/',
  requirePerm('attendance.track'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const body = parse(createSchema, req.body);
    const day = await prisma.attendance.findUnique({
      where: { id: body.attendanceId },
      select: { id: true, userId: true, date: true, lateMinutes: true, lateExcused: true, scheduleId: true, user: { select: { workScheduleId: true } }, lateAppeal: { select: { id: true } } },
    });
    if (!day || day.userId !== ctx.user.id) throw Errors.notFound();
    if (day.lateMinutes <= 0 || day.lateExcused) throw Errors.conflict('NOT_LATE', 'This day is not marked late.');
    if (day.lateAppeal) throw Errors.conflict('ALREADY_APPEALED', 'This day was already appealed.');
    const s = scheduleOf(await loadSchedules(), day.scheduleId ?? day.user.workScheduleId);
    if (keyOf(day.date) < addDaysKey(todayKeyFor(s), -APPEAL_WINDOW_DAYS)) throw Errors.conflict('APPEAL_TOO_OLD', 'This day is too old to appeal.');

    let row: Row;
    try {
      row = await prisma.lateAppeal.create({ data: { attendanceId: day.id, userId: ctx.user.id, lateMinutes: day.lateMinutes, reason: body.reason }, include });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw Errors.conflict('ALREADY_APPEALED', 'This day was already appealed.');
      throw e;
    }
    const date = keyOf(day.date);
    await audit(ctx, 'LATE_APPEAL_SUBMITTED', 'late_appeal', row.id, { date, lateMinutes: day.lateMinutes });
    await notify(await permissionRecipients('leave.approve'), { type: 'LATE_APPEAL_SUBMITTED', entity: 'late_appeal', entityId: row.id, data: { by: ctx.user.name, date, minutes: day.lateMinutes } }, ctx.user.id);
    res.status(201).json({ item: dto(row, ctx) });
  }),
);

lateAppealsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    res.json({ item: dto(await findAppeal(ctx, idParam(req)), ctx) });
  }),
);

/** Approve: excuses the day's lateness (atomically with the status change). */
lateAppealsRouter.post(
  '/:id/approve',
  requirePerm('leave.approve'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    parse(z.object({}).strict(), req.body);
    const r = await findAppeal(ctx, idParam(req));
    if (r.userId === ctx.user.id && ctx.user.role !== 'ADMIN') throw Errors.forbidden();
    if (r.status !== 'PENDING') throw pending();
    await prisma.$transaction(async (tx) => {
      const flipped = await tx.lateAppeal.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'APPROVED', reviewedById: ctx.user.id, reviewedAt: new Date(), rejectionReason: null } });
      if (flipped.count === 0) throw pending();
      await tx.attendance.update({ where: { id: r.attendanceId }, data: { lateExcused: true } });
      await recompute(tx, r.attendanceId);
    });
    const date = keyOf(r.attendance.date);
    await audit(ctx, 'LATE_APPEAL_APPROVED', 'late_appeal', r.id, { userId: r.userId, userName: r.user.name, date, lateMinutes: r.lateMinutes, changes: { status: { from: 'PENDING', to: 'APPROVED' } } });
    await notify([r.userId], { type: 'LATE_APPEAL_APPROVED', entity: 'late_appeal', entityId: r.id, data: { date, by: ctx.user.name } }, ctx.user.id);
    res.json({ item: dto(await findAppeal(ctx, r.id), ctx) });
  }),
);

lateAppealsRouter.post(
  '/:id/reject',
  requirePerm('leave.approve'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const body = parse(rejectSchema, req.body);
    const r = await findAppeal(ctx, idParam(req));
    if (r.userId === ctx.user.id && ctx.user.role !== 'ADMIN') throw Errors.forbidden();
    const flipped = await prisma.lateAppeal.updateMany({
      where: { id: r.id, status: 'PENDING' },
      data: { status: 'REJECTED', reviewedById: ctx.user.id, reviewedAt: new Date(), rejectionReason: body.reason ?? null },
    });
    if (flipped.count === 0) throw pending();
    const date = keyOf(r.attendance.date);
    await audit(ctx, 'LATE_APPEAL_REJECTED', 'late_appeal', r.id, { userId: r.userId, userName: r.user.name, date, reason: body.reason ?? null, changes: { status: { from: 'PENDING', to: 'REJECTED' } } });
    await notify([r.userId], { type: 'LATE_APPEAL_REJECTED', entity: 'late_appeal', entityId: r.id, data: { date, by: ctx.user.name, reason: body.reason ?? null } }, ctx.user.id);
    res.json({ item: dto(await findAppeal(ctx, r.id), ctx) });
  }),
);

/**
 * Change a decision that was already made: APPROVED <-> REJECTED, or back to PENDING (the decision is cancelled).
 * The day's lateness follows: excused only while the appeal is APPROVED.
 */
lateAppealsRouter.post(
  '/:id/change',
  requirePerm('leave.approve'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const body = parse(changeSchema, req.body);
    const r = await findAppeal(ctx, idParam(req));
    if (r.userId === ctx.user.id && ctx.user.role !== 'ADMIN') throw Errors.forbidden();
    if (r.status === 'PENDING') throw Errors.conflict('INVALID_STATE', 'This appeal has no decision yet.');
    if (r.status === body.status && (body.status !== 'REJECTED' || (body.reason ?? null) === r.rejectionReason)) throw Errors.conflict('INVALID_STATE', 'Nothing changed.');
    const now = new Date();
    const decided = body.status !== 'PENDING';
    await prisma.$transaction(async (tx) => {
      const flipped = await tx.lateAppeal.updateMany({
        where: { id: r.id, status: r.status },
        data: {
          status: body.status,
          reviewedById: decided ? ctx.user.id : null, reviewedAt: decided ? now : null,
          rejectionReason: body.status === 'REJECTED' ? body.reason ?? null : null,
          editedById: ctx.user.id, editedAt: now,
        },
      });
      if (flipped.count === 0) throw Errors.conflict('INVALID_STATE', 'This appeal was changed by someone else - reload and try again.');
      const excused = body.status === 'APPROVED';
      if (excused !== (r.status === 'APPROVED')) {
        await tx.attendance.update({ where: { id: r.attendanceId }, data: { lateExcused: excused } });
        await recompute(tx, r.attendanceId);
      }
    });
    const date = keyOf(r.attendance.date);
    await audit(ctx, 'LATE_APPEAL_CHANGED', 'late_appeal', r.id, {
      userId: r.userId, userName: r.user.name, date, lateMinutes: r.lateMinutes, reason: body.status === 'REJECTED' ? body.reason ?? null : null,
      changes: { status: { from: r.status, to: body.status } },
    });
    await notify([r.userId], { type: 'LATE_APPEAL_CHANGED', entity: 'late_appeal', entityId: r.id, data: { date, by: ctx.user.name, status: body.status } }, ctx.user.id);
    res.json({ item: dto(await findAppeal(ctx, r.id), ctx) });
  }),
);

/** The person withdraws their own pending appeal (deleted, so the day can be appealed again). */
lateAppealsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const r = await findAppeal(ctx, idParam(req));
    if (r.userId !== ctx.user.id) throw Errors.forbidden();
    const gone = await prisma.lateAppeal.deleteMany({ where: { id: r.id, status: 'PENDING' } });
    if (gone.count === 0) throw Errors.conflict('INVALID_STATE', 'Only pending appeals can be withdrawn.');
    await audit(ctx, 'LATE_APPEAL_WITHDRAWN', 'late_appeal', r.id, { date: keyOf(r.attendance.date) });
    res.status(204).end();
  }),
);
