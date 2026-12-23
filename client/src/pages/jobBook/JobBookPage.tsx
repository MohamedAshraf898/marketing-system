import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, CalendarClock, Mail, MessageSquareWarning, Target } from 'lucide-react';
import type { JobRole, TargetKind, TargetPeriod } from '@shared/enums';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { ErrorState, SkeletonCards } from '@/components/ui/Feedback';
import { Select } from '@/components/ui/Form';
import { PageHeader } from '@/components/ui/PageHeader';
import { ProgressBar } from '@/components/ui/Progress';
import { useAssignable } from '@/components/tasks/taskUi';
import type { JobProfile } from '../settings/JobProfilesCard';

interface JobBook {
  user: { id: string; name: string; email: string; role: string; jobTitle: string | null; jobRoles: JobRole[] };
  roles: JobProfile[];
  complaintsEmail: string;
  personalResponsibilities: string | null;
  target: { amount: number; kind: TargetKind; period: TargetPeriod; source: 'personal' | 'role' | 'none'; unitLabel: string | null; monthlyOverride: number | null; daily: number; weekly: number; monthly: number; workDaysPerMonth: number };
  weeklyTarget: { target: number; source: 'personal' | 'role' | 'none'; unitLabel: string | null; personal: number | null };
  week: { from: string; to: string; pieces: number; percent: number | null };
  schedule: { name: string; timezone: string; workDays: number[]; startTime: string; endTime: string; breakMinutes: number } | null;
  month: { from: string; to: string; piecesDone: number; done: number; monthlyTarget: number; percent: number | null; hoursWorked: number; hoursLogged: number; leaveDays: number };
}

const lines = (s: string | null) => (s ?? '').split('\n').map((x) => x.trim()).filter(Boolean);

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-zinc-50/60 px-4 py-3">
      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular text-zinc-900">{value}</p>
    </div>
  );
}

/** A staff member's job book: role(s), responsibilities, weekly target, approved hours and this month's balance. */
export function JobBookPage() {
  const { t, label, fmt, locale } = useI18n();
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [params, setParams] = useSearchParams();
  const asked = params.get('user') ?? '';
  const members = useAssignable(undefined, isAdmin).filter((m) => m.role === 'TEAM');
  const q = useApi<{ item: JobBook; canEmail: boolean }>('/job-book', asked ? { user: asked } : undefined);
  const email = useAction(() => api.post(`/job-book/email${asked ? `?user=${encodeURIComponent(asked)}` : ''}`, {}), { success: t('jobBook.emailed') });
  const b = q.data?.item;
  const own = !asked || asked === user?.id;
  const unit = b ? b.target.unitLabel || t(`jobBook.kindUnit.${b.target.kind}`) : '';
  const dayName = (d: number) => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + d)));

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title={own ? t('jobBook.mine') : t('jobBook.title')}
        subtitle={t('jobBook.subtitle')}
        actions={b && q.data?.canEmail && <Button variant="secondary" icon={<Mail className="size-4" />} loading={email.isPending} onClick={() => email.mutate(undefined)}>{own ? t('jobBook.email') : t('jobBook.emailMember')}</Button>}
      />
      {isAdmin && (
        <div className="mb-5 max-w-xs">
          <Select aria-label={t('jobBook.member')} value={asked} onChange={(e) => setParams(e.target.value ? { user: e.target.value } : {})}>
            <option value="">{t('jobBook.pickMember')}</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
        </div>
      )}

      {q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : q.isLoading || !b ? <SkeletonCards count={4} className="sm:grid-cols-2" /> : (
        <div className="space-y-5">
          <Card>
            <CardHeader title={b.user.name} subtitle={[b.user.jobTitle, ...b.user.jobRoles.map((r) => label('jobRole', r))].filter(Boolean).join(' · ') || t('jobBook.noRoles')} />
            <CardBody className="space-y-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900"><BookOpen className="size-4 text-brand-600" />{t('jobBook.responsibilities')}</h3>
              {b.roles.every((r) => !lines(r.responsibilities).length) && !lines(b.personalResponsibilities).length && <p className="text-sm text-zinc-500">{t('jobBook.noResponsibilities')}</p>}
              {b.roles.filter((r) => lines(r.responsibilities).length).map((r) => (
                <div key={r.jobRole}>
                  <p className="mb-1 text-[13px] font-medium text-zinc-500">{t('jobBook.roleResponsibilities', { role: label('jobRole', r.jobRole) })}</p>
                  <ul className="list-disc space-y-1 ps-5 text-sm text-zinc-800">{lines(r.responsibilities).map((x, i) => <li key={i} dir="auto" className="text-start">{x}</li>)}</ul>
                </div>
              ))}
              {lines(b.personalResponsibilities).length > 0 && (
                <div>
                  <p className="mb-1 text-[13px] font-medium text-zinc-500">{t('jobBook.personalResponsibilities')}</p>
                  <ul className="list-disc space-y-1 ps-5 text-sm text-zinc-800">{lines(b.personalResponsibilities).map((x, i) => <li key={i} dir="auto" className="text-start">{x}</li>)}</ul>
                </div>
              )}
            </CardBody>
          </Card>

          <div className="flex flex-wrap items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/60 px-4 py-3.5" data-testid="job-book-complaints">
            <MessageSquareWarning className="mt-0.5 size-4 shrink-0 text-rose-600" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-zinc-900">{t('jobBook.complaints')}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-zinc-700">
                {t('jobBook.complaintsText')}{' '}
                <a href={`mailto:${b.complaintsEmail}`} dir="ltr" className="font-semibold text-rose-700 hover:underline">{b.complaintsEmail}</a>
              </p>
            </div>
            <Link to="/complaints" className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-[13px] font-medium text-rose-700 shadow-sm ring-1 ring-rose-200 hover:bg-rose-50">{t('cmp.new')}</Link>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <Card>
              <CardHeader title={<span className="flex items-center gap-2"><Target className="size-4 text-brand-600" />{t('jobBook.target')}</span>} subtitle={b.target.source === 'personal' ? t('jobBook.targetPersonal') : b.target.source === 'role' ? t('jobBook.targetRole') : undefined} />
              <CardBody className="space-y-3">
                {b.target.monthly > 0 ? (
                  <>
                    <p className="text-lg font-semibold text-zinc-900">{t(`jobBook.targetPer.${b.target.period}`, { n: fmt.number(b.target.period === 'MONTHLY' ? b.target.monthly : b.target.amount), unit })}</p>
                    {b.target.period !== 'MONTHLY' && <p className="text-sm text-zinc-600">{t('jobBook.targetPer.MONTHLY', { n: fmt.number(b.target.monthly), unit })}</p>}
                    <p className="text-xs text-zinc-500">{b.target.monthlyOverride ? t('jobBook.monthlyByHand') : t('jobBook.monthlyOnWorkDays', { n: fmt.number(b.target.workDaysPerMonth) })}</p>
                  </>
                ) : <p className="text-lg font-semibold text-zinc-900">{t('jobBook.noTarget')}</p>}
                {b.target.kind === 'PIECES' && b.weeklyTarget.target > 0 && (
                  <div>
                    <div className="mb-1.5 flex justify-between text-[13px]"><span className="text-zinc-500">{t('jobBook.thisWeek')}</span><span className="font-medium tabular">{fmt.number(b.week.pieces)} / {fmt.number(b.weeklyTarget.target)}</span></div>
                    <ProgressBar value={b.week.pieces} max={b.weeklyTarget.target} tone={(b.week.percent ?? 0) < 50 ? 'amber' : 'green'} label={`${b.week.percent ?? 0}%`} />
                  </div>
                )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader title={<span className="flex items-center gap-2"><CalendarClock className="size-4 text-brand-600" />{t('jobBook.schedule')}</span>} subtitle={b.schedule?.name} />
              <CardBody>
                {!b.schedule ? <p className="text-sm text-zinc-500">{t('jobBook.noSchedule')}</p> : (
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between gap-4"><dt className="text-zinc-500">{t('jobBook.days')}</dt><dd className="text-end font-medium text-zinc-800">{b.schedule.workDays.map(dayName).join(locale === 'ar' ? '، ' : ', ')}</dd></div>
                    <div className="flex justify-between gap-4"><dt className="text-zinc-500">{t('jobBook.hours')}</dt><dd dir="ltr" className="font-medium tabular text-zinc-800">{fmt.hm(b.schedule.startTime)} – {fmt.hm(b.schedule.endTime)}</dd></div>
                    <p className="text-xs text-zinc-500">{b.schedule.breakMinutes > 0 ? `${t('jobBook.break', { n: fmt.number(b.schedule.breakMinutes) })} · ` : ''}{b.schedule.timezone}</p>
                  </dl>
                )}
              </CardBody>
            </Card>
          </div>

          <Card>
            <CardHeader title={t('jobBook.month')} subtitle={`${fmt.date(b.month.from)} – ${fmt.date(b.month.to)}`} />
            <CardBody className="space-y-4">
              {b.month.monthlyTarget > 0 && <ProgressBar value={b.month.done} max={b.month.monthlyTarget} tone="brand" label={`${b.month.percent ?? 0}%`} />}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Stat label={t(`jobBook.done.${b.target.kind}`)} value={fmt.number(b.month.done)} />
                <Stat label={t('jobBook.monthlyTarget')} value={b.month.monthlyTarget > 0 ? fmt.number(b.month.monthlyTarget) : '—'} />
                <Stat label={t('jobBook.hoursWorked')} value={fmt.number(b.month.hoursWorked)} />
                <Stat label={t('jobBook.hoursLogged')} value={fmt.number(b.month.hoursLogged)} />
                <Stat label={t('jobBook.leaveTaken')} value={fmt.number(b.month.leaveDays)} />
              </div>
            </CardBody>
          </Card>
        </div>
      )}
    </div>
  );
}
