import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Camera as Instagram, ExternalLink, Eye, Heart, ThumbsUp as Facebook, MousePointerClick, RefreshCw, ShoppingBag, Target, TrendingUp, Users, Wallet } from 'lucide-react';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import type { Campaign, Paged } from '@/api/types';
import type { ClientHomeData } from '@/components/portal/ClientHome';
import type { MetaOverview, SocialSummary } from '@/api/types.phase4';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonCards } from '@/components/ui/Feedback';
import { Select } from '@/components/ui/Form';
import { PageHeader } from '@/components/ui/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import { StatusBadge } from '@/components/ui/Badge';
import { useClientOptions } from '@/components/shared/options';
import { Delta, TrendChart } from '@/components/shared/TrendChart';
import { DAILY_PRESETS, RangePicker, useRange } from '@/components/shared/RangePicker';
import { META_CURRENCY, useMoneyIn } from '@/lib/money';
import { MetaSetup } from './MetaSetup';

/** Meta (Facebook + Instagram) results, filled automatically by the sync. Staff pick a client (or all); clients see their own. */
export function MetaPage() {
  const { user, can } = useAuth();
  const { t } = useI18n();
  const isClient = user?.role === 'CLIENT';
  const [tab, setTab] = useState<'results' | 'setup'>('results');
  const showSetup = !isClient && can('meta.manage');
  return (
    <div>
      <PageHeader title={t(isClient ? 'nav.client.ads' : 'meta.title')} subtitle={isClient ? t('meta.subtitleClient') : t('meta.subtitle')} />
      {showSetup && <Tabs className="mb-6" value={tab} onChange={setTab} tabs={[{ id: 'results', label: t('meta.tab.results') }, { id: 'setup', label: t('meta.tab.setup') }]} />}
      {tab === 'setup' && showSetup ? <MetaSetup /> : <MetaResults />}
    </div>
  );
}

function MetaResults() {
  const { user, can } = useAuth();
  const { t, fmt } = useI18n();
  const isClient = user?.role === 'CLIENT';
  const range = useRange();
  const money = useMoneyIn(META_CURRENCY);
  const [clientId, setClientId] = useState('');
  const { clients } = useClientOptions(!isClient);
  const q = useApi<MetaOverview>('/meta/overview', { ...range.params, clientId: clientId || undefined });
  const sync = useAction(() => api.post('/meta/sync', { clientId }), { success: t('meta.synced') });
  // clients: one return figure everywhere, so this page shows the home page's own number
  const home = useApi<ClientHomeData>('/portal/home', range.params, { enabled: isClient });
  const d = q.data;

  const toolbar = (
    <div className="mb-5 flex flex-wrap items-center gap-2.5">
      {!isClient && (
        <Select value={clientId} onChange={(e) => setClientId(e.target.value)} className="sm:w-64" aria-label={t('client.title')}>
          <option value="">{t('meta.allClients')}</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.companyName}</option>)}
        </Select>
      )}
      <RangePicker range={range} presets={DAILY_PRESETS} />
      <span className="ms-auto text-xs text-zinc-500">
        {d?.sync.lastSyncAt ? t('meta.lastSync', { when: fmt.relative(d.sync.lastSyncAt) }) : t('meta.neverSynced')}
        {!isClient && d && d.sync.errors > 0 && <Badge tone="amber" className="ms-2">{t('meta.syncErrors', { n: d.sync.errors })}</Badge>}
      </span>
      {clientId && can('meta.manage') && <Button size="sm" variant="secondary" icon={<RefreshCw className="size-4" />} loading={sync.isPending} onClick={() => sync.mutate(undefined)}>{t('meta.syncNow')}</Button>}
    </div>
  );

  if (q.isError) return <>{toolbar}<ErrorState onRetry={() => void q.refetch()} /></>;
  if (q.isLoading || !d) return <>{toolbar}<SkeletonCards count={6} className="lg:grid-cols-3" /></>;
  if (d.sync.linkedClients === 0) {
    return <>{toolbar}<EmptyState icon={Activity} title={t('meta.notLinked')} description={isClient ? t('meta.notLinkedClient') : t('meta.notLinkedStaff')} />{isClient && <OtherCampaigns all />}</>;
  }

  const a = d.ads.totals;
  const p = d.ads.previous;
  const costPerResult = a.conversions > 0 ? a.spend / a.conversions : 0;
  const prevCpr = p.conversions > 0 ? p.spend / p.conversions : 0;
  const allKpis = [
    { label: t('metric.spend'), value: money(a.spend), icon: Wallet, delta: <Delta now={a.spend} before={p.spend} /> },
    { label: t('meta.results'), value: fmt.number(a.conversions), icon: ShoppingBag, delta: <Delta now={a.conversions} before={p.conversions} /> },
    { label: t('meta.costPerResult'), value: costPerResult ? money(costPerResult) : '—', icon: Target, delta: <Delta now={costPerResult} before={prevCpr} invert /> },
    { label: t('metric.roas'), value: a.roas ? `${a.roas.toFixed(2)}x` : '—', icon: TrendingUp, delta: <Delta now={a.roas} before={p.roas} /> },
    { label: t('metric.clicks'), value: fmt.number(a.clicks), icon: MousePointerClick, delta: <Delta now={a.clicks} before={p.clicks} /> },
    { label: t('metric.ctr'), value: `${a.ctr.toFixed(2)}%`, icon: Eye, delta: <Delta now={a.ctr} before={p.ctr} /> },
  ];
  const perDirham = home.data?.perDirham;
  // clients: spend, results, cost per result and the return; no clicks, CTR or comparison percentages
  const kpis = isClient ? [...allKpis.slice(0, 3), { label: t('home.perDirham'), value: perDirham == null ? '—' : money(perDirham, { decimals: 2 }), icon: TrendingUp, delta: null }] : allKpis;

  return (
    <div>
      {toolbar}
      <h2 className="mb-3 text-sm font-semibold text-zinc-900">{t('meta.adsTitle')}</h2>
      <div className={`grid grid-cols-2 gap-3 sm:gap-4 ${isClient ? 'lg:grid-cols-4' : 'lg:grid-cols-3 xl:grid-cols-6'}`}>
        {kpis.map((k) => (
          <Card key={k.label} className="p-4">
            <div className="flex items-center gap-2 text-xs text-zinc-500"><k.icon className="size-4 text-zinc-400" />{k.label}</div>
            <p className="mt-2 text-xl font-semibold tabular text-zinc-900">{k.value}</p>
            {!isClient && <div className="mt-1 h-4">{k.delta}<span className="ms-1 text-[11px] text-zinc-400">{t('meta.vsPrevious')}</span></div>}
          </Card>
        ))}
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <CardHeader title={t('meta.spendAndResults')} className="!p-0" />
          <div className="mt-4">
            {d.ads.series.length === 0 ? <p className="py-16 text-center text-sm text-zinc-500">{t('meta.noAds')}</p>
              : <TrendChart data={d.ads.series} xKey="date" series={[{ key: 'spend', name: t('metric.spend') }]} format={(n) => money(n)} height={230} />}
          </div>
        </Card>
        <Card className="overflow-hidden">
          <CardHeader title={t('meta.topCampaigns')} />
          <div className="mt-3 divide-y divide-line border-t border-line">
            {d.ads.campaigns.length === 0 && <p className="px-5 py-8 text-center text-sm text-zinc-500">{t('meta.noAds')}</p>}
            {d.ads.campaigns.map((c) => (
              <div key={c.id} className="px-5 py-3">
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900">{c.name}</p>
                  {c.status && <StatusBadge group="campaignStatus" value={c.status} />}
                </div>
                <p className="mt-1 text-xs tabular text-zinc-500">{money(c.spend)} · {fmt.number(c.conversions)} {t('meta.results').toLowerCase()}{isClient ? c.conversions > 0 && <> · {t('meta.costPerResult')} {money(c.spend / c.conversions)}</> : <> · {c.roas ? `${c.roas.toFixed(2)}x` : '—'} ROAS</>}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {isClient && <OtherCampaigns />}

      {/* clients: only linked channels, and follower counts once Instagram is linked too */}
      <div className="mt-8 grid gap-5 lg:grid-cols-2">
        {(!isClient || d.facebook) && <SocialCard title="Facebook" icon={Facebook} s={d.facebook} color="#2a78d6" followers={!isClient || !!d.instagram} />}
        {(!isClient || d.instagram) && <SocialCard title="Instagram" icon={Instagram} s={d.instagram} color="#eb6834" followers />}
      </div>

      {d.topPosts.length > 0 && (
        <>
          <h2 className="mb-3 mt-8 text-sm font-semibold text-zinc-900">{t('meta.topPosts')}</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {d.topPosts.map((post) => (
              <Card key={post.id} className="flex gap-3 p-4">
                <div className="size-20 shrink-0 overflow-hidden rounded-lg bg-zinc-100">
                  {post.thumbnailUrl ? <img src={post.thumbnailUrl} alt="" className="size-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
                    : <div className="flex size-full items-center justify-center text-zinc-400">{post.channel === 'INSTAGRAM' ? <Instagram className="size-6" /> : <Facebook className="size-6" />}</div>}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                    <span>{post.channel === 'INSTAGRAM' ? 'Instagram' : 'Facebook'} · {post.mediaType}</span>
                    {post.client && <span className="truncate">· {post.client}</span>}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[13px] text-zinc-800">{post.caption ?? '—'}</p>
                  <p className="mt-1.5 flex flex-wrap gap-x-3 text-xs tabular text-zinc-600">
                    <span className="inline-flex items-center gap-1"><Heart className="size-3.5" />{fmt.compact(post.engagement)}</span>
                    {post.reach > 0 && <span className="inline-flex items-center gap-1"><Users className="size-3.5" />{fmt.compact(post.reach)}</span>}
                    {post.views > 0 && <span className="inline-flex items-center gap-1"><Eye className="size-3.5" />{fmt.compact(post.views)}</span>}
                  </p>
                  {post.permalink && <a href={post.permalink} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700">{t('meta.openPost')}<ExternalLink className="size-3" /></a>}
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Clients: campaigns outside Meta (Google, TikTok ...), or all of them while Meta is not linked, so none is out of reach. */
function OtherCampaigns({ all }: { all?: boolean }) {
  const { t, label } = useI18n();
  const q = useApi<Paged<Campaign>>('/campaigns', { page: 1, pageSize: 100 });
  const rows = (q.data?.items ?? []).filter((c) => all || c.platform !== 'META');
  if (!rows.length) return null;
  return (
    <Card className="mt-5 overflow-hidden">
      <CardHeader title={t(all ? 'nav.campaigns' : 'ads.otherCampaigns')} />
      <div className="mt-3 divide-y divide-line border-t border-line">
        {rows.map((c) => (
          <Link key={c.id} to={`/campaigns/${c.id}`} className="flex items-center gap-3 px-5 py-3 transition hover:bg-zinc-50">
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-zinc-900">{c.name}</span><span className="text-xs text-zinc-500">{label('platform', c.platform)}</span></span>
            <StatusBadge group="campaignStatus" value={c.status} />
          </Link>
        ))}
      </div>
    </Card>
  );
}

function SocialCard({ title, icon: Icon, s, color, followers }: { title: string; icon: typeof Facebook; s: SocialSummary | null; color: string; followers: boolean }) {
  const { t, fmt } = useI18n();
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-lg text-white" style={{ background: color }}><Icon className="size-4" /></span>
        <h3 className="font-semibold text-zinc-900">{title}</h3>
        {followers && s?.followers != null && (
          <span className="ms-auto text-end">
            <span className="block text-lg font-semibold tabular text-zinc-900">{fmt.number(s.followers)}</span>
            <span className="text-[11px] text-zinc-500">{t('meta.followers')}{s.followersChange ? <span dir="ltr" className={s.followersChange > 0 ? 'ms-1 text-emerald-600' : 'ms-1 text-rose-600'}>{s.followersChange > 0 ? '+' : ''}{fmt.number(s.followersChange)}</span> : null}</span>
          </span>
        )}
      </div>
      {!s ? <p className="py-10 text-center text-sm text-zinc-500">{t('meta.channelNotLinked')}</p> : (
        <>
          <dl className="mt-4 grid grid-cols-3 gap-3">
            {[['meta.reach', s.reach], ['meta.engagement', s.engagement], ['meta.profileViews', s.profileViews]].map(([k, v]) => (
              <div key={k as string} className="rounded-xl bg-zinc-50 px-3 py-2">
                <dd className="text-base font-semibold tabular text-zinc-900">{fmt.compact(v as number)}</dd>
                <dt className="text-[11px] text-zinc-500">{t(k as never)}</dt>
              </div>
            ))}
          </dl>
          <div className="mt-4"><TrendChart data={s.series} xKey="date" series={[{ key: 'reach', name: t('meta.reach'), color }, { key: 'engagement', name: t('meta.engagement') }]} format={(n) => fmt.number(n)} height={170} /></div>
        </>
      )}
    </Card>
  );
}
