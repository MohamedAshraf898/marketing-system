// /complaints - شكاوى الفريق. A team member raises a problem someone else caused (who, what, when, task link) straight
// to the administrators; administrators analyse it and close it with an answer. Only the reporter and ADMINs see it.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Lock, Mail, MessageSquareWarning, Plus } from 'lucide-react';
import { api } from '@/api/client';
import type { Meta } from '@/api/types';
import { useAction, useApi } from '@/api/hooks';
import { useI18n } from '@/i18n';
import { Avatar } from '@/components/ui/Avatar';
import { StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { FilterSelect, useEnumOptions } from '@/components/ui/Filters';
import { Field, Input, Select, Textarea } from '@/components/ui/Form';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { Tabs } from '@/components/ui/Tabs';
import { Linkify } from '@/components/ui/Linkify';
import { useAuth } from '@/auth/AuthContext';

const STATUSES = ['NEW', 'IN_REVIEW', 'CLOSED'] as const;
type Status = (typeof STATUSES)[number];
type Person = { id: string; name: string; avatar: string | null; jobTitle: string | null };
export interface ComplaintRow {
  id: string; status: Status; reporter: Person; about: Person | null; aboutName: string | null;
  happenedOn: string; happenedTime: string | null; description: string;
  task: { id: string; title: string; client: { id: string; companyName: string } | null } | null; taskLink: string | null;
  analysis: string | null; outcome: string | null; reviewer: { id: string; name: string } | null; reviewedAt: string | null; createdAt: string;
  permissions: { canManage: boolean };
}
interface ListResponse { items: ComplaintRow[]; meta: Meta; box: 'all' | 'mine'; open: number; isAdmin: boolean; email: string }

const OTHER = '__other__';
const day = (d: string) => `${d.slice(0, 10)}T00:00:00Z`;
const today = () => new Date().toISOString().slice(0, 10);

function useWhen() {
  const { fmt } = useI18n();
  return (r: Pick<ComplaintRow, 'happenedOn' | 'happenedTime'>) => `${fmt.date(day(r.happenedOn))}${r.happenedTime ? ` · ${fmt.hm(r.happenedTime)}` : ''}`;
}

function NewComplaintModal({ email, onClose }: { email: string; onClose: () => void }) {
  const { t } = useI18n();
  const people = useApi<{ items: Array<{ id: string; name: string; jobTitle: string | null }> }>('/complaints/people');
  const [who, setWho] = useState('');
  const [whoName, setWhoName] = useState('');
  const [date, setDate] = useState(today());
  const [time, setTime] = useState('');
  const [what, setWhat] = useState('');
  const [link, setLink] = useState('');
  const valid = (who === OTHER ? whoName.trim().length > 1 : !!who) && !!date && what.trim().length >= 10;
  const save = useAction(() => api.post('/complaints', {
    ...(who === OTHER ? { aboutName: whoName.trim() } : { aboutUserId: who }),
    happenedOn: date, happenedTime: time || null, description: what.trim(), taskLink: link.trim() || null,
  }), { success: t('cmp.sent'), onSuccess: onClose });

  return (
    <Modal open onClose={onClose} size="md" title={t('cmp.new')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate(undefined)}>{t('cmp.send')}</Button></>}>
      <div className="space-y-4">
        <p className="flex items-start gap-2 rounded-xl bg-zinc-50 px-3 py-2.5 text-[13px] text-zinc-600"><Lock className="mt-0.5 size-3.5 shrink-0" />{t('cmp.private')}</p>
        <Field label={t('cmp.who')} required>{(id) => (
          <Select id={id} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">{t('cmp.pickWho')}</option>
            {people.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}{p.jobTitle ? ` · ${p.jobTitle}` : ''}</option>)}
            <option value={OTHER}>{t('cmp.whoOther')}</option>
          </Select>
        )}</Field>
        {who === OTHER && <Field label={t('cmp.whoName')} required>{(id) => <Input id={id} value={whoName} maxLength={120} onChange={(e) => setWhoName(e.target.value)} placeholder={t('cmp.whoNameHint')} />}</Field>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('cmp.date')} required>{(id) => <Input id={id} type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />}</Field>
          <Field label={t('cmp.time')}>{(id) => <Input id={id} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
        </div>
        <Field label={t('cmp.what')} required hint={t('cmp.whatHint')}>{(id) => <Textarea id={id} rows={5} value={what} maxLength={4000} onChange={(e) => setWhat(e.target.value)} placeholder={t('cmp.whatPlaceholder')} />}</Field>
        <Field label={t('cmp.taskLink')} hint={t('cmp.taskLinkHint')}>{(id) => <Input id={id} dir="ltr" value={link} maxLength={500} onChange={(e) => setLink(e.target.value)} placeholder="https://system.ogoperation.com/tasks?open=…" />}</Field>
        <p className="text-xs text-zinc-500">{t('cmp.orEmail')} <a href={`mailto:${email}`} className="font-medium text-brand-700 hover:underline" dir="ltr">{email}</a></p>
      </div>
    </Modal>
  );
}

function ComplaintModal({ row, onClose }: { row: ComplaintRow; onClose: () => void }) {
  const { t, fmt } = useI18n();
  const when = useWhen();
  const [status, setStatus] = useState<Status>(row.status === 'NEW' ? 'IN_REVIEW' : row.status);
  const [analysis, setAnalysis] = useState(row.analysis ?? '');
  const [outcome, setOutcome] = useState(row.outcome ?? '');
  const statusOptions = useEnumOptions('complaintStatus', STATUSES);
  const save = useAction(() => api.patch(`/complaints/${row.id}`, { status, analysis: analysis.trim(), outcome: outcome.trim() }), { success: t('cmp.saved'), onSuccess: onClose });
  const manage = row.permissions.canManage;
  const about = row.about?.name ?? row.aboutName ?? '—';
  const line = (k: string, v: React.ReactNode) => (
    <div className="grid grid-cols-[7rem_1fr] gap-3 py-1.5 text-sm"><dt className="text-zinc-500">{k}</dt><dd className="min-w-0 text-zinc-900">{v}</dd></div>
  );
  return (
    <Modal open onClose={onClose} size="md" title={t('cmp.detailTitle')}
      footer={manage ? <><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={save.isPending} onClick={() => save.mutate(undefined)}>{t('common.save')}</Button></> : <Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>}>
      <div className="space-y-4">
        <dl className="divide-y divide-line rounded-xl border border-line px-4">
          {line(t('cmp.status'), <StatusBadge group="complaintStatus" value={row.status} />)}
          {line(t('cmp.from'), row.reporter.name)}
          {line(t('cmp.about'), about)}
          {line(t('cmp.when'), when(row))}
          {(row.task || row.taskLink) && line(t('cmp.task'), row.task
            ? <Link to={`/tasks?open=${row.task.id}`} className="font-medium text-brand-700 hover:underline">{row.task.title}{row.task.client ? ` · ${row.task.client.companyName}` : ''}</Link>
            : <span className="break-all"><Linkify text={row.taskLink ?? ''} /></span>)}
          {line(t('cmp.sentAt'), fmt.dateTime(row.createdAt))}
        </dl>
        <div>
          <p className="mb-1 text-xs font-semibold text-zinc-500">{t('cmp.what')}</p>
          <p className="whitespace-pre-line rounded-xl bg-zinc-50 px-3 py-2.5 text-sm text-zinc-800"><Linkify text={row.description} /></p>
        </div>
        {manage ? (
          <>
            <Field label={t('cmp.status')}>{(id) => (
              <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as Status)}>
                {statusOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            )}</Field>
            <Field label={t('cmp.analysis')} hint={t('cmp.analysisHint')}>{(id) => <Textarea id={id} rows={4} value={analysis} maxLength={4000} onChange={(e) => setAnalysis(e.target.value)} />}</Field>
            <Field label={t('cmp.outcome')} hint={t('cmp.outcomeHint')}>{(id) => <Textarea id={id} rows={3} value={outcome} maxLength={2000} onChange={(e) => setOutcome(e.target.value)} />}</Field>
          </>
        ) : row.outcome ? (
          <div>
            <p className="mb-1 text-xs font-semibold text-zinc-500">{t('cmp.outcome')}</p>
            <p className="whitespace-pre-line rounded-xl bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">{row.outcome}</p>
          </div>
        ) : null}
        {row.reviewer && row.reviewedAt && <p className="text-xs text-zinc-400">{t('cmp.reviewedBy', { name: row.reviewer.name, when: fmt.dateTime(row.reviewedAt) })}</p>}
      </div>
    </Modal>
  );
}

export function ComplaintsPage() {
  const { t } = useI18n();
  const when = useWhen();
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [params, setParams] = useSearchParams();
  const [box, setBox] = useState<'all' | 'mine'>(isAdmin ? 'all' : 'mine');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const list = useApi<ListResponse>('/complaints', { box, status: status || undefined, page });
  const openId = params.get('open');
  const opened = useApi<{ item: ComplaintRow }>(openId ? `/complaints/${openId}` : null);
  const statusOptions = useEnumOptions('complaintStatus', STATUSES);
  const email = list.data?.email ?? 'team@ogoperation.com';
  const showPerson = box === 'all';
  const open = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set('open', id); else n.delete('open'); return n; }, { replace: true });

  return (
    <div className="space-y-6">
      <PageHeader title={t('cmp.title')} subtitle={isAdmin ? t('cmp.subtitleAdmin') : t('cmp.subtitle')}
        actions={<Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>{t('cmp.new')}</Button>} />

      <div className="flex flex-wrap items-start gap-3 rounded-2xl border border-line bg-white px-4 py-3">
        <Lock className="mt-0.5 size-4 shrink-0 text-zinc-500" />
        <p className="min-w-0 flex-1 text-[13px] leading-relaxed text-zinc-600">{t('cmp.privateLong')}</p>
        <a href={`mailto:${email}`} className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-2.5 py-1 text-[13px] font-medium text-zinc-800 hover:bg-zinc-200" dir="ltr"><Mail className="size-3.5" />{email}</a>
      </div>

      {isAdmin && (
        <Tabs<'all' | 'mine'> value={box} onChange={(b) => { setBox(b); setPage(1); }}
          tabs={[{ id: 'all', label: t('cmp.tab.all'), count: list.data?.open || undefined }, { id: 'mine', label: t('cmp.tab.mine') }]} />
      )}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-end gap-3 px-5 py-3 sm:px-6">
          <FilterSelect value={status} onChange={(v) => { setStatus(v); setPage(1); }} allLabel={t('common.allStatuses')} options={statusOptions} />
        </div>
        <div className="border-t border-line">
          {list.isError ? <ErrorState onRetry={() => void list.refetch()} /> : list.isLoading ? <SkeletonRows rows={3} /> : !list.data?.items.length ? (
            <EmptyState compact icon={MessageSquareWarning} title={showPerson ? t('cmp.noneAll') : t('cmp.none')} description={showPerson ? undefined : t('cmp.noneHint')} />
          ) : (
            <>
              <ul className="divide-y divide-line">
                {list.data.items.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => open(r.id)} className="flex w-full items-start gap-3 px-5 py-4 text-start transition hover:bg-zinc-50 sm:px-6">
                      {showPerson && <Avatar name={r.reporter.name} src={r.reporter.avatar} size="sm" />}
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-900">
                          {showPerson && <span className="font-semibold">{r.reporter.name}</span>}
                          <span className="text-zinc-500">{t('cmp.aboutLine', { name: r.about?.name ?? r.aboutName ?? '—' })}</span>
                          <span className="text-xs text-zinc-400">· {when(r)}</span>
                        </p>
                        <p className="mt-1 line-clamp-2 text-sm text-zinc-700">{r.description}</p>
                        {r.task && <p className="mt-1 truncate text-xs text-zinc-500">{t('cmp.task')}: {r.task.title}</p>}
                        {!showPerson && r.outcome && <p className="mt-1 line-clamp-1 text-xs text-emerald-700">{t('cmp.outcome')}: {r.outcome}</p>}
                      </div>
                      <StatusBadge group="complaintStatus" value={r.status} className="shrink-0" />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="px-5 pb-4"><Pagination meta={list.data.meta} onPage={setPage} /></div>
            </>
          )}
        </div>
      </Card>
      {creating && <NewComplaintModal email={email} onClose={() => setCreating(false)} />}
      {openId && opened.data?.item && <ComplaintModal key={opened.data.item.id} row={opened.data.item} onClose={() => open(null)} />}
    </div>
  );
}
