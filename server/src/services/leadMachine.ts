// The client machine, step 2: the messages that walk a website lead to the diagnosis meeting.
//   WELCOME  the moment the form is sent (email + WhatsApp)
//   F1..F5   day 1, 3, 7, 14 and 30, only while the lead is NEW and has not booked, replied or asked us to stop
//   BOOKED   the confirmation, when the thank-you page sees a booking
// Three days after day 30 a lead nobody heard from becomes DEFERRED (back in season lists).
// Follow-ups go out from the hourly cron between 10:00 and 21:00 UAE time. Every message is written to LeadMessage
// *before* it is sent, so a message can never go twice (the table has one row per lead, step and channel).
// A step that is overdue by more than one step (e.g. the system was down) is skipped, never sent late in a burst.
import type { Lead, LeadMessageStep } from '@prisma/client';
import { prisma } from '../db';
import { sendTemplate, waIdOf, whatsappConfigured } from '../integrations/whatsapp';
import { bookSuffix, copyFor, emailHtml, type Copy, type CopyInput, type Step, type Story } from './leadCopy';
import { notify } from './notifications';

const env = process.env;
const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** When each follow-up is due, counted from the form. */
export const FOLLOW_UPS: { step: Step; after: number }[] = [
  { step: 'F1', after: 1 * DAY },
  { step: 'F2', after: 3 * DAY },
  { step: 'F3', after: 7 * DAY },
  { step: 'F4', after: 14 * DAY },
  { step: 'F5', after: 30 * DAY },
];
export const DEFER_AFTER = 33 * DAY;

const landingUrl = () => (env.LANDING_URL?.trim() || 'https://mohamedashraf898.github.io/New-Era').replace(/\/+$/, '');
export const apiUrl = () => (env.APP_URL?.trim() || 'https://system.ogoperation.com').replace(/\/+$/, '');
export const bookUrl = (l: Pick<Lead, 'token' | 'locale'>) => `${landingUrl()}/thanks.html${bookSuffix(l.token, l.locale)}`;
export const stopUrl = (l: Pick<Lead, 'token'>) => `${apiUrl()}/api/m/stop/${encodeURIComponent(l.token)}`;

const emailKey = () => env.RESEND_API_KEY?.trim() ?? '';
const emailFrom = () => env.LEAD_MAIL_FROM?.trim() || env.MAIL_FROM?.trim() || '';
export const emailConfigured = () => !!emailKey() && !!emailFrom();

/** The stories Omar wrote (LEAD_STORIES): the one that fits the lead's field and problem best, else one for everyone. */
export function storyFor(l: Pick<Lead, 'industry' | 'problem'>, raw = env.LEAD_STORIES): Story | null {
  let stories: Story[] = [];
  try { stories = JSON.parse(raw || '[]'); } catch { return null; }
  let best: Story | null = null;
  let bestScore = -1;
  for (const s of Array.isArray(stories) ? stories : []) {
    if (!s?.ar || !s?.en) continue;
    const ind = s.industries?.length ? (s.industries.includes(l.industry) ? 2 : -9) : 0;
    const prob = s.problems?.length ? (l.problem?.split(',').some((p) => s.problems!.includes(p)) ? 1 : -9) : 0;
    const score = ind + prob;
    if (score >= 0 && score > bestScore) { best = s; bestScore = score; }
  }
  return best;
}

/** The start of this month in UAE time. */
function monthStart(now: Date): Date {
  const d = new Date(now.getTime() + 4 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 4 * HOUR);
}

/** LEAD_MONTHLY_SLOTS minus the leads that became clients this month; null when the setting is missing. */
export async function slotsLeft(now = new Date()): Promise<number | null> {
  const total = Number.parseInt(env.LEAD_MONTHLY_SLOTS ?? '', 10);
  if (!Number.isFinite(total) || total <= 0) return null;
  const won = await prisma.lead.count({ where: { stage: 'WON', stageChangedAt: { gte: monthStart(now) } } });
  return Math.max(0, total - won);
}

async function sendEmail(l: Lead, c: Copy, replyTo: string | null): Promise<{ ok: true; id: string | null } | { ok: false; reason: string }> {
  if (!emailConfigured()) return { ok: false, reason: 'NOT_CONFIGURED' };
  const { html, text } = emailHtml(c, l.locale, stopUrl(l));
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${emailKey()}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: emailFrom(), to: [l.email], subject: c.subject, html, text,
        ...(replyTo ? { reply_to: [replyTo] } : {}),
        headers: { 'List-Unsubscribe': `<${stopUrl(l)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      }),
      signal: AbortSignal.timeout(8000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) return { ok: false, reason: `HTTP_${res.status}: ${(body.message ?? '').slice(0, 160)}` };
    return { ok: true, id: body.id ?? null };
  } catch (err) {
    return { ok: false, reason: (err as Error)?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK' };
  }
}

/** Claims the (lead, step, channel) row; false when it already exists, i.e. this message was handled before. */
async function claim(leadId: string, step: Step, channel: 'EMAIL' | 'WHATSAPP'): Promise<string | null> {
  try {
    const row = await prisma.leadMessage.create({ data: { leadId, step: step as LeadMessageStep, channel, status: 'FAILED', reason: 'SENDING' }, select: { id: true } });
    return row.id;
  } catch {
    return null;
  }
}

const record = (id: string, r: { ok: true; id: string | null } | { ok: false; reason: string }) =>
  prisma.leadMessage.update({
    where: { id },
    data: r.ok ? { status: 'SENT', reason: null, providerId: r.id } : { status: r.reason === 'NOT_CONFIGURED' || r.reason.startsWith('NO_') ? 'SKIPPED' : 'FAILED', reason: r.reason },
  });

/** Sends one step on both channels (each at most once ever). Never throws. */
export async function sendStep(lead: Lead, step: Step, now = new Date(), extra: Partial<CopyInput> = {}): Promise<void> {
  try {
    const am = lead.accountManagerId ? await prisma.user.findUnique({ where: { id: lead.accountManagerId }, select: { email: true } }) : null;
    const copy = copyFor(step, {
      locale: lead.locale,
      firstName: lead.name.split(/\s+/)[0] || lead.name,
      brand: lead.brand,
      bookUrl: bookUrl(lead),
      videoUrl: env.LEAD_VIDEO_URL?.trim() || null,
      story: step === 'F2' ? storyFor(lead) : null,
      objectionVideoUrl: env.LEAD_OBJECTION_VIDEO_URL?.trim() || null,
      pricingUrl: env.LEAD_PRICING_URL?.trim() || null,
      slotsLeft: step === 'F4' ? await slotsLeft(now) : null,
      meetingAt: lead.meetingAt,
      email: lead.email,
      ...extra,
    }, lead.token);

    const email = await claim(lead.id, step, 'EMAIL');
    const wa = await claim(lead.id, step, 'WHATSAPP');
    const jobs: Promise<unknown>[] = [];
    if ('skip' in copy) {
      if (email) jobs.push(record(email, { ok: false, reason: copy.skip }));
      if (wa) jobs.push(record(wa, { ok: false, reason: copy.skip }));
    } else {
      if (email) jobs.push(sendEmail(lead, copy, am?.email ?? null).then((r) => record(email, r)));
      if (wa) {
        const to = lead.waId || waIdOf(lead.phone);
        jobs.push((to.length < 8 ? Promise.resolve({ ok: false as const, reason: 'NO_VALID_NUMBER' }) : sendTemplate(to, copy.wa.template, lead.locale === 'ar' ? 'ar' : 'en', copy.wa.params, copy.wa.button)).then((r) => record(wa, r)));
      }
    }
    await Promise.allSettled(jobs);
  } catch (err) {
    console.error('[leads] send failed', step, (err as Error)?.name ?? 'error');
  }
}

/** Stops the follow-ups (keeps the first reason). */
export async function stopFollowUps(leadId: string, reason: string, now = new Date()): Promise<void> {
  await prisma.lead.updateMany({ where: { id: leadId, followUpStoppedAt: null }, data: { followUpStoppedAt: now, stopReason: reason } });
}

/** A reply (WhatsApp seen by the webhook, or email marked by the staff): stop and tell the account manager to call (every one of them while nobody took the lead). */
export async function markReplied(lead: Lead, text: string | null, actorId: string | null, now = new Date()): Promise<void> {
  await prisma.lead.update({ where: { id: lead.id }, data: { repliedAt: now, ...(text ? { lastReply: text.slice(0, 1000) } : {}) } });
  await stopFollowUps(lead.id, 'REPLIED', now);
  if (!lead.requestId) return;
  const staff = await prisma.user.findMany({ where: { status: 'ACTIVE', OR: [{ role: 'ADMIN' }, { role: 'TEAM', jobRoles: { hasSome: lead.accountManagerId ? ['OPERATIONS_MANAGER'] : ['OPERATIONS_MANAGER', 'ACCOUNT_MANAGER'] } }] }, select: { id: true } });
  const to = [...new Set([...(lead.accountManagerId ? [lead.accountManagerId] : []), ...staff.map((u) => u.id)])];
  await notify(to, { type: 'LEAD_REPLIED', entity: 'request', entityId: lead.requestId, data: { brand: lead.brand, preview: (text ?? '').slice(0, 120) } }, actorId ?? '');
}

const quietHours = (now: Date) => {
  const h = new Date(now.getTime() + 4 * HOUR).getUTCHours(); // UAE time
  return h < 10 || h >= 21;
};

/** The hourly cron's step: due follow-ups, then the leads that ran out of steps. */
export async function runLeadFollowUps(now = new Date()): Promise<{ sent: number; deferred: number }> {
  const out = { sent: 0, deferred: 0 };
  // nobody ever heard from them after the last message: DEFERRED (any time of day: it sends nothing)
  const done = await prisma.lead.findMany({
    where: { stage: 'NEW', bookedAt: null, repliedAt: null, createdAt: { lte: new Date(now.getTime() - DEFER_AFTER) }, messages: { some: { step: 'F5' } } },
    select: { id: true }, take: 500,
  });
  for (const l of done) {
    await prisma.lead.update({ where: { id: l.id }, data: { stage: 'DEFERRED', stageChangedAt: now } });
    await stopFollowUps(l.id, 'FINISHED', now);
    out.deferred++;
  }
  if (quietHours(now) || (!emailConfigured() && !whatsappConfigured())) return out;

  const leads = await prisma.lead.findMany({
    where: {
      stage: 'NEW', followUpStoppedAt: null, bookedAt: null, repliedAt: null, optedOutAt: null,
      createdAt: { lte: new Date(now.getTime() - FOLLOW_UPS[0].after), gte: new Date(now.getTime() - DEFER_AFTER) },
    },
    include: { messages: { select: { step: true } } },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });
  for (const l of leads) {
    const age = now.getTime() - l.createdAt.getTime();
    const due = FOLLOW_UPS.filter((f) => age >= f.after);
    const latest = due[due.length - 1];
    if (!latest) continue;
    const had = new Set(l.messages.map((m) => m.step));
    if (had.has(latest.step as LeadMessageStep)) continue;
    // earlier steps that never went out are not sent late
    for (const f of due.slice(0, -1)) {
      if (had.has(f.step as LeadMessageStep)) continue;
      for (const channel of ['EMAIL', 'WHATSAPP'] as const) {
        await prisma.leadMessage.create({ data: { leadId: l.id, step: f.step as LeadMessageStep, channel, status: 'SKIPPED', reason: 'LATE' } }).catch(() => {});
      }
    }
    const { messages: _m, ...lead } = l;
    await sendStep(lead, latest.step, now);
    out.sent++;
  }
  return out;
}
