// leadsRouter -> /api/leads   the website leads (client machine) for the people who follow them up
//   GET   /               the list (newest first, by stage), each with its messages and what goes out next,
//                         the numbers by stage, and which message settings are still missing
//   PATCH /:id            { stage }: moving a lead off NEW stops its follow-ups
//   POST  /:id/replied    { text? }: they answered by email or phone; stops the follow-ups (WhatsApp replies come by themselves)
//   POST  /:id/stop       stop the follow-ups without a reply
// Who: administrators and operations managers see every lead; an account manager sees the leads given to them.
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
import { DEFER_AFTER, FOLLOW_UPS, emailConfigured, markReplied, stopFollowUps } from '../services/leadMachine';
import { temperature } from './leads';

export const leadsRouter = Router();
leadsRouter.use(authenticate, staffOnly);

export const LEAD_STAGES = ['NEW', 'BOOKED', 'MET', 'INVOICED', 'WON', 'NO_REPLY', 'NOT_FIT', 'DEFERRED'] as const satisfies readonly LeadStage[];

/** All leads, only their own, or none. */
function scopeOf(req: Request): Prisma.LeadWhereInput {
  const u = req.user!;
  if (u.role === 'ADMIN' || u.jobRoles.includes('OPERATIONS_MANAGER')) return {};
  if (u.jobRoles.includes('ACCOUNT_MANAGER')) return { accountManagerId: u.id };
  throw Errors.forbidden();
}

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
});

leadsRouter.get('/', asyncHandler(async (req, res) => {
  const scope = scopeOf(req);
  const stage = typeof req.query.stage === 'string' && (LEAD_STAGES as readonly string[]).includes(req.query.stage) ? (req.query.stage as LeadStage) : undefined;
  const where: Prisma.LeadWhereInput = { ...scope, ...(stage ? { stage } : {}) };
  const p = paging(req.query, 20, 50);
  const [rows, total, byStage] = await Promise.all([
    prisma.lead.findMany({
      where, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take,
      include: { messages: { orderBy: { createdAt: 'asc' }, select: { step: true, channel: true, status: true, reason: true, createdAt: true } } },
    }),
    prisma.lead.count({ where }),
    prisma.lead.groupBy({ by: ['stage'], where: scope, _count: { _all: true } }),
  ]);
  const ams = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.accountManagerId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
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
        link: l.link, sales: l.sales, adSpend: l.adSpend, problem: l.problem, startWhen: l.startWhen, message: l.message,
        source: [l.utmSource, l.utmCampaign, l.utmContent].filter(Boolean).join(' / ') || null,
        accountManager: l.accountManagerId ? { id: l.accountManagerId, name: amName.get(l.accountManagerId) ?? '' } : null,
        requestId: l.requestId, clientId: l.clientId,
        bookedAt: l.bookedAt, meetingAt: l.meetingAt, repliedAt: l.repliedAt, lastReply: l.lastReply, optedOutAt: l.optedOutAt,
        followUpStoppedAt: l.followUpStoppedAt, stopReason: l.stopReason,
        followUpActive: active,
        next: next ? { step: next.step, at: new Date(l.createdAt.getTime() + next.after) } : null,
        deferAt: active ? new Date(l.createdAt.getTime() + DEFER_AFTER) : null,
        messages: l.messages,
      };
    }),
    meta: pageMeta(p, total),
    byStage: Object.fromEntries(byStage.map((s) => [s.stage, s._count._all])),
    setup: setup(),
  });
}));

const stageSchema = z.object({ stage: z.enum(LEAD_STAGES) }).strict();

leadsRouter.patch('/:id', asyncHandler(async (req, res) => {
  const lead = await findLead(req);
  const { stage } = parse(stageSchema, req.body);
  if (stage !== lead.stage) {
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

leadsRouter.post('/:id/stop', asyncHandler(async (req, res) => {
  const lead = await findLead(req);
  await stopFollowUps(lead.id, 'STAFF');
  res.json({ ok: true });
}));
