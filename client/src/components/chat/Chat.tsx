// catalogChat: client <-> agency chat (polling - no websockets on Cloudflare Workers).
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, MessagesSquare, Paperclip, SendHorizontal, X } from 'lucide-react';
import { api, ApiClientError } from '@/api/client';
import { precheckFile } from '@/api/upload';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { errorText } from '@/i18n/errors';
import { Avatar } from '@/components/ui/Avatar';
import { IconButton } from '@/components/ui/Button';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/Feedback';
import { Linkify } from '@/components/ui/Linkify';
import { useToast } from '@/components/ui/Toast';
import { cx } from '@/components/ui/cx';
import { MicButton, VoicePlayer, VoiceRecorderBar, useVoiceRecorder, type VoiceRecording } from './Voice';

// ───────────────────────── types ─────────────────────────

export interface ChatPerson { id: string; name: string; avatar: string | null; jobTitle?: string | null }
export interface ChatMessageRow {
  id: string; clientId: string; body: string; createdAt: string;
  sender: (ChatPerson & { fromClient: boolean }) | null;
  file: { id: string; fileName: string; fileType: string; size: number } | null;
  audioDurationMs?: number | null; // voice message (file is the recording)
}
export interface ChatThreadResponse {
  items: ChatMessageRow[]; hasMore: boolean;
  client: { id: string; companyName: string; contactName: string; hasLogo: boolean };
  accountManager: ChatPerson | null;
}
export interface ChatConversation {
  clientId: string; companyName: string; contactName: string; hasLogo: boolean;
  accountManager: ChatPerson | null; lastMessage: ChatMessageRow | null; unread: number;
}
export interface ChatUnread { total: number; items: Array<{ clientId: string; unread: number }> }

const POLL_MS = 5000;
const UNREAD_POLL_MS = 30000;
const MAX_UPLOAD_MB = 25;

// ───────────────────────── unread (nav badge) ─────────────────────────

export const CHAT_UNREAD_KEY = ['chat', 'unread'] as const;
export const CHAT_CONVERSATIONS_KEY = ['chat', 'conversations'] as const;

export function useChatUnread() {
  const { user } = useAuth();
  return useQuery<ChatUnread>({
    queryKey: CHAT_UNREAD_KEY,
    queryFn: () => api.get<ChatUnread>('/chat/unread'),
    enabled: !!user,
    refetchInterval: UNREAD_POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
  });
}

/** Small count bubble for the "Chat" nav item. */
export function ChatUnreadBadge({ className }: { className?: string }) {
  const { data } = useChatUnread();
  const n = data?.total ?? 0;
  if (!n) return null;
  return <span className={cx('ms-auto inline-flex min-w-5 items-center justify-center rounded-full bg-brand-500 px-1.5 text-[11px] font-semibold leading-5 text-white tabular', className)}>{n > 99 ? '99+' : n}</span>;
}

// ───────────────────────── helpers ─────────────────────────

const fileUrl = (clientId: string, fileId: string, inline = false) => `/api/chat/${clientId}/files/${fileId}${inline ? '?inline=1' : ''}`;
const dayKey = (d: string) => new Date(d).toDateString();
const mergeById = (a: ChatMessageRow[], b: ChatMessageRow[]) => {
  const map = new Map(a.map((m) => [m.id, m]));
  for (const m of b) map.set(m.id, m);
  return [...map.values()].sort((x, y) => new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime() || x.id.localeCompare(y.id));
};

export function useDayLabel() {
  const { t, fmt } = useI18n();
  return (d: string) => {
    const date = new Date(d);
    const today = new Date();
    const y = new Date();
    y.setDate(today.getDate() - 1);
    if (date.toDateString() === today.toDateString()) return t('chat.today');
    if (date.toDateString() === y.toDateString()) return t('chat.yesterday');
    return fmt.date(date);
  };
}

/** Runs `fn` every `ms` while the tab is visible, and right away when it becomes visible again. */
export function useVisiblePolling(fn: () => void, ms: number, enabled: boolean) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') ref.current(); }, ms);
    const onVis = () => { if (document.visibilityState === 'visible') ref.current(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [ms, enabled]);
}

// ───────────────────────── thread ─────────────────────────

/** One conversation: messages, polling, composer. Fills the height of its parent. */
export function ChatThread({ clientId, header = 'agency', className }: { clientId: string; header?: 'agency' | 'client' | 'none'; className?: string }) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const dayLabel = useDayLabel();
  const timeFmt = useMemo(() => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' }), [locale]);

  const [messages, setMessages] = useState<ChatMessageRow[]>([]);
  const [meta, setMeta] = useState<Omit<ChatThreadResponse, 'items' | 'hasMore'> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [text, setText] = useState('');
  const [file, setFile] = useState<{ id: string; fileName: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);

  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastId = useRef<string | null>(null);
  const stickToBottom = useRef(true);
  const preserve = useRef<number | null>(null); // scrollHeight before prepending older messages
  const polling = useRef(false);

  const refreshUnread = useCallback(() => {
    void qc.invalidateQueries({ queryKey: CHAT_UNREAD_KEY });
    void qc.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY });
  }, [qc]);

  const markRead = useCallback(async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      await api.post(`/chat/${clientId}/read`);
      refreshUnread();
    } catch { /* not important */ }
  }, [clientId, refreshUnread]);

  const load = useCallback(async () => {
    setStatus('loading');
    setMessages([]);
    lastId.current = null;
    try {
      const res = await api.get<ChatThreadResponse>(`/chat/${clientId}/messages`);
      setMessages(res.items);
      setHasMore(res.hasMore);
      setMeta({ client: res.client, accountManager: res.accountManager });
      lastId.current = res.items.at(-1)?.id ?? null;
      stickToBottom.current = true;
      setStatus('ready');
      void markRead();
    } catch {
      setStatus('error');
    }
  }, [clientId, markRead]);

  useEffect(() => { void load(); }, [load]);

  const poll = useCallback(async () => {
    if (status !== 'ready' || polling.current) return;
    polling.current = true;
    try {
      const after = lastId.current;
      const res = await api.get<ChatThreadResponse>(`/chat/${clientId}/messages`, after ? { after } : undefined);
      setMeta({ client: res.client, accountManager: res.accountManager });
      if (res.items.length) {
        setMessages((prev) => mergeById(prev, res.items));
        lastId.current = res.items.at(-1)!.id;
        if (res.items.some((m) => m.sender?.id !== user?.id)) void markRead();
      }
    } catch (err) {
      // the cursor message vanished: start over
      if (err instanceof ApiClientError && err.status === 400) void load();
    } finally {
      polling.current = false;
    }
  }, [clientId, status, user?.id, markRead, load]);

  useVisiblePolling(() => void poll(), POLL_MS, status === 'ready');

  const loadOlder = async () => {
    const first = messages[0];
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await api.get<ChatThreadResponse>(`/chat/${clientId}/messages`, { before: first.id });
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

  // keep the view pinned to the newest message (unless the user scrolled up), and keep position when loading older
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

  const send = async () => {
    const body = text.trim();
    if ((!body && !file) || sending || uploading) return;
    setSending(true);
    try {
      const res = await api.post<{ item: ChatMessageRow }>(`/chat/${clientId}/messages`, { body, fileId: file?.id ?? null });
      stickToBottom.current = true;
      setMessages((prev) => mergeById(prev, [res.item]));
      lastId.current = res.item.id;
      setText('');
      setFile(null);
      refreshUnread();
      inputRef.current?.focus();
    } catch (err) {
      toast.error(errorText(t, err) || t('chat.sendFailed'));
    } finally {
      setSending(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const sendVoice = async ({ file: audio, durationMs }: VoiceRecording) => {
    try {
      const form = new FormData();
      form.append('file', audio);
      const up = await api.upload<{ item: { id: string } }>(`/chat/${clientId}/files`, form);
      const res = await api.post<{ item: ChatMessageRow }>(`/chat/${clientId}/messages`, { body: '', fileId: up.item.id, audioDurationMs: durationMs });
      stickToBottom.current = true;
      setMessages((prev) => mergeById(prev, [res.item]));
      lastId.current = res.item.id;
      refreshUnread();
    } catch (err) {
      toast.error(errorText(t, err) || t('chat.sendFailed'));
    }
  };
  const recorder = useVoiceRecorder(sendVoice);
  const recording = recorder.state === 'recording' || recorder.state === 'sending';

  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    const bad = precheckFile(f, MAX_UPLOAD_MB);
    if (bad) { toast.error(t(bad)); return; }
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', f);
      const res = await api.upload<{ item: { id: string; fileName: string } }>(`/chat/${clientId}/files`, form);
      setFile({ id: res.item.id, fileName: res.item.fileName });
    } catch (err) {
      toast.error(errorText(t, err));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  // auto-grow the composer
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  if (status === 'error') return <div className={cx('p-4', className)}><ErrorState onRetry={() => void load()} /></div>;

  const am = meta?.accountManager;
  return (
    <div className={cx('flex min-h-0 flex-col', className)}>
      {header !== 'none' && meta && (
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          {header === 'agency' ? (
            <>
              <Avatar name={am?.name ?? t('chat.withAgency')} src={am?.avatar} size="md" />
              <div className="min-w-0">
                <p className="truncate text-[14.5px] font-semibold text-zinc-900">{am?.name ?? t('chat.withAgency')}</p>
                <p className="truncate text-xs text-zinc-500">{am ? (am.jobTitle || t('chat.accountManager')) : t('chat.noAccountManager')}</p>
              </div>
            </>
          ) : (
            <>
              <Avatar name={meta.client.companyName} size="md" />
              <div className="min-w-0">
                <p className="truncate text-[14.5px] font-semibold text-zinc-900">{meta.client.companyName}</p>
                <p className="truncate text-xs text-zinc-500">{meta.client.contactName}{am ? ` · ${t('chat.accountManager')}: ${am.name}` : ''}</p>
              </div>
            </>
          )}
        </div>
      )}

      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto bg-zinc-50/60 px-3 py-4 sm:px-5">
        {status === 'loading' ? (
          <div className="flex h-full items-center justify-center"><Spinner /></div>
        ) : messages.length === 0 ? (
          <EmptyState icon={MessagesSquare} title={t('chat.empty')} description={t('chat.emptyHint')} compact />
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
              const name = m.sender?.name ?? '—';
              return (
                <Fragment key={m.id}>
                  {newDay && <ChatDayDivider label={dayLabel(m.createdAt)} />}
                  <ChatBubbleRow mine={mine} grouped={grouped} name={name} avatar={m.sender?.avatar} createdAt={m.createdAt} time={timeFmt.format(new Date(m.createdAt))}>
                    {m.file && (
                      <ChatAttachment
                        href={fileUrl(clientId, m.file.id)}
                        inlineHref={fileUrl(clientId, m.file.id, true)}
                        name={m.file.fileName}
                        mime={m.file.fileType}
                        size={m.file.size}
                        durationMs={m.audioDurationMs}
                        seed={m.id}
                        mine={mine}
                      />
                    )}
                    {m.body && <p dir="auto" className="whitespace-pre-wrap break-words"><Linkify text={m.body} /></p>}
                  </ChatBubbleRow>
                </Fragment>
              );
            })}
          </div>
        )}
      </div>

      <div className="border-t border-line bg-white px-3 py-2.5 sm:px-4">
        {file && (
          <div className="mb-2 inline-flex max-w-full items-center gap-2 rounded-lg bg-zinc-100 px-2.5 py-1 text-xs text-zinc-700">
            <Paperclip className="size-3.5 shrink-0" />
            <span className="truncate">{file.fileName}</span>
            <button onClick={() => setFile(null)} aria-label={t('chat.removeFile')} className="text-zinc-500 hover:text-zinc-900"><X className="size-3.5" /></button>
          </div>
        )}
        {recording ? <VoiceRecorderBar recorder={recorder} /> : (
        <div className="flex items-end gap-2">
          <input ref={fileInput} type="file" className="hidden" onChange={(e) => void pickFile(e.target.files?.[0])} />
          <IconButton label={t('chat.attach')} onClick={() => fileInput.current?.click()} disabled={uploading || status !== 'ready'} className="shrink-0">
            {uploading ? <Spinner className="size-4" /> : <Paperclip className="size-[18px]" />}
          </IconButton>
          <textarea
            ref={inputRef}
            dir="auto"
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            placeholder={t('chat.placeholder')}
            maxLength={8000}
            disabled={status !== 'ready'}
            className="min-h-10 flex-1 resize-none rounded-xl border border-line-strong bg-white px-3 py-2 text-[14px] leading-relaxed text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
          />
          {!text.trim() && !file && !sending ? (
            <MicButton recorder={recorder} disabled={uploading || status !== 'ready'} />
          ) : (
            <button
              onClick={() => void send()}
              disabled={sending || uploading || (!text.trim() && !file)}
              aria-label={t('chat.send')}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-40"
            >
              {sending ? <Spinner className="size-4 text-white" /> : <SendHorizontal className="size-[18px] rtl:-scale-x-100" />}
            </button>
          )}
        </div>
        )}
        <p className="mt-1 hidden text-[11px] text-zinc-400 sm:block">{t('chat.hint')}</p>
      </div>
    </div>
  );
}

/** "Today" / date pill between days. */
export function ChatDayDivider({ label }: { label: string }) {
  return (
    <div className="flex justify-center py-2">
      <span className="rounded-full bg-white px-3 py-0.5 text-[11px] font-medium text-zinc-500 shadow-sm ring-1 ring-black/5">{label}</span>
    </div>
  );
}

/** One chat bubble with avatar, sender name and time (shared by the client chat and the team chat). */
export function ChatBubbleRow({ mine, grouped, name, avatar, createdAt, time, meta, actions, muted, highlight, children }: {
  mine: boolean; grouped: boolean; name: string; avatar?: string | null; createdAt: string; time: string;
  meta?: ReactNode; actions?: ReactNode; muted?: boolean; highlight?: boolean; children: ReactNode;
}) {
  return (
    <div className={cx('group flex items-end gap-2', mine ? 'justify-end' : 'justify-start', !grouped && 'pt-1.5')}>
      {!mine && (grouped ? <span className="w-8 shrink-0" /> : <Avatar name={name} src={avatar} size="sm" />)}
      <div className={cx('flex max-w-[80%] flex-col sm:max-w-[70%]', mine ? 'items-end' : 'items-start')}>
        {!mine && !grouped && <span className="mb-0.5 px-1 text-[11.5px] font-medium text-zinc-500">{name}</span>}
        <div className={cx('flex items-center gap-1', mine && 'flex-row-reverse')}>
          <div
            className={cx(
              'min-w-0 rounded-2xl px-3.5 py-2 text-[14px] leading-relaxed shadow-sm',
              muted
                ? 'bg-zinc-100 text-zinc-500 italic ring-1 ring-black/5'
                : mine
                  ? 'rounded-ee-md bg-brand-600 text-white [&_a]:text-white [&_a]:decoration-white/60'
                  : cx('rounded-es-md bg-white text-zinc-800 ring-1', highlight ? 'ring-2 ring-amber-300' : 'ring-black/5'),
            )}
          >
            {children}
          </div>
          {actions}
        </div>
        <time dateTime={createdAt} title={new Date(createdAt).toLocaleString()} className="mt-0.5 px-1 text-[10.5px] text-zinc-400 tabular">
          {time}{meta}
        </time>
      </div>
    </div>
  );
}

/** A chat attachment: voice player for audio, inline image, otherwise a download chip (client chat + team chat). */
export function ChatAttachment({ href, inlineHref, name, mime, size, durationMs, seed, mine }: {
  href: string; inlineHref: string; name: string; mime: string; size: number; durationMs?: number | null; seed: string; mine: boolean;
}) {
  const { fmt } = useI18n();
  if (mime.startsWith('audio/')) return <VoicePlayer src={inlineHref} durationMs={durationMs} mine={mine} seed={seed} />;
  if (mime.startsWith('image/')) {
    return (
      <a href={inlineHref} target="_blank" rel="noopener noreferrer" className="mb-1 block">
        <img src={inlineHref} alt={name} loading="lazy" className="max-h-60 max-w-full rounded-xl object-cover" />
      </a>
    );
  }
  return (
    <a href={href} className={cx('mb-1 flex items-center gap-2 rounded-xl px-2.5 py-2 text-[13px]', mine ? 'bg-white/15 hover:bg-white/25' : 'bg-zinc-100 hover:bg-zinc-200')}>
      <FileText className="size-4 shrink-0" />
      <span dir="auto" className="min-w-0 truncate font-medium">{name}</span>
      <span className={cx('shrink-0 text-[11px]', mine ? 'text-white/70' : 'text-zinc-500')}>{fmt.bytes(size)}</span>
    </a>
  );
}
