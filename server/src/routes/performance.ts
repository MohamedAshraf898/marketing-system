// Team performance for operations managers / administrators (`performance.view`).
//
// Transparent numbers per person over a period - no hidden score. A person is flagged "needs attention" only by
// simple, visible rules (many overdue tasks, low on-time rate, frequent late arrivals, far over / under capacity),
// and each flag says which rule fired, so the manager can talk to the person about something concrete.
import { sumPieces } from '../services/taskPieces';
import { doneOnTime, isPastDue } from '../services/taskDue';
import { Router } from 'express';
import { authenticate } from '../auth/middleware';
import { requirePerm } from '../authz/permissions';
import { jobRolesOf } from '../../../shared/src/permissions';
import { prisma } from '../db';
import { isDateOnly, parseDateOnly, endOfDayUtc } from '../lib/dates';
import { Errors } from '../lib/errors';
import { asyncHandler, qs } from '../lib/http';
import { round2 } from '../services/finance';

export const performanceRouter = Router();
performanceRouter.use(authenticate, requirePerm('performance.view'));

const DAY = 86_400_000;
export const RULES = { overdue: 3, onTimeBelow: 70, lateDays: 3, utilizationBelow: 50, utilizationAbove: 115, changesAbove: 50 } as const;

performanceRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const fromKey = qs(req.query, 'from') ?? new Date(Date.now() - 29 * DAY).toISOString().slice(0, 10);
    const toKey = qs(req.query, 'to') ?? today;
    if (!isDateOnly(fromKey) || !isDateOnly(toKey)) throw Errors.validation({ from: 'invalid_date' });
    if (toKey < fromKey) throw Errors.validation({ to: 'end_before_start' });
    const from = parseDateOnly(fromKey);
    const to = endOfDayUtc(toKey);
    const days = Math.round((parseDateOnly(toKey).getTime() - from.getTime()) / DAY) + 1;
    const jobRole = qs(req.query, 'jobRole');

    const people = await prisma.user.findMany({
      where: { role: 'TEAM', status: 'ACTIVE', ...(jobRole ? { OR: [{ jobRoles: { has: jobRole as never } }, { jobRole: jobRole as never }] } : {}) },
      select: { id: true, name: true, avatar: true, jobRole: true, jobRoles: true, jobTitle: true, weeklyCapacityHours: true },
      orderBy: { name: 'asc' },
    });
    const ids = people.map((p) => p.id);
    const todayDate = parseDateOnly(today);

    const [assigned, time, attendance, approvals] = await Promise.all([
      prisma.taskAssignee.findMany({
        where: { userId: { in: ids }, task: { archivedAt: null, OR: [{ completedAt: { gte: from, lte: to } }, { status: { not: 'DONE' } }] } },
        select: { userId: true, task: { select: { status: true, dueDate: true, dueTime: true, completedAt: true, units: true } } },
      }),
      prisma.timeEntry.groupBy({ by: ['userId'], where: { userId: { in: ids }, endedAt: { not: null }, startedAt: { gte: from, lte: to } }, _sum: { durationSec: true } }),
      prisma.attendance.findMany({ where: { userId: { in: ids }, date: { gte: from, lte: to } }, select: { userId: true, status: true, lateMinutes: true, workedMinutes: true } }),
      // decisions on deliverables the person created, inside the period
      prisma.approval.findMany({
        where: { decidedAt: { gte: from, lte: to }, decision: { in: ['APPROVED', 'CHANGES_REQUESTED'] }, deliverable: { createdById: { in: ids } } },
        select: { decision: true, deliverable: { select: { createdById: true } } },
      }),
    ]);

    const items = people.map((p) => {
      const mine = assigned.filter((a) => a.userId === p.id).map((a) => a.task);
      const done = mine.filter((t) => t.completedAt && t.completedAt >= from && t.completedAt <= to);
      const completed = sumPieces(done); // 2 videos in one task = 2 tasks
      const onTime = sumPieces(done.filter((t) => doneOnTime(t, t.completedAt!)));
      const open = mine.filter((t) => t.status !== 'DONE');
      const overdue = sumPieces(open.filter((t) => isPastDue(t)));
      const hours = round2((time.find((x) => x.userId === p.id)?._sum.durationSec ?? 0) / 3600);
      const capacity = round2((p.weeklyCapacityHours * days) / 7); // contracted weekly hours spread over the period
      const att = attendance.filter((a) => a.userId === p.id);
      const lateDays = att.filter((a) => a.status === 'LATE' || a.lateMinutes > 0).length;
      const absentDays = att.filter((a) => a.status === 'ABSENT').length;
      const dec = approvals.filter((a) => a.deliverable.createdById === p.id);
      const changes = dec.filter((a) => a.decision === 'CHANGES_REQUESTED').length;

      const onTimeRate = completed ? Math.round((onTime / completed) * 100) : null;
      const utilization = capacity > 0 ? Math.round((hours / capacity) * 100) : null;
      const changesRate = dec.length ? Math.round((changes / dec.length) * 100) : null;
      const flags: string[] = [];
      if (overdue >= RULES.overdue) flags.push('overdue');
      if (onTimeRate !== null && done.length >= 3 && onTimeRate < RULES.onTimeBelow) flags.push('onTime');
      if (lateDays >= RULES.lateDays) flags.push('late');
      if (absentDays >= 2) flags.push('absent');
      if (utilization !== null && hours > 0 && utilization < RULES.utilizationBelow) flags.push('underloaded');
      if (utilization !== null && utilization > RULES.utilizationAbove) flags.push('overloaded');
      if (changesRate !== null && dec.length >= 3 && changesRate > RULES.changesAbove) flags.push('revisions');

      return {
        user: { id: p.id, name: p.name, avatar: p.avatar, jobRole: p.jobRole, jobRoles: jobRolesOf(p), jobTitle: p.jobTitle },
        completed, onTimeRate, open: sumPieces(open), overdue,
        hours, capacity, utilization,
        workedDays: att.filter((a) => a.workedMinutes > 0).length, lateDays, absentDays,
        reviews: dec.length, changesRate, flags,
      };
    });

    const sum = (k: 'completed' | 'overdue' | 'hours' | 'lateDays') => round2(items.reduce((a, i) => a + i[k], 0));
    const totalDone = items.reduce((a, i) => a + i.completed, 0);
    const totalOnTime = items.reduce((a, i) => a + (i.onTimeRate !== null ? Math.round((i.onTimeRate / 100) * i.completed) : 0), 0);
    res.json({
      range: { from: fromKey, to: toKey, days },
      rules: RULES,
      totals: {
        people: items.length, completed: sum('completed'), overdue: sum('overdue'), hours: sum('hours'), lateDays: sum('lateDays'),
        onTimeRate: totalDone ? Math.round((totalOnTime / totalDone) * 100) : null,
        needsAttention: items.filter((i) => i.flags.length).length,
      },
      items: items.sort((a, b) => b.flags.length - a.flags.length || a.user.name.localeCompare(b.user.name)),
    });
  }),
);
