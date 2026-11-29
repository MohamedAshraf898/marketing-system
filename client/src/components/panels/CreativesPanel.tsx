import { Eye, Image as ImageIcon, MousePointerClick, ShoppingBag, Target, TrendingUp, Wallet } from 'lucide-react';
import { useApi } from '@/api/hooks';
import type { AdCreativesResponse } from '@/api/types.phase4';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonCards } from '@/components/ui/Feedback';
import { RangePicker, useRange } from '@/components/shared/RangePicker';
import { META_CURRENCY, useMoneyIn } from '@/lib/money';

const ACTIVE = new Set(['ACTIVE']);

/** Every ad (creative) of a Meta campaign with how it performs, best spenders first. */
export function CreativesPanel({ campaignId }: { campaignId: string }) {
  const { t, fmt } = useI18n();
  const range = useRange();
  const money = useMoneyIn(META_CURRENCY);
  const q = useApi<AdCreativesResponse>(`/meta/campaigns/${campaignId}/creatives`, range.params);
  const items = q.data?.items ?? [];
  const bestRoas = Math.max(0, ...items.map((a) => a.results.roas));

  return (
    <div>
      <div className="mb-5"><RangePicker range={range} /></div>
      {q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : q.isLoading ? <SkeletonCards count={3} className="lg:grid-cols-3" /> : items.length === 0 ? (
        <EmptyState icon={ImageIcon} title={t('creative.empty')} description={t('creative.emptyHint')} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((a) => {
            const r = a.results;
            const cpr = r.conversions > 0 ? r.spend / r.conversions : 0;
            const stats = [
              { icon: Wallet, label: t('metric.spend'), value: money(r.spend) },
              { icon: ShoppingBag, label: t('meta.results'), value: fmt.number(r.conversions) },
              { icon: Target, label: t('meta.costPerResult'), value: cpr ? money(cpr) : '—' },
              { icon: TrendingUp, label: t('metric.roas'), value: r.roas ? `${r.roas.toFixed(2)}x` : '—' },
              { icon: MousePointerClick, label: t('metric.clicks'), value: fmt.number(r.clicks) },
              { icon: Eye, label: t('metric.ctr'), value: `${r.ctr.toFixed(2)}%` },
            ];
            return (
              <Card key={a.id} className="overflow-hidden">
                <div className="relative aspect-[4/3] bg-zinc-100">
                  {a.image ? <img src={a.image} alt={a.name} loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
                    : <div className="flex size-full items-center justify-center text-zinc-300"><ImageIcon className="size-10" /></div>}
                  <div className="absolute start-2 top-2 flex gap-1.5">
                    <Badge tone={a.status && ACTIVE.has(a.status) ? 'green' : 'neutral'} dot={false}>{a.status && ACTIVE.has(a.status) ? t('creative.active') : t('creative.paused')}</Badge>
                    {a.format && <Badge tone="neutral" dot={false}>{a.format.replace(/_/g, ' ').toLowerCase()}</Badge>}
                  </div>
                  {bestRoas > 0 && r.roas === bestRoas && <Badge tone="violet" dot={false} className="absolute end-2 top-2">{t('creative.best')}</Badge>}
                </div>
                <div className="p-4">
                  <p className="truncate text-sm font-semibold text-zinc-900">{a.name}</p>
                  {(a.headline || a.body) && <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{a.headline ?? a.body}</p>}
                  <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2.5">
                    {stats.map((s) => (
                      <div key={s.label}>
                        <dt className="flex items-center gap-1 text-[11px] text-zinc-500"><s.icon className="size-3" />{s.label}</dt>
                        <dd className="mt-0.5 text-[13px] font-semibold tabular text-zinc-900">{s.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
