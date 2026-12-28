// Owner: catalogMenu. /menu - the service menu: clients (and staff on behalf of a client) order from it;
// staff with invoices.manage also edit it ("Manage menu" tab).
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Minus, Pencil, Plus, ShoppingCart, Trash2, UtensilsCrossed } from 'lucide-react';
import { WORK_TYPES } from '@shared/workTypes';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/Form';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { OrdersPage } from './OrdersPage';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import { useClientOptions } from '@/components/shared/options';
import { AvailabilityTab } from './AvailabilityTab';
import { belowMinimum, LineOptionsFields, optionsBody, type LineOptions } from './lineOptions';

export const PRICE_TYPES = ['FIXED', 'MONTHLY', 'PERCENT_OF_SPEND'] as const;
export type PriceType = (typeof PRICE_TYPES)[number];
export interface ServicePricing { price: number; priceType: PriceType | string; minSpend: number | null; deliveryDays: number | null; spendIncluded?: number | null; overPercent?: number | null; outsideFee?: number | null; priceFrom?: boolean; salesShare?: boolean }
export interface ServiceItem extends ServicePricing {
  id: string; name: string; nameAr: string | null; description: string | null;
  workType: string | null; templateId: string | null; active: boolean; position: number; fullAt?: string | null;
}

/** What one unit costs when ordered (same as the server, services/orderPricing.ts). */
export function unitPrice(i: ServicePricing, o: { adSpend?: number | null; outside?: boolean; price?: number | null } = {}) {
  const r = (n: number) => Math.round(n * 100) / 100;
  if (i.priceType === 'PERCENT_OF_SPEND') return r((i.price / 100) * Math.max(i.minSpend ?? 0, o.adSpend ?? 0));
  const over = i.overPercent && i.spendIncluded != null ? Math.max(0, (o.adSpend ?? 0) - i.spendIncluded) * (i.overPercent / 100) : 0;
  return r((i.priceFrom && o.price != null ? o.price : i.price) + over + (o.outside ? i.outsideFee ?? 0 : 0));
}

/** "750 D", "2,000 D / month", "20% of ad spend" + its minimum, and the delivery time. */
export function useServicePricing() {
  const { t, fmt } = useI18n();
  return {
    price: (i: ServicePricing) =>
      i.priceFrom ? t('svc.from', { price: fmt.money(i.price) }) : i.priceType === 'MONTHLY' ? t('svc.perMonth', { price: fmt.money(i.price) })
        : i.priceType === 'PERCENT_OF_SPEND' ? t('svc.percentOfSpend', { pct: fmt.number(i.price) })
          : fmt.money(i.price),
    note: (i: ServicePricing) => ([
      i.minSpend ? t('svc.minSpend', { amount: fmt.money(i.minSpend) }) : null,
      i.overPercent && i.spendIncluded != null ? t('svc.over', { pct: fmt.number(i.overPercent), amount: fmt.money(i.spendIncluded) }) : null,
      i.outsideFee ? t('svc.outside', { amount: fmt.money(i.outsideFee) }) : null,
      i.salesShare ? t('svc.plusShare') : null,
    ].filter(Boolean).join(' · ') || null),
    delivery: (i: ServicePricing) => (i.deliveryDays ? t('svc.deliveryDays', { n: fmt.number(i.deliveryDays) }) : i.priceType === 'MONTHLY' ? t('svc.deliveryMonthly') : null),
  };
}
interface MenuResponse { items: ServiceItem[]; canManage: boolean; canSetAvailability: boolean; paymentMode: 'nomod' | 'manual' }

/** 50% now, the rest later (same rounding as the server). */
export const splitTotal = (total: number) => {
  const deposit = Math.round((total / 2) * 100) / 100;
  return { deposit, balance: Math.round((total - deposit) * 100) / 100 };
};

export const useItemName = () => {
  const { locale } = useI18n();
  return (i: { name: string; nameAr: string | null }) => (locale === 'ar' && i.nameAr ? i.nameAr : i.name);
};

function OrderTab({ items }: { items: ServiceItem[] }) {
  const { t, fmt } = useI18n();
  const { user } = useAuth();
  const navigate = useNavigate();
  const nameOf = useItemName();
  const isClient = user?.role === 'CLIENT';
  const { clients } = useClientOptions(!isClient);
  const [clientId, setClientId] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState('');
  const [opts, setOpts] = useState<Record<string, LineOptions>>({});
  const toast = useToast();
  const priceOf = (i: ServiceItem) => unitPrice(i, optionsBody(i, opts[i.id], !isClient));
  const pricing = useServicePricing();
  const lines = items.filter((i) => cart[i.id]);
  const total = Math.round(lines.reduce((s, i) => s + priceOf(i) * cart[i.id]!, 0) * 100) / 100;
  const { deposit, balance } = splitTotal(total);
  const setQty = (id: string, q: number) => setCart((c) => { const n = { ...c }; if (q <= 0) delete n[id]; else n[id] = Math.min(100, q); return n; });
  const place = useAction(
    () => api.post<{ item?: { id: string }; waitlisted?: { name: string; nameAr: string | null }[] }>('/service-orders', { ...(isClient ? {} : { clientId }), items: lines.map((i) => ({ serviceId: i.id, qty: cart[i.id], ...optionsBody(i, opts[i.id], !isClient) })), notes: notes.trim() || null }),
    { onSuccess: (r) => {
      if (r.item) { toast.success(t('svc.placed')); navigate(`/orders?open=${r.item.id}`); }
      else { toast.success(t('svc.waitlisted', { names: (r.waitlisted ?? []).map(nameOf).join('، ') })); setCart({}); }
    } },
  );

  if (!items.length) return <Card><EmptyState icon={UtensilsCrossed} title={t('svc.menuEmpty')} /></Card>;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <div className="grid content-start gap-4 sm:grid-cols-2">
        {items.map((i) => {
          const q = cart[i.id] ?? 0;
          return (
            <Card key={i.id} className="flex flex-col p-5">
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-base font-semibold text-zinc-900">{nameOf(i)}</h3>
                <span className="shrink-0 text-end text-base font-semibold text-zinc-900">{pricing.price(i)}</span>
              </div>
              {(pricing.note(i) || pricing.delivery(i)) && (
                <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-zinc-500">{pricing.note(i) && <span>{pricing.note(i)}</span>}{pricing.delivery(i) && <span>{pricing.delivery(i)}</span>}</p>
              )}
              {i.description && <p className="mt-2 flex-1 whitespace-pre-line text-sm text-zinc-600">{i.description}</p>}
              {i.fullAt && <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">{t('svc.fullNote')}</p>}
              {q > 0 && <div className="mt-3"><LineOptionsFields item={i} staff={!isClient} value={opts[i.id] ?? {}} onChange={(o) => setOpts((c) => ({ ...c, [i.id]: o }))} /></div>}
              <div className="mt-4 flex items-center justify-end gap-2">
                {q ? (
                  <>
                    <IconButton label={t('svc.qty')} onClick={() => setQty(i.id, q - 1)}><Minus className="size-4" /></IconButton>
                    <Input aria-label={t('svc.qty')} type="number" min={1} max={100} value={q} onChange={(e) => setQty(i.id, Math.floor(Number(e.target.value) || 0))} className="w-16 text-center" />
                    <IconButton label={t('svc.qty')} onClick={() => setQty(i.id, q + 1)}><Plus className="size-4" /></IconButton>
                  </>
                ) : (
                  <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => setQty(i.id, 1)}>{t(i.fullAt ? 'svc.joinWaiting' : 'svc.add')}</Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card className="h-fit space-y-4 p-5 lg:sticky lg:top-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900"><ShoppingCart className="size-4" />{t('svc.cart')}</h3>
        {!isClient && (
          <Field label={t('svc.orderFor')} required>{(id) => (
            <Select id={id} value={clientId} onChange={(e) => setClientId(e.target.value)}>
              <option value="">{t('svc.pickClient')}</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.companyName}</option>)}
            </Select>
          )}</Field>
        )}
        {lines.length ? (
          <ul className="space-y-1 text-sm">
            {lines.map((i) => (
              <li key={i.id} className="flex justify-between gap-2">
                <span className="truncate">{nameOf(i)} × {cart[i.id]}</span>
                <span className="shrink-0 text-zinc-700">{fmt.money(priceOf(i) * cart[i.id]!)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-zinc-500">{t('svc.cartEmpty')}</p>}
        <Field label={t('svc.notes')}>{(id) => <Textarea id={id} rows={3} value={notes} placeholder={t('svc.notesHint')} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />}</Field>
        <dl className="space-y-1 border-t border-line pt-3 text-sm">
          <div className="flex justify-between font-semibold text-zinc-900"><dt>{t('svc.total')}</dt><dd>{fmt.money(total)}</dd></div>
          <div className="flex justify-between text-zinc-600"><dt>{t('svc.deposit')}</dt><dd>{fmt.money(deposit)}</dd></div>
          <div className="flex justify-between text-zinc-600"><dt>{t('svc.balance')}</dt><dd>{fmt.money(balance)}</dd></div>
        </dl>
        <p className="text-xs text-zinc-500">{t('svc.splitNote')}</p>
        {lines.some((i) => i.priceType === 'PERCENT_OF_SPEND') && <p className="text-xs text-zinc-500">{t('svc.percentCartNote')}</p>}
        {lines.some((i) => i.priceType === 'MONTHLY') && <p className="text-xs text-zinc-500">{t('svc.monthlyCartNote')}</p>}
        <Button className="w-full" loading={place.isPending} disabled={!lines.length || (!isClient && !clientId) || lines.some((i) => belowMinimum(i, opts[i.id]))} onClick={() => place.mutate(undefined)}>{t('svc.placeOrder')}</Button>
      </Card>
    </div>
  );
}

function ItemModal({ item, onClose }: { item: ServiceItem | null; onClose: () => void }) {
  const { t, label } = useI18n();
  const templates = useApi<{ items: Array<{ id: string; name: string }> }>('/service-items/templates');
  const [f, setF] = useState({
    name: item?.name ?? '', nameAr: item?.nameAr ?? '', description: item?.description ?? '', price: item ? String(item.price) : '',
    priceType: (item?.priceType ?? 'FIXED') as string, minSpend: item?.minSpend != null ? String(item.minSpend) : '', deliveryDays: item?.deliveryDays != null ? String(item.deliveryDays) : '',
    workType: item?.workType ?? '', templateId: item?.templateId ?? '', active: item?.active ?? true, position: item ? String(item.position) : '',
    spendIncluded: item?.spendIncluded != null ? String(item.spendIncluded) : '', overPercent: item?.overPercent != null ? String(item.overPercent) : '', outsideFee: item?.outsideFee != null ? String(item.outsideFee) : '',
    priceFrom: item?.priceFrom ?? false, salesShare: item?.salesShare ?? false,
  });
  const numOr = (v: string) => (v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
  const monthly = f.priceType === 'MONTHLY';
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const price = Number(f.price);
  const percent = f.priceType === 'PERCENT_OF_SPEND';
  const valid = f.name.trim() !== '' && f.price.trim() !== '' && Number.isFinite(price) && price >= 0 && (!percent || (price <= 100 && Number(f.minSpend) > 0));
  const save = useAction(() => {
    const body = {
      name: f.name.trim(), nameAr: f.nameAr, description: f.description, price, priceType: f.priceType,
      minSpend: percent || monthly ? numOr(f.minSpend) : null, spendIncluded: monthly ? numOr(f.spendIncluded) : null, overPercent: monthly ? numOr(f.overPercent) : null,
      outsideFee: numOr(f.outsideFee), priceFrom: !percent && f.priceFrom, salesShare: f.salesShare, deliveryDays: f.deliveryDays.trim() ? Math.max(0, Math.floor(Number(f.deliveryDays) || 0)) : null, workType: f.workType || null, templateId: f.templateId || null, active: f.active,
      ...(f.position.trim() ? { position: Math.max(0, Math.floor(Number(f.position) || 0)) } : {}),
    };
    return item ? api.patch(`/service-items/${item.id}`, body) : api.post('/service-items', body);
  }, { success: t('svc.saved'), onSuccess: onClose });
  return (
    <Modal open onClose={onClose} title={item ? t('svc.editItem') : t('svc.newItem')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate(undefined)}>{t('common.save')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('svc.name')} required>{(id) => <Input id={id} value={f.name} maxLength={120} onChange={(e) => set('name', e.target.value)} autoFocus />}</Field>
        <Field label={t('svc.nameAr')}>{(id) => <Input id={id} dir="rtl" value={f.nameAr} maxLength={120} onChange={(e) => set('nameAr', e.target.value)} />}</Field>
        <Field label={t('svc.description')} className="sm:col-span-2">{(id) => <Textarea id={id} rows={3} value={f.description} maxLength={2000} onChange={(e) => set('description', e.target.value)} />}</Field>
        <Field label={t('svc.priceType')}>{(id) => (
          <Select id={id} value={f.priceType} onChange={(e) => set('priceType', e.target.value)}>
            {PRICE_TYPES.map((p) => <option key={p} value={p}>{t(`svc.priceType.${p}`)}</option>)}
          </Select>
        )}</Field>
        <Field label={percent ? t('svc.percent') : f.priceType === 'MONTHLY' ? t('svc.pricePerMonth') : t('svc.price')} required>{(id) => <Input id={id} type="number" min={0} max={percent ? 100 : undefined} step="any" inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value)} />}</Field>
        {percent && <Field label={t('svc.minSpendLabel')} required>{(id) => <Input id={id} type="number" min={0} step="any" inputMode="decimal" value={f.minSpend} onChange={(e) => set('minSpend', e.target.value)} />}</Field>}
        {monthly && <Field label={t('svc.minSpendLabel')} hint={t('common.optional')}>{(id) => <Input id={id} type="number" min={0} step="any" inputMode="decimal" value={f.minSpend} onChange={(e) => set('minSpend', e.target.value)} />}</Field>}
        {monthly && <Field label={t('svc.spendIncludedLabel')} hint={t('common.optional')}>{(id) => <Input id={id} type="number" min={0} step="any" inputMode="decimal" value={f.spendIncluded} onChange={(e) => set('spendIncluded', e.target.value)} />}</Field>}
        {monthly && <Field label={t('svc.overPercentLabel')} hint={t('common.optional')}>{(id) => <Input id={id} type="number" min={0} max={100} step="any" inputMode="decimal" value={f.overPercent} onChange={(e) => set('overPercent', e.target.value)} />}</Field>}
        <Field label={t('svc.outsideFeeLabel')} hint={t('common.optional')}>{(id) => <Input id={id} type="number" min={0} step="any" inputMode="decimal" value={f.outsideFee} onChange={(e) => set('outsideFee', e.target.value)} />}</Field>
        <Field label={t('svc.deliveryDaysLabel')} hint={t('common.optional')}>{(id) => <Input id={id} type="number" min={0} max={365} value={f.deliveryDays} onChange={(e) => set('deliveryDays', e.target.value)} />}</Field>
        <Field label={t('svc.workType')}>{(id) => (
          <Select id={id} value={f.workType} onChange={(e) => set('workType', e.target.value)}>
            <option value="">{t('svc.noWorkType')}</option>
            {WORK_TYPES.map((w) => <option key={w} value={w}>{label('workType', w)}</option>)}
          </Select>
        )}</Field>
        <Field label={t('svc.template')} hint={t('svc.templateHint')} className="sm:col-span-2">{(id) => (
          <Select id={id} value={f.templateId} onChange={(e) => set('templateId', e.target.value)}>
            <option value="">{t('svc.noTemplate')}</option>
            {templates.data?.items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Select>
        )}</Field>
        <Field label={t('svc.position')}>{(id) => <Input id={id} type="number" min={0} value={f.position} onChange={(e) => set('position', e.target.value)} />}</Field>
        <div className="flex flex-col justify-end gap-2 pb-2">{!percent && <Checkbox label={t('svc.priceFromLabel')} checked={f.priceFrom} onChange={(e) => set('priceFrom', e.target.checked)} />}<Checkbox label={t('svc.salesShareLabel')} checked={f.salesShare} onChange={(e) => set('salesShare', e.target.checked)} /></div>
        <div className="flex items-end pb-2"><Checkbox label={t('svc.active')} checked={f.active} onChange={(e) => set('active', e.target.checked)} /></div>
      </div>
    </Modal>
  );
}

function ManageTab() {
  const { t, label } = useI18n();
  const nameOf = useItemName();
  const pricing = useServicePricing();
  const all = useApi<MenuResponse>('/service-items', { all: '1' });
  const [editing, setEditing] = useState<ServiceItem | null | 'new'>(null);
  const [deleting, setDeleting] = useState<ServiceItem | null>(null);
  const del = useAction((id: string) => api.del(`/service-items/${id}`), { success: t('svc.deleted'), onSuccess: () => setDeleting(null) });
  return (
    <Card className="overflow-hidden">
      <div className="flex justify-end px-5 py-3 sm:px-6"><Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>{t('svc.newItem')}</Button></div>
      <div className="border-t border-line">
        {all.isError ? <ErrorState onRetry={() => void all.refetch()} /> : all.isLoading ? <SkeletonRows rows={3} /> : !all.data?.items.length ? (
          <EmptyState compact icon={UtensilsCrossed} title={t('svc.menuEmpty')} />
        ) : (
          <ul className="divide-y divide-line">
            {all.data.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 px-5 py-3 sm:px-6">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-zinc-900">
                    {nameOf(i)}
                    {i.workType && <Badge tone="violet" dot={false}>{label('workType', i.workType)}</Badge>}
                    {i.fullAt && <Badge tone="red">{t('svc.full')}</Badge>}
                    {!i.active && <Badge tone="neutral">{t('svc.inactive')}</Badge>}
                  </p>
                  {i.description && <p className="mt-0.5 truncate text-xs text-zinc-500">{i.description}</p>}
                </div>
                <span className="text-end text-sm font-semibold text-zinc-900">{pricing.price(i)}{pricing.note(i) && <span className="block text-xs font-normal text-zinc-500">{pricing.note(i)}</span>}</span>
                <IconButton label={t('svc.editItem')} onClick={() => setEditing(i)}><Pencil className="size-4" /></IconButton>
                <IconButton label={t('svc.deleteTitle')} onClick={() => setDeleting(i)}><Trash2 className="size-4" /></IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>
      {editing && <ItemModal item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => deleting && del.mutate(deleting.id)} loading={del.isPending} title={t('svc.deleteTitle')} message={t('svc.deleteMessage')} />
    </Card>
  );
}

type Tab = 'order' | 'orders' | 'availability' | 'manage';

export function MenuPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const menu = useApi<MenuResponse>('/service-items');
  const { user } = useAuth();
  const isClient = user?.role === 'CLIENT';
  const [params, setParams] = useSearchParams();
  const [staffTab, setStaffTab] = useState<Tab>(params.get('tab') === 'availability' ? 'availability' : 'order');
  // a client's service orders are a tab here (the address keeps it: the payment page comes back to it)
  const tab: Tab = isClient ? (params.get('tab') === 'orders' ? 'orders' : 'order') : staffTab;
  const setTab = (id: Tab) => (isClient ? setParams(id === 'orders' ? { tab: 'orders' } : {}, { replace: true }) : setStaffTab(id));
  const items = useMemo(() => menu.data?.items ?? [], [menu.data]);
  return (
    <div className="space-y-6">
      <PageHeader title={t('svc.menuTitle')} subtitle={t('svc.menuSubtitle')} actions={!isClient && <Button variant="secondary" onClick={() => navigate('/orders')}>{t('svc.viewOrders')}</Button>} />
      {isClient && <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'order', label: t('svc.tab.order') }, { id: 'orders', label: t('svc.tab.myOrders') }]} />}
      {!isClient && menu.data?.canSetAvailability && <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'order' as const, label: t('svc.tab.order') }, { id: 'availability' as const, label: t('svc.tab.availability') }, ...(menu.data.canManage ? [{ id: 'manage' as const, label: t('svc.tab.manage') }] : [])]} />}
      {tab === 'orders' ? <OrdersPage embedded /> : tab === 'manage' && menu.data?.canManage ? <ManageTab /> : tab === 'availability' && menu.data?.canSetAvailability ? <AvailabilityTab items={items} /> : menu.isError ? <ErrorState onRetry={() => void menu.refetch()} /> : menu.isLoading ? <SkeletonRows rows={4} /> : <OrderTab items={items} />}
    </div>
  );
}
