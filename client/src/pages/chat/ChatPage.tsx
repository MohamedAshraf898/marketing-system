// catalogChat: /chat. CLIENT -> one conversation with the agency. Staff -> their clients' conversations + the thread.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, MessagesSquare, Search } from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { CompanyMark } from '@/components/shared/Media';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback';
import { PageHeader } from '@/components/ui/PageHeader';
import { cx } from '@/components/ui/cx';
import { CHAT_CONVERSATIONS_KEY, ChatThread, type ChatConversation } from '@/components/chat/Chat';

const HEIGHT = 'h-[calc(100dvh-13rem)] min-h-[420px]';

export function ChatPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  if (!user) return null;
  if (user.role === 'CLIENT') {
    return (
      <div className="space-y-5">
        <PageHeader title={t('chat.title')} subtitle={t('chat.subtitleClient')} />
        {user.clientId ? (
          <Card className={cx('overflow-hidden', HEIGHT)}>
            <ChatThread clientId={user.clientId} header="agency" className="h-full" />
          </Card>
        ) : (
          <EmptyState icon={MessagesSquare} title={t('chat.noConversations')} />
        )}
      </div>
    );
  }
  return <StaffChat />;
}

function StaffChat() {
  const { t, fmt } = useI18n();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const selected = params.get('client');
  const [q, setQ] = useState('');
  const list = useQuery<{ items: ChatConversation[] }>({
    queryKey: [...CHAT_CONVERSATIONS_KEY],
    queryFn: () => api.get<{ items: ChatConversation[] }>('/chat/conversations'),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const term = q.trim().toLowerCase();
  const items = (list.data?.items ?? []).filter((c) => !term || c.companyName.toLowerCase().includes(term) || c.contactName.toLowerCase().includes(term));
  const select = (id: string | null) => setParams(id ? { client: id } : {}, { replace: !!selected });

  return (
    <div className="space-y-5">
      <PageHeader title={t('chat.title')} subtitle={t('chat.subtitleStaff')} />
      <Card className={cx('flex overflow-hidden', HEIGHT)}>
        {/* conversation list (hidden on phones while a thread is open) */}
        <aside className={cx('flex w-full shrink-0 flex-col border-line md:w-80 md:border-e', selected && 'hidden md:flex')}>
          <div className="border-b border-line p-3">
            <label className="relative block">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t('chat.search')}
                className="h-9 w-full rounded-xl border border-line-strong bg-white ps-9 pe-3 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
              />
            </label>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.isLoading ? (
              <div className="space-y-2 p-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-14 rounded-xl" />)}</div>
            ) : list.isError ? (
              <div className="p-3"><ErrorState onRetry={() => void list.refetch()} /></div>
            ) : items.length === 0 ? (
              <EmptyState icon={MessagesSquare} title={t('chat.noConversations')} compact />
            ) : (
              items.map((c) => {
                const last = c.lastMessage;
                const lastText = last ? `${last.sender?.id === user?.id ? `${t('chat.you')}: ` : ''}${last.body || (last.file?.fileType.startsWith('audio/') ? t('chat.voiceMessage') : `📎 ${last.file?.fileName ?? t('chat.attachment')}`)}` : t('chat.noMessagesYet');
                return (
                  <button
                    key={c.clientId}
                    onClick={() => select(c.clientId)}
                    className={cx('flex w-full items-center gap-3 px-3 py-2.5 text-start transition hover:bg-zinc-50', selected === c.clientId && 'bg-brand-50/60 hover:bg-brand-50/60')}
                  >
                    <CompanyMark clientId={c.clientId} name={c.companyName} hasLogo={c.hasLogo} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className={cx('truncate text-[13.5px]', c.unread ? 'font-semibold text-zinc-900' : 'font-medium text-zinc-800')}>{c.companyName}</span>
                        {last && <span className="ms-auto shrink-0 text-[11px] text-zinc-400">{fmt.relative(last.createdAt)}</span>}
                      </span>
                      <span className="flex items-center gap-2">
                        <span dir="auto" className={cx('truncate text-xs', c.unread ? 'text-zinc-700' : 'text-zinc-500', !last && 'italic')}>{lastText}</span>
                        {c.unread > 0 && (
                          <span className="ms-auto inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 px-1.5 text-[11px] font-semibold leading-5 text-white" aria-label={t('chat.unread', { n: c.unread })}>
                            {c.unread > 99 ? '99+' : c.unread}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* thread */}
        <section className={cx('min-w-0 flex-1 flex-col', selected ? 'flex' : 'hidden md:flex')}>
          {selected ? (
            <>
              <button onClick={() => select(null)} className="flex items-center gap-1.5 border-b border-line px-3 py-2 text-sm font-medium text-zinc-600 md:hidden">
                <ArrowLeft className="size-4 rtl:-scale-x-100" /> {t('chat.back')}
              </button>
              <ChatThread key={selected} clientId={selected} header="client" className="min-h-0 flex-1" />
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center">
              <EmptyState icon={MessagesSquare} title={t('chat.pick')} description={t('chat.pickHint')} />
            </div>
          )}
        </section>
      </Card>
    </div>
  );
}
