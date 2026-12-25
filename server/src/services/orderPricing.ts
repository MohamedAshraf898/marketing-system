// Prices of the service menu, shared by service orders (routes/catalog.ts) and lead offers (services/leadOffer.ts).
import type { ServiceItem } from '@prisma/client';
import { Errors } from '../lib/errors';
import { round2 } from './projects';

/** First payment = half the total (rounded to fils), second = whatever is left, so the two always add up to the total. */
export const splitTotal = (total: number) => {
  const deposit = round2(total / 2);
  return { deposit, balance: round2(total - deposit) };
};

export const OFFER_DAYS = 7; // how long an offer stays open when nobody chose another number of days

export type Priced = Pick<ServiceItem, 'price' | 'priceType' | 'minSpend'> & Partial<Pick<ServiceItem, 'spendIncluded' | 'overPercent' | 'outsideFee' | 'priceFrom' | 'salesShare'>>;
/** What the person who makes the order may add to a line; each one counts only on a service that has it. */
export interface LineOptions {
  adSpend?: number | null; // the client's monthly ad spend
  outside?: boolean; // the work is outside Abu Dhabi
  price?: number | null; // the project's own price (priceFrom services)
  salesShare?: number | null; // the agreed percentage of the client's sales: written on the offer, not in the total
}

/** What one unit of a menu service costs when ordered. */
export function unitPrice(i: Priced, o: LineOptions = {}): number {
  if (i.priceType === 'PERCENT_OF_SPEND') return round2((i.price / 100) * Math.max(i.minSpend ?? 0, o.adSpend ?? 0));
  const base = i.priceFrom && o.price != null ? o.price : i.price;
  const over = i.overPercent && i.spendIncluded != null ? Math.max(0, (o.adSpend ?? 0) - i.spendIncluded) * (i.overPercent / 100) : 0;
  return round2(base + over + (o.outside ? i.outsideFee ?? 0 : 0));
}

export interface Line {
  serviceId: string; name: string; nameAr: string | null; price: number; qty: number; workType: string | null; templateId: string | null;
  deliveryDays?: number | null; adSpend?: number | null; outside?: boolean; salesShare?: number | null;
}
export type LineInput = { serviceId: string; qty: number } & LineOptions;

export const parseLines = (raw: string): Line[] => {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v as Line[]) : [];
  } catch {
    return [];
  }
};

/** The order's lines and total from the menu. Prices come from the menu; an option a service does not have is left out. */
export function buildLines(menu: ServiceItem[], items: LineInput[]): { lines: Line[]; total: number } {
  const byId = new Map(menu.map((m) => [m.id, m]));
  const merged = new Map<string, LineInput>();
  for (const i of items) {
    if (!byId.has(i.serviceId)) throw Errors.validation({ items: 'unknown_service' });
    merged.set(i.serviceId, { ...i, qty: Math.min(100, (merged.get(i.serviceId)?.qty ?? 0) + i.qty) });
  }
  const lines = [...merged.values()].map((i): Line => {
    const m = byId.get(i.serviceId)!;
    const bySpend = m.priceType === 'PERCENT_OF_SPEND' || m.spendIncluded != null;
    if (bySpend && i.adSpend != null && i.adSpend < (m.minSpend ?? 0)) throw Errors.validation({ items: 'below_min_spend' });
    return {
      serviceId: m.id, name: m.name, nameAr: m.nameAr, price: unitPrice(m, i), qty: i.qty, workType: m.workType, templateId: m.templateId, deliveryDays: m.deliveryDays,
      ...(bySpend && i.adSpend != null ? { adSpend: i.adSpend } : {}),
      ...(m.outsideFee && i.outside ? { outside: true } : {}),
      ...(m.salesShare && i.salesShare != null ? { salesShare: i.salesShare } : {}),
    };
  });
  const total = round2(lines.reduce((s, l) => s + l.price * l.qty, 0));
  if (total <= 0) throw Errors.validation({ items: 'zero_total' });
  return { lines, total };
}
