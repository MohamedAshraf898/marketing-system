// Owner: catalogCapacity.  jobProfilesRouter -> /job-profiles, jobBookRouter -> /job-book
//
// Job profiles: one row per job role (responsibilities, weekly pieces target, unit label). Administrators edit them;
// everybody may read the profiles of their own job roles.
// Job book: a staff member's own page (role(s), responsibilities, target, approved hours and this month's balance).
// Administrators may open anybody's (?user=ID). "Email me a copy" mails it to the member.
import { Router } from 'express';
import { z } from 'zod';
import type { JobRole } from '@prisma/client';
import { JOB_ROLES } from '../../../shared/src/enums';
import { jobRolesOf } from '../../../shared/src/permissions';
import { en } from '../../../client/src/i18n/en';
import { ar } from '../../../client/src/i18n/ar';
import { authenticate } from '../auth/middleware';
import { prisma } from '../db';
import { ctxOf } from '../lib/context';
import { ApiError, Errors } from '../lib/errors';
import { asyncHandler, parse, qs } from '../lib/http';
import { audit } from '../services/audit';
import { jobProfiles, monthRange, percentOf, piecesByUser, weekRange, weeklyTargetOf } from '../services/capacity';
import { DAY_MS, round2 } from '../services/time';

// ───────────────────────── job profiles ─────────────────────────

export const jobProfilesRouter = Router();
jobProfilesRouter.use(authenticate);

const profileSchema = z
  .object({
    responsibilities: z.string().trim().max(5000).transform((v) => (v === '' ? null : v)).nullable(),
    weeklyUnitsTarget: z.number().int().min(0).max(1000),
    unitLabel: z.string().trim().max(40).transform((v) => (v === '' ? null : v)).nullable(),
  })
  .partial()
  .strict();

const profileDto = (role: JobRole, p: { responsibilities: string | null; weeklyUnitsTarget: number; unitLabel: string | null } | undefined) => ({
  jobRole: role, responsibilities: p?.responsibilities ?? null, weeklyUnitsTarget: p?.weeklyUnitsTarget ?? 0, unitLabel: p?.unitLabel ?? null,
});

jobProfilesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const { scope } = ctxOf(req);
    const profiles = await jobProfiles();
    let roles: JobRole[] = [...JOB_ROLES];
    if (scope.role !== 'ADMIN') {
      const me = await prisma.user.findUnique({ where: { id: scope.userId }, select: { jobRole: true, jobRoles: true } });
      roles = me ? jobRolesOf(me) : [];
    }
    res.json({ items: roles.map((r) => profileDto(r, profiles.get(r))) });
  }),
);

jobProfilesRouter.put(
  '/:jobRole',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    if (ctx.scope.role !== 'ADMIN') throw Errors.forbidden();
    const role = req.params.jobRole as JobRole;
    if (!(JOB_ROLES as readonly string[]).includes(role)) throw Errors.notFound();
    const b = parse(profileSchema, req.body);
    const row = await prisma.jobProfile.upsert({
      where: { jobRole: role },
      create: { jobRole: role, responsibilities: b.responsibilities ?? null, weeklyUnitsTarget: b.weeklyUnitsTarget ?? 0, unitLabel: b.unitLabel ?? null },
      update: b,
    });
    await audit(ctx, 'JOB_PROFILE_UPDATED', 'job_profile', role, { jobRole: role, fields: Object.keys(b) });
    res.json({ item: profileDto(role, row) });
  }),
);

// ───────────────────────── job book ─────────────────────────

export const jobBookRouter = Router();
jobBookRouter.use(authenticate);

/** Working days of the schedule between two date-only dates (inclusive). */
function workDaysBetween(from: Date, to: Date, days: number[]): number {
  let n = 0;
  for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) if (days.includes(new Date(t).getUTCDay())) n += 1;
  return n;
}

export async function buildJobBook(userId: string, now = new Date()) {
  const user = await prisma.user.findFirst({
    where: { id: userId, role: { in: ['ADMIN', 'TEAM'] } },
    select: {
      id: true, name: true, email: true, locale: true, role: true, status: true, jobTitle: true, jobRole: true, jobRoles: true, responsibilities: true, weeklyUnitsTarget: true,
      workSchedule: { select: { name: true, timezone: true, workDays: true, startTime: true, endTime: true, breakMinutes: true } },
    },
  });
  if (!user) throw Errors.notFound();
  const profiles = await jobProfiles();
  const roles = jobRolesOf(user);
  const target = weeklyTargetOf(user, profiles);
  const schedule = user.workSchedule ?? (await prisma.workSchedule.findFirst({ where: { isDefault: true }, select: { name: true, timezone: true, workDays: true, startTime: true, endTime: true, breakMinutes: true } }));
  const workDays = (schedule?.workDays ?? '').split(',').map((x) => parseInt(x, 10)).filter((x) => x >= 0 && x <= 6);

  const week = weekRange(now.getTime());
  const month = monthRange(now);
  const [weekPieces, donePieces, att, logged, leaves] = await Promise.all([
    piecesByUser([user.id], { dueDate: { gte: week.from, lte: week.to } }),
    piecesByUser([user.id], { status: 'DONE', completedAt: { gte: month.from, lte: month.to } }),
    prisma.attendance.aggregate({ where: { userId: user.id, date: { gte: month.from, lte: month.to } }, _sum: { workedMinutes: true } }),
    prisma.timeEntry.aggregate({ where: { userId: user.id, endedAt: { not: null }, startedAt: { gte: month.from, lte: month.to } }, _sum: { durationSec: true } }),
    prisma.leaveRequest.findMany({ where: { userId: user.id, status: 'APPROVED', startDate: { lte: month.to }, endDate: { gte: month.from } }, select: { startDate: true, endDate: true, days: true } }),
  ]);
  const leaveDays = leaves.reduce((sum, l) => {
    const inside = l.startDate >= month.from && l.endDate <= month.to;
    if (inside) return sum + l.days;
    const from = l.startDate > month.from ? l.startDate : month.from;
    const to = l.endDate < month.to ? l.endDate : month.to;
    return sum + (workDays.length ? workDaysBetween(from, to, workDays) : Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1);
  }, 0);
  const weekUsed = weekPieces.get(user.id) ?? 0;
  const done = donePieces.get(user.id) ?? 0;
  const monthlyTarget = Math.round((target.target * month.days) / 7);

  return {
    user: { id: user.id, name: user.name, email: user.email, locale: user.locale, role: user.role, jobTitle: user.jobTitle, jobRoles: roles },
    roles: roles.map((r) => profileDto(r, profiles.get(r))),
    personalResponsibilities: user.responsibilities,
    weeklyTarget: { target: target.target, source: target.source, unitLabel: target.unitLabel, personal: user.weeklyUnitsTarget },
    week: { from: week.from.toISOString().slice(0, 10), to: week.to.toISOString().slice(0, 10), pieces: weekUsed, percent: percentOf(weekUsed, target.target) },
    schedule: schedule ? { name: schedule.name, timezone: schedule.timezone, workDays, startTime: schedule.startTime, endTime: schedule.endTime, breakMinutes: schedule.breakMinutes } : null,
    month: {
      from: month.from.toISOString().slice(0, 10), to: month.to.toISOString().slice(0, 10),
      piecesDone: done, monthlyTarget, percent: percentOf(done, monthlyTarget),
      hoursWorked: round2((att._sum.workedMinutes ?? 0) / 60), hoursLogged: round2((logged._sum.durationSec ?? 0) / 3600), leaveDays,
    },
  };
}

type JobBook = Awaited<ReturnType<typeof buildJobBook>>;

/** Whose job book: your own, or (administrators only) anybody's. */
function targetId(req: Parameters<typeof ctxOf>[0]): string {
  const { scope } = ctxOf(req);
  const asked = qs(req.query, 'user');
  if (!asked || asked === scope.userId) return scope.userId;
  if (scope.role !== 'ADMIN') throw Errors.notFound();
  return asked;
}

jobBookRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const { scope } = ctxOf(req);
    if (scope.role === 'CLIENT') throw Errors.forbidden();
    res.json({ item: await buildJobBook(targetId(req)) });
  }),
);

// ── email ──

type Dict = Record<string, string>;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function jobBookEmail(b: JobBook) {
  const isAr = b.user.locale === 'ar';
  const dict = (isAr ? ar : en) as Dict;
  const tr = (k: string, p: Record<string, string | number> = {}) => Object.entries(p).reduce((s, [k2, v]) => s.replaceAll(`{${k2}}`, String(v)), dict[k] ?? (en as Dict)[k] ?? k);
  const dayNames = isAr ? ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const unit = b.weeklyTarget.unitLabel || tr('jobBook.unit');
  const lines = (s: string | null) => (s ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
  const list = (items: string[]) => (items.length ? `<ul style="margin:4px 0 12px;padding-${isAr ? 'right' : 'left'}:20px">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '');
  const h = (s: string) => `<h3 style="font-size:14px;margin:18px 0 6px;color:#18181b">${esc(s)}</h3>`;
  const row = (k: string, v: string | number) => `<tr><td style="padding:4px 0;color:#71717a">${esc(k)}</td><td style="padding:4px 0;font-weight:600;text-align:${isAr ? 'left' : 'right'}">${esc(String(v))}</td></tr>`;
  const resp = b.roles.map((r) => (lines(r.responsibilities).length ? `<p style="margin:6px 0 0;color:#3f3f46">${esc(tr('jobBook.roleResponsibilities', { role: tr(`jobRole.${r.jobRole}`) }))}</p>${list(lines(r.responsibilities))}` : '')).join('')
    + (lines(b.personalResponsibilities).length ? `<p style="margin:6px 0 0;color:#3f3f46">${esc(tr('jobBook.personalResponsibilities'))}</p>${list(lines(b.personalResponsibilities))}` : '');
  const title = `${tr('jobBook.title')} — ${b.user.name}`;
  const html = `<!doctype html><html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}"><body style="margin:0;background:#f4f4f5;font-family:-apple-system,Segoe UI,Tahoma,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:14px;padding:28px;text-align:${isAr ? 'right' : 'left'};font-size:14px;color:#27272a">
<tr><td>
<p style="font-size:13px;color:#71717a;font-weight:600;margin:0 0 12px">${esc(dict['app.name'] ?? 'Famolya')}</p>
<h2 style="font-size:18px;margin:0 0 4px">${esc(title)}</h2>
<p style="margin:0;color:#71717a">${esc(b.roles.map((r) => tr(`jobRole.${r.jobRole}`)).join(' · ') || tr('jobBook.noRoles'))}</p>
${h(tr('jobBook.responsibilities'))}${resp || `<p style="color:#71717a">${esc(tr('jobBook.noResponsibilities'))}</p>`}
${h(tr('jobBook.weeklyTarget'))}<p style="margin:0">${esc(b.weeklyTarget.target > 0 ? tr('jobBook.targetValue', { n: b.weeklyTarget.target, unit }) : tr('jobBook.noTarget'))}</p>
${h(tr('jobBook.schedule'))}${b.schedule ? `<p style="margin:0">${esc(b.schedule.workDays.map((d) => dayNames[d]).join(isAr ? '، ' : ', '))}<br>${esc(`${b.schedule.startTime} – ${b.schedule.endTime}`)} · ${esc(tr('jobBook.break', { n: b.schedule.breakMinutes }))}</p>` : `<p>${esc(tr('jobBook.noSchedule'))}</p>`}
${h(`${tr('jobBook.month')} (${b.month.from} → ${b.month.to})`)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${row(tr('jobBook.piecesDone'), `${b.month.piecesDone} / ${b.month.monthlyTarget}`)}${row(tr('jobBook.hoursWorked'), b.month.hoursWorked)}${row(tr('jobBook.hoursLogged'), b.month.hoursLogged)}${row(tr('jobBook.leaveTaken'), b.month.leaveDays)}
</table>
</td></tr></table></td></tr></table></body></html>`;
  return { subject: title.slice(0, 200), html };
}

jobBookRouter.post(
  '/email',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    if (ctx.scope.role === 'CLIENT') throw Errors.forbidden();
    const apiKey = process.env.RESEND_API_KEY?.trim() ?? '';
    const from = process.env.MAIL_FROM?.trim() ?? '';
    if (!apiKey || !from) throw Errors.badRequest('EMAIL_NOT_CONFIGURED', 'Email is not configured (RESEND_API_KEY / MAIL_FROM).');
    const book = await buildJobBook(targetId(req));
    const mail = jobBookEmail(book);
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [book.user.email], subject: mail.subject, html: mail.html }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (!r || !r.ok) throw new ApiError(502, 'EMAIL_FAILED', 'The email could not be sent. Try again later.');
    await audit(ctx, 'JOB_BOOK_EMAILED', 'user', book.user.id, { to: book.user.id });
    res.json({ ok: true });
  }),
);
