import { useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, Plug, RefreshCw, ShoppingBag, Unplug } from 'lucide-react';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import type { ShopifyStoreRow } from '@/api/types.shopify';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { Field, Input } from '@/components/ui/Form';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { Segmented } from '@/components/ui/Tabs';
import { EntityLink } from '@/components/ui/EntityLink';

/** Setup: each client connects their own Shopify store (one store per client). */
export function ShopifySetup() {
  const { t, fmt } = useI18n();
  const rows = useApi<{ items: ShopifyStoreRow[] }>('/shopify/stores');
  const [editing, setEditing] = useState<ShopifyStoreRow | null>(null);
  const [removing, setRemoving] = useState<ShopifyStoreRow | null>(null);
  const [syncing, setSyncing] = useState<string | null>(null);
  const sync = useAction((clientId: string) => api.post('/shopify/sync', { clientId }), { success: t('shopify.synced'), onSuccess: () => setSyncing(null) });
  const remove = useAction((clientId: string) => api.del(`/shopify/stores/${clientId}`), { success: t('shopify.disconnected'), onSuccess: () => setRemoving(null) });
  const items = rows.data?.items ?? [];
  const connected = items.filter((r) => r.store).length;

  return (
    <Card className="overflow-hidden">
      <CardHeader title={t('shopify.stores.title')} subtitle={t('shopify.stores.subtitle', { n: connected, total: items.length })} />
      {rows.isError ? <ErrorState onRetry={() => void rows.refetch()} /> : rows.isLoading ? <SkeletonRows /> : items.length === 0 ? (
        <EmptyState icon={ShoppingBag} title={t('shopify.stores.noClients')} compact />
      ) : (
        <div className="mt-3 divide-y divide-line border-t border-line">
          {items.map((r) => {
            const s = r.store;
            return (
              <div key={r.clientId} className="flex flex-wrap items-center gap-3 px-5 py-3.5 sm:px-6">
                <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${s ? (s.lastSyncError ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700') : 'bg-zinc-100 text-zinc-400'}`}>
                  {s ? <CheckCircle2 className="size-4.5" /> : <Plug className="size-4.5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-zinc-900"><EntityLink kind="client" id={r.clientId}>{r.companyName}</EntityLink></p>
                  {s ? (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                      <Badge tone="green" dot={false}>{s.shopName ?? s.shopDomain}</Badge>
                      <span dir="ltr">{s.shopDomain}</span>
                      {s.currency && <span>· {s.currency}</span>}
                      <span>· {s.authType === 'token' ? t('shopify.method.token') : t('shopify.method.app')} ••••{s.secretHint}</span>
                      <span>· {s.lastSyncAt ? t('shopify.lastSync', { when: fmt.relative(s.lastSyncAt) }) : t('shopify.neverSynced')}</span>
                    </div>
                  ) : <p className="mt-0.5 text-xs text-zinc-400">{t('shopify.stores.none')}</p>}
                  {s?.lastSyncError && <p className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">{s.lastSyncError}</p>}
                </div>
                <div className="flex gap-2">
                  {s && (
                    <>
                      <Button size="sm" variant="ghost" icon={<RefreshCw className="size-4" />} loading={sync.isPending && syncing === r.clientId}
                        onClick={() => { setSyncing(r.clientId); sync.mutate(r.clientId); }}>{t('shopify.syncNow')}</Button>
                      <Button size="sm" variant="ghost" icon={<Unplug className="size-4" />} onClick={() => setRemoving(r)}>{t('shopify.disconnect')}</Button>
                    </>
                  )}
                  <Button size="sm" variant="secondary" icon={<KeyRound className="size-4" />} onClick={() => setEditing(r)}>{s ? t('shopify.reconnect') : t('shopify.connect')}</Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {editing && <ConnectModal row={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} onConfirm={() => removing && remove.mutate(removing.clientId)} loading={remove.isPending}
        title={t('shopify.disconnect')} message={t('shopify.disconnectConfirm', { client: removing?.companyName ?? '' })} confirmLabel={t('shopify.disconnect')} />
    </Card>
  );
}

type Method = 'app' | 'token';

export function ConnectModal({ row, onClose }: { row: ShopifyStoreRow; onClose: () => void }) {
  const { t } = useI18n();
  const [method, setMethod] = useState<Method>(row.store?.authType === 'token' ? 'token' : 'app');
  const [shopDomain, setShopDomain] = useState(row.store?.shopDomain ?? '');
  const [appClientId, setAppClientId] = useState('');
  const [secret, setSecret] = useState('');
  const save = useAction(
    () => api.put(`/shopify/stores/${row.clientId}`, method === 'token'
      ? { shopDomain: shopDomain.trim(), accessToken: secret.trim() }
      : { shopDomain: shopDomain.trim(), appClientId: appClientId.trim(), appClientSecret: secret.trim() }),
    { success: t('shopify.connected'), onSuccess: onClose },
  );
  const ready = shopDomain.trim().length >= 2 && secret.trim().length >= 10 && (method === 'token' || appClientId.trim().length >= 10);
  const steps = method === 'app' ? ['1', '2', '3', '4', '5'] : ['1', '2', '3', '4'];

  return (
    <Modal open onClose={onClose} size="lg" title={t('shopify.connectTitle', { client: row.companyName })} description={t('shopify.connectHint')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button onClick={() => save.mutate(undefined)} loading={save.isPending} disabled={!ready}>{t('shopify.connectAndSync')}</Button></>}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate(undefined); }}>
        <Segmented options={[{ id: 'app' as Method, label: t('shopify.method.app') }, { id: 'token' as Method, label: t('shopify.method.token') }]} value={method} onChange={setMethod} />
        <details className="rounded-xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700" open={!row.store}>
          <summary className="cursor-pointer font-medium text-zinc-900">{t('shopify.howTo.title')}</summary>
          <ol className="mt-2 list-decimal space-y-1 ps-5">
            {steps.map((n) => <li key={n}>{t(`shopify.howTo.${method}.${n}` as never)}</li>)}
          </ol>
          <a href={method === 'app' ? 'https://shopify.dev/docs/apps/build/dev-dashboard/get-api-access-tokens' : 'https://help.shopify.com/en/manual/apps/app-types/custom-apps'}
            target="_blank" rel="noreferrer noopener" className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700">
            {t('shopify.howTo.docs')}<ExternalLink className="size-3" />
          </a>
        </details>
        <Field label={t('shopify.storeAddress')} hint={t('shopify.storeAddressHint')}>
          {(id) => <Input id={id} dir="ltr" autoComplete="off" value={shopDomain} onChange={(e) => setShopDomain(e.target.value)} placeholder="brand.myshopify.com" />}
        </Field>
        {method === 'app' && (
          <Field label={t('shopify.appClientId')}>
            {(id) => <Input id={id} dir="ltr" autoComplete="off" value={appClientId} onChange={(e) => setAppClientId(e.target.value)} />}
          </Field>
        )}
        <Field label={method === 'app' ? t('shopify.appSecret') : t('shopify.accessToken')} hint={row.store ? t('shopify.replaceHint') : undefined}>
          {(id) => <Input id={id} type="password" dir="ltr" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={method === 'token' ? 'shpat_…' : undefined} />}
        </Field>
        <p className="text-xs text-zinc-500">{t('shopify.privacyNote')}</p>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
