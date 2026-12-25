// What a service's price may depend on when it is ordered: the ad spend, a shoot outside Abu Dhabi, the project's own
// price, and the agreed share of the client's sales. Used by the menu's order form and the lead's offer.
import { useI18n } from '@/i18n';
import { Checkbox, Input } from '@/components/ui/Form';
import type { ServiceItem } from './MenuPage';

export interface LineOptions { adSpend?: string; outside?: boolean; price?: string; salesShare?: string }
const num = (v?: string) => (v?.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
export const bySpend = (i: ServiceItem) => i.priceType === 'PERCENT_OF_SPEND' || i.spendIncluded != null;

/** As the server takes them; only what this service has. */
export const optionsBody = (i: ServiceItem, o: LineOptions = {}, staff = true) => ({
  ...(bySpend(i) && num(o.adSpend) !== undefined ? { adSpend: num(o.adSpend) } : {}),
  ...(i.outsideFee && o.outside ? { outside: true } : {}),
  ...(staff && i.priceFrom && num(o.price) !== undefined ? { price: num(o.price) } : {}),
  ...(staff && i.salesShare && num(o.salesShare) !== undefined ? { salesShare: num(o.salesShare) } : {}),
});
export const belowMinimum = (i: ServiceItem, o: LineOptions = {}) => bySpend(i) && num(o.adSpend) !== undefined && num(o.adSpend)! < (i.minSpend ?? 0);

export function LineOptionsFields({ item, value, onChange, staff }: { item: ServiceItem; value: LineOptions; onChange: (o: LineOptions) => void; staff: boolean }) {
  const { t, fmt } = useI18n();
  const field = (label: string, k: 'adSpend' | 'price' | 'salesShare', placeholder: string) => (
    <label className="flex items-center justify-between gap-3 text-xs text-zinc-600">
      <span className="min-w-0">{label}</span>
      <Input type="number" min={0} step="any" inputMode="decimal" className="w-28 shrink-0" value={value[k] ?? ''} placeholder={placeholder} onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
    </label>
  );
  if (!bySpend(item) && !item.outsideFee && !(staff && (item.priceFrom || item.salesShare))) return null;
  return (
    <div className="space-y-2 rounded-lg bg-zinc-50 p-2.5">
      {bySpend(item) && field(t('svc.opt.adSpend'), 'adSpend', String(item.minSpend ?? 0))}
      {belowMinimum(item, value) && <p className="text-xs text-rose-600">{t('svc.minSpend', { amount: fmt.money(item.minSpend ?? 0) })}</p>}
      {!!item.outsideFee && <Checkbox label={t('svc.opt.outside', { amount: fmt.money(item.outsideFee) })} checked={!!value.outside} onChange={(e) => onChange({ ...value, outside: e.target.checked })} />}
      {staff && item.priceFrom && field(t('svc.opt.price'), 'price', String(item.price))}
      {staff && item.salesShare && field(t('svc.opt.salesShare'), 'salesShare', '0')}
    </div>
  );
}
