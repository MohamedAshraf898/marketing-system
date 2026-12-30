import { useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardList, Flame, Inbox, Plus, Target } from 'lucide-react';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import type { MyOverview } from '@/api/types.tasks';
import type { Task } from '@/api/types.work';
import { useAuth } from '@/auth/AuthContext';
import { useI18n, type TKey } from '@/i18n';
import { StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonCards } from '@/components/ui/Feedback';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatCard } from '@/components/ui/StatCard';
import { Segmented } from '@/components/ui/Tabs';
import { cx } from '@/components/ui/cx';
import { tzOffsetMin } from '@/components/shared/timer';
import { TaskTimerButton } from '@/components/shared/TaskTimerButton';
import { TaskFormModal } from '@/components/forms/TaskFormModal';
import { PiecesBadge } from '@/components/tasks/Pieces';
import { TaskDrawer } from '@/components/tasks/TaskDrawer';
import { TaskStatusPill } from '@/components/tasks/taskUi';
import { DeliverButton, ReceiveButton, ReceivedBadge } from '@/components/tasks/TaskReceive';
import { EntityTrail } from '@/components/ui/EntityLink';

type Bucket = 'overdue' | 'dueToday' | 'upcoming' | 'urgent' | 'highPriority' | 'noDueDate' | 'completed';

/** One task row with one-tap "done" (mobile friendly). */
function TaskRow({ task, onOpen }: { task: Task; onOpen: () => void }) {
  const { t, fmt } = useI18n();
  const done = useAction(() => api.patch(`/tasks/${task.id}`, { status: task.status === 'DONE' ? 'TODO' : 'DONE' }), { success: task.status === 'DONE' ? t('tasks.reopened') : t('tasks.completed') });
  return (
    <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
      <input type="checkbox" className="size-5 accent-[var(--color-brand-600)]" checked={task.status === 'DONE'} disabled={!task.permissions.canWork || done.isPending} onChange={() => done.mutate(undefined)} aria-label={t('tasks.markDone')} />
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-start">
        <p className={cx('truncate text-sm font-medium', task.status === 'DONE' ? 'text-zinc-400 line-through' : 'text-zinc-900')}>{task.title}<PiecesBadge task={task} /></p>
        <p className="truncate text-xs text-zinc-500"><EntityTrail parts={[{ kind: 'client', id: task.client?.id, name: task.client?.companyName }, { kind: 'project', id: task.project?.id, name: task.project?.name }]} />{task.parent ? ` · ↳ ${task.parent.title}` : ''}</p>
        <span className="mt-1 hidden flex-wrap items-center gap-1.5 sm:flex"><TaskStatusPill status={task.status} custom={task.customStatus} /><ReceivedBadge task={task} compact /></span>
      </button>
      <span className="flex shrink-0 items-center gap-1.5"><ReceiveButton task={task} /><DeliverButton task={task} /></span>
      <StatusBadge group="priority" value={task.priority} className="max-lg:hidden" />
      {task.dueDate && <span className={cx('shrink-0 text-xs tabular', task.overdue ? 'font-medium text-rose-600' : 'text-zinc-500')}>{fmt.due(task.dueDate, task.dueTime)}</span>}
      <span className="max-sm:hidden"><TaskTimerButton taskId={task.id} compact /></span>
    </li>
  );
}

/** Executor counter: today's tasks done out of today's tasks ("3 of 5"), plus received vs not received. */
function TodayCounter({ counts, loading }: { counts?: MyOverview['counts']; loading: boolean }) {
  const { t, fmt } = useI18n();
  const total = counts?.dueTodayTotal ?? 0;
  const done = counts?.dueTodayDone ?? 0;
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <Card className="mb-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex min-w-[12rem] flex-1 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><Target className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-zinc-500">{t('tasks.today.title')} · {t('tasks.today.hint')}</p>
            <p className="text-xl font-semibold text-zinc-900 tabular">{loading ? '…' : t('tasks.today.progress', { done: fmt.number(done), total: fmt.number(total) })}</p>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-100"><div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} /></div>
          </div>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-teal-50 px-2.5 py-1.5 text-teal-800"><CheckCircle2 className="size-4" />{t('tasks.kpi.received')}: <b className="tabular">{fmt.number(counts?.received ?? 0)}</b></span>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-amber-900"><Inbox className="size-4" />{t('tasks.kpi.notReceived')}: <b className="tabular">{fmt.number(counts?.notReceived ?? 0)}</b></span>
        </div>
      </div>
    </Card>
  );
}

/** Everything assigned to me, in actionable buckets. */
export function MyTasksPage() {
  const { t, fmt } = useI18n();
  const { can } = useAuth();
  const q = useApi<MyOverview>('/tasks/my-overview', { tz: tzOffsetMin(), take: 20 });
  const [bucket, setBucket] = useState<Bucket>('dueToday');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const c = q.data?.counts;
  const buckets: Array<{ id: Bucket; label: TKey; n?: number }> = [
    { id: 'overdue', label: 'tasks.bucket.overdue', n: c?.overdue }, { id: 'dueToday', label: 'tasks.bucket.dueToday', n: c?.dueToday },
    { id: 'upcoming', label: 'tasks.bucket.upcoming', n: c?.upcoming }, { id: 'urgent', label: 'tasks.bucket.urgent', n: c?.urgent },
    { id: 'highPriority', label: 'tasks.bucket.highPriority', n: c?.highPriority }, { id: 'noDueDate', label: 'tasks.bucket.noDueDate', n: c?.noDueDate },
    { id: 'completed', label: 'tasks.bucket.completed', n: c?.completedThisWeek },
  ];
  const items = q.data?.lists[bucket] ?? [];

  return (
    <div>
      <PageHeader title={t('nav.myTasks')} subtitle={t('tasks.mySubtitle')} actions={can('tasks.create') && <Button variant="brand" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>{t('work.task.new')}</Button>} />
      {q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : (
        <>
          <TodayCounter counts={c} loading={q.isLoading} />
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label={t('tasks.kpi.myTasks')} value={fmt.number(c?.assigned ?? 0)} icon={ClipboardList} tone="brand" loading={q.isLoading} />
            <StatCard label={t('tasks.kpi.dueToday')} value={fmt.number(c?.dueToday ?? 0)} icon={CalendarClock} tone="sky" loading={q.isLoading} />
            <StatCard label={t('tasks.kpi.overdue')} value={fmt.number(c?.overdue ?? 0)} icon={AlertTriangle} tone="amber" loading={q.isLoading} />
            <StatCard label={t('tasks.kpi.completedWeek')} value={fmt.number(c?.completedThisWeek ?? 0)} icon={CheckCircle2} tone="emerald" loading={q.isLoading} />
          </div>
          <div className="mb-4 overflow-x-auto"><Segmented value={bucket} onChange={setBucket} options={buckets.map((b) => ({ id: b.id, label: <span className="whitespace-nowrap">{t(b.label)}{b.n !== undefined ? ` · ${fmt.number(b.n)}` : ''}</span> }))} /></div>
          {q.isLoading ? <SkeletonCards count={2} /> : (
            <Card className="overflow-hidden">
              <CardHeader title={t(buckets.find((b) => b.id === bucket)!.label)} subtitle={bucket === 'urgent' || bucket === 'highPriority' ? undefined : undefined} action={bucket === 'urgent' ? <Flame className="size-4 text-rose-500" /> : undefined} />
              {items.length === 0 ? <EmptyState compact icon={CheckCircle2} title={t('tasks.bucketEmpty')} /> : <ul className="mt-3 divide-y divide-line border-t border-line">{items.map((x) => <TaskRow key={x.id} task={x} onOpen={() => setOpen(x.id)} />)}</ul>}
            </Card>
          )}
        </>
      )}
      {creating && <TaskFormModal open onClose={() => setCreating(false)} onCreated={(tk) => setOpen(tk.id)} />}
      <TaskDrawer taskId={open} open={!!open} onClose={() => setOpen(null)} onDeleted={() => setOpen(null)} />
    </div>
  );
}
