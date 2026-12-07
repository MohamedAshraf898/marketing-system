import { useState } from 'react';
import { JOB_ROLES, LOCALES, ROLES, TARGET_KINDS, TARGET_PERIODS, USER_STATUSES, type JobRole } from '@shared/enums';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import type { Campaign, Paged, UserRow } from '@/api/types';
import { useI18n } from '@/i18n';
import { fieldErrors, fieldText } from '@/i18n/errors';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/Form';
import { Modal } from '@/components/ui/Modal';
import { useClientOptions } from '@/components/shared/options';

type Role = (typeof ROLES)[number];

/** Admin-only: create or edit a user. TEAM users also get a client / campaign assignment picker. */
export function UserFormModal({ open, onClose, user }: { open: boolean; onClose: () => void; user?: UserRow }) {
  const { t, label } = useI18n();
  const editing = !!user;
  const { clients } = useClientOptions(open);
  const campaignsQ = useApi<Paged<Campaign>>('/campaigns', { pageSize: 100 }, { enabled: open });
  const detail = useApi<{ item: UserRow }>(editing ? `/users/${user!.id}` : null, undefined, { enabled: open && editing });
  const [f, setF] = useState({ name: user?.name ?? '', email: user?.email ?? '', password: '', role: (user?.role ?? 'TEAM') as Role, clientId: user?.clientId ?? '', status: user?.status ?? 'ACTIVE', locale: user?.locale ?? 'en', jobTitle: user?.jobTitle ?? '', monthlySalary: user?.monthlySalary != null ? String(user.monthlySalary) : '', responsibilities: user?.responsibilities ?? '', weeklyUnitsTarget: user?.weeklyUnitsTarget != null ? String(user.weeklyUnitsTarget) : '', targetKind: user?.targetKind ?? '', targetPeriod: user?.targetPeriod ?? '', monthlyTarget: user?.monthlyTarget != null ? String(user.monthlyTarget) : '' });
  // job roles in the order they were picked: the first one is the main role
  const [jobRoles, setJobRoles] = useState<JobRole[]>(() => (user?.jobRoles?.length ? user.jobRoles : user?.jobRole ? [user.jobRole] : []));
  const toggleJobRole = (j: JobRole) => setJobRoles((l) => (l.includes(j) ? l.filter((x) => x !== j) : [...l, j]));
  const [clientIds, setClientIds] = useState<string[] | null>(null);
  const [campaignIds, setCampaignIds] = useState<string[] | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));

  // assignments: while editing they come from the detail request until the admin changes them
  const selClients = clientIds ?? detail.data?.item.clients?.map((c) => c.id) ?? [];
  const selCampaigns = campaignIds ?? detail.data?.item.campaigns?.map((c) => c.id) ?? [];
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  // job role (TEAM) + job title / salary (staff); a client account carries none of these
  const staffExtra = () =>
    f.role === 'CLIENT' ? {} : {
      jobTitle: f.jobTitle.trim() || null,
      monthlySalary: f.monthlySalary === '' ? null : Number(f.monthlySalary),
      ...(f.role === 'TEAM' ? { jobRoles, responsibilities: f.responsibilities.trim() || null, weeklyUnitsTarget: f.weeklyUnitsTarget === '' ? null : Number(f.weeklyUnitsTarget), targetKind: f.targetKind || null, targetPeriod: f.targetPeriod || null, monthlyTarget: f.monthlyTarget === '' ? null : Number(f.monthlyTarget) } : {}),
    };

  const save = useAction(
    async () => {
      if (editing) {
        const body: Record<string, unknown> = { name: f.name, email: f.email, role: f.role, status: f.status, locale: f.locale, clientId: f.role === 'CLIENT' ? f.clientId : null, ...staffExtra() };
        if (f.password) body.password = f.password;
        await api.patch(`/users/${user!.id}`, body);
        if (f.role === 'TEAM' && (clientIds || campaignIds)) await api.put(`/users/${user!.id}/assignments`, { clientIds: selClients, campaignIds: selCampaigns });
        return;
      }
      await api.post('/users', {
        name: f.name, email: f.email, password: f.password, role: f.role, locale: f.locale,
        ...(f.role === 'CLIENT' ? { clientId: f.clientId } : {}),
        ...(f.role === 'TEAM' ? { clientIds: selClients, campaignIds: selCampaigns } : {}),
        ...staffExtra(),
      });
    },
    { success: editing ? t('user.updated') : t('user.created'), onSuccess: onClose },
  );
  const errs = fieldErrors(save.error);
  const err = (k: string) => fieldText(t, errs[k]);
  const campaigns = (campaignsQ.data?.items ?? []).filter((c) => !selClients.includes(c.clientId));

  return (
    <Modal
      open={open} onClose={onClose} size="lg" title={editing ? t('user.edit') : t('user.new')}
      footer={<><Button variant="secondary" onClick={onClose} className="max-sm:h-11">{t('common.cancel')}</Button><Button onClick={() => save.mutate(undefined)} loading={save.isPending} disabled={!f.name || !f.email || (!editing && !f.password) || (f.role === 'CLIENT' && !f.clientId)} className="max-sm:h-11">{editing ? t('common.saveChanges') : t('user.create')}</Button></>}
    >
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }} className="grid gap-4 sm:grid-cols-2" autoComplete="off">
        <Field label={t('common.name')} required error={err('name')}>{(id) => <Input id={id} value={f.name} onChange={(e) => set('name', e.target.value)} invalid={!!errs.name} maxLength={100} />}</Field>
        <Field label={t('common.email')} required error={err('email')}>{(id) => <Input id={id} type="email" dir="ltr" value={f.email} onChange={(e) => set('email', e.target.value)} invalid={!!errs.email} />}</Field>
        <Field label={editing ? t('user.newPassword') : t('auth.password')} required={!editing} hint={editing ? t('user.newPasswordHint') : t('user.passwordRules')} error={err('password')}>
          {(id) => <Input id={id} type="password" dir="ltr" autoComplete="new-password" value={f.password} onChange={(e) => set('password', e.target.value)} invalid={!!errs.password} />}
        </Field>
        <Field label={t('user.role')} error={err('role')}>{(id) => <Select id={id} value={f.role} onChange={(e) => set('role', e.target.value)}>{ROLES.map((r) => <option key={r} value={r}>{label('role', r)}</option>)}</Select>}</Field>
        {f.role === 'TEAM' && (
          <Field label={t('jobRole.label')} hint={t('jobRole.hint')} error={err('jobRoles') || err('jobRole')} className="sm:col-span-2">
            {(id) => (
              <div id={id} role="group" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {JOB_ROLES.map((j) => (
                  <button key={j} type="button" role="checkbox" aria-checked={jobRoles.includes(j)} onClick={() => toggleJobRole(j)}
                    className={`rounded-xl border px-3 py-2.5 text-start text-[13px] font-medium transition ${jobRoles.includes(j) ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line bg-white text-zinc-700 hover:border-line-strong'}`}>
                    <span className="flex items-center justify-between gap-2">
                      {label('jobRole', j)}
                      {jobRoles[0] === j && jobRoles.length > 1 && <span className="rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">{t('jobRole.main')}</span>}
                    </span>
                    <span className="mt-0.5 block text-[11px] font-normal text-zinc-500">{t(`jobRole.desc.${j}` as never)}</span>
                  </button>
                ))}
              </div>
            )}
          </Field>
        )}
        {f.role !== 'CLIENT' && (
          <>
            <Field label={t('user.jobTitle')} error={err('jobTitle')}>{(id) => <Input id={id} value={f.jobTitle} onChange={(e) => set('jobTitle', e.target.value)} maxLength={100} />}</Field>
            <Field label={t('user.monthlySalary')} hint={t('user.monthlySalaryHint')} error={err('monthlySalary')}>{(id) => <Input id={id} type="number" min={0} step="0.01" dir="ltr" value={f.monthlySalary} onChange={(e) => set('monthlySalary', e.target.value)} />}</Field>
          </>
        )}
        {f.role === 'TEAM' && (
          <>
            <Field label={t('user.responsibilities')} hint={t('user.responsibilitiesHint')} error={err('responsibilities')} className="sm:col-span-2">{(id) => <Textarea id={id} rows={3} value={f.responsibilities} onChange={(e) => set('responsibilities', e.target.value)} maxLength={5000} />}</Field>
            <div className="grid grid-cols-3 gap-3 sm:col-span-2">
              <Field label={t('user.target')} hint={t('user.targetHint')} error={err('weeklyUnitsTarget')}>{(id) => <Input id={id} type="number" min={0} step="1" dir="ltr" value={f.weeklyUnitsTarget} onChange={(e) => set('weeklyUnitsTarget', e.target.value)} />}</Field>
              <Field label={t('jobProfiles.targetKind')} error={err('targetKind')}>{(id) => <Select id={id} value={f.targetKind} onChange={(e) => set('targetKind', e.target.value)}><option value="">{t('user.sameAsRole')}</option>{TARGET_KINDS.map((k) => <option key={k} value={k}>{label('targetKind', k)}</option>)}</Select>}</Field>
              <Field label={t('jobProfiles.targetPeriod')} error={err('targetPeriod')}>{(id) => <Select id={id} value={f.targetPeriod} onChange={(e) => set('targetPeriod', e.target.value)}><option value="">{t('user.sameAsRole')}</option>{TARGET_PERIODS.map((k) => <option key={k} value={k}>{label('targetPeriod', k)}</option>)}</Select>}</Field>
            </div>
            <Field label={t('jobProfiles.monthlyTarget')} hint={t('jobProfiles.monthlyTargetHint')} error={err('monthlyTarget')}>{(id) => <Input id={id} type="number" min={0} step="1" dir="ltr" value={f.monthlyTarget} onChange={(e) => set('monthlyTarget', e.target.value)} />}</Field>
          </>
        )}
        {f.role === 'CLIENT' && (
          <Field label={t('client.title')} required error={err('clientId')} className="sm:col-span-2">
            {(id) => (
              <Select id={id} value={f.clientId} onChange={(e) => set('clientId', e.target.value)} invalid={!!errs.clientId}>
                <option value="">{t('common.select')}</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.companyName}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Field label={t('settings.language')}>{(id) => <Select id={id} value={f.locale} onChange={(e) => set('locale', e.target.value)}>{LOCALES.map((l) => <option key={l} value={l}>{l === 'ar' ? 'العربية' : 'English'}</option>)}</Select>}</Field>
        {editing && <Field label={t('common.status')}>{(id) => <Select id={id} value={f.status} onChange={(e) => set('status', e.target.value)}>{USER_STATUSES.map((s) => <option key={s} value={s}>{label('userStatus', s)}</option>)}</Select>}</Field>}

        {f.role === 'TEAM' && (
          <div className="space-y-4 sm:col-span-2">
            <div>
              <p className="text-[13px] font-medium text-zinc-700">{t('user.assignedClients')}</p>
              <p className="mb-2 text-xs text-zinc-500">{t('user.assignedClientsHint')}</p>
              <div className="grid max-h-40 gap-2 overflow-y-auto rounded-xl border border-line p-3 sm:grid-cols-2">
                {clients.length === 0 && <p className="text-sm text-zinc-500">{t('common.none')}</p>}
                {clients.map((c) => <Checkbox key={c.id} checked={selClients.includes(c.id)} onChange={() => setClientIds(toggle(selClients, c.id))} label={c.companyName} />)}
              </div>
            </div>
            <div>
              <p className="text-[13px] font-medium text-zinc-700">{t('user.assignedCampaigns')}</p>
              <p className="mb-2 text-xs text-zinc-500">{t('user.assignedCampaignsHint')}</p>
              <div className="grid max-h-40 gap-2 overflow-y-auto rounded-xl border border-line p-3">
                {campaigns.length === 0 && <p className="text-sm text-zinc-500">{t('common.none')}</p>}
                {campaigns.map((c) => <Checkbox key={c.id} checked={selCampaigns.includes(c.id)} onChange={() => setCampaignIds(toggle(selCampaigns, c.id))} label={<span>{c.name} <span className="text-zinc-400">· {c.client?.companyName}</span></span>} />)}
              </div>
            </div>
          </div>
        )}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}
