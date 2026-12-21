// intakeRouter -> /api/intake   the registration form a new client fills in their portal after paying (client machine step 3)
//   GET /          CLIENT: their own form (empty until sent) and the services they paid for; staff: ?clientId=
//   PUT /          CLIENT: send / update it; tells the account manager, the administrators and the operations managers
// Fields follow the handoff: the details, the services, the goal, the budget and the access we need.
import { Router, type Request } from 'express';
import { z } from 'zod';
import { authenticate } from '../auth/middleware';
import { clientWhere } from '../authz/scope';
import { prisma } from '../db';
import { ctxOf } from '../lib/context';
import { Errors } from '../lib/errors';
import { asyncHandler, parse, qs } from '../lib/http';
import { audit } from '../services/audit';
import { notify } from '../services/notifications';

export const intakeRouter = Router();
intakeRouter.use(authenticate);

const str = (max: number) => z.string().trim().max(max).optional().default('');
export const ACCESS_KEYS = ['metaBusiness', 'adAccount', 'instagram', 'store', 'analytics'] as const;
const intakeSchema = z.object({
  companyName: z.string().trim().min(1).max(160),
  contactName: z.string().trim().min(1).max(120),
  contactPhone: z.string().trim().min(5).max(40),
  website: str(300),
  instagram: str(200),
  city: str(120),
  services: str(2000), // what they expect from the services they paid for
  goal: z.string().trim().min(1).max(2000),
  monthlyAdBudget: z.number().min(0).max(100_000_000).nullable().optional().default(null),
  targetMonthlySales: z.number().min(0).max(1_000_000_000).nullable().optional().default(null),
  access: z.object(Object.fromEntries(ACCESS_KEYS.map((k) => [k, z.boolean()])) as Record<(typeof ACCESS_KEYS)[number], z.ZodBoolean>).strict(),
  accessNotes: str(2000),
  notes: str(2000),
}).strict();
export type Intake = z.infer<typeof intakeSchema>;

async function clientIdOf(req: Request): Promise<string> {
  const ctx = ctxOf(req);
  if (ctx.scope.role === 'CLIENT') {
    if (!ctx.scope.clientId) throw Errors.forbidden();
    return ctx.scope.clientId;
  }
  const id = qs(req.query, 'clientId');
  if (!id) throw Errors.validation({ clientId: 'required' });
  const c = await prisma.client.findFirst({ where: { AND: [clientWhere(ctx.scope), { id }] }, select: { id: true } });
  if (!c) throw Errors.notFound();
  return c.id;
}

const parseJson = <T>(raw: string | null): T | null => { if (!raw) return null; try { return JSON.parse(raw) as T; } catch { return null; } };

intakeRouter.get('/', asyncHandler(async (req, res) => {
  const clientId = await clientIdOf(req);
  const [client, lead] = await Promise.all([
    prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { companyName: true, name: true, phone: true, website: true, city: true, intake: true, intakeAt: true } }),
    prisma.lead.findFirst({ where: { clientId, paidAt: { not: null } }, orderBy: { paidAt: 'desc' }, select: { orderId: true, link: true } }),
  ]);
  const order = lead?.orderId ? await prisma.serviceOrder.findUnique({ where: { id: lead.orderId }, select: { items: true } }) : null;
  const lines = parseJson<{ name: string; nameAr: string | null; qty: number }[]>(order?.items ?? null) ?? [];
  res.json({
    intake: parseJson<Intake>(client.intake),
    intakeAt: client.intakeAt,
    // what the empty form starts with
    defaults: { companyName: client.companyName, contactName: client.name, contactPhone: client.phone ?? '', website: client.website ?? lead?.link ?? '', city: client.city ?? '' },
    services: lines.map((l) => ({ name: l.name, nameAr: l.nameAr, qty: l.qty })),
  });
}));

intakeRouter.put('/', asyncHandler(async (req, res) => {
  const ctx = ctxOf(req);
  if (ctx.scope.role !== 'CLIENT' || !ctx.scope.clientId) throw Errors.forbidden();
  const clientId = ctx.scope.clientId;
  const b = parse(intakeSchema, req.body);
  const before = await prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { intakeAt: true, website: true, city: true, accountManagerId: true, companyName: true } });
  const now = new Date();
  await prisma.client.update({
    where: { id: clientId },
    data: {
      intake: JSON.stringify(b), intakeAt: now,
      ...(!before.website && b.website ? { website: b.website } : {}),
      ...(!before.city && b.city ? { city: b.city } : {}),
    },
  });
  await audit(ctx, before.intakeAt ? 'CLIENT_INTAKE_UPDATED' : 'CLIENT_INTAKE_SENT', 'client', clientId, {}, { clientId });
  const staff = await prisma.user.findMany({ where: { status: 'ACTIVE', OR: [{ role: 'ADMIN' }, { role: 'TEAM', jobRoles: { has: 'OPERATIONS_MANAGER' } }] }, select: { id: true } });
  const to = [...new Set([...(before.accountManagerId ? [before.accountManagerId] : []), ...staff.map((u) => u.id)])];
  await notify(to, { type: before.intakeAt ? 'CLIENT_INTAKE_UPDATED' : 'CLIENT_INTAKE_SENT', entity: 'client', entityId: clientId, data: { brand: before.companyName } }, ctx.user.id);
  res.json({ ok: true, intakeAt: now });
}));
