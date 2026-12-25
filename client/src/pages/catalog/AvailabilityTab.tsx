// Account managers: each service available or full, its delivery time, and who is waiting for it.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Form';
import { useItemName, type ServiceItem } from './MenuPage';

interface Waiting { id: string; serviceId: string; createdAt: string; client: { id: string; name: string; companyName: string; phone: string | null } }

function Row({ item, waiting }: { item: ServiceItem; waiting: Waiting[] }) {
  const { t, fmt } = useI18n();
  const name = useItemName()(item);
  const [days, setDays] = useState(item.deliveryDays != null ? String(item.deliveryDays) : '');
  const save = useAction((b: { full?: boolean; deliveryDays?: number | null }) => api.patch(`/service-items/${item.id}/availability`, b), { success: t('svc.saved') });
  const done = useAction((id: string) => api.post(`/service-items/waiting/${id}/done`, {}), { success: t('svc.saved') });
  const value = days.trim() ? Math.max(0, Math.min(365, Math.floor(Number(days) || 0))) : null;
  return (
    <li className="px-5 py-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm font-medium text-zinc-900">{name}</p>
        <label className="flex items-center gap-2 text-xs text-zinc-500">
          {t('svc.deliveryDaysLabel')}
          <Input type="number" min={0} max={365} className="w-20" value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
        {value !== item.deliveryDays && <Button size="sm" loading={save.isPending} onClick={() => save.mutate({ deliveryDays: value })}>{t('common.save')}</Button>}
        <div className="flex gap-1 rounded-xl bg-zinc-100 p-1" role="group" aria-label={name}>
          {[false, true].map((full) => (
            <button key={String(full)} type="button" aria-pressed={!!item.fullAt === full} disabled={save.isPending} onClick={() => !!item.fullAt !== full && save.mutate({ full })}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${!!item.fullAt === full ? (full ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white') : 'text-zinc-500 hover:text-zinc-800'}`}>{t(full ? 'svc.full' : 'svc.available')}</button>
          ))}
        </div>
      </div>
      {waiting.length > 0 && (
        <div className="mt-3 rounded-xl border border-line">
          <p className="border-b border-line px-3 py-2 text-xs font-medium text-zinc-500">{t('svc.waitingList')} <Badge tone="amber" dot={false}>{fmt.number(waiting.length)}</Badge></p>
          <ul className="divide-y divide-line">
            {waiting.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                <Link to={`/clients/${w.client.id}`} className="min-w-0 flex-1 truncate text-brand-700 hover:underline">{w.client.companyName}</Link>
                {w.client.phone && <span dir="ltr" className="text-xs text-zinc-500">{w.client.phone}</span>}
                <span className="text-xs text-zinc-400">{fmt.date(w.createdAt)}</span>
                <Button size="sm" variant="secondary" loading={done.isPending} onClick={() => done.mutate(w.id)}>{t('svc.waitingDone')}</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

export function AvailabilityTab({ items }: { items: ServiceItem[] }) {
  const { t } = useI18n();
  const waiting = useApi<{ items: Waiting[] }>('/service-items/waiting');
  return (
    <Card className="overflow-hidden">
      <p className="border-b border-line px-5 py-3 text-[13px] text-zinc-500 sm:px-6">{t('svc.availabilityHint')}</p>
      <ul className="divide-y divide-line">
        {items.map((i) => <Row key={`${i.id}:${i.deliveryDays}`} item={i} waiting={(waiting.data?.items ?? []).filter((w) => w.serviceId === i.id)} />)}
      </ul>
    </Card>
  );
}
