// OG Agent. A client types a question in their own words and is answered from their own account; administrators, operations
// managers and account managers are answered from what their permissions open (services/assistant/staff.ts).
// Everything runs here (services/assistant): no outside AI service, nothing leaves the system.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { authenticate } from '../auth/middleware';
import { config } from '../config';
import { prisma } from '../db';
import { Errors } from '../lib/errors';
import { asyncHandler, parse } from '../lib/http';
import { answer, assistantToday, starters } from '../services/assistant/answer';
import { fact } from '../services/assistant/knowledge';
import { mayAsk, staffAnswer, staffStarters } from '../services/assistant/staff';
import { TOPICS } from '../services/assistant/staffUnderstand';
import { DIMENSIONS, KINDS, METRICS, PLATFORMS, STATES, understand } from '../services/assistant/understand';

export const assistantRouter = Router();
assistantRouter.use(authenticate);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const period = z.object({ from: day, to: day }).strict();
// the understood form of the question before (the page sends it back), so "and last month?" works. It only holds choices
// from fixed lists: whose numbers are read always comes from the session.
const lastSchema = z.object({
  kind: z.enum(KINDS), metrics: z.array(z.enum(METRICS)).max(METRICS.length), dimension: z.enum(DIMENSIONS).nullable(), worst: z.boolean(),
  platform: z.enum(PLATFORMS).nullable(), period, compare: period.nullable(), periodGiven: z.boolean(), language: z.enum(['ar', 'en']),
  when: z.boolean(), state: z.enum(STATES).nullable(), about: z.array(z.string().max(60)).max(12),
}).strict();
// for the team the names of the client and the person come along too: they are checked against what the user may see
const id = z.string().max(40).nullable();
const staffLastSchema = z.object({ topic: z.enum(TOPICS), q: lastSchema, clientId: id, personId: id, by: z.enum(['person', 'client']).nullable(), due: period.nullable(), pending: z.boolean().optional() }).strict();
const question = z.string().trim().min(1).max(500);
const askSchema = z.object({ question, last: lastSchema.nullish(), full: z.boolean().optional() }).strict();
const staffAskSchema = z.object({ question, last: staffLastSchema.nullish(), full: z.boolean().optional() }).strict();

const limiter = rateLimit({
  windowMs: 60_000, limit: config.isTest ? 1000 : 30, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.scope?.userId ?? 'none',
  handler: (_req, res) => res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please try again later.' } }),
});

assistantRouter.get('/', asyncHandler(async (req, res) => {
  if (req.scope!.role !== 'CLIENT') {
    if (!mayAsk(req.user!)) throw Errors.forbidden();
    return void res.json({ suggestions: { ar: staffStarters(req.scope!, 'ar'), en: staffStarters(req.scope!, 'en') } });
  }
  res.json({ suggestions: { ar: starters('ar'), en: starters('en') } });
}));

assistantRouter.post('/', limiter, asyncHandler(async (req, res) => {
  const scope = req.scope!;
  if (scope.role !== 'CLIENT') {
    if (!mayAsk(req.user!)) throw Errors.forbidden();
    const ask = parse(staffAskSchema, req.body);
    return void res.json(await staffAnswer(ask.question, req.user!, scope, ask.last, ask.full));
  }
  if (!scope.clientId) throw Errors.forbidden();
  const body = parse(askSchema, req.body);
  const today = await assistantToday(scope.clientId);
  const query = understand(body.question, today, body.last);
  // a sum, today's date, what a word means: no record needed
  const known = fact(body.question, query.language);
  const reply = known ? { understood: true, language: query.language, text: known.text, suggestions: starters(query.language).slice(0, 3) } : await answer(query, scope, scope.clientId, today, body.full);
  // questions it did not understand are kept, to teach it those words
  if (!reply.understood && !body.full) await prisma.assistantMiss.create({ data: { clientId: scope.clientId, question: body.question, language: reply.language } });
  res.json({ reply, query });
}));
