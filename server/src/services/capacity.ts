// Owner: catalogCapacity. Capacity by pieces (units) next to hours, the job book (JobProfile per job role) and the weekly
// "capacity below half" alert.
//
// Pieces: a task counts for `units ?? 1` pieces for each of its assignees. Subtasks only count when they carry their own
// `units` (a template's subtasks are steps of one piece of work, not extra pieces).
import type { JobRole, Prisma, TargetKind, TargetPeriod } from '@prisma/client';
import type { WorkType } from '../../../shared/src/workTypes';
import { prisma } from '../db';
import { notify } from './notifications';
import { assigneeIdsOf } from './tasks';
import { DAY_MS, round2, weekStartMs } from './time';

// ───────────────────────── standard templates ─────────────────────────

export interface StandardTemplate { name: string; taskTitle: string; description: string; workType: WorkType; estimatedHours: number; checklist: string[] }

export const STANDARD_TEMPLATES: StandardTemplate[] = [
  // a reel is one of two lengths; the length decides the estimate (1 hour under a minute, 2 hours over)
  { name: 'Reel Under 1 Minute', taskTitle: 'Reel Under 1 Minute', description: 'A vertical video under one minute (Reel / TikTok).', workType: 'REEL', estimatedHours: 1, checklist: ['Write the script / hook', 'Shoot the footage', 'Edit (cuts, captions, music)', 'Internal review', 'Send for client approval'] },
  { name: 'Reel Over 1 Minute', taskTitle: 'Reel Over 1 Minute', description: 'A vertical video over one minute (Reel / TikTok).', workType: 'REEL', estimatedHours: 2, checklist: ['Write the script / hook', 'Shoot the footage', 'Edit (cuts, captions, music)', 'Internal review', 'Send for client approval'] },
  { name: 'Static', taskTitle: 'Static post', description: 'One single-image design.', workType: 'STATIC', estimatedHours: 1.5, checklist: ['Read the brief and copy', 'Design', 'Internal review', 'Export sizes (feed / story)'] },
  { name: 'Carousel', taskTitle: 'Carousel post', description: 'A multi-slide carousel post.', workType: 'CAROUSEL', estimatedHours: 3, checklist: ['Outline the slides', 'Write the copy per slide', 'Design all slides', 'Internal review', 'Export'] },
  { name: 'Shopify store', taskTitle: 'Shopify store build', description: 'A full Shopify store set-up.', workType: 'SHOPIFY_STORE', estimatedHours: 24, checklist: ['Collect brand assets and products', 'Theme set-up and branding', 'Add products and collections', 'Pages (about, contact, policies)', 'Payments, shipping and taxes', 'Apps and tracking (Meta pixel)', 'Test orders on mobile and desktop', 'Client review and launch'] },
  { name: 'Landing page', taskTitle: 'Landing page', description: 'One conversion landing page.', workType: 'LANDING_PAGE', estimatedHours: 10, checklist: ['Structure and copy', 'Design', 'Build', 'Forms / checkout and tracking', 'Mobile check and speed', 'Client review and publish'] },
  { name: 'Page edit', taskTitle: 'Page edit', description: 'Changes to an existing page.', workType: 'PAGE_EDIT', estimatedHours: 2, checklist: ['List the requested changes', 'Make the changes', 'Check on mobile', 'Client review'] },
  { name: 'Content plan', taskTitle: 'Monthly content plan', description: 'The month\'s content calendar for a client.', workType: 'CONTENT_PLAN', estimatedHours: 6, checklist: ['Review last month\'s results', 'Ideas and themes', 'Calendar with dates and formats', 'Captions and hashtags', 'Client approval'] },
  { name: 'Free Audit', taskTitle: 'Free audit', description: 'A free audit for a prospect (ads, page, store).', workType: 'FREE_AUDIT', estimatedHours: 3, checklist: ['Collect access / links', 'Review ads and account', 'Review page / store', 'Write the findings and quick wins', 'Send to the prospect'] },
];

// ───────────────────────── targets ─────────────────────────

type Profile = { responsibilities: string | null; weeklyUnitsTarget: number; targetKind: TargetKind; targetPeriod: TargetPeriod; monthlyTarget: number | null; unitLabel: string | null };

/** Every job role's profile (a role without a saved row reads as an empty profile with no target). */
export async function jobProfiles(): Promise<Map<JobRole, Profile>> {
  const rows = await prisma.jobProfile.findMany();
  return new Map(rows.map((r) => [r.jobRole, { responsibilities: r.responsibilities, weeklyUnitsTarget: r.weeklyUnitsTarget, targetKind: r.targetKind, targetPeriod: r.targetPeriod, monthlyTarget: r.monthlyTarget, unitLabel: r.unitLabel }]));
}

type TargetUser = { weeklyUnitsTarget: number | null; targetKind?: TargetKind | null; targetPeriod?: TargetPeriod | null; monthlyTarget?: number | null; jobRole: JobRole | null; jobRoles: JobRole[] };
const mainRole = (u: TargetUser): JobRole | null => u.jobRoles[0] ?? u.jobRole ?? null;

/** A person's job target: `amount` per `period`, counting `kind`. A personal amount wins over the main job role's. */
export interface JobTarget {
  amount: number; // 0 = no target
  kind: TargetKind;
  period: TargetPeriod;
  monthlyOverride: number | null; // typed by hand
  unitLabel: string | null;
  source: 'personal' | 'role' | 'none';
}

export function targetOf(u: TargetUser, profiles: Map<JobRole, Profile>): JobTarget {
  const role = mainRole(u);
  const p = role ? profiles.get(role) : undefined;
  if (u.weeklyUnitsTarget !== null && u.weeklyUnitsTarget !== undefined) {
    return { amount: u.weeklyUnitsTarget, kind: u.targetKind ?? p?.targetKind ?? 'PIECES', period: u.targetPeriod ?? p?.targetPeriod ?? 'WEEKLY', monthlyOverride: u.monthlyTarget ?? null, unitLabel: p?.unitLabel ?? null, source: 'personal' };
  }
  if (p && (p.weeklyUnitsTarget > 0 || p.monthlyTarget)) {
    return { amount: p.weeklyUnitsTarget, kind: p.targetKind, period: p.targetPeriod, monthlyOverride: u.monthlyTarget ?? p.monthlyTarget, unitLabel: p.unitLabel, source: 'role' };
  }
  return { amount: 0, kind: p?.targetKind ?? 'PIECES', period: p?.targetPeriod ?? 'WEEKLY', monthlyOverride: u.monthlyTarget ?? null, unitLabel: p?.unitLabel ?? null, source: u.monthlyTarget ? 'personal' : 'none' };
}

/** Task work types that count as a site for a SITES target. */
export const SITE_WORK_TYPES = ['SHOPIFY_STORE', 'LANDING_PAGE'] as const;

/** Working days in an average month: days a week × 52 weeks ÷ 12 (6 days a week -> 26). */
export const workDaysPerMonth = (perWeek: number) => Math.round((perWeek * 52) / 12);

/**
 * The target per day, week and month. Months count working days only (see workDaysPerMonth); a hand-typed monthly target
 * wins. E.g. 10 designs a day, or 60 a week, on a 6-day week -> 260 a month.
 */
export function targetPer(t: JobTarget, perWeek: number): { daily: number; weekly: number; monthly: number } {
  const days = perWeek > 0 ? perWeek : 7;
  const monthDays = workDaysPerMonth(days);
  const perDay = t.period === 'DAILY' ? t.amount : t.period === 'WEEKLY' ? t.amount / days : t.amount / monthDays;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const monthly = t.monthlyOverride ?? (t.period === 'MONTHLY' ? t.amount : Math.round(perDay * monthDays));
  const daily = t.monthlyOverride && !t.amount ? t.monthlyOverride / monthDays : perDay;
  return { daily: r1(daily), weekly: t.period === 'WEEKLY' && t.amount ? t.amount : r1(daily * days), monthly };
}

/** Days a week of the default work schedule (7 when none is set: every day counts). */
export async function defaultWorkDaysPerWeek(): Promise<number> {
  const s = await prisma.workSchedule.findFirst({ where: { isDefault: true }, select: { workDays: true } });
  const n = (s?.workDays ?? '').split(',').filter((x) => x.trim() !== '').length;
  return n > 0 ? n : 7;
}

/** Weekly PIECES target (what capacity is measured against). Accounts / sites targets aren't pieces: 0 (capacity falls back to hours). */
export function weeklyTargetOf(u: TargetUser, profiles: Map<JobRole, Profile>, perWeek = 7): { target: number; source: 'personal' | 'role' | 'none'; unitLabel: string | null } {
  const t = targetOf(u, profiles);
  if (t.kind !== 'PIECES' || t.source === 'none') return { target: 0, source: t.kind !== 'PIECES' ? t.source : 'none', unitLabel: t.unitLabel };
  return { target: targetPer(t, perWeek).weekly, source: t.source, unitLabel: t.unitLabel };
}

// ───────────────────────── pieces ─────────────────────────

/** Pieces per user of the (non-archived) tasks matching `where`. */
export async function piecesByUser(userIds: string[], where: Prisma.TaskWhereInput): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!userIds.length) return out;
  const rows = await prisma.task.findMany({
    where: {
      AND: [
        where,
        { archivedAt: null },
        { OR: [{ parentId: null }, { units: { not: null } }] },
        { OR: [{ assignedToId: { in: userIds } }, { assignees: { some: { userId: { in: userIds } } } }] },
      ],
    },
    select: { units: true, assignedToId: true, assignees: { select: { userId: true } } },
    take: 20_000,
  });
  for (const t of rows) {
    for (const id of assigneeIdsOf(t)) {
      if (!userIds.includes(id)) continue;
      out.set(id, round2((out.get(id) ?? 0) + (t.units ?? 1)));
    }
  }
  return out;
}

/** Monday 00:00 UTC .. Sunday 23:59:59.999 UTC of the week holding `now` (task due dates are date-only UTC). */
export function weekRange(now = Date.now()): { from: Date; to: Date } {
  const from = new Date(weekStartMs(now, 0));
  return { from, to: new Date(from.getTime() + 7 * DAY_MS - 1) };
}

export function monthRange(now = new Date()): { from: Date; to: Date; days: number } {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { from, to: new Date(next.getTime() - 1), days: Math.round((next.getTime() - from.getTime()) / DAY_MS) };
}

export const percentOf = (used: number, target: number) => (target > 0 ? Math.round((used / target) * 100) : null);

// ───────────────────────── alert ─────────────────────────

const ALERT_DEDUP_MS = 6 * DAY_MS;

/**
 * From Wednesday on (UTC), every active TEAM member with a pieces target whose pieces due this week are below half of it
 * -> CAPACITY_LOW to every administrator and operations manager. At most once per member per ~week.
 */
export async function runCapacityAlerts(now = new Date()): Promise<number> {
  const dow = now.getUTCDay(); // 0 = Sunday
  if (dow === 1 || dow === 2) return 0;
  const members = await prisma.user.findMany({
    where: { role: 'TEAM', status: 'ACTIVE' },
    select: { id: true, name: true, weeklyUnitsTarget: true, targetKind: true, targetPeriod: true, monthlyTarget: true, jobRole: true, jobRoles: true },
  });
  if (!members.length) return 0;
  const [profiles, perWeek] = await Promise.all([jobProfiles(), defaultWorkDaysPerWeek()]);
  const withTarget = members.map((m) => ({ m, t: weeklyTargetOf(m, profiles, perWeek) })).filter((x) => x.t.target > 0);
  if (!withTarget.length) return 0;
  const week = weekRange(now.getTime());
  const pieces = await piecesByUser(withTarget.map((x) => x.m.id), { dueDate: { gte: week.from, lte: week.to } });
  const staff = await prisma.user.findMany({
    where: { status: 'ACTIVE', OR: [{ role: 'ADMIN' }, { role: 'TEAM', OR: [{ jobRole: 'OPERATIONS_MANAGER' }, { jobRoles: { has: 'OPERATIONS_MANAGER' } }] }] },
    select: { id: true },
  });
  let sent = 0;
  for (const { m, t } of withTarget) {
    const used = pieces.get(m.id) ?? 0;
    if (used >= t.target / 2) continue;
    const recent = await prisma.notification.findFirst({ where: { type: 'CAPACITY_LOW', entityId: m.id, createdAt: { gte: new Date(now.getTime() - ALERT_DEDUP_MS) } }, select: { id: true } });
    if (recent) continue;
    const to = staff.map((s) => s.id).filter((id) => id !== m.id);
    if (!to.length) continue;
    await notify(to, { type: 'CAPACITY_LOW', entity: 'job_book', entityId: m.id, data: { name: m.name, pieces: used, target: t.target, percent: percentOf(used, t.target) ?? 0 } }, 'system');
    sent += 1;
  }
  return sent;
}
