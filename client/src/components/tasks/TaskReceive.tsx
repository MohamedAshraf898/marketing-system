import { CheckCheck, Inbox, Send } from 'lucide-react';
import { api } from '@/api/client';
import { useAction } from '@/api/hooks';
import type { Task } from '@/api/types.work';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

/** Executor task flow: "Received" (استلمت) and "Deliver" (تسليم). The API enforces who may do what. */

const isAssignee = (task: Task, userId: string | undefined) => !!userId && (task.assignedToId === userId || task.assignees.some((a) => a.id === userId));

/** "Received" / "Not received yet" chip. Only for open tasks that have someone assigned. */
export function ReceivedBadge({ task, compact }: { task: Task; compact?: boolean }) {
  const { t, fmt } = useI18n();
  if (task.receivedAt === undefined || (!task.assignedToId && task.assignees.length === 0)) return null;
  if (task.receivedAt) {
    if (compact) return null; // rows only flag what still needs attention
    return <Badge tone="teal"><span title={t('tasks.receivedOn', { when: fmt.dateTime(task.receivedAt) })}>{t('tasks.received')}</span></Badge>;
  }
  if (task.status === 'DONE') return null;
  return <Badge tone="amber">{t('tasks.notReceived')}</Badge>;
}

/** The assignee's "Received" button (hidden once received or for anyone else). */
export function ReceiveButton({ task, size = 'sm' }: { task: Task; size?: 'sm' | 'md' }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const receive = useAction(() => api.post(`/tasks/${task.id}/receive`), { success: t('tasks.receivedToast') });
  if (task.receivedAt !== null || task.status !== 'TODO' || !isAssignee(task, user?.id)) return null;
  return (
    <Button size={size} variant="secondary" icon={<Inbox className="size-4" />} loading={receive.isPending} title={t('tasks.receiveHint')} onClick={(e) => { e.stopPropagation(); receive.mutate(undefined); }}>
      {t('tasks.receive')}
    </Button>
  );
}

/** "Deliver": REVIEW when the task has a reviewer, otherwise DONE (the normal status change). */
export function DeliverButton({ task, size = 'sm' }: { task: Task; size?: 'sm' | 'md' }) {
  const { t } = useI18n();
  const toReview = !!task.reviewerId;
  const deliver = useAction(() => api.patch(`/tasks/${task.id}`, { status: toReview ? 'REVIEW' : 'DONE' }), { success: toReview ? t('tasks.deliveredReview') : t('tasks.deliveredDone') });
  if (!task.permissions.canWork || task.status === 'DONE' || task.status === 'REVIEW') return null;
  return (
    <Button size={size} variant="success" icon={toReview ? <Send className="size-4" /> : <CheckCheck className="size-4" />} loading={deliver.isPending} title={t('tasks.deliverHint')} onClick={(e) => { e.stopPropagation(); deliver.mutate(undefined); }}>
      {t('tasks.deliver')}
    </Button>
  );
}
