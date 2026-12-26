// Public intake for the agency website (ogoperation.com): a visitor's request lands in the system as
//   - the client (found by email, otherwise created as a LEAD), and
//   - a NEW request on that client, created by the inactive "Website form" user,
// and every admin / account manager / operations manager is notified.
// Mounted BEFORE the origin check (the website is another origin) with its own CORS allow-list.
import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { RequestType } from '@prisma/client';
import { prisma } from '../db';
import { config } from '../config';
import { hashPassword } from '../auth/password';
import { audit } from '../services/audit';
import { notify } from '../services/notifications';
import { asyncHandler } from '../lib/http';

export const publicRouter = Router();

const WEBSITE_ORIGINS = new Set([
  'https://ogoperation.com',
  'https://www.ogoperation.com',
  'https://mohamedashraf898.github.io', // its GitHub address, which now redirects to the domain
  ...(process.env.WEBSITE_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  ...(config.isProd ? [] : ['http://localhost:5500', 'http://127.0.0.1:5500', 'http://localhost:4173', 'http://localhost:8794']),
]);

function cors(req: Request, res: Response, next: NextFunction) {
  const origin = req.get('origin');
  if (origin && WEBSITE_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  } else if (origin) {
    return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Origin not allowed' } });
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
}
publicRouter.use(cors);

export const limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: config.isTest ? 1000 : 8,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please try again later.' } }),
});

export const WEBSITE_SERVICES = ['MEDIA_BUYING', 'WEB_DEVELOPMENT', 'BRANDING', 'GRAPHIC_DESIGN', 'CONTENT', 'SHOPIFY', 'FREE_AUDIT', 'OTHER'] as const;
const SERVICE_LABEL: Record<(typeof WEBSITE_SERVICES)[number], string> = {
  MEDIA_BUYING: 'Media buying', WEB_DEVELOPMENT: 'Web development', BRANDING: 'Branding', GRAPHIC_DESIGN: 'Graphic design',
  CONTENT: 'Content creation', SHOPIFY: 'Shopify store', FREE_AUDIT: 'Free audit', OTHER: 'Other',
};
const SERVICE_TYPE: Record<(typeof WEBSITE_SERVICES)[number], RequestType> = {
  MEDIA_BUYING: 'CAMPAIGN', WEB_DEVELOPMENT: 'OTHER', BRANDING: 'DESIGN', GRAPHIC_DESIGN: 'DESIGN',
  CONTENT: 'VIDEO', SHOPIFY: 'OTHER', FREE_AUDIT: 'CAMPAIGN', OTHER: 'OTHER',
};

const str = (max: number) => z.string().trim().max(max);
const schema = z.object({
  name: str(120).min(2),
  company: str(160).optional().default(''),
  email: z.string().trim().toLowerCase().email().max(200),
  phone: str(40).regex(/^[+\d][\d\s()-]{5,}$/),
  service: z.enum(WEBSITE_SERVICES),
  budget: str(60).optional().default(''),
  message: str(3000).min(5),
  locale: z.enum(['en', 'ar']).optional().default('en'),
  website: str(200).optional().default(''), // honeypot: real people never fill it
  elapsedMs: z.number().int().nonnegative().optional(),
});

export const WEBSITE_USER_EMAIL = 'website-form@system.ogoperation.local';

export async function websiteUser(): Promise<string> {
  const found = await prisma.user.findUnique({ where: { email: WEBSITE_USER_EMAIL }, select: { id: true } });
  if (found) return found.id;
  // upsert: two first visitors at the same moment
  const created = await prisma.user.upsert({
    where: { email: WEBSITE_USER_EMAIL }, update: {},
    create: {
      name: 'Website form', email: WEBSITE_USER_EMAIL, role: 'TEAM', status: 'INACTIVE', trackAttendance: false,
      passwordHash: await hashPassword(crypto.randomBytes(32).toString('base64url') + 'Aa1!'),
    },
    select: { id: true },
  });
  return created.id;
}

publicRouter.post(
  '/website-request',
  limiter,
  asyncHandler(async (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const i of parsed.error.issues) fields[String(i.path[0] ?? 'form')] = 'invalid';
      return res.status(400).json({ error: { code: 'VALIDATION', message: 'Please check the highlighted fields.', fields } });
    }
    const b = parsed.data;
    // bots: filled the hidden field or submitted faster than a human can type. Answer "ok" so they learn nothing.
    if (b.website || (b.elapsedMs !== undefined && b.elapsedMs < 2500)) return res.status(201).json({ ok: true });

    // the same address can't flood the inbox
    const recent = await prisma.request.count({
      where: { client: { email: { equals: b.email, mode: 'insensitive' } }, user: { email: WEBSITE_USER_EMAIL }, createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
    });
    if (recent >= 3) return res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please try again later.' } });

    const userId = await websiteUser();
    let client = await prisma.client.findFirst({ where: { email: { equals: b.email, mode: 'insensitive' } }, orderBy: { createdAt: 'asc' }, select: { id: true, companyName: true } });
    let newLead = false;
    if (!client) {
      client = await prisma.client.create({
        data: { name: b.name, companyName: b.company || b.name, email: b.email, phone: b.phone, status: 'LEAD', notes: 'Came from the website request form.' },
        select: { id: true, companyName: true },
      });
      newLead = true;
    }

    const service = SERVICE_LABEL[b.service];
    const description = [
      b.message,
      '',
      '— From the website —',
      `Name: ${b.name}`,
      b.company ? `Company: ${b.company}` : null,
      `Email: ${b.email}`,
      `Phone: ${b.phone}`,
      `Service: ${service}`,
      b.budget ? `Monthly budget: ${b.budget}` : null,
      `Language: ${b.locale === 'ar' ? 'Arabic' : 'English'}`,
    ].filter((l) => l !== null).join('\n');

    const created = await prisma.request.create({
      data: {
        title: `Website: ${service} — ${b.company || b.name}`.slice(0, 200),
        type: SERVICE_TYPE[b.service],
        description,
        priority: b.service === 'FREE_AUDIT' ? 'NORMAL' : 'HIGH',
        status: 'NEW',
        clientId: client.id,
        userId,
      },
    });
    const sys = { ip: req.ip ?? null, user: { id: userId } };
    if (newLead) await audit(sys, 'CLIENT_CREATED', 'client', client.id, { companyName: client.companyName, source: 'website' });
    await audit(sys, 'REQUEST_CREATED', 'request', created.id, { title: created.title, source: 'website' }, { clientId: client.id });

    const staff = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        OR: [{ role: 'ADMIN' }, { role: 'TEAM', jobRoles: { hasSome: ['ACCOUNT_MANAGER', 'OPERATIONS_MANAGER'] } }],
      },
      select: { id: true },
    });
    await notify(staff.map((u) => u.id), { type: 'NEW_REQUEST', entity: 'request', entityId: created.id, data: { title: created.title, by: `${b.name} (website)` } }, userId);

    res.status(201).json({ ok: true });
  }),
);

// The client machine's form (screen 1, screen 2, booking) lives in ./leads.ts on this same router.
import { registerLeadRoutes } from './leads';
registerLeadRoutes(publicRouter, { limiter, websiteUser, websiteUserEmail: WEBSITE_USER_EMAIL });
