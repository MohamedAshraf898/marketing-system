import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, FileDown, RotateCcw, SendHorizontal, Sparkles, X } from 'lucide-react';
import { api } from '@/api/client';
import { useI18n } from '@/i18n';
import { assistantAr } from '@/i18n/p2/assistant.ar';
import { assistantEn } from '@/i18n/p2/assistant.en';
import { errorText } from '@/i18n/errors';
import { Spinner } from '@/components/ui/Feedback';
import { cx } from '@/components/ui/cx';
import { answerPdf, pdfName, saveFile } from './pdf';

interface Reply {
  understood: boolean;
  language: 'ar' | 'en';
  text: string[];
  table?: { head: string[]; rows: string[][] };
  link?: { to: string; label: string };
  suggestions: string[];
}
type Item = { id: number; from: 'me'; text: string } | { id: number; from: 'assistant'; reply: Reply; question: string; before: unknown } | { id: number; from: 'error'; text: string };

/** Opens the box from elsewhere: window.dispatchEvent(new Event(OPEN_ASSISTANT)). */
export const OPEN_ASSISTANT = 'og:assistant';

/** The question box, for clients and (staff) for the team: a floating button, and a panel (full width sheet on phones). Answers come from /assistant. */
export function Assistant({ hideButtonOnPhone, staff }: { hideButtonOnPhone?: boolean; staff?: boolean }) {
  const { t, locale } = useI18n();
  const openText = t(staff ? 'assistant.staff.open' : 'assistant.open');
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const last = useRef<unknown>(null);
  const nextId = useRef(1);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const start = useQuery({ queryKey: ['assistant', 'start'], queryFn: () => api.get<{ suggestions: Record<'ar' | 'en', string[]> }>('/assistant'), enabled: open, staleTime: Infinity });

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_ASSISTANT, show);
    return () => window.removeEventListener(OPEN_ASSISTANT, show);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    // a phone keyboard would cover the suggestions, so only a computer starts in the box
    if (window.matchMedia('(min-width: 1024px)').matches) input.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  useEffect(() => {
    // show the question and the start of its answer
    const el = scroller.current;
    const mine = el?.querySelectorAll<HTMLElement>('[data-mine]');
    const target = mine?.[mine.length - 1];
    if (el && target) el.scrollTo({ top: target.offsetTop - 12, behavior: 'smooth' });
  }, [items, busy]);

  const add = (item: Omit<Extract<Item, { from: 'me' }>, 'id'> | Omit<Extract<Item, { from: 'assistant' }>, 'id'> | Omit<Extract<Item, { from: 'error' }>, 'id'>) =>
    setItems((l) => [...l, { ...item, id: nextId.current++ } as Item]);

  /** The button under an answer. The whole list goes into the file, so the question is asked again without the short limit. */
  const savePdf = async (question: string, before: unknown) => {
    if (busy) return;
    setBusy(true);
    try {
      const { reply } = await api.post<{ reply: Reply }>('/assistant', { question, last: before, full: true });
      const ar = reply.language === 'ar';
      saveFile(await answerPdf({ language: reply.language, title: question, text: reply.text, table: reply.table, note: (ar ? assistantAr : assistantEn)[staff ? 'assistant.staff.note' : 'assistant.note'], date: new Intl.DateTimeFormat(ar ? 'ar-AE-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date()) }), pdfName(question, new Date().toLocaleDateString('en-CA')));
    } catch (err) {
      add({ from: 'error', text: errorText(t, err) });
    } finally {
      setBusy(false);
    }
  };

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    setText('');
    add({ from: 'me', text: q });
    setBusy(true);
    try {
      const before = last.current;
      const res = await api.post<{ reply: Reply; query: unknown }>('/assistant', { question: q, last: before });
      if (res.reply.understood) last.current = res.query;
      add({ from: 'assistant', reply: res.reply, question: q, before });
    } catch (err) {
      add({ from: 'error', text: errorText(t, err) });
      setText((cur) => cur || q);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void ask(text); };

  return (
    <>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          aria-label={openText}
          title={openText}
          className={cx('og-assistant-button no-print fixed end-4 z-30 flex h-14 items-center justify-center gap-2 rounded-full bg-brand-600 text-[15px] max-lg:w-14 lg:px-5 font-semibold text-white shadow-[var(--shadow-pop)] transition hover:bg-brand-700 lg:end-8', hideButtonOnPhone && 'max-lg:hidden')}
        >
          <Sparkles className="size-6" />
          <span className="max-lg:hidden">{t('assistant.button')}</span>
        </button>
      )}
      {open && (
        <div className="no-print fixed inset-0 z-[70] flex items-end lg:inset-auto lg:bottom-8 lg:end-8" role="dialog" aria-label={t('assistant.title')}>
          <div className="og-fade absolute inset-0 bg-zinc-950/45 lg:hidden" onClick={() => setOpen(false)} />
          <section className="og-pop relative flex h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-[var(--shadow-pop)] lg:h-[min(640px,calc(100dvh-7rem))] lg:w-[420px] lg:rounded-3xl lg:border lg:border-line">
            <header className="flex items-center gap-3 border-b border-line px-4 py-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><Sparkles className="size-5" /></span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[15px] font-semibold text-zinc-900">{t('assistant.title')}</h2>
                <p className="truncate text-xs text-zinc-500">{t(staff ? 'assistant.staff.subtitle' : 'assistant.subtitle')}</p>
              </div>
              {items.length > 0 && (
                <button onClick={() => { setItems([]); last.current = null; }} aria-label={t('assistant.clear')} title={t('assistant.clear')} className="flex size-10 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100"><RotateCcw className="size-[18px]" /></button>
              )}
              <button onClick={() => setOpen(false)} aria-label={t('common.close')} className="flex size-10 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100"><X className="size-5" /></button>
            </header>

            <div ref={scroller} className="relative min-h-0 flex-1 space-y-3 overflow-y-auto bg-zinc-50/60 px-4 py-4" aria-live="polite">
              <Bubble>{t(staff ? 'assistant.staff.hello' : 'assistant.hello')}</Bubble>
              {items.length === 0 && <Suggestions list={start.data?.suggestions[locale] ?? []} onPick={ask} disabled={busy} />}
              {items.map((m, i) => m.from === 'me' ? (
                <p key={m.id} data-mine dir="auto" className="ms-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-ee-md bg-brand-600 px-3.5 py-2.5 text-sm leading-relaxed text-white">{m.text}</p>
              ) : m.from === 'error' ? (
                <p key={m.id} className="w-fit max-w-[85%] rounded-2xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{m.text}</p>
              ) : (
                <div key={m.id} className="space-y-2.5">
                  <Answer reply={m.reply} onLink={() => setOpen(false)} onPdf={m.reply.understood && (m.reply.table || m.reply.link) ? () => void savePdf(m.question, m.before) : undefined} disabled={busy} />
                  {i === items.length - 1 && <Suggestions list={m.reply.suggestions} onPick={ask} disabled={busy} />}
                </div>
              ))}
              {busy && <p className="flex items-center gap-2 text-[13px] text-zinc-500"><Spinner className="size-4" />{t('assistant.thinking')}</p>}
            </div>

            <form onSubmit={submit} className="border-t border-line bg-white px-3 pt-2.5 pb-safe lg:pb-2.5">
              <div className="flex items-center gap-2">
                <input ref={input} value={text} onChange={(e) => setText(e.target.value)} dir="auto" maxLength={500} enterKeyHint="send" autoComplete="off" placeholder={t('assistant.placeholder')} aria-label={t('assistant.placeholder')}
                  className="h-11 min-w-0 flex-1 rounded-xl border border-line-strong bg-white px-3.5 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-brand-400 focus:ring-2 focus:ring-brand-100" />
                <button type="submit" disabled={!text.trim() || busy} aria-label={t('assistant.send')} className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white transition hover:bg-brand-700 disabled:opacity-40">
                  <SendHorizontal className="size-[18px] rtl:-scale-x-100" />
                </button>
              </div>
              <p className="mt-1.5 text-center text-[11px] text-zinc-500">{t(staff ? 'assistant.staff.note' : 'assistant.note')}</p>
            </form>
          </section>
        </div>
      )}
    </>
  );
}

function Bubble({ children }: { children: string }) {
  return <p className="w-fit max-w-[92%] rounded-2xl rounded-es-md border border-line bg-white px-3.5 py-2.5 text-sm leading-relaxed text-zinc-800">{children}</p>;
}

function Suggestions({ list, onPick, disabled }: { list: string[]; onPick: (q: string) => void; disabled: boolean }) {
  if (!list.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {list.map((s) => (
        <button key={s} dir="auto" onClick={() => onPick(s)} disabled={disabled} className="min-h-9 rounded-full border border-brand-200 bg-white px-3.5 py-1.5 text-start text-[13px] font-medium text-brand-700 transition hover:bg-brand-50 disabled:opacity-50">{s}</button>
      ))}
    </div>
  );
}

/** The answer follows the question's language, which may differ from the page's. */
function Answer({ reply, onLink, onPdf, disabled }: { reply: Reply; onLink: () => void; onPdf?: () => void; disabled: boolean }) {
  const { t } = useI18n();
  return (
    <div dir={reply.language === 'ar' ? 'rtl' : 'ltr'} className="w-full space-y-2.5 rounded-2xl border border-line bg-white px-3.5 py-3 text-sm leading-relaxed text-zinc-800">
      {reply.text.map((p, i) => <p key={i} className={cx(i === 0 && 'font-medium text-zinc-900')}>{p}</p>)}
      {reply.table && (
        <div className="-mx-1 overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-[13px]">
            <thead><tr className="bg-zinc-50 text-[12px] text-zinc-500">{reply.table.head.map((h) => <th key={h} className="px-2 py-2 text-start align-bottom font-medium leading-snug">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {reply.table.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={cx('px-2 py-2 align-top', j === 0 ? cx('font-medium text-zinc-900', v.length > 22 ? 'min-w-40' : 'min-w-[4.5rem]') : cx('tabular text-zinc-700', v.length > 22 ? 'min-w-40 break-words' : 'whitespace-nowrap'))}><bdi>{v}</bdi></td>)}</tr>)}
            </tbody>
          </table>
        </div>
      )}
      {(reply.link || onPdf) && (
        <div className="flex flex-wrap items-center gap-x-5">
          {reply.link && <Link to={reply.link.to} onClick={onLink} className="inline-flex min-h-9 items-center gap-1 text-[13px] font-semibold text-brand-700 hover:underline">{reply.link.label}<ChevronLeft className="size-4 ltr:rotate-180" /></Link>}
          {onPdf && <button onClick={onPdf} disabled={disabled} className="inline-flex min-h-9 items-center gap-1.5 text-[13px] font-semibold text-brand-700 hover:underline disabled:opacity-50"><FileDown className="size-4" />{t('assistant.pdf')}</button>}
        </div>
      )}
    </div>
  );
}
