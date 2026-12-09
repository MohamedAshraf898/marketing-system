import { useState } from 'react';
import { Check, Pencil, Scale, X } from 'lucide-react';
import { LEAVE_STATUSES } from '@shared/enums';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import type { AttendanceRecord, LateAppealResponse, LateAppealRow } from '@/api/types.attendance';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { Avatar } from '@/components/ui/Avatar';
import { StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { FilterSelect, useEnumOptions } from '@/components/ui/Filters';
import { Field, Textarea } from '@/components/ui/Form';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { Pagination } from '@/components/ui/Pagination';
import { useClockTime, useMinutes } from '@/components/attendance/attendanceUi';
import { Linkify } from '@/components/ui/Linkify';

function AppealList({ rows, showPerson, onReject, onChange }: { rows: LateAppealRow[]; showPerson: boolean; onReject: (r: LateAppealRow) => void; onChange: (r: LateAppealRow) => void }) {
  const { t, fmt } = useI18n();
  const mins = useMinutes();
  const clock = useClockTime();
  const [withdrawing, setWithdrawing] = useState<LateAppealRow | null>(null);
  const approve = useAction((id: string) => api.post(`/late-appeals/${id}/approve`, {}), { success: t('appeal.approved') });
  const withdraw = useAction((id: string) => api.del(`/late-appeals/${id}`), { success: t('appeal.withdrawn'), onSuccess: () => setWithdrawing(null) });
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
          {showPerson && <Avatar name={r.user.name} size="sm" />}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-zinc-900">{showPerson && <span>{r.user.name} · </span>}{fmt.date(`${r.date}T00:00:00Z`)}</p>
            <p className="mt-0.5 text-xs text-amber-700">{t('appeal.lateBy', { late: mins(r.lateMinutes), time: clock(r.checkInAt) })}</p>
            <p className="mt-1 whitespace-pre-line text-sm text-zinc-700"><Linkify text={r.reason} /></p>
            {r.status === 'REJECTED' && r.rejectionReason && <p className="mt-1 text-xs text-rose-700">{t('appeal.rejectedBecause', { reason: r.rejectionReason })}</p>}
            {r.reviewedBy && <p className="mt-0.5 text-xs text-zinc-400">{t('appeal.reviewedBy', { name: r.reviewedBy.name, when: fmt.dateTime(r.reviewedAt) })}</p>}
            {r.editedBy && r.editedAt && <p className="mt-0.5 text-xs text-amber-700">{t('appeal.editedBy', { name: r.editedBy.name, when: fmt.dateTime(r.editedAt) })}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge group="leaveStatus" value={r.status} />
            {r.permissions.canDecide && (
              <>
                <Button size="sm" variant="success" icon={<Check className="size-3.5" />} loading={approve.isPending && approve.variables === r.id} onClick={() => approve.mutate(r.id)}>{t('appeal.approve')}</Button>
                <Button size="sm" variant="secondary" icon={<X className="size-3.5" />} onClick={() => onReject(r)}>{t('appeal.reject')}</Button>
              </>
            )}
            {r.permissions.canChange && <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} onClick={() => onChange(r)}>{t('appeal.change')}</Button>}
            {r.permissions.canWithdraw && <Button size="sm" variant="ghost" onClick={() => setWithdrawing(r)}>{t('appeal.withdraw')}</Button>}
          </div>
        </li>
      ))}
      <ConfirmDialog open={!!withdrawing} onClose={() => setWithdrawing(null)} onConfirm={() => withdrawing && withdraw.mutate(withdrawing.id)} loading={withdraw.isPending} title={t('appeal.withdrawTitle')} message={t('appeal.withdrawMessage')} confirmLabel={t('appeal.withdraw')} />
    </ul>
  );
}

/** تظلمات: my appeals against late days + (for approvers) the review queue. Accepting one removes that day's lateness. */
export function AppealsTab() {
  const { t } = useI18n();
  const { can } = useAuth();
  const approver = can('leave.approve') || can('attendance.view_all');
  const [page, setPage] = useState(1);
  const [teamPage, setTeamPage] = useState(1);
  const [status, setStatus] = useState(can('leave.approve') ? 'PENDING' : '');
  const [rejecting, setRejecting] = useState<LateAppealRow | null>(null);
  const [changing, setChanging] = useState<LateAppealRow | null>(null);
  const mine = useApi<LateAppealResponse>(can('attendance.track') ? '/late-appeals' : null, { mine: 1, page });
  const team = useApi<LateAppealResponse>(approver ? '/late-appeals' : null, { status, page: teamPage });
  const statusOptions = useEnumOptions('leaveStatus', LEAVE_STATUSES);

  return (
    <div className="space-y-6">
      {approver && (
        <Card className="overflow-hidden">
          <CardHeader title={t('appeal.team')} subtitle={team.data?.pendingCount ? t('appeal.pendingCount', { n: team.data.pendingCount }) : undefined} action={<FilterSelect value={status} onChange={(v) => { setStatus(v); setTeamPage(1); }} allLabel={t('common.allStatuses')} options={statusOptions} />} />
          <div className="mt-3 border-t border-line">
            {team.isError ? <ErrorState onRetry={() => void team.refetch()} /> : team.isLoading ? <SkeletonRows rows={3} /> : !team.data?.items.length ? <EmptyState compact icon={Scale} title={t('appeal.noneToReview')} /> : (
              <>
                <AppealList rows={team.data.items} showPerson onReject={setRejecting} onChange={setChanging} />
                <div className="px-5 pb-4"><Pagination meta={team.data.meta} onPage={setTeamPage} /></div>
              </>
            )}
          </div>
        </Card>
      )}
      {can('attendance.track') && (
        <Card className="overflow-hidden">
          <CardHeader title={t('appeal.mine')} />
          <div className="mt-3 border-t border-line">
            {mine.isError ? <ErrorState onRetry={() => void mine.refetch()} /> : mine.isLoading ? <SkeletonRows rows={2} /> : !mine.data?.items.length ? <EmptyState compact icon={Scale} title={t('appeal.none')} /> : (
              <>
                <AppealList rows={mine.data.items} showPerson={false} onReject={setRejecting} onChange={setChanging} />
                <div className="px-5 pb-4"><Pagination meta={mine.data.meta} onPage={setPage} /></div>
              </>
            )}
          </div>
        </Card>
      )}
      {rejecting && <RejectAppealModal row={rejecting} onClose={() => setRejecting(null)} />}
      {changing && <ChangeDecisionModal row={changing} onClose={() => setChanging(null)} />}
    </div>
  );
}

/** The "تظلم" form for one late day of my own. */
export function AppealModal({ day, onClose }: { day: AttendanceRecord; onClose: () => void }) {
  const { t, fmt } = useI18n();
  const mins = useMinutes();
  const [reason, setReason] = useState('');
  const save = useAction(() => api.post('/late-appeals', { attendanceId: day.id, reason }), { success: t('appeal.sent'), onSuccess: onClose });
  return (
    <Modal open onClose={onClose} size="sm" title={t('appeal.title')} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={save.isPending} disabled={reason.trim().length < 3} onClick={() => save.mutate(undefined)}>{t('appeal.submit')}</Button></>}>
      <p className="mb-4 text-sm text-zinc-600">{t('appeal.intro', { late: mins(day.lateMinutes), date: fmt.date(`${day.date}T00:00:00Z`) })}</p>
      <Field label={t('appeal.reason')} required>{(id) => <Textarea id={id} rows={4} value={reason} placeholder={t('appeal.reasonHint')} onChange={(e) => setReason(e.target.value)} maxLength={1000} autoFocus />}</Field>
    </Modal>
  );
}

function RejectAppealModal({ row, onClose }: { row: LateAppealRow; onClose: () => void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const save = useAction(() => api.post(`/late-appeals/${row.id}/reject`, { reason: reason.trim() || null }), { success: t('appeal.rejected'), onSuccess: onClose });
  return (
    <Modal open onClose={onClose} size="sm" title={t('appeal.rejectTitle', { name: row.user.name })} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button variant="danger" loading={save.isPending} onClick={() => save.mutate(undefined)}>{t('appeal.reject')}</Button></>}>
      <Field label={t('appeal.rejectReason')}>{(id) => <Textarea id={id} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />}</Field>
    </Modal>
  );
}

type NewDecision = 'APPROVED' | 'REJECTED' | 'PENDING';

/** Change a decision already made: accept, reject (with an optional reason) or cancel it (back to pending). */
function ChangeDecisionModal({ row, onClose }: { row: LateAppealRow; onClose: () => void }) {
  const { t } = useI18n();
  const choices = (['APPROVED', 'REJECTED', 'PENDING'] as const).filter((s) => s !== row.status || s === 'REJECTED');
  const [status, setStatus] = useState<NewDecision>(row.status === 'APPROVED' ? 'REJECTED' : 'APPROVED');
  const [reason, setReason] = useState(row.rejectionReason ?? '');
  const save = useAction(() => api.post(`/late-appeals/${row.id}/change`, { status, reason: status === 'REJECTED' ? reason.trim() || null : null }), { success: t('appeal.changed'), onSuccess: onClose });
  const label: Record<NewDecision, string> = { APPROVED: t('appeal.toApproved'), REJECTED: t('appeal.toRejected'), PENDING: t('appeal.toPending') };
  const hint: Record<NewDecision, string> = { APPROVED: t('appeal.toApprovedHint'), REJECTED: t('appeal.toRejectedHint'), PENDING: t('appeal.toPendingHint') };
  const unchanged = status === row.status && (reason.trim() || null) === row.rejectionReason;
  return (
    <Modal open onClose={onClose} size="sm" title={t('appeal.changeTitle', { name: row.user.name })} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button variant={status === 'APPROVED' ? 'success' : status === 'REJECTED' ? 'danger' : 'primary'} loading={save.isPending} disabled={unchanged} onClick={() => save.mutate(undefined)}>{t('appeal.changeSave')}</Button></>}>
      <p className="mb-2 text-sm font-medium text-zinc-700">{t('appeal.changeTo')}</p>
      <div className="space-y-2">
        {choices.map((c) => (
          <label key={c} className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 ${status === c ? 'border-brand-400 bg-brand-50/50' : 'border-line'}`}>
            <input type="radio" name="decision" className="mt-1" checked={status === c} onChange={() => setStatus(c)} />
            <span>
              <span className="block text-sm font-medium text-zinc-900">{label[c]}</span>
              <span className="block text-xs text-zinc-500">{hint[c]}</span>
            </span>
          </label>
        ))}
      </div>
      {status === 'REJECTED' && <div className="mt-4"><Field label={t('appeal.rejectReason')}>{(id) => <Textarea id={id} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />}</Field></div>}
    </Modal>
  );
}
