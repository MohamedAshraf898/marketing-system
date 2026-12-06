import { useState } from 'react';
import { JOB_ROLES, type JobRole } from '@shared/enums';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import { useI18n } from '@/i18n';
import { fieldErrors, fieldText } from '@/i18n/errors';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Field, Input, Textarea } from '@/components/ui/Form';
import { Tabs } from '@/components/ui/Tabs';

export interface JobProfile { jobRole: JobRole; responsibilities: string | null; weeklyUnitsTarget: number; unitLabel: string | null }

function ProfileForm({ profile }: { profile: JobProfile }) {
  const { t } = useI18n();
  const [f, setF] = useState({ responsibilities: profile.responsibilities ?? '', weeklyUnitsTarget: String(profile.weeklyUnitsTarget), unitLabel: profile.unitLabel ?? '' });
  const save = useAction(() => api.put(`/job-profiles/${profile.jobRole}`, { responsibilities: f.responsibilities, weeklyUnitsTarget: Number(f.weeklyUnitsTarget || 0), unitLabel: f.unitLabel }), { success: t('jobProfiles.saved') });
  const errs = fieldErrors(save.error);
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }} className="grid gap-4 sm:grid-cols-2">
      <Field label={t('jobProfiles.responsibilities')} hint={t('jobProfiles.onePerLine')} error={fieldText(t, errs.responsibilities)} className="sm:col-span-2">
        {(id) => <Textarea id={id} rows={6} value={f.responsibilities} maxLength={5000} onChange={(e) => setF((s) => ({ ...s, responsibilities: e.target.value }))} />}
      </Field>
      <Field label={t('jobProfiles.weeklyTarget')} hint={t('jobProfiles.weeklyTargetHint')} error={fieldText(t, errs.weeklyUnitsTarget)}>
        {(id) => <Input id={id} type="number" min={0} max={1000} step="1" dir="ltr" value={f.weeklyUnitsTarget} onChange={(e) => setF((s) => ({ ...s, weeklyUnitsTarget: e.target.value }))} />}
      </Field>
      <Field label={t('jobProfiles.unitLabel')} hint={t('jobProfiles.unitLabelHint')} error={fieldText(t, errs.unitLabel)}>
        {(id) => <Input id={id} value={f.unitLabel} maxLength={40} onChange={(e) => setF((s) => ({ ...s, unitLabel: e.target.value }))} />}
      </Field>
      <div className="sm:col-span-2"><Button type="submit" loading={save.isPending}>{t('common.saveChanges')}</Button></div>
    </form>
  );
}

/** Admin: the job book of each job role (responsibilities, weekly pieces target, unit label). */
export function JobProfilesCard() {
  const { t, label } = useI18n();
  const q = useApi<{ items: JobProfile[] }>('/job-profiles');
  const [role, setRole] = useState<JobRole>(JOB_ROLES[0]);
  const profile = q.data?.items.find((p) => p.jobRole === role);
  return (
    <Card>
      <CardHeader title={t('jobProfiles.title')} subtitle={t('jobProfiles.subtitle')} />
      <CardBody>
        <Tabs<JobRole> value={role} onChange={setRole} className="mb-4" tabs={JOB_ROLES.map((r) => ({ id: r, label: label('jobRole', r) }))} />
        {profile && <ProfileForm key={profile.jobRole} profile={profile} />}
      </CardBody>
    </Card>
  );
}
