import { useState } from 'react';
import { PRIORITIES, TASK_VISIBILITIES } from '@shared/enums';
import { WORK_TYPES } from '@shared/workTypes';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import type { SpaceTree } from '@/api/types.tasks';
import type { Task } from '@/api/types.work';
import { useI18n } from '@/i18n';
import { fieldErrors, fieldText } from '@/i18n/errors';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select, Textarea } from '@/components/ui/Form';
import { Modal } from '@/components/ui/Modal';
import { useCampaignOptions, useClientOptions, useProjectOptions } from '@/components/shared/options';
import { PiecesInput } from '@/components/tasks/Pieces';
import { PeoplePicker, TagInput, useAssignable } from '@/components/tasks/taskUi';

/**
 * Owner: Projects & tasks group. Create a task, optionally pre-linked to a list / client / project / parent task.
 * Links are only suggestions: the server derives the client from the list / project and refuses anything out of scope.
 */
export function TaskFormModal({ open, onClose, defaultClientId, defaultProjectId, defaultListId, defaultStatus, parentId, onCreated }: {
  open: boolean; onClose: () => void; defaultClientId?: string; defaultProjectId?: string; defaultListId?: string; defaultStatus?: string; parentId?: string; onCreated?: (task: Task) => void;
}) {
  const { t, label, fmt } = useI18n();
  const [f, setF] = useState({
    title: '', description: '', listId: defaultListId ?? '',
    clientId: defaultClientId ?? '', projectId: defaultProjectId ?? '', campaignId: '',
    assigneeIds: [] as string[], priority: 'NORMAL' as (typeof PRIORITIES)[number], startDate: '', dueDate: '', dueTime: '', estimatedHours: '',
    visibility: 'INTERNAL' as (typeof TASK_VISIBILITIES)[number], tags: [] as string[], workType: '', units: '1', reviewerId: '',
  });
  const pieces = Math.max(1, Math.round(Number(f.units)) || 1);
  // a reel is picked by length, which fills the estimate: under a minute = 1 hour, over = 2 hours (for each piece)
  const [workChoice, setWorkChoice] = useState('');
  const pickWork = (v: string) => {
    setWorkChoice(v);
    if (v === 'REEL_SHORT' || v === 'REEL_LONG') setF((s) => ({ ...s, workType: 'REEL', estimatedHours: String((v === 'REEL_SHORT' ? 1 : 2) * pieces) }));
    else setF((s) => ({ ...s, workType: v }));
  };
  const setPieces = (v: string) => {
    const next = Math.max(1, Math.round(Number(v)) || 1);
    const each = workChoice === 'REEL_SHORT' ? 1 : workChoice === 'REEL_LONG' ? 2 : 0;
    setF((s) => ({ ...s, units: v, ...(each && Number(s.estimatedHours) === each * pieces ? { estimatedHours: String(each * next) } : {}) }));
  };
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const tree = useApi<SpaceTree>(open && !parentId ? '/spaces/tree' : null);
  const lists = (tree.data?.items ?? []).flatMap((s) => [...s.lists, ...s.folders.flatMap((x) => x.lists)].map((l) => ({ ...l, label: `${s.name} / ${l.name}`, clientId: s.clientId })));
  const list = lists.find((l) => l.id === f.listId);
  const listFixesClient = !!list?.clientId || !!list?.projectId;
  const fixedProject = !!defaultProjectId || !!parentId || !!list?.projectId;
  const fixedClient = !!defaultClientId || !!parentId || listFixesClient;
  const clientForPeople = f.clientId || list?.clientId || undefined;
  const { clients } = useClientOptions(open && !fixedClient && !fixedProject);
  const { projects } = useProjectOptions(clientForPeople, open && !fixedProject && !!clientForPeople);
  const { campaigns } = useCampaignOptions(f.clientId || undefined, open && !!f.clientId && !parentId);
  const people = useAssignable(clientForPeople, open, true);

  const save = useAction(
    () => api.post<{ item: Task }>('/tasks', {
      title: f.title, description: f.description || null, parentId: parentId || undefined,
      listId: parentId ? undefined : f.listId || null,
      projectId: parentId || list?.projectId ? undefined : f.projectId || null,
      clientId: parentId || listFixesClient || f.projectId ? undefined : (f.clientId || null),
      campaignId: parentId ? undefined : f.campaignId || null,
      assigneeIds: f.assigneeIds, priority: f.priority, startDate: f.startDate || null, dueDate: f.dueDate || null, dueTime: (f.dueDate && f.dueTime) || null,
      estimatedHours: f.estimatedHours !== '' ? Number(f.estimatedHours) : null, visibility: f.visibility, tags: f.tags,
      workType: f.workType || null, units: pieces, reviewerId: f.reviewerId || null,
      ...(defaultStatus && (parentId || defaultStatus !== 'DONE') ? { status: defaultStatus } : {}), // closing needs proof, which comes after the task exists
    }),
    { success: t('work.task.created'), onSuccess: (res) => { onClose(); onCreated?.(res.item); } },
  );
  // a top-level task needs who does it, who reviews it, and the day and hour it is due (subtasks inherit from their parent)
  const needsPlan = !parentId;
  // ...and the client + project it belongs to (a list or the page it was opened from may already fix them)
  const projectMissing = needsPlan && !fixedProject && !f.projectId;
  const planMissing = needsPlan && (f.assigneeIds.length === 0 || !f.dueDate || !f.dueTime || !f.reviewerId || projectMissing);
  const errs = fieldErrors(save.error);
  const err = (k: string) => fieldText(t, errs[k]);

  return (
    <Modal
      open={open} onClose={onClose} size="lg" title={parentId ? t('tasks.newSubtask') : t('work.task.new')}
      footer={<><Button variant="secondary" onClick={onClose} className="max-sm:h-11">{t('common.cancel')}</Button><Button onClick={() => save.mutate(undefined)} loading={save.isPending} disabled={!f.title.trim() || planMissing} className="max-sm:h-11">{t('work.task.create')}</Button></>}
    >
      <form onSubmit={(e) => { e.preventDefault(); if (!planMissing) save.mutate(undefined); }} className="grid gap-4 sm:grid-cols-2">
        <Field label={t('work.task.title')} required error={err('title')} className="sm:col-span-2">{(id) => <Input id={id} value={f.title} onChange={(e) => set('title', e.target.value)} invalid={!!errs.title} maxLength={200} />}</Field>
        {!parentId && (
          <Field label={t('tasks.list')} hint={t('common.optional')} error={err('listId')} className="sm:col-span-2">
            {(id) => (
              <Select id={id} value={f.listId} onChange={(e) => { set('listId', e.target.value); setF((p) => ({ ...p, assigneeIds: [], reviewerId: '' })); }} invalid={!!errs.listId}>
                <option value="">{t('tasks.noList')}</option>
                {lists.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </Select>
            )}
          </Field>
        )}
        {!fixedClient && !fixedProject && (
          <Field label={t('common.client')} required={needsPlan} error={err('clientId')}>
            {(id) => (
              <Select id={id} value={f.clientId} onChange={(e) => { set('clientId', e.target.value); set('projectId', ''); set('campaignId', ''); setF((p) => ({ ...p, assigneeIds: [], reviewerId: '' })); }} invalid={!!errs.clientId}>
                <option value="">{t('common.select')}</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.companyName}</option>)}
              </Select>
            )}
          </Field>
        )}
        {!fixedProject && (
          <Field label={t('common.project')} required={needsPlan} error={err('projectId')}>
            {(id) => (
              <Select id={id} value={f.projectId} onChange={(e) => set('projectId', e.target.value)} disabled={!clientForPeople} invalid={!!errs.projectId}>
                <option value="">{t('common.select')}</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            )}
          </Field>
        )}
        {!parentId && (
          <Field label={t('common.campaign')} hint={t('common.optional')} error={err('campaignId')}>
            {(id) => (
              <Select id={id} value={f.campaignId} onChange={(e) => set('campaignId', e.target.value)} disabled={!f.clientId} invalid={!!errs.campaignId}>
                <option value="">{t('request.noCampaign')}</option>
                {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Field label={t('tasks.assignees')} required={needsPlan} hint={needsPlan ? undefined : t('common.optional')} error={err('assigneeIds') ?? err('assignedToId')} className="sm:col-span-2">{() => <PeoplePicker value={f.assigneeIds} people={people} onChange={(ids) => set('assigneeIds', ids)} />}</Field>
        <Field label={t('cat.units')} required={needsPlan} error={err('units')} hint={t('cat.unitsAsk')}>{(id) => <PiecesInput id={id} value={f.units} onChange={setPieces} invalid={!!errs.units} />}</Field>
        <Field label={t('tasks.reviewer')} required={needsPlan} hint={needsPlan ? undefined : t('common.optional')} error={err('reviewerId')}>{(id) => <Select id={id} value={f.reviewerId} onChange={(e) => set('reviewerId', e.target.value)} invalid={!!errs.reviewerId}><option value="">{t('common.select')}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
        <p className="-mt-2 rounded-lg bg-brand-50 px-3 py-2 text-sm font-medium text-brand-800 sm:col-span-2" data-testid="pieces-line">{t('cat.countsAs', { n: fmt.number(pieces) })}</p>
        <Field label={t('common.priority')}>{(id) => <Select id={id} value={f.priority} onChange={(e) => set('priority', e.target.value as typeof f.priority)}>{PRIORITIES.map((s) => <option key={s} value={s}>{label('priority', s)}</option>)}</Select>}</Field>
        <Field label={t('tasks.visibility')} hint={t('tasks.visibilityHint')} error={err('visibility')}>{(id) => <Select id={id} value={f.visibility} onChange={(e) => set('visibility', e.target.value as typeof f.visibility)}>{TASK_VISIBILITIES.map((s) => <option key={s} value={s}>{label('taskVisibility', s)}</option>)}</Select>}</Field>
        <Field label={t('tasks.startDate')} hint={t('common.optional')} error={err('startDate')}>{(id) => <Input id={id} type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} />}</Field>
        <Field label={t('common.dueDate')} required={needsPlan} error={err('dueDate') ?? err('dueTime')} hint={needsPlan ? t('tasks.dueTimeNeeded') : t('common.optional')}>{(id) => (
          <div className="flex gap-2">
            <Input id={id} type="date" value={f.dueDate} min={f.startDate || undefined} onChange={(e) => set('dueDate', e.target.value)} invalid={!!errs.dueDate} className="min-w-0 flex-1" />
            <div className="w-32 shrink-0 max-sm:w-36"><Input type="time" aria-label={t('tasks.dueTime')} value={f.dueTime} disabled={!f.dueDate} onChange={(e) => set('dueTime', e.target.value)} dir="ltr" /></div>
          </div>
        )}</Field>
        <Field label={t('work.task.estimatedHours')} error={err('estimatedHours')} hint={t('common.optional')}>{(id) => <Input id={id} type="number" min={0} step="0.25" dir="ltr" value={f.estimatedHours} onChange={(e) => set('estimatedHours', e.target.value)} invalid={!!errs.estimatedHours} className="text-start" />}</Field>
        <Field label={t('cat.workType')} hint={t('common.optional')} error={err('workType')}>{(id) => <Select id={id} value={workChoice} onChange={(e) => pickWork(e.target.value)}><option value="">{t('cat.noWorkType')}</option>{WORK_TYPES.flatMap((w) => (w === 'REEL' ? [<option key="REEL_SHORT" value="REEL_SHORT">{t('cat.reelShort')}</option>, <option key="REEL_LONG" value="REEL_LONG">{t('cat.reelLong')}</option>] : [<option key={w} value={w}>{label('workType', w)}</option>]))}</Select>}</Field>
        <Field label={t('tasks.tags')} hint={t('common.optional')}>{() => <TagInput value={f.tags} onChange={(v) => set('tags', v)} />}</Field>
        <Field label={t('common.description')} error={err('description')} className="sm:col-span-2">{(id) => <Textarea id={id} value={f.description} onChange={(e) => set('description', e.target.value)} />}</Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}
