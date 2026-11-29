import { useMemo, useState } from 'react';
import { AlertTriangle, Ban, Package, Percent, Receipt, RefreshCw, RotateCcw, ShoppingBag, ShoppingCart, TrendingUp, Wallet } from 'lucide-react';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import type { ShopifyOverview } from '@/api/types.shopify';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonCards } from '@/components/ui/Feedback';
import { Select } from '@/components/ui/Form';
import { PageHeader } from '@/components/ui/PageHeader';
import { Segmented, Tabs } from '@/components/ui/Tabs';
import { useClientOptions } from '@/components/shared/options';
import { Delta, TrendChart } from '@/components/shared/TrendChart';
import { ShopifySetup } from './ShopifySetup';

type Range = '7' | '30' | '90';

/** Store sales from each client's Shopify, filled by the sync. Staff pick a client (or all); clients see their own store. */
export function ShopifyPage() {
  const { user, can } = useAuth();
  const { t } = useI18n();
  const isClient = user?.role === 'CLIENT';
  const [tab, setTab] = useState<'results' | 'setup'>('results');
  const showSetup = !isClient && can('shopify.manage');
  return (
    <div>
      <PageHeader title={t('shopify.title')} subtitle={isClient ? t('shopify.subtitleClient') : t('shopify.subtitle')} />
      {showSetup && <Tabs className="mb-6" value={tab} onChange={setTab} tabs={[{ id: 'results', label: t('shopify.tab.results') }, { id: 'setup', label: t('shopify.tab.setup') }]} />}
      {tab === 'setup' && showSetup ? <ShopifySetup /> : <ShopifyResults onSetup={showSetup ? () => setTab('setup') : undefined} />}
    </div>
  );
}

/** Money in the store's own currency (not the app's), Latin digits like the rest of the app's money. */
function useStoreMoney(currency: string | null) {
  const { locale } = useI18n();
  return useMemo(() => {
    const iso = (s: string) => (locale === 'ar' ? `⁦${s}⁩` : s);
    if (!currency) return (n: number) => iso(new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(n));
    const f0 = new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 });
    const f2 = new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 2 });
    return (n: number) => iso((Math.abs(n) >= 1000 ? f0 : f2).format(n));
  }, [currency, locale]);
}

function ShopifyResults({ onSetup }: { onSetup?: () => void }) {
  const { user, can } = useAuth();
  const { t, fmt } = useI18n();
  const isClient = user?.role === 'CLIENT';
  const [range, setRange] = useState<Range>('30');
  const [clientId, setClientId] = useState('');
  const { clients } = useClientOptions(!isClient);
  const q = useApi<ShopifyOverview>('/shopify/overview', { days: Number(range), clientId: clientId || undefined });
  const sync = useAction(() => api.post('/shopify/sync', { clientId }), { success: t('shopify.synced') });
  const d = q.data;
  const money = useStoreMoney(d?.currency ?? null);
  const store = clientId && d?.stores.length === 1 ? d.stores[0] : null;
  const lastSync = d?.stores.map((s) => s.lastSyncAt).filter(Boolean).sort().at(-1) ?? null;
  const errors = d?.stores.filter((s) => s.hasError).length ?? 0;

  const toolbar = (
    <div className="mb-5 flex flex-wrap items-center gap-2.5">
      {!isClient && (
        <Select value={clientId} onChange={(e) => setClientId(e.target.value)} className="sm:w-64" aria-label={t('client.title')}>
          <option value="">{t('shopify.allClients')}</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.companyName}</option>)}
        </Select>
      )}
      <Segmented options={(['7', '30', '90'] as Range[]).map((id) => ({ id, label: t('perf.lastDays', { n: id }) }))} value={range} onChange={setRange} />
      <span className="ms-auto text-xs text-zinc-500">
        {lastSync ? t('shopify.lastSync', { when: fmt.relative(lastSync) }) : d?.stores.length ? t('shopify.neverSynced') : null}
        {errors > 0 && <Badge tone="amber" className="ms-2">{isClient ? t('shopify.syncProblem') : t('shopify.syncErrors', { n: errors })}</Badge>}
      </span>
      {store && can('shopify.manage') && <Button size="sm" variant="secondary" icon={<RefreshCw className="size-4" />} loading={sync.isPending} onClick={() => sync.mutate(undefined)}>{t('shopify.syncNow')}</Button>}
    </div>
  );

  if (q.isError) return <>{toolbar}<ErrorState onRetry={() => void q.refetch()} /></>;
  if (q.isLoading || !d) return <>{toolbar}<SkeletonCards count={6} className="lg:grid-cols-3" /></>;
  if (d.stores.length === 0) {
    return (
      <>
        {toolbar}
        <EmptyState icon={ShoppingBag} title={t('shopify.notConnected')} description={isClient ? t('shopify.notConnectedClient') : t('shopify.notConnectedStaff')}
          action={onSetup ? <Button onClick={onSetup}>{t('shopify.connectStore')}</Button> : undefined} />
      </>
    );
  }

  const a = d.totals;
  const p = d.previous;
  const kpis = [
    { label: t('shopify.revenue'), value: money(a.revenue), icon: Wallet, delta: <Delta now={a.revenue} before={p.revenue} /> },
    { label: t('shopify.orders'), value: fmt.number(a.orders), icon: ShoppingCart, delta: <Delta now={a.orders} before={p.orders} /> },
    { label: t('shopify.aov'), value: a.aov ? money(a.aov) : '—', icon: Receipt, delta: <Delta now={a.aov} before={p.aov} /> },
    { label: t('shopify.itemsSold'), value: fmt.number(a.itemsSold), icon: Package, delta: <Delta now={a.itemsSold} before={p.itemsSold} /> },
    { label: t('shopify.refunds'), value: money(a.refunds), icon: RotateCcw, delta: <Delta now={a.refunds} before={p.refunds} invert /> },
    { label: t('shopify.blendedRoas'), value: d.ads.blendedRoas != null ? fmt.ratio(d.ads.blendedRoas) : '—', icon: TrendingUp, hint: d.ads.metaSpend > 0 ? t('shopify.roasHint', { spend: money(d.ads.metaSpend) }) : d.ads.currencyMismatch ? t('shopify.roasCurrency') : t('shopify.noAdSpend') },
  ];

  return (
    <div>
      {toolbar}
      {d.mixedCurrencies && (
        <p className="mb-4 flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{t('shopify.mixedCurrencies')}</p>
      )}
      {!isClient && store?.error && <p className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">{store.error}</p>}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-6">
        {kpis.map((k) => (
          <Card key={k.label} className="p-4">
            <div className="flex items-center gap-2 text-xs text-zinc-500"><k.icon className="size-4 text-zinc-400" />{k.label}</div>
            <p className="mt-2 text-xl font-semibold tabular text-zinc-900">{k.value}</p>
            <div className="mt-1 min-h-4 text-[11px] text-zinc-400">
              {'delta' in k ? <>{k.delta}<span className="ms-1">{t('meta.vsPrevious')}</span></> : k.hint}
            </div>
          </Card>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-zinc-500">
        <span className="inline-flex items-center gap-1"><Wallet className="size-3.5" />{t('shopify.netRevenue')}: <b className="font-semibold tabular text-zinc-700">{money(a.netRevenue)}</b></span>
        <span className="inline-flex items-center gap-1"><Percent className="size-3.5" />{t('shopify.discounts')}: <b className="font-semibold tabular text-zinc-700">{money(a.discounts)}</b></span>
        <span className="inline-flex items-center gap-1"><Ban className="size-3.5" />{t('shopify.cancelled')}: <b className="font-semibold tabular text-zinc-700">{fmt.number(a.cancelled)}</b></span>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <CardHeader title={t('shopify.salesByDay')} className="!p-0" />
          <div className="mt-4">
            {a.orders === 0 ? <p className="py-16 text-center text-sm text-zinc-500">{t('shopify.noOrders')}</p>
              : <TrendChart data={d.series} xKey="date" series={[{ key: 'revenue', name: t('shopify.revenue') }]} format={money} height={230} />}
          </div>
        </Card>
        <Card className="overflow-hidden">
          <CardHeader title={t('shopify.topProducts')} />
          <div className="mt-3 divide-y divide-line border-t border-line">
            {d.topProducts.length === 0 && <p className="px-5 py-8 text-center text-sm text-zinc-500">{t('shopify.noOrders')}</p>}
            {d.topProducts.map((pr, i) => (
              <div key={pr.title} className="flex items-center gap-3 px-5 py-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-zinc-100 text-[11px] font-semibold text-zinc-500">{i + 1}</span>
                <p className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900">{pr.title}</p>
                <span className="text-end text-xs tabular text-zinc-500"><b className="block text-sm font-semibold text-zinc-900">{money(pr.revenue)}</b>{t('shopify.sold', { n: fmt.number(pr.quantity) })}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="mt-5 overflow-hidden">
        <CardHeader title={t('shopify.recentOrders')} />
        <div className="mt-3 overflow-x-auto border-t border-line">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="bg-zinc-50 text-xs text-zinc-500">
              <tr>
                <th className="px-5 py-2.5 text-start font-medium">{t('shopify.order')}</th>
                {!isClient && !clientId && <th className="px-3 py-2.5 text-start font-medium">{t('client.title')}</th>}
                <th className="px-3 py-2.5 text-start font-medium">{t('shopify.placed')}</th>
                <th className="px-3 py-2.5 text-start font-medium">{t('shopify.status')}</th>
                <th className="px-3 py-2.5 text-end font-medium">{t('shopify.items')}</th>
                <th className="px-5 py-2.5 text-end font-medium">{t('shopify.total')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {d.recentOrders.length === 0 && <tr><td colSpan={6} className="px-5 py-8 text-center text-zinc-500">{t('shopify.noOrders')}</td></tr>}
              {d.recentOrders.map((o) => (
                <tr key={o.id}>
                  <td className="px-5 py-2.5 font-medium text-zinc-900" dir="ltr">{o.name}</td>
                  {!isClient && !clientId && <td className="px-3 py-2.5 text-zinc-600">{o.client}</td>}
                  <td className="px-3 py-2.5 text-zinc-600">{fmt.dateTime(o.placedAt)}</td>
                  <td className="px-3 py-2.5"><OrderStatus cancelled={o.cancelled} status={o.financialStatus} /></td>
                  <td className="px-3 py-2.5 text-end tabular text-zinc-600">{fmt.number(o.items)}</td>
                  <td className={`px-5 py-2.5 text-end font-semibold tabular ${o.cancelled ? 'text-zinc-400 line-through' : 'text-zinc-900'}`}>{money(o.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

const STATUS_TONE: Record<string, 'green' | 'amber' | 'blue' | 'red' | 'neutral'> = {
  PAID: 'green', PARTIALLY_PAID: 'amber', PENDING: 'amber', AUTHORIZED: 'blue', PARTIALLY_REFUNDED: 'amber', REFUNDED: 'red', VOIDED: 'neutral', EXPIRED: 'neutral',
};

function OrderStatus({ cancelled, status }: { cancelled: boolean; status: string | null }) {
  const { t } = useI18n();
  if (cancelled) return <Badge tone="red">{t('shopify.cancelledOne')}</Badge>;
  if (!status) return <span className="text-zinc-400">—</span>;
  const key = `shopify.fin.${status}`;
  const label = t(key as never);
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{label === key ? status.toLowerCase().replace(/_/g, ' ') : label}</Badge>;
}
