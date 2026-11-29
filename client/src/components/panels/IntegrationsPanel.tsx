import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowUpRight, KeyRound, Link2, RefreshCw, ShoppingBag, Unplug } from 'lucide-react';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import type { MetaLinkRow } from '@/api/types.phase4';
import type { ShopifyStoreRow } from '@/api/types.shopify';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LinkModal, MetaAccessBadge } from '@/pages/meta/MetaSetup';
import { ConnectModal } from '@/pages/shopify/ShopifySetup';

/** One client's connections, each set up on its own: Meta (ads, Page, Instagram) and their Shopify store. */
export function IntegrationsPanel({ clientId }: { clientId: string }) {
  const { can } = useAuth();
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {can('meta.view') && <MetaCard clientId={clientId} />}
      {can('shopify.view') && <ShopifyCard clientId={clientId} />}
    </div>
  );
}

function CardTop({ icon: Icon, color, title, to, children }: { icon: typeof Activity; color: string; title: string; to: string; children?: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-9 items-center justify-center rounded-xl text-white" style={{ background: color }}><Icon className="size-4.5" /></span>
      <h3 className="min-w-0 flex-1 font-semibold text-zinc-900">{title}</h3>
      {children}
      <Link to={to} className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700">{t('integrations.viewResults')}<ArrowUpRight className="size-3.5" /></Link>
    </div>
  );
}

function MetaCard({ clientId }: { clientId: string }) {
  const { t, fmt } = useI18n();
  const { can } = useAuth();
  const q = useApi<{ items: MetaLinkRow[]; agencyConnected: boolean }>('/meta/links');
  const [editing, setEditing] = useState(false);
  const row = q.data?.items.find((r) => r.clientId === clientId);
  const l = row?.link;
  const linked = !!(l?.adAccountId || l?.pageId || l?.instagramId);
  const sync = useAction(() => api.post('/meta/sync', { clientId }), { success: t('meta.synced') });

  return (
    <Card className="p-5">
      <CardTop icon={Activity} color="#2a78d6" title={t('integrations.meta')} to="/meta" />
      {q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : q.isLoading || !row ? <SkeletonRows rows={2} /> : (
        <>
          <div className="mt-4 flex flex-wrap gap-1.5">
            <MetaAccessBadge row={row} agency={!!q.data?.agencyConnected} />
            {l?.adAccountName && <Badge tone="blue" dot={false}>{t('meta.adAccount')}: {l.adAccountName}</Badge>}
            {l?.pageName && <Badge tone="blue" dot={false}>Facebook: {l.pageName}</Badge>}
            {l?.instagramName && <Badge tone="orange" dot={false}>Instagram: @{l.instagramName}</Badge>}
          </div>
          <p className="mt-2 text-xs text-zinc-500">
            {!linked ? t('meta.links.none') : l?.lastSyncAt ? t('meta.lastSync', { when: fmt.relative(l.lastSyncAt) }) : t('meta.neverSynced')}
          </p>
          {l?.lastSyncError && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{l.lastSyncError}</p>}
          {can('meta.manage') && (
            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
              <Button size="sm" variant="secondary" icon={<Link2 className="size-4" />} onClick={() => setEditing(true)}>{t('integrations.setUpMeta')}</Button>
              {linked && <Button size="sm" variant="ghost" icon={<RefreshCw className="size-4" />} loading={sync.isPending} onClick={() => sync.mutate(undefined)}>{t('meta.syncNow')}</Button>}
            </div>
          )}
          {editing && <LinkModal row={row} onClose={() => setEditing(false)} />}
        </>
      )}
    </Card>
  );
}

function ShopifyCard({ clientId }: { clientId: string }) {
  const { t, fmt } = useI18n();
  const { can } = useAuth();
  const q = useApi<{ items: ShopifyStoreRow[] }>('/shopify/stores');
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const row = q.data?.items.find((r) => r.clientId === clientId);
  const s = row?.store;
  const sync = useAction(() => api.post('/shopify/sync', { clientId }), { success: t('shopify.synced') });
  const remove = useAction(() => api.del(`/shopify/stores/${clientId}`), { success: t('shopify.disconnected'), onSuccess: () => setConfirm(false) });

  return (
    <Card className="p-5">
      <CardTop icon={ShoppingBag} color="#5e8e3e" title={t('integrations.shopify')} to="/shopify" />
      {q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : q.isLoading || !row ? <SkeletonRows rows={2} /> : (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
            {s ? (
              <>
                <Badge tone="green" dot={false}>{s.shopName ?? s.shopDomain}</Badge>
                <span dir="ltr">{s.shopDomain}</span>
                {s.currency && <span>· {s.currency}</span>}
                <span>· {s.authType === 'token' ? t('shopify.method.token') : t('shopify.method.app')} ••••{s.secretHint}</span>
              </>
            ) : <Badge tone="amber" dot={false}>{t('shopify.stores.none')}</Badge>}
          </div>
          {s && <p className="mt-2 text-xs text-zinc-500">{s.lastSyncAt ? t('shopify.lastSync', { when: fmt.relative(s.lastSyncAt) }) : t('shopify.neverSynced')}</p>}
          {s?.lastSyncError && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{s.lastSyncError}</p>}
          {can('shopify.manage') && (
            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
              <Button size="sm" variant="secondary" icon={<KeyRound className="size-4" />} onClick={() => setEditing(true)}>{s ? t('shopify.reconnect') : t('shopify.connectStore')}</Button>
              {s && <Button size="sm" variant="ghost" icon={<RefreshCw className="size-4" />} loading={sync.isPending} onClick={() => sync.mutate(undefined)}>{t('shopify.syncNow')}</Button>}
              {s && <Button size="sm" variant="ghost" icon={<Unplug className="size-4" />} onClick={() => setConfirm(true)}>{t('shopify.disconnect')}</Button>}
            </div>
          )}
          {editing && <ConnectModal row={row} onClose={() => setEditing(false)} />}
          <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => remove.mutate(undefined)} loading={remove.isPending}
            title={t('shopify.disconnect')} message={t('shopify.disconnectConfirm', { client: row.companyName })} confirmLabel={t('shopify.disconnect')} />
        </>
      )}
    </Card>
  );
}
