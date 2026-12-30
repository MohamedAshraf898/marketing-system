import { Minus, Plus } from 'lucide-react';
import { useI18n } from '@/i18n';
import { Input } from '@/components/ui/Form';
import { cx } from '@/components/ui/cx';

/** How many tasks one task counts as for the person doing it ("2 videos" = 2 tasks). */
export const piecesOf = (t: { units?: number | null }) => t.units ?? 1;

/** "×2" next to the title of a task with more than one piece. */
export function PiecesBadge({ task, className }: { task: { units?: number | null }; className?: string }) {
  const { t, fmt } = useI18n();
  const n = piecesOf(task);
  if (n === 1) return null;
  return <span dir="ltr" title={t('cat.countsAs', { n: fmt.number(n) })} data-testid="pieces" className={cx('ms-1.5 inline-block shrink-0 rounded-md bg-brand-50 px-1.5 align-middle text-[11px] font-bold leading-5 text-brand-700 tabular', className)}>×{fmt.number(n)}</span>;
}

/** − [ 2 ] + : a whole number of pieces, at least one. `value` is text so the field can be empty while typing. */
export function PiecesInput({ id, value, onChange, onCommit, disabled, invalid }: { id: string; value: string; onChange: (v: string) => void; onCommit?: (n: number) => void; disabled?: boolean; invalid?: boolean }) {
  const { t } = useI18n();
  const n = Math.min(500, Math.max(1, Math.round(Number(value)) || 1));
  const step = (d: number) => { const v = Math.min(500, Math.max(1, n + d)); onChange(String(v)); onCommit?.(v); };
  const btn = 'flex h-10 w-11 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 max-sm:h-11';
  return (
    <div className="flex gap-2">
      <button type="button" className={btn} disabled={disabled || n <= 1} onClick={() => step(-1)} aria-label={t('cat.pieceLess')}><Minus className="size-4" /></button>
      <Input id={id} type="number" inputMode="numeric" min={1} max={500} step={1} dir="ltr" value={value} disabled={disabled} invalid={invalid} onChange={(e) => onChange(e.target.value)} onBlur={() => { onChange(String(n)); onCommit?.(n); }} className="min-w-0 flex-1 text-center font-semibold" />
      <button type="button" className={btn} disabled={disabled || n >= 500} onClick={() => step(1)} aria-label={t('cat.pieceMore')}><Plus className="size-4" /></button>
    </div>
  );
}
