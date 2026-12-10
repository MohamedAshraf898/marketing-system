// Reporting windows: ?days=N ends today, ?days=1&ago=1 is yesterday (Meta, Shopify and portal date pickers).
import { describe, expect, it } from 'vitest';
import { dayKey, hm12, resolveRange } from '../lib/dates';

const now = new Date('2026-12-09T15:00:00.000Z');
const keys = (r: ReturnType<typeof resolveRange>) => r && { from: dayKey(r.from), to: dayKey(r.to), days: r.days, prevFrom: dayKey(r.prevFrom) };

describe('resolveRange', () => {
  it('today, yesterday, last 7 and last 30 days', () => {
    expect(keys(resolveRange({ days: '1' }, now))).toEqual({ from: '2026-12-09', to: '2026-12-09', days: 1, prevFrom: '2026-12-08' });
    expect(keys(resolveRange({ days: '1', ago: '1' }, now))).toEqual({ from: '2026-12-08', to: '2026-12-08', days: 1, prevFrom: '2026-12-07' });
    expect(keys(resolveRange({ days: '7' }, now))).toEqual({ from: '2026-12-03', to: '2026-12-09', days: 7, prevFrom: '2026-11-26' });
    expect(keys(resolveRange({ days: '30' }, now))).toMatchObject({ from: '2026-11-10', to: '2026-12-09', days: 30 });
  });
  it('a bad or negative ago is ignored', () => {
    expect(keys(resolveRange({ days: '1', ago: '-3' }, now))).toMatchObject({ from: '2026-12-09', to: '2026-12-09' });
    expect(keys(resolveRange({ days: '1', ago: 'x' }, now))).toMatchObject({ from: '2026-12-09', to: '2026-12-09' });
  });
});

describe('12-hour times', () => {
  it('shows every time with AM/PM', () => {
    expect(['00:00', '09:05', '12:00', '17:00', '18:30', '23:59'].map(hm12)).toEqual(['12:00 AM', '9:05 AM', '12:00 PM', '5:00 PM', '6:30 PM', '11:59 PM']);
  });
});
