import type { Metrics } from '@/api/types';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';

/** The ten report metrics as a tile grid. All numbers come from real report rows. */
type Money = (n: number, o?: { compact?: boolean; decimals?: number }) => string;
export function MetricTiles({ m, compact, money }: { m: Metrics; compact?: boolean; money?: Money }) {
  const { t, fmt } = useI18n();
  const isClient = useAuth().user?.role === 'CLIENT';
  const $ = money ?? ((n, o) => fmt.money(n, o));
  const items: Array<[string, string]> = [
    [t('metric.spend'), $(m.spend)],
    [t('metric.reach'), fmt.compact(m.reach)],
    [t('metric.impressions'), fmt.compact(m.impressions)],
    [t('metric.clicks'), fmt.number(m.clicks)],
    [t('metric.ctr'), fmt.percent(m.ctr)],
    [t('metric.cpc'), $(m.cpc, { decimals: 2 })],
    [t('metric.cpm'), $(m.cpm, { decimals: 2 })],
    [t('metric.conversions'), fmt.number(m.conversions)],
    [t('metric.conversionValue'), $(m.conversionValue)],
    [t('metric.roas'), fmt.ratio(m.roas)],
  ];
  // clients: what was spent, what it brought and what each result cost (the return is one number, on their home page)
  const clientItems: Array<[string, string]> = [items[0], [t('meta.results'), fmt.number(m.conversions)], [t('meta.costPerResult'), m.conversions > 0 ? $(m.spend / m.conversions) : '—'], items[1]];
  return (
    <dl className={compact ? `grid grid-cols-2 gap-x-6 gap-y-4 ${isClient ? 'sm:grid-cols-4' : 'sm:grid-cols-5'}` : `grid grid-cols-2 gap-3 ${isClient ? 'sm:grid-cols-4' : 'sm:grid-cols-3 lg:grid-cols-5'}`}>
      {(isClient ? clientItems : items).map(([label, value]) => (
        <div key={label} className={compact ? '' : 'rounded-2xl border border-line bg-white p-4 shadow-card'}>
          <dt className="text-[12px] font-medium text-zinc-500">{label}</dt>
          <dd className="mt-1 text-lg font-semibold tracking-tight text-zinc-900 tabular sm:text-xl">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
