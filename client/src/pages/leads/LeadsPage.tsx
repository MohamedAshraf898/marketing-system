// /leads - website leads (client machine). Each lead: its stage, score, answers and source, every message the system
// sent it (welcome, day 1/3/7/14/30, booking) and what goes out next. The account manager moves the stage, marks an
// email or phone reply (WhatsApp replies come in by themselves) or stops the follow-ups. Administrators also see which
// message settings are still missing.
// After the diagnosis meeting the account manager picks the services here and sends the offer (order + 50% invoice +
// Nomod link). The funnel on top answers "of every 100 leads, how many book, get an offer and pay".
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ExternalLink, Magnet, Mail, MessageCircle, Minus, Plus, Send } from 'lucide-react';
import { api } from '@/api/client';
import type { Meta } from '@/api/types';
import { useAction, useApi } from '@/api/hooks';
import { useI18n, type TKey } from '@/i18n';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { Field, Input, Select } from '@/components/ui/Form';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import { belowMinimum, LineOptionsFields, optionsBody, type LineOptions } from '@/pages/catalog/lineOptions';
import { unitPrice, type ServiceItem } from '@/pages/catalog/MenuPage';

const STAGES = ['NEW', 'BOOKED', 'MET', 'INVOICED', 'WON', 'NO_REPLY', 'NOT_FIT', 'DEFERRED'] as const;
type Stage = (typeof STAGES)[number];
type Msg = { step: string; channel: 'EMAIL' | 'WHATSAPP'; status: 'SENT' | 'FAILED' | 'SKIPPED'; reason: string | null; createdAt: string };
export interface LeadRow {
  id: string; name: string; brand: string; email: string; phone: string; industry: string | null; locale: string;
  score: number; temperature: 'HOT' | 'WARM' | 'COLD'; stage: Stage; stageChangedAt: string; createdAt: string;
  link: string | null; sales: string | null; adSpend: string | null; problem: string | null; startWhen: string | null; message: string | null;
  goal: string | null; decision: string | null; incomplete: boolean;
  priority: number | null; emirate: string | null; callOk: boolean | null; callOkAt: string | null; projectStage: string | null; offering: string | null;
  activity: string | null; ready: string | null; saidSelling: boolean; noShows: number; canNoShow: boolean;
  source: string | null; accountManager: { id: string; name: string } | null; requestId: string | null; clientId: string;
  bookedAt: string | null; meetingAt: string | null; repliedAt: string | null; lastReply: string | null; optedOutAt: string | null;
  followUpStoppedAt: string | null; stopReason: string | null; followUpActive: boolean;
  next: { step: string; at: string } | null; deferAt: string | null; messages: Msg[];
  offerSentAt: string | null; paidAt: string | null; hasPortalAccount: boolean; canOffer: boolean; offer: Offer | null;
}
interface Offer {
  orderId: string; number: number; status: string; total: number; deposit: number; hasPayLink: boolean; depositPaidAt: string | null;
  items: { serviceId: string; name: string; nameAr: string | null; qty: number; price: number; adSpend: number | null; outside: boolean; salesShare: number | null }[];
  expiresAt: string | null;
  invoice: { id: string; number: string; status: string } | null;
}
interface Funnel { days: number; leads: number; booked: number; met: number; offered: number; paid: number; paidTotal: number; per100: { booked: number; met: number; offered: number; paid: number } }
type Setup = { email: boolean; whatsapp: boolean; video: boolean; stories: number; objectionVideo: boolean; pricing: boolean; slots: boolean; nomod: boolean };
type Person = { id: string; name: string };
interface ListResponse { items: LeadRow[]; meta: Meta; byStage: Partial<Record<Stage, number>>; setup: Setup; funnel: Funnel; accountManagers: Person[] }

function SetupNotice({ setup }: { setup: Setup }) {
  const { t } = useI18n();
  const missing = ([
    ['email', setup.email], ['whatsapp', setup.whatsapp], ['video', setup.video], ['stories', setup.stories > 0],
    ['objectionVideo', setup.objectionVideo], ['pricing', setup.pricing], ['slots', setup.slots], ['nomod', setup.nomod],
  ] as const).filter(([, ok]) => !ok);
  if (!missing.length) return null;
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
      <div className="min-w-0 text-[13px] leading-relaxed text-amber-900">
        <p className="font-semibold">{t('leads.setupTitle')}</p>
        <p>{missing.map(([k]) => t(`leads.setup.${k}` as TKey)).join(' · ')}</p>
        <p className="text-amber-700">{t('leads.setupHint')}</p>
      </div>
    </div>
  );
}

function MessageList({ messages }: { messages: Msg[] }) {
  const { t, label, fmt } = useI18n();
  if (!messages.length) return <p className="text-sm text-zinc-500">{t('leads.noMessages')}</p>;
  return (
    <ul className="divide-y divide-line rounded-xl border border-line">
      {messages.map((m) => (
        <li key={`${m.step}-${m.channel}`} className="flex items-center gap-3 px-3 py-2 text-sm">
          {m.channel === 'EMAIL' ? <Mail className="size-4 shrink-0 text-zinc-400" /> : <MessageCircle className="size-4 shrink-0 text-emerald-600" />}
          <span className="min-w-0 flex-1 truncate text-zinc-800">{label('leadStep', m.step)}</span>
          {m.reason && m.status !== 'SENT' && <span className="hidden max-w-[12rem] truncate text-xs text-zinc-400 sm:inline" dir="ltr" title={m.reason}>{m.reason}</span>}
          <span className="text-xs text-zinc-400">{fmt.dateTime(m.createdAt)}</span>
          <StatusBadge group="leadMsg" value={m.status} />
        </li>
      ))}
    </ul>
  );
}

/** Of the leads in the period: how many booked, met, got an offer and paid, and the same per 100 leads. */
function FunnelCard({ funnel, days, onDays }: { funnel: Funnel; days: number; onDays: (d: number) => void }) {
  const { t, fmt } = useI18n();
  const steps = [
    { k: 'leads', n: funnel.leads, pct: 100 },
    { k: 'booked', n: funnel.booked, pct: funnel.per100.booked },
    { k: 'met', n: funnel.met, pct: funnel.per100.met },
    { k: 'offered', n: funnel.offered, pct: funnel.per100.offered },
    { k: 'paid', n: funnel.paid, pct: funnel.per100.paid },
  ] as const;
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-zinc-900">{t('leads.funnel.title')}</p>
          <p className="mt-0.5 text-xs text-zinc-500">{funnel.leads ? t('leads.funnel.per100', { paid: fmt.number(funnel.per100.paid) }) : t('leads.funnel.none')}</p>
        </div>
        <div className="flex gap-1 rounded-xl bg-zinc-100 p-1">
          {[30, 90, 365].map((d) => (
            <button key={d} type="button" onClick={() => onDays(d)} className={`rounded-lg px-2.5 py-1 text-xs font-medium ${d === days ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-800'}`}>{t('leads.funnel.days', { n: d })}</button>
          ))}
        </div>
      </div>
      <ol className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {steps.map((s) => (
          <li key={s.k} className="rounded-xl border border-line px-3 py-2.5">
            <p className="text-xs text-zinc-500">{t(`leads.funnel.${s.k}` as TKey)}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-zinc-900">{fmt.number(s.n)}</p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-100"><div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.min(100, s.pct)}%` }} /></div>
            <p className="mt-1 text-[11px] tabular-nums text-zinc-400">{s.k === 'leads' ? '100' : fmt.number(s.pct)} / 100</p>
          </li>
        ))}
      </ol>
      {funnel.paid > 0 && <p className="mt-3 text-xs text-zinc-500">{t('leads.funnel.paidTotal', { amount: fmt.money(funnel.paidTotal) })}</p>}
    </Card>
  );
}

type Audience = {
  configured: boolean; adAccountId: string | null; audienceId: string | null; canSync: boolean; inAudienceNow: number;
  lastRunAt: string | null; lastStatus: string | null; lastCount: number | null; lastInvalid: number | null; lastError: string | null; nextAt: string | null;
};

/** Step 4: the leads who never replied, uploaded to Meta every week as a custom audience for the success-story ads. */
function AudienceCard() {
  const { t, fmt } = useI18n();
  const a = useApi<Audience>('/leads/audience');
  const toast = useToast();
  // Meta may refuse the upload while the request itself works: say which of the two happened
  const sync = useAction(() => api.post<{ result: { status: string } }>('/leads/audience/sync', {}), {
    onSuccess: (r) => (r.result.status === 'ok' ? toast.success(t('leads.audience.synced')) : toast.error(t('leads.audience.failed'))),
  });
  const d = a.data;
  if (!d) return null;
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-zinc-900">{t('leads.audience.title')}</p>
          <p className="mt-0.5 text-xs text-zinc-500">{t('leads.audience.desc')}</p>
        </div>
        {d.configured && d.canSync && (
          <Button size="sm" variant="secondary" loading={sync.isPending} onClick={() => sync.mutate(undefined)}>{t('leads.audience.syncNow')}</Button>
        )}
      </div>
      {!d.configured ? (
        <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">{t('leads.audience.notConfigured')}</p>
      ) : (
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-line px-3 py-2.5"><dt className="text-xs text-zinc-500">{t('leads.audience.now')}</dt><dd className="mt-1 text-xl font-semibold tabular-nums text-zinc-900">{fmt.number(d.inAudienceNow)}</dd></div>
          <div className="rounded-xl border border-line px-3 py-2.5"><dt className="text-xs text-zinc-500">{t('leads.audience.lastCount')}</dt><dd className="mt-1 text-xl font-semibold tabular-nums text-zinc-900">{d.lastCount == null ? '—' : fmt.number(d.lastCount)}</dd></div>
          <div className="rounded-xl border border-line px-3 py-2.5"><dt className="text-xs text-zinc-500">{t('leads.audience.lastRun')}</dt><dd className="mt-1 text-sm font-medium text-zinc-900">{d.lastRunAt ? fmt.dateTime(d.lastRunAt) : t('leads.audience.never')}</dd></div>
          <div className="rounded-xl border border-line px-3 py-2.5"><dt className="text-xs text-zinc-500">{t('leads.audience.next')}</dt><dd className="mt-1 text-sm font-medium text-zinc-900">{d.nextAt ? fmt.dateTime(d.nextAt) : '—'}</dd></div>
        </dl>
      )}
      {d.lastStatus === 'error' && d.lastError && (
        <p className="mt-3 flex items-start gap-1.5 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{t('leads.audience.error', { error: '' })}<span dir="ltr" className="mt-1 block text-left [overflow-wrap:anywhere]">{d.lastError}</span></span>
        </p>
      )}
      {d.lastStatus === 'ok' && (d.lastInvalid ?? 0) > 0 && (
        <p className="mt-3 text-xs text-zinc-500">{t('leads.audience.invalid', { n: fmt.number(d.lastInvalid!) })}</p>
      )}
    </Card>
  );
}

/** The offer after the diagnosis meeting: pick the services, see the total and the 50% first payment, send it. */
function OfferSection({ row, nomod, onSent }: { row: LeadRow; nomod: boolean; onSent: () => void }) {
  const { t, fmt, locale } = useI18n();
  const [editing, setEditing] = useState(!row.offer && row.canOffer);
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries((row.offer?.items ?? []).map((i) => [i.serviceId, i.qty])));
  const [opts, setOpts] = useState<Record<string, LineOptions>>(() => Object.fromEntries((row.offer?.items ?? []).map((i) => [i.serviceId, { adSpend: i.adSpend != null ? String(i.adSpend) : '', outside: i.outside, price: '', salesShare: i.salesShare != null ? String(i.salesShare) : '' }])));
  const [days, setDays] = useState('7');
  const validDays = Math.max(1, Math.min(60, Math.floor(Number(days) || 7)));
  const toast = useToast();
  const priceOf = (m: ServiceItem) => unitPrice(m, optionsBody(m, opts[m.id]));
  const menu = useApi<{ items: ServiceItem[] }>(editing ? '/service-items' : null);
  const name = (i: { name: string; nameAr: string | null }) => (locale === 'ar' && i.nameAr) || i.name;
  const picked = (menu.data?.items ?? []).filter((m) => (qty[m.id] ?? 0) > 0);
  const total = Math.round(picked.reduce((s, m) => s + priceOf(m) * qty[m.id]!, 0) * 100) / 100;
  const deposit = Math.round((total / 2) * 100) / 100;
  const send = useAction(() => api.post<{ waitlisted?: { name: string; nameAr: string | null }[] }>(`/leads/${row.id}/offer`, { validDays, items: picked.map((m) => ({ serviceId: m.id, qty: qty[m.id]!, ...optionsBody(m, opts[m.id]) })) }), {
    onSuccess: (r) => { toast.success(r.waitlisted ? t('svc.waitlisted', { names: r.waitlisted.map(name).join('، ') }) : t('leads.offer.sent')); onSent(); },
  });
  const portal = useAction(() => api.post(`/leads/${row.id}/portal-link`, {}), { success: t('leads.offer.portalSent') });
  const set = (id: string, n: number) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(100, n)) }));
  const o = row.offer;

  return (
    <div>
      <p className="mb-2 text-xs font-semibold text-zinc-500">{t('leads.offer.title')}</p>
      {o && !editing && (
        <div className="rounded-xl border border-line">
          <ul className="divide-y divide-line">
            {o.items.map((i) => (
              <li key={i.serviceId} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 truncate text-zinc-800">{name(i)}{i.qty > 1 ? ` × ${i.qty}` : ''}</span>
                <span className="tabular-nums text-zinc-600">{fmt.money(i.price * i.qty)}</span>
              </li>
            ))}
          </ul>
          <div className="space-y-1 border-t border-line px-3 py-2.5 text-sm">
            <p className="flex justify-between"><span className="text-zinc-500">{t('leads.offer.total')}</span><span className="font-semibold tabular-nums">{fmt.money(o.total)}</span></p>
            <p className="flex justify-between"><span className="text-zinc-500">{t('leads.offer.deposit')}</span><span className="font-semibold tabular-nums text-brand-700">{fmt.money(o.deposit)}</span></p>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-zinc-500">
              <Link to={`/orders?open=${o.orderId}`} className="text-brand-700 hover:underline">{t('leads.offer.order', { n: o.number })}</Link>
              {o.invoice && <Link to="/invoices" className="text-brand-700 hover:underline" dir="ltr">{o.invoice.number}</Link>}
              {row.paidAt ? <span className="inline-flex items-center gap-1 font-medium text-emerald-700"><CheckCircle2 className="size-3.5" />{t('leads.offer.paid', { when: fmt.dateTime(row.paidAt) })}</span>
                : o.status === 'CANCELLED' ? <span>{t('leads.offer.cancelled')}</span>
                : !o.hasPayLink ? <span className="text-amber-700">{t('leads.offer.noLink')}</span>
                : <span>{t('leads.offer.waiting', { when: fmt.dateTime(row.offerSentAt!) })}</span>}
              {!row.paidAt && o.expiresAt && o.status !== 'CANCELLED' && <span className={new Date(o.expiresAt) < new Date() ? 'font-medium text-rose-600' : ''}>{t(new Date(o.expiresAt) < new Date() ? 'svc.expiredOn' : 'svc.validUntil', { when: fmt.date(o.expiresAt) })}</span>}
            </p>
          </div>
        </div>
      )}
      {!o && !editing && <p className="text-sm text-zinc-500">{row.paidAt ? '' : t('leads.offer.none')}</p>}

      {editing && (
        <div className="rounded-xl border border-line">
          {menu.isLoading ? <SkeletonRows rows={3} /> : menu.isError ? <ErrorState onRetry={() => void menu.refetch()} /> : (
            <ul className="max-h-64 divide-y divide-line overflow-y-auto">
              {(menu.data?.items ?? []).filter((m) => m.active).map((m) => {
                const n = qty[m.id] ?? 0;
                return (
                  <li key={m.id} className="px-3 py-2 text-sm"><div className="flex items-center gap-3">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                      <input type="checkbox" className="size-4 accent-brand-600" checked={n > 0} onChange={(e) => set(m.id, e.target.checked ? 1 : 0)} />
                      <span className="min-w-0 truncate text-zinc-800">{name(m)}</span>
                      {m.fullAt && <Badge tone="red" dot={false}>{t('svc.full')}</Badge>}
                    </label>
                    {n > 0 && (
                      <span className="flex items-center gap-1">
                        <button type="button" aria-label="-" onClick={() => set(m.id, n - 1)} className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100"><Minus className="size-3.5" /></button>
                        <span className="w-5 text-center tabular-nums">{n}</span>
                        <button type="button" aria-label="+" onClick={() => set(m.id, n + 1)} className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100"><Plus className="size-3.5" /></button>
                      </span>
                    )}
                    <span className="w-24 text-end tabular-nums text-zinc-600">{fmt.money(priceOf(m) * Math.max(1, n))}</span></div>
                    {n > 0 && <div className="mt-2"><LineOptionsFields item={m} staff value={opts[m.id] ?? {}} onChange={(v) => setOpts((c) => ({ ...c, [m.id]: v }))} /></div>}
                  </li>
                );
              })}
            </ul>
          )}
          {picked.some((m) => m.fullAt) && <p className="border-t border-line bg-amber-50 px-3 py-2 text-xs text-amber-800">{t('leads.offer.full')}</p>}
          <label className="flex items-center justify-between gap-3 border-t border-line px-3 py-2 text-sm text-zinc-600">{t('leads.offer.validDays')}
            <Input type="number" min={1} max={60} className="w-20" value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-3 py-2.5">
            <p className="text-sm text-zinc-600">{t('leads.offer.total')}: <b className="tabular-nums text-zinc-900">{fmt.money(total)}</b> · {t('leads.offer.deposit')}: <b className="tabular-nums text-brand-700">{fmt.money(deposit)}</b></p>
            <div className="flex gap-2">
              {o && <Button variant="secondary" size="sm" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>}
              <Button size="sm" loading={send.isPending} disabled={!picked.length || total <= 0 || picked.some((m) => belowMinimum(m, opts[m.id]))} onClick={() => send.mutate(undefined)}><Send className="size-3.5 rtl:-scale-x-100" />{picked.some((m) => m.fullAt) ? t('svc.joinWaiting') : o ? t('leads.offer.resend') : t('leads.offer.send')}</Button>
            </div>
          </div>
          {!nomod && <p className="border-t border-line px-3 py-2 text-xs text-amber-700">{t('leads.offer.nomodMissing')}</p>}
          {o && <p className="border-t border-line px-3 py-2 text-xs text-zinc-500">{t('leads.offer.replaceHint')}</p>}
        </div>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {o && !editing && row.canOffer && <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>{t('leads.offer.change')}</Button>}
        {row.paidAt && row.hasPortalAccount && <Button variant="secondary" size="sm" loading={portal.isPending} onClick={() => portal.mutate(undefined)}>{t('leads.offer.portalLink')}</Button>}
        {row.paidAt && !row.hasPortalAccount && <p className="text-xs text-amber-700">{t('leads.offer.noPortal')}</p>}
      </div>
    </div>
  );
}

/** 1 a running store with a link, 2 a product not on sale yet, 3 a services business, 4 only an idea; 0 a service order. */
function PriorityBadge({ n }: { n: number }) {
  const { label } = useI18n();
  return <Badge tone={n <= 1 ? 'red' : n === 2 ? 'amber' : n === 3 ? 'blue' : 'neutral'} dot={false}>{label('leadPriority', String(n))}</Badge>;
}

function LeadModal({ row, nomod, managers, onClose }: { row: LeadRow; nomod: boolean; managers: Person[]; onClose: () => void }) {
  const { t, label, fmt } = useI18n();
  const [stage, setStage] = useState<Stage>(row.stage);
  const [amId, setAmId] = useState(row.accountManager?.id ?? '');
  // the current one stays in the list even when they are no longer an active account manager
  const people = row.accountManager && !managers.some((m) => m.id === row.accountManager!.id) ? [row.accountManager, ...managers] : managers;
  const stageChanged = stage !== row.stage;
  const amChanged = !!amId && amId !== row.accountManager?.id;
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState('');
  const save = useAction(() => api.patch(`/leads/${row.id}`, { ...(stageChanged ? { stage } : {}), ...(amChanged ? { accountManagerId: amId } : {}) }), { success: t('leads.saved'), onSuccess: onClose });
  const replied = useAction(() => api.post(`/leads/${row.id}/replied`, { text: reply.trim() || undefined }), { success: t('leads.saved'), onSuccess: onClose });
  const stop = useAction(() => api.post(`/leads/${row.id}/stop`, {}), { success: t('leads.stoppedOk'), onSuccess: onClose });
  const noShow = useAction(() => api.post(`/leads/${row.id}/no-show`, {}), { success: t('leads.saved'), onSuccess: onClose });
  const answers = [
    row.sales && label('leadSales', row.sales), row.adSpend && label('leadAds', row.adSpend),
    ...(row.problem?.split(',').map((p) => label('leadProblem', p)) ?? []), row.startWhen && label('leadStart', row.startWhen),
    row.decision && label('leadDecision', row.decision),
  ].filter(Boolean) as string[];
  const line = (k: string, v: React.ReactNode) => (
    <div className="grid grid-cols-[7.5rem_1fr] gap-3 py-1.5 text-sm"><dt className="text-zinc-500">{k}</dt><dd className="min-w-0 break-words text-zinc-900">{v}</dd></div>
  );
  return (
    <Modal open onClose={onClose} size="md" title={row.brand ? `${row.brand} · ${row.name}` : row.name}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
        <Button loading={save.isPending} disabled={!stageChanged && !amChanged} onClick={() => save.mutate(undefined)}>{t('common.save')}</Button>
      </>}>
      <div className="space-y-5">
        <dl className="divide-y divide-line rounded-xl border border-line px-4">
          {line('WhatsApp', <a href={`https://wa.me/${row.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline" dir="ltr">{row.phone}</a>)}
          {line('Email', <a href={`mailto:${row.email}`} className="text-brand-700 hover:underline" dir="ltr">{row.email}</a>)}
          {row.callOk != null && line(t('leads.call'), row.callOk ? <span>{t('leads.callOk')}{row.callOkAt ? ` · ${fmt.dateTime(row.callOkAt)}` : ''}</span> : <b className="font-semibold text-rose-700">{t('leads.messagesOnly')}</b>)}
          {row.priority != null && line(t('leads.priority'), <PriorityBadge n={row.priority} />)}
          {row.emirate && line(t('leads.emirate'), label('emirate', row.emirate))}
          {row.projectStage && line(t('leads.project'), <>
            {label('leadProject', row.projectStage)}{row.offering ? ` · ${label('leadOffering', row.offering)}` : ''}
            {row.saidSelling && <span className="block text-amber-700">{t('leads.saidSelling')}</span>}
            {row.activity && <span className="mt-1 block whitespace-pre-line text-zinc-700">{row.activity}</span>}
            {row.ready && <span className="mt-1 block text-zinc-600">{t('leads.ready', { list: row.ready.split(',').map((x) => label('leadReady', x)).join('، ') })}</span>}
          </>)}
          {line(t('leads.answers'), <>
            {row.industry && <span>{label('leadInd', row.industry)}</span>}
            {row.incomplete && <span className="block text-amber-700">{t('leads.incomplete')}</span>}
            {answers.length > 0 && <span className="block text-zinc-600">{answers.join(' · ')}</span>}
            {row.link && <span className="block truncate" dir="ltr">{row.link}</span>}
            {row.goal && <span className="mt-1 block whitespace-pre-line text-zinc-700">{t(row.projectStage ? 'leads.need' : 'leads.goal', { goal: row.goal })}</span>}
            {row.message && <span className="mt-1 block whitespace-pre-line text-zinc-700">{row.message}</span>}
          </>)}
          {row.source && line(t('leads.from', { source: '' }).replace(/[:：]\s*$/, ''), <span dir="ltr">{row.source}</span>)}
          {row.lastReply && line(t('leads.lastReply'), <span className="whitespace-pre-line">{row.lastReply}</span>)}
          {row.meetingAt && line(t('leads.meeting', { when: '' }).replace(/[:：]\s*$/, ''), fmt.dateTime(row.meetingAt))}
        </dl>

        <Field label={t('leads.takenBy')} hint={row.paidAt ? t('leads.takenByClient') : undefined}>{(id) => (
          <Select id={id} value={amId} disabled={!!row.paidAt} onChange={(e) => setAmId(e.target.value)}>
            {!row.accountManager && <option value="">{t('leads.pickAm')}</option>}
            {people.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
        )}</Field>

        <Field label={t('leads.stage')}>{(id) => (
          <Select id={id} value={stage} onChange={(e) => setStage(e.target.value as Stage)}>
            {STAGES.map((s) => <option key={s} value={s}>{label('leadStage', s)}</option>)}
          </Select>
        )}</Field>

        {(row.canOffer || row.offer || row.paidAt) && <OfferSection row={row} nomod={nomod} onSent={onClose} />}

        <div>
          <p className="mb-2 text-xs font-semibold text-zinc-500">{t('leads.messages')}</p>
          <MessageList messages={row.messages} />
          {row.followUpActive && row.next && <p className="mt-2 text-xs text-zinc-500">{t('leads.next', { step: label('leadStep', row.next.step), when: fmt.dateTime(row.next.at) })}</p>}
          {row.stopReason && <p className="mt-2 text-xs text-zinc-500">{t('leads.stopped', { reason: label('leadStop', row.stopReason) })}</p>}
        </div>

        {replyOpen ? (
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1"><Field label={t('leads.replyText')}>{(id) => <Input id={id} value={reply} maxLength={1000} onChange={(e) => setReply(e.target.value)} />}</Field></div>
            <Button loading={replied.isPending} onClick={() => replied.mutate(undefined)}>{t('common.save')}</Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setReplyOpen(true)}>{t('leads.markReplied')}</Button>
            {row.canNoShow && <Button variant="secondary" size="sm" loading={noShow.isPending} onClick={() => noShow.mutate(undefined)}>{t(row.noShows ? 'leads.noShowAgain' : 'leads.noShow')}</Button>}
            {row.followUpActive && <Button variant="secondary" size="sm" loading={stop.isPending} onClick={() => stop.mutate(undefined)}>{t('leads.stop')}</Button>}
            {row.requestId && <Link to={`/requests/${row.requestId}`} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><ExternalLink className="size-3.5" />{t('leads.openRequest')}</Link>}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function LeadsPage() {
  const { t, label, fmt } = useI18n();
  const [stage, setStage] = useState<'ALL' | Stage>('ALL');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [days, setDays] = useState(90);
  const list = useApi<ListResponse>('/leads', { stage: stage === 'ALL' ? undefined : stage, page, days }, { keepPrevious: true });
  const opened = list.data?.items.find((r) => r.id === openId) ?? null;
  const count = (s: Stage) => list.data?.byStage[s] || undefined;

  return (
    <div className="space-y-6">
      <PageHeader title={t('leads.title')} subtitle={t('leads.subtitle')} />
      {list.data && <SetupNotice setup={list.data.setup} />}
      {list.data && <FunnelCard funnel={list.data.funnel} days={days} onDays={setDays} />}
      <AudienceCard />
      <Tabs<'ALL' | Stage> value={stage} onChange={(s) => { setStage(s); setPage(1); }}
        tabs={[{ id: 'ALL', label: t('leads.all') }, ...STAGES.map((s) => ({ id: s, label: label('leadStage', s), count: count(s) }))]} />
      <Card className="overflow-hidden">
        {list.isError ? <ErrorState onRetry={() => void list.refetch()} /> : list.isLoading ? <SkeletonRows rows={4} /> : !list.data?.items.length ? (
          <EmptyState compact icon={Magnet} title={t('leads.empty')} description={t('leads.emptyHint')} />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {list.data.items.map((r) => {
                const sent = r.messages.filter((m) => m.status === 'SENT').length;
                return (
                  <li key={r.id}>
                    <button type="button" onClick={() => setOpenId(r.id)} className="flex w-full items-start gap-3 px-5 py-4 text-start transition hover:bg-zinc-50 sm:px-6">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-900">
                          {r.brand && <span className="font-semibold">{r.brand}</span>}
                          <span className={r.brand ? 'text-zinc-500' : 'font-semibold'}>{r.name}</span>
                          {r.callOk === false && <Badge tone="red" dot={false}>{t('leads.messagesOnly')}</Badge>}
                          <span className="text-xs text-zinc-400">· {fmt.dateTime(r.createdAt)}</span>
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          {r.emirate ? `${label('emirate', r.emirate)} · ` : ''}
                          {r.industry ? `${label('leadInd', r.industry)} · ` : ''}
                          {r.source ? `${t('leads.from', { source: r.source })} · ` : ''}
                          {r.accountManager ? t('leads.am', { name: r.accountManager.name }) : t('leads.noAm')}
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          {r.repliedAt ? t('leads.replied', { when: fmt.relative(r.repliedAt) })
                            : r.optedOutAt ? t('leads.optedOut')
                            : r.followUpActive && r.next ? t('leads.next', { step: label('leadStep', r.next.step), when: fmt.dateTime(r.next.at) })
                            : r.stopReason ? t('leads.stopped', { reason: label('leadStop', r.stopReason) }) : ''}
                          {sent ? ` · ${label('leadMsg', 'SENT')}: ${sent}` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <StatusBadge group="leadStage" value={r.stage} />
                        {r.priority != null && <PriorityBadge n={r.priority} />}
                        {r.incomplete && <Badge tone="amber" dot={false}>{t('leads.incomplete')}</Badge>}
                        {r.noShows > 0 && <Badge tone="neutral" dot={false}>{t('leads.noShows', { n: r.noShows })}</Badge>}
                        {!r.projectStage && <Badge tone={r.temperature === 'HOT' ? 'red' : r.temperature === 'WARM' ? 'amber' : 'blue'} dot={false}>{label('leadTemp', r.temperature)} · {t('leads.score', { score: r.score })}</Badge>}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="px-5 pb-4"><Pagination meta={list.data.meta} onPage={setPage} /></div>
          </>
        )}
      </Card>
      {opened && <LeadModal key={opened.id + opened.stage + (opened.repliedAt ?? '') + (opened.offer?.orderId ?? '')} row={opened} nomod={list.data?.setup.nomod ?? false} managers={list.data?.accountManagers ?? []} onClose={() => { setOpenId(null); void list.refetch(); }} />}
    </div>
  );
}
