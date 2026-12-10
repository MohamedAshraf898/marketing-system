/** Date-only strings (YYYY-MM-DD) are stored as UTC midnight so reports group cleanly by day. */
export function parseDateOnly(s: string): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

export function endOfDayUtc(s: string): Date {
  return new Date(`${s}T23:59:59.999Z`);
}

export const isDateOnly = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export const dayKey = (d: Date): string => d.toISOString().slice(0, 10);

const DAY_MS = 86_400_000;

/**
 * Reporting window from the query: either `?from=YYYY-MM-DD&to=YYYY-MM-DD` (custom range, at most `maxDays` long,
 * `to` is capped at `today`) or `?days=N` ending today - or `ago` days before today (`?days=1&ago=1` is yesterday).
 * The previous period is the same length right before it.
 */
export function resolveRange(query: { from?: string; to?: string; days?: string; ago?: string }, today: Date, maxDays = 366): { from: Date; to: Date; days: number; prevFrom: Date } | null {
  const todayUtc = new Date(`${dayKey(today)}T00:00:00.000Z`);
  let from: Date;
  let to: Date;
  if (query.from && query.to) {
    if (!isDateOnly(query.from) || !isDateOnly(query.to)) return null;
    from = parseDateOnly(query.from);
    to = parseDateOnly(query.to);
    if (to.getTime() > todayUtc.getTime()) to = todayUtc;
    if (from.getTime() > to.getTime()) return null;
  } else {
    const n = Math.min(Math.max(Number(query.days ?? 30) || 30, 1), maxDays);
    const ago = Math.min(Math.max(Math.trunc(Number(query.ago ?? 0)) || 0, 0), maxDays);
    to = new Date(todayUtc.getTime() - ago * DAY_MS);
    from = new Date(to.getTime() - (n - 1) * DAY_MS);
  }
  const days = Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1;
  if (days > maxDays) return null;
  return { from, to, days, prevFrom: new Date(from.getTime() - days * DAY_MS) };
}

/** "17:05" -> "5:05 PM". Every time the system shows people is 12-hour with AM/PM. */
export function hm12(hm: string): string {
  const [h, m] = hm.split(':').map(Number);
  if (!Number.isFinite(h)) return hm;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
