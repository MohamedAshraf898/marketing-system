// Owner: catalogAm.  accountManagerRouter -> /account-manager
//
// One screen for an account manager: what happened lately on their clients and what needs their attention.
//   ACCOUNT_MANAGER job role -> always their own clients (clients.accountManagerId = me)
//   ADMIN / OPERATIONS_MANAGER -> any account manager (?managerId=...), default: every client they can see
// Everything is still narrowed by the caller's normal scope (clientWhere / taskWhere / ...), so nothing leaks.
import { piecesOf } from '../services/taskPieces';
import { isPastDue, pastDueWhere } from '../services/taskDue';
import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { jobRolesOf } from '../../../shared/src/permissions';
import { authenticate } from '../auth/middleware';
import { clientWhere, commentWhere, deliverableWhere, taskWhere, timeEntryWhere, type Scope } from '../authz/scope';
import { prisma } from '../db';
import { ctxOf } from '../lib/context';
import { Errors } from '../lib/errors';
import { asyncHandler, qs } from '../lib/http';
import { and } from '../services/serializers';
import { assigneeIdsOf } from '../services/tasks';
import { DAY_MS, DEFAULT_WEEKLY_CAPACITY_HOURS, dayStartMs, indicatorFor, round2, hoursOf, weekStartMs } from '../services/time';
import type { AuthUser } from '../types';

export const accountManagerRouter = Router();
accountManagerRouter.use(authenticate);

const COMMENT_DAYS = 7;
const LIST_CAP = 100;

/** 'all' = may pick any account manager; 'own' = only their own clients; null = no access. */
export function amAccess(user: Pick<AuthUser, 'role' | 'jobRole' | 'jobRoles'>): 'all' | 'own' | null {
  if (user.role === 'ADMIN') return 'all';
  if (user.role !== 'TEAM') return null;
  const roles = jobRolesOf(user);
  if (roles.includes('OPERATIONS_MANAGER')) return 'all';
  if (roles.includes('ACCOUNT_MANAGER')) return 'own';
  return null;
}

const userMini = { id: true, name: true, avatar: true } as const;
const taskSelect = {
  id: true, title: true, status: true, priority: true, dueDate: true, dueTime: true, receivedAt: true, createdAt: true, updatedAt: true, assignedToId: true,
  client: { select: { id: true, companyName: true } },
  assignedTo: { select: userMini },
  assignees: { select: { userId: true, user: { select: userMini } } },
} satisfies Prisma.TaskSelect;
type TaskRow = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;

const taskDto = (t: TaskRow) => {
  const people = new Map<string, { id: string; name: string; avatar: string | null }>();
  if (t.assignedTo) people.set(t.assignedTo.id, t.assignedTo);
  for (const a of t.assignees) if (a.user) people.set(a.user.id, a.user);
  return {
    id: t.id, title: t.title, status: t.status, priority: t.priority, dueDate: t.dueDate, receivedAt: t.receivedAt, createdAt: t.createdAt, updatedAt: t.updatedAt,
    client: t.client, assignees: [...people.values()],
  };
};

const hasAssignee: Prisma.TaskWhereInput = { OR: [{ assignedToId: { not: null } }, { assignees: { some: {} } }] };

async function managerOptions() {
  return prisma.user.findMany({
    where: {
      status: 'ACTIVE', role: { in: ['ADMIN', 'TEAM'] },
      OR: [{ accountManagerOf: { some: {} } }, { jobRole: 'ACCOUNT_MANAGER' }, { jobRoles: { has: 'ACCOUNT_MANAGER' } }],
    },
    select: { id: true, name: true, avatar: true },
    orderBy: { name: 'asc' },
  });
}

/** This week's load of each person (all of their open work the caller may see), the same way /workload counts it. */
async function capacityOf(scope: Scope, ids: string[]) {
  if (ids.length === 0) return [];
  const now = Date.now();
  const from = new Date(weekStartMs(now, 0));
  const to = new Date(from.getTime() + 7 * DAY_MS - 1);
  const today = new Date(dayStartMs(now, 0));
  const [members, open, logged] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, name: true, avatar: true, jobTitle: true, role: true, weeklyCapacityHours: true }, orderBy: { name: 'asc' } }),
    prisma.task.findMany({
      where: and<Prisma.TaskWhereInput>(taskWhere(scope), { archivedAt: null, status: { not: 'DONE' } }, { OR: [{ assignedToId: { in: ids } }, { assignees: { some: { userId: { in: ids } } } }] }),
      select: { assignedToId: true, assignees: { select: { userId: true } }, dueDate: true, dueTime: true, estimatedHours: true, actualHours: true, units: true },
      take: 20_000,
    }),
    prisma.timeEntry.groupBy({
      by: ['userId'],
      where: and<Prisma.TimeEntryWhereInput>(timeEntryWhere(scope), { userId: { in: ids }, endedAt: { not: null }, startedAt: { gte: from, lte: to } }),
      _sum: { durationSec: true },
    }),
  ]);
  const acc = new Map<string, { open: number; overdue: number; planned: number }>();
  for (const t of open) {
    const people = assigneeIdsOf(t);
    const share = people.length > 0 ? 1 / people.length : 1;
    for (const p of people.filter((x) => ids.includes(x))) {
      const a = acc.get(p) ?? { open: 0, overdue: 0, planned: 0 };
      a.open += piecesOf(t);
      if (isPastDue(t)) a.overdue += piecesOf(t);
      // planned = remaining estimate of open tasks due this week or overdue carry-over
      if (t.dueDate && t.dueDate <= to && t.estimatedHours !== null) a.planned += Math.max(0, t.estimatedHours - (t.actualHours ?? 0)) * share;
      acc.set(p, a);
    }
  }
  const loggedBy = new Map(logged.map((l) => [l.userId, l._sum.durationSec ?? 0]));
  return members.map((m) => {
    const a = acc.get(m.id) ?? { open: 0, overdue: 0, planned: 0 };
    const weekly = m.weeklyCapacityHours > 0 ? m.weeklyCapacityHours : DEFAULT_WEEKLY_CAPACITY_HOURS;
    const utilization = weekly > 0 ? a.planned / weekly : 0;
    return {
      user: { id: m.id, name: m.name, avatar: m.avatar, jobTitle: m.jobTitle, role: m.role },
      openTasks: a.open,
      overdueTasks: a.overdue,
      plannedHours: round2(a.planned),
      loggedHours: hoursOf(loggedBy.get(m.id) ?? 0),
      weeklyCapacityHours: weekly,
      utilization: Math.round(utilization * 1000) / 1000,
      indicator: indicatorFor(utilization),
    };
  });
}

accountManagerRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const { user, scope } = ctxOf(req);
    const access = amAccess(user);
    if (!access) throw Errors.forbidden();
    const asked = qs(req.query, 'managerId') || null;
    const managerId = access === 'own' ? user.id : asked;

    const clients = await prisma.client.findMany({
      where: and<Prisma.ClientWhereInput>(clientWhere(scope), managerId ? { accountManagerId: managerId } : undefined),
      select: { id: true, companyName: true, status: true, accountManager: { select: { id: true, name: true } } },
      orderBy: { companyName: 'asc' },
    });
    const clientIds = clients.map((c) => c.id);
    const base = and<Prisma.TaskWhereInput>(taskWhere(scope), { clientId: { in: clientIds }, archivedAt: null });
    const today = new Date(dayStartMs(Date.now(), 0));
    const since = new Date(Date.now() - COMMENT_DAYS * DAY_MS);

    const [taskComments, otherComments, overdue, toReceive, inReview, pendingDeliverables, assigneeRows, managers] = await Promise.all([
      prisma.taskComment.findMany({
        where: { createdAt: { gte: since }, userId: { not: user.id }, task: { is: base } },
        select: { id: true, comment: true, createdAt: true, authorType: true, user: { select: userMini }, task: { select: { id: true, title: true, client: { select: { id: true, companyName: true } } } } },
        orderBy: { createdAt: 'desc' },
        take: LIST_CAP,
      }),
      prisma.comment.findMany({
        where: and<Prisma.CommentWhereInput>(commentWhere(scope), { clientId: { in: clientIds }, createdAt: { gte: since }, userId: { not: user.id }, OR: [{ deliverableId: { not: null } }, { requestId: { not: null } }] }),
        select: {
          id: true, comment: true, createdAt: true, authorType: true, user: { select: userMini }, client: { select: { id: true, companyName: true } },
          deliverable: { select: { id: true, name: true } }, request: { select: { id: true, title: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: LIST_CAP,
      }),
      prisma.task.findMany({ where: and<Prisma.TaskWhereInput>(base, { status: { not: 'DONE' }, ...pastDueWhere() }), select: taskSelect, orderBy: { dueDate: 'asc' }, take: LIST_CAP }),
      prisma.task.findMany({ where: and<Prisma.TaskWhereInput>(base, { status: 'TODO', receivedAt: null }, hasAssignee), select: taskSelect, orderBy: { createdAt: 'asc' }, take: LIST_CAP }),
      prisma.task.findMany({ where: and<Prisma.TaskWhereInput>(base, { status: 'REVIEW' }), select: taskSelect, orderBy: { updatedAt: 'asc' }, take: LIST_CAP }),
      prisma.deliverable.findMany({
        where: and<Prisma.DeliverableWhereInput>(deliverableWhere(scope), { clientId: { in: clientIds }, status: 'PENDING_APPROVAL' }),
        select: { id: true, name: true, type: true, version: true, submittedAt: true, dueDate: true, client: { select: { id: true, companyName: true } } },
        orderBy: { submittedAt: 'asc' },
        take: LIST_CAP,
      }),
      prisma.task.findMany({ where: and<Prisma.TaskWhereInput>(base, { status: { not: 'DONE' } }), select: { assignedToId: true, assignees: { select: { userId: true } } }, take: 20_000 }),
      access === 'all' ? managerOptions() : Promise.resolve([]),
    ]);

    const comments = [
      ...taskComments.map((c) => ({
        id: `t:${c.id}`, kind: 'task' as const, comment: c.comment, createdAt: c.createdAt, authorType: c.authorType, user: c.user,
        client: c.task.client, target: { id: c.task.id, title: c.task.title }, link: `/tasks?open=${c.task.id}`,
      })),
      ...otherComments.map((c) => ({
        id: `c:${c.id}`, kind: c.deliverable ? ('deliverable' as const) : ('request' as const), comment: c.comment, createdAt: c.createdAt, authorType: c.authorType, user: c.user,
        client: c.client,
        target: c.deliverable ? { id: c.deliverable.id, title: c.deliverable.name } : { id: c.request!.id, title: c.request!.title },
        link: c.deliverable ? `/deliverables/${c.deliverable.id}` : `/requests/${c.request!.id}`,
      })),
    ]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, LIST_CAP);

    const peopleIds = [...new Set(assigneeRows.flatMap((t) => assigneeIdsOf(t)))];
    const team = await capacityOf(scope, peopleIds);

    res.json({
      access,
      managerId,
      managers,
      clients,
      comments,
      overdue: overdue.map(taskDto),
      toReceive: toReceive.map(taskDto),
      inReview: inReview.map(taskDto),
      pendingDeliverables,
      team,
    });
  }),
);
