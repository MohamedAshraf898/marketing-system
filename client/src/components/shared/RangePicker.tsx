import { useState } from 'react';
import { useI18n } from '@/i18n';
import { Input } from '@/components/ui/Form';
import { Segmented } from '@/components/ui/Tabs';

export type Preset = 'today' | 'yesterday' | '7' | '30' | '90' | 'custom' | 'all';
type Quick = Exclude<Preset, 'custom' | 'all'>;
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/**
 * "Today / Yesterday / 7 / 30 / 90 days / Custom" picker. `params` goes straight into the API query: `days` (+ `ago` for
 * yesterday, so the server uses its own "today" - the store's or the ad account's day), or `from` + `to` for a custom range
 * (a custom range waits until both dates are valid, and uses the last 30 days until then).
 */
export function useRange(initial: Preset = '30') {
  const [preset, setPreset] = useState<Preset>(initial);
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const valid = !!from && !!to && from <= to;
  const params: { from?: string; to?: string; days?: number; ago?: number } =
    preset === 'all' ? {} : preset === 'today' ? { days: 1 } : preset === 'yesterday' ? { days: 1, ago: 1 }
      : preset === 'custom' && valid ? { from, to } : { days: preset === 'custom' ? 30 : Number(preset) };
  // the same window as explicit dates, for endpoints that take `from` / `to` only (none for "all time")
  const dates: { from?: string; to?: string } =
    preset === 'all' ? {} : preset === 'today' ? { from: today(), to: today() } : preset === 'yesterday' ? { from: daysAgo(1), to: daysAgo(1) }
      : preset === 'custom' ? (valid ? { from, to } : { from: daysAgo(29), to: today() }) : { from: daysAgo(Number(preset) - 1), to: today() };
  return { preset, setPreset, from, setFrom, to, setTo, params, dates };
}

const QUICK_DEFAULT: Quick[] = ['7', '30', '90'];
/** Meta and Shopify: the day-to-day picks. */
export const DAILY_PRESETS: Quick[] = ['today', 'yesterday', '7', '30'];

export function RangePicker({ range, withAll, presets = QUICK_DEFAULT }: { range: ReturnType<typeof useRange>; withAll?: boolean; presets?: Quick[] }) {
  const { t } = useI18n();
  const quickLabel = (id: Quick) => (id === 'today' ? t('att.range.today') : id === 'yesterday' ? t('att.range.yesterday') : t('perf.lastDays', { n: id }));
  const { preset, setPreset, from, setFrom, to, setTo } = range;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented
        options={[...(withAll ? [{ id: 'all' as Preset, label: t('report.allTime') }] : []), ...presets.map((id) => ({ id: id as Preset, label: quickLabel(id) })), { id: 'custom' as Preset, label: t('range.custom') }]}
        value={preset} onChange={setPreset}
      />
      {preset === 'custom' && (
        <div className="flex items-center gap-2">
          <Input type="date" aria-label={t('report.from')} value={from} max={to || today()} onChange={(e) => setFrom(e.target.value)} className="w-40" />
          <span className="text-zinc-400">–</span>
          <Input type="date" aria-label={t('report.to')} value={to} min={from || undefined} max={today()} onChange={(e) => setTo(e.target.value)} className="w-40" />
        </div>
      )}
    </div>
  );
}
