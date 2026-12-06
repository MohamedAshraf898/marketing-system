import { useState } from 'react';
import { CheckCircle2, KeyRound, Link2, Plug, RefreshCw, Unplug } from 'lucide-react';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import type { MetaAssets, MetaConnection, MetaLinkRow } from '@/api/types.phase4';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { Field, Input, Select } from '@/components/ui/Form';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { EntityLink } from '@/components/ui/EntityLink';

/** Setup: one agency token (admin) + which ad account / Page / Instagram belongs to which client. */
export function MetaSetup() {
  const { user } = useAuth();
  const conn = useApi<{ item: MetaConnection }>('/meta/connection');
  const c = conn.data?.item;
  return (
    <div className="space-y-6">
      {conn.isError ? <ErrorState onRetry={() => void conn.refetch()} /> : <ConnectionCard c={c} isAdmin={user?.role === 'ADMIN'} />}
      <LinksCard />
    </div>
  );
}

function ConnectionCard({ c, isAdmin }: { c?: MetaConnection; isAdmin: boolean }) {
  const { t, fmt } = useI18n();
  const [token, setToken] = useState('');
  const [confirm, setConfirm] = useState(false);
  const save = useAction(() => api.put('/meta/connection', { token: token.trim() }), { success: t('meta.connected'), onSuccess: () => setToken('') });
  const remove = useAction(() => api.del('/meta/connection'), { success: t('meta.disconnected'), onSuccess: () => setConfirm(false) });
  const syncAll = useAction(() => api.post('/meta/sync', {}), { success: t('meta.synced') });

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start gap-4">
        <span className={`flex size-10 items-center justify-center rounded-xl ${c?.connected ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-500'}`}>{c?.connected ? <CheckCircle2 className="size-5" /> : <Plug className="size-5" />}</span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-zinc-900">{c?.connected ? t('meta.connectedAs', { name: c.metaUserName ?? '' }) : t('meta.notConnected')}</h3>
          <p className="mt-0.5 text-sm text-zinc-500">
            {c?.connected
              ? <>{t('meta.tokenEnding', { hint: c.tokenHint ?? '' })} · {c.lastSyncAt ? t('meta.lastSync', { when: fmt.relative(c.lastSyncAt) }) : t('meta.neverSynced')}</>
              : t('meta.connectHint')}
          </p>
          {c?.connected && !!c.missingScopes?.length && <p className="mt-2 text-sm text-amber-700">{t('meta.missingScopes', { list: c.missingScopes.join(', ') })}</p>}
          {c?.lastSyncError && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{c.lastSyncError}</p>}
        </div>
        {c?.connected && isAdmin && (
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={<RefreshCw className="size-4" />} loading={syncAll.isPending} onClick={() => syncAll.mutate(undefined)}>{t('meta.syncAll')}</Button>
            <Button size="sm" variant="ghost" icon={<Unplug className="size-4" />} onClick={() => setConfirm(true)}>{t('meta.disconnect')}</Button>
          </div>
        )}
      </div>

      {isAdmin && (
        <div className="mt-5 border-t border-line pt-5">
          <details className="group mb-4 rounded-xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700" open={!c?.connected}>
            <summary className="cursor-pointer font-medium text-zinc-900">{t('meta.howTo.title')}</summary>
            <ol className="mt-2 list-decimal space-y-1 ps-5">
              <li>{t('meta.howTo.1')}</li>
              <li>{t('meta.howTo.2')}</li>
              <li>{t('meta.howTo.3')}</li>
              <li>{t('meta.howTo.4')}</li>
              <li>{t('meta.howTo.5')}</li>
            </ol>
          </details>
          <form onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }} className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
            <Field label={c?.connected ? t('meta.replaceToken') : t('meta.token')} className="flex-1">
              {(id) => <Input id={id} type="password" dir="ltr" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="EAAG…" />}
            </Field>
            <Button type="submit" icon={<KeyRound className="size-4" />} loading={save.isPending} disabled={token.trim().length < 20}>{c?.connected ? t('meta.update') : t('meta.connect')}</Button>
          </form>
        </div>
      )}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => remove.mutate(undefined)} loading={remove.isPending} title={t('meta.disconnect')} message={t('meta.disconnectConfirm')} confirmLabel={t('meta.disconnect')} />
    </Card>
  );
}

function LinksCard() {
  const { t, fmt } = useI18n();
  const links = useApi<{ items: MetaLinkRow[]; agencyConnected: boolean }>('/meta/links');
  const [editing, setEditing] = useState<MetaLinkRow | null>(null);
  return (
    <Card className="overflow-hidden">
      <CardHeader title={t('meta.links.title')} subtitle={t('meta.links.subtitle')} />
      {links.isLoading ? <SkeletonRows /> : (
        <div className="mt-3 divide-y divide-line border-t border-line">
          {(links.data?.items ?? []).map((r) => (
            <div key={r.clientId} className="flex flex-wrap items-center gap-3 px-5 py-3.5 sm:px-6">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-zinc-900"><EntityLink kind="client" id={r.clientId}>{r.companyName}</EntityLink></p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <MetaAccessBadge row={r} agency={!!links.data?.agencyConnected} />
                  {r.link?.adAccountName && <Badge tone="blue" dot={false}>{t('meta.adAccount')}: {r.link.adAccountName}</Badge>}
                  {r.link?.pageName && <Badge tone="blue" dot={false}>Facebook: {r.link.pageName}</Badge>}
                  {r.link?.instagramName && <Badge tone="orange" dot={false}>Instagram: @{r.link.instagramName}</Badge>}
                  {!r.link?.adAccountId && !r.link?.pageId && !r.link?.instagramId && <span className="text-xs text-zinc-400">{t('meta.links.none')}</span>}
                </div>
                {r.link?.lastSyncError && <p className="mt-1 text-xs text-amber-700">{r.link.lastSyncError}</p>}
              </div>
              {r.link?.lastSyncAt && <span className="text-xs text-zinc-500">{t('meta.lastSync', { when: fmt.relative(r.link.lastSyncAt) })}</span>}
              <Button size="sm" variant="secondary" icon={<Link2 className="size-4" />} onClick={() => setEditing(r)}>{t('meta.links.edit')}</Button>
            </div>
          ))}
        </div>
      )}
      {editing && <LinkModal row={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

/** Which Meta access a client uses: their own token, the agency connection, or none yet. */
export function MetaAccessBadge({ row, agency }: { row: MetaLinkRow; agency: boolean }) {
  const { t } = useI18n();
  if (row.link?.ownToken) return <Badge tone="violet" dot={false}>{t('meta.own.badge', { name: row.link.tokenUserName ?? '', hint: row.link.tokenHint ?? '' })}</Badge>;
  return agency ? <Badge tone="neutral" dot={false}>{t('meta.own.agencyBadge')}</Badge> : <Badge tone="neutral" dot={false}>{t('meta.own.noAccess')}</Badge>;
}

/** The client's own Meta token: add, replace or remove (then the agency connection is used again). */
function OwnTokenSection({ row }: { row: MetaLinkRow }) {
  const { t } = useI18n();
  const own = !!row.link?.ownToken;
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState('');
  const [confirm, setConfirm] = useState(false);
  const save = useAction(() => api.put(`/meta/clients/${row.clientId}/token`, { token: token.trim() }), { success: t('meta.own.saved'), onSuccess: () => { setToken(''); setOpen(false); } });
  const remove = useAction(() => api.del(`/meta/clients/${row.clientId}/token`), { success: t('meta.own.removed'), onSuccess: () => setConfirm(false) });
  return (
    <div className="rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-zinc-900">{t('meta.own.title')}</p>
          <p className="mt-0.5 text-xs text-zinc-500">{own ? t('meta.own.using', { name: row.link?.tokenUserName ?? '', hint: row.link?.tokenHint ?? '' }) : t('meta.own.hint')}</p>
        </div>
        {own && <Button size="sm" variant="ghost" icon={<Unplug className="size-4" />} onClick={() => setConfirm(true)}>{t('meta.own.remove')}</Button>}
        {!open && <Button size="sm" variant="secondary" icon={<KeyRound className="size-4" />} onClick={() => setOpen(true)}>{own ? t('meta.own.replace') : t('meta.own.add')}</Button>}
      </div>
      {open && (
        <form onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }} className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label={t('meta.token')} className="flex-1">
            {(id) => <Input id={id} type="password" dir="ltr" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="EAAG…" />}
          </Field>
          <Button type="submit" loading={save.isPending} disabled={token.trim().length < 20}>{t('meta.own.save')}</Button>
        </form>
      )}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => remove.mutate(undefined)} loading={remove.isPending}
        title={t('meta.own.remove')} message={t('meta.own.removeConfirm', { client: row.companyName })} confirmLabel={t('meta.own.remove')} />
    </div>
  );
}

export function LinkModal({ row, onClose }: { row: MetaLinkRow; onClose: () => void }) {
  const { t } = useI18n();
  // the row as it is now (the token section changes it while the window is open)
  const links = useApi<{ agencyConnected: boolean; items: MetaLinkRow[] }>('/meta/links');
  const live = links.data?.items.find((r) => r.clientId === row.clientId) ?? row;
  // Meta access is optional: without a token (own or agency) there is simply nothing to pick yet
  const hasAccess = !!live.link?.ownToken || !!links.data?.agencyConnected;
  const assets = useApi<{ item: MetaAssets }>('/meta/assets', { clientId: row.clientId }, { enabled: hasAccess });
  const [f, setF] = useState({ adAccountId: row.link?.adAccountId ?? '', pageId: row.link?.pageId ?? '', instagramId: row.link?.instagramId ?? '' });
  const a = assets.data?.item;
  const igOptions = (a?.pages ?? []).flatMap((p) => (p.instagram ? [{ ...p.instagram, page: p.name }] : []));
  const save = useAction(
    () => api.put(`/meta/links/${row.clientId}`, { adAccountId: f.adAccountId || null, pageId: f.pageId || null, instagramId: f.instagramId || null }),
    { success: t('meta.links.saved'), onSuccess: onClose },
  );
  const pickPage = (pageId: string) => {
    const ig = a?.pages.find((p) => p.id === pageId)?.instagram;
    setF((s) => ({ ...s, pageId, instagramId: s.instagramId || ig?.id || '' }));
  };
  return (
    <Modal open onClose={onClose} title={t('meta.links.editTitle', { client: row.companyName })} description={t('meta.links.editHint')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>{hasAccess ? <Button onClick={() => save.mutate(undefined)} loading={save.isPending}>{t('meta.links.saveAndSync')}</Button> : <Button onClick={onClose}>{t('common.close')}</Button>}</>}>
      <OwnTokenSection row={live} />
      {!hasAccess ? <p className="mt-4 rounded-xl bg-zinc-50 px-4 py-3 text-sm text-zinc-600">{t('meta.own.noAssets')}</p> : assets.isError ? <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{t('meta.own.noAssetsError')}</p> : assets.isLoading ? <SkeletonRows rows={3} /> : (
        <div className="mt-4 grid gap-4">
          <Field label={t('meta.adAccount')}>{(id) => (
            <Select id={id} value={f.adAccountId} onChange={(e) => setF((s) => ({ ...s, adAccountId: e.target.value }))}>
              <option value="">{t('common.noneOption')}</option>
              {a?.adAccounts.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.id.replace('act_', '')}){x.currency ? ` · ${x.currency}` : ''}{x.active ? '' : ` · ${t('meta.inactive')}`}</option>)}
            </Select>
          )}</Field>
          <Field label={t('meta.facebookPage')}>{(id) => (
            <Select id={id} value={f.pageId} onChange={(e) => pickPage(e.target.value)}>
              <option value="">{t('common.noneOption')}</option>
              {a?.pages.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
          )}</Field>
          <Field label={t('meta.instagramAccount')} hint={igOptions.length === 0 ? t('meta.noInstagram') : undefined}>{(id) => (
            <Select id={id} value={f.instagramId} onChange={(e) => setF((s) => ({ ...s, instagramId: e.target.value }))}>
              <option value="">{t('common.noneOption')}</option>
              {igOptions.map((x) => <option key={x.id} value={x.id}>@{x.username} ({x.page})</option>)}
            </Select>
          )}</Field>
        </div>
      )}
    </Modal>
  );
}
