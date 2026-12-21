// The client machine, step 3: from the diagnosis meeting to the first payment.
//   createOffer       the account manager picks the services: a service order, a deposit invoice (50%) and a Nomod link;
//                     the offer goes by email + WhatsApp (INVOICE) and the lead moves to INVOICED
//   runOfferReminders 24 hours later, still unpaid: one reminder (INVOICE_REMINDER), from the hourly cron
//   onDepositPaid     Nomod (or accounting) marked the first 50% paid: the lead is WON, the client is ONBOARDING, the
//                     invoice is PAID, a CLIENT portal account is made with a one-time "choose your password" link,
//                     the onboarding checklist + a kickoff meeting due in 48 hours are added, and the welcome (PORTAL) goes out
// The lead pays through our own link (/api/m/pay/:token), which sends them to the current Nomod checkout.
import crypto from 'node:crypto';
import type { Lead, ServiceOrder } from '@prisma/client';
import { config } from '../config';
import { prisma } from '../db';
import { createPaymentLink, nomodEnabled, NomodError } from '../integrations/nomod';
import { whatsappConfigured } from '../integrations/whatsapp';
import { ApiError, Errors } from '../lib/errors';
import { hashPassword } from '../auth/password';
import { createWithNumber } from './finance';
import { apiUrl, emailConfigured, sendStep, stopFollowUps } from './leadMachine';
import type { OfferLine } from './leadCopy';
import { notify } from './notifications';
import { createDefaultChecklist, syncOnboardingStatus } from './onboarding';
import { splitTotal, unitPrice } from './orderPricing';
import { round2 } from './projects';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
export const REMIND_AFTER = 1 * DAY;
const REMIND_UNTIL = 14 * DAY; // an offer older than this gets no reminder (the account manager follows it up)
export const SET_PASSWORD_TTL = 7 * DAY;
const INVOICE_DUE = 3 * DAY;

export const payUrl = (l: Pick<Lead, 'token'>) => `${apiUrl()}/api/m/pay/${encodeURIComponent(l.token)}`;
export const tokenHash = (token: string) => crypto.createHmac('sha256', config.sessionSecret).update(`user-token:${token}`).digest('hex');

interface Line { serviceId: string; name: string; nameAr: string | null; price: number; qty: number; workType: string | null; templateId: string | null }
const parseLines = (raw: string): Line[] => { try { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? (v as Line[]) : []; } catch { return []; } };

/** What the messages show: the order's lines in the lead's language, the total, the deposit and our pay link. */
export function offerOf(lead: Pick<Lead, 'token' | 'locale'>, order: Pick<ServiceOrder, 'items' | 'total' | 'depositLink'>) {
  const lines: OfferLine[] = parseLines(order.items).map((l) => ({
    name: `${(lead.locale === 'ar' && l.nameAr) || l.name}${l.qty > 1 ? ` × ${l.qty}` : ''}`,
    amount: round2(l.price * l.qty),
  }));
  return { lines, total: order.total, deposit: splitTotal(order.total).deposit, payUrl: order.depositLink ? payUrl(lead) : null };
}

/** Staff the lead's news goes to: its account manager, the administrators and the operations managers. */
async function leadStaff(lead: Pick<Lead, 'accountManagerId'>): Promise<string[]> {
  const staff = await prisma.user.findMany({ where: { status: 'ACTIVE', OR: [{ role: 'ADMIN' }, { role: 'TEAM', jobRoles: { has: 'OPERATIONS_MANAGER' } }] }, select: { id: true } });
  return [...new Set([...(lead.accountManagerId ? [lead.accountManagerId] : []), ...staff.map((u) => u.id)])];
}

export const OFFER_STAGES = ['NEW', 'BOOKED', 'MET', 'INVOICED', 'NO_REPLY', 'DEFERRED'] as const;

/**
 * Builds and sends the offer. A newer offer replaces an unpaid one (its order and invoice are cancelled, and its
 * messages can go again). Returns the lead and the order.
 */
export async function createOffer(actor: { id: string }, lead: Lead, items: { serviceId: string; qty: number }[], now = new Date()) {
  if (lead.paidAt || !(OFFER_STAGES as readonly string[]).includes(lead.stage)) throw Errors.conflict('INVALID_STATE', 'This lead cannot get an offer now.');
  const ids = [...new Set(items.map((i) => i.serviceId))];
  const menu = await prisma.serviceItem.findMany({ where: { id: { in: ids }, active: true } });
  const byId = new Map(menu.map((m) => [m.id, m]));
  const qty = new Map<string, number>();
  for (const i of items) {
    if (!byId.has(i.serviceId)) throw Errors.validation({ items: 'unknown_service' });
    qty.set(i.serviceId, Math.min(100, (qty.get(i.serviceId) ?? 0) + i.qty));
  }
  const lines: Line[] = ids.map((id) => {
    const m = byId.get(id)!;
    return { serviceId: m.id, name: m.name, nameAr: m.nameAr, price: unitPrice(m), qty: qty.get(id)!, workType: m.workType, templateId: m.templateId };
  });
  const total = round2(lines.reduce((s, l) => s + l.price * l.qty, 0));
  if (total <= 0) throw Errors.validation({ items: 'zero_total' });
  const { deposit } = splitTotal(total);

  // an earlier unpaid offer is replaced
  if (lead.orderId) {
    const old = await prisma.serviceOrder.updateMany({ where: { id: lead.orderId, status: 'AWAITING_DEPOSIT', depositPaidAt: null }, data: { status: 'CANCELLED' } });
    if (old.count === 0) {
      const o = await prisma.serviceOrder.findUnique({ where: { id: lead.orderId }, select: { status: true } });
      if (o && o.status !== 'CANCELLED') throw Errors.conflict('INVALID_STATE', 'The earlier offer is already paid.');
    }
    if (lead.invoiceId) await prisma.invoice.updateMany({ where: { id: lead.invoiceId, status: { not: 'PAID' } }, data: { status: 'CANCELLED' } });
    await prisma.leadMessage.deleteMany({ where: { leadId: lead.id, step: { in: ['INVOICE', 'INVOICE_REMINDER'] } } });
  }

  const order = await prisma.serviceOrder.create({
    data: { clientId: lead.clientId, createdById: actor.id, items: JSON.stringify(lines), total, notes: `Website lead offer: ${lead.brand}`, status: 'AWAITING_DEPOSIT' },
  });
  const invoice = await createWithNumber('invoice', (invoiceNumber) =>
    prisma.invoice.create({
      data: {
        clientId: lead.clientId, invoiceNumber, issueDate: now, dueDate: new Date(now.getTime() + INVOICE_DUE),
        amount: deposit, tax: 0, total: deposit, status: 'SENT', visibleToClient: true, createdById: actor.id,
        description: `First payment (50%) - order #${order.number}`, notes: `Website lead ${lead.id}`,
      },
    }),
  );

  let depositLink: string | null = null;
  if (nomodEnabled()) {
    try {
      const link = await createPaymentLink({
        title: `${lead.brand} - #${order.number}`,
        itemName: `Order #${order.number} - first payment (50%)`,
        amount: deposit,
        note: lead.brand,
        successUrl: `${payUrl(lead)}?done=1`,
        failureUrl: `${payUrl(lead)}?failed=1`,
      });
      depositLink = link.url;
      await prisma.serviceOrder.update({ where: { id: order.id }, data: { depositLink: link.url, depositRef: `nomod:${link.id}` } });
    } catch (err) {
      if (!(err instanceof NomodError)) throw err;
      console.error('[leads] nomod link failed', err.message);
      throw new ApiError(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider could not be reached. The offer was saved: try sending it again.');
    }
  }

  const updated = await prisma.lead.update({
    where: { id: lead.id },
    data: { orderId: order.id, invoiceId: invoice.id, offerSentAt: now, stage: 'INVOICED', stageChangedAt: now },
  });
  await stopFollowUps(lead.id, 'STAGE', now);
  await sendStep(updated, 'INVOICE', now, { offer: offerOf(updated, { ...order, depositLink }) });
  return { lead: updated, order: { ...order, depositLink }, invoice };
}

/** One reminder, a day after an unpaid offer (only between 10:00 and 21:00 UAE time, like the follow-ups). */
export async function runOfferReminders(now = new Date()): Promise<number> {
  const h = new Date(now.getTime() + 4 * HOUR).getUTCHours();
  if (h < 10 || h >= 21 || (!emailConfigured() && !whatsappConfigured())) return 0;
  const leads = await prisma.lead.findMany({
    where: {
      stage: 'INVOICED', paidAt: null, optedOutAt: null, orderId: { not: null },
      offerSentAt: { lte: new Date(now.getTime() - REMIND_AFTER), gte: new Date(now.getTime() - REMIND_UNTIL) },
      messages: { none: { step: 'INVOICE_REMINDER' } },
    },
    take: 200,
  });
  let sent = 0;
  for (const l of leads) {
    const order = await prisma.serviceOrder.findUnique({ where: { id: l.orderId! } });
    if (!order || order.status !== 'AWAITING_DEPOSIT') continue;
    await sendStep(l, 'INVOICE_REMINDER', now, { offer: offerOf(l, order) });
    sent++;
  }
  return sent;
}

/** A one-time "choose your password" link for a portal account (only its hash is stored). */
export async function issueSetPasswordLink(userId: string, now = new Date()): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  await prisma.userToken.updateMany({ where: { userId, purpose: 'SET_PASSWORD', usedAt: null }, data: { usedAt: now } }); // older links stop working
  await prisma.userToken.create({ data: { userId, purpose: 'SET_PASSWORD', tokenHash: tokenHash(token), expiresAt: new Date(now.getTime() + SET_PASSWORD_TTL) } });
  return `${apiUrl()}/set-password?t=${encodeURIComponent(token)}`;
}

/** The portal account for the lead: an existing one of the same company, a new one, or none when the email is someone else's. */
async function portalUserFor(lead: Lead): Promise<string | null> {
  const email = lead.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true, clientId: true } });
  if (existing) return existing.role === 'CLIENT' && existing.clientId === lead.clientId ? existing.id : null;
  const u = await prisma.user.create({
    data: {
      name: lead.name, email, role: 'CLIENT', clientId: lead.clientId, locale: lead.locale === 'ar' ? 'ar' : 'en', status: 'ACTIVE',
      passwordHash: await hashPassword(crypto.randomBytes(32).toString('base64url')), // unusable until they choose one
      trackAttendance: false,
    },
    select: { id: true },
  });
  return u.id;
}

/** Called when an order's first 50% is recorded as paid. Does nothing for orders that are not a lead's offer. */
export async function onDepositPaid(orderId: string, now = new Date()): Promise<void> {
  const lead = await prisma.lead.findUnique({ where: { orderId } });
  if (!lead) return;
  const won = await prisma.lead.updateMany({ where: { id: lead.id, paidAt: null }, data: { paidAt: now, stage: 'WON', stageChangedAt: now } });
  if (won.count === 0) return; // already handled
  try {
    if (lead.invoiceId) await prisma.invoice.updateMany({ where: { id: lead.invoiceId, status: { not: 'PAID' } }, data: { status: 'PAID', paidAt: now } });
    const client = await prisma.client.findUnique({ where: { id: lead.clientId }, select: { status: true, accountManagerId: true, clientSince: true } });
    await prisma.client.update({
      where: { id: lead.clientId },
      data: {
        ...(client && ['LEAD', 'PROSPECT'].includes(client.status) ? { status: 'ONBOARDING' } : {}),
        ...(client?.clientSince ? {} : { clientSince: now }),
        ...(!client?.accountManagerId && lead.accountManagerId ? { accountManagerId: lead.accountManagerId } : {}),
      },
    });

    // the account manager works on the new client (tasks, onboarding, portal)
    const amId = client?.accountManagerId ?? lead.accountManagerId;
    if (amId) await prisma.clientAssignment.upsert({ where: { userId_clientId: { userId: amId, clientId: lead.clientId } }, create: { userId: amId, clientId: lead.clientId }, update: {} });

    // onboarding: the default checklist, plus the kickoff meeting with the account manager within 48 hours
    await createDefaultChecklist(lead.clientId);
    const position = await prisma.onboardingItem.count({ where: { clientId: lead.clientId } });
    await prisma.onboardingItem.create({
      data: { clientId: lead.clientId, title: 'Kickoff meeting within 48 hours of payment', position, assignedToId: lead.accountManagerId, dueDate: new Date(now.getTime() + 2 * DAY) },
    });
    await syncOnboardingStatus(lead.clientId);

    const userId = await portalUserFor(lead);
    if (userId) await prisma.lead.update({ where: { id: lead.id }, data: { portalUserId: userId } });
    const portalUrl = userId ? await issueSetPasswordLink(userId, now) : null;

    await notify(await leadStaff(lead), { type: 'LEAD_PAID', entity: 'client', entityId: lead.clientId, data: { brand: lead.brand } }, '');
    await sendStep({ ...lead, paidAt: now }, 'PORTAL', now, { portalUrl });
  } catch (err) {
    console.error('[leads] after-payment step failed', (err as Error)?.message ?? 'error');
  }
}

/** Staff: sends a fresh "choose your password" link (e.g. the first one expired). */
export async function resendPortalLink(lead: Lead, now = new Date()): Promise<void> {
  if (!lead.paidAt || !lead.portalUserId) throw Errors.conflict('INVALID_STATE', 'This lead has no portal account yet.');
  const portalUrl = await issueSetPasswordLink(lead.portalUserId, now);
  await prisma.leadMessage.deleteMany({ where: { leadId: lead.id, step: 'PORTAL' } });
  await sendStep(lead, 'PORTAL', now, { portalUrl });
}
