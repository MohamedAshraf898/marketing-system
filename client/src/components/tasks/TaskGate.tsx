// Two rules stop a status change: a task starts only with a reviewer, and closes only with proof (a file or a link).
// Wherever it was pressed (drawer, board, list, My tasks), the API answers with one of these codes; this window asks for
// what is missing and then repeats the change.
import { useEffect, useState } from 'react';
import { Link2, UserCheck } from 'lucide-react';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import { uploadFile } from '@/api/upload';
import type { Task } from '@/api/types.work';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { Button } from '@/components/ui/Button';
import { FilePicker } from '@/components/ui/FilePicker';
import { Field, Input, Select } from '@/components/ui/Form';
import { Modal } from '@/components/ui/Modal';
import { TASK_GATE_EVENT, type TaskGateDetail } from './taskGateEvent';
import { useAssignable } from './taskUi';

export function TaskGate() {
  const [gate, setGate] = useState<TaskGateDetail | null>(null);
  useEffect(() => {
    const on = (e: Event) => setGate((e as CustomEvent<TaskGateDetail>).detail);
    window.addEventListener(TASK_GATE_EVENT, on);
    return () => window.removeEventListener(TASK_GATE_EVENT, on);
  }, []);
  if (!gate) return null;
  const close = () => setGate(null);
  return gate.code === 'TASK_PROOF_REQUIRED' ? <ProofModal key={gate.taskId} gate={gate} onClose={close} /> : <ReviewerModal key={gate.taskId} gate={gate} onClose={close} />;
}

const asLink = (v: string) => { const s = v.trim(); return /^https?:\/\//i.test(s) ? s : `https://${s}`; };
const isLink = (v: string) => /^(https?:\/\/)?[^\s/]+\.[^\s]{2,}$/i.test(v.trim());

function ProofModal({ gate, onClose }: { gate: TaskGateDetail; onClose: () => void }) {
  const { t } = useI18n();
  const q = useApi<{ item: Task }>(`/tasks/${gate.taskId}`);
  const task = q.data?.item;
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const save = useAction(async () => {
    if (link.trim()) await api.post(`/tasks/${gate.taskId}/comments`, { comment: asLink(link) });
    if (file) await uploadFile(file, { taskId: gate.taskId });
    // saved now: if closing itself fails, pressing again must not add the same proof twice
    setLink('');
    setFile(null);
    return api.patch(`/tasks/${gate.taskId}`, { status: gate.status });
  }, { success: t('tasks.completed'), onSuccess: onClose });
  const bad = !!link.trim() && !isLink(link);
  return (
    <Modal open onClose={onClose} title={t('tasks.proofTitle')} description={task?.title}
      footer={<><Button variant="secondary" onClick={onClose} className="max-sm:h-11">{t('common.cancel')}</Button><Button variant="success" onClick={() => save.mutate(undefined)} loading={save.isPending} disabled={bad || (!link.trim() && !file)} className="max-sm:h-11">{t('tasks.proofClose')}</Button></>}>
      <div className="space-y-4">
        <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900"><Link2 className="mt-0.5 size-4 shrink-0" />{t('tasks.proofHint')}</p>
        <Field label={t('tasks.proofLink')} error={bad ? t('validation.invalid_url') : undefined}>{(id) => <Input id={id} type="url" dir="ltr" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} invalid={bad} maxLength={1900} />}</Field>
        {task?.clientId && <Field label={t('tasks.proofFile')}>{() => <FilePicker file={file} onChange={setFile} />}</Field>}
      </div>
    </Modal>
  );
}

function ReviewerModal({ gate, onClose }: { gate: TaskGateDetail; onClose: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const q = useApi<{ item: Task }>(`/tasks/${gate.taskId}`);
  const task = q.data?.item;
  const people = useAssignable(task?.clientId, !!task, true).filter((p) => p.id !== user?.id && !task?.assignees.some((a) => a.id === p.id));
  const [id, setId] = useState('');
  const save = useAction(() => api.patch(`/tasks/${gate.taskId}`, { reviewerId: id, status: gate.status }), { success: t('work.task.updated'), onSuccess: onClose });
  return (
    <Modal open onClose={onClose} size="sm" title={t('tasks.needReviewerTitle')} description={task?.title}
      footer={<><Button variant="secondary" onClick={onClose} className="max-sm:h-11">{t('common.cancel')}</Button><Button onClick={() => save.mutate(undefined)} loading={save.isPending} disabled={!id} className="max-sm:h-11">{t('tasks.needReviewerGo')}</Button></>}>
      <Field label={t('tasks.reviewer')} required hint={t('tasks.needReviewerHint')}>
        {(fid) => <span className="flex items-center gap-2"><UserCheck className="size-5 shrink-0 text-brand-600" /><Select id={fid} value={id} onChange={(e) => setId(e.target.value)}><option value="">{t('common.select')}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></span>}
      </Field>
    </Modal>
  );
}
