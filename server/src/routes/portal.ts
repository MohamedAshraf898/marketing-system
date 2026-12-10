import { Router, type Request } from 'express';
import { z } from 'zod';
import { authenticate } from '../auth/middleware';
import { requirePermOrClient } from '../authz/permissions';
import { clientWhere, type Scope } from '../authz/scope';
import { prisma } from '../db';
import { ctxOf } from '../lib/context';
import { resolveRange } from '../lib/dates';
import { Errors } from '../lib/errors';
import { asyncHandler, idParam, parse, qs } from '../lib/http';
import { audit } from '../services/audit';
import { clientToday, PROFIT_FIELDS, profitInputsOf, profitReport, portalHome, portalOverview } from '../services/portal';

// catalogPortal: the client portal overview (store sales + social numbers) and the net profit calculator.

async function assertClientVisible(scope: Scope, clientId: string) {
  const c = await prisma.client.findFirst({ where: { AND: [clientWhere(scope), { id: clientId }] }, select: { id: true } });
  if (!c) throw Errors.notFound();
}

async function windowFor(req: Request, clientId: string) {
  const range = resolveRange({ from: qs(req.query, 'from'), to: qs(req.query, 'to'), days: qs(req.query, 'days'), ago: qs(req.query, 'ago') }, await clientToday(clientId));
  if (!range) throw Errors.validation({ from: 'invalid_range' });
  return range;
}

// ── GET /portal/overview (CLIENT users: their own company; staff: ?clientId=) ──

export const portalRouter = Router();
portalRouter.use(authenticate);

portalRouter.get(
  '/overview',
  requirePermOrClient('clients.view'),
  asyncHandler(async (req, res) => {
    const scope = req.scope!;
    const clientId = scope.role === 'CLIENT' ? scope.clientId : qs(req.query, 'clientId');
    if (!clientId) throw Errors.validation({ clientId: 'required' });
    await assertClientVisible(scope, clientId);
    res.json(await portalOverview(clientId, await windowFor(req, clientId)));
  }),
);

// ── GET /portal/home: the client's first page (CLIENT: their own company; staff: ?clientId=) ──

portalRouter.get(
  '/home',
  requirePermOrClient('clients.view'),
  asyncHandler(async (req, res) => {
    const scope = req.scope!;
    const clientId = scope.role === 'CLIENT' ? scope.clientId : qs(req.query, 'clientId');
    if (!clientId) throw Errors.validation({ clientId: 'required' });
    await assertClientVisible(scope, clientId);
    res.json(await portalHome(clientId, await windowFor(req, clientId), await clientToday(clientId)));
  }),
);

// ── /profit ──

export const profitRouter = Router();
profitRouter.use(authenticate);

const canViewProfit = (s: Scope) => s.role === 'CLIENT' || s.permissions.has('profit.view') || s.permissions.has('shopify.view');
const canEditProfit = (s: Scope) => s.role === 'CLIENT' || s.permissions.has('profit.view') || s.permissions.has('expenses.manage') || s.permissions.has('shopify.manage');

/** A CLIENT user only ever reaches their own client (anything else is "not found"); staff need the permission and the client in scope. */
async function profitClient(req: Request, edit = false): Promise<string> {
  const scope = req.scope!;
  if (!(edit ? canEditProfit(scope) : canViewProfit(scope))) throw Errors.forbidden();
  const clientId = idParam(req, 'clientId');
  if (scope.role === 'CLIENT' && clientId !== scope.clientId) throw Errors.notFound();
  await assertClientVisible(scope, clientId);
  return clientId;
}

/** Staff: clients with a Shopify store, for the calculator's client picker. */
profitRouter.get(
  '/clients',
  asyncHandler(async (req, res) => {
    const scope = req.scope!;
    if (scope.role === 'CLIENT' || !canViewProfit(scope)) throw Errors.forbidden();
    const items = await prisma.client.findMany({
      where: { AND: [clientWhere(scope), { status: { not: 'ARCHIVED' } }, { shopifyStore: { isNot: null } }] },
      orderBy: { companyName: 'asc' }, select: { id: true, companyName: true, businessModel: true }, take: 500,
    });
    res.json({ items });
  }),
);

profitRouter.get(
  '/settings/:clientId',
  asyncHandler(async (req, res) => {
    const clientId = await profitClient(req);
    const row = await prisma.profitSettings.findUnique({ where: { clientId } });
    res.json({ item: profitInputsOf(row), canEdit: canEditProfit(req.scope!) });
  }),
);

const pct = z.number().min(0).max(100);
const amount = z.number().min(0).max(1_000_000_000);
const settingsSchema = z.object({
  cogsPercent: pct, tabbySharePercent: pct, tabbyFeePercent: pct, tamaraSharePercent: pct, tamaraFeePercent: pct,
  shippingPerOrder: amount, otherMonthly: amount,
}).partial().strict()
  .refine((v) => (v.tabbySharePercent ?? 0) + (v.tamaraSharePercent ?? 0) <= 100, { path: ['tamaraSharePercent'], message: 'shares_over_100' });

profitRouter.put(
  '/settings/:clientId',
  asyncHandler(async (req, res) => {
    const clientId = await profitClient(req, true);
    const body = parse(settingsSchema, req.body ?? {});
    const data: Partial<Record<(typeof PROFIT_FIELDS)[number], number>> = {};
    for (const k of PROFIT_FIELDS) if (body[k] !== undefined) data[k] = Math.round(body[k]! * 100) / 100;
    const row = await prisma.profitSettings.upsert({ where: { clientId }, create: { clientId, ...data }, update: data });
    await audit(ctxOf(req), 'PROFIT_SETTINGS_UPDATED', 'client', clientId, data, { clientId });
    res.json({ item: profitInputsOf(row) });
  }),
);

profitRouter.get(
  '/:clientId',
  asyncHandler(async (req, res) => {
    const clientId = await profitClient(req);
    res.json({ ...(await profitReport(clientId, await windowFor(req, clientId))), canEdit: canEditProfit(req.scope!) });
  }),
);
