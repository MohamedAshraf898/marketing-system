// teamChat: internal staff chat - groups + direct messages (polling - no websockets on Cloudflare Workers).
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, MessagesSquare, Paperclip, Pencil, SendHorizontal, Trash2, Users, X } from 'lucide-react';
import { api, ApiClientError } from '@/api/client';
import { precheckFile } from '@/api/upload';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { errorText } from '@/i18n/errors';
import { Avatar } from '@/components/ui/Avatar';
import { Button, IconButton } from '@/components/ui/Button';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/Feedback';
import { Linkify } from '@/components/ui/Linkify';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cx } from '@/components/ui/cx';
import { ChatAttachment, ChatBubbleRow, ChatDayDivider, useDayLabel, useVisiblePolling } from '@/components/chat/Chat';
import { MicButton, VoiceRecorderBar, useVoiceRecorder, type VoiceRecording } from '@/components/chat/Voice';

// ───────────────────────── types ─────────────────────────

export interface TeamPerson { id: string; name: string; avatar: string | null; jobTitle: string | null; role: 'ADMIN' | 'TEAM'; active: boolean }
export interface TeamMember extends TeamPerson { isAdmin: boolean }
export interface TeamChannel {
  id: string; kind: 'GROUP' | 'DIRECT'; name: string; description: string | null; createdById: string; createdAt: string; lastMessageAt: string | null;
  isAdmin: boolean; unread: number; memberCount: number; members: TeamMember[]; other: TeamMember | null;
  lastMessage: { id: string; body: string; deleted: boolean; createdAt: string; senderId: string; senderName: string; voice?: boolean; attachmentName?: string | null } | null;
}
export interface TeamMessage {
  id: string; channelId: string; body: string; createdAt: string; editedAt: string | null; deleted: boolean; mentionAll: boolean;
  mentions: Array<{ id: string; name: string }>;
  sender: { id: string; name: string; avatar: string | null; jobTitle: string | null } | null;
  attachment: { name: string; mime: string; size: number; voice: boolean; durationMs: number | null } | null;
}
interface MessagesResponse { items: TeamMessage[]; changed: TeamMessage[]; hasMore: boolean; serverTime: string }
export interface TeamUnread { total: number; items: Array<{ channelId: string; unread: number }> }

const POLL_MS = 5000;
const UNREAD_POLL_MS = 30000;
const MAX_UPLOAD_MB = 25;
const ALL_WORDS = ['all', 'everyone'];

export const TEAM_UNREAD_KEY = ['team-chat', 'unread'] as const;
export const TEAM_CHANNELS_KEY = ['team-chat', 'channels'] as const;
export const TEAM_PEOPLE_KEY = ['team-chat', 'people'] as const;

// ───────────────────────── data hooks ─────────────────────────

const isStaff = (role?: string) => role === 'ADMIN' || role === 'TEAM';

export function useTeamUnread() {
  const { user } = useAuth();
  return useQuery<TeamUnread>({
    queryKey: TEAM_UNREAD_KEY,
    queryFn: () => api.get<TeamUnread>('/team-chat/unread'),
    enabled: isStaff(user?.role),
    refetchInterval: UNREAD_POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
  });
}

export function useTeamChannels() {
  return useQuery<{ items: TeamChannel[] }>({
    queryKey: TEAM_CHANNELS_KEY,
    queryFn: () => api.get<{ items: TeamChannel[] }>('/team-chat/channels'),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}

export function useTeamPeople() {
  return useQuery<{ items: TeamPerson[] }>({
    queryKey: TEAM_PEOPLE_KEY,
    queryFn: () => api.get<{ items: TeamPerson[] }>('/team-chat/people'),
    staleTime: 60_000,
  });
}

/** Small count bubble for the "Team chat" nav item. */
export function TeamChatUnreadBadge({ className }: { className?: string }) {
  const { data } = useTeamUnread();
  const n = data?.total ?? 0;
  if (!n) return null;
  return <span className={cx('ms-auto inline-flex min-w-5 items-center justify-center rounded-full bg-brand-500 px-1.5 text-[11px] font-semibold leading-5 text-white tabular', className)}>{n > 99 ? '99+' : n}</span>;
}

// ───────────────────────── helpers ─────────────────────────

const dayKey = (d: string) => new Date(d).toDateString();
const mergeById = (a: TeamMessage[], b: TeamMessage[]) => {
  const map = new Map(a.map((m) => [m.id, m]));
  for (const m of b) map.set(m.id, m);
  return [...map.values()].sort((x, y) => new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime() || x.id.localeCompare(y.id));
};
export const attachmentUrl = (m: Pick<TeamMessage, 'id' | 'channelId'>, inline = false) => `/api/team-chat/channels/${m.channelId}/messages/${m.id}/attachment${inline ? '?inline=1' : ''}`;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Message text with "@Name" (and @all / @everyone) highlighted; mentions of me stand out more. Links stay clickable. */
export function MentionText({ text, mentions, mentionAll, meId, onDark }: { text: string; mentions: Array<{ id: string; name: string }>; mentionAll: boolean; meId?: string; onDark?: boolean }) {
  const tokens = [...mentions.map((m) => `@${m.name}`), ...(mentionAll ? ALL_WORDS.map((w) => `@${w}`) : [])].sort((a, b) => b.length - a.length);
  if (!tokens.length) return <Linkify text={text} />;
  const re = new RegExp(`(${tokens.map(escapeRe).join('|')})`, mentionAll ? 'gi' : 'g');
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) => {
        const lower = p.toLowerCase();
        const person = mentions.find((m) => `@${m.name}` === p);
        const all = mentionAll && ALL_WORDS.some((w) => `@${w}` === lower);
        if (!person && !all) return <Linkify key={i} text={p} />;
        const me = all || person?.id === meId;
        return (
          <span
            key={i}
            className={cx(
              'rounded px-0.5 font-medium',
              onDark ? (me ? 'bg-white/30 font-semibold text-white' : 'bg-white/15 text-white') : me ? 'bg-amber-100 font-semibold text-amber-900' : 'bg-brand-50 text-brand-700',
            )}
          >
            {p}
          </span>
        );
      })}
    </>
  );
}

// ───────────────────────── composer with @mentions ─────────────────────────

type Suggestion = { id: string; name: string; avatar?: string | null; all?: boolean };

const noVoice = () => undefined;

/**
 * Textarea with an "@" autocomplete over the channel's members (plus @all in groups). Enter sends, Shift+Enter = new line.
 * With onVoice: a paperclip (one attachment with the message) and a mic (voice message) too.
 */
function MentionComposer({ members, allowAll, disabled, onSend, onVoice, initial = '', submitLabel, onCancel, autoFocus, allowEmpty }: {
  members: Array<{ id: string; name: string; avatar?: string | null }>; allowAll: boolean; disabled?: boolean;
  onSend: (body: string, mentionIds: string[], file: File | null) => Promise<boolean>; onVoice?: (r: VoiceRecording) => Promise<unknown>;
  initial?: string; submitLabel?: string; onCancel?: () => void; autoFocus?: boolean; allowEmpty?: boolean;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const recorder = useVoiceRecorder(onVoice ?? noVoice);
  const recording = recorder.state === 'recording' || recorder.state === 'sending';
  const pickFile = (f: File | undefined) => {
    if (fileInput.current) fileInput.current.value = '';
    if (!f) return;
    const bad = precheckFile(f, MAX_UPLOAD_MB);
    if (bad) { toast.error(t(bad)); return; }
    setFile(f);
    ref.current?.focus();
  };
  const [text, setText] = useState(initial);
  const [caret, setCaret] = useState(initial.length);
  const [picked, setPicked] = useState<Array<{ id: string; name: string }>>([]);
  const [active, setActive] = useState(0);
  const [sending, setSending] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);

  const before = text.slice(0, caret);
  const match = /(^|\s)@([^\s@]{0,30})$/.exec(before);
  const query = match ? match[2].toLowerCase() : null;
  const suggestions: Suggestion[] = useMemo(() => {
    if (query === null || dismissed === before) return [];
    const list: Suggestion[] = members.filter((m) => m.name.toLowerCase().includes(query)).slice(0, 7);
    if (allowAll && 'all'.startsWith(query)) list.unshift({ id: '__all__', name: 'all', all: true });
    return list;
  }, [query, members, allowAll, dismissed, before]);
  useEffect(() => setActive(0), [query]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    // empty: one row (measuring the wrapped placeholder in a still-narrow layout would make it huge)
    if (text) el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);
  useEffect(() => {
    if (!autoFocus) return;
    const el = ref.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [autoFocus]);

  const pick = (s: Suggestion) => {
    const start = before.length - (match ? match[2].length + 1 : 0);
    const insert = `@${s.name} `;
    const next = text.slice(0, start) + insert + text.slice(caret);
    setText(next);
    const pos = start + insert.length;
    setCaret(pos);
    if (!s.all) setPicked((p) => (p.some((x) => x.id === s.id) ? p : [...p, { id: s.id, name: s.name }]));
    requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(pos, pos); });
  };

  const submit = async () => {
    const body = text.trim();
    if ((!body && !file && !allowEmpty) || sending || disabled) return;
    // mentions = picked people (or members typed by name) whose "@Name" is still in the text
    const ids = new Set<string>();
    for (const m of [...picked, ...members]) if (body.includes(`@${m.name}`)) ids.add(m.id);
    setSending(true);
    const ok = await onSend(body, [...ids], file);
    setSending(false);
    if (ok) { setText(''); setCaret(0); setPicked([]); setFile(null); ref.current?.focus(); }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % suggestions.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + suggestions.length) % suggestions.length); return; }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); pick(suggestions[Math.min(active, suggestions.length - 1)]); return; }
      if (e.key === 'Escape') { e.preventDefault(); setDismissed(before); return; }
    }
    if (e.key === 'Escape' && onCancel) { e.preventDefault(); onCancel(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <div className="relative">
      {suggestions.length > 0 && (
        <ul role="listbox" className="absolute bottom-full start-0 z-30 mb-1 max-h-64 w-72 max-w-full overflow-y-auto rounded-xl border border-line bg-white p-1 shadow-[var(--shadow-pop)]">
          {suggestions.map((s, i) => (
            <li key={s.id} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); pick(s); }}
                onMouseEnter={() => setActive(i)}
                className={cx('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm', i === active ? 'bg-zinc-100' : 'hover:bg-zinc-50')}
              >
                {s.all ? <span className="flex size-6 items-center justify-center rounded-full bg-amber-100 text-amber-800"><Users className="size-3.5" /></span> : <Avatar name={s.name} src={s.avatar} size="xs" />}
                <span className="min-w-0 flex-1 truncate">{s.all ? '@all' : s.name}</span>
                {s.all && <span className="shrink-0 text-[11px] text-zinc-400">{t('teamChat.mentionAll')}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {file && (
        <div className="mb-2 inline-flex max-w-full items-center gap-2 rounded-lg bg-zinc-100 px-2.5 py-1 text-xs text-zinc-700">
          <Paperclip className="size-3.5 shrink-0" />
          <span dir="auto" className="truncate">{file.name}</span>
          <button type="button" onClick={() => setFile(null)} aria-label={t('teamChat.removeFile')} className="text-zinc-500 hover:text-zinc-900"><X className="size-3.5" /></button>
        </div>
      )}
      {recording ? <VoiceRecorderBar recorder={recorder} /> : (
      <div className="flex items-end gap-2">
        {onVoice && (
          <>
            <input ref={fileInput} type="file" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
            <IconButton label={t('teamChat.attach')} onClick={() => fileInput.current?.click()} disabled={disabled || sending} className="shrink-0">
              <Paperclip className="size-[18px]" />
            </IconButton>
          </>
        )}
        <textarea
          ref={ref}
          dir="auto"
          rows={1}
          value={text}
          onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={onKey}
          placeholder={t('teamChat.placeholder')}
          maxLength={8000}
          disabled={disabled}
          className="min-h-10 flex-1 resize-none rounded-xl border border-line-strong bg-white px-3 py-2 text-[14px] leading-relaxed text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
        />
        {onCancel ? (
          <div className="flex shrink-0 gap-1.5">
            <Button size="sm" variant="secondary" onClick={onCancel}>{t('common.cancel')}</Button>
            <Button size="sm" loading={sending} disabled={!text.trim() && !allowEmpty} onClick={() => void submit()}>{submitLabel ?? t('common.save')}</Button>
          </div>
        ) : onVoice && !text.trim() && !file && !sending ? (
          <MicButton recorder={recorder} disabled={disabled} />
        ) : (
          <button
            onClick={() => void submit()}
            disabled={sending || disabled || (!text.trim() && !file)}
            aria-label={t('chat.send')}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-40"
          >
            {sending ? <Spinner className="size-4 text-white" /> : <SendHorizontal className="size-[18px] rtl:-scale-x-100" />}
          </button>
        )}
      </div>
      )}
    </div>
  );
}

// ───────────────────────── thread ─────────────────────────

/** One channel: messages, polling, composer with mentions, edit / delete own messages. Fills its parent's height. */
export function TeamThread({ channel, header, className }: { channel: TeamChannel; header?: ReactNode; className?: string }) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const dayLabel = useDayLabel();
  const timeFmt = useMemo(() => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' }), [locale]);
  const channelId = channel.id;

  const [messages, setMessages] = useState<TeamMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const scroller = useRef<HTMLDivElement>(null);
  const lastId = useRef<string | null>(null);
  const since = useRef<string | null>(null);
  const stickToBottom = useRef(true);
  const preserve = useRef<number | null>(null);
  const polling = useRef(false);

  const members = useMemo(() => channel.members.filter((m) => m.id !== user?.id && m.active), [channel.members, user?.id]);

  const refreshLists = useCallback(() => {
    void qc.invalidateQueries({ queryKey: TEAM_UNREAD_KEY });
    void qc.invalidateQueries({ queryKey: TEAM_CHANNELS_KEY });
  }, [qc]);

  const markRead = useCallback(async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      await api.post(`/team-chat/channels/${channelId}/read`);
      refreshLists();
    } catch { /* not important */ }
  }, [channelId, refreshLists]);

  const load = useCallback(async () => {
    setStatus('loading');
    setMessages([]);
    lastId.current = null;
    try {
      const res = await api.get<MessagesResponse>(`/team-chat/channels/${channelId}/messages`);
      setMessages(res.items);
      setHasMore(res.hasMore);
      lastId.current = res.items.at(-1)?.id ?? null;
      since.current = res.serverTime;
      stickToBottom.current = true;
      setStatus('ready');
      void markRead();
    } catch {
      setStatus('error');
    }
  }, [channelId, markRead]);

  useEffect(() => { void load(); }, [load]);

  const poll = useCallback(async () => {
    if (status !== 'ready' || polling.current) return;
    polling.current = true;
    try {
      const params: Record<string, string> = {};
      if (lastId.current) params.after = lastId.current;
      else if (since.current) params.after = since.current;
      if (since.current) params.changedSince = since.current;
      const res = await api.get<MessagesResponse>(`/team-chat/channels/${channelId}/messages`, params);
      since.current = res.serverTime;
      const fresh = lastId.current || since.current ? res.items : [];
      if (fresh.length || res.changed.length) {
        setMessages((prev) => mergeById(prev, [...fresh, ...res.changed]));
        if (fresh.length) lastId.current = fresh.at(-1)!.id;
        if (fresh.some((m) => m.sender?.id !== user?.id)) void markRead();
      }
    } catch (err) {
      if (err instanceof ApiClientError && (err.status === 400 || err.status === 404)) void load();
    } finally {
      polling.current = false;
    }
  }, [channelId, status, user?.id, markRead, load]);

  useVisiblePolling(() => void poll(), POLL_MS, status === 'ready');

  const loadOlder = async () => {
    const first = messages[0];
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await api.get<MessagesResponse>(`/team-chat/channels/${channelId}/messages`, { before: first.id });
      preserve.current = scroller.current?.scrollHeight ?? null;
      stickToBottom.current = false;
      setMessages((prev) => mergeById(res.items, prev));
      setHasMore(res.hasMore);
    } catch (err) {
      toast.error(errorText(t, err));
    } finally {
      setLoadingOlder(false);
    }
  };

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (preserve.current !== null) {
      el.scrollTop += el.scrollHeight - preserve.current;
      preserve.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  const onScroll = () => {
    const el = scroller.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const send = async (body: string, mentions: string[], file: File | null = null, audioDurationMs?: number) => {
    try {
      let res: { item: TeamMessage };
      if (file) {
        const form = new FormData();
        form.append('body', body);
        if (mentions.length) form.append('mentions', JSON.stringify(mentions));
        if (audioDurationMs !== undefined) form.append('audioDurationMs', String(audioDurationMs));
        form.append('file', file); // the file goes last so the fields above are parsed first
        res = await api.upload<{ item: TeamMessage }>(`/team-chat/channels/${channelId}/messages`, form);
      } else {
        res = await api.post<{ item: TeamMessage }>(`/team-chat/channels/${channelId}/messages`, { body, mentions });
      }
      stickToBottom.current = true;
      setMessages((prev) => mergeById(prev, [res.item]));
      lastId.current = res.item.id;
      refreshLists();
      return true;
    } catch (err) {
      toast.error(errorText(t, err) || t('teamChat.sendFailed'));
      return false;
    }
  };

  const sendVoice = ({ file, durationMs }: VoiceRecording) => send('', [], file, durationMs);

  const saveEdit = async (id: string, body: string, mentions: string[]) => {
    try {
      const res = await api.patch<{ item: TeamMessage }>(`/team-chat/channels/${channelId}/messages/${id}`, { body, mentions });
      setMessages((prev) => mergeById(prev, [res.item]));
      setEditing(null);
      return true;
    } catch (err) {
      toast.error(errorText(t, err));
      return false;
    }
  };

  const remove = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      const res = await api.del<{ item: TeamMessage }>(`/team-chat/channels/${channelId}/messages/${confirmDelete}`);
      setMessages((prev) => mergeById(prev, [res.item]));
      setConfirmDelete(null);
      refreshLists();
    } catch (err) {
      toast.error(errorText(t, err));
    } finally {
      setDeleting(false);
    }
  };

  if (status === 'error') return <div className={cx('p-4', className)}><ErrorState onRetry={() => void load()} /></div>;

  return (
    <div className={cx('flex min-h-0 flex-col', className)}>
      {header}
      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto bg-zinc-50/60 px-3 py-4 sm:px-5">
        {status === 'loading' ? (
          <div className="flex h-full items-center justify-center"><Spinner /></div>
        ) : messages.length === 0 ? (
          <EmptyState icon={MessagesSquare} title={t('teamChat.empty')} description={t('teamChat.emptyHint')} compact />
        ) : (
          <div className="space-y-1.5">
            {hasMore && (
              <div className="flex justify-center pb-2">
                <button onClick={() => void loadOlder()} className="rounded-full bg-white px-3 py-1 text-xs font-medium text-zinc-600 shadow-sm ring-1 ring-black/5 hover:bg-zinc-50" disabled={loadingOlder}>
                  {loadingOlder ? <Spinner className="size-3.5" /> : t('chat.loadOlder')}
                </button>
              </div>
            )}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
              const mine = m.sender?.id === user?.id;
              const grouped = !newDay && prev?.sender?.id === m.sender?.id && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
              const mentionsMe = !mine && !m.deleted && (m.mentionAll || m.mentions.some((x) => x.id === user?.id));
              const isEditing = editing === m.id;
              return (
                <Fragment key={m.id}>
                  {newDay && <ChatDayDivider label={dayLabel(m.createdAt)} />}
                  {isEditing ? (
                    <div className="ms-auto max-w-[90%] rounded-2xl bg-white p-2 shadow-sm ring-2 ring-brand-200 sm:max-w-[70%]">
                      <MentionComposer
                        members={members}
                        allowAll={channel.kind === 'GROUP'}
                        initial={m.body}
                        allowEmpty={!!m.attachment}
                        autoFocus
                        submitLabel={t('common.save')}
                        onCancel={() => setEditing(null)}
                        onSend={(body, ids) => saveEdit(m.id, body, ids)}
                      />
                    </div>
                  ) : (
                    <ChatBubbleRow
                      mine={mine}
                      grouped={grouped}
                      name={m.sender?.name ?? '—'}
                      avatar={m.sender?.avatar}
                      createdAt={m.createdAt}
                      time={timeFmt.format(new Date(m.createdAt))}
                      meta={m.editedAt && !m.deleted ? ` · ${t('teamChat.edited')}` : undefined}
                      muted={m.deleted}
                      highlight={mentionsMe}
                      actions={mine && !m.deleted ? (
                        <span className="flex shrink-0 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-60">
                          {!m.attachment?.voice && <button onClick={() => setEditing(m.id)} aria-label={t('teamChat.editMessage')} title={t('teamChat.editMessage')} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"><Pencil className="size-3.5" /></button>}
                          <button onClick={() => setConfirmDelete(m.id)} aria-label={t('teamChat.deleteMessage')} title={t('teamChat.deleteMessage')} className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="size-3.5" /></button>
                        </span>
                      ) : undefined}
                    >
                      {m.deleted ? (
                        <p className="text-[13px]">{t('teamChat.deleted')}</p>
                      ) : (
                        <>
                          {m.attachment && (
                            <ChatAttachment
                              href={attachmentUrl(m)}
                              inlineHref={attachmentUrl(m, true)}
                              name={m.attachment.name}
                              mime={m.attachment.mime}
                              size={m.attachment.size}
                              durationMs={m.attachment.durationMs}
                              seed={m.id}
                              mine={mine}
                            />
                          )}
                          {m.body && (
                            <p dir="auto" className="whitespace-pre-wrap break-words">
                              <MentionText text={m.body} mentions={m.mentions} mentionAll={m.mentionAll} meId={user?.id} onDark={mine} />
                            </p>
                          )}
                        </>
                      )}
                    </ChatBubbleRow>
                  )}
                </Fragment>
              );
            })}
          </div>
        )}
      </div>

      <div className="border-t border-line bg-white px-3 py-2.5 sm:px-4">
        <MentionComposer key={channelId} members={members} allowAll={channel.kind === 'GROUP'} disabled={status !== 'ready'} onSend={(b, ids, f) => send(b, ids, f)} onVoice={sendVoice} />
        <p className="mt-1 hidden items-center gap-1 text-[11px] text-zinc-400 sm:flex"><AtSign className="size-3" />{t('teamChat.hint')}</p>
      </div>

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => void remove()}
        loading={deleting}
        title={t('teamChat.deleteMessage')}
        message={t('teamChat.deleteMessageConfirm')}
        confirmLabel={t('common.delete')}
      />
    </div>
  );
}
