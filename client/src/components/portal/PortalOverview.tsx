import { BarChart3 } from 'lucide-react';
import { useApi } from '@/api/hooks';
import type { BusinessModel } from '@/api/types';
import { useI18n, type TKey } from '@/i18n';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonCards } from '@/components/ui/Feedback';
import { RangePicker, useRange } from '@/components/shared/RangePicker';
import { Delta, TrendChart } from '@/components/shared/TrendChart';
import { useMoneyIn } from '@/lib/money';

// catalogPortal: what a CLIENT user sees on their dashboard (store sales + numbers picked by their business model).
// Staff see the same block on the client page as a "Portal preview".

export const BUSINESS_MODELS: BusinessModel[] = ['ECOMMERCE', 'LEADS', 'AWARENESS'];

type KpiFormat = 'money' | 'number' | 'ratio' | 'percent';
interface Kpi { key: string; value: number | null; previous: number | null; format: KpiFormat; invert?: boolean }
export interface PortalOverviewData {
  range: { from: string; to: string; days: number };
  businessModel: BusinessModel | null; model: BusinessModel;
  shopify: null | {
    shopName: string | null; currency: string | null; lastSyncAt: string | null;
    totals: { sales: number; orders: number; aov: number; refunds: number }; previous: { sales: number; orders: number; aov: number };
    series: Array<{ date: string; sales: number; orders: number }>;
  };
  social: { hasAds: boolean; hasSocial: boolean; followers: number | null; kpis: Kpi[] };
}

export function PortalOverview({ clientId, title }: { clientId?: string; title?: string }) {
  const { t, fmt } = useI18n();
  const range = useRange();
  const q = useApi<PortalOverviewData>('/portal/overview', { ...range.params, clientId });
  const money = useMoneyIn();
  const d = q.data;
  const show = (k: Kpi, v: number | null) =>
    v === null ? '—' : k.format === 'money' ? money(v, { decimals: k.key === 'costPerLead' ? 2 : undefined }) : k.format === 'ratio' ? fmt.ratio(v) : k.format === 'percent' ? fmt.percent(v) : fmt.number(v);

  return (
    <section className="mt-6" aria-label={title ?? t('portal.social')}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
        {title ? <h2 className="text-[15px] font-semibold text-zinc-900">{title}</h2> : <span />}
        <RangePicker range={range} />
      </div>
      {q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : q.isLoading || !d ? <SkeletonCards count={2} className="lg:grid-cols-2" /> : (
        <div className="grid gap-4">
          {d.shopify && (
            <Card className="pb-5">
              <CardHeader title={t('portal.storeSales')} subtitle={d.shopify.shopName ?? t('portal.storeSalesHint')} />
              <dl className="grid grid-cols-3 gap-3 px-5 pt-4 sm:px-6">
                {([['portal.sales', money(d.shopify.totals.sales), d.shopify.totals.sales, d.shopify.previous.sales],
                  ['portal.orders', fmt.number(d.shopify.totals.orders), d.shopify.totals.orders, d.shopify.previous.orders],
                  ['portal.aov', money(d.shopify.totals.aov), d.shopify.totals.aov, d.shopify.previous.aov]] as Array<[TKey, string, number, number]>).map(([label, value, now, before]) => (
                  <div key={label}>
                    <dt className="text-[12px] font-medium text-zinc-500">{t(label)}</dt>
                    <dd className="mt-1 flex items-baseline gap-2 text-lg font-semibold tracking-tight text-zinc-900 tabular sm:text-xl">{value}<Delta now={now} before={before} /></dd>
                  </div>
                ))}
              </dl>
              <div className="mt-4 px-3 sm:px-4">
                <TrendChart data={d.shopify.series} xKey="date" series={[{ key: 'sales', name: t('portal.sales') }]} format={(n) => money(n)} height={220} />
              </div>
            </Card>
          )}
          <Card className="pb-5">
            <CardHeader title={t('portal.social')} subtitle={t('portal.socialHint', { model: t(`portal.model.${d.model}` as TKey) })}
              action={d.social.followers !== null ? <span className="text-xs text-zinc-500">{t('portal.followersNow', { n: fmt.number(d.social.followers) })}</span> : undefined} />
            {d.social.kpis.length === 0 ? <EmptyState compact icon={BarChart3} title={t('portal.noData')} /> : (
              <dl className="grid grid-cols-2 gap-3 px-5 pt-4 sm:grid-cols-3 sm:px-6 lg:grid-cols-5">
                {d.social.kpis.map((k) => (
                  <div key={k.key} className="rounded-xl border border-line p-3.5">
                    <dt className="text-[12px] font-medium text-zinc-500">{t(`portal.kpi.${k.key}` as TKey)}</dt>
                    <dd className="mt-1 text-lg font-semibold tracking-tight text-zinc-900 tabular">{show(k, k.value)}</dd>
                    {k.value !== null && k.previous !== null && <div className="mt-0.5" title={t('portal.vsPrevious')}><Delta now={k.value} before={k.previous} invert={k.invert} /></div>}
                  </div>
                ))}
              </dl>
            )}
          </Card>
        </div>
      )}
    </section>
  );
}
