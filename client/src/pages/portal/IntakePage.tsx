// /welcome - the registration form a new client fills in after paying (client machine step 3): their details, what they
// expect from the services they paid for, the goal, the budget and the access we need. Staff are told the moment it is sent.
import { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import { useI18n, type TKey } from '@/i18n';
import { fieldErrors, fieldText } from '@/i18n/errors';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/Form';
import { PageHeader } from '@/components/ui/PageHeader';

const ACCESS = ['metaBusiness', 'adAccount', 'instagram', 'store', 'analytics'] as const;
type Access = Record<(typeof ACCESS)[number], boolean>;
interface Intake {
  companyName: string; contactName: string; contactPhone: string; website: string; instagram: string; city: string;
  services: string; goal: string; monthlyAdBudget: number | null; targetMonthlySales: number | null;
  access: Access; accessNotes: string; notes: string;
}
interface IntakeResponse {
  intake: Intake | null; intakeAt: string | null;
  defaults: { companyName: string; contactName: string; contactPhone: string; website: string; city: string };
  services: { name: string; nameAr: string | null; qty: number }[];
}
const noAccess: Access = { metaBusiness: false, adAccount: false, instagram: false, store: false, analytics: false };

export function IntakePage() {
  const { t, fmt, locale } = useI18n();
  const q = useApi<IntakeResponse>('/intake');
  const [f, setF] = useState<Intake | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  useEffect(() => {
    if (q.data && !f) setF(q.data.intake ?? { ...q.data.defaults, instagram: '', services: '', goal: '', monthlyAdBudget: null, targetMonthlySales: null, access: noAccess, accessNotes: '', notes: '' });
  }, [q.data, f]);
  const save = useAction(async () => {
    try { return await api.put('/intake', f); } catch (err) { setFields(fieldErrors(err)); throw err; }
  }, { success: t('intake.saved'), onSuccess: () => { setFields({}); void q.refetch(); } });
  const set = <K extends keyof Intake>(k: K, v: Intake[K]) => setF((x) => (x ? { ...x, [k]: v } : x));
  const num = (v: string) => (v.trim() === '' ? null : Math.max(0, Number(v.replace(/[^\d.]/g, '')) || 0));
  const err = (k: string) => fieldText(t, fields[k]);

  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  if (!q.data || !f) return <SkeletonRows rows={6} />;
  const sent = q.data.intakeAt;
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={t('intake.title')} subtitle={t('intake.subtitle')} />
      {sent && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="size-4 shrink-0" />{t('intake.sentAt', { when: fmt.dateTime(sent) })}
        </div>
      )}
      <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }} noValidate>
        <Card className="space-y-4 p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-zinc-900">{t('intake.details')}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('intake.companyName')} required error={err('companyName')}>{(id) => <Input id={id} value={f.companyName} maxLength={160} onChange={(e) => set('companyName', e.target.value)} />}</Field>
            <Field label={t('intake.contactName')} required error={err('contactName')}>{(id) => <Input id={id} value={f.contactName} maxLength={120} onChange={(e) => set('contactName', e.target.value)} />}</Field>
            <Field label={t('intake.contactPhone')} required error={err('contactPhone')}>{(id) => <Input id={id} dir="ltr" className="text-start" value={f.contactPhone} maxLength={40} onChange={(e) => set('contactPhone', e.target.value)} />}</Field>
            <Field label={t('intake.city')} error={err('city')}>{(id) => <Input id={id} value={f.city} maxLength={120} onChange={(e) => set('city', e.target.value)} />}</Field>
            <Field label={t('intake.website')} error={err('website')}>{(id) => <Input id={id} dir="ltr" className="text-start" value={f.website} maxLength={300} placeholder="https://" onChange={(e) => set('website', e.target.value)} />}</Field>
            <Field label={t('intake.instagram')} error={err('instagram')}>{(id) => <Input id={id} dir="ltr" className="text-start" value={f.instagram} maxLength={200} placeholder="@" onChange={(e) => set('instagram', e.target.value)} />}</Field>
          </div>
        </Card>

        <Card className="space-y-4 p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-zinc-900">{t('intake.servicesTitle')}</h2>
          {q.data.services.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {q.data.services.map((s) => <li key={s.name} className="rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700">{(locale === 'ar' && s.nameAr) || s.name}{s.qty > 1 ? ` × ${s.qty}` : ''}</li>)}
            </ul>
          )}
          <Field label={t('intake.services')} error={err('services')}>{(id) => <Textarea id={id} rows={3} value={f.services} maxLength={2000} onChange={(e) => set('services', e.target.value)} />}</Field>
          <Field label={t('intake.goal')} required error={err('goal')}>{(id) => <Textarea id={id} rows={3} value={f.goal} maxLength={2000} placeholder={t('intake.goalHint')} onChange={(e) => set('goal', e.target.value)} />}</Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('intake.budget')} error={err('monthlyAdBudget')}>{(id) => <Input id={id} inputMode="decimal" dir="ltr" className="text-start" value={f.monthlyAdBudget ?? ''} onChange={(e) => set('monthlyAdBudget', num(e.target.value))} />}</Field>
            <Field label={t('intake.target')} error={err('targetMonthlySales')}>{(id) => <Input id={id} inputMode="decimal" dir="ltr" className="text-start" value={f.targetMonthlySales ?? ''} onChange={(e) => set('targetMonthlySales', num(e.target.value))} />}</Field>
          </div>
        </Card>

        <Card className="space-y-4 p-5 sm:p-6">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">{t('intake.accessTitle')}</h2>
            <p className="mt-1 text-xs text-zinc-500">{t('intake.accessHint')}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {ACCESS.map((k) => <Checkbox key={k} label={t(`intake.access.${k}` as TKey)} checked={f.access[k]} onChange={(e) => set('access', { ...f.access, [k]: e.target.checked })} />)}
          </div>
          <Field label={t('intake.accessNotes')} error={err('accessNotes')}>{(id) => <Textarea id={id} rows={2} value={f.accessNotes} maxLength={2000} onChange={(e) => set('accessNotes', e.target.value)} />}</Field>
          <Field label={t('intake.notes')} error={err('notes')}>{(id) => <Textarea id={id} rows={2} value={f.notes} maxLength={2000} onChange={(e) => set('notes', e.target.value)} />}</Field>
        </Card>

        <div className="flex justify-end">
          <Button type="submit" size="lg" loading={save.isPending} disabled={!f.companyName.trim() || !f.contactName.trim() || !f.contactPhone.trim() || !f.goal.trim()}>{sent ? t('intake.update') : t('intake.submit')}</Button>
        </div>
      </form>
    </div>
  );
}
