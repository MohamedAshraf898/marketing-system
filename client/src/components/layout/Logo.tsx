import { useState } from 'react';
import { cx } from '@/components/ui/cx';
import { useBranding } from './BrandingProvider';

/** The agency logo when one was uploaded (Settings > Branding), otherwise the built-in OG System mark. */
export function LogoMark({ className }: { className?: string }) {
  const { logoUrl } = useBranding();
  const [failed, setFailed] = useState<string | null>(null);
  if (logoUrl && failed !== logoUrl) {
    return <img src={logoUrl} alt="" onError={() => setFailed(logoUrl)} className={cx('size-9 shrink-0 rounded-xl bg-white object-contain p-1', className)} />;
  }
  return (
    <span className={cx('inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-black', className)} aria-hidden>
      <img src="/og-mark.png" alt="" className="size-[82%] object-contain" draggable={false} />
    </span>
  );
}

export function Wordmark({ dark }: { dark?: boolean }) {
  const { agencyName, customName } = useBranding();
  if (customName) {
    return <span className={cx('max-w-[11rem] truncate text-[17px] font-semibold tracking-tight', dark ? 'text-white' : 'text-zinc-900')} title={agencyName}>{agencyName}</span>;
  }
  return (
    <span className={cx('whitespace-nowrap text-[17px] font-semibold tracking-tight', dark ? 'text-white' : 'text-zinc-900')}>
      OG System
    </span>
  );
}
