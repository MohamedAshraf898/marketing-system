// teamChat: /team-chat - internal staff chat. Left: groups + direct messages. Right: the open thread (?c=<channelId>).
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Info, LogOut, MessageCirclePlus, MessagesSquare, Pencil, Search, Shield, Trash2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { errorText } from '@/i18n/errors';
import { Avatar } from '@/components/ui/Avatar';
import { Button, IconButton } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, Skeleton, Spinner } from '@/components/ui/Feedback';
import { Field, Input, Textarea } from '@/components/ui/Form';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { useToast } from '@/components/ui/Toast';
import { cx } from '@/components/ui/cx';
import {
  TEAM_CHANNELS_KEY, TEAM_UNREAD_KEY, TeamThread, useTeamChannels, useTeamPeople, type TeamChannel, type TeamPerson,
} from '@/components/teamChat/TeamChat';

const HEIGHT = 'h-[calc(100dvh-13rem)] min-h-[440px]';

export function TeamChatPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const selected = params.get('c');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState<'group' | 'direct' | null>(null);
  const [panel, setPanel] = useState(false);
  const list = useTeamChannels();

  const select = (id: string | null) => { setPanel(false); setParams(id ? { c: id } : {}, { replace: !!selected }); };
  const refresh = () => { void qc.invalidateQueries({ queryKey: TEAM_CHANNELS_KEY }); void qc.invalidateQueries({ queryKey: TEAM_UNREAD_KEY }); };
  const opened = (c: TeamChannel) => {
    qc.setQueryData<{ items: TeamChannel[] }>(TEAM_CHANNELS_KEY, (old) => (old ? { items: [c, ...old.items.filter((x) => x.id !== c.id)] } : { items: [c] }));
    refresh();
    setModal(null);
    select(c.id);
  };

  const items = list.data?.items ?? [];
  const current = items.find((c) => c.id === selected) ?? null;
  // a deep link to a chat that is not in the list (yet): refetch once
  useEffect(() => { if (selected && list.isSuccess && !current) void list.refetch(); }, [selected, list.isSuccess, current]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('teamChat.title')}
        subtitle={t('teamChat.subtitle')}
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<Users className="size-4" />} onClick={() => setModal('group')}>{t('teamChat.newGroup')}</Button>
            <Button size="sm" icon={<MessageCirclePlus className="size-4" />} onClick={() => setModal('direct')}>{t('teamChat.newMessage')}</Button>
          </>
        }
      />
      <Card className={cx('flex overflow-hidden', HEIGHT)}>
        {/* channel list (hidden on phones while a thread is open) */}
        <aside className={cx('flex w-full shrink-0 flex-col border-line md:w-80 md:border-e', selected && 'hidden md:flex')}>
          <div className="border-b border-line p-3">
            <label className="relative block">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t('teamChat.search')}
                className="h-9 w-full rounded-xl border border-line-strong bg-white ps-9 pe-3 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
              />
            </label>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.isLoading ? (
              <div className="space-y-2 p-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-14 rounded-xl" />)}</div>
            ) : list.isError ? (
              <div className="p-3"><ErrorState onRetry={() => void list.refetch()} /></div>
            ) : (
              <ChannelList items={items} q={q} selected={selected} onSelect={select} />
            )}
          </div>
        </aside>

        {/* thread */}
        <section className={cx('relative min-w-0 flex-1 flex-col', selected ? 'flex' : 'hidden md:flex')}>
          {selected && current ? (
            <div className="flex min-h-0 flex-1">
              <TeamThread
                key={current.id}
                channel={current}
                className={cx('min-h-0 min-w-0 flex-1', panel && 'max-xl:hidden')}
                header={<ThreadHeader channel={current} onBack={() => select(null)} onInfo={() => setPanel((p) => !p)} />}
              />
              {panel && (
                <MembersPanel
                  channel={current}
                  onClose={() => setPanel(false)}
                  onChanged={refresh}
                  onGone={() => { refresh(); select(null); }}
                />
              )}
            </div>
          ) : selected && (list.isLoading || list.isFetching) ? (
            <div className="flex flex-1 items-center justify-center"><Spinner /></div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center">
              {selected && (
                <button onClick={() => select(null)} className="mb-2 flex items-center gap-1.5 text-sm font-medium text-zinc-600 md:hidden">
                  <ArrowLeft className="size-4 rtl:-scale-x-100" /> {t('chat.back')}
                </button>
              )}
              <EmptyState icon={MessagesSquare} title={t('teamChat.pick')} description={t('teamChat.pickHint')} />
            </div>
          )}
        </section>
      </Card>

      <NewGroupModal open={modal === 'group'} onClose={() => setModal(null)} onCreated={opened} />
      <NewDirectModal open={modal === 'direct'} onClose={() => setModal(null)} onOpened={opened} />
    </div>
  );
}

// ───────────────────────── list ─────────────────────────

function ChannelList({ items, q, selected, onSelect }: { items: TeamChannel[]; q: string; selected: string | null; onSelect: (id: string) => void }) {
  const { t } = useI18n();
  const term = q.trim().toLowerCase();
  const match = (c: TeamChannel) => !term || c.name.toLowerCase().includes(term) || (c.kind === 'GROUP' && c.members.some((m) => m.name.toLowerCase().includes(term)));
  const groups = items.filter((c) => c.kind === 'GROUP' && match(c));
  const directs = items.filter((c) => c.kind === 'DIRECT' && match(c));
  if (!items.length) return <EmptyState icon={MessagesSquare} title={t('teamChat.noChannels')} description={t('teamChat.noChannelsHint')} compact />;
  if (!groups.length && !directs.length) return <EmptyState icon={Search} title={t('teamChat.noMatches')} compact />;
  const unreadOf = (list: TeamChannel[]) => list.reduce((a, c) => a + c.unread, 0);
  return (
    <div className="pb-2">
      {groups.length > 0 && <SectionTitle label={t('teamChat.groups')} unread={unreadOf(groups)} />}
      {groups.map((c) => <ChannelRow key={c.id} c={c} active={selected === c.id} onClick={() => onSelect(c.id)} />)}
      {directs.length > 0 && <SectionTitle label={t('teamChat.directs')} unread={unreadOf(directs)} />}
      {directs.map((c) => <ChannelRow key={c.id} c={c} active={selected === c.id} onClick={() => onSelect(c.id)} />)}
    </div>
  );
}

function SectionTitle({ label, unread }: { label: string; unread: number }) {
  return (
    <p className="flex items-center gap-2 px-4 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
      {label}
      {unread > 0 && <span className="rounded-full bg-brand-50 px-1.5 text-[10px] text-brand-700 tabular">{unread}</span>}
    </p>
  );
}

function ChannelAvatar({ c, size = 'md' }: { c: TeamChannel; size?: 'sm' | 'md' }) {
  if (c.kind === 'DIRECT') return <Avatar name={c.other?.name ?? c.name} src={c.other?.avatar} size={size} />;
  return (
    <span className={cx('flex shrink-0 items-center justify-center rounded-full bg-zinc-900 font-semibold text-white', size === 'md' ? 'size-10 text-sm' : 'size-8 text-xs')}>
      {c.name.trim().charAt(0).toUpperCase() || <Users className="size-4" />}
    </span>
  );
}

function ChannelRow({ c, active, onClick }: { c: TeamChannel; active: boolean; onClick: () => void }) {
  const { t, fmt } = useI18n();
  const { user } = useAuth();
  const last = c.lastMessage;
  const who = last ? (last.senderId === user?.id ? `${t('teamChat.you')}: ` : c.kind === 'GROUP' ? `${last.senderName.split(' ')[0]}: ` : '') : '';
  const lastText = last ? `${who}${last.deleted ? t('teamChat.deleted') : last.body || (last.voice ? t('teamChat.voiceMessage') : last.attachmentName ? `📎 ${last.attachmentName}` : '')}` : t('teamChat.noMessagesYet');
  return (
    <button onClick={onClick} className={cx('flex w-full items-center gap-3 px-3 py-2.5 text-start transition hover:bg-zinc-50', active && 'bg-brand-50/60 hover:bg-brand-50/60')}>
      <ChannelAvatar c={c} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span dir="auto" className={cx('truncate text-[13.5px]', c.unread ? 'font-semibold text-zinc-900' : 'font-medium text-zinc-800')}>{c.name}</span>
          {last && <span className="ms-auto shrink-0 text-[11px] text-zinc-400">{fmt.relative(last.createdAt)}</span>}
        </span>
        <span className="flex items-center gap-2">
          <span dir="auto" className={cx('truncate text-xs', c.unread ? 'text-zinc-700' : 'text-zinc-500', (!last || last.deleted) && 'italic')}>{lastText}</span>
          {c.unread > 0 && (
            <span className="ms-auto inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 px-1.5 text-[11px] font-semibold leading-5 text-white" aria-label={t('teamChat.unread', { n: c.unread })}>
              {c.unread > 99 ? '99+' : c.unread}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

// ───────────────────────── thread header + members panel ─────────────────────────

function ThreadHeader({ channel, onBack, onInfo }: { channel: TeamChannel; onBack: () => void; onInfo: () => void }) {
  const { t } = useI18n();
  const sub = channel.kind === 'GROUP' ? t('teamChat.members', { n: channel.memberCount }) : (channel.other?.jobTitle || t('teamChat.directWith'));
  return (
    <div className="flex items-center gap-2 border-b border-line px-2 py-2.5 sm:px-4">
      <IconButton label={t('chat.back')} onClick={onBack} className="md:hidden"><ArrowLeft className="size-5 rtl:-scale-x-100" /></IconButton>
      <button onClick={onInfo} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 text-start hover:bg-zinc-50">
        <ChannelAvatar c={channel} />
        <span className="min-w-0">
          <span dir="auto" className="block truncate text-[14.5px] font-semibold text-zinc-900">{channel.name}</span>
          <span className="block truncate text-xs text-zinc-500">
            {sub}
            {channel.kind === 'DIRECT' && channel.other && !channel.other.active && ` · ${t('teamChat.inactive')}`}
            {channel.kind === 'GROUP' && channel.description && ` · ${channel.description}`}
          </span>
        </span>
      </button>
      <IconButton label={t('teamChat.details')} onClick={onInfo}><Info className="size-5" /></IconButton>
    </div>
  );
}

function MembersPanel({ channel, onClose, onChanged, onGone }: { channel: TeamChannel; onClose: () => void; onChanged: () => void; onGone: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const manage = channel.kind === 'GROUP' && (channel.isAdmin || user?.role === 'ADMIN');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<'leave' | 'delete' | null>(null);

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    try {
      await fn();
      (after ?? onChanged)();
    } catch (err) {
      toast.error(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="flex w-full shrink-0 flex-col border-line bg-white xl:w-80 xl:border-s">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <p className="text-sm font-semibold text-zinc-900">{t('teamChat.details')}</p>
        <IconButton label={t('common.close')} onClick={onClose}><X className="size-5" /></IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mb-4 flex flex-col items-center text-center">
          <ChannelAvatar c={channel} />
          <p dir="auto" className="mt-2 font-semibold text-zinc-900">{channel.name}</p>
          {channel.kind === 'GROUP' && channel.description && <p dir="auto" className="mt-1 text-xs text-zinc-500">{channel.description}</p>}
          {manage && <Button variant="ghost" size="sm" className="mt-2" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(true)}>{t('teamChat.rename')}</Button>}
        </div>

        <div className="mb-2 flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{t('teamChat.membersTitle')} · {channel.memberCount}</p>
          {manage && <Button variant="ghost" size="sm" icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)}>{t('teamChat.addMembers')}</Button>}
        </div>
        <ul className="space-y-1">
          {channel.members.map((m) => (
            <li key={m.id} className="flex items-center gap-2.5 rounded-xl px-1.5 py-1.5 hover:bg-zinc-50">
              <Avatar name={m.name} src={m.avatar} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 truncate text-[13.5px] font-medium text-zinc-800">
                  {m.name}{m.id === user?.id && <span className="text-xs font-normal text-zinc-400">({t('teamChat.you')})</span>}
                  {m.isAdmin && channel.kind === 'GROUP' && <Shield className="size-3.5 shrink-0 text-brand-600" aria-label={t('teamChat.admin')} />}
                </span>
                <span className="block truncate text-xs text-zinc-500">{m.active ? (m.jobTitle || '') : t('teamChat.inactive')}</span>
              </span>
              {manage && m.id !== user?.id && (
                <IconButton label={t('teamChat.removeMember')} className="size-8 hover:text-rose-600" disabled={busy} onClick={() => void run(() => api.del(`/team-chat/groups/${channel.id}/members/${m.id}`))}>
                  <UserMinus className="size-4" />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      </div>
      {channel.kind === 'GROUP' && (
        <div className="space-y-2 border-t border-line p-4">
          <Button variant="secondary" className="w-full" icon={<LogOut className="size-4 rtl:-scale-x-100" />} onClick={() => setConfirm('leave')}>{t('teamChat.leave')}</Button>
          {manage && <Button variant="danger" className="w-full" icon={<Trash2 className="size-4" />} onClick={() => setConfirm('delete')}>{t('teamChat.deleteGroup')}</Button>}
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        loading={busy}
        title={confirm === 'delete' ? t('teamChat.deleteGroup') : t('teamChat.leave')}
        message={confirm === 'delete' ? t('teamChat.deleteGroupConfirm', { name: channel.name }) : t('teamChat.leaveConfirm', { name: channel.name })}
        confirmLabel={confirm === 'delete' ? t('common.delete') : t('teamChat.leave')}
        onConfirm={() => void run(
          () => (confirm === 'delete' ? api.del(`/team-chat/groups/${channel.id}`) : api.del(`/team-chat/groups/${channel.id}/members/${user?.id}`)),
          () => { setConfirm(null); onGone(); },
        )}
      />
      <PeoplePickerModal
        open={adding}
        title={t('teamChat.addMembers')}
        exclude={channel.members.map((m) => m.id)}
        confirmLabel={t('common.add')}
        loading={busy}
        onClose={() => setAdding(false)}
        onConfirm={(ids) => void run(() => api.post(`/team-chat/groups/${channel.id}/members`, { userIds: ids }), () => { setAdding(false); onChanged(); })}
      />
      <EditGroupModal open={editing} channel={channel} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged(); }} />
    </aside>
  );
}

// ───────────────────────── modals ─────────────────────────

function PeopleList({ people, selected, onToggle, single }: { people: TeamPerson[]; selected: string[]; onToggle: (p: TeamPerson) => void; single?: boolean }) {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const shown = people.filter((p) => !term || p.name.toLowerCase().includes(term) || (p.jobTitle ?? '').toLowerCase().includes(term));
  return (
    <div>
      <label className="relative mb-2 block">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('teamChat.searchPeople')} className="ps-9" autoFocus />
      </label>
      <ul className="max-h-72 space-y-0.5 overflow-y-auto">
        {shown.map((p) => {
          const on = selected.includes(p.id);
          return (
            <li key={p.id}>
              <button type="button" onClick={() => onToggle(p)} className={cx('flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-start hover:bg-zinc-50', on && 'bg-brand-50/60')}>
                <Avatar name={p.name} src={p.avatar} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-zinc-800">{p.name}</span>
                  {p.jobTitle && <span className="block truncate text-xs text-zinc-500">{p.jobTitle}</span>}
                </span>
                {!single && <span className={cx('flex size-5 shrink-0 items-center justify-center rounded-md border', on ? 'border-brand-600 bg-brand-600 text-white' : 'border-line-strong')}>{on && <Check className="size-3.5" />}</span>}
              </button>
            </li>
          );
        })}
        {shown.length === 0 && <li className="px-2 py-4 text-center text-sm text-zinc-400">{t('teamChat.noPeople')}</li>}
      </ul>
    </div>
  );
}

function PeoplePickerModal({ open, title, exclude, confirmLabel, loading, onClose, onConfirm }: {
  open: boolean; title: string; exclude: string[]; confirmLabel: string; loading?: boolean; onClose: () => void; onConfirm: (ids: string[]) => void;
}) {
  const { t } = useI18n();
  const people = useTeamPeople();
  const [sel, setSel] = useState<string[]>([]);
  useEffect(() => { if (open) setSel([]); }, [open]);
  const list = useMemo(() => (people.data?.items ?? []).filter((p) => !exclude.includes(p.id)), [people.data, exclude]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
        <Button loading={loading} disabled={!sel.length} onClick={() => onConfirm(sel)}>{confirmLabel}{sel.length ? ` (${sel.length})` : ''}</Button>
      </>}
    >
      {people.isLoading ? <Spinner /> : <PeopleList people={list} selected={sel} onToggle={(p) => setSel((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id]))} />}
    </Modal>
  );
}

function NewGroupModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: TeamChannel) => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const people = useTeamPeople();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setName(''); setDescription(''); setSel([]); } }, [open]);
  const list = (people.data?.items ?? []).filter((p) => p.id !== user?.id);

  const create = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const res = await api.post<{ item: TeamChannel }>('/team-chat/groups', { name: name.trim(), description: description.trim() || null, memberIds: sel });
      onCreated(res.item);
    } catch (err) {
      toast.error(errorText(t, err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('teamChat.newGroup')}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
        <Button loading={saving} disabled={!name.trim()} onClick={() => void create()}>{t('teamChat.createGroup')}</Button>
      </>}
    >
      <div className="space-y-4">
        <Field label={t('teamChat.groupName')} required>{(id) => <Input id={id} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('teamChat.groupDescription')}>{(id) => <Textarea id={id} rows={2} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />}</Field>
        <div>
          <p className="mb-1.5 text-sm font-medium text-zinc-700">{t('teamChat.pickMembers')} {sel.length > 0 && <span className="text-xs font-normal text-zinc-500">· {t('teamChat.selected', { n: sel.length })}</span>}</p>
          {people.isLoading ? <Spinner /> : <PeopleList people={list} selected={sel} onToggle={(p) => setSel((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id]))} />}
        </div>
      </div>
    </Modal>
  );
}

function NewDirectModal({ open, onClose, onOpened }: { open: boolean; onClose: () => void; onOpened: (c: TeamChannel) => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const people = useTeamPeople();
  const [busy, setBusy] = useState<string | null>(null);
  const list = (people.data?.items ?? []).filter((p) => p.id !== user?.id);
  const start = async (p: TeamPerson) => {
    if (busy) return;
    setBusy(p.id);
    try {
      const res = await api.post<{ item: TeamChannel }>('/team-chat/direct', { userId: p.id });
      onOpened(res.item);
    } catch (err) {
      toast.error(errorText(t, err));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={t('teamChat.newMessage')} description={t('teamChat.startChat')}>
      {people.isLoading ? <Spinner /> : <PeopleList single people={list} selected={busy ? [busy] : []} onToggle={(p) => void start(p)} />}
    </Modal>
  );
}

function EditGroupModal({ open, channel, onClose, onSaved }: { open: boolean; channel: TeamChannel; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState(channel.name);
  const [description, setDescription] = useState(channel.description ?? '');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setName(channel.name); setDescription(channel.description ?? ''); } }, [open, channel.name, channel.description]);
  const save = async () => {
    setSaving(true);
    try {
      await api.patch(`/team-chat/groups/${channel.id}`, { name: name.trim(), description: description.trim() || null });
      onSaved();
    } catch (err) {
      toast.error(errorText(t, err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('teamChat.rename')}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
        <Button loading={saving} disabled={!name.trim()} onClick={() => void save()}>{t('common.save')}</Button>
      </>}
    >
      <div className="space-y-4">
        <Field label={t('teamChat.groupName')} required>{(id) => <Input id={id} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('teamChat.groupDescription')}>{(id) => <Textarea id={id} rows={2} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}
