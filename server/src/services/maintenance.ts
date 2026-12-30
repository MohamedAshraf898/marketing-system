// Owner: Finance group. Scheduled housekeeping (contract expiry, overdue invoices, task reminders, attendance days,
// recurring tasks, overdue-task automations).
// startMaintenance() is called once when the server starts (never in tests; tests call runMaintenance() directly).
//
// The job is idempotent: a second run right after the first changes nothing and creates no notification, because
//   - status transitions only fire for rows that still have the old status, and
//   - every notification is de-duplicated (same user + type + entity within 24 hours).
import { runLeadFollowUps, runMeetingReminders } from './leadMachine';
import { runOfferReminders } from './leadOffer';
import { runLeadAudience } from './leadAudience';
import { taskDeadline } from './taskDue';
import { prisma } from '../db';
import { keyOf, localDateKey, zonedToUtc } from '../lib/zoned';
import { closePastDays, loadSchedules, openDayCap, scheduleOf } from './attendance';
import { syncActualHours } from './time';
import { audit } from './audit';
import { runOverdueAutomations } from './taskAutomations';
import { generateRecurringTasks } from './taskRecurrence';
import { runScheduledMetaSync } from './meta';
import { runScheduledShopifySync } from './shopify';
import { addDays, daysBetween, financeRecipients, notifyDedup, todayUtc } from './finance';
import { runCapacityAlerts } from './capacity';

const INTERVAL = 3_600_000; // hourly: every step is idempotent
const SYSTEM = { ip: null, user: null } as const;

export interface MaintenanceResult {
  leadFollowUpsSent: number;
  leadsDeferred: number;
  leadOfferReminders: number;
  leadMeetingReminders: number;
  leadAudienceUploaded: number;
  contractsExpiring: number;
  contractsExpired: number;
  invoicesOverdue: number;
  taskReminders: number;
  tasksNotReceived: number;
  attendanceDaysClosed: number;
  checkoutReminders: number;
  timersClosed: number;
  recurringTasksCreated: number;
  automationsRun: number;
  metaClientsSynced: number;
  shopifyStoresSynced: number;
}

/** Contracts: ACTIVE -> EXPIRING (end date within 30 days), ACTIVE / EXPIRING -> EXPIRED (end date passed). Never touches DRAFT / TERMINATED. */
async function contractStep(r: MaintenanceResult): Promise<void> {
  const today = todayUtc();
  const include = { client: { select: { companyName: true } } } as const;

  const expired = await prisma.contract.findMany({ where: { status: { in: ['ACTIVE', 'EXPIRING'] }, endDate: { lt: today } }, include });
  for (const c of expired) {
    const flipped = await prisma.contract.updateMany({ where: { id: c.id, status: c.status }, data: { status: 'EXPIRED' } });
    if (flipped.count === 0) continue;
    r.contractsExpired++;
    await audit(SYSTEM, 'CONTRACT_STATUS_CHANGED', 'contract', c.id, { number: c.contractNumber, from: c.status, to: 'EXPIRED', auto: true }, { clientId: c.clientId, clientVisible: c.visibleToClient });
    await notifyDedup(await financeRecipients(c.clientId, 'contracts.view'), {
      type: 'CONTRACT_EXPIRED', entity: 'contract', entityId: c.id, data: { name: c.name, client: c.client.companyName },
    });
  }

  const expiring = await prisma.contract.findMany({ where: { status: 'ACTIVE', endDate: { gte: today, lte: addDays(today, 30) } }, include });
  for (const c of expiring) {
    const flipped = await prisma.contract.updateMany({ where: { id: c.id, status: 'ACTIVE' }, data: { status: 'EXPIRING' } });
    if (flipped.count === 0) continue;
    r.contractsExpiring++;
    await audit(SYSTEM, 'CONTRACT_STATUS_CHANGED', 'contract', c.id, { number: c.contractNumber, from: 'ACTIVE', to: 'EXPIRING', auto: true }, { clientId: c.clientId, clientVisible: c.visibleToClient });
    await notifyDedup(await financeRecipients(c.clientId, 'contracts.view'), {
      type: 'CONTRACT_EXPIRING', entity: 'contract', entityId: c.id,
      data: { name: c.name, client: c.client.companyName, days: c.endDate ? daysBetween(today, c.endDate) : 0 },
    });
  }
}

/** Invoices: SENT / PENDING with a due date in the past -> OVERDUE (+ notify admins and finance-permitted team). */
async function invoiceStep(r: MaintenanceResult): Promise<void> {
  const today = todayUtc();
  const late = await prisma.invoice.findMany({
    where: { status: { in: ['SENT', 'PENDING'] }, dueDate: { lt: today } },
    include: { client: { select: { companyName: true } } },
  });
  for (const i of late) {
    const flipped = await prisma.invoice.updateMany({ where: { id: i.id, status: i.status }, data: { status: 'OVERDUE' } });
    if (flipped.count === 0) continue;
    r.invoicesOverdue++;
    await audit(SYSTEM, 'INVOICE_STATUS_CHANGED', 'invoice', i.id, { number: i.invoiceNumber, from: i.status, to: 'OVERDUE', auto: true }, {
      clientId: i.clientId, projectId: i.projectId, clientVisible: i.visibleToClient && i.status !== 'DRAFT',
    });
    await notifyDedup(await financeRecipients(i.clientId, 'invoices.view'), {
      type: 'INVOICE_OVERDUE', entity: 'invoice', entityId: i.id, data: { number: i.invoiceNumber, client: i.client.companyName },
    });
  }
}

/**
 * Task reminders (tasks are read only here): open tasks with an assignee whose due date is within the next 24 hours
 * -> TASK_DUE_SOON; past due -> TASK_OVERDUE (once per task per day, thanks to the 24 h de-duplication).
 * A date-only due date (stored as UTC midnight) means "end of that day".
 */
async function taskStep(r: MaintenanceResult): Promise<void> {
  const now = Date.now();
  const tasks = await prisma.task.findMany({
    where: { status: { not: 'DONE' }, assignedToId: { not: null }, dueDate: { not: null, lte: new Date(now + 2 * 86_400_000) }, assignedTo: { is: { status: 'ACTIVE' } } },
    select: {
      id: true, title: true, dueDate: true, dueTime: true, assignedToId: true, archivedAt: true,
      assignedTo: { select: { name: true } },
      client: { select: { companyName: true, accountManagerId: true, accountManager: { select: { status: true } } } },
    },
  });
  let admins: string[] | null = null; // loaded once, only when some task is overdue
  for (const t of tasks) {
    if (!t.dueDate || !t.assignedToId) continue;
    const dueAt = taskDeadline(t)!.getTime();
    let type: 'TASK_DUE_SOON' | 'TASK_OVERDUE' | null = null;
    if (dueAt < now) type = 'TASK_OVERDUE';
    else if (dueAt <= now + 24 * 3_600_000) type = 'TASK_DUE_SOON';
    if (!type) continue;
    r.taskReminders += await notifyDedup([t.assignedToId], { type, entity: 'task', entityId: t.id, data: { title: t.title } });
    // catalogAm: an overdue task is also reported to the client's account manager and every administrator (once per task per day)
    if (type === 'TASK_OVERDUE' && !t.archivedAt) {
      admins ??= (await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })).map((u) => u.id);
      const am = t.client?.accountManagerId && t.client.accountManager?.status === 'ACTIVE' ? [t.client.accountManagerId] : [];
      const managers = [...am, ...admins].filter((id) => id !== t.assignedToId);
      r.taskReminders += await notifyDedup(managers, {
        type: 'TASK_OVERDUE_MANAGER', entity: 'task', entityId: t.id,
        data: { title: t.title, assignee: t.assignedTo?.name ?? '', client: t.client?.companyName ?? '' },
      });
    }
  }
}

/**
 * Not received: a TODO task assigned more than 4 hours ago that no assignee has marked "Received" -> the client's account
 * manager and every admin hear about it once (per task). Only assignments from the last 7 days are looked at, so old
 * tasks from before "Received" existed never flood anyone.
 */
async function notReceivedStep(r: MaintenanceResult): Promise<void> {
  const now = Date.now();
  const cutoff = new Date(now - 4 * 3_600_000);
  const since = new Date(now - 7 * 86_400_000);
  const tasks = await prisma.task.findMany({
    where: {
      status: 'TODO', receivedAt: null, archivedAt: null,
      OR: [
        { assignees: { some: { createdAt: { gte: since, lte: cutoff } } } },
        { assignedToId: { not: null }, assignees: { none: {} }, createdAt: { gte: since, lte: cutoff } },
      ],
    },
    select: { id: true, title: true, client: { select: { companyName: true, accountManagerId: true } }, assignedTo: { select: { name: true } } },
    take: 500,
  });
  if (!tasks.length) return;
  const already = new Set((await prisma.notification.findMany({ where: { type: 'TASK_NOT_RECEIVED', entityId: { in: tasks.map((t) => t.id) } }, select: { entityId: true }, distinct: ['entityId'] })).map((n) => n.entityId));
  const admins = (await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })).map((u) => u.id);
  for (const t of tasks) {
    if (already.has(t.id)) continue;
    const to = [...admins, ...(t.client?.accountManagerId ? [t.client.accountManagerId] : [])];
    r.tasksNotReceived += await notifyDedup(to, {
      type: 'TASK_NOT_RECEIVED', entity: 'task', entityId: t.id, data: { title: t.title, assignee: t.assignedTo?.name ?? '', client: t.client?.companyName ?? '' },
    });
  }
}

/** Past working days without a record become ABSENT (or ON_LEAVE / HOLIDAY). */
async function attendanceStep(r: MaintenanceResult): Promise<void> {
  r.attendanceDaysClosed += await closePastDays();
}

/**
 * Forgotten check-out. Half an hour after the shift ended the person is reminded once; when the day is over without a
 * check-out they are told once more, so it can be corrected. No time is ever invented for them.
 */
async function checkoutStep(r: MaintenanceResult): Promise<void> {
  const now = Date.now();
  const open = await prisma.attendance.findMany({
    where: { checkInAt: { not: null }, checkOutAt: null, date: { gte: new Date(now - 4 * 86_400_000) }, user: { is: { status: 'ACTIVE' } } },
    select: { id: true, userId: true, date: true, scheduleId: true, checkInAt: true, user: { select: { workScheduleId: true } } },
  });
  if (!open.length) return;
  const book = await loadSchedules();
  for (const a of open) {
    const s = scheduleOf(book, a.scheduleId ?? a.user.workScheduleId);
    const key = keyOf(a.date);
    const end = Math.max(zonedToUtc(key, s.endMin, s.timezone).getTime(), a.checkInAt!.getTime());
    const cap = openDayCap(s, key).getTime();
    const type = now >= cap ? (now < cap + 24 * 3_600_000 ? 'CHECKOUT_MISSED' : null) : now >= end + 30 * 60_000 ? 'CHECKOUT_REMINDER' : null;
    if (type) r.checkoutReminders += await notifyDedup([a.userId], { type, entity: 'attendance', entityId: a.id, data: { date: key } });
  }
}

/** A timer left running overnight is closed at the end of that day's shift (or after an hour when it started later), so forgotten hours never count. */
async function forgottenTimerStep(r: MaintenanceResult): Promise<void> {
  const now = Date.now();
  const running = await prisma.timeEntry.findMany({ where: { endedAt: null, startedAt: { lt: new Date(now - 3_600_000) } }, select: { id: true, taskId: true, startedAt: true, user: { select: { workScheduleId: true } } } });
  if (!running.length) return;
  const book = await loadSchedules();
  for (const e of running) {
    const s = scheduleOf(book, e.user.workScheduleId);
    // before 6 in the morning it still belongs to the day before
    const key = localDateKey(new Date(e.startedAt.getTime() - 6 * 3_600_000), s.timezone);
    if (now < openDayCap(s, key).getTime()) continue;
    const shiftEnd = zonedToUtc(key, s.endMin, s.timezone).getTime();
    const endedAt = new Date(shiftEnd > e.startedAt.getTime() ? shiftEnd : e.startedAt.getTime() + 3_600_000);
    await prisma.$transaction(async (tx) => {
      const hit = await tx.timeEntry.updateMany({ where: { id: e.id, endedAt: null }, data: { endedAt, durationSec: Math.floor((endedAt.getTime() - e.startedAt.getTime()) / 1000) } });
      r.timersClosed += hit.count;
      await syncActualHours(tx, [e.taskId]);
    });
  }
}

/** Recurring tasks: every due occurrence becomes a task (duplicate-proof, see taskRecurrence.ts). */
async function recurringStep(r: MaintenanceResult): Promise<void> {
  r.recurringTasksCreated += await generateRecurringTasks();
}

/** "When a task becomes overdue" automation rules (each rule runs once per task). */
async function automationStep(r: MaintenanceResult): Promise<void> {
  r.automationsRun += await runOverdueAutomations();
}

/** Shopify: pull orders / sales for the stores that are due (a few per run). */
async function shopifyStep(r: MaintenanceResult): Promise<void> {
  r.shopifyStoresSynced += (await runScheduledShopifySync()).length;
}

/** Meta: pull ads / Page / Instagram numbers for the clients that are due (a few per run). */
async function metaStep(r: MaintenanceResult): Promise<void> {
  r.metaClientsSynced += (await runScheduledMetaSync()).length;
}

/** Capacity below half of the weekly pieces target (from Wednesday, once a week per member). Not counted in the result. */
/** Website leads: the day 1/3/7/14/30 follow-ups (services/leadMachine.ts) the unpaid-offer reminder (services/leadOffer.ts) and the weekly Meta audience (services/leadAudience.ts). */
async function leadsStep(r: MaintenanceResult): Promise<void> {
  const out = await runLeadFollowUps();
  r.leadFollowUpsSent += out.sent;
  r.leadsDeferred += out.deferred;
  r.leadOfferReminders += await runOfferReminders();
  r.leadMeetingReminders += await runMeetingReminders();
  const aud = await runLeadAudience();
  if (aud.status === 'ok') r.leadAudienceUploaded += aud.count;
}

async function capacityStep(): Promise<void> {
  await runCapacityAlerts();
}

let running = false;

/** Questions the portal assistant did not understand are only kept 90 days. */
async function assistantStep(): Promise<void> {
  await prisma.assistantMiss.deleteMany({ where: { createdAt: { lt: addDays(todayUtc(), -90) } } });
}

export async function runMaintenance(): Promise<MaintenanceResult> {
  const r: MaintenanceResult = { contractsExpiring: 0, contractsExpired: 0, invoicesOverdue: 0, taskReminders: 0, tasksNotReceived: 0, attendanceDaysClosed: 0, checkoutReminders: 0, timersClosed: 0, recurringTasksCreated: 0, automationsRun: 0, metaClientsSynced: 0, shopifyStoresSynced: 0, leadFollowUpsSent: 0, leadsDeferred: 0, leadOfferReminders: 0, leadMeetingReminders: 0, leadAudienceUploaded: 0 };
  if (running) return r;
  running = true;
  try {
    // each step is isolated: one failing step never stops the others, and nothing sensitive is logged
    for (const [name, step] of [['contracts', contractStep], ['invoices', invoiceStep], ['tasks', taskStep], ['notReceived', notReceivedStep], ['attendance', attendanceStep], ['checkout', checkoutStep], ['timers', forgottenTimerStep], ['recurring', recurringStep], ['automations', automationStep], ['meta', metaStep], ['shopify', shopifyStep], ['capacity', capacityStep], ['leads', leadsStep], ['assistant', assistantStep]] as const) {
      try {
        await step(r);
      } catch (err) {
        console.error(`[maintenance] ${name} step failed (${(err as Error)?.name ?? 'error'})`);
      }
    }
  } finally {
    running = false;
  }
  return r;
}

let timer: NodeJS.Timeout | null = null;

export function startMaintenance(): void {
  if (process.env.NODE_ENV === 'test' || timer) return;
  void runMaintenance().catch(() => undefined);
  timer = setInterval(() => void runMaintenance().catch(() => undefined), INTERVAL);
  timer.unref();
}
