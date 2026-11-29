import { useState } from 'react';
import { useI18n } from '@/i18n';
import { Input } from '@/components/ui/Form';
import { Segmented } from '@/components/ui/Tabs';

type Preset = '7' | '30' | '90' | 'custom';
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/**
 * "7 / 30 / 90 days / Custom" picker. `params` goes straight into the API query: `days`, or `from` + `to` for a custom range
 * (a custom range waits until both dates are valid, and uses the last 30 days until then).
 */
export function useRange(initial: Preset = '30') {
  const [preset, setPreset] = useState<Preset>(initial);
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const valid = !!from && !!to && from <= to;
  const params = preset === 'custom' && valid ? { from, to } : { days: preset === 'custom' ? 30 : Number(preset) };
  return { preset, setPreset, from, setFrom, to, setTo, params };
}

export function RangePicker({ range }: { range: ReturnType<typeof useRange> }) {
  const { t } = useI18n();
  const { preset, setPreset, from, setFrom, to, setTo } = range;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented
        options={[...(['7', '30', '90'] as const).map((id) => ({ id: id as Preset, label: t('perf.lastDays', { n: id }) })), { id: 'custom' as Preset, label: t('range.custom') }]}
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
