// Owner: catalogRequests. /my-requests - staff requests by type (task postponement + administrative requests to the owner).
import { useState } from 'react';
import { Check, ClipboardList, Plus, X } from 'lucide-react';
import { api } from '@/api/client';
import type { Meta } from '@/api/types';
import { useAction, useApi } from '@/api/hooks';
import { useI18n } from '@/i18n';
import { Avatar } from '@/components/ui/Avatar';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { FilterSelect, useEnumOptions } from '@/components/ui/Filters';
import { Field, Input, Select, Textarea } from '@/components/ui/Form';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { Tabs } from '@/components/ui/Tabs';
import { Linkify } from '@/components/ui/Linkify';

export const STAFF_REQUEST_TYPES = ['TASK_POSTPONE', 'SALARY_RAISE', 'ADVANCE', 'EQUIPMENT', 'OTHER'] as const;
export type StaffRequestType = (typeof STAFF_REQUEST_TYPES)[number];
const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;

export interface StaffRequestRow {
  id: string;
  type: StaffRequestType;
  status: (typeof STATUSES)[number];
  reason: string;
  requester: { id: string; name: string; avatar: string | null; jobTitle: string | null };
  task: { id: string; title: string; dueDate: string | null; client: { id: string; companyName: string } | null } | null;
  requestedDate: string | null;
  amount: number | null;
  reviewer: { id: string; name: string } | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
  permissions: { canDecide: boolean; canCancel: boolean };
}
interface ListResponse { items: StaffRequestRow[]; meta: Meta; pendingReview: number; canReview: boolean }
interface MyTask { id: string; title: string; dueDate: string | null; clientName: string | null }

const day = (d: string) => `${d.slice(0, 10)}T00:00:00Z`;

function RequestList({ rows, showPerson }: { rows: StaffRequestRow[]; showPerson: boolean }) {
  const { t, fmt, label } = useI18n();
  const [deciding, setDeciding] = useState<{ row: StaffRequestRow; decision: 'approve' | 'reject' } | null>(null);
  const [cancelling, setCancelling] = useState<StaffRequestRow | null>(null);
  const cancel = useAction((id: string) => api.post(`/staff-requests/${id}/cancel`, {}), { success: t('sreq.cancelled'), onSuccess: () => setCancelling(null) });
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
          {showPerson && <Avatar name={r.requester.name} size="sm" />}
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-zinc-900">
              {showPerson && <span>{r.requester.name} ·</span>}
              <Badge tone="violet" dot={false}>{label('staffRequestType', r.type)}</Badge>
              {r.task && <span className="truncate">{r.task.title}{r.task.client ? ` · ${r.task.client.companyName}` : ''}</span>}
              <span className="text-xs font-normal text-zinc-400">{fmt.date(r.createdAt)}</span>
            </p>
            {r.type === 'TASK_POSTPONE' && r.requestedDate && (
              <p className="mt-0.5 text-xs text-amber-700">{t('sreq.postponeTo', { from: r.task?.dueDate ? fmt.date(day(r.task.dueDate)) : t('sreq.noDue'), to: fmt.date(day(r.requestedDate)) })}</p>
            )}
            {r.amount != null && <p className="mt-0.5 text-xs text-zinc-600">{t('sreq.amountLine', { amount: fmt.money(r.amount) })}</p>}
            <p className="mt-1 whitespace-pre-line text-sm text-zinc-700"><Linkify text={r.reason} /></p>
            {r.reviewNote && <p className="mt-1 text-xs text-zinc-600">{t('sreq.noteLine', { note: r.reviewNote })}</p>}
            {r.reviewer && r.reviewedAt && <p className="mt-0.5 text-xs text-zinc-400">{t('sreq.decidedBy', { name: r.reviewer.name, when: fmt.dateTime(r.reviewedAt) })}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge group="leaveStatus" value={r.status} />
            {r.permissions.canDecide && (
              <>
                <Button size="sm" variant="success" icon={<Check className="size-3.5" />} onClick={() => setDeciding({ row: r, decision: 'approve' })}>{t('sreq.approve')}</Button>
                <Button size="sm" variant="secondary" icon={<X className="size-3.5" />} onClick={() => setDeciding({ row: r, decision: 'reject' })}>{t('sreq.reject')}</Button>
              </>
            )}
            {r.permissions.canCancel && <Button size="sm" variant="ghost" onClick={() => setCancelling(r)}>{t('sreq.cancel')}</Button>}
          </div>
        </li>
      ))}
      {deciding && <DecideModal row={deciding.row} decision={deciding.decision} onClose={() => setDeciding(null)} />}
      <ConfirmDialog open={!!cancelling} onClose={() => setCancelling(null)} onConfirm={() => cancelling && cancel.mutate(cancelling.id)} loading={cancel.isPending} title={t('sreq.cancelTitle')} message={t('sreq.cancelMessage')} confirmLabel={t('sreq.cancel')} />
    </ul>
  );
}

function DecideModal({ row, decision, onClose }: { row: StaffRequestRow; decision: 'approve' | 'reject'; onClose: () => void }) {
  const { t } = useI18n();
  const [note, setNote] = useState('');
  const save = useAction(() => api.post(`/staff-requests/${row.id}/${decision}`, { note: note.trim() || null }), { success: t(decision === 'approve' ? 'sreq.approved' : 'sreq.rejected'), onSuccess: onClose });
  return (
    <Modal open onClose={onClose} size="sm" title={t(decision === 'approve' ? 'sreq.decideTitle' : 'sreq.rejectTitle')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button variant={decision === 'approve' ? 'success' : 'danger'} loading={save.isPending} onClick={() => save.mutate(undefined)}>{t(decision === 'approve' ? 'sreq.approve' : 'sreq.reject')}</Button></>}>
      <Field label={t('sreq.note')}>{(id) => <Textarea id={id} rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} autoFocus />}</Field>
    </Modal>
  );
}

/** "New request" form. `task` prefills a postponement (from the task drawer). */
export function StaffRequestModal({ task, onClose }: { task?: { id: string; title: string; dueDate: string | null }; onClose: () => void }) {
  const { t, fmt, label } = useI18n();
  const [type, setType] = useState<StaffRequestType>('TASK_POSTPONE');
  const [taskId, setTaskId] = useState(task?.id ?? '');
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const tasks = useApi<{ items: MyTask[] }>(type === 'TASK_POSTPONE' && !task ? '/staff-requests/my-tasks' : null);
  const picked = task ?? tasks.data?.items.find((x) => x.id === taskId);
  const minDate = picked?.dueDate ? new Date(Date.parse(day(picked.dueDate)) + 86_400_000).toISOString().slice(0, 10) : undefined;
  const money = type === 'SALARY_RAISE' || type === 'ADVANCE';
  const amountNum = amount.trim() ? Number(amount) : null;
  const valid = reason.trim().length >= 3 && (type !== 'TASK_POSTPONE' || (!!taskId && !!date && (!minDate || date >= minDate))) && (type !== 'ADVANCE' || (amountNum != null && amountNum > 0)) && (amountNum == null || amountNum > 0);
  const save = useAction(() => {
    const body: Record<string, unknown> = { type, reason: reason.trim() };
    if (type === 'TASK_POSTPONE') Object.assign(body, { taskId, requestedDate: date });
    if (money && amountNum != null) body.amount = amountNum;
    return api.post('/staff-requests', body);
  }, { success: t('sreq.sent'), onSuccess: onClose });
  const typeOptions = task ? (['TASK_POSTPONE'] as const) : STAFF_REQUEST_TYPES;

  return (
    <Modal open onClose={onClose} size="sm" title={task ? t('sreq.requestPostpone') : t('sreq.new')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate(undefined)}>{t('sreq.send')}</Button></>}>
      <div className="space-y-4">
        {!task && (
          <Field label={t('sreq.type')} required>{(id) => (
            <Select id={id} value={type} onChange={(e) => setType(e.target.value as StaffRequestType)}>
              {typeOptions.map((x) => <option key={x} value={x}>{label('staffRequestType', x)}</option>)}
            </Select>
          )}</Field>
        )}
        {type === 'TASK_POSTPONE' && (
          <>
            {task ? (
              <p className="text-sm font-medium text-zinc-900">{task.title}</p>
            ) : (
              <Field label={t('sreq.task')} required hint={tasks.data && !tasks.data.items.length ? t('sreq.noTasks') : undefined}>{(id) => (
                <Select id={id} value={taskId} onChange={(e) => { setTaskId(e.target.value); setDate(''); }}>
                  <option value="">{t('sreq.pickTask')}</option>
                  {tasks.data?.items.map((x) => <option key={x.id} value={x.id}>{x.title}{x.clientName ? ` · ${x.clientName}` : ''}</option>)}
                </Select>
              )}</Field>
            )}
            {picked && <p className="text-xs text-zinc-500">{picked.dueDate ? t('sreq.currentDue', { date: fmt.date(day(picked.dueDate)) }) : t('sreq.noDue')}</p>}
            <Field label={t('sreq.newDate')} required>{(id) => <Input id={id} type="date" value={date} min={minDate} onChange={(e) => setDate(e.target.value)} />}</Field>
          </>
        )}
        {money && (
          <Field label={type === 'ADVANCE' ? t('sreq.amount') : t('sreq.amountOptional')} required={type === 'ADVANCE'}>{(id) => <Input id={id} type="number" min={0} step="any" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
        )}
        <Field label={t('sreq.reason')} required hint={type !== 'TASK_POSTPONE' ? t('sreq.adminOnly') : undefined}>{(id) => <Textarea id={id} rows={4} value={reason} placeholder={t('sreq.reasonHint')} onChange={(e) => setReason(e.target.value)} maxLength={2000} />}</Field>
      </div>
    </Modal>
  );
}

type Box = 'mine' | 'review';

export function MyRequestsPage() {
  const { t } = useI18n();
  const [box, setBox] = useState<Box>('mine');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const list = useApi<ListResponse>('/staff-requests', { box, status: status || undefined, page });
  const statusOptions = useEnumOptions('leaveStatus', STATUSES);
  const canReview = !!list.data?.canReview;
  const switchBox = (b: Box) => { setBox(b); setPage(1); setStatus(b === 'review' ? 'PENDING' : ''); };

  return (
    <div className="space-y-6">
      <PageHeader title={t('sreq.title')} subtitle={t('sreq.subtitle')} actions={<Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>{t('sreq.new')}</Button>} />
      {(canReview || box === 'review') && (
        <Tabs<Box> value={box} onChange={switchBox} tabs={[{ id: 'mine', label: t('sreq.tab.mine') }, { id: 'review', label: t('sreq.tab.review'), count: list.data?.pendingReview || undefined }]} />
      )}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-3 sm:px-6">
          <span className="text-xs text-zinc-500">{box === 'review' && list.data?.pendingReview ? t('sreq.pendingCount', { n: list.data.pendingReview }) : null}</span>
          <FilterSelect value={status} onChange={(v) => { setStatus(v); setPage(1); }} allLabel={t('common.allStatuses')} options={statusOptions} />
        </div>
        <div className="border-t border-line">
          {list.isError ? <ErrorState onRetry={() => void list.refetch()} /> : list.isLoading ? <SkeletonRows rows={3} /> : !list.data?.items.length ? (
            <EmptyState compact icon={ClipboardList} title={box === 'review' ? t('sreq.noneToReview') : t('sreq.none')} />
          ) : (
            <>
              <RequestList rows={list.data.items} showPerson={box === 'review'} />
              <div className="px-5 pb-4"><Pagination meta={list.data.meta} onPage={setPage} /></div>
            </>
          )}
        </div>
      </Card>
      {creating && <StaffRequestModal onClose={() => setCreating(false)} />}
    </div>
  );
}
