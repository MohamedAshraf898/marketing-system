// leadsRouter -> /api/leads   the website leads (client machine) for the people who follow them up
//   GET   /               the list (by priority, then newest first; by stage), each with its messages and what goes out next,
//                         the numbers by stage, and which message settings are still missing
//   PATCH /:id            { stage?, accountManagerId? }: moving a lead off NEW stops its follow-ups; the account manager who
//                         took the lead (they are told, and get the client too while it is still a LEAD)
//   POST  /:id/replied    { text? }: they answered by email or phone; stops the follow-ups (WhatsApp replies come by themselves)
//   POST  /:id/stop       stop the follow-ups without a reply
//   POST  /:id/no-show    they did not come to the meeting: a new booking link once, DEFERRED the second time
//   POST  /:id/offer      { items:[{serviceId,qty}] }: after the meeting: order + 50% invoice + Nomod link, sent by email/WhatsApp
//   POST  /:id/portal-link  paid lead: a fresh "choose your password" link (the first one lasts 7 days)
//   GET   /audience         the weekly Meta audience of leads who never replied: settings, last upload, people now
//   POST  /audience/sync    administrators / operations managers: upload it now
// The list also carries the funnel: of every lead in the period, how many booked, got an offer and paid.
// Who: administrators, operations managers and account managers see every lead and may set who took it.
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { LeadStage, Prisma } from '@prisma/client';
import { authenticate, staffOnly } from '../auth/middleware';
import { prisma } from '../db';
import { Errors } from '../lib/errors';
import { asyncHandler, idParam, pageMeta, paging, parse } from '../lib/http';
import { audit } from '../services/audit';
import { ctxOf } from '../lib/context';
import { whatsappConfigured } from '../integrations/whatsapp';
import { nomodEnabled } from '../integrations/nomod';
import { notify } from '../services/notifications';
import { DEFER_AFTER, FOLLOW_UPS, emailConfigured, markNoShow, markReplied, stopFollowUps } from '../services/leadMachine';
import { createOffer, OFFER_STAGES, resendPortalLink } from '../services/leadOffer';
import { audienceStatus, runLeadAudience } from '../services/leadAudience';
import { splitTotal, type Line } from '../services/orderPricing';
import { addToWaiting, fullAmong } from '../services/serviceWaiting';
import { orderLineSchema } from './catalog';
import { temperature } from './leads';

export const leadsRouter = Router();
leadsRouter.use(authenticate, staffOnly);

export const LEAD_STAGES = ['NEW', 'BOOKED', 'MET', 'INVOICED', 'WON', 'NO_REPLY', 'NOT_FIT', 'DEFERRED'] as const satisfies readonly LeadStage[];

/** All leads, or none: every account manager sees every lead, not only the ones assigned to them. */
function scopeOf(req: Request): Prisma.LeadWhereInput {
  const u = req.user!;
  if (u.role === 'ADMIN' || u.jobRoles.includes('OPERATIONS_MANAGER') || u.jobRoles.includes('ACCOUNT_MANAGER')) return {};
  throw Errors.forbidden();
}

/** Who may take a lead. */
const activeAm: Prisma.UserWhereInput = { status: 'ACTIVE', role: 'TEAM', jobRoles: { has: 'ACCOUNT_MANAGER' } };

async function findLead(req: Request) {
  const lead = await prisma.lead.findFirst({ where: { id: idParam(req), ...scopeOf(req) } });
  if (!lead) throw Errors.notFound();
  return lead;
}

const env = process.env;
const setup = () => ({
  email: emailConfigured(),
  whatsapp: whatsappConfigured(),
  video: !!env.LEAD_VIDEO_URL?.trim(),
  stories: (() => { try { return (JSON.parse(env.LEAD_STORIES || '[]') as unknown[]).length; } catch { return 0; } })(),
  objectionVideo: !!env.LEAD_OBJECTION_VIDEO_URL?.trim(),
  pricing: !!env.LEAD_PRICING_URL?.trim(),
  slots: !!Number.parseInt(env.LEAD_MONTHLY_SLOTS ?? '', 10),
  nomod: nomodEnabled(),
});

const FUNNEL_DAYS = [30, 90, 365] as const;
/** Of the leads that came in the period: how many booked, met, got an offer and paid (and the same per 100 leads). */
async function funnel(scope: Prisma.LeadWhereInput, days: number) {
  const where: Prisma.LeadWhereInput = { ...scope, createdAt: { gte: new Date(Date.now() - days * 86400_000) } };
  const [leads, booked, met, offered, paid, paidSum] = await Promise.all([
    prisma.lead.count({ where }),
    prisma.lead.count({ where: { ...where, OR: [{ bookedAt: { not: null } }, { stage: { in: ['BOOKED', 'MET', 'INVOICED', 'WON'] } }] } }),
    prisma.lead.count({ where: { ...where, stage: { in: ['MET', 'INVOICED', 'WON'] } } }),
    prisma.lead.count({ where: { ...where, offerSentAt: { not: null } } }),
    prisma.lead.count({ where: { ...where, paidAt: { not: null } } }),
    prisma.serviceOrder.aggregate({ where: { id: { in: (await prisma.lead.findMany({ where: { ...where, paidAt: { not: null }, orderId: { not: null } }, select: { orderId: true } })).map((l) => l.orderId!) } }, _sum: { total: true } }),
  ]);
  const per100 = (n: number) => (leads ? Math.round((n / leads) * 1000) / 10 : 0);
  return { days, leads, booked, met, offered, paid, paidTotal: paidSum._sum.total ?? 0, per100: { booked: per100(booked), met: per100(met), offered: per100(offered), paid: per100(paid) } };
}


leadsRouter.get('/', asyncHandler(async (req, res) => {
  const scope = scopeOf(req);
  const stage = typeof req.query.stage === 'string' && (LEAD_STAGES as readonly string[]).includes(req.query.stage) ? (req.query.stage as LeadStage) : undefined;
  const where: Prisma.LeadWhereInput = { ...scope, ...(stage ? { stage } : {}) };
  const p = paging(req.query, 20, 50);
  const days = FUNNEL_DAYS.find((d) => String(d) === req.query.days) ?? 90;
  const [rows, total, byStage, fun] = await Promise.all([
    prisma.lead.findMany({
      where, orderBy: [{ priority: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], skip: p.skip, take: p.take,
      include: { messages: { orderBy: { createdAt: 'asc' }, select: { step: true, channel: true, status: true, reason: true, createdAt: true } } },
    }),
    prisma.lead.count({ where }),
    prisma.lead.groupBy({ by: ['stage'], where: scope, _count: { _all: true } }),
    funnel(scope, days),
  ]);
  const orderIds = rows.map((r) => r.orderId).filter((x): x is string => !!x);
  const invoiceIds = rows.map((r) => r.invoiceId).filter((x): x is string => !!x);
  const [orders, invoices] = await Promise.all([
    prisma.serviceOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true, items: true, total: true, status: true, depositLink: true, depositPaidAt: true, expiresAt: true } }),
    prisma.invoice.findMany({ where: { id: { in: invoiceIds } }, select: { id: true, invoiceNumber: true, status: true } }),
  ]);
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const offerOfRow = (orderId: string | null, invoiceId: string | null) => {
    const o = orderId ? orderById.get(orderId) : undefined;
    if (!o) return null;
    let items: Line[] = [];
    try { items = JSON.parse(o.items); } catch { /* keep empty */ }
    const inv = invoiceId ? invoiceById.get(invoiceId) : undefined;
    return { orderId: o.id, number: o.number, status: o.status, total: o.total, deposit: splitTotal(o.total).deposit, hasPayLink: !!o.depositLink, depositPaidAt: o.depositPaidAt,
      items: items.map((i) => ({ serviceId: i.serviceId, name: i.name, nameAr: i.nameAr, qty: i.qty, price: i.price, adSpend: i.adSpend ?? null, outside: !!i.outside, salesShare: i.salesShare ?? null })),
      expiresAt: o.expiresAt,
      invoice: inv ? { id: inv.id, number: inv.invoiceNumber, status: inv.status } : null };
  };
  const ams = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.accountManagerId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
  const accountManagers = await prisma.user.findMany({ where: activeAm, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const amName = new Map(ams.map((a) => [a.id, a.name]));
  const now = Date.now();
  res.json({
    items: rows.map((l) => {
      const active = l.stage === 'NEW' && !l.followUpStoppedAt && !l.bookedAt && !l.repliedAt && !l.optedOutAt;
      const had = new Set(l.messages.map((m) => m.step));
      const due = FOLLOW_UPS.filter((f) => l.createdAt.getTime() + f.after <= now);
      const latest = due[due.length - 1];
      // the cron sends the latest due step (in the next hour between 10:00 and 21:00), else the next one comes up later
      const next = !active ? undefined : latest && !had.has(latest.step) ? latest : FOLLOW_UPS.find((f) => l.createdAt.getTime() + f.after > now);
      return {
        id: l.id, name: l.name, brand: l.brand, email: l.email, phone: l.phone, industry: l.industry, locale: l.locale,
        score: l.score, temperature: temperature(l.score), stage: l.stage, stageChangedAt: l.stageChangedAt, createdAt: l.createdAt,
        link: l.link, sales: l.sales, adSpend: l.adSpend, problem: l.problem, startWhen: l.startWhen, goal: l.goal, decision: l.decision, message: l.message,
        priority: l.priority, emirate: l.emirate, callOk: l.callOk, callOkAt: l.callOkAt, projectStage: l.projectStage, offering: l.offering, activity: l.activity, ready: l.ready, saidSelling: l.saidSelling, noShows: l.noShows,
        canNoShow: l.stage === 'BOOKED' && (!l.meetingAt || l.meetingAt.getTime() < now),
        // stopped after screen 1 of the diagnosis (a service order has no more screens)
        incomplete: !l.step2At && l.needs.includes('DIAGNOSE'),
        source: [l.utmSource, l.utmCampaign, l.utmContent].filter(Boolean).join(' / ') || null,
        accountManager: l.accountManagerId ? { id: l.accountManagerId, name: amName.get(l.accountManagerId) ?? '' } : null,
        requestId: l.requestId, clientId: l.clientId,
        bookedAt: l.bookedAt, meetingAt: l.meetingAt, repliedAt: l.repliedAt, lastReply: l.lastReply, optedOutAt: l.optedOutAt,
        followUpStoppedAt: l.followUpStoppedAt, stopReason: l.stopReason,
        followUpActive: active,
        next: next ? { step: next.step, at: new Date(l.createdAt.getTime() + next.after) } : null,
        deferAt: active ? new Date(l.createdAt.getTime() + DEFER_AFTER) : null,
        offerSentAt: l.offerSentAt, paidAt: l.paidAt, hasPortalAccount: !!l.portalUserId,
        canOffer: !l.paidAt && (OFFER_STAGES as readonly string[]).includes(l.stage),
        offer: offerOfRow(l.orderId, l.invoiceId),
        messages: l.messages,
      };
    }),
    meta: pageMeta(p, total),
    byStage: Object.fromEntries(byStage.map((s) => [s.stage, s._count._all])),
    setup: setup(),
    funnel: fun,
    accountManagers,
  });
}));

const isManager = (req: Request) => req.user!.role === 'ADMIN' || req.user!.jobRoles.includes('OPERATIONS_MANAGER');
const managerOnly = (req: Request) => {
  if (!isManager(req)) throw Errors.forbidden();
};

leadsRouter.get('/audience', asyncHandler(async (req, res) => {
  scopeOf(req);
  res.json({ ...(await audienceStatus()), canSync: isManager(req) });
}));

leadsRouter.post('/audience/sync', asyncHandler(async (req, res) => {
  managerOnly(req);
  const r = await runLeadAudience(new Date(), true);
  if (r.status === 'not_configured') throw Errors.conflict('AUDIENCE_NOT_CONFIGURED', 'Set LEAD_AUDIENCE_AD_ACCOUNT first.');
  await audit(ctxOf(req), 'LEAD_AUDIENCE_UPLOADED', 'lead_audience', 'singleton', r.status === 'ok' ? { count: r.count, invalid: r.invalid } : { error: r.status === 'error' ? r.error : r.status });
  res.json({ result: r, status: { ...(await audienceStatus()), canSync: true } });
}));

const patchSchema = z.object({ stage: z.enum(LEAD_STAGES).optional(), accountManagerId: z.string().min(1).max(64).optional() }).strict();

leadsRouter.patch('/:id', asyncHandler(async (req, res) => {
  const lead = await findLead(req);
  const { stage, accountManagerId } = parse(patchSchema, req.body);
  if (accountManagerId && accountManagerId !== lead.accountManagerId) {
    // once paid, the lead is a client: its account manager is changed on the client's page
    if (lead.paidAt) throw Errors.conflict('LEAD_ALREADY_CLIENT', 'This lead is a client now. Change the account manager on the client page.');
    const am = await prisma.user.findFirst({ where: { id: accountManagerId, ...activeAm }, select: { id: true } });
    if (!am) throw Errors.validation({ accountManagerId: 'invalid_choice' });
    await prisma.$transaction([
      prisma.lead.update({ where: { id: lead.id }, data: { accountManagerId } }),
      prisma.client.updateMany({ where: { id: lead.clientId, status: 'LEAD' }, data: { accountManagerId } }),
      ...(lead.requestId ? [prisma.request.updateMany({ where: { id: lead.requestId }, data: { assignedToId: accountManagerId } })] : []),
    ]);
    await audit(ctxOf(req), 'LEAD_ASSIGNED', 'client', lead.clientId, { leadId: lead.id, from: lead.accountManagerId, to: accountManagerId }, { clientId: lead.clientId });
    if (lead.requestId) await notify([accountManagerId], { type: 'LEAD_ASSIGNED', entity: 'request', entityId: lead.requestId, data: { brand: lead.brand || lead.name, by: req.user!.name } }, req.user!.id);
  }
  if (stage && stage !== lead.stage) {
    const now = new Date();
    await prisma.lead.update({ where: { id: lead.id }, data: { stage, stageChangedAt: now } });
    if (stage !== 'NEW') await stopFollowUps(lead.id, 'STAGE', now);
    await audit(ctxOf(req), 'LEAD_STAGE_CHANGED', 'client', lead.clientId, { leadId: lead.id, from: lead.stage, to: stage }, { clientId: lead.clientId });
  }
  res.json({ ok: true });
}));

const replySchema = z.object({ text: z.string().trim().max(1000).optional() }).strict();

leadsRouter.post('/:id/replied', asyncHandler(async (req, res) => {
  const lead = await findLead(req);
  const { text } = parse(replySchema, req.body ?? {});
  await markReplied(lead, text || null, req.user!.id);
  res.json({ ok: true });
}));

leadsRouter.post('/:id/no-show', asyncHandler(async (req, res) => {
  const lead = await findLead(req);
  if (lead.stage !== 'BOOKED' || (lead.meetingAt && lead.meetingAt > new Date())) throw Errors.conflict('INVALID_STATE', 'There is no past meeting on this lead.');
  const l = await markNoShow(lead);
  await audit(ctxOf(req), 'LEAD_NO_SHOW', 'client', lead.clientId, { leadId: lead.id, times: l.noShows }, { clientId: lead.clientId });
  res.json({ ok: true, noShows: l.noShows, stage: l.stage });
}));

leadsRouter.post('/:id/stop', asyncHandler(async (req, res) => {
  const lead = await findLead(req);
  await stopFollowUps(lead.id, 'STAFF');
  res.json({ ok: true });
}));

const offerSchema = z.object({
  items: z.array(orderLineSchema).min(1).max(30),
  validDays: z.number().int().min(1).max(60).optional(),
}).strict();

leadsRouter.post('/:id/offer', asyncHandler(async (req, res) => {
  const lead = await findLead(req);
  const { items, validDays } = parse(offerSchema, req.body);
  const ctx = ctxOf(req);
  // a full service: no offer and no payment link, the lead goes on its waiting list
  const full = await fullAmong(items.map((i) => i.serviceId));
  if (full.length) {
    await addToWaiting(lead.clientId, full.map((f) => f.id), lead.id);
    await audit(ctx, 'LEAD_WAITLISTED', 'client', lead.clientId, { leadId: lead.id, services: full.map((f) => f.name) }, { clientId: lead.clientId });
    return void res.json({ waitlisted: full });
  }
  const r = await createOffer(ctx.user, lead, items, new Date(), validDays);
  await audit(ctx, 'LEAD_OFFER_SENT', 'service_order', r.order.id, { leadId: lead.id, number: r.order.number, total: r.order.total, invoice: r.invoice.invoiceNumber }, { clientId: lead.clientId });
  res.status(201).json({ ok: true, order: { id: r.order.id, number: r.order.number, total: r.order.total, hasPayLink: !!r.order.depositLink }, invoice: { id: r.invoice.id, number: r.invoice.invoiceNumber } });
}));

leadsRouter.post('/:id/portal-link', asyncHandler(async (req, res) => {
  const lead = await findLead(req);
  await resendPortalLink(lead);
  await audit(ctxOf(req), 'LEAD_PORTAL_LINK_SENT', 'client', lead.clientId, { leadId: lead.id }, { clientId: lead.clientId });
  res.json({ ok: true });
}));
