import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Calculator, ShoppingBag } from 'lucide-react';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { useI18n, type TKey } from '@/i18n';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonCards } from '@/components/ui/Feedback';
import { Field, Input, Select } from '@/components/ui/Form';
import { PageHeader } from '@/components/ui/PageHeader';
import { RangePicker, useRange } from '@/components/shared/RangePicker';
import { useMoneyIn } from '@/lib/money';

// catalogPortal: net profit calculator. Staff (profit.view / shopify.view) pick a client with a store; CLIENT users see their own.

const FIELDS = ['cogsPercent', 'tabbySharePercent', 'tabbyFeePercent', 'tamaraSharePercent', 'tamaraFeePercent', 'shippingPerOrder', 'otherMonthly'] as const;
type Field = (typeof FIELDS)[number];
type Inputs = Record<Field, number>;
interface ProfitResult {
  grossSales: number; refunds: number; netSales: number; orders: number; cogs: number; tabbyFees: number; tamaraFees: number; shipping: number;
  adSpend: number; otherCosts: number; netProfit: number; netMargin: number | null; profitPerOrder: number | null;
}
interface ProfitResponse {
  range: { from: string; to: string; days: number };
  store: { shopName: string | null; currency: string | null; lastSyncAt: string | null } | null;
  settings: Inputs & { updatedAt: string | null };
  result: ProfitResult; canEdit: boolean;
}

export function ProfitPage() {
  const { user, can } = useAuth();
  const { t } = useI18n();
  const isClient = user?.role === 'CLIENT';
  const staffOk = can('profit.view') || can('shopify.view');
  const list = useApi<{ items: Array<{ id: string; companyName: string }> }>(isClient || !staffOk ? null : '/profit/clients');
  const [picked, setPicked] = useState('');
  if (!user || (!isClient && !staffOk)) return <Navigate to="/" replace />;
  const clients = list.data?.items ?? [];
  const clientId = isClient ? user.clientId ?? '' : picked || clients[0]?.id || '';

  return (
    <div>
      <PageHeader title={t('profit.title')} subtitle={t('profit.subtitle')} />
      {!isClient && (
        <div className="mb-5">
          <Select value={clientId} onChange={(e) => setPicked(e.target.value)} className="sm:w-72" aria-label={t('profit.pickClient')} disabled={!clients.length}>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.companyName}</option>)}
          </Select>
        </div>
      )}
      {!isClient && list.isError ? <ErrorState onRetry={() => void list.refetch()} />
        : !isClient && list.isLoading ? <SkeletonCards count={2} className="lg:grid-cols-2" />
        : !clientId ? <EmptyState icon={ShoppingBag} title={t('profit.noStores')} />
        : <ProfitCalculator key={clientId} clientId={clientId} />}
    </div>
  );
}

function ProfitCalculator({ clientId }: { clientId: string }) {
  const { t, fmt } = useI18n();
  const range = useRange();
  const q = useApi<ProfitResponse>(`/profit/${clientId}`, range.params);
  const money = useMoneyIn();
  const [form, setForm] = useState<Record<Field, string> | null>(null);
  const d = q.data;
  useEffect(() => {
    if (d && !form) setForm(Object.fromEntries(FIELDS.map((k) => [k, String(d.settings[k])])) as Record<Field, string>);
  }, [d, form]);
  const save = useAction(
    (body: Partial<Inputs>) => api.put(`/profit/settings/${clientId}`, body),
    { success: t('profit.saved') },
  );

  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  if (q.isLoading || !d) return <SkeletonCards count={2} className="lg:grid-cols-2" />;
  if (!d.store) return <EmptyState icon={ShoppingBag} title={t('profit.noStore')} description={t('profit.noStoreHint')} />;
  const r = d.result;
  const rows: Array<[string, number, 'plus' | 'minus' | 'sub']> = [
    [t('profit.grossSales'), r.grossSales, 'plus'],
    [t('profit.refunds'), r.refunds, 'minus'],
    [t('profit.netSales'), r.netSales, 'sub'],
    [t('profit.cogs'), r.cogs, 'minus'],
    [t('profit.tabbyFees'), r.tabbyFees, 'minus'],
    [t('profit.tamaraFees'), r.tamaraFees, 'minus'],
    [t('profit.shipping'), r.shipping, 'minus'],
    [t('profit.adSpend'), r.adSpend, 'minus'],
    [t('profit.otherCosts', { days: d.range.days }), r.otherCosts, 'minus'],
  ];
  const submit = () => {
    if (!form) return;
    save.mutate(Object.fromEntries(FIELDS.map((k) => [k, Number(form[k]) || 0])) as Inputs);
  };

  return (
    <div>
      <div className="mb-5"><RangePicker range={range} /></div>
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Card className="pb-5">
          <CardHeader title={t('profit.breakdown')} subtitle={t('profit.orders', { n: fmt.number(r.orders) })} />
          <dl className="mt-3 divide-y divide-line border-t border-line">
            {rows.map(([label, value, kind]) => (
              <div key={label} className={`flex items-center justify-between px-5 py-2.5 text-sm sm:px-6 ${kind === 'sub' ? 'bg-zinc-50 font-semibold text-zinc-900' : 'text-zinc-700'}`}>
                <dt>{label}</dt>
                <dd className="tabular">{kind === 'minus' && value ? `− ${money(value)}` : money(value)}</dd>
              </div>
            ))}
            <div className="flex items-center justify-between px-5 py-3.5 sm:px-6">
              <dt className="text-[15px] font-semibold text-zinc-900">{t('profit.netProfit')}</dt>
              <dd className={`text-xl font-semibold tabular ${r.netProfit < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{money(r.netProfit)}</dd>
            </div>
          </dl>
          <div className="grid grid-cols-2 gap-3 px-5 pt-2 sm:px-6">
            <div className="rounded-xl border border-line p-3.5">
              <p className="text-[12px] font-medium text-zinc-500">{t('profit.netMargin')}</p>
              <p className="mt-1 text-lg font-semibold tabular text-zinc-900">{r.netMargin === null ? '—' : fmt.percent(r.netMargin, 1)}</p>
            </div>
            <div className="rounded-xl border border-line p-3.5">
              <p className="text-[12px] font-medium text-zinc-500">{t('profit.perOrder')}</p>
              <p className="mt-1 text-lg font-semibold tabular text-zinc-900">{r.profitPerOrder === null ? '—' : money(r.profitPerOrder, { decimals: 2 })}</p>
            </div>
          </div>
        </Card>
        <Card className="pb-5">
          <CardHeader title={t('profit.inputs')} subtitle={t('profit.inputsHint')} />
          {form && (
            <form className="grid gap-3 px-5 pt-4 sm:grid-cols-2 sm:px-6" onSubmit={(e) => { e.preventDefault(); submit(); }}>
              {FIELDS.map((k) => (
                <Field key={k} label={t(`profit.${k}` as TKey)} className={k === 'cogsPercent' || k === 'otherMonthly' ? 'sm:col-span-2' : undefined}>
                  {(id) => (
                    <Input id={id} type="number" dir="ltr" min={0} max={k.endsWith('Percent') ? 100 : undefined} step="0.01" value={form[k]} disabled={!d.canEdit}
                      onChange={(e) => setForm((f) => (f ? { ...f, [k]: e.target.value } : f))} />
                  )}
                </Field>
              ))}
              {d.canEdit && <div className="sm:col-span-2"><Button type="submit" icon={<Calculator className="size-4" />} loading={save.isPending}>{t('common.saveChanges')}</Button></div>}
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
