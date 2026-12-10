// Meta (Facebook / Instagram) automation.
//
// One agency-wide Meta Business "system user" token (pasted once by an administrator) is used for every client.
// Each client is linked to its ad account, Facebook Page and Instagram account. A scheduled job then pulls, with no
// manual entry:
//   - ad campaigns            -> Campaign rows (platform META, created / updated automatically)
//   - daily campaign results  -> Report rows (spend, reach, impressions, clicks, conversions, value; ratios derived)
//   - Page / Instagram stats  -> SocialDaily rows (followers, reach, views, engagement ...)
//   - recent posts / reels    -> SocialPost rows with their latest numbers
// Every write is an upsert, so running a sync twice changes nothing.
import type { Objective, CampaignStatus, Prisma } from '@prisma/client';
import { config } from '../config';
import { prisma } from '../db';
import { graphAll, graphGet, MetaApiError } from '../integrations/meta/graph';
import { open, seal } from '../lib/secretBox';
import { audit } from './audit';
import { financeRecipients, notifyDedup } from './finance';
import { deriveRatios, syncCampaignSpent } from './reports';

const DAY = 86_400_000;
const SYSTEM = { ip: null, user: null } as const;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const utcDay = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00.000Z`);
const todayUtc = () => utcDay(new Date().toISOString());
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const int = (v: unknown) => Math.round(num(v));

// ───────────────────────── connection ─────────────────────────

export const REQUIRED_SCOPES = ['ads_read', 'pages_show_list', 'pages_read_engagement', 'read_insights', 'instagram_basic', 'instagram_manage_insights', 'business_management'];

export async function getToken(): Promise<string | null> {
  const c = await prisma.metaConnection.findUnique({ where: { id: 'singleton' } });
  return c ? open(c.tokenEnc) : null;
}

/** The token for one client: their own if they have one, else the agency connection. */
export async function tokenFor(clientId: string): Promise<string | null> {
  const link = await prisma.metaLink.findUnique({ where: { clientId }, select: { tokenEnc: true } });
  return link?.tokenEnc ? open(link.tokenEnc) : getToken();
}

/** Checks a client's own token with Meta and saves it (encrypted) on that client only. */
export async function connectClient(clientId: string, token: string) {
  const me = await graphGet<{ id: string; name?: string }>('me', token, { fields: 'id,name' });
  const data = { tokenEnc: seal(token), tokenHint: token.slice(-4), tokenUserName: me.name ?? me.id, lastSyncError: null };
  // the accounts picked with the previous token may not be visible to the new one: clear them so they are picked again
  const reset = { adAccountId: null, adAccountName: null, currency: null, pageId: null, pageName: null, pageTokenEnc: null, instagramId: null, instagramName: null };
  return prisma.metaLink.upsert({ where: { clientId }, create: { clientId, ...data }, update: { ...data, ...reset } });
}

/** Removes a client's own token; the client goes back to the agency connection (its accounts are picked again). */
export async function disconnectClient(clientId: string) {
  await prisma.metaLink.updateMany({
    where: { clientId },
    data: { tokenEnc: null, tokenHint: null, tokenUserName: null, adAccountId: null, adAccountName: null, currency: null, pageId: null, pageName: null, pageTokenEnc: null, instagramId: null, instagramName: null },
  });
}

/** Validates the token with Meta, then stores it encrypted. Returns what the settings screen shows. */
export async function connect(token: string, userId: string) {
  const me = await graphGet<{ id: string; name?: string }>('me', token, { fields: 'id,name' });
  const perms = await graphGet<{ data: Array<{ permission: string; status: string }> }>('me/permissions', token).catch(() => ({ data: [] }));
  const scopes = perms.data.filter((p) => p.status === 'granted').map((p) => p.permission);
  const data = { tokenEnc: seal(token), tokenHint: token.slice(-4), metaUserName: me.name ?? me.id, scopes: JSON.stringify(scopes), connectedById: userId, connectedAt: new Date(), lastSyncError: null };
  await prisma.metaConnection.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
  return connectionStatus();
}

export async function disconnect() {
  await prisma.metaConnection.deleteMany({});
  // clients with their own token keep working
  await prisma.metaLink.updateMany({ where: { tokenEnc: null }, data: { pageTokenEnc: null } });
}

export async function connectionStatus() {
  const c = await prisma.metaConnection.findUnique({ where: { id: 'singleton' } });
  if (!c) return { connected: false as const };
  const scopes: string[] = c.scopes ? JSON.parse(c.scopes) : [];
  return {
    connected: true as const,
    metaUserName: c.metaUserName,
    tokenHint: c.tokenHint,
    connectedAt: c.connectedAt,
    lastSyncAt: c.lastSyncAt,
    lastSyncStatus: c.lastSyncStatus,
    lastSyncError: c.lastSyncError,
    missingScopes: scopes.length ? REQUIRED_SCOPES.filter((s) => !scopes.includes(s)) : [],
  };
}

// ───────────────────────── assets the token can see ─────────────────────────

export interface MetaAssets {
  adAccounts: Array<{ id: string; name: string; currency: string | null; active: boolean }>;
  pages: Array<{ id: string; name: string; instagram: { id: string; username: string } | null }>;
}

export async function listAssets(token: string): Promise<MetaAssets> {
  const [accounts, pages] = await Promise.all([
    graphAll<any>('me/adaccounts', token, { fields: 'id,name,currency,account_status', limit: 200 }, 1000),
    graphAll<any>('me/accounts', token, { fields: 'id,name,instagram_business_account{id,username}', limit: 200 }, 1000),
  ]);
  return {
    adAccounts: accounts.map((a) => ({ id: String(a.id), name: String(a.name ?? a.id), currency: a.currency ?? null, active: Number(a.account_status) === 1 })),
    pages: pages.map((p) => ({
      id: String(p.id),
      name: String(p.name ?? p.id),
      instagram: p.instagram_business_account ? { id: String(p.instagram_business_account.id), username: String(p.instagram_business_account.username ?? '') } : null,
    })),
  };
}

/** Links (or unlinks, with nulls) a client's Meta assets. The page token is fetched from Meta, never typed in. */
export async function linkClient(clientId: string, input: { adAccountId: string | null; pageId: string | null; instagramId: string | null }) {
  const token = await tokenFor(clientId);
  if (!token) throw new MetaApiError('Connect Meta first: the agency connection or this client\'s own token.', 400);
  const assets = await listAssets(token);
  const account = input.adAccountId ? assets.adAccounts.find((a) => a.id === input.adAccountId) : null;
  if (input.adAccountId && !account) throw new MetaApiError('This ad account is not shared with the connected Meta user.', 400);
  const page = input.pageId ? assets.pages.find((p) => p.id === input.pageId) : null;
  if (input.pageId && !page) throw new MetaApiError('This Facebook Page is not shared with the connected Meta user.', 400);
  const ig = input.instagramId ? assets.pages.map((p) => p.instagram).find((i) => i?.id === input.instagramId) : null;
  if (input.instagramId && !ig) throw new MetaApiError('This Instagram account is not connected to any shared Page.', 400);

  let pageTokenEnc: string | null = null;
  if (page) {
    const p = await graphGet<{ access_token?: string }>(page.id, token, { fields: 'access_token' }).catch(() => ({ access_token: undefined }));
    pageTokenEnc = p.access_token ? seal(p.access_token) : null;
  }
  const data = {
    adAccountId: account?.id ?? null, adAccountName: account?.name ?? null, currency: account?.currency ?? null,
    pageId: page?.id ?? null, pageName: page?.name ?? null, pageTokenEnc,
    instagramId: ig?.id ?? null, instagramName: ig?.username ?? null,
  };
  return prisma.metaLink.upsert({ where: { clientId }, create: { clientId, ...data }, update: data });
}

// ───────────────────────── ads ─────────────────────────

const OBJECTIVES: Record<string, Objective> = {
  OUTCOME_SALES: 'SALES', CONVERSIONS: 'SALES', PRODUCT_CATALOG_SALES: 'SALES',
  OUTCOME_LEADS: 'LEADS', LEAD_GENERATION: 'LEADS', MESSAGES: 'LEADS',
  OUTCOME_TRAFFIC: 'TRAFFIC', LINK_CLICKS: 'TRAFFIC', OUTCOME_APP_PROMOTION: 'TRAFFIC', APP_INSTALLS: 'TRAFFIC',
  OUTCOME_AWARENESS: 'AWARENESS', REACH: 'AWARENESS', BRAND_AWARENESS: 'AWARENESS', VIDEO_VIEWS: 'AWARENESS',
  OUTCOME_ENGAGEMENT: 'ENGAGEMENT', POST_ENGAGEMENT: 'ENGAGEMENT', PAGE_LIKES: 'ENGAGEMENT', EVENT_RESPONSES: 'ENGAGEMENT',
};
const STATUSES: Record<string, CampaignStatus> = { ACTIVE: 'RUNNING', PAUSED: 'PAUSED', CAMPAIGN_PAUSED: 'PAUSED', ARCHIVED: 'COMPLETED', DELETED: 'COMPLETED', IN_PROCESS: 'PLANNING', WITH_ISSUES: 'PAUSED' };

/** One "result" per row, in priority order, so purchases and leads are never added together. */
const RESULT_TYPES = [
  ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase', 'onsite_web_purchase'],
  ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'leadgen_grouped'],
  ['onsite_conversion.messaging_conversation_started_7d'],
  ['offsite_conversion.fb_pixel_complete_registration', 'complete_registration'],
];
export function pickConversions(actions: any[] | undefined, values: any[] | undefined) {
  const get = (list: any[] | undefined, t: string) => list?.find((a) => a.action_type === t)?.value;
  for (const group of RESULT_TYPES) {
    const type = group.find((t) => get(actions, t) !== undefined);
    if (type) return { conversions: int(get(actions, type)), conversionValue: num(get(values, type)) };
  }
  return { conversions: 0, conversionValue: 0 };
}

/** A Meta campaign date, or null when there is none (Meta sends "no date" as the Unix epoch, 31 Dec 1969 / 1 Jan 1970). */
export function metaDate(v: unknown): Date | null {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000 ? null : d;
}

async function syncAds(clientId: string, adAccountId: string, token: string, since: Date, until: Date) {
  const campaigns = await graphAll<any>(`${adAccountId}/campaigns`, token, {
    fields: 'id,name,objective,effective_status,daily_budget,lifetime_budget,start_time,stop_time', limit: 200,
  }, 2000);
  const idByExternal = new Map<string, string>();
  for (const c of campaigns) {
    const budget = num(c.lifetime_budget) > 0 ? num(c.lifetime_budget) / 100 : num(c.daily_budget) / 100;
    const fields = {
      name: String(c.name ?? c.id).slice(0, 200),
      objective: OBJECTIVES[String(c.objective)] ?? 'TRAFFIC',
      status: STATUSES[String(c.effective_status)] ?? 'PAUSED',
      startDate: metaDate(c.start_time),
      endDate: metaDate(c.stop_time),
      budget,
      syncedAt: new Date(),
    };
    const row = await prisma.campaign.upsert({
      where: { platform_campaignExternalId: { platform: 'META', campaignExternalId: String(c.id) } },
      create: { clientId, platform: 'META', campaignExternalId: String(c.id), ...fields },
      update: fields,
      select: { id: true },
    });
    idByExternal.set(String(c.id), row.id);
  }

  const rows = await graphAll<any>(`${adAccountId}/insights`, token, {
    level: 'campaign', time_increment: 1, limit: 500,
    time_range: JSON.stringify({ since: ymd(since), until: ymd(until) }),
    fields: 'campaign_id,campaign_name,date_start,spend,reach,impressions,clicks,inline_link_clicks,actions,action_values',
  }, 20000);
  const touched = new Set<string>();
  for (const r of rows) {
    const campaignId = idByExternal.get(String(r.campaign_id));
    if (!campaignId) continue;
    const raw = {
      spend: num(r.spend), reach: int(r.reach), impressions: int(r.impressions),
      clicks: int(r.inline_link_clicks ?? r.clicks), ...pickConversions(r.actions, r.action_values),
    };
    const data = { ...raw, ...deriveRatios(raw) };
    const date = utcDay(String(r.date_start));
    await prisma.report.upsert({ where: { campaignId_date: { campaignId, date } }, create: { clientId, campaignId, date, ...data }, update: data });
    touched.add(campaignId);
  }
  for (const id of touched) await syncCampaignSpent(prisma, id);
  return { campaigns: campaigns.length, reportRows: rows.length };
}

/** The ads (creatives) of the account with their daily results, so a campaign page can show each creative and how it performs. */
async function syncCreatives(clientId: string, adAccountId: string, token: string, since: Date, until: Date) {
  const campaigns = await prisma.campaign.findMany({ where: { clientId, platform: 'META', campaignExternalId: { not: null } }, select: { id: true, campaignExternalId: true } });
  const campaignByExternal = new Map(campaigns.map((c) => [String(c.campaignExternalId), c.id]));
  const ads = await graphAll<any>(`${adAccountId}/ads`, token, {
    fields: 'id,name,campaign_id,effective_status,creative{thumbnail_url,image_url,object_type,title,body,call_to_action_type}', limit: 200,
  }, 2000);
  const idByExternal = new Map<string, string>();
  for (const a of ads) {
    const campaignId = campaignByExternal.get(String(a.campaign_id));
    if (!campaignId) continue;
    const c = a.creative ?? {};
    const fields = {
      campaignId,
      name: String(a.name ?? a.id).slice(0, 200),
      status: a.effective_status ? String(a.effective_status) : null,
      format: c.object_type ? String(c.object_type) : null,
      thumbnailUrl: c.thumbnail_url ? String(c.thumbnail_url) : null,
      imageUrl: c.image_url ? String(c.image_url) : null,
      headline: c.title ? String(c.title).slice(0, 300) : null,
      body: c.body ? String(c.body).slice(0, 2000) : null,
      callToAction: c.call_to_action_type ? String(c.call_to_action_type) : null,
      syncedAt: new Date(),
    };
    const row = await prisma.adCreative.upsert({
      where: { clientId_externalId: { clientId, externalId: String(a.id) } },
      create: { clientId, externalId: String(a.id), ...fields },
      update: fields,
      select: { id: true },
    });
    idByExternal.set(String(a.id), row.id);
  }
  const rows = await graphAll<any>(`${adAccountId}/insights`, token, {
    level: 'ad', time_increment: 1, limit: 500,
    time_range: JSON.stringify({ since: ymd(since), until: ymd(until) }),
    fields: 'ad_id,date_start,spend,reach,impressions,clicks,inline_link_clicks,actions,action_values',
  }, 20000);
  let daily = 0;
  for (const r of rows) {
    const adId = idByExternal.get(String(r.ad_id));
    if (!adId) continue;
    const data = {
      spend: num(r.spend), reach: int(r.reach), impressions: int(r.impressions),
      clicks: int(r.inline_link_clicks ?? r.clicks), ...pickConversions(r.actions, r.action_values),
    };
    const date = utcDay(String(r.date_start));
    await prisma.adCreativeDaily.upsert({ where: { adId_date: { adId, date } }, create: { adId, date, ...data }, update: data });
    daily++;
  }
  return { ads: idByExternal.size, days: daily };
}

// ───────────────────────── Facebook Page ─────────────────────────

/** Meta renames Page metrics from time to time: the first name that works wins. */
const PAGE_METRICS: Record<'reach' | 'views' | 'engagement' | 'profileViews', string[]> = {
  reach: ['page_total_media_view_unique', 'page_impressions_unique'],
  views: ['page_media_view', 'page_impressions'],
  engagement: ['page_post_engagements'],
  profileViews: ['page_views_total'],
};

async function pageMetric(pageId: string, token: string, names: string[], since: Date, until: Date): Promise<Map<string, number>> {
  for (const metric of names) {
    try {
      const res = await graphGet<{ data: Array<{ values: Array<{ value: unknown; end_time: string }> }> }>(`${pageId}/insights`, token, {
        metric, period: 'day', since: ymd(since), until: ymd(new Date(until.getTime() + DAY)),
      });
      const out = new Map<string, number>();
      // a daily value's end_time is the start of the NEXT day (Pacific time); step back to the day it describes
      for (const v of res.data?.[0]?.values ?? []) out.set(ymd(new Date(new Date(v.end_time).getTime() - DAY / 2)), int(v.value));
      return out;
    } catch (err) {
      if (err instanceof MetaApiError && err.isAuth) throw err;
    }
  }
  return new Map();
}

async function syncPage(clientId: string, pageId: string, pageToken: string, since: Date, until: Date) {
  const series = await Promise.all((Object.keys(PAGE_METRICS) as Array<keyof typeof PAGE_METRICS>).map(async (k) => [k, await pageMetric(pageId, pageToken, PAGE_METRICS[k], since, until)] as const));
  const info = await graphGet<{ followers_count?: number; fan_count?: number }>(pageId, pageToken, { fields: 'followers_count,fan_count' }).catch(() => ({} as { followers_count?: number; fan_count?: number }));
  const followers = info.followers_count ?? info.fan_count;
  const today = ymd(todayUtc());
  let days = 0;
  for (let d = since.getTime(); d <= until.getTime(); d += DAY) {
    const key = ymd(new Date(d));
    const vals = Object.fromEntries(series.map(([k, m]) => [k, m.get(key) ?? 0])) as Record<keyof typeof PAGE_METRICS, number>;
    const data = { ...vals, ...(key === today && followers !== undefined ? { followers } : {}) };
    await prisma.socialDaily.upsert({
      where: { clientId_channel_date: { clientId, channel: 'FACEBOOK', date: utcDay(key) } },
      create: { clientId, channel: 'FACEBOOK', date: utcDay(key), ...data },
      update: data,
    });
    days++;
  }
  // Like/comment counts need Meta's pages_read_user_content permission (or Page Public Content Access). Without it Meta
  // answers with error #10: still list the posts, just without those counts, and keep the rest of the sync going.
  const postFields = 'id,message,created_time,permalink_url,full_picture,shares';
  const loadPosts = (fields: string) => graphGet<{ data: any[] }>(`${pageId}/posts`, pageToken, { fields, limit: 15 });
  const posts = await loadPosts(`${postFields},reactions.summary(true).limit(0),comments.summary(true).limit(0)`)
    .catch((err) => {
      if (err instanceof MetaApiError && err.code === 10) return loadPosts(postFields).catch(() => ({ data: [] }));
      if (err instanceof MetaApiError && err.isAuth) throw err;
      return { data: [] };
    });
  for (const p of posts.data ?? []) {
    const likes = int(p.reactions?.summary?.total_count);
    const comments = int(p.comments?.summary?.total_count);
    const shares = int(p.shares?.count);
    const data = {
      clientId, permalink: p.permalink_url ?? null, caption: p.message ? String(p.message).slice(0, 2000) : null, mediaType: 'POST',
      thumbnailUrl: p.full_picture ?? null, postedAt: new Date(p.created_time), likes, comments, shares, engagement: likes + comments + shares,
    };
    await prisma.socialPost.upsert({ where: { channel_externalId: { channel: 'FACEBOOK', externalId: String(p.id) } }, create: { channel: 'FACEBOOK', externalId: String(p.id), ...data }, update: data });
  }
  return { days, posts: posts.data?.length ?? 0 };
}

// ───────────────────────── Instagram ─────────────────────────

async function syncInstagram(clientId: string, igId: string, token: string, since: Date, until: Date) {
  const info = await graphGet<{ followers_count?: number }>(igId, token, { fields: 'followers_count,media_count' });
  const today = ymd(todayUtc());
  let days = 0;
  for (let d = since.getTime(); d <= until.getTime(); d += DAY) {
    const day = new Date(d);
    const values: Record<string, number> = {};
    try {
      const res = await graphGet<{ data: Array<{ name: string; total_value?: { value: unknown } }> }>(`${igId}/insights`, token, {
        metric: 'reach,views,total_interactions,profile_views,website_clicks', metric_type: 'total_value', period: 'day',
        since: Math.floor(d / 1000), until: Math.floor((d + DAY) / 1000),
      });
      for (const m of res.data ?? []) values[m.name] = int(m.total_value?.value);
    } catch (err) {
      if (err instanceof MetaApiError && err.isAuth) throw err;
      continue; // Instagram keeps only ~2 years and rejects some days; skip them
    }
    const key = ymd(day);
    const data = {
      reach: values.reach ?? 0, views: values.views ?? 0, engagement: values.total_interactions ?? 0,
      profileViews: values.profile_views ?? 0, linkClicks: values.website_clicks ?? 0,
      ...(key === today && info.followers_count !== undefined ? { followers: info.followers_count } : {}),
    };
    await prisma.socialDaily.upsert({
      where: { clientId_channel_date: { clientId, channel: 'INSTAGRAM', date: day } },
      create: { clientId, channel: 'INSTAGRAM', date: day, ...data },
      update: data,
    });
    days++;
  }

  const media = await graphGet<{ data: any[] }>(`${igId}/media`, token, {
    fields: 'id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count', limit: 12,
  });
  for (const m of media.data ?? []) {
    const ins: Record<string, number> = {};
    try {
      const res = await graphGet<{ data: Array<{ name: string; values?: Array<{ value: unknown }>; total_value?: { value: unknown } }> }>(`${m.id}/insights`, token, { metric: 'reach,views,saved,shares,total_interactions' });
      for (const x of res.data ?? []) ins[x.name] = int(x.total_value?.value ?? x.values?.[0]?.value);
    } catch (err) {
      if (err instanceof MetaApiError && err.isAuth) throw err;
    }
    const likes = int(m.like_count);
    const comments = int(m.comments_count);
    const data = {
      clientId, permalink: m.permalink ?? null, caption: m.caption ? String(m.caption).slice(0, 2000) : null,
      mediaType: String(m.media_product_type === 'REELS' ? 'REEL' : m.media_type ?? 'POST'),
      thumbnailUrl: m.thumbnail_url ?? (m.media_type === 'VIDEO' ? null : m.media_url ?? null), postedAt: new Date(m.timestamp),
      likes, comments, reach: ins.reach ?? 0, views: ins.views ?? 0, saves: ins.saved ?? 0, shares: ins.shares ?? 0,
      engagement: ins.total_interactions ?? likes + comments,
    };
    await prisma.socialPost.upsert({ where: { channel_externalId: { channel: 'INSTAGRAM', externalId: String(m.id) } }, create: { channel: 'INSTAGRAM', externalId: String(m.id), ...data }, update: data });
  }
  return { days, posts: media.data?.length ?? 0 };
}

// ───────────────────────── budgets ─────────────────────────

/** After a sync: warns account managers / accountants at 80% and 100% of the client's monthly ad budget (once per level). */
export async function checkBudget(clientId: string, now = new Date()) {
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const budget = await prisma.adBudget.findUnique({ where: { clientId_month: { clientId, month } }, include: { client: { select: { companyName: true } } } });
  if (!budget || budget.amount <= 0) return null;
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const agg = await prisma.report.aggregate({ where: { clientId, date: { gte: month, lt: next } }, _sum: { spend: true } });
  const spent = agg._sum.spend ?? 0;
  const pct = (spent / budget.amount) * 100;
  const level = pct >= 100 ? 100 : pct >= 80 ? 80 : 0;
  if (level > budget.alertLevel) {
    await prisma.adBudget.update({ where: { id: budget.id }, data: { alertLevel: level } });
    const recipients = await financeRecipients(clientId, 'budgets.manage');
    await notifyDedup(recipients, {
      type: level >= 100 ? 'AD_BUDGET_EXCEEDED' : 'AD_BUDGET_WARNING', entity: 'client', entityId: clientId,
      data: { client: budget.client.companyName, spent: Math.round(spent * 100) / 100, budget: budget.amount, percent: Math.round(pct) },
    });
  }
  return { spent, budget: budget.amount, percent: pct };
}

// ───────────────────────── sync ─────────────────────────

export interface ClientSyncResult {
  clientId: string;
  ads?: { campaigns: number; reportRows: number };
  creatives?: { ads: number; days: number };
  facebook?: { days: number; posts: number };
  instagram?: { days: number; posts: number };
  errors: string[];
}

/** `adsDays`: how far back to re-read campaign and creative results (a manual sync backfills them; Page and Instagram keep `days`). */
export async function syncClient(clientId: string, opts: { days?: number; adsDays?: number; now?: Date } = {}): Promise<ClientSyncResult> {
  const link = await prisma.metaLink.findUnique({ where: { clientId } });
  const token = link?.tokenEnc ? open(link.tokenEnc) : await getToken();
  if (!token) throw new MetaApiError('Connect Meta first: the agency connection or this client\'s own token.', 400);
  if (!link) throw new MetaApiError('This client is not linked to any Meta account yet.', 400);

  const until = utcDay((opts.now ?? new Date()).toISOString());
  const days = opts.days ?? (link.lastSyncAt ? config.meta.refreshDays : config.meta.backfillDays);
  const since = new Date(until.getTime() - (Math.max(1, days) - 1) * DAY);
  const adsSince = opts.adsDays ? new Date(until.getTime() - (Math.max(days, opts.adsDays) - 1) * DAY) : since;
  const r: ClientSyncResult = { clientId, errors: [] };
  const step = async <T>(name: string, fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof MetaApiError && err.isAuth) throw err;
      r.errors.push(`${name}: ${(err as Error).message}`);
      return undefined;
    }
  };
  try {
    if (link.adAccountId) {
      r.ads = await step('ads', () => syncAds(clientId, link.adAccountId!, token, adsSince, until));
      // creatives are an extra: a problem here must not hide the campaign numbers
      if (r.ads) r.creatives = await step('creatives', () => syncCreatives(clientId, link.adAccountId!, token, adsSince, until));
    }
    if (link.pageId) {
      const pageToken = link.pageTokenEnc ? open(link.pageTokenEnc) : token;
      r.facebook = await step('facebook', () => syncPage(clientId, link.pageId!, pageToken, since, until));
    }
    // Instagram insights cover at most 30 days per request window; keep the first run reasonable
    if (link.instagramId) r.instagram = await step('instagram', () => syncInstagram(clientId, link.instagramId!, token, since, until));
  } catch (err) {
    r.errors.push((err as Error).message);
  }
  await prisma.metaLink.update({ where: { clientId }, data: { lastSyncAt: new Date(), lastSyncError: r.errors.length ? r.errors.join(' | ').slice(0, 1000) : null } });
  if (r.ads) await checkBudget(clientId).catch(() => undefined);
  await audit(SYSTEM, 'META_SYNCED', 'client', clientId, { ads: r.ads, facebook: r.facebook, instagram: r.instagram, errors: r.errors.length }, { clientId });
  return r;
}

let running = false;

/**
 * Scheduled run (hourly). Syncs the clients whose last sync is the oldest, at most `config.meta.batch` per run, so one run
 * stays well inside the time / request limits of a Cloudflare Worker however many clients there are.
 */
export async function runScheduledMetaSync(now = new Date()): Promise<ClientSyncResult[]> {
  if (running) return [];
  const conn = await prisma.metaConnection.findUnique({ where: { id: 'singleton' }, select: { id: true } });
  running = true;
  try {
    const due = new Date(now.getTime() - config.meta.minHoursBetweenSyncs * 3_600_000);
    const where: Prisma.MetaLinkWhereInput = {
      OR: [{ adAccountId: { not: null } }, { pageId: { not: null } }, { instagramId: { not: null } }],
      AND: [{ OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: due } }] }],
      client: { status: { notIn: ['ARCHIVED', 'CHURNED'] } },
      // without the agency connection, only clients with their own token can sync
      ...(conn ? {} : { tokenEnc: { not: null } }),
    };
    const links = await prisma.metaLink.findMany({ where, orderBy: { lastSyncAt: { sort: 'asc', nulls: 'first' } }, take: config.meta.batch, select: { clientId: true } });
    const results: ClientSyncResult[] = [];
    for (const l of links) results.push(await syncClient(l.clientId, { now }).catch((err) => ({ clientId: l.clientId, errors: [(err as Error).message] })));
    if (links.length && conn) {
      const failed = results.filter((x) => x.errors.length).length;
      await prisma.metaConnection.update({
        where: { id: 'singleton' },
        data: { lastSyncAt: new Date(), lastSyncStatus: failed === 0 ? 'ok' : failed === results.length ? 'error' : 'partial', lastSyncError: results.flatMap((x) => x.errors).join(' | ').slice(0, 1000) || null },
      });
    }
    return results;
  } finally {
    running = false;
  }
}
