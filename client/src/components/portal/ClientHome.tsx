import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, ClipboardCheck, Coins, Megaphone, MessagesSquare, PackageCheck, Plus, ShoppingBag, Target } from 'lucide-react';
import { useApi } from '@/api/hooks';
import { useI18n } from '@/i18n';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { StatusBadge } from '@/components/ui/Badge';
import { EmptyState, ErrorState, SkeletonCards } from '@/components/ui/Feedback';
import { ProgressBar } from '@/components/ui/Progress';
import { DAILY_PRESETS, RangePicker, useRange } from '@/components/shared/RangePicker';
import { useMoneyIn } from '@/lib/money';
import { UpcomingContentCard } from '@/pages/dashboard/widgets';

export interface ClientHomeData {
  range: { from: string; to: string; days: number };
  sales: number; salesSource: 'store' | 'ads'; spend: number; perDirham: number | null;
  weekTarget: { from: string; to: string; target: number | null; achieved: number; percent: number | null };
  work: { from: string; total: number; byType: Record<string, number>; items: Array<{ id: string; name: string; type: string; status: string; submittedAt: string }> };
  pendingApprovals: number;
  upcoming: Array<{ id: string; title: string; platform: string; contentType: string; publishDate: string | null }>;
}

function BigNumber({ icon: Icon, label, value, hint, children }: { icon: typeof Coins; label: string; value: ReactNode; hint?: string; children?: ReactNode }) {
  return (
    <Card className="flex flex-col p-5">
      <p className="flex items-center gap-2 text-[13px] font-medium text-zinc-500"><Icon className="size-4 text-brand-600" aria-hidden />{label}</p>
      <p className="mt-2 text-[28px] font-semibold leading-tight tracking-tight text-zinc-900 tabular">{value}</p>
      {hint && <p className="mt-1 text-xs text-zinc-400">{hint}</p>}
      {children}
    </Card>
  );
}

/**
 * The client's first page: four big numbers (sales, ad spend, what each 1 of ads brought, the weekly target),
 * what we delivered this week. Everything else stays in the menu.
 */
export function ClientHome({ onRequest }: { onRequest: () => void }) {
  const { t, fmt, label } = useI18n();
  const range = useRange(); // 30 days, the same default as the Meta page, so the spend matches at first glance
  const q = useApi<ClientHomeData>('/portal/home', range.params);
  const money = useMoneyIn();
  const d = q.data;
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2.5">
        {!!d?.pendingApprovals && (
          <Link to="/approvals" className="inline-flex h-11 items-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-600" data-testid="needs-approval">
            <ClipboardCheck className="size-4" aria-hidden />{t('home.needsApproval', { n: fmt.number(d.pendingApprovals) })}
          </Link>
        )}
        <Button variant="brand" icon={<Plus className="size-4" />} onClick={onRequest} className="h-11">{t('home.requestService')}</Button>
        <Link to="/chat" className="hidden h-11 items-center gap-2 rounded-xl border border-line bg-white px-4 sm:inline-flex text-sm font-semibold text-zinc-800 shadow-sm transition hover:bg-zinc-50" data-testid="message-us">
          <MessagesSquare className="size-4 text-brand-600" aria-hidden />{t('home.messageUs')}
        </Link>
        <div className="ms-auto"><RangePicker range={range} presets={DAILY_PRESETS} /></div>
      </div>
      {!d ? <SkeletonCards count={4} className="lg:grid-cols-4" /> : (
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
          <BigNumber icon={ShoppingBag} label={t('home.sales')} value={money(d.sales)} hint={d.salesSource === 'store' ? t('home.salesFromStore') : t('home.salesFromAds')} />
          <BigNumber icon={Megaphone} label={t('home.spend')} value={money(d.spend)} hint={t('home.spendHint')} />
          <BigNumber icon={Coins} label={t('home.perDirham')} value={d.perDirham === null ? '—' : money(d.perDirham, { decimals: 2 })} hint={d.perDirham === null ? t('home.perDirhamNone') : t('home.perDirhamHint')} />
          <BigNumber icon={Target} label={t('home.target')} value={d.weekTarget.target === null ? t('home.targetNone') : `${fmt.number(d.weekTarget.percent ?? 0)}%`}
            hint={d.weekTarget.target === null ? t('home.targetNoneHint') : undefined}>
            {d.weekTarget.target !== null && (
              <div className="mt-2 space-y-1.5" data-testid="week-target">
                <ProgressBar value={d.weekTarget.achieved} max={d.weekTarget.target} tone={(d.weekTarget.percent ?? 0) >= 100 ? 'green' : 'brand'} />
                <p className="text-xs text-zinc-500 tabular">{t('home.targetOf', { achieved: money(d.weekTarget.achieved), target: money(d.weekTarget.target) })}</p>
                <p className="text-[11px] text-zinc-400">{t('home.targetWeek')}</p>
              </div>
            )}
          </BigNumber>
        </div>
      )}

      {d && (
        <Card className="overflow-hidden">
          <CardHeader title={t('home.workTitle')} subtitle={t('home.workSince', { date: fmt.date(`${d.work.from}T00:00:00Z`) })}
            action={<Link to="/deliverables" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">{t('home.workAll')}<ChevronRight className="size-4 rtl:rotate-180" /></Link>} />
          {d.work.total === 0 ? <EmptyState compact icon={PackageCheck} title={t('home.workEmpty')} /> : (
            <>
              <div className="flex flex-wrap gap-2 px-5 pt-3 sm:px-6">
                {Object.entries(d.work.byType).map(([type, n]) => (
                  <span key={type} className="rounded-full bg-brand-50 px-3 py-1 text-sm font-medium text-brand-800">{fmt.number(n)} {label('deliverableType', type)}</span>
                ))}
              </div>
              <ul className="mt-3 divide-y divide-line border-t border-line">
                {d.work.items.map((x) => (
                  <li key={x.id}>
                    <Link to={`/deliverables/${x.id}`} className="flex items-center gap-3 px-5 py-3 transition hover:bg-zinc-50 sm:px-6">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-zinc-900">{x.name}</span>
                        <span className="text-xs text-zinc-500">{label('deliverableType', x.type)} · {fmt.date(x.submittedAt)}</span>
                      </span>
                      <StatusBadge group="deliverableStatus" value={x.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}
      {d && <UpcomingContentCard items={d.upcoming} />}
    </div>
  );
}
