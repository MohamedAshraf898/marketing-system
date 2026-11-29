// Accounting: expenses (incl. salaries), monthly ad budgets per client, and profit per client / per month.
// Money is staff-only: CLIENT users never reach these routes (requirePerm rejects them).
import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { EXPENSE_CATEGORIES } from '../../../shared/src/enums';
import { authenticate } from '../auth/middleware';
import { requirePerm } from '../authz/permissions';
import { prisma } from '../db';
import { ctxOf } from '../lib/context';
import { Errors } from '../lib/errors';
import { asyncHandler, idParam, pageMeta, paging, parse, qs, qsEnum } from '../lib/http';
import { audit } from '../services/audit';
import { round2 } from '../services/finance';
import { checkBudget } from '../services/meta';

export const accountingRouter = Router();
accountingRouter.use(authenticate);

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).transform((s) => new Date(`${s}T00:00:00.000Z`));
const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const monthStart = (m: string) => new Date(`${m}-01T00:00:00.000Z`);
const nextMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
const currentMonth = () => new Date().toISOString().slice(0, 7);
const monthOf = (req: { query: any }) => {
  const m = qs(req.query, 'month') ?? currentMonth();
  if (!monthStr.safeParse(m).success) throw Errors.validation({ month: 'invalid' });
  return m;
};

// ───────────────────────── expenses ─────────────────────────

const expenseInclude = { client: { select: { id: true, companyName: true } }, user: { select: { id: true, name: true } } } as const;
const expenseBody = z.object({
  date: dateOnly,
  category: z.enum(EXPENSE_CATEGORIES),
  description: z.string().trim().min(1).max(300),
  amount: z.number().positive().max(1e10),
  clientId: z.string().nullish(),
  userId: z.string().nullish(),
  vendor: z.string().trim().max(200).nullish(),
  notes: z.string().trim().max(2000).nullish(),
});

async function assertRefs(b: { clientId?: string | null; userId?: string | null }) {
  if (b.clientId && !(await prisma.client.findUnique({ where: { id: b.clientId }, select: { id: true } }))) throw Errors.validation({ clientId: 'invalid_choice' });
  if (b.userId && !(await prisma.user.findFirst({ where: { id: b.userId, role: { in: ['ADMIN', 'TEAM'] } }, select: { id: true } }))) throw Errors.validation({ userId: 'invalid_choice' });
}

accountingRouter.get(
  '/expenses',
  requirePerm('expenses.view'),
  asyncHandler(async (req, res) => {
    const p = paging(req.query, 50, 200);
    const from = qs(req.query, 'from');
    const to = qs(req.query, 'to');
    const where: Prisma.ExpenseWhereInput = {
      ...(from || to ? { date: { ...(from ? { gte: dateOnly.parse(from) } : {}), ...(to ? { lte: dateOnly.parse(to) } : {}) } } : {}),
      ...(qsEnum(req.query, 'category', EXPENSE_CATEGORIES) ? { category: qsEnum(req.query, 'category', EXPENSE_CATEGORIES) } : {}),
      ...(qs(req.query, 'clientId') ? { clientId: qs(req.query, 'clientId') } : {}),
      ...(qs(req.query, 'q') ? { OR: [{ description: { contains: qs(req.query, 'q')!, mode: 'insensitive' as const } }, { vendor: { contains: qs(req.query, 'q')!, mode: 'insensitive' as const } }] } : {}),
    };
    const [total, items, sum] = await Promise.all([
      prisma.expense.count({ where }),
      prisma.expense.findMany({ where, include: expenseInclude, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], skip: p.skip, take: p.take }),
      prisma.expense.aggregate({ where, _sum: { amount: true } }),
    ]);
    res.json({ items, meta: pageMeta(p, total), totalAmount: round2(sum._sum.amount ?? 0) });
  }),
);

accountingRouter.post(
  '/expenses',
  requirePerm('expenses.manage'),
  asyncHandler(async (req, res) => {
    const body = parse(expenseBody, req.body);
    await assertRefs(body);
    const ctx = ctxOf(req);
    const item = await prisma.expense.create({ data: { ...body, clientId: body.clientId ?? null, userId: body.userId ?? null, amount: round2(body.amount), createdById: ctx.user.id }, include: expenseInclude });
    await audit(ctx, 'EXPENSE_CREATED', 'expense', item.id, { category: item.category, amount: item.amount });
    res.status(201).json({ item });
  }),
);

accountingRouter.patch(
  '/expenses/:id',
  requirePerm('expenses.manage'),
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const body = parse(expenseBody.partial().strict(), req.body);
    await assertRefs(body);
    if (!(await prisma.expense.findUnique({ where: { id }, select: { id: true } }))) throw Errors.notFound();
    const item = await prisma.expense.update({ where: { id }, data: { ...body, ...(body.amount !== undefined ? { amount: round2(body.amount) } : {}) }, include: expenseInclude });
    await audit(ctxOf(req), 'EXPENSE_UPDATED', 'expense', id, { changes: Object.keys(body) });
    res.json({ item });
  }),
);

accountingRouter.delete(
  '/expenses/:id',
  requirePerm('expenses.manage'),
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const row = await prisma.expense.findUnique({ where: { id } });
    if (!row) throw Errors.notFound();
    await prisma.expense.delete({ where: { id } });
    await audit(ctxOf(req), 'EXPENSE_DELETED', 'expense', id, { category: row.category, amount: row.amount });
    res.json({ ok: true });
  }),
);

/** Adds one SALARY expense per team member with a monthly salary, for the given month. Safe to press twice. */
accountingRouter.post(
  '/salaries/generate',
  requirePerm('expenses.manage'),
  asyncHandler(async (req, res) => {
    const { month } = parse(z.object({ month: monthStr }).strict(), req.body);
    const start = monthStart(month);
    const people = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'TEAM'] }, status: 'ACTIVE', monthlySalary: { gt: 0 } }, select: { id: true, name: true, monthlySalary: true } });
    const existing = new Set((await prisma.expense.findMany({ where: { category: 'SALARY', date: { gte: start, lt: nextMonth(start) }, userId: { in: people.map((p) => p.id) } }, select: { userId: true } })).map((e) => e.userId));
    const ctx = ctxOf(req);
    const fresh = people.filter((p) => !existing.has(p.id));
    if (fresh.length) {
      await prisma.expense.createMany({ data: fresh.map((p) => ({ date: start, category: 'SALARY' as const, description: `Salary ${month} - ${p.name}`, amount: round2(p.monthlySalary!), userId: p.id, createdById: ctx.user.id })) });
      await audit(ctx, 'SALARIES_GENERATED', 'expense', null, { month, count: fresh.length });
    }
    res.json({ created: fresh.length, skipped: people.length - fresh.length });
  }),
);

// ───────────────────────── ad budgets ─────────────────────────

/** Every active client with its budget for the month and the real Meta ad spend so far. */
accountingRouter.get(
  '/ad-budgets',
  requirePerm('budgets.manage'),
  asyncHandler(async (req, res) => {
    const month = monthOf(req);
    const start = monthStart(month);
    const scope = req.scope!;
    const clientFilter: Prisma.ClientWhereInput = scope.role === 'ADMIN' ? {} : { id: { in: scope.visibleClientIds } };
    const [clients, budgets, spend] = await Promise.all([
      prisma.client.findMany({ where: { ...clientFilter, status: { notIn: ['ARCHIVED', 'CHURNED'] } }, select: { id: true, companyName: true }, orderBy: { companyName: 'asc' } }),
      prisma.adBudget.findMany({ where: { month: start } }),
      prisma.report.groupBy({ by: ['clientId'], where: { date: { gte: start, lt: nextMonth(start) } }, _sum: { spend: true } }),
    ]);
    const b = new Map(budgets.map((x) => [x.clientId, x]));
    const s = new Map(spend.map((x) => [x.clientId, x._sum.spend ?? 0]));
    // spend pace: how much of the month has passed
    const now = new Date();
    const end = nextMonth(start);
    const elapsed = Math.min(1, Math.max(0, (now.getTime() - start.getTime()) / (end.getTime() - start.getTime())));
    res.json({
      month,
      monthElapsed: Math.round(elapsed * 100),
      items: clients.map((c) => {
        const budget = b.get(c.id)?.amount ?? null;
        const spent = round2(s.get(c.id) ?? 0);
        return { clientId: c.id, companyName: c.companyName, budget, spent, percent: budget ? Math.round((spent / budget) * 100) : null, notes: b.get(c.id)?.notes ?? null };
      }),
    });
  }),
);

accountingRouter.put(
  '/ad-budgets/:clientId',
  requirePerm('budgets.manage'),
  asyncHandler(async (req, res) => {
    const clientId = idParam(req, 'clientId');
    const scope = req.scope!;
    if (scope.role !== 'ADMIN' && !scope.visibleClientIds.includes(clientId)) throw Errors.notFound();
    const body = parse(z.object({ month: monthStr, amount: z.number().min(0).max(1e10).nullable(), notes: z.string().trim().max(500).nullish() }).strict(), req.body);
    const month = monthStart(body.month);
    if (body.amount === null || body.amount === 0) {
      await prisma.adBudget.deleteMany({ where: { clientId, month } });
      return res.json({ item: null });
    }
    const item = await prisma.adBudget.upsert({
      where: { clientId_month: { clientId, month } },
      create: { clientId, month, amount: round2(body.amount), notes: body.notes ?? null },
      update: { amount: round2(body.amount), notes: body.notes ?? null, alertLevel: 0 },
    });
    await audit(ctxOf(req), 'AD_BUDGET_SET', 'client', clientId, { month: body.month, amount: item.amount }, { clientId });
    if (body.month === currentMonth()) await checkBudget(clientId).catch(() => undefined);
    res.json({ item });
  }),
);

// ───────────────────────── profit ─────────────────────────

const COUNTED: Prisma.InvoiceWhereInput['status'] = { notIn: ['DRAFT', 'CANCELLED'] };

/** Hourly cost of a person: monthly salary spread over their contracted hours. */
const hourlyCost = (u: { monthlySalary: number | null; weeklyCapacityHours: number }) =>
  u.monthlySalary && u.weeklyCapacityHours > 0 ? u.monthlySalary / ((u.weeklyCapacityHours * 52) / 12) : 0;

/**
 * Profit per client for one month:
 *   revenue    = invoices issued in the month (subtotal, without tax; drafts and cancelled excluded)
 *   direct     = expenses recorded against the client
 *   team cost  = tracked hours on the client x the person's hourly cost (from their monthly salary)
 *   profit     = revenue - direct - team cost
 * Agency-wide: net = all revenue - all expenses (salaries are expenses, so team cost is not counted twice).
 */
accountingRouter.get(
  '/profit',
  requirePerm('profit.view'),
  asyncHandler(async (req, res) => {
    const month = monthOf(req);
    const start = monthStart(month);
    const end = nextMonth(start);
    const [invoices, paid, expenses, time, clients] = await Promise.all([
      prisma.invoice.groupBy({ by: ['clientId'], where: { status: COUNTED, issueDate: { gte: start, lt: end } }, _sum: { amount: true } }),
      prisma.invoice.groupBy({ by: ['clientId'], where: { status: 'PAID', paidAt: { gte: start, lt: end } }, _sum: { total: true } }),
      prisma.expense.findMany({ where: { date: { gte: start, lt: end } }, select: { clientId: true, category: true, amount: true } }),
      prisma.timeEntry.findMany({ where: { clientId: { not: null }, startedAt: { gte: start, lt: end }, endedAt: { not: null } }, select: { clientId: true, durationSec: true, user: { select: { monthlySalary: true, weeklyCapacityHours: true } } } }),
      prisma.client.findMany({ select: { id: true, companyName: true, monthlyRetainer: true } }),
    ]);
    const rows = new Map<string, { revenue: number; collected: number; direct: number; teamCost: number; hours: number }>();
    const row = (id: string) => rows.get(id) ?? rows.set(id, { revenue: 0, collected: 0, direct: 0, teamCost: 0, hours: 0 }).get(id)!;
    for (const i of invoices) row(i.clientId).revenue += i._sum.amount ?? 0;
    for (const p of paid) row(p.clientId).collected += p._sum.total ?? 0;
    for (const e of expenses) if (e.clientId) row(e.clientId).direct += e.amount;
    for (const t of time) {
      const r = row(t.clientId!);
      r.hours += t.durationSec / 3600;
      r.teamCost += (t.durationSec / 3600) * hourlyCost(t.user);
    }
    const names = new Map(clients.map((c) => [c.id, c]));
    const items = [...rows.entries()]
      .map(([clientId, r]) => {
        const profit = r.revenue - r.direct - r.teamCost;
        return {
          clientId, companyName: names.get(clientId)?.companyName ?? '—',
          revenue: round2(r.revenue), collected: round2(r.collected), directCosts: round2(r.direct), teamCost: round2(r.teamCost), hours: round2(r.hours),
          profit: round2(profit), margin: r.revenue > 0 ? Math.round((profit / r.revenue) * 100) : null,
        };
      })
      .sort((a, b) => b.profit - a.profit);

    const byCategory = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, 0])) as Record<(typeof EXPENSE_CATEGORIES)[number], number>;
    for (const e of expenses) byCategory[e.category] += e.amount;
    const revenue = items.reduce((a, i) => a + i.revenue, 0);
    const totalExpenses = expenses.reduce((a, e) => a + e.amount, 0);
    res.json({
      month,
      totals: {
        revenue: round2(revenue), collected: round2(items.reduce((a, i) => a + i.collected, 0)),
        expenses: round2(totalExpenses), net: round2(revenue - totalExpenses), margin: revenue > 0 ? Math.round(((revenue - totalExpenses) / revenue) * 100) : null,
        overhead: round2(expenses.filter((e) => !e.clientId && e.category !== 'SALARY').reduce((a, e) => a + e.amount, 0)),
      },
      byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, round2(v)])),
      items,
    });
  }),
);

/** Last N months: revenue, collected, expenses, net (for the accounting chart). */
accountingRouter.get(
  '/trend',
  requirePerm('profit.view'),
  asyncHandler(async (req, res) => {
    const months = Math.min(Math.max(Number(qs(req.query, 'months') ?? 6) || 6, 1), 24);
    const now = new Date();
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
    const [inv, paid, exp] = await Promise.all([
      prisma.invoice.findMany({ where: { status: COUNTED, issueDate: { gte: first } }, select: { issueDate: true, amount: true } }),
      prisma.invoice.findMany({ where: { status: 'PAID', paidAt: { gte: first } }, select: { paidAt: true, total: true } }),
      prisma.expense.findMany({ where: { date: { gte: first } }, select: { date: true, amount: true } }),
    ]);
    const key = (d: Date) => d.toISOString().slice(0, 7);
    const out = Array.from({ length: months }, (_, i) => key(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i, 1)))).map((m) => ({ month: m, revenue: 0, collected: 0, expenses: 0, net: 0 }));
    const at = new Map(out.map((o) => [o.month, o]));
    for (const i of inv) { const o = at.get(key(i.issueDate)); if (o) o.revenue += i.amount; }
    for (const p of paid) { const o = p.paidAt && at.get(key(p.paidAt)); if (o) o.collected += p.total; }
    for (const e of exp) { const o = at.get(key(e.date)); if (o) o.expenses += e.amount; }
    res.json({ items: out.map((o) => ({ ...o, revenue: round2(o.revenue), collected: round2(o.collected), expenses: round2(o.expenses), net: round2(o.revenue - o.expenses) })) });
  }),
);
