import { useMemo } from 'react';
import { useI18n } from '@/i18n';

export type MoneyOpts = { compact?: boolean; decimals?: number };

/** Every amount in the app is shown with the "D" (dirham) sign, Latin digits: "D 1,250", "D 12.9K", "-D 40.50". */
export const CURRENCY_SIGN = 'D';

export function formatMoney(n: number, o?: MoneyOpts): string {
  const digits = new Intl.NumberFormat('en-US', {
    notation: o?.compact ? 'compact' : 'standard',
    maximumFractionDigits: o?.decimals ?? (o?.compact ? 1 : Math.abs(n) >= 1000 ? 0 : 2),
    minimumFractionDigits: o?.decimals ?? 0,
  }).format(Math.abs(n));
  return `${n < 0 ? '-' : ''}${CURRENCY_SIGN} ${digits}`;
}

/** Money formatter; the currency code is kept for callers but every amount uses the same "D" sign. */
export function useMoneyIn(_currency?: string | null) {
  const { locale } = useI18n();
  return useMemo(() => (n: number, o?: MoneyOpts) => {
    const s = formatMoney(n, o);
    return locale === 'ar' ? `⁦${s}⁩` : s;
  }, [locale]);
}

/** Meta ads are reported in dirhams. */
export const META_CURRENCY = 'AED';
