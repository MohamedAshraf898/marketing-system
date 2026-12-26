// The client machine, step 1: the website lead.
//   GET  /api/public/services               the service menu the form shows (same items and prices as the system's menu)
//   POST /api/public/lead                   screen 1 (required): creates the lead, its client (LEAD) and a NEW request,
//                                           gives it an account manager, tells the staff and sends the welcome
//                                           email + WhatsApp (services/leadMachine.ts). Answers { token }.
//                                           With v: 3 (the three-path form) the brand and services are not asked yet, the
//                                           phone is a UAE mobile, and a phone we already have updates its lead.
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
import type { Request, Response, Router, RequestHandler } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import type { Lead, LeadStage, Prisma } from '@prisma/client';
import { audit } from '../services/audit';
import { notify } from '../services/notifications';
import { asyncHandler } from '../lib/http';
import { waIdOf } from '../integrations/whatsapp';
import { forgetMeetingMessages, sendStep, stopFollowUps } from '../services/leadMachine';
import { addToWaiting } from '../services/serviceWaiting';
import { nextAccountManager } from '../services/leadSplit';

export const INDUSTRIES = ['FASHION', 'BEAUTY', 'FOOD', 'HOME', 'ELECTRONICS', 'SERVICES', 'OTHER'] as const;
export const SALES = ['UNDER_10K', '10K_50K', '50K_150K', 'OVER_150K'] as const;
export const AD_SPEND = ['NONE', 'UNDER_2K', '2K_5K', 'OVER_5K'] as const;
export const PROBLEMS = ['ADS_NOT_SELLING', 'CONTENT_NOT_STOPPING', 'NO_TIME_TEAM', 'SITE_NOT_SELLING', 'JUST_STARTING'] as const;
export const START = ['THIS_WEEK', 'THIS_MONTH', 'EXPLORING', 'NOT_READY'] as const;
export const EMIRATES = ['ABU_DHABI', 'DUBAI', 'SHARJAH', 'AJMAN', 'UAQ', 'RAK', 'FUJAIRAH'] as const;
export const PROJECT_STAGES = ['SELLING', 'NOT_STARTED', 'IDEA'] as const;
export const OFFERING = ['PRODUCTS', 'SERVICES'] as const;
export const READY = ['PRODUCT', 'BRAND', 'INSTAGRAM', 'NOTHING'] as const;
export const DECISION = ['ME', 'PARTNER', 'OTHER'] as const;
export const DIAGNOSE = 'DIAGNOSE';

const LABEL: Record<string, string> = {
  FASHION: 'Fashion', BEAUTY: 'Perfume & beauty', FOOD: 'Food & coffee', HOME: 'Home & decor', ELECTRONICS: 'Electronics', SERVICES: 'Services', OTHER: 'Other',
  UNDER_10K: 'Under 10K AED', '10K_50K': '10K-50K AED', '50K_150K': '50K-150K AED', OVER_150K: 'Over 150K AED',
  NONE: 'Not advertising', UNDER_2K: 'Under 2,000 AED', '2K_5K': '2,000-5,000 AED', OVER_5K: 'Over 5,000 AED',
  ADS_NOT_SELLING: 'Ads spend but do not sell', CONTENT_NOT_STOPPING: 'Content does not stop people', NO_TIME_TEAM: 'No time or team', SITE_NOT_SELLING: 'The site does not sell', JUST_STARTING: 'Just starting',
  THIS_WEEK: 'This week', THIS_MONTH: 'This month', EXPLORING: 'Still exploring', NOT_READY: 'Not ready now',
  ABU_DHABI: 'Abu Dhabi', DUBAI: 'Dubai', SHARJAH: 'Sharjah', AJMAN: 'Ajman', UAQ: 'Umm Al Quwain', RAK: 'Ras Al Khaimah', FUJAIRAH: 'Fujairah',
  SELLING: 'Selling now', NOT_STARTED: 'Has a product, not selling yet', IDEA: 'Only an idea', PRODUCTS: 'Sells products',
  PRODUCT: 'The product', BRAND: 'Name and logo', INSTAGRAM: 'Instagram account', NOTHING: 'Nothing yet',
};

const DECIDES: Record<string, string> = { ME: 'The lead', PARTNER: 'With a partner', OTHER: 'Someone else' }; // OTHER is also an industry, so not in LABEL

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

/** Who comes first: 0 a service order, 1 a running store with a link, 2 a product not on sale yet, 3 a services business, 4 only an idea. */
export function leadPriority(l: { projectStage?: string | null; offering?: string | null; link?: string | null }): number | null {
  if (l.projectStage === 'SELLING') return l.offering === 'SERVICES' ? 3 : l.link ? 1 : 2;
  return l.projectStage === 'NOT_STARTED' ? 2 : l.projectStage === 'IDEA' ? 4 : null;
}

/** A UAE mobile in one form, +9715XXXXXXXX, whatever was typed before the 9 digits (0, 971, 00971); null when it is not one. */
export function uaeMobile(raw: string): string | null {
  const n = raw.replace(/\D/g, '').replace(/^(00971|971)/, '').replace(/^0/, '');
  return /^5\d{8}$/.test(n) ? `+971${n}` : null;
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
  industry: z.enum(INDUSTRIES).nullish(), // the new home page asks it in screen 2
  needs: z.array(str(40).min(1)).min(1).max(20),
  locale: z.enum(['en', 'ar']).optional().default('ar'),
  website: str(200).optional().default(''), // honeypot
  elapsedMs: z.number().int().nonnegative().optional(),
  source,
});

const screen1v3 = z.object({
  v: z.literal(3),
  name: str(120).min(2),
  email: z.string().trim().toLowerCase().email().max(200),
  phone: str(40).transform((s, c) => uaeMobile(s) ?? (c.addIssue({ code: 'custom', message: 'phone' }), z.NEVER)),
  emirate: z.enum(EMIRATES).nullish().transform((v) => v ?? undefined), // the final site asks it only for a shoot; left out, the one we know stays
  callOk: z.boolean(),
  projectStage: z.enum(PROJECT_STAGES),
  token: opt(100), // the form's own token when they go back and correct step 1, so a corrected phone stays one lead
  locale: z.enum(['en', 'ar']).optional().default('ar'),
  website: str(200).optional().default(''), // honeypot
  elapsedMs: z.number().int().nonnegative().optional(),
  source,
});

const text = (max: number) => str(max).min(1);
/** Steps 2 and 3 together. Every question the path shows is required, except the link of a services business. */
const detailsV3 = z.intersection(
  z.object({ v: z.literal(3), goal: text(3000), decision: z.enum(DECISION), startWhen: z.enum(['THIS_WEEK', 'THIS_MONTH', 'NOT_READY']) }),
  z.union([
    z.object({ projectStage: z.literal('SELLING'), offering: z.literal('PRODUCTS'), brand: text(160), activity: text(1000), link: text(500), sales: z.enum(SALES), adSpend: z.enum(AD_SPEND) }),
    z.object({ projectStage: z.literal('SELLING'), offering: z.literal('SERVICES'), brand: text(160), activity: text(1000), link: opt(500), adSpend: z.enum(AD_SPEND) }),
    z.object({ projectStage: z.literal('NOT_STARTED'), brand: opt(160), activity: text(1000), ready: z.array(z.enum(READY)).min(1), saidSelling: z.boolean().optional().default(false) }),
    z.object({ projectStage: z.literal('IDEA'), brand: opt(160), activity: text(3000) }),
  ]),
);

/** One or more problems, kept comma separated in lead.problem. A single string still works: pages opened before the change send one. */
const problems = z.union([z.enum(PROBLEMS), z.array(z.enum(PROBLEMS)).max(PROBLEMS.length)]).nullish()
  .transform((v) => (Array.isArray(v) ? [...new Set(v)].join(',') || null : v));

const screen2 = z.object({
  industry: z.enum(INDUSTRIES).optional(), // left out: the one from screen 1 stays
  goal: opt(600),
  decision: z.enum(DECISION).nullish(),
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
  for (const i of err.issues.flatMap((x) => (x.code === 'invalid_union' ? x.unionErrors.flatMap((u) => u.issues) : [x]))) fields[String(i.path[0] ?? 'form')] = 'invalid';
  return { error: { code: 'VALIDATION', message: 'Please check the highlighted fields.', fields } };
}

type Svc = { id: string; name: string; nameAr: string | null; price: number; priceType: string; minSpend: number | null; spendIncluded: number | null; overPercent: number | null; outsideFee: number | null; priceFrom: boolean; deliveryDays: number | null; fullAt: Date | null };
const menu = () => prisma.serviceItem.findMany({
  where: { active: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }],
  select: { id: true, name: true, nameAr: true, price: true, priceType: true, minSpend: true, spendIncluded: true, overPercent: true, outsideFee: true, priceFrom: true, deliveryDays: true, fullAt: true },
});
const priceText = (s: Svc) => (s.priceType === 'PERCENT_OF_SPEND' ? `${s.price}% of ad spend` : `${s.price.toLocaleString('en-US')} AED${s.priceType === 'MONTHLY' ? ' / month' : ''}`);

/** The request's description: every answer, in the order the form asks them. */
function describe(l: { name: string; email: string; phone: string; brand: string; industry?: string | null; needs: string[]; locale: string; score: number; goal?: string | null; decision?: string | null; link?: string | null; sales?: string | null; adSpend?: string | null; problem?: string | null; startWhen?: string | null; message?: string | null; step2At?: Date | null; emirate?: string | null; callOk?: boolean | null; projectStage?: string | null; offering?: string | null; activity?: string | null; ready?: string | null; saidSelling?: boolean; priority?: number | null; utmSource?: string | null; utmCampaign?: string | null; utmContent?: string | null }, services: Svc[]) {
  const need = l.needs.map((id) => (id === DIAGNOSE ? 'Not sure, diagnose me' : (() => { const s = services.find((x) => x.id === id); return s ? `${s.name} (${priceText(s)})` : id; })()));
  const lab = (v?: string | null) => (v ? LABEL[v] ?? v : null);
  return [
    `Lead score: ${l.score}/5 (${temperature(l.score)})`,
    '',
    l.priority ? `Priority: ${l.priority}` : null,
    l.callOk === false ? 'MESSAGES ONLY: they asked us not to call (مراسلة بس)' : l.callOk ? 'Agreed to a call' : null,
    `Name: ${l.name}`, l.brand ? `Brand: ${l.brand}` : null, l.emirate ? `Emirate: ${lab(l.emirate)}` : null, `WhatsApp: ${l.phone}`, `Email: ${l.email}`,
    l.industry ? `Field: ${lab(l.industry)}` : null, `Needs: ${need.join(', ')}`,
    `Language: ${l.locale === 'ar' ? 'Arabic' : 'English'}`,
    '',
    l.step2At ? '— Screen 2 —' : '— Screen 2 skipped —',
    l.projectStage ? `Project: ${lab(l.projectStage)}${l.offering ? ` (${l.offering === 'SERVICES' ? 'offers services' : 'sells products'})` : ''}` : null,
    l.saidSelling ? 'Said they sell, but have no link (قال إنه يبيع لكن بلا رابط)' : null,
    l.activity ? `${l.projectStage === 'IDEA' ? 'The idea' : l.projectStage === 'NOT_STARTED' ? 'The product' : 'Business'}: ${l.activity}` : null,
    l.ready ? `Ready now: ${l.ready.split(',').map(lab).join(', ')}` : null,
    l.link ? `Instagram / site: ${l.link}` : null,
    l.sales ? `Monthly sales: ${lab(l.sales)}` : null,
    l.adSpend ? `Monthly ad spend: ${lab(l.adSpend)}` : null,
    l.problem ? `Biggest problems: ${l.problem.split(',').map(lab).join(', ')}` : null,
    l.goal ? `${l.projectStage ? 'What they need' : 'Goal in three months'}: ${l.goal}` : null,
    l.decision ? `Who decides: ${DECIDES[l.decision] ?? l.decision}` : null,
    l.startWhen ? `Wants to start: ${lab(l.startWhen)}` : null,
    l.message ? `Message: ${l.message}` : null,
    l.utmSource || l.utmCampaign ? '' : null,
    l.utmSource || l.utmCampaign ? `Source: ${[l.utmSource, l.utmCampaign, l.utmContent].filter(Boolean).join(' / ')}` : null,
  ].filter((x) => x !== null).join('\n');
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

/** Stages where a form can no longer change (or read) the name, email and phone. */
const CONTACT_LOCKED: LeadStage[] = ['MET', 'INVOICED', 'WON'];
const labelOf = (l: { brand: string; name: string }) => l.brand || l.name;
const needsOf = (l: { needs: string }) => { try { return JSON.parse(l.needs) as string[]; } catch { return []; } };

export function registerLeadRoutes(router: Router, deps: { limiter: RequestHandler; websiteUser: () => Promise<string>; websiteUserEmail: string }) {
  const { limiter, websiteUser } = deps;

  router.get('/services', asyncHandler(async (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ items: (await menu()).map(({ fullAt, ...s }) => ({ ...s, full: !!fullAt })) });
  }));

  /** Step 1 of the three-path form. The same phone again updates its open lead instead of making another one. */
  async function createV3(b: z.infer<typeof screen1v3>, ip: string | null): Promise<string | null> {
    const waId = waIdOf(b.phone);
    const now = new Date();
    const formToken = crypto.randomBytes(24).toString('base64url');
    const { v: _v, website: _w, elapsedMs: _e, token: _t, source: src, ...answers } = b;
    const old = await prisma.lead.findFirst({ where: { waId, stage: { notIn: ['WON', 'NOT_FIT'] } }, orderBy: { createdAt: 'desc' } })
      ?? (b.token ? await prisma.lead.findFirst({ where: { formToken: b.token, stage: 'NEW', step2At: null } }) : null);
    if (old) {
      // from the meeting on, the contact details are the account manager's to change, not a form's
      const { name, email, phone, ...rest } = answers;
      await prisma.lead.update({
        where: { id: old.id },
        data: { ...rest, ...(CONTACT_LOCKED.includes(old.stage) ? {} : { name, email, phone, waId }), formToken, callOkAt: b.callOk ? (old.callOk ? old.callOkAt : now) : null },
      });
      return formToken;
    }
    const recent = await prisma.lead.count({ where: { email: b.email, createdAt: { gte: new Date(now.getTime() - 60 * 60 * 1000) } } });
    if (recent >= 3) return null;
    const lead = await newLead({ ...answers, ...src, brand: '', needs: [DIAGNOSE], score: 0, callOkAt: b.callOk ? now : null, formToken }, await menu(), ip);
    return lead.formToken;
  }

  type NewLead = Omit<Prisma.LeadUncheckedCreateInput, 'needs' | 'token' | 'waId' | 'clientId' | 'requestId' | 'accountManagerId' | 'locale' | 'score'> & { needs: string[]; locale: string; score: number };
  /** The lead with its client and request, an account manager from the first minute, and the staff told. */
  async function newLead(fields: NewLead, services: Svc[], ip: string | null) {
    const userId = await websiteUser();
    const label = fields.brand || fields.name;
    let client = await prisma.client.findFirst({ where: { email: { equals: fields.email, mode: 'insensitive' } }, orderBy: { createdAt: 'asc' }, select: { id: true, companyName: true, accountManager: { select: { id: true, status: true } } } });
    const newClient = !client;
    // someone we know keeps their account manager; everyone else goes to the next one in turn
    const am = client?.accountManager?.status === 'ACTIVE' ? client.accountManager.id : await nextAccountManager();
    if (!client) {
      client = await prisma.client.create({
        data: { name: fields.name, companyName: label, email: fields.email, phone: fields.phone, status: 'LEAD', leadSource: fields.utmSource ?? 'website', notes: 'Came from the website form.', accountManagerId: am },
        select: { id: true, companyName: true, accountManager: { select: { id: true, status: true } } },
      });
    } else if (am) {
      await prisma.client.updateMany({ where: { id: client.id, status: 'LEAD', accountManagerId: null }, data: { accountManagerId: am } });
    }
    const request = await prisma.request.create({
      data: { title: `Website lead: ${label}`.slice(0, 200), type: 'CAMPAIGN', description: describe(fields as Parameters<typeof describe>[0], services), priority: 'HIGH', status: 'NEW', clientId: client.id, userId, assignedToId: am },
      select: { id: true, title: true },
    });
    const lead = await prisma.lead.create({
      data: { ...fields, needs: JSON.stringify(fields.needs), token: crypto.randomBytes(24).toString('base64url'), waId: waIdOf(fields.phone), clientId: client.id, requestId: request.id, accountManagerId: am },
    });
    const sys = { ip, user: { id: userId } };
    if (newClient) await audit(sys, 'CLIENT_CREATED', 'client', client.id, { companyName: client.companyName, source: 'website' });
    await audit(sys, 'REQUEST_CREATED', 'request', request.id, { title: request.title, source: 'website', leadId: lead.id }, { clientId: client.id });
    await notify(await staffToTellAll(am), { type: 'NEW_REQUEST', entity: 'request', entityId: request.id, data: { title: request.title, by: `${fields.name} (website)` } }, userId);
    return lead;
  }

  router.post('/lead', limiter, asyncHandler(async (req, res) => {
    if (req.body?.v === 3) {
      const p = screen1v3.safeParse(req.body);
      if (!p.success) return res.status(400).json(fieldErrors(p.error));
      if (p.data.website || (p.data.elapsedMs !== undefined && p.data.elapsedMs < 2500)) return res.status(201).json({ token: crypto.randomBytes(24).toString('base64url') });
      const token = await createV3(p.data, req.ip ?? null);
      if (!token) return res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please try again later.' } });
      return res.status(201).json({ token });
    }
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

    const fields = { name: b.name, email: b.email, phone: b.phone, brand: b.brand, industry: b.industry, needs, locale: b.locale, score: leadScore({ needs }), ...b.source };
    const lead = await newLead({ ...fields, priority: needs.includes(DIAGNOSE) ? null : 0 }, services, req.ip ?? null);
    const full = services.filter((s) => s.fullAt && needs.includes(s.id)).map((s) => s.id);
    if (full.length) await addToWaiting(lead.clientId, full, lead.id); // the order form told them it is full
    await sendStep(lead, 'WELCOME'); // waits (a second or two) so it is sent before the Worker ends; never throws

    res.status(201).json({ token: lead.token });
  }));

  const byToken = (token: string) => prisma.lead.findFirst({ where: { OR: [{ token }, { formToken: token }] } });

  router.get('/lead/:token', asyncHandler(async (req, res) => {
    const l = await byToken(req.params.token);
    if (!l) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    const more = { booked: !!l.bookedAt, ready: l.startWhen !== 'NOT_READY' || l.stage !== 'DEFERRED', store: l.projectStage === 'SELLING' && l.offering === 'PRODUCTS' };
    if (l.token !== req.params.token && CONTACT_LOCKED.includes(l.stage)) return res.json({ firstName: '', name: '', email: '', phone: '', brand: '', ...more });
    res.json({ firstName: l.name.split(/\s+/)[0], name: l.name, email: l.email, phone: l.phone, brand: l.brand, ...more });
  }));

  router.post('/lead/:token/details', limiter, asyncHandler(async (req, res) => {
    if (req.body?.v === 3) return detailsDone(req, res);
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
      await notify(await staffToTellAll(l.accountManagerId), { type: 'LEAD_HOT', entity: 'request', entityId: l.requestId, data: { brand: labelOf(l), score } }, await websiteUser());
    }
    res.status(201).json({ ok: true });
  }));

  /** The end of the three-path form: the answers, the priority, and the calendar only for those ready to start. */
  async function detailsDone(req: Request, res: Response) {
    const parsed = detailsV3.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json(fieldErrors(parsed.error));
    const { v: _v, ...d } = parsed.data;
    const isReady = d.startWhen !== 'NOT_READY';
    const x = { offering: null, link: null, sales: null, adSpend: null, ready: null as string[] | null, saidSelling: false, ...d };
    const priority = leadPriority(x);
    // Meta learns from this answer: only stores and products, and only people ready to start
    const answer = { ok: true, ready: isReady, store: priority === 1, metaLead: isReady && (priority === 1 || priority === 2) };
    const l = await byToken(req.params.token);
    if (!l) return void res.status(201).json({ ...answer, metaLead: false }); // a bot's token: nothing to update, and Meta must not learn from it
    const now = new Date();
    const back = l.stage === 'DEFERRED' && isReady && !l.optedOutAt; // they were not ready before, and are now
    const data = {
      ...x, brand: x.brand || l.brand, ready: x.ready ? (x.ready.includes('NOTHING') ? 'NOTHING' : [...new Set(x.ready)].join(',')) : null,
      priority, step2At: now, score: leadScore({ ...x, step2At: now, needs: needsOf(l) }),
      ...(!isReady && ['NEW', 'NO_REPLY'].includes(l.stage) ? { stage: 'DEFERRED' as const, stageChangedAt: now } : {}),
      ...(back ? { stage: 'NEW' as const, stageChangedAt: now, followUpStoppedAt: null, stopReason: null, noShows: 0 } : {}),
    };
    const lead = await prisma.lead.update({ where: { id: l.id }, data });
    const label = labelOf(lead);
    await prisma.client.updateMany({ where: { id: l.clientId, status: 'LEAD', companyName: { in: [l.name, lead.name, l.brand || l.name] } }, data: { companyName: label } });
    if (l.requestId) await prisma.request.update({ where: { id: l.requestId }, data: { title: `Website lead: ${label}`.slice(0, 200), description: describe({ ...lead, needs: needsOf(lead) }, await menu()) } }).catch(() => {});
    if (!isReady) await stopFollowUps(l.id, 'NOT_READY', now);
    else if (['NEW', 'NO_REPLY'].includes(lead.stage)) await sendStep(lead, 'WELCOME', now);
    if (l.requestId && (back || (temperature(lead.score) === 'HOT' && temperature(l.score) !== 'HOT' && isReady))) {
      await notify(await staffToTellAll(l.accountManagerId), back
        ? { type: 'LEAD_BACK', entity: 'request', entityId: l.requestId, data: { brand: label } }
        : { type: 'LEAD_HOT', entity: 'request', entityId: l.requestId, data: { brand: label, score: lead.score } }, await websiteUser());
    }
    res.status(201).json(answer);
  }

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
      if (fromZoho && meetingAt && meetingAt.getTime() !== l.meetingAt?.getTime()) await forgetMeetingMessages(l.id);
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
      await notify(await staffToTellAll(l.accountManagerId), { type: 'LEAD_BOOKED', entity: 'request', entityId: l.requestId, data: { brand: labelOf(l) } }, await websiteUser());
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

    // a change or a cancellation belongs to the lead that holds this booking; a new booking (or one we never saw) to
    // the newest open lead with this email, else with this phone
    const open = { stage: { notIn: ['WON', 'NOT_FIT'] as LeadStage[] } };
    const email = b.customer_email?.trim().toLowerCase();
    const wa = b.customer_contact_no ? waIdOf(b.customer_contact_no) : '';
    const l = (ref && b.event !== 'booked' ? await prisma.lead.findFirst({ where: { ...open, bookingRef: ref }, orderBy: { createdAt: 'desc' } }) : null)
      ?? (email ? await prisma.lead.findFirst({ where: { ...open, email: { equals: email, mode: 'insensitive' } }, orderBy: { createdAt: 'desc' } }) : null)
      ?? (wa.length >= 8 ? await prisma.lead.findFirst({ where: { ...open, waId: wa }, orderBy: { createdAt: 'desc' } }) : null);

    if (!l) {
      // booked straight from Zoho, without the website form: the staff still hear about it
      if (b.event === 'booked') {
        await notify(await staffToTellAll(null), { type: 'LEAD_BOOKED_UNKNOWN', entity: 'lead', entityId: ref ?? 'zoho', data: { name: b.customer_name ?? '', email: email ?? '', phone: b.customer_contact_no ?? '' } }, await websiteUser());
      }
      return res.json({ matched: false });
    }
    if (b.event === 'canceled') {
      // they booked again before cancelling the old one: the newer booking stays
      if (ref && l.bookingRef && l.bookingRef !== ref) return res.json({ matched: true, leadId: l.id });
      // no booking any more, so booking again is a new one: its confirmation goes out and the staff are told
      await prisma.lead.update({ where: { id: l.id }, data: { meetingAt: null, bookedAt: null, bookingRef: null } });
      await forgetMeetingMessages(l.id, true);
      if (l.requestId) await notify(await staffToTellAll(l.accountManagerId), { type: 'LEAD_BOOKING_CANCELED', entity: 'request', entityId: l.requestId, data: { brand: labelOf(l) } }, await websiteUser());
    } else {
      await markBooked(l, ref, when, true);
      if (b.event === 'rescheduled' && l.bookedAt && l.requestId) {
        await notify(await staffToTellAll(l.accountManagerId), { type: 'LEAD_BOOKING_MOVED', entity: 'request', entityId: l.requestId, data: { brand: labelOf(l) } }, await websiteUser());
      }
    }
    await audit({ ip: req.ip ?? null, user: null }, `LEAD_ZOHO_${b.event.toUpperCase()}`, 'lead', l.id, { ref, meetingAt: when?.toISOString() ?? null });
    res.json({ matched: true, leadId: l.id });
  }));
}
