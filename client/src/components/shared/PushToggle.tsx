import { BellRing } from 'lucide-react';
import { useI18n } from '@/i18n';
import { Button } from '@/components/ui/Button';
import { usePush } from '@/lib/push';

/** "Get notifications on this device": system pop-ups like WhatsApp / ClickUp. `compact` = the strip inside the bell. */
export function PushToggle({ compact }: { compact?: boolean }) {
  const { t } = useI18n();
  const { state, busy, enable, disable } = usePush();
  if (state === 'unsupported' || state === 'unavailable') return null;
  if (compact && state === 'on') return null;
  const hint = state === 'needs-install' ? t('push.needsInstall') : state === 'blocked' ? t('push.blocked') : state === 'on' ? t('push.onHint') : t('push.offHint');
  return (
    <div className={compact ? 'flex items-center gap-3 border-b border-line bg-brand-50/50 px-4 py-3' : 'mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-white px-5 py-4'}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><BellRing className="size-[18px]" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{state === 'on' ? t('push.onTitle') : t('push.title')}</span>
        <span className="block text-xs text-zinc-500">{hint}</span>
      </span>
      {state === 'off' && <Button size="sm" variant="brand" loading={busy} onClick={() => void enable()}>{t('push.turnOn')}</Button>}
      {state === 'on' && !compact && <Button size="sm" variant="secondary" loading={busy} onClick={() => void disable()}>{t('push.turnOff')}</Button>}
    </div>
  );
}
