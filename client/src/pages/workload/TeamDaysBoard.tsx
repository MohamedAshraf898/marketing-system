import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronDown, Info, Users } from 'lucide-react';
import { useApi } from '@/api/hooks';
import { useI18n } from '@/i18n';
import { Avatar } from '@/components/ui/Avatar';
import { Badge, StatusBadge, type Tone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { ProgressBar } from '@/components/ui/Progress';
import { PiecesBadge } from '@/components/tasks/Pieces';
import { cx } from '@/components/ui/cx';
import { useTimeFormat } from '@/components/shared/timer';

type DayState = 'OFF' | 'FREE' | 'ROOM' | 'FULL' | 'OVER';
interface DayTask { id: string; title: string; status: string; dueDate: string | null; dueTime: string | null; hours: number | null; units?: number; overdue: boolean; client: { id: string; companyName: string } | null }
interface Day { date: string; state: DayState; off: 'WEEKEND' | 'HOLIDAY' | 'LEAVE' | null; capacityHours: number; hours: number; freeHours: number; tasks: number; noEstimate: number; overdue: number; items: DayTask[] }
interface Row { user: { id: string; name: string; role: string; jobTitle: string | null; avatar: string | null }; today: Day; tomorrow: Day }
interface DaysResponse { today: string; tomorrow: string; items: Row[] }

const STATE_TONE: Record<DayState, Tone> = { FREE: 'green', ROOM: 'blue', FULL: 'amber', OVER: 'red', OFF: 'neutral' };
const BAR_TONE: Record<DayState, 'green' | 'blue' | 'amber' | 'red' | 'zinc'> = { FREE: 'green', ROOM: 'blue', FULL: 'amber', OVER: 'red', OFF: 'zinc' };

function DayCell({ d }: { d: Day }) {
  const { t, fmt } = useI18n();
  const n = (x: number) => fmt.number(Math.round(x * 10) / 10);
  if (d.state === 'OFF') {
    return (
      <div className="flex h-full flex-wrap items-center gap-2">
        <Badge tone="neutral">{t(`days.off.${d.off ?? 'WEEKEND'}` as const)}</Badge>
        {/* work still due on a day off is worth knowing about */}
        {d.tasks > 0 && <span className="text-xs font-medium text-amber-700">{t('days.dueOnOff', { n: fmt.number(d.tasks) })}</span>}
      </div>
    );
  }
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge tone={STATE_TONE[d.state]}>{t(`days.state.${d.state}` as const)}</Badge>
        <span className="text-[13px] font-medium tabular text-zinc-800">{t('days.hoursOf', { h: n(d.hours), cap: n(d.capacityHours) })}</span>
      </div>
      <ProgressBar value={d.hours} max={Math.max(d.capacityHours, 0.01)} tone={BAR_TONE[d.state]} size="sm" />
      <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-zinc-500">
        {d.freeHours > 0 && <span className="font-medium text-emerald-700">{t('days.freeHours', { h: n(d.freeHours) })}</span>}
        {d.tasks === 0 && <span>{t('days.noTasks')}</span>}
        {d.overdue > 0 && <span className="inline-flex items-center gap-1 font-medium text-rose-600"><AlertTriangle className="size-3" />{t('days.overdue', { n: fmt.number(d.overdue) })}</span>}
        {d.noEstimate > 0 && <span className="text-amber-700">{t('days.noEstimate', { n: fmt.number(d.noEstimate) })}</span>}
      </p>
    </div>
  );
}

function TaskList({ title, d }: { title: string; d: Day }) {
  const { t, fmt } = useI18n();
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-xs font-semibold text-zinc-500">{title}</p>
      {d.items.length === 0 ? <p className="text-sm text-zinc-400">{t('days.none')}</p> : (
        <ul className="space-y-1.5">
          {d.items.map((x) => (
            <li key={x.id}>
              <Link to={`/tasks?open=${x.id}`} className="flex items-center gap-2 rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm hover:border-zinc-300">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-zinc-800">{x.title}<PiecesBadge task={x} /></span>
                  <span className="block truncate text-xs text-zinc-400">
                    {x.overdue && <span className="font-medium text-rose-600">{t('common.overdue')}{x.client ? ' · ' : ''}</span>}{x.client?.companyName}
                  </span>
                </span>
                <span className="shrink-0 text-xs tabular text-zinc-500">{x.hours === null ? '—' : `${fmt.number(x.hours)} ${t('time.hoursShort')}`}</span>
                <StatusBadge group="taskStatus" value={x.status} className="hidden sm:inline-flex" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Who is free today and tomorrow: hours of tasks due against the hours each person works that day (workload.view). */
export function TeamDaysBoard() {
  const { t, fmt } = useI18n();
  const tf = useTimeFormat();
  const q = useApi<DaysResponse>('/workload/days');
  const [open, setOpen] = useState<string | null>(null);
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  if (q.isLoading || !q.data) return <SkeletonRows />;
  const rows = q.data.items;
  const count = (k: 'today' | 'tomorrow', s: DayState) => rows.filter((r) => r[k].state === s).length;
  const dayName = (key: string) => tf.day(key, { weekday: 'long', day: 'numeric', month: 'short' });

  return (
    <div className="space-y-4" data-testid="team-days">
      <div className="grid gap-3 sm:grid-cols-2">
        {(['today', 'tomorrow'] as const).map((k) => (
          <Card key={k} className="px-4 py-3.5">
            <p className="text-sm font-semibold text-zinc-900">{t(k === 'today' ? 'days.today' : 'days.tomorrow')} <span className="font-normal text-zinc-400">· {dayName(q.data[k])}</span></p>
            <div className="mt-2 flex flex-wrap gap-2">
              {(['FREE', 'ROOM', 'FULL', 'OVER', 'OFF'] as const).map((s) => count(k, s) > 0 && (
                <Badge key={s} tone={STATE_TONE[s]}>{t(`days.state.${s}` as const)}: {fmt.number(count(k, s))}</Badge>
              ))}
            </div>
          </Card>
        ))}
      </div>

      {rows.length === 0 ? <Card><EmptyState icon={Users} title={t('days.empty')} description={t('days.emptyHint')} /></Card> : (
        <Card className="overflow-hidden">
          <div className="hidden grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)_2rem] gap-5 border-b border-line bg-zinc-50 px-5 py-2.5 text-xs font-semibold text-zinc-500 md:grid">
            <span>{t('days.member')}</span><span>{t('days.today')}</span><span>{t('days.tomorrow')}</span><span />
          </div>
          <ul className="divide-y divide-line">
            {rows.map((r) => {
              const isOpen = open === r.user.id;
              return (
                <li key={r.user.id}>
                  <button type="button" onClick={() => setOpen(isOpen ? null : r.user.id)} aria-expanded={isOpen}
                    className="grid w-full gap-3 px-5 py-3.5 text-start transition hover:bg-zinc-50 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)_2rem] md:items-center md:gap-5">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={r.user.name} src={r.user.avatar} size="md" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-zinc-900">{r.user.name}</p>
                        {r.user.jobTitle && <p className="truncate text-xs text-zinc-500">{r.user.jobTitle}</p>}
                      </div>
                    </div>
                    <div className="min-w-0"><p className="mb-1 text-[11px] font-medium text-zinc-400 md:hidden">{t('days.today')}</p><DayCell d={r.today} /></div>
                    <div className="min-w-0"><p className="mb-1 text-[11px] font-medium text-zinc-400 md:hidden">{t('days.tomorrow')}</p><DayCell d={r.tomorrow} /></div>
                    <ChevronDown className={cx('hidden size-4 text-zinc-400 transition md:block', isOpen && 'rotate-180')} />
                  </button>
                  {isOpen && (
                    <div className="grid gap-4 bg-zinc-50/70 px-5 pb-4 pt-1 md:grid-cols-2">
                      <TaskList title={`${t('days.tasksOf')} · ${t('days.today')}`} d={r.today} />
                      <TaskList title={`${t('days.tasksOf')} · ${t('days.tomorrow')}`} d={r.tomorrow} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <div className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-sky-950">
        <Info className="mt-0.5 size-4 shrink-0" />
        <div><p className="text-sm font-medium">{t('days.howTitle')}</p><p className="text-[13px] leading-relaxed text-sky-900/90">{t('days.how')}</p></div>
      </div>
    </div>
  );
}
