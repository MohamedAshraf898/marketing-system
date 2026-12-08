// When a task is due: its due date plus an hour of the day (Cairo time). A task with no hour is due at DEFAULT_DUE_TIME,
// the end of the working day, so "overdue" starts at that hour, not at midnight.
import type { Prisma } from '@prisma/client';
import { dateOnly, keyOf, localDateKey, localMinuteOfDay, parseHm, zonedToUtc } from '../lib/zoned';

export const TASK_TZ = 'Africa/Cairo';
export const DEFAULT_DUE_TIME = '18:00';

const pad = (n: number) => String(n).padStart(2, '0');
const hmOf = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

type Due = { dueDate: Date | null; dueTime?: string | null };

/** The instant the task is due (null without a due date). */
export function taskDeadline(t: Due): Date | null {
  if (!t.dueDate) return null;
  return zonedToUtc(keyOf(t.dueDate), parseHm(t.dueTime ?? DEFAULT_DUE_TIME) ?? parseHm(DEFAULT_DUE_TIME)!, TASK_TZ);
}

/** Its deadline has passed (status is not looked at). */
export const isPastDue = (t: Due, now = new Date()) => {
  const d = taskDeadline(t);
  return !!d && d.getTime() + 60_000 <= now.getTime(); // overdue from the minute after the due time
};

/** Done by its deadline (or no deadline at all). */
export const doneOnTime = (t: Due, completedAt: Date) => {
  const d = taskDeadline(t);
  return !d || completedAt.getTime() <= d.getTime() + 59_999; // the whole due minute counts
};

/** Prisma filter for tasks whose deadline has passed (status is not looked at). */
export function pastDueWhere(now = new Date()): Prisma.TaskWhereInput {
  const today = dateOnly(localDateKey(now, TASK_TZ));
  const hm = hmOf(localMinuteOfDay(now, TASK_TZ));
  const or: Prisma.TaskWhereInput[] = [{ dueDate: { lt: today } }, { dueDate: today, dueTime: { lt: hm } }];
  if (DEFAULT_DUE_TIME < hm) or.push({ dueDate: today, dueTime: null });
  return { OR: or };
}
