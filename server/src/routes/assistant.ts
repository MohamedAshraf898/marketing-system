// The client portal's assistant: the client types a question in their own words, the answer comes from their own numbers.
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
const askSchema = z.object({ question: z.string().trim().min(1).max(500), last: lastSchema.nullish() }).strict();

const limiter = rateLimit({
  windowMs: 60_000, limit: config.isTest ? 1000 : 30, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.scope?.userId ?? 'none',
  handler: (_req, res) => res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please try again later.' } }),
});

assistantRouter.get('/', asyncHandler(async (req, res) => {
  if (req.scope!.role !== 'CLIENT') throw Errors.forbidden();
  res.json({ suggestions: { ar: starters('ar'), en: starters('en') } });
}));

assistantRouter.post('/', limiter, asyncHandler(async (req, res) => {
  const scope = req.scope!;
  if (scope.role !== 'CLIENT' || !scope.clientId) throw Errors.forbidden();
  const body = parse(askSchema, req.body);
  const today = await assistantToday(scope.clientId);
  const query = understand(body.question, today, body.last);
  const reply = await answer(query, scope, scope.clientId, today);
  // questions it did not understand are kept, to teach it those words
  if (!reply.understood) await prisma.assistantMiss.create({ data: { clientId: scope.clientId, question: body.question, language: reply.language } });
  res.json({ reply, query });
}));
