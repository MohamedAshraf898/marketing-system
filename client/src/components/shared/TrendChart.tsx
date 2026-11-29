import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useI18n } from '@/i18n';
import { SERIES } from './Charts';

export interface TrendSeries { key: string; name: string; color?: string }

/** Small chart for any row shape: one or more series over a date / month axis. Stays LTR in Arabic like the other charts. */
export function TrendChart<T extends object>({ data, xKey, series, kind = 'area', format, height = 200, xFormat }: {
  data: T[]; xKey: keyof T & string; series: TrendSeries[]; kind?: 'area' | 'bar'; format: (n: number) => string; height?: number; xFormat?: (v: string) => string;
}) {
  const { fmt } = useI18n();
  const palette = [SERIES.blue, SERIES.aqua, SERIES.orange, SERIES.violet];
  const color = (i: number) => series[i].color ?? palette[i % palette.length];
  const tickX = xFormat ?? ((d: string) => fmt.date(d).replace(/,?\s?\d{4}/, ''));
  const tip = ({ active, payload, label }: { active?: boolean; payload?: Array<{ value: number; name: string; color: string }>; label?: string }) =>
    active && payload?.length ? (
      <div className="rounded-xl border border-line bg-white px-3 py-2 text-xs shadow-[var(--shadow-pop)]">
        <p className="font-medium text-zinc-500">{label ? tickX(label) : ''}</p>
        {payload.map((p) => (
          <p key={p.name} className="mt-0.5 flex items-center gap-1.5 tabular text-zinc-900">
            <span className="size-2 rounded-full" style={{ background: p.color }} />
            <span className="font-semibold">{format(p.value)}</span> <span className="text-zinc-500">{p.name}</span>
          </p>
        ))}
      </div>
    ) : null;
  const axes = (
    <>
      <CartesianGrid stroke="#ececE6" vertical={false} />
      <XAxis dataKey={xKey as never} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#71717a' }} tickFormatter={tickX} minTickGap={24} />
      <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#71717a' }} width={48} tickFormatter={(v: number) => fmt.compact(v)} />
      <Tooltip cursor={{ stroke: '#d4d4cf', fill: 'rgba(0,0,0,0.03)' }} content={tip as never} />
    </>
  );
  return (
    <div dir="ltr" style={{ height }} role="img" aria-label={series.map((s) => s.name).join(', ')}>
      <ResponsiveContainer width="100%" height="100%">
        {kind === 'bar' ? (
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            {axes}
            {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={color(i)} radius={[4, 4, 0, 0]} maxBarSize={22} />)}
          </BarChart>
        ) : (
          <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs>
              {series.map((s, i) => (
                <linearGradient key={s.key} id={`tc-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color(i)} stopOpacity={0.22} /><stop offset="100%" stopColor={color(i)} stopOpacity={0.02} />
                </linearGradient>
              ))}
            </defs>
            {axes}
            {series.map((s, i) => <Area key={s.key} dataKey={s.key} name={s.name} stroke={color(i)} strokeWidth={2} fill={`url(#tc-${s.key})`} activeDot={{ r: 4, stroke: '#fff', strokeWidth: 2 }} />)}
          </AreaChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

/** "+12%" / "-4%" against the previous period, coloured; nothing when there is no previous value. */
export function Delta({ now, before, invert }: { now: number; before: number; invert?: boolean }) {
  if (!before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  if (!Number.isFinite(pct) || pct === 0) return <span className="text-xs text-zinc-400">0%</span>;
  const good = invert ? pct < 0 : pct > 0;
  return <span dir="ltr" className={`text-xs font-medium tabular ${good ? 'text-emerald-600' : 'text-rose-600'}`}>{pct > 0 ? '+' : ''}{pct}%</span>;
}
