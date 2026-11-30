import { useMemo } from 'react';
import { useI18n } from '@/i18n';

/** Money in a fixed currency (Latin digits, like the rest of the app's money), whatever the app's own currency is. */
export function useMoneyIn(currency: string | null) {
  const { locale } = useI18n();
  return useMemo(() => {
    const iso = (s: string) => (locale === 'ar' ? `⁦${s}⁩` : s);
    if (!currency) return (n: number, _o?: { compact?: boolean; decimals?: number }) => iso(new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(n));
    const make = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', ...o });
    const f0 = make({ maximumFractionDigits: 0 });
    const f2 = make({ maximumFractionDigits: 2 });
    const fc = make({ notation: 'compact', maximumFractionDigits: 1 });
    return (n: number, o?: { compact?: boolean; decimals?: number }) => iso(o?.compact ? fc.format(n) : o?.decimals !== undefined ? make({ minimumFractionDigits: o.decimals, maximumFractionDigits: o.decimals }).format(n) : (Math.abs(n) >= 1000 ? f0 : f2).format(n));
  }, [currency, locale]);
}

/** Meta ads are reported in dirhams. */
export const META_CURRENCY = 'AED';
