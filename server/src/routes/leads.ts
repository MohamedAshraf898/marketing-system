// The client machine, step 1: the website lead.
//   GET  /api/public/services               the service menu the form shows (same items and prices as the system's menu)
//   POST /api/public/lead                   screen 1 (required): creates the lead, its client (LEAD) and a NEW request,
//                                           gives it an account manager, tells the staff and sends the welcome
//                                           email + WhatsApp (services/leadMachine.ts). Answers { token }.
//   POST /api/public/lead/:token/details    screen 2 (optional): the extra answers; the score is worked out again
//   POST /api/public/lead/:token/booked     the thank-you page saw a booking: the lead moves to BOOKED, the follow-ups
//                                           stop and the confirmation goes out
//   GET  /api/public/lead/:token            what the thank-you page needs to greet and prefill (name, email, phone, brand)
//   POST /api/public/bookings/zoho          Zoho Bookings (a Custom Function on Booked / Rescheduled / Canceled), with the
//                                           header x-og-secret = ZOHO_BOOKINGS_SECRET: finds the lead by email, else phone,
//                                           and records the meeting (booked: same as /booked; moved: new time; canceled:
//                                           the time is cleared and the staff are told). A booking with no lead: staff are told.
// The token is long and random, so only the person who sent the form can add to it.
import crypto from 'node:crypto';
import type { Router, RequestHandler } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import type { Lead, LeadStage } from '@prisma/client';
import { audit } from '../services/audit';
import { notify } from '../services/notifications';
import { asyncHandler } from '../lib/http';
import { waIdOf } from '../integrations/whatsapp';
import { sendStep, stopFollowUps } from '../services/leadMachine';

export const INDUSTRIES = ['FASHION', 'BEAUTY', 'FOOD', 'HOME', 'ELECTRONICS', 'SERVICES', 'OTHER'] as const;
export const SALES = ['UNDER_10K', '10K_50K', '50K_150K', 'OVER_150K'] as const;
export const AD_SPEND = ['NONE', 'UNDER_2K', '2K_5K', 'OVER_5K'] as const;
export const PROBLEMS = ['ADS_NOT_SELLING', 'CONTENT_NOT_STOPPING', 'NO_TIME_TEAM', 'SITE_NOT_SELLING', 'JUST_STARTING'] as const;
export const START = ['THIS_WEEK', 'THIS_MONTH', 'EXPLORING'] as const;
export const DIAGNOSE = 'DIAGNOSE';

const LABEL: Record<string, string> = {
  FASHION: 'Fashion', BEAUTY: 'Perfume & beauty', FOOD: 'Food & coffee', HOME: 'Home & decor', ELECTRONICS: 'Electronics', SERVICES: 'Services', OTHER: 'Other',
  UNDER_10K: 'Under 10K AED', '10K_50K': '10K-50K AED', '50K_150K': '50K-150K AED', OVER_150K: 'Over 150K AED',
  NONE: 'Not advertising', UNDER_2K: 'Under 2,000 AED', '2K_5K': '2,000-5,000 AED', OVER_5K: 'Over 5,000 AED',
  ADS_NOT_SELLING: 'Ads spend but do not sell', CONTENT_NOT_STOPPING: 'Content does not stop people', NO_TIME_TEAM: 'No time or team', SITE_NOT_SELLING: 'The site does not sell', JUST_STARTING: 'Just starting',
  THIS_WEEK: 'This week', THIS_MONTH: 'This month', EXPLORING: 'Still exploring',
};

/** One point each: has sales (10K+ a month), spends on ads, wants to start this week or month, filled screen 2, picked a service. */
export function leadScore(l: { sales?: string | null; adSpend?: string | null; startWhen?: string | null; step2At?: Date | null; needs: string[] }): number {
  let s = 0;
  if (l.sales && l.sales !== 'UNDER_10K') s++;
  if (l.adSpend && l.adSpend !== 'NONE') s++;
  if (l.startWhen === 'THIS_WEEK' || l.startWhen === 'THIS_MONTH') s++;
  if (l.step2At) s++;
  if (l.needs.length > 0 && !l.needs.includes(DIAGNOSE)) s++;
  return s;
}
export const temperature = (score: number) => (score >= 4 ? 'HOT' : score >= 2 ? 'WARM' : 'COLD');

const str = (max: number) => z.string().trim().max(max);
const opt = (max: number) => str(max).optional().transform((v) => v || null);
const source = z.object({
  utmSource: opt(200), utmMedium: opt(200), utmCampaign: opt(200), utmContent: opt(200), utmTerm: opt(200),
  fbclid: opt(500), fbc: opt(500), fbp: opt(200), landingUrl: opt(1000), referrer: opt(1000),
}).partial().optional().default({});

const screen1 = z.object({
  name: str(120).min(2),
  email: z.string().trim().toLowerCase().email().max(200),
  phone: str(40).regex(/^[+\d][\d\s()-]{5,}$/),
  brand: str(160).min(1),
  industry: z.enum(INDUSTRIES),
  needs: z.array(str(40).min(1)).min(1).max(20),
  locale: z.enum(['en', 'ar']).optional().default('ar'),
  website: str(200).optional().default(''), // honeypot
  elapsedMs: z.number().int().nonnegative().optional(),
  source,
});

/** One or more problems, kept comma separated in lead.problem. A single string still works: pages opened before the change send one. */
const problems = z.union([z.enum(PROBLEMS), z.array(z.enum(PROBLEMS)).max(PROBLEMS.length)]).nullish()
  .transform((v) => (Array.isArray(v) ? [...new Set(v)].join(',') || null : v));

const screen2 = z.object({
  link: opt(500),
  sales: z.enum(SALES).nullish(),
  adSpend: z.enum(AD_SPEND).nullish(),
  problem: problems,
  startWhen: z.enum(START).nullish(),
  message: opt(3000),
});

const booked = z.object({ ref: opt(500), meetingAt: z.string().datetime().nullish() });
// what the Custom Function sends (Zoho's bookingInfo keys); Deluge may send numbers as strings and empty values as ""
const zs = z.union([z.string(), z.number()]).nullish().transform((v) => (v == null || v === '' ? undefined : String(v).slice(0, 300)));
const zohoBooking = z.object({
  event: z.enum(['booked', 'rescheduled', 'canceled']).default('booked'),
  booking_id: zs, customer_email: zs, customer_name: zs, customer_contact_no: zs, iso_start_time: zs, service_name: zs,
});

function fieldErrors(err: z.ZodError) {
  const fields: Record<string, string> = {};
  for (const i of err.issues) fields[String(i.path[0] ?? 'form')] = 'invalid';
  return { error: { code: 'VALIDATION', message: 'Please check the highlighted fields.', fields } };
}

type Svc = { id: string; name: string; nameAr: string | null; price: number; priceType: string; minSpend: number | null };
const menu = () => prisma.serviceItem.findMany({
  where: { active: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }],
  select: { id: true, name: true, nameAr: true, price: true, priceType: true, minSpend: true },
});
const priceText = (s: Svc) => (s.priceType === 'PERCENT_OF_SPEND' ? `${s.price}% of ad spend` : `${s.price.toLocaleString('en-US')} AED${s.priceType === 'MONTHLY' ? ' / month' : ''}`);

/** The request's description: every answer, in the order the form asks them. */
function describe(l: { name: string; email: string; phone: string; brand: string; industry: string; needs: string[]; locale: string; score: number; link?: string | null; sales?: string | null; adSpend?: string | null; problem?: string | null; startWhen?: string | null; message?: string | null; step2At?: Date | null; utmSource?: string | null; utmCampaign?: string | null; utmContent?: string | null }, services: Svc[]) {
  const need = l.needs.map((id) => (id === DIAGNOSE ? 'Not sure, diagnose me' : (() => { const s = services.find((x) => x.id === id); return s ? `${s.name} (${priceText(s)})` : id; })()));
  const lab = (v?: string | null) => (v ? LABEL[v] ?? v : null);
  return [
    `Lead score: ${l.score}/5 (${temperature(l.score)})`,
    '',
    `Name: ${l.name}`, `Brand: ${l.brand}`, `WhatsApp: ${l.phone}`, `Email: ${l.email}`,
    `Field: ${lab(l.industry)}`, `Needs: ${need.join(', ')}`,
    `Language: ${l.locale === 'ar' ? 'Arabic' : 'English'}`,
    '',
    l.step2At ? '— Screen 2 —' : '— Screen 2 skipped —',
    l.link ? `Instagram / site: ${l.link}` : null,
    l.sales ? `Monthly sales: ${lab(l.sales)}` : null,
    l.adSpend ? `Monthly ad spend: ${lab(l.adSpend)}` : null,
    l.problem ? `Biggest problems: ${l.problem.split(',').map(lab).join(', ')}` : null,
    l.startWhen ? `Wants to start: ${lab(l.startWhen)}` : null,
    l.message ? `Message: ${l.message}` : null,
    l.utmSource || l.utmCampaign ? '' : null,
    l.utmSource || l.utmCampaign ? `Source: ${[l.utmSource, l.utmCampaign, l.utmContent].filter(Boolean).join(' / ')}` : null,
  ].filter((x) => x !== null).join('\n');
}

/** The active account manager with the fewest open leads (NEW or BOOKED). */
async function pickAccountManager(): Promise<string | null> {
  const ams = await prisma.user.findMany({ where: { status: 'ACTIVE', role: 'TEAM', jobRoles: { has: 'ACCOUNT_MANAGER' } }, select: { id: true }, orderBy: { createdAt: 'asc' } });
  if (!ams.length) return null;
  const open = await prisma.lead.groupBy({ by: ['accountManagerId'], where: { stage: { in: ['NEW', 'BOOKED'] }, accountManagerId: { in: ams.map((a) => a.id) } }, _count: { _all: true } });
  const load = new Map(open.map((o) => [o.accountManagerId, o._count._all]));
  return ams.reduce((best, a) => ((load.get(a.id) ?? 0) < (load.get(best.id) ?? 0) ? a : best)).id;
}

async function staffToTell(accountManagerId: string | null): Promise<string[]> {
  const staff = await prisma.user.findMany({
    where: { status: 'ACTIVE', OR: [{ role: 'ADMIN' }, { role: 'TEAM', jobRoles: { has: 'OPERATIONS_MANAGER' } }] },
    select: { id: true },
  });
  return [...staff.map((u) => u.id), ...(accountManagerId ? [accountManagerId] : [])];
}

/** Lead news (a new lead, a hot one, a booking moved or canceled) goes to every active account manager too, not only the lead's. */
async function staffToTellAll(accountManagerId: string | null): Promise<string[]> {
  const ams = await prisma.user.findMany({ where: { status: 'ACTIVE', role: 'TEAM', jobRoles: { has: 'ACCOUNT_MANAGER' } }, select: { id: true } });
  return [...(await staffToTell(accountManagerId)), ...ams.map((u) => u.id)];
}

const needsOf = (l: { needs: string }) => { try { return JSON.parse(l.needs) as string[]; } catch { return []; } };

export function registerLeadRoutes(router: Router, deps: { limiter: RequestHandler; websiteUser: () => Promise<string>; websiteUserEmail: string }) {
  const { limiter, websiteUser } = deps;

  router.get('/services', asyncHandler(async (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ items: await menu() });
  }));

  router.post('/lead', limiter, asyncHandler(async (req, res) => {
    const parsed = screen1.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(fieldErrors(parsed.error));
    const b = parsed.data;
    // bots: answer like a success so they learn nothing, with a token that leads nowhere
    if (b.website || (b.elapsedMs !== undefined && b.elapsedMs < 2500)) return res.status(201).json({ token: crypto.randomBytes(24).toString('base64url') });

    const recent = await prisma.lead.count({ where: { email: b.email, createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } } });
    if (recent >= 3) return res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please try again later.' } });

    const services = await menu();
    const known = new Set(services.map((s) => s.id));
    const needs = [...new Set(b.needs)].filter((n) => n === DIAGNOSE || known.has(n));
    if (!needs.length) return res.status(400).json({ error: { code: 'VALIDATION', message: 'Please check the highlighted fields.', fields: { needs: 'invalid' } } });

    const userId = await websiteUser();
    const accountManagerId = await pickAccountManager();
    let client = await prisma.client.findFirst({ where: { email: { equals: b.email, mode: 'insensitive' } }, orderBy: { createdAt: 'asc' }, select: { id: true, companyName: true, accountManagerId: true } });
    let newClient = false;
    if (!client) {
      client = await prisma.client.create({
        data: { name: b.name, companyName: b.brand, email: b.email, phone: b.phone, status: 'LEAD', leadSource: b.source.utmSource ?? 'website', accountManagerId, notes: 'Came from the website form.' },
        select: { id: true, companyName: true, accountManagerId: true },
      });
      newClient = true;
    }
    const am = client.accountManagerId ?? accountManagerId;

    const score = leadScore({ needs });
    const fields = { name: b.name, email: b.email, phone: b.phone, brand: b.brand, industry: b.industry, needs, locale: b.locale, score, ...b.source };
    const request = await prisma.request.create({
      data: {
        title: `Website lead: ${b.brand}`.slice(0, 200), type: 'CAMPAIGN', description: describe(fields, services),
        priority: 'HIGH', status: 'NEW', clientId: client.id, userId,
      },
      select: { id: true, title: true },
    });
    const token = crypto.randomBytes(24).toString('base64url');
    const lead = await prisma.lead.create({
      data: { ...fields, needs: JSON.stringify(needs), token, waId: waIdOf(b.phone), clientId: client.id, requestId: request.id, accountManagerId: am },
    });

    const sys = { ip: req.ip ?? null, user: { id: userId } };
    if (newClient) await audit(sys, 'CLIENT_CREATED', 'client', client.id, { companyName: client.companyName, source: 'website' });
    await audit(sys, 'REQUEST_CREATED', 'request', request.id, { title: request.title, source: 'website', leadId: lead.id }, { clientId: client.id });
    await notify(await staffToTellAll(am), { type: 'NEW_REQUEST', entity: 'request', entityId: request.id, data: { title: request.title, by: `${b.name} (website)` } }, userId);
    await sendStep(lead, 'WELCOME'); // waits (a second or two) so it is sent before the Worker ends; never throws

    res.status(201).json({ token });
  }));

  const byToken = (token: string) => prisma.lead.findUnique({ where: { token } });

  router.get('/lead/:token', asyncHandler(async (req, res) => {
    const l = await byToken(req.params.token);
    if (!l) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    res.json({ firstName: l.name.split(/\s+/)[0], name: l.name, email: l.email, phone: l.phone, brand: l.brand, booked: !!l.bookedAt });
  }));

  router.post('/lead/:token/details', limiter, asyncHandler(async (req, res) => {
    const parsed = screen2.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(fieldErrors(parsed.error));
    const l = await byToken(req.params.token);
    if (!l) return res.status(201).json({ ok: true }); // a bot's token: nothing to update
    const d = parsed.data;
    const step2At = l.step2At ?? new Date();
    const merged = { ...l, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)), step2At };
    const needs = needsOf(l);
    const score = leadScore({ ...merged, needs });
    await prisma.lead.update({ where: { id: l.id }, data: { ...d, step2At, score } });
    if (l.requestId) await prisma.request.update({ where: { id: l.requestId }, data: { description: describe({ ...merged, needs, score }, await menu()) } }).catch(() => {});
    // a hot lead: the account manager and the admins hear about it now
    if (temperature(score) === 'HOT' && temperature(l.score) !== 'HOT' && l.requestId) {
      await notify(await staffToTellAll(l.accountManagerId), { type: 'LEAD_HOT', entity: 'request', entityId: l.requestId, data: { brand: l.brand, score } }, await websiteUser());
    }
    res.status(201).json({ ok: true });
  }));

  router.post('/lead/:token/booked', limiter, asyncHandler(async (req, res) => {
    const parsed = booked.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json(fieldErrors(parsed.error));
    const l = await byToken(req.params.token);
    if (!l) return res.status(201).json({ ok: true });
    await markBooked(l, parsed.data.ref ?? null, parsed.data.meetingAt ? new Date(parsed.data.meetingAt) : null);
    res.status(201).json({ ok: true });
  }));

  /** A lead booked: BOOKED (from NEW, NO_REPLY or DEFERRED), follow-ups stop, the confirmation goes out, staff hear.
   *  Already booked: nothing more is sent; Zoho (fromZoho) may update the time and reference, the public page may not. */
  async function markBooked(l: Lead, ref: string | null, meetingAt: Date | null, fromZoho = false) {
    if (l.bookedAt) {
      if (fromZoho && (meetingAt || ref)) await prisma.lead.update({ where: { id: l.id }, data: { ...(meetingAt ? { meetingAt } : {}), ...(ref ? { bookingRef: ref } : {}) } });
      return;
    }
    const now = new Date();
    const reopen = (['NEW', 'NO_REPLY', 'DEFERRED'] as const).includes(l.stage as 'NEW');
    const updated = await prisma.lead.update({
      where: { id: l.id },
      data: { bookedAt: now, bookingRef: ref, meetingAt, ...(reopen ? { stage: 'BOOKED', stageChangedAt: now } : {}) },
    });
    await stopFollowUps(l.id, 'BOOKED', now);
    await sendStep(updated, 'BOOKED', now);
    if (l.requestId) {
      await notify(await staffToTellAll(l.accountManagerId), { type: 'LEAD_BOOKED', entity: 'request', entityId: l.requestId, data: { brand: l.brand } }, await websiteUser());
    }
  }

  router.post('/bookings/zoho', limiter, asyncHandler(async (req, res) => {
    const secret = process.env.ZOHO_BOOKINGS_SECRET?.trim();
    const given = String(req.get('x-og-secret') ?? '');
    const ok = !!secret && given.length === secret.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret));
    if (!ok) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Bad secret' } });
    const parsed = zohoBooking.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json(fieldErrors(parsed.error));
    const b = parsed.data;
    const when = b.iso_start_time && !Number.isNaN(Date.parse(b.iso_start_time)) ? new Date(b.iso_start_time) : null;
    const ref = b.booking_id ? `zoho:${b.booking_id}` : null;

    // the lead: the newest open one with this email, else with this phone
    const open = { stage: { notIn: ['WON', 'NOT_FIT'] as LeadStage[] } };
    const email = b.customer_email?.trim().toLowerCase();
    const wa = b.customer_contact_no ? waIdOf(b.customer_contact_no) : '';
    const l = (email ? await prisma.lead.findFirst({ where: { ...open, email: { equals: email, mode: 'insensitive' } }, orderBy: { createdAt: 'desc' } }) : null)
      ?? (wa.length >= 8 ? await prisma.lead.findFirst({ where: { ...open, waId: wa }, orderBy: { createdAt: 'desc' } }) : null);

    if (!l) {
      // booked straight from Zoho, without the website form: the staff still hear about it
      if (b.event === 'booked') {
        await notify(await staffToTellAll(null), { type: 'LEAD_BOOKED_UNKNOWN', entity: 'lead', entityId: ref ?? 'zoho', data: { name: b.customer_name ?? '', email: email ?? '', phone: b.customer_contact_no ?? '' } }, await websiteUser());
      }
      return res.json({ matched: false });
    }
    if (b.event === 'canceled') {
      await prisma.lead.update({ where: { id: l.id }, data: { meetingAt: null } });
      if (l.requestId) await notify(await staffToTellAll(l.accountManagerId), { type: 'LEAD_BOOKING_CANCELED', entity: 'request', entityId: l.requestId, data: { brand: l.brand } }, await websiteUser());
    } else {
      await markBooked(l, ref, when, true);
      if (b.event === 'rescheduled' && l.bookedAt && l.requestId) {
        await notify(await staffToTellAll(l.accountManagerId), { type: 'LEAD_BOOKING_MOVED', entity: 'request', entityId: l.requestId, data: { brand: l.brand } }, await websiteUser());
      }
    }
    await audit({ ip: req.ip ?? null, user: null }, `LEAD_ZOHO_${b.event.toUpperCase()}`, 'lead', l.id, { ref, meetingAt: when?.toISOString() ?? null });
    res.json({ matched: true, leadId: l.id });
  }));
}
