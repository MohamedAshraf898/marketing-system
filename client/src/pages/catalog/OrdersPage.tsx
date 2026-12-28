// Owner: catalogMenu. /orders - service orders: clients see their own, staff see the clients they cover (filter by status).
// Each order shows the 50% deposit and 50% balance; payment is online (Nomod) or by bank transfer confirmed by accounting.
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, CreditCard, Receipt, X } from 'lucide-react';
import { api } from '@/api/client';
import type { Meta } from '@/api/types';
import { useAction, useApi } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { Badge, type Tone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { FilterSelect, useEnumOptions } from '@/components/ui/Filters';
import { Field, Input } from '@/components/ui/Form';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { useToast } from '@/components/ui/Toast';
import { useItemName } from './MenuPage';

const STATUSES = ['AWAITING_DEPOSIT', 'DEPOSIT_PAID', 'CONFIRMED', 'BALANCE_PAID', 'CANCELLED'] as const;
type Status = (typeof STATUSES)[number];
type Part = 'deposit' | 'balance';
const TONE: Record<Status, Tone> = { AWAITING_DEPOSIT: 'amber', DEPOSIT_PAID: 'blue', CONFIRMED: 'violet', BALANCE_PAID: 'green', CANCELLED: 'neutral' };

export interface ServiceOrderRow {
  id: string; number: number; clientId: string; client: { id: string; companyName: string };
  items: Array<{ serviceId: string; name: string; nameAr: string | null; price: number; qty: number; deliveryDays: number | null; adSpend: number | null; outside: boolean; salesShare: number | null }>;
  total: number; deposit: number; balance: number; notes: string | null; status: Status;
  depositPaidAt: string | null; depositRef: string | null; depositLink: string | null;
  balancePaidAt: string | null; balanceRef: string | null; balanceLink: string | null;
  createdBy: { id: string; name: string } | null; confirmedBy: { id: string; name: string } | null; confirmedAt: string | null;
  tasks: Array<{ id: string; title: string; status: string }>;
  expiresAt: string | null; createdAt: string; paymentMode: 'nomod' | 'manual';
  permissions: { canPayDeposit: boolean; canPayBalance: boolean; canMarkDepositPaid: boolean; canMarkBalancePaid: boolean; canConfirm: boolean; canCancel: boolean };
}
interface ListResponse { items: ServiceOrderRow[]; meta: Meta; awaitingConfirmation: number | null; canManage: boolean; paymentMode: 'nomod' | 'manual' }

function PaymentRow({ o, part }: { o: ServiceOrderRow; part: Part }) {
  const { t, fmt } = useI18n();
  const [marking, setMarking] = useState(false);
  const paidAt = part === 'deposit' ? o.depositPaidAt : o.balancePaidAt;
  const ref = part === 'deposit' ? o.depositRef : o.balanceRef;
  const amount = part === 'deposit' ? o.deposit : o.balance;
  const canPay = part === 'deposit' ? o.permissions.canPayDeposit : o.permissions.canPayBalance;
  const canMark = part === 'deposit' ? o.permissions.canMarkDepositPaid : o.permissions.canMarkBalancePaid;
  const due = part === 'deposit' ? o.status === 'AWAITING_DEPOSIT' : o.status === 'CONFIRMED';
  const pay = useAction(() => api.post<{ url: string }>(`/service-orders/${o.id}/pay`, { part }), { success: t('svc.redirecting'), onSuccess: (r) => { window.location.assign(r.url); } });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line px-3 py-2">
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium text-zinc-900">{t(part === 'deposit' ? 'svc.deposit' : 'svc.balance')} · {fmt.money(amount)}</p>
        <p className="text-xs text-zinc-500">
          {paidAt ? t('svc.paidOn', { when: fmt.dateTime(paidAt) }) : due ? t('svc.due') : o.status === 'CANCELLED' ? '—' : t('svc.notDueYet')}
          {ref && paidAt ? ` · ${t('svc.ref', { ref })}` : ''}
        </p>
      </div>
      {paidAt ? <Badge tone="green">{t('svc.paidOn', { when: fmt.date(paidAt) })}</Badge> : null}
      {canPay && <Button size="sm" icon={<CreditCard className="size-3.5" />} loading={pay.isPending} onClick={() => pay.mutate(undefined)}>{t(part === 'deposit' ? 'svc.payDeposit' : 'svc.payBalance')}</Button>}
      {!paidAt && due && o.paymentMode === 'manual' && <span className="text-xs text-amber-700">{t('svc.bankTransfer')}</span>}
      {canMark && <Button size="sm" variant="secondary" onClick={() => setMarking(true)}>{t('svc.markPaid', { part: t(part === 'deposit' ? 'svc.part.deposit' : 'svc.part.balance') })}</Button>}
      {marking && <MarkPaidModal o={o} part={part} onClose={() => setMarking(false)} />}
    </div>
  );
}

function MarkPaidModal({ o, part, onClose }: { o: ServiceOrderRow; part: Part; onClose: () => void }) {
  const { t, fmt } = useI18n();
  const [reference, setReference] = useState('');
  const save = useAction(() => api.post(`/service-orders/${o.id}/mark-paid`, { part, reference: reference.trim() }), { success: t('svc.markedPaid'), onSuccess: onClose });
  return (
    <Modal open onClose={onClose} size="sm" title={t('svc.markPaidTitle')} description={`${t('svc.orderNo', { number: o.number })} · ${t(part === 'deposit' ? 'svc.deposit' : 'svc.balance')} · ${fmt.money(part === 'deposit' ? o.deposit : o.balance)}`}
      footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button variant="success" loading={save.isPending} disabled={!reference.trim()} onClick={() => save.mutate(undefined)}>{t('common.save')}</Button></>}>
      <Field label={t('svc.reference')} required hint={t('svc.referenceHint')}>{(id) => <Input id={id} value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} autoFocus />}</Field>
    </Modal>
  );
}

/** What the price was worked out from, and the delivery time. */
function LineNote({ l }: { l: ServiceOrderRow['items'][number] }) {
  const { t, fmt } = useI18n();
  const parts = [
    l.outside && t('svc.note.outside'), l.adSpend != null && t('svc.note.adSpend', { amount: fmt.money(l.adSpend) }),
    l.salesShare != null && t('svc.note.salesShare', { pct: fmt.number(l.salesShare) }), l.deliveryDays && t('svc.deliveryDays', { n: fmt.number(l.deliveryDays) }),
  ].filter(Boolean);
  return parts.length ? <span className="block text-xs text-zinc-500">{parts.join(' · ')}</span> : null;
}

function OrderCard({ o, highlight, staff }: { o: ServiceOrderRow; highlight: boolean; staff: boolean }) {
  const { t, fmt, label } = useI18n();
  const nameOf = useItemName();
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const confirm = useAction(() => api.post(`/service-orders/${o.id}/confirm`, {}), { success: t('svc.confirmed'), onSuccess: () => setConfirming(false) });
  const cancel = useAction(() => api.post(`/service-orders/${o.id}/cancel`, {}), { success: t('svc.cancelled'), onSuccess: () => setCancelling(false) });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (highlight) ref.current?.scrollIntoView({ block: 'center' }); }, [highlight]);
  return (
    <div ref={ref}>
    <Card className={highlight ? 'p-5 ring-2 ring-brand-500' : 'p-5'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex flex-wrap items-center gap-2 text-base font-semibold text-zinc-900">
            {t('svc.orderNo', { number: o.number })}
            {staff && <span className="text-sm font-normal text-zinc-500">· {o.client.companyName}</span>}
            <Badge tone={TONE[o.status]}>{label('serviceOrderStatus', o.status)}</Badge>
          </p>
          <p className="mt-0.5 text-xs text-zinc-500">{t('svc.placedBy', { name: o.createdBy?.name ?? '—', when: fmt.dateTime(o.createdAt) })}</p>
          {o.expiresAt && o.status === 'AWAITING_DEPOSIT' && <p className={new Date(o.expiresAt) < new Date() ? 'text-xs font-medium text-rose-600' : 'text-xs text-zinc-500'}>{t(new Date(o.expiresAt) < new Date() ? 'svc.expiredOn' : 'svc.validUntil', { when: fmt.date(o.expiresAt) })}</p>}
          {o.confirmedBy && o.confirmedAt && <p className="text-xs text-zinc-500">{t('svc.confirmedBy', { name: o.confirmedBy.name, when: fmt.dateTime(o.confirmedAt) })}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {o.permissions.canConfirm && <Button size="sm" variant="success" icon={<Check className="size-3.5" />} onClick={() => setConfirming(true)}>{t('svc.confirm')}</Button>}
          {o.permissions.canCancel && <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => setCancelling(true)}>{t('svc.cancel')}</Button>}
        </div>
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {o.items.map((l) => (
          <li key={l.serviceId} className="flex justify-between gap-2">
            <span className="min-w-0 text-zinc-800">{nameOf(l)}<LineNote l={l} /></span>
            <span className="shrink-0 text-zinc-600">{t('svc.lineTotal', { qty: l.qty, price: fmt.money(l.price) })} = {fmt.money(l.price * l.qty)}</span>
          </li>
        ))}
        <li className="flex justify-between border-t border-line pt-1 font-semibold text-zinc-900"><span>{t('svc.total')}</span><span>{fmt.money(o.total)}</span></li>
      </ul>
      {o.notes && <p className="mt-2 whitespace-pre-line rounded-lg bg-zinc-50 px-3 py-2 text-sm text-zinc-700">{o.notes}</p>}
      {o.status !== 'CANCELLED' && (
        <div className="mt-3 grid gap-2 md:grid-cols-2">
          <PaymentRow o={o} part="deposit" />
          <PaymentRow o={o} part="balance" />
        </div>
      )}
      {o.tasks.length > 0 && (
        <div className="mt-3 text-sm">
          <p className="text-xs font-medium uppercase text-zinc-500">{t('svc.tasks')}</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {o.tasks.map((tk) => (
              <li key={tk.id}>
                {staff ? <Link className="text-brand-600 hover:underline" to={`/tasks?open=${tk.id}`}>{tk.title}</Link> : <span>{tk.title}</span>}
                <span className="ms-1 text-xs text-zinc-400">({label('taskStatus', tk.status)})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ConfirmDialog open={confirming} tone="primary" onClose={() => setConfirming(false)} onConfirm={() => confirm.mutate(undefined)} loading={confirm.isPending} title={t('svc.confirmTitle')} message={t('svc.confirmMessage')} confirmLabel={t('svc.confirm')} />
      <ConfirmDialog open={cancelling} onClose={() => setCancelling(false)} onConfirm={() => cancel.mutate(undefined)} loading={cancel.isPending} title={t('svc.cancelTitle')} message={t('svc.cancelMessage')} confirmLabel={t('svc.cancel')} />
    </Card>
    </div>
  );
}

/** Back from the Nomod checkout (?paid=deposit|balance): ask the server to check the payment once. */
function usePaymentReturn(params: URLSearchParams, setParams: (p: URLSearchParams) => void) {
  const { t } = useI18n();
  const toast = useToast();
  const open = params.get('open');
  const paid = params.get('paid');
  const failed = params.get('failed');
  const check = useAction((v: { id: string; part: Part }) => api.post<{ item: ServiceOrderRow }>(`/service-orders/${v.id}/check`, { part: v.part }), {
    onSuccess: (r, v) => {
      const done = v.part === 'deposit' ? r.item.depositPaidAt : r.item.balancePaidAt;
      if (done) toast.success(t('svc.paymentReceived'));
      else toast.error(t('svc.paymentPending'));
    },
  });
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current || !open) return;
    if (paid === 'deposit' || paid === 'balance') { ran.current = true; check.mutate({ id: open, part: paid }); }
    else if (failed) { ran.current = true; toast.error(t('svc.paymentFailed')); }
    if (ran.current) { const next = new URLSearchParams(params); next.delete('paid'); next.delete('failed'); setParams(next); }
  }, [open, paid, failed]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** `embedded`: the client's tab on the service menu. */
export function OrdersPage({ embedded }: { embedded?: boolean }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const staff = user?.role !== 'CLIENT';
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const list = useApi<ListResponse>('/service-orders', { status: status || undefined, page });
  const statusOptions = useEnumOptions('serviceOrderStatus', STATUSES);
  const open = params.get('open');
  usePaymentReturn(params, setParams);
  const opened = useApi<{ item: ServiceOrderRow }>(open && !list.data?.items.some((o) => o.id === open) ? `/service-orders/${open}` : null);
  const rows = [...(opened.data && !list.data?.items.some((o) => o.id === opened.data!.item.id) ? [opened.data.item] : []), ...(list.data?.items ?? [])];

  return (
    <div className="space-y-6">
      {!embedded && <PageHeader title={t('svc.ordersTitle')} subtitle={staff ? t('svc.ordersSubtitle') : t('svc.ordersSubtitleClient')} actions={<Link to="/menu" className="text-sm font-medium text-brand-600 hover:underline">{t('nav.menu')}</Link>} />}
      {staff && <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-zinc-500">{list.data?.awaitingConfirmation ? t('svc.awaitingConfirmation', { n: list.data.awaitingConfirmation }) : null}</span>
        <FilterSelect value={status} onChange={(v) => { setStatus(v); setPage(1); }} allLabel={t('common.allStatuses')} options={statusOptions} />
      </div>}
      {list.isError ? <ErrorState onRetry={() => void list.refetch()} /> : list.isLoading ? <SkeletonRows rows={3} /> : !rows.length ? (
        <Card><EmptyState icon={Receipt} title={t('svc.noOrders')} /></Card>
      ) : (
        <div className="space-y-4">
          {rows.map((o) => <OrderCard key={o.id} o={o} staff={staff} highlight={o.id === open} />)}
          {list.data && <Pagination meta={list.data.meta} onPage={setPage} />}
        </div>
      )}
    </div>
  );
}
