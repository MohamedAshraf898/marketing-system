import { useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { AlarmClock, Briefcase, Eye, Inbox, MessageSquare, Send, Users, type LucideIcon } from 'lucide-react';
import type { JobRole } from '@shared/enums';
import { useApi } from '@/api/hooks';
import { useI18n } from '@/i18n';
import { Avatar } from '@/components/ui/Avatar';
import { Badge, type Tone } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonCards } from '@/components/ui/Feedback';
import { FilterBar, FilterSelect } from '@/components/ui/Filters';
import { PageHeader } from '@/components/ui/PageHeader';
import { ProgressBar } from '@/components/ui/Progress';
import { cx } from '@/components/ui/cx';
import { jobRolesOf } from '@/components/layout/nav';

type Mini = { id: string; name: string; avatar: string | null };
type ClientMini = { id: string; companyName: string } | null;
type LoadIndicator = 'LOW' | 'BALANCED' | 'HIGH' | 'OVERLOADED';

interface AmTask {
  id: string; title: string; status: string; priority: string; dueDate: string | null; dueTime?: string | null; receivedAt: string | null; createdAt: string; updatedAt: string;
  client: ClientMini; assignees: Mini[];
}
interface AmComment {
  id: string; kind: 'task' | 'deliverable' | 'request'; comment: string; createdAt: string; user: Mini;
  client: ClientMini; target: { id: string; title: string }; link: string;
}
interface AmDeliverable { id: string; name: string; type: string; version: number; submittedAt: string | null; dueDate: string | null; client: ClientMini }
interface AmTeamRow {
  user: Mini & { jobTitle: string | null; role: string };
  openTasks: number; overdueTasks: number; plannedHours: number; loggedHours: number; weeklyCapacityHours: number; utilization: number; indicator: LoadIndicator;
}
interface AmOverview {
  access: 'all' | 'own';
  managerId: string | null;
  managers: Mini[];
  clients: Array<{ id: string; companyName: string; status: string; accountManager: { id: string; name: string } | null }>;
  comments: AmComment[];
  overdue: AmTask[];
  toReceive: AmTask[];
  inReview: AmTask[];
  pendingDeliverables: AmDeliverable[];
  team: AmTeamRow[];
}

/** Who may open the page (the API enforces the same rule). */
export const canSeeAccountManager = (u: { role: string; jobRole?: JobRole | null; jobRoles?: JobRole[] | null } | null) =>
  !!u && (u.role === 'ADMIN' || (u.role === 'TEAM' && jobRolesOf(u).some((r) => r === 'ACCOUNT_MANAGER' || r === 'OPERATIONS_MANAGER')));

const LOAD_TONE: Record<LoadIndicator, { badge: Tone; bar: 'blue' | 'green' | 'amber' | 'red' }> = {
  LOW: { badge: 'blue', bar: 'blue' },
  BALANCED: { badge: 'green', bar: 'green' },
  HIGH: { badge: 'amber', bar: 'amber' },
  OVERLOADED: { badge: 'red', bar: 'red' },
};

function Section({ icon: Icon, title, count, tone, children }: { icon: LucideIcon; title: string; count: number; tone?: 'red'; children: ReactNode }) {
  return (
    <Card className="flex flex-col">
      <CardHeader
        title={<span className="flex items-center gap-2"><Icon className={cx('size-4', tone === 'red' && count > 0 ? 'text-rose-600' : 'text-zinc-400')} />{title}</span>}
        action={<Badge tone={tone === 'red' && count > 0 ? 'red' : 'neutral'}>{count}</Badge>}
      />
      <div className="max-h-[420px] divide-y divide-line overflow-y-auto">{children}</div>
    </Card>
  );
}

const Empty = ({ text }: { text: string }) => <p className="px-5 py-6 text-center text-[13px] text-zinc-400">{text}</p>;

function Row({ to, title, sub, right }: { to: string; title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <Link to={to} className="flex items-start gap-3 px-5 py-3 transition hover:bg-zinc-50">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium text-zinc-900">{title}</span>
        {sub && <span className="mt-0.5 block truncate text-xs text-zinc-500">{sub}</span>}
      </span>
      {right}
    </Link>
  );
}

function TaskRows({ items, empty, meta }: { items: AmTask[]; empty: string; meta: (t: AmTask) => ReactNode }) {
  const { t } = useI18n();
  if (items.length === 0) return <Empty text={empty} />;
  return (
    <>
      {items.map((task) => (
        <Row
          key={task.id}
          to={`/tasks?open=${task.id}`}
          title={task.title}
          sub={<>{task.client?.companyName ?? '—'} · {task.assignees.length ? task.assignees.map((a) => a.name).join(', ') : t('am.unassigned')} · {meta(task)}</>}
          right={task.assignees[0] ? <Avatar name={task.assignees[0].name} src={task.assignees[0].avatar} size="sm" /> : undefined}
        />
      ))}
    </>
  );
}

/** Route gate: ADMIN, OPERATIONS_MANAGER and ACCOUNT_MANAGER only (UI hint - the API enforces it). */
export function AccountManagerRoute() {
  const { user } = useAuth();
  return canSeeAccountManager(user) ? <AccountManagerPage /> : <Navigate to="/" replace />;
}

export function AccountManagerPage() {
  const { t, fmt, label } = useI18n();
  const [managerId, setManagerId] = useState('');
  const q = useApi<AmOverview>('/account-manager/overview', { managerId: managerId || undefined });
  const d = q.data;

  return (
    <div className="space-y-6">
      <PageHeader title={t('am.title')} subtitle={t('am.subtitle')} />

      {d?.access === 'all' && (
        <FilterBar>
          <FilterSelect value={managerId} onChange={setManagerId} allLabel={t('am.allManagers')} options={d.managers.map((m) => ({ value: m.id, label: m.name }))} />
        </FilterBar>
      )}

      {q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : !d ? (
        <SkeletonCards count={6} />
      ) : d.clients.length === 0 ? (
        <EmptyState icon={Briefcase} title={t('am.noClients')} description={t('am.noClientsHint')} />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <span className="text-[13px] font-medium text-zinc-500">{t('am.clients', { count: d.clients.length })}</span>
            {d.clients.map((c) => (
              <Link key={c.id} to={`/clients/${c.id}`} className="rounded-full border border-line bg-white px-2.5 py-0.5 text-xs text-zinc-700 hover:border-brand-300 hover:text-brand-700">
                {c.companyName}{managerId === '' && d.access === 'all' && c.accountManager ? ` · ${c.accountManager.name}` : ''}
              </Link>
            ))}
          </div>

          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <div className="grid gap-6 lg:grid-cols-2">
                <Section icon={AlarmClock} title={t('am.overdue')} count={d.overdue.length} tone="red">
                  <TaskRows items={d.overdue} empty={t('am.noOverdue')} meta={(x) => <span className="text-rose-600">{t('am.dueOn', { date: fmt.due(x.dueDate, x.dueTime) })}</span>} />
                </Section>
                <Section icon={Inbox} title={t('am.toReceive')} count={d.toReceive.length}>
                  <TaskRows items={d.toReceive} empty={t('am.noToReceive')} meta={(x) => t('am.assignedOn', { date: fmt.relative(x.createdAt) })} />
                </Section>
                <Section icon={Eye} title={t('am.inReview')} count={d.inReview.length}>
                  <TaskRows items={d.inReview} empty={t('am.noInReview')} meta={(x) => (x.dueDate ? t('am.dueOn', { date: fmt.due(x.dueDate, x.dueTime) }) : label('taskStatus', x.status))} />
                </Section>
                <Section icon={Send} title={t('am.pendingDeliverables')} count={d.pendingDeliverables.length}>
                  {d.pendingDeliverables.length === 0 ? <Empty text={t('am.noPendingDeliverables')} /> : d.pendingDeliverables.map((x) => (
                    <Row key={x.id} to={`/deliverables/${x.id}`} title={x.name} sub={<>{x.client?.companyName ?? '—'} · v{x.version}{x.submittedAt ? ` · ${t('am.submittedOn', { date: fmt.relative(x.submittedAt) })}` : ''}</>} />
                  ))}
                </Section>
              </div>

              <Section icon={MessageSquare} title={t('am.comments')} count={d.comments.length}>
                {d.comments.length === 0 ? <Empty text={t('am.noComments')} /> : d.comments.map((c) => (
                  <Link key={c.id} to={c.link} className="flex items-start gap-3 px-5 py-3 transition hover:bg-zinc-50">
                    <Avatar name={c.user.name} src={c.user.avatar} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] text-zinc-500">
                        <span className="font-medium text-zinc-900">{c.user.name}</span> · {t(`am.kind.${c.kind}`)}: <span className="text-zinc-800">{c.target.title}</span>
                        {c.client ? ` · ${c.client.companyName}` : ''}
                      </span>
                      <span className="mt-0.5 line-clamp-2 block whitespace-pre-line text-[13.5px] text-zinc-700">{c.comment}</span>
                      <span className="mt-1 block text-xs text-zinc-400">{fmt.relative(c.createdAt)}</span>
                    </span>
                  </Link>
                ))}
              </Section>
            </div>

            <Section icon={Users} title={t('am.team')} count={d.team.length}>
              {d.team.length === 0 ? <Empty text={t('am.noTeam')} /> : d.team.map((m) => {
                const tone = LOAD_TONE[m.indicator];
                return (
                  <div key={m.user.id} className="space-y-2 px-5 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={m.user.name} src={m.user.avatar} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-medium text-zinc-900">{m.user.name}</span>
                        <span className="block truncate text-xs text-zinc-500">
                          {t('am.openTasks', { count: m.openTasks })}
                          {m.overdueTasks > 0 && <span className="text-rose-600"> · {t('am.overdueCount', { count: m.overdueTasks })}</span>}
                          {' · '}{t('am.logged', { hours: fmt.number(m.loggedHours) })}
                        </span>
                      </span>
                      <Badge tone={tone.badge}>{label('loadIndicator', m.indicator)}</Badge>
                    </div>
                    <ProgressBar value={m.plannedHours} max={Math.max(m.weeklyCapacityHours, 1)} tone={tone.bar} label={t('am.hoursOfCapacity', { planned: fmt.number(m.plannedHours), capacity: fmt.number(m.weeklyCapacityHours) })} />
                  </div>
                );
              })}
            </Section>
          </div>
        </>
      )}
    </div>
  );
}
