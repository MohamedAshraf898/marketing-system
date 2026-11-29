import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, ListChecks, TrendingUp, Users } from 'lucide-react';
import { JOB_ROLES } from '@shared/enums';
import { useApi } from '@/api/hooks';
import { useI18n, type TKey } from '@/i18n';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { FilterBar, FilterSelect, useEnumOptions } from '@/components/ui/Filters';
import { PageHeader } from '@/components/ui/PageHeader';
import { Segmented } from '@/components/ui/Tabs';
import { StatCard } from '@/components/ui/StatCard';
import { ProgressBar } from '@/components/ui/Progress';

interface PerfRow {
  user: { id: string; name: string; avatar: string | null; jobRole: string | null; jobRoles?: string[]; jobTitle: string | null };
  completed: number; onTimeRate: number | null; open: number; overdue: number;
  hours: number; capacity: number; utilization: number | null;
  workedDays: number; lateDays: number; absentDays: number; reviews: number; changesRate: number | null; flags: string[];
}
interface PerfData {
  range: { from: string; to: string; days: number };
  totals: { people: number; completed: number; overdue: number; hours: number; lateDays: number; onTimeRate: number | null; needsAttention: number };
  items: PerfRow[];
}

const RANGES = { '7': 7, '30': 30, '90': 90 } as const;
type RangeId = keyof typeof RANGES;
const ago = (n: number) => new Date(Date.now() - (n - 1) * 86_400_000).toISOString().slice(0, 10);

/** Operations manager view: who is doing well and who needs help, from plain numbers (tasks, time, attendance, revisions). */
export function PerformancePage() {
  const { t, label, fmt } = useI18n();
  const [range, setRange] = useState<RangeId>('30');
  const [jobRole, setJobRole] = useState('');
  const [attentionOnly, setAttentionOnly] = useState(false);
  const q = useApi<PerfData>('/team-performance', { from: ago(RANGES[range]), jobRole: jobRole || undefined });
  const roleOptions = useEnumOptions('jobRole', JOB_ROLES);
  const d = q.data;
  const rows = (d?.items ?? []).filter((r) => !attentionOnly || r.flags.length > 0);
  const pct = (n: number | null) => (n === null ? '—' : `${n}%`);

  return (
    <div>
      <PageHeader title={t('perf.title')} subtitle={t('perf.subtitle')}
        actions={<Segmented options={(Object.keys(RANGES) as RangeId[]).map((id) => ({ id, label: t('perf.lastDays', { n: RANGES[id] }) }))} value={range} onChange={setRange} />} />

      {q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
            <StatCard label={t('perf.people')} value={fmt.number(d?.totals.people ?? 0)} icon={Users} loading={q.isLoading} />
            <StatCard label={t('perf.completed')} value={fmt.number(d?.totals.completed ?? 0)} icon={CheckCircle2} tone="emerald" loading={q.isLoading} />
            <StatCard label={t('perf.onTime')} value={pct(d?.totals.onTimeRate ?? null)} icon={TrendingUp} tone="brand" loading={q.isLoading} />
            <StatCard label={t('perf.overdue')} value={fmt.number(d?.totals.overdue ?? 0)} icon={ListChecks} tone="amber" loading={q.isLoading} />
            <StatCard label={t('perf.needsAttention')} value={fmt.number(d?.totals.needsAttention ?? 0)} icon={AlertTriangle} tone="amber" loading={q.isLoading} />
          </div>

          <FilterBar className="mt-6">
            <FilterSelect value={jobRole} onChange={setJobRole} allLabel={t('perf.allRoles')} options={roleOptions} />
            <label className="inline-flex items-center gap-2 text-sm text-zinc-700">
              <input type="checkbox" className="size-4 rounded border-line" checked={attentionOnly} onChange={(e) => setAttentionOnly(e.target.checked)} />
              {t('perf.onlyAttention')}
            </label>
          </FilterBar>

          {q.isLoading ? <SkeletonRows /> : rows.length === 0 ? (
            <EmptyState icon={Users} title={attentionOnly ? t('perf.allGood') : t('perf.empty')} />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {rows.map((r) => (
                <Card key={r.user.id} className={`p-5 ${r.flags.length ? 'ring-1 ring-amber-200' : ''}`}>
                  <div className="flex items-center gap-3">
                    <Avatar name={r.user.name} src={r.user.avatar} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-zinc-900">{r.user.name}</p>
                      <p className="truncate text-xs text-zinc-500">{r.user.jobRoles?.length ? r.user.jobRoles.map((j) => label('jobRole', j)).join(' · ') : r.user.jobRole ? label('jobRole', r.user.jobRole) : r.user.jobTitle ?? t('role.TEAM')}</p>
                    </div>
                    {r.flags.length === 0 ? <Badge tone="green">{t('perf.onTrack')}</Badge> : <Badge tone="amber">{t('perf.flagCount', { n: r.flags.length })}</Badge>}
                  </div>

                  <dl className="mt-4 grid grid-cols-3 gap-3 text-center">
                    <Metric label={t('perf.completed')} value={fmt.number(r.completed)} />
                    <Metric label={t('perf.onTime')} value={pct(r.onTimeRate)} warn={r.flags.includes('onTime')} />
                    <Metric label={t('perf.overdue')} value={fmt.number(r.overdue)} warn={r.flags.includes('overdue')} />
                  </dl>

                  <div className="mt-4">
                    <div className="mb-1 flex items-center justify-between text-xs text-zinc-500">
                      <span className="inline-flex items-center gap-1"><Clock className="size-3.5" />{t('perf.hours', { h: fmt.number(Math.round(r.hours)), cap: fmt.number(Math.round(r.capacity)) })}</span>
                      <span className="tabular">{pct(r.utilization)}</span>
                    </div>
                    <ProgressBar value={Math.min(r.utilization ?? 0, 100)} tone={r.flags.includes('overloaded') || r.flags.includes('underloaded') ? 'amber' : 'brand'} size="sm" />
                  </div>

                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500">
                    <span>{t('perf.daysWorked', { n: r.workedDays })}</span>
                    <span className={r.flags.includes('late') ? 'font-medium text-amber-700' : ''}>{t('perf.lateDays', { n: r.lateDays })}</span>
                    {r.absentDays > 0 && <span className={r.flags.includes('absent') ? 'font-medium text-amber-700' : ''}>{t('perf.absentDays', { n: r.absentDays })}</span>}
                    {r.reviews > 0 && <span className={r.flags.includes('revisions') ? 'font-medium text-amber-700' : ''}>{t('perf.revisions', { pct: pct(r.changesRate) })}</span>}
                  </div>

                  {r.flags.length > 0 && (
                    <ul className="mt-3 space-y-1 border-t border-line pt-3">
                      {r.flags.map((f) => (
                        <li key={f} className="flex items-start gap-1.5 text-[13px] text-amber-800">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{t(`perf.flag.${f}` as TKey)}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              ))}
            </div>
          )}
          <p className="mt-6 text-xs text-zinc-500">{t('perf.rulesNote')}</p>
        </>
      )}
    </div>
  );
}

function Metric({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className={`rounded-xl px-2 py-2 ${warn ? 'bg-amber-50' : 'bg-zinc-50'}`}>
      <dd className={`text-lg font-semibold tabular ${warn ? 'text-amber-800' : 'text-zinc-900'}`}>{value}</dd>
      <dt className="text-[11px] text-zinc-500">{label}</dt>
    </div>
  );
}
