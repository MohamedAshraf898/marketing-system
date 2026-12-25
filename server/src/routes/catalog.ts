// Owner: catalogMenu.
//   serviceItemsRouter  -> /service-items   the service menu (managed by staff with invoices.manage)
//   serviceOrdersRouter -> /service-orders  orders placed from the menu, paid 50% up front + 50% after confirmation
//   nomodRouter         -> /nomod           Nomod payment webhook (no session; signed)
//
// Order life cycle:
//   AWAITING_DEPOSIT --deposit paid (Nomod or marked by accounting)--> DEPOSIT_PAID
//   DEPOSIT_PAID --accounting confirms (creates one task per ordered item)--> CONFIRMED
//   CONFIRMED --balance paid--> BALANCE_PAID
//   AWAITING_DEPOSIT --cancel--> CANCELLED
// Without NOMOD_API_KEY payment is by bank transfer and accounting marks each half as paid with a reference.
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Prisma, ServiceOrder, ServiceOrderStatus } from '@prisma/client';
import { WORK_TYPES, type WorkType } from '../../../shared/src/workTypes';
import { authenticate } from '../auth/middleware';
import { requirePerm } from '../authz/permissions';
import { prisma } from '../db';
import { createPaymentLink, isPaidStatus, nomodEnabled, NomodError, paidChargeForLink, verifyWebhook } from '../integrations/nomod';
import { ctxOf, type Ctx } from '../lib/context';
import { ApiError, Errors } from '../lib/errors';
import { asyncHandler, idParam, pageMeta, paging, parse, qs, qsEnum } from '../lib/http';
import { audit } from '../services/audit';
import { notify, permissionRecipients } from '../services/notifications';
import { onDepositPaid } from '../services/leadOffer';
import { buildLines, OFFER_DAYS, parseLines, splitTotal, type Line } from '../services/orderPricing';
import { paymentFromOrder } from '../services/clientPayment';
import { addToWaiting, fullInOrder, tellAvailability } from '../services/serviceWaiting';
import { round2, todayUtc } from '../services/projects';
import { findClient } from './helpers';
import { createTaskFor } from './tasks';

const ORDER_STATUSES = ['AWAITING_DEPOSIT', 'DEPOSIT_PAID', 'CONFIRMED', 'BALANCE_PAID', 'CANCELLED'] as const satisfies readonly ServiceOrderStatus[];
type Part = 'deposit' | 'balance';

const canManage = (ctx: Ctx) => ctx.scope.permissions.has('invoices.manage');
const canSetAvailability = (ctx: Ctx, req: Request) => canManage(ctx) || (ctx.scope.role === 'TEAM' && req.user!.jobRoles.some((j) => j === 'ACCOUNT_MANAGER' || j === 'OPERATIONS_MANAGER'));
const appUrl = () => (process.env.APP_URL?.trim() || (process.env.CLIENT_ORIGIN ?? '').split(',')[0]?.trim() || 'http://localhost:5173').replace(/\/+$/, '');

export { splitTotal, unitPrice } from '../services/orderPricing';

// ───────────────────────── menu ─────────────────────────

export const serviceItemsRouter = Router();
serviceItemsRouter.use(authenticate);

const text = (max: number) => z.string().trim().max(max).transform((v) => (v === '' ? null : v));
export const PRICE_TYPES = ['FIXED', 'MONTHLY', 'PERCENT_OF_SPEND'] as const;

const itemFields = {
  name: z.string().trim().min(1).max(120),
  nameAr: text(120).nullish(),
  description: text(2000).nullish(),
  price: z.number().min(0).max(10_000_000),
  priceType: z.enum(PRICE_TYPES).optional(),
  minSpend: z.number().min(0).max(100_000_000).nullish(),
  spendIncluded: z.number().min(0).max(100_000_000).nullish(),
  overPercent: z.number().min(0).max(100).nullish(),
  outsideFee: z.number().min(0).max(10_000_000).nullish(),
  salesShare: z.boolean().optional(),
  priceFrom: z.boolean().optional(),
  deliveryDays: z.number().int().min(0).max(365).nullish(),
  workType: z.enum(WORK_TYPES).nullish(),
  templateId: z.string().min(1).max(64).nullish(),
  active: z.boolean().optional(),
  position: z.number().int().min(0).max(100_000).optional(),
};
const itemCreateSchema = z.object(itemFields).strict();
const itemUpdateSchema = z.object(itemFields).partial().strict();

/** A share of the ad spend is a percentage (at most 100) and needs the minimum spend. */
function assertPricing(i: { price: number; priceType: string; minSpend: number | null | undefined }) {
  if (i.priceType !== 'PERCENT_OF_SPEND') return;
  if (i.price > 100) throw Errors.validation({ price: 'too_big' });
  if (!i.minSpend) throw Errors.validation({ minSpend: 'required' });
}

async function assertTemplate(id: string | null | undefined) {
  if (id && !(await prisma.taskTemplate.findUnique({ where: { id }, select: { id: true } }))) throw Errors.validation({ templateId: 'not_found' });
}

serviceItemsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const all = canManage(ctx) && qs(req.query, 'all') === '1';
    const items = await prisma.serviceItem.findMany({ where: all ? {} : { active: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
    res.json({ items, canManage: canManage(ctx), canSetAvailability: canSetAvailability(ctx, req), paymentMode: nomodEnabled() ? 'nomod' : 'manual' });
  }),
);

/** Who is waiting for each service, oldest first. */
serviceItemsRouter.get(
  '/waiting',
  asyncHandler(async (req, res) => {
    if (!canSetAvailability(ctxOf(req), req)) throw Errors.forbidden();
    const rows = await prisma.serviceWaiting.findMany({ where: { doneAt: null }, orderBy: { createdAt: 'asc' }, take: 500, include: { client: { select: { id: true, name: true, companyName: true, phone: true } } } });
    res.json({ items: rows });
  }),
);

serviceItemsRouter.post(
  '/waiting/:id/done',
  asyncHandler(async (req, res) => {
    if (!canSetAvailability(ctxOf(req), req)) throw Errors.forbidden();
    const r = await prisma.serviceWaiting.updateMany({ where: { id: idParam(req), doneAt: null }, data: { doneAt: new Date() } });
    if (!r.count) throw Errors.notFound();
    res.json({ ok: true });
  }),
);

/** Account managers: available or full, and the delivery time the client sees before paying. */
serviceItemsRouter.patch(
  '/:id/availability',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    if (!canSetAvailability(ctx, req)) throw Errors.forbidden();
    const b = parse(z.object({ full: z.boolean().optional(), deliveryDays: z.number().int().min(0).max(365).nullish() }).strict(), req.body);
    const id = idParam(req);
    const existing = await prisma.serviceItem.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound();
    const changed = b.full !== undefined && b.full !== !!existing.fullAt;
    const item = await prisma.serviceItem.update({ where: { id }, data: { ...(changed ? { fullAt: b.full ? new Date() : null } : {}), ...(b.deliveryDays !== undefined ? { deliveryDays: b.deliveryDays } : {}) } });
    await audit(ctx, 'SERVICE_ITEM_UPDATED', 'service_item', id, { name: item.name, fields: Object.keys(b), full: !!item.fullAt });
    if (changed) await tellAvailability(item, !!item.fullAt, ctx.user.id);
    res.json({ item });
  }),
);

/** Task templates an item can point to (only the menu editor needs them). */
serviceItemsRouter.get(
  '/templates',
  requirePerm('invoices.manage'),
  asyncHandler(async (_req, res) => {
    const items = await prisma.taskTemplate.findMany({ select: { id: true, name: true, workType: true }, orderBy: { name: 'asc' }, take: 500 });
    res.json({ items });
  }),
);

serviceItemsRouter.post(
  '/',
  requirePerm('invoices.manage'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const b = parse(itemCreateSchema, req.body);
    await assertTemplate(b.templateId);
    assertPricing({ price: b.price, priceType: b.priceType ?? 'FIXED', minSpend: b.minSpend });
    const position = b.position ?? ((await prisma.serviceItem.aggregate({ _max: { position: true } }))._max.position ?? -1) + 1;
    const item = await prisma.serviceItem.create({
      data: { name: b.name, nameAr: b.nameAr ?? null, description: b.description ?? null, price: round2(b.price), priceType: b.priceType ?? 'FIXED', minSpend: b.minSpend ?? null, spendIncluded: b.spendIncluded ?? null, overPercent: b.overPercent ?? null, outsideFee: b.outsideFee ?? null, salesShare: b.salesShare ?? false, priceFrom: b.priceFrom ?? false, deliveryDays: b.deliveryDays ?? null, workType: b.workType ?? null, templateId: b.templateId ?? null, active: b.active ?? true, position },
    });
    await audit(ctx, 'SERVICE_ITEM_CREATED', 'service_item', item.id, { name: item.name, price: item.price });
    res.status(201).json({ item });
  }),
);

serviceItemsRouter.patch(
  '/:id',
  requirePerm('invoices.manage'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const id = idParam(req);
    const existing = await prisma.serviceItem.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound();
    const b = parse(itemUpdateSchema, req.body);
    await assertTemplate(b.templateId);
    assertPricing({ price: b.price ?? existing.price, priceType: b.priceType ?? existing.priceType, minSpend: b.minSpend !== undefined ? b.minSpend : existing.minSpend });
    const item = await prisma.serviceItem.update({ where: { id }, data: { ...b, ...(b.price !== undefined ? { price: round2(b.price) } : {}) } });
    await audit(ctx, 'SERVICE_ITEM_UPDATED', 'service_item', id, { name: item.name, fields: Object.keys(b) });
    res.json({ item });
  }),
);

/** Orders keep a copy of what was ordered, so deleting a menu item never changes past orders. */
serviceItemsRouter.delete(
  '/:id',
  requirePerm('invoices.manage'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const id = idParam(req);
    const item = await prisma.serviceItem.findUnique({ where: { id } });
    if (!item) throw Errors.notFound();
    await prisma.serviceItem.delete({ where: { id } });
    await audit(ctx, 'SERVICE_ITEM_DELETED', 'service_item', id, { name: item.name });
    res.status(204).end();
  }),
);

// ───────────────────────── orders ─────────────────────────

export const serviceOrdersRouter = Router();
serviceOrdersRouter.use(authenticate);

export const orderLineSchema = z.object({
  serviceId: z.string().min(1).max(64), qty: z.number().int().min(1).max(100),
  adSpend: z.number().min(0).max(100_000_000).nullish(), outside: z.boolean().optional(),
  price: z.number().min(0).max(10_000_000).nullish(), salesShare: z.number().min(0).max(100).nullish(),
}).strict();
const orderSchema = z
  .object({
    clientId: z.string().min(1).max(64).optional(),
    items: z.array(orderLineSchema).min(1).max(50),
    notes: text(2000).nullish(),
  })
  .strict();
const partSchema = z.object({ part: z.enum(['deposit', 'balance']) }).strict();
const markPaidSchema = z.object({ part: z.enum(['deposit', 'balance']), reference: z.string().trim().min(1).max(200) }).strict();

type Row = ServiceOrder;
const clientName = async (clientId: string) => (await prisma.client.findUnique({ where: { id: clientId }, select: { companyName: true } }))?.companyName ?? '';

/** Orders of the clients the caller can see (a CLIENT user: only their own company's). */
const orderWhere = (ctx: Ctx): Prisma.ServiceOrderWhereInput => {
  if (ctx.scope.role === 'ADMIN') return {};
  if (ctx.scope.role === 'CLIENT') return { clientId: ctx.scope.clientId ?? '__none__' };
  return { clientId: { in: ctx.scope.visibleClientIds } };
};

const parseIds = (raw: string | null): string[] => {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

async function dtos(rows: Row[], ctx: Ctx) {
  const userIds = [...new Set(rows.flatMap((r) => [r.createdById, r.confirmedById]).filter((x): x is string => !!x))];
  const taskIds = [...new Set(rows.flatMap((r) => parseIds(r.taskIds)))];
  const clientIds = [...new Set(rows.map((r) => r.clientId))];
  const [clients, users, tasks] = await Promise.all([
    prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, companyName: true } }),
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    taskIds.length ? prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true, status: true } }) : [],
  ]);
  const clientMap = new Map(clients.map((c) => [c.id, c]));
  const userMap = new Map(users.map((u) => [u.id, u]));
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const staff = ctx.scope.role !== 'CLIENT';
  const manage = canManage(ctx);
  const online = nomodEnabled();
  return rows.map((r) => {
    const { deposit, balance } = splitTotal(r.total);
    const depositOpen = r.status === 'AWAITING_DEPOSIT' && !r.depositPaidAt;
    const balanceOpen = r.status === 'CONFIRMED' && !r.balancePaidAt;
    return {
      id: r.id, number: r.number, clientId: r.clientId, client: clientMap.get(r.clientId) ?? { id: r.clientId, companyName: '' },
      items: parseLines(r.items).map((l) => ({ serviceId: l.serviceId, name: l.name, nameAr: l.nameAr ?? null, price: l.price, qty: l.qty, deliveryDays: l.deliveryDays ?? null, adSpend: l.adSpend ?? null, outside: !!l.outside, salesShare: l.salesShare ?? null })),
      expiresAt: r.expiresAt,
      total: r.total, deposit, balance, notes: r.notes, status: r.status,
      depositPaidAt: r.depositPaidAt, depositRef: staff ? r.depositRef : null, depositLink: depositOpen ? r.depositLink : null,
      balancePaidAt: r.balancePaidAt, balanceRef: staff ? r.balanceRef : null, balanceLink: balanceOpen ? r.balanceLink : null,
      createdBy: r.createdById ? (userMap.get(r.createdById) ?? null) : null,
      confirmedBy: r.confirmedById ? (userMap.get(r.confirmedById) ?? null) : null, confirmedAt: r.confirmedAt,
      tasks: parseIds(r.taskIds).map((id) => taskMap.get(id)).filter((t) => !!t).map((t) => ({ id: t!.id, title: t!.title, status: t!.status })),
      createdAt: r.createdAt,
      paymentMode: online ? 'nomod' : 'manual',
      permissions: {
        canPayDeposit: online && depositOpen,
        canPayBalance: online && balanceOpen,
        canMarkDepositPaid: manage && depositOpen,
        canMarkBalancePaid: manage && balanceOpen,
        canConfirm: manage && r.status === 'DEPOSIT_PAID',
        canCancel: depositOpen && (manage || r.createdById === ctx.user.id || ctx.scope.role === 'CLIENT'),
      },
    };
  });
}
const dto = async (r: Row, ctx: Ctx) => (await dtos([r], ctx))[0]!;

async function findOrder(ctx: Ctx, id: string) {
  const r = await prisma.serviceOrder.findFirst({ where: { AND: [{ id }, orderWhere(ctx)] } });
  if (!r) throw Errors.notFound();
  return r;
}
const reload = (id: string) => prisma.serviceOrder.findUniqueOrThrow({ where: { id } });
const invalidState = () => Errors.conflict('INVALID_STATE', 'This order cannot do that in its current state.');

serviceOrdersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const p = paging(req.query, 20);
    const status = qsEnum(req.query, 'status', ORDER_STATUSES);
    const clientId = qs(req.query, 'clientId');
    const where: Prisma.ServiceOrderWhereInput = { AND: [orderWhere(ctx), status ? { status } : {}, clientId ? { clientId } : {}] };
    const [total, rows, awaitingConfirmation] = await Promise.all([
      prisma.serviceOrder.count({ where }),
      prisma.serviceOrder.findMany({ where, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take }),
      canManage(ctx) ? prisma.serviceOrder.count({ where: { AND: [orderWhere(ctx), { status: 'DEPOSIT_PAID' }] } }) : Promise.resolve(null),
    ]);
    res.json({ items: await dtos(rows, ctx), ...pageMeta(p, total), awaitingConfirmation, canManage: canManage(ctx), paymentMode: nomodEnabled() ? 'nomod' : 'manual' });
  }),
);

serviceOrdersRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    res.json({ item: await dto(await findOrder(ctx, idParam(req)), ctx) });
  }),
);

/** Clients order for themselves; staff order on behalf of a client they can see. Prices come from the menu, never the body. */
serviceOrdersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const b = parse(orderSchema, req.body);
    const isClientUser = ctx.scope.role === 'CLIENT';
    let clientId: string;
    if (ctx.scope.role === 'CLIENT') {
      if (!ctx.scope.clientId) throw Errors.forbidden();
      clientId = ctx.scope.clientId;
    } else {
      if (!b.clientId) throw Errors.validation({ clientId: 'required' });
      clientId = (await findClient(ctx.scope, b.clientId)).id;
    }
    const menu = await prisma.serviceItem.findMany({ where: { id: { in: b.items.map((i) => i.serviceId) }, active: true } });
    // clients cannot set a project price or a sales share themselves
    const { lines, total } = buildLines(menu, isClientUser ? b.items.map(({ price: _p, salesShare: _s, ...i }) => i) : b.items);
    // a full service gets no order and no payment link: the client goes on its waiting list
    const full = menu.filter((m) => m.fullAt);
    if (full.length) {
      await addToWaiting(clientId, full.map((m) => m.id));
      return res.json({ waitlisted: full.map((m) => ({ id: m.id, name: m.name, nameAr: m.nameAr })) });
    }
    const order = await prisma.serviceOrder.create({
      data: { clientId, createdById: ctx.user.id, items: JSON.stringify(lines), total, notes: b.notes ?? null, status: 'AWAITING_DEPOSIT', expiresAt: isClientUser ? null : new Date(Date.now() + OFFER_DAYS * 86_400_000) },
    });
    await audit(ctx, 'SERVICE_ORDER_CREATED', 'service_order', order.id, { number: order.number, total }, { clientId });
    res.status(201).json({ item: await dto(order, ctx) });
  }),
);

const notifyPaid = async (order: Row, part: Part, actorId: string) => {
  const { deposit, balance } = splitTotal(order.total);
  await notify(
    await permissionRecipients('invoices.manage'),
    { type: part === 'deposit' ? 'SERVICE_ORDER_DEPOSIT_PAID' : 'SERVICE_ORDER_BALANCE_PAID', entity: 'service_order', entityId: order.id, data: { number: order.number, client: await clientName(order.clientId), amount: (part === 'deposit' ? deposit : balance).toFixed(2) } },
    actorId,
  );
};

/**
 * Records one half as paid (idempotent: a second confirmation of the same half changes nothing).
 * The deposit moves AWAITING_DEPOSIT -> DEPOSIT_PAID; the balance moves CONFIRMED -> BALANCE_PAID.
 */
export async function recordPaid(orderId: string, part: Part, ref: string, actor: { id: string } | null, ip: string | null): Promise<boolean> {
  const now = new Date();
  const r =
    part === 'deposit'
      ? await prisma.serviceOrder.updateMany({ where: { id: orderId, status: 'AWAITING_DEPOSIT', depositPaidAt: null }, data: { status: 'DEPOSIT_PAID', depositPaidAt: now, depositRef: ref } })
      : await prisma.serviceOrder.updateMany({ where: { id: orderId, status: 'CONFIRMED', balancePaidAt: null }, data: { status: 'BALANCE_PAID', balancePaidAt: now, balanceRef: ref } });
  if (r.count === 0) return false;
  const order = await reload(orderId);
  await audit({ user: actor, ip }, part === 'deposit' ? 'SERVICE_ORDER_DEPOSIT_PAID' : 'SERVICE_ORDER_BALANCE_PAID', 'service_order', orderId, { number: order.number, reference: ref }, { clientId: order.clientId });
  await paymentFromOrder(order.clientId, part, ref, now);
  await notifyPaid(order, part, actor?.id ?? '');
  // a website lead's offer: the lead becomes a client (portal account, onboarding, welcome message)
  if (part === 'deposit') await onDepositPaid(orderId, now);
  return true;
}

const nomodRef = (linkId: string) => `nomod:${linkId}`;
const linkIdOf = (ref: string | null) => (ref?.startsWith('nomod:') ? ref.slice(6).split(':')[0] : null);

const nomodFailed = (err: unknown) => {
  console.error('[nomod]', (err as Error).message);
  return new ApiError(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider could not be reached. Please try again.');
};

/** Creates (or reuses) the Nomod link for the half that is due now and returns its URL for a redirect. */
serviceOrdersRouter.post(
  '/:id/pay',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const { part } = parse(partSchema, req.body);
    const order = await findOrder(ctx, idParam(req));
    if (!nomodEnabled()) throw Errors.conflict('ONLINE_PAYMENT_DISABLED', 'Online payment is not available. Please pay by bank transfer.');
    const due = part === 'deposit' ? order.status === 'AWAITING_DEPOSIT' && !order.depositPaidAt : order.status === 'CONFIRMED' && !order.balancePaidAt;
    if (!due) throw invalidState();
    if (part === 'deposit') {
      if (order.expiresAt && order.expiresAt < new Date()) throw Errors.conflict('OFFER_EXPIRED', 'This offer has expired. Ask for a new one.');
      const full = await fullInOrder(order);
      if (full.length) {
        await addToWaiting(order.clientId, full.map((f) => f.id));
        throw Errors.conflict('SERVICE_FULL', 'This service is full now. You are on its waiting list and we will give you the first free time.');
      }
    }
    const existing = part === 'deposit' ? order.depositLink : order.balanceLink;
    const existingId = linkIdOf(part === 'deposit' ? order.depositRef : order.balanceRef);
    if (existing && existingId) return res.json({ url: existing });

    const { deposit, balance } = splitTotal(order.total);
    const amount = part === 'deposit' ? deposit : balance;
    const back = `${appUrl()}/orders?open=${order.id}`;
    let link;
    try {
      link = await createPaymentLink({
        title: `Order #${order.number}`,
        itemName: `Order #${order.number} - ${part === 'deposit' ? 'deposit' : 'balance'} (50%)`,
        amount,
        note: await clientName(order.clientId),
        successUrl: `${back}&paid=${part}`,
        failureUrl: `${back}&failed=${part}`,
      });
    } catch (err) {
      if (err instanceof NomodError) throw nomodFailed(err);
      throw err;
    }
    await prisma.serviceOrder.update({
      where: { id: order.id },
      data: part === 'deposit' ? { depositLink: link.url, depositRef: nomodRef(link.id) } : { balanceLink: link.url, balanceRef: nomodRef(link.id) },
    });
    await audit(ctx, 'SERVICE_ORDER_PAYMENT_LINK', 'service_order', order.id, { number: order.number, part, amount }, { clientId: order.clientId });
    res.json({ url: link.url });
  }),
);

/** Asks Nomod whether the half's link has been paid (used when the payer comes back from the checkout page). */
serviceOrdersRouter.post(
  '/:id/check',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const { part } = parse(partSchema, req.body);
    const order = await findOrder(ctx, idParam(req));
    const ref = part === 'deposit' ? order.depositRef : order.balanceRef;
    const paidAt = part === 'deposit' ? order.depositPaidAt : order.balancePaidAt;
    const linkId = linkIdOf(ref);
    if (!paidAt && linkId && nomodEnabled()) {
      let charge: string | null;
      try {
        charge = await paidChargeForLink(linkId);
      } catch (err) {
        if (err instanceof NomodError) throw nomodFailed(err);
        throw err;
      }
      if (charge) await recordPaid(order.id, part, `${nomodRef(linkId)}:${charge}`, null, ctx.ip);
    }
    res.json({ item: await dto(await reload(order.id), ctx) });
  }),
);

/** Bank transfer (or any payment made outside Nomod): accounting records it with a reference. */
serviceOrdersRouter.post(
  '/:id/mark-paid',
  requirePerm('invoices.manage'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const b = parse(markPaidSchema, req.body);
    const order = await findOrder(ctx, idParam(req));
    if (!(await recordPaid(order.id, b.part, b.reference, ctx.user, ctx.ip))) throw invalidState();
    res.json({ item: await dto(await reload(order.id), ctx) });
  }),
);

/** Accounting confirms a paid deposit: the order becomes CONFIRMED and one task per ordered line is created for the client. */
serviceOrdersRouter.post(
  '/:id/confirm',
  requirePerm('invoices.manage'),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const order = await findOrder(ctx, idParam(req));
    if (order.status !== 'DEPOSIT_PAID') throw invalidState();
    const client = await prisma.client.findUnique({ where: { id: order.clientId }, select: { onboardingStatus: true, accountManagerId: true, companyName: true } });
    if (client?.onboardingStatus !== 'COMPLETED') throw Errors.conflict('ONBOARDING_NOT_DONE', 'Finish this client\'s onboarding before adding tasks.');

    // claim the order first so two accountants pressing Confirm never create the tasks twice
    const claimed = await prisma.serviceOrder.updateMany({ where: { id: order.id, status: 'DEPOSIT_PAID' }, data: { status: 'CONFIRMED', confirmedById: ctx.user.id, confirmedAt: new Date() } });
    if (claimed.count === 0) throw invalidState();

    const taskIds: string[] = [];
    // every task lives under a client and a project: the order's tasks get a project of their own
    const project = await prisma.project.create({ data: { clientId: order.clientId, name: `Service order #${order.number}`.slice(0, 200), status: 'IN_PROGRESS', startDate: todayUtc(), createdById: ctx.user.id } });
    try {
      for (const line of parseLines(order.items)) taskIds.push(await createTaskForLine(ctx, order, line, project.id));
    } catch (err) {
      // nothing half-done: drop what was created and put the order back
      if (taskIds.length) await prisma.task.deleteMany({ where: { OR: [{ id: { in: taskIds } }, { parentId: { in: taskIds } }] } }).catch(() => undefined);
      await prisma.project.delete({ where: { id: project.id } }).catch(() => undefined);
      await prisma.serviceOrder.update({ where: { id: order.id }, data: { status: 'DEPOSIT_PAID', confirmedById: null, confirmedAt: null } });
      throw err;
    }
    // everything may already be paid (recorded on the onboarding page): then there is no second half to wait for
    await prisma.serviceOrder.update({ where: { id: order.id }, data: { taskIds: JSON.stringify(taskIds), ...(order.balancePaidAt ? { status: 'BALANCE_PAID' } : {}) } });
    await audit(ctx, 'SERVICE_ORDER_CONFIRMED', 'service_order', order.id, { number: order.number, tasks: taskIds.length }, { clientId: order.clientId });
    if (client.accountManagerId) {
      await notify([client.accountManagerId], { type: 'SERVICE_ORDER_CONFIRMED', entity: 'service_order', entityId: order.id, data: { number: order.number, client: client.companyName, tasks: taskIds.length } }, ctx.user.id);
    }
    res.json({ item: await dto(await reload(order.id), ctx) });
  }),
);

const tplJson = (raw: string | null): string[] => {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const asWorkType = (v: string | null | undefined): WorkType | null => ((WORK_TYPES as readonly string[]).includes(v ?? '') ? (v as WorkType) : null);

/** One task for an ordered line (title = item name), built from the item's task template when it has one. */
async function createTaskForLine(ctx: Ctx, order: ServiceOrder, line: Line, projectId: string): Promise<string> {
  const title = (line.qty > 1 ? `${line.name} ×${line.qty}` : line.name).slice(0, 200);
  const tpl = line.templateId ? await prisma.taskTemplate.findUnique({ where: { id: line.templateId }, include: { items: { orderBy: { position: 'asc' } } } }) : null;
  const note = `Service order #${order.number}${order.notes ? `\n\n${order.notes}` : ''}`;
  if (!tpl) {
    return createTaskFor(ctx, {
      title, description: note, priority: 'NORMAL', status: 'TODO', visibility: 'INTERNAL', projectId,
      workType: asWorkType(line.workType), units: line.qty,
    });
  }
  const start = todayUtc();
  const lastOffset = Math.max(0, ...tpl.items.map((i) => i.dueOffsetDays ?? 0));
  const parentId = await createTaskFor(ctx, {
    title, description: [tpl.taskDescription, note].filter(Boolean).join('\n\n').slice(0, 5000), priority: tpl.priority, status: 'TODO', visibility: 'INTERNAL',
    projectId, startDate: start, dueDate: lastOffset ? new Date(start.getTime() + lastOffset * 86_400_000) : null,
    estimatedHours: tpl.estimatedHours, tags: tplJson(tpl.tags).slice(0, 20),
    workType: asWorkType(line.workType) ?? asWorkType(tpl.workType), units: round2((tpl.units ?? 1) * line.qty),
  });
  const checklist = tplJson(tpl.checklist);
  if (checklist.length) await prisma.taskChecklistItem.createMany({ data: checklist.map((text, position) => ({ taskId: parentId, text, position })) });
  for (const item of tpl.items) {
    await createTaskFor(ctx, {
      title: item.title, description: item.description, priority: tpl.priority, status: 'TODO', visibility: 'INTERNAL', parentId,
      startDate: start, dueDate: item.dueOffsetDays !== null ? new Date(start.getTime() + item.dueOffsetDays * 86_400_000) : null,
      estimatedHours: item.estimatedHours,
    });
  }
  return parentId;
}

/** Only an order nothing was paid for can be cancelled (by accounting, whoever placed it, or the client). */
serviceOrdersRouter.post(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const order = await findOrder(ctx, idParam(req));
    const [d] = await dtos([order], ctx);
    if (!d!.permissions.canCancel) throw order.status === 'AWAITING_DEPOSIT' ? Errors.forbidden() : invalidState();
    const r = await prisma.serviceOrder.updateMany({ where: { id: order.id, status: 'AWAITING_DEPOSIT', depositPaidAt: null }, data: { status: 'CANCELLED' } });
    if (r.count === 0) throw invalidState();
    await audit(ctx, 'SERVICE_ORDER_CANCELLED', 'service_order', order.id, { number: order.number }, { clientId: order.clientId });
    res.json({ item: await dto(await reload(order.id), ctx) });
  }),
);

// ───────────────────────── Nomod webhook ─────────────────────────

export const nomodRouter = Router();

/** Nomod charge events. Signature-checked; a completed charge of one of our links marks that half as paid. */
nomodRouter.post(
  '/webhook',
  asyncHandler(async (req: Request, res) => {
    const raw = (req as { rawBody?: string }).rawBody;
    const ok = raw !== undefined && (await verifyWebhook({ id: req.get('svix-id'), timestamp: req.get('svix-timestamp'), signature: req.get('svix-signature') }, raw));
    if (!ok) return res.status(400).json({ error: { code: 'INVALID_SIGNATURE', message: 'Invalid signature.' } });
    const body = req.body as { type?: string; object_id?: string; data?: { id?: string; status?: string; link?: { id?: string } | null } };
    const linkId = body.data?.link?.id;
    const completed = body.type === 'charge.completed' || isPaidStatus(body.data?.status);
    if (completed && linkId) {
      const ref = nomodRef(linkId);
      const order = await prisma.serviceOrder.findFirst({ where: { OR: [{ depositRef: ref }, { balanceRef: ref }] }, select: { id: true, depositRef: true } });
      if (order) {
        const part: Part = order.depositRef === ref ? 'deposit' : 'balance';
        await recordPaid(order.id, part, `${ref}:${body.object_id ?? body.data?.id ?? ''}`, null, null);
      }
    }
    res.json({ received: true });
  }),
);
