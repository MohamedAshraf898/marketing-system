import { Link } from 'react-router-dom';
import { Activity, AlertTriangle, ArrowRight, Calculator, TrendingUp } from 'lucide-react';
import type { ReactNode } from 'react';
import { useApi } from '@/api/hooks';
import type { MetaOverview, ProfitData } from '@/api/types.phase4';
import { useAuth } from '@/auth/AuthContext';
import { META_CURRENCY, useMoneyIn } from '@/lib/money';
import { useI18n } from '@/i18n';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Feedback';

function Snapshot({ icon: Icon, title, to, loading, children }: { icon: typeof Activity; title: string; to: string; loading?: boolean; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><Icon className="size-4" /></span>
        <h3 className="font-semibold text-zinc-900">{title}</h3>
        <Link to={to} className="ms-auto inline-flex items-center gap-1 text-[13px] font-medium text-brand-600 hover:text-brand-700">{t('common.viewAll')}<ArrowRight className="size-3.5 rtl:rotate-180" /></Link>
      </div>
      <div className="mt-4">{loading ? <Skeleton className="h-16 w-full" /> : children}</div>
    </Card>
  );
}

const Stat = ({ label, value, tone }: { label: string; value: string; tone?: string }) => (
  <div className="rounded-xl bg-zinc-50 px-3 py-2">
    <p className={`text-base font-semibold tabular ${tone ?? 'text-zinc-900'}`}>{value}</p>
    <p className="text-[11px] text-zinc-500">{label}</p>
  </div>
);

export function MetaSnapshot() {
  const { t, fmt } = useI18n();
  const money = useMoneyIn(META_CURRENCY);
  const q = useApi<MetaOverview>('/meta/overview', { days: 30 });
  const d = q.data;
  return (
    <Snapshot icon={Activity} title={t('dash.meta')} to="/meta" loading={q.isLoading}>
      {!d || d.sync.linkedClients === 0 ? <p className="text-sm text-zinc-500">{t('meta.notLinked')}</p> : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t('metric.spend')} value={money(d.ads.totals.spend, { compact: true })} />
          <Stat label={t('meta.results')} value={fmt.number(d.ads.totals.conversions)} />
          <Stat label={t('metric.roas')} value={d.ads.totals.roas ? `${d.ads.totals.roas.toFixed(1)}x` : '—'} />
          <Stat label={t('meta.followers')} value={fmt.compact((d.instagram?.followers ?? 0) + (d.facebook?.followers ?? 0))} />
        </div>
      )}
    </Snapshot>
  );
}

export function AccountingSnapshot() {
  const { t, fmt } = useI18n();
  const q = useApi<ProfitData>('/accounting/profit', { month: new Date().toISOString().slice(0, 7) });
  const d = q.data?.totals;
  return (
    <Snapshot icon={Calculator} title={t('dash.accounting')} to="/accounting" loading={q.isLoading}>
      {d && (
        <div className="grid grid-cols-3 gap-2">
          <Stat label={t('acc.revenue')} value={fmt.money(d.revenue, { compact: true })} />
          <Stat label={t('acc.expenses')} value={fmt.money(d.expenses, { compact: true })} />
          <Stat label={t('acc.net')} value={fmt.money(d.net, { compact: true })} tone={d.net >= 0 ? 'text-emerald-700' : 'text-rose-600'} />
        </div>
      )}
    </Snapshot>
  );
}

interface Perf { totals: { completed: number; onTimeRate: number | null; overdue: number; needsAttention: number }; items: Array<{ user: { id: string; name: string }; flags: string[] }> }

export function PerformanceSnapshot() {
  const { t, fmt } = useI18n();
  const q = useApi<Perf>('/team-performance');
  const d = q.data;
  const flagged = (d?.items ?? []).filter((i) => i.flags.length).slice(0, 3);
  return (
    <Snapshot icon={TrendingUp} title={t('dash.performance')} to="/performance" loading={q.isLoading}>
      {d && (
        <>
          <div className="grid grid-cols-3 gap-2">
            <Stat label={t('perf.completed')} value={fmt.number(d.totals.completed)} />
            <Stat label={t('perf.onTime')} value={d.totals.onTimeRate === null ? '—' : `${d.totals.onTimeRate}%`} />
            <Stat label={t('perf.needsAttention')} value={fmt.number(d.totals.needsAttention)} tone={d.totals.needsAttention ? 'text-amber-700' : undefined} />
          </div>
          {flagged.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {flagged.map((f) => (
                <li key={f.user.id} className="flex items-center gap-2 text-[13px] text-zinc-700">
                  <AlertTriangle className="size-3.5 text-amber-600" /><span className="font-medium">{f.user.name}</span>
                  <span className="truncate text-zinc-500">{f.flags.map((x) => t(`perf.flagShort.${x}` as never)).join(' · ')}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Snapshot>
  );
}

/** The role-specific cards at the top of the home screen. */
export function RoleWidgets() {
  const { user, can } = useAuth();
  // a client's home is the simple ClientHome (one spend number there, same as the Meta page)
  if (!user || user.role === 'CLIENT') return null;
  const blocks = [
    can('performance.view') && <PerformanceSnapshot key="perf" />,
    can('meta.view') && <MetaSnapshot key="meta" />,
    can('profit.view') && <AccountingSnapshot key="acc" />,
  ].filter(Boolean);
  if (!blocks.length) return null;
  return <div className="mb-6 grid gap-5 lg:grid-cols-2 xl:grid-cols-3">{blocks}</div>;
}
