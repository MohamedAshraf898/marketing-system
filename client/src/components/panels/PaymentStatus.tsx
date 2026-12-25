// The payment status of a client in onboarding: not paid, 50% or all, with how and when. The payment link sets it;
// an account manager sets it here for a bank transfer.
import { useState } from 'react';
import { api } from '@/api/client';
import { useAction } from '@/api/hooks';
import type { PaymentInfo } from '@/api/types.crm';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { Field, Input, Select } from '@/components/ui/Form';

const STATUSES = ['UNPAID', 'HALF', 'FULL'] as const;
const METHODS = ['LINK', 'BANK', 'OTHER'] as const;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' });

export function PaymentBadge({ p }: { p: PaymentInfo }) {
  const { label } = useI18n();
  return <Badge tone={p.paymentStatus === 'FULL' ? 'green' : p.paymentStatus === 'HALF' ? 'blue' : 'amber'}>{label('payStatus', p.paymentStatus)}</Badge>;
}

export function usePaymentNote() {
  const { label, fmt } = useI18n();
  return (p: PaymentInfo) => [p.paymentMethod && label('payMethod', p.paymentMethod), p.paymentAt && fmt.date(p.paymentAt)].filter(Boolean).join(' · ');
}

export function PaymentStatusCard({ clientId, payment, canManage }: { clientId: string; payment: PaymentInfo; canManage: boolean }) {
  const { t, label } = useI18n();
  const note = usePaymentNote();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ status: payment.paymentStatus, method: payment.paymentMethod ?? 'BANK', date: payment.paymentAt?.slice(0, 10) ?? today() });
  const paid = f.status !== 'UNPAID';
  const save = useAction(() => api.patch(`/clients/${clientId}/onboarding/payment`, { status: f.status, ...(paid ? { method: f.method, date: f.date || null } : {}) }), { success: t('pay.saved'), onSuccess: () => setOpen(false) });
  return (
    <Card>
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 className="text-[15px] font-semibold text-zinc-900">{t('pay.title')}</h3>
          <PaymentBadge p={payment} />
          <span className="min-w-0 flex-1 text-[13px] text-zinc-500">{note(payment)}</span>
          {canManage && !open && <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>{t('pay.change')}</Button>}
        </div>
        {open && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('pay.status')}>{(id) => <Select id={id} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{STATUSES.map((s) => <option key={s} value={s}>{label('payStatus', s)}</option>)}</Select>}</Field>
            {paid && <Field label={t('pay.method')}>{(id) => <Select id={id} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{METHODS.map((s) => <option key={s} value={s}>{label('payMethod', s)}</option>)}</Select>}</Field>}
            {paid && <Field label={t('pay.date')}>{(id) => <Input id={id} type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />}</Field>}
            <p className="text-xs text-zinc-500 sm:col-span-3">{t('pay.hint')}</p>
            <div className="flex gap-2 sm:col-span-3">
              <Button size="sm" loading={save.isPending} onClick={() => save.mutate(undefined)}>{t('common.save')}</Button>
              <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
