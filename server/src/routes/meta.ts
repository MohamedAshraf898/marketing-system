import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { adminOnly, authenticate } from '../auth/middleware';
import { requirePerm, requirePermOrClient } from '../authz/permissions';
import { clientWhere, type Scope } from '../authz/scope';
import { prisma } from '../db';
import { MetaApiError } from '../integrations/meta/graph';
import { ctxOf } from '../lib/context';
import { ApiError, Errors } from '../lib/errors';
import { resolveRange } from '../lib/dates';
import { asyncHandler, idParam, parse, qs } from '../lib/http';
import { audit } from '../services/audit';
import * as meta from '../services/meta';
import { summarize } from '../services/reports';

export const metaRouter = Router();
metaRouter.use(authenticate);

const DAY = 86_400_000;
const and = <T extends object>(...parts: Array<T | undefined>) => ({ AND: parts.filter(Boolean) }) as T;

const toApi = (err: unknown) => (err instanceof MetaApiError ? new ApiError(err.isAuth || err.status === 400 ? 400 : 502, err.isAuth ? 'META_AUTH' : 'META_ERROR', err.message) : err);
const wrap = <T>(p: Promise<T>) => p.catch((e) => Promise.reject(toApi(e)));

async function assertClientVisible(scope: Scope, clientId: string) {
  const c = await prisma.client.findFirst({ where: { AND: [clientWhere(scope), { id: clientId }] }, select: { id: true } });
  if (!c) throw Errors.notFound();
}

// ── connection (administrators only: the token can read every client's accounts) ──

metaRouter.get('/connection', requirePerm('meta.view'), asyncHandler(async (_req, res) => res.json({ item: await meta.connectionStatus() })));

metaRouter.put(
  '/connection',
  adminOnly,
  asyncHandler(async (req, res) => {
    const { token } = parse(z.object({ token: z.string().trim().min(20).max(1000) }).strict(), req.body);
    const ctx = ctxOf(req);
    const item = await wrap(meta.connect(token, ctx.user.id));
    await audit(ctx, 'META_CONNECTED', 'meta', 'singleton', { as: item.connected ? item.metaUserName : null });
    res.json({ item });
  }),
);

metaRouter.delete(
  '/connection',
  adminOnly,
  asyncHandler(async (req, res) => {
    await meta.disconnect();
    await audit(ctxOf(req), 'META_DISCONNECTED', 'meta', 'singleton');
    res.json({ ok: true });
  }),
);

/** Ad accounts, Pages and Instagram accounts the connected token can see (for the link dropdowns). */
metaRouter.get(
  '/assets',
  requirePerm('meta.manage'),
  asyncHandler(async (req, res) => {
    // ?clientId= lists what that client's own token can see (or the agency's when the client has none)
    const clientId = qs(req.query, 'clientId');
    if (clientId) await assertClientVisible(req.scope!, clientId);
    const token = clientId ? await meta.tokenFor(clientId) : await meta.getToken();
    if (!token) throw Errors.badRequest('META_NOT_CONNECTED', 'Connect Meta first.');
    res.json({ item: await wrap(meta.listAssets(token)) });
  }),
);

// ── per-client links ──

metaRouter.get(
  '/links',
  requirePerm('meta.view'),
  asyncHandler(async (req, res) => {
    const clients = await prisma.client.findMany({
      where: and(clientWhere(req.scope!), { status: { not: 'ARCHIVED' } }),
      orderBy: { companyName: 'asc' },
      select: { id: true, companyName: true, metaLink: { select: { adAccountId: true, adAccountName: true, pageId: true, pageName: true, instagramId: true, instagramName: true, currency: true, lastSyncAt: true, lastSyncError: true, tokenEnc: true, tokenHint: true, tokenUserName: true } } },
      take: 500,
    });
    const agency = await prisma.metaConnection.findUnique({ where: { id: 'singleton' }, select: { id: true } });
    res.json({
      agencyConnected: !!agency,
      items: clients.map((c) => {
        const l = c.metaLink;
        return {
          clientId: c.id, companyName: c.companyName,
          link: l && { ...l, tokenEnc: undefined, ownToken: !!l.tokenEnc },
        };
      }),
    });
  }),
);

metaRouter.put(
  '/links/:clientId',
  requirePerm('meta.manage'),
  asyncHandler(async (req, res) => {
    const clientId = idParam(req, 'clientId');
    await assertClientVisible(req.scope!, clientId);
    const id = z.string().trim().max(100).nullable();
    const body = parse(z.object({ adAccountId: id, pageId: id, instagramId: id }).strict(), req.body);
    const link = await wrap(meta.linkClient(clientId, body));
    await audit(ctxOf(req), 'META_LINKED', 'client', clientId, { adAccount: !!link.adAccountId, page: !!link.pageId, instagram: !!link.instagramId }, { clientId });
    // first sync right away so the dashboard is not empty (errors are stored on the link and shown in the UI)
    const sync = await meta.syncClient(clientId).catch((e) => ({ errors: [(e as Error).message] }));
    res.json({ item: { ...link, pageTokenEnc: undefined }, sync });
  }),
);

// ── a client's own Meta token (instead of the agency connection) ──

metaRouter.put(
  '/clients/:clientId/token',
  requirePerm('meta.manage'),
  asyncHandler(async (req, res) => {
    const clientId = idParam(req, 'clientId');
    await assertClientVisible(req.scope!, clientId);
    const { token } = parse(z.object({ token: z.string().trim().min(20).max(1000) }).strict(), req.body);
    const ctx = ctxOf(req);
    const link = await wrap(meta.connectClient(clientId, token));
    await audit(ctx, 'META_CONNECTED', 'client', clientId, { as: link.tokenUserName, own: true }, { clientId });
    res.json({ item: { tokenHint: link.tokenHint, tokenUserName: link.tokenUserName, ownToken: true } });
  }),
);

metaRouter.delete(
  '/clients/:clientId/token',
  requirePerm('meta.manage'),
  asyncHandler(async (req, res) => {
    const clientId = idParam(req, 'clientId');
    await assertClientVisible(req.scope!, clientId);
    await meta.disconnectClient(clientId);
    await audit(ctxOf(req), 'META_DISCONNECTED', 'client', clientId, { own: true }, { clientId });
    res.json({ ok: true });
  }),
);

metaRouter.post(
  '/sync',
  requirePerm('meta.manage'),
  asyncHandler(async (req, res) => {
    const body = parse(z.object({ clientId: z.string().optional(), days: z.number().int().min(1).max(90).optional() }).strict(), req.body ?? {});
    if (body.clientId) {
      await assertClientVisible(req.scope!, body.clientId);
      // a manual sync of one client also re-reads the last 90 days of campaign results, so earlier gaps are filled
      return res.json({ items: [await wrap(meta.syncClient(body.clientId, { days: body.days, adsDays: 90 }))] });
    }
    if (req.user!.role !== 'ADMIN') throw Errors.forbidden();
    const links = await prisma.metaLink.findMany({ select: { clientId: true }, take: 25, orderBy: { lastSyncAt: { sort: 'asc', nulls: 'first' } } });
    const items = [];
    for (const l of links) items.push(await meta.syncClient(l.clientId, { days: body.days }).catch((e) => ({ clientId: l.clientId, errors: [(e as Error).message] })));
    res.json({ items });
  }),
);

// ── overview for dashboards (staff: their clients; CLIENT users: their own company) ──

metaRouter.get(
  '/overview',
  requirePermOrClient('meta.view'),
  asyncHandler(async (req, res) => {
    const scope = req.scope!;
    const clientId = scope.role === 'CLIENT' ? scope.clientId! : qs(req.query, 'clientId');
    if (clientId) await assertClientVisible(scope, clientId);
    const range = resolveRange({ from: qs(req.query, 'from'), to: qs(req.query, 'to'), days: qs(req.query, 'days'), ago: qs(req.query, 'ago') }, new Date());
    if (!range) throw Errors.validation({ from: 'invalid_range' });
    const { from, to, days, prevFrom } = range;
    const clientFilter: { clientId?: string | { in: string[] } } =
      clientId ? { clientId } : scope.role === 'ADMIN' ? {} : { clientId: { in: scope.visibleClientIds } };

    const reportWhere: Prisma.ReportWhereInput = { ...clientFilter, campaign: { platform: 'META' } };
    const [current, previous, byCampaign, social, posts, links] = await Promise.all([
      prisma.report.findMany({ where: { ...reportWhere, date: { gte: from, lte: to } }, select: { date: true, spend: true, reach: true, impressions: true, clicks: true, conversions: true, conversionValue: true } }),
      prisma.report.findMany({ where: { ...reportWhere, date: { gte: prevFrom, lt: from } }, select: { spend: true, reach: true, impressions: true, clicks: true, conversions: true, conversionValue: true } }),
      prisma.report.groupBy({ by: ['campaignId'], where: { ...reportWhere, date: { gte: from, lte: to } }, _sum: { spend: true, impressions: true, clicks: true, conversions: true, conversionValue: true }, orderBy: { _sum: { spend: 'desc' } }, take: 10 }),
      prisma.socialDaily.findMany({ where: { ...clientFilter, date: { gte: from, lte: to } }, orderBy: { date: 'asc' } }),
      prisma.socialPost.findMany({ where: { ...clientFilter, postedAt: { gte: new Date(to.getTime() - 90 * DAY) } }, orderBy: [{ engagement: 'desc' }], take: 6, include: { client: { select: { companyName: true } } } }),
      prisma.metaLink.findMany({ where: clientFilter.clientId ? { clientId: clientFilter.clientId } : {}, select: { clientId: true, lastSyncAt: true, lastSyncError: true, adAccountId: true, pageId: true, instagramId: true } }),
    ]);
    const names = new Map((await prisma.campaign.findMany({ where: { id: { in: byCampaign.map((c) => c.campaignId) } }, select: { id: true, name: true, status: true } })).map((c) => [c.id, c]));

    const byDay = new Map<string, { spend: number; clicks: number; conversions: number; impressions: number }>();
    for (const r of current) {
      const k = r.date.toISOString().slice(0, 10);
      const d = byDay.get(k) ?? { spend: 0, clicks: 0, conversions: 0, impressions: 0 };
      d.spend += r.spend; d.clicks += r.clicks; d.conversions += r.conversions; d.impressions += r.impressions;
      byDay.set(k, d);
    }
    const socialFor = (channel: 'FACEBOOK' | 'INSTAGRAM') => {
      const rows = social.filter((s) => s.channel === channel);
      if (!rows.length) return null;
      // followers are a running total per client: take each client's first and latest known value, then add the clients up
      const perClient = new Map<string, { first: number; latest: number }>();
      for (const r of rows) {
        if (r.followers === null) continue;
        const f = perClient.get(r.clientId);
        perClient.set(r.clientId, { first: f?.first ?? r.followers, latest: r.followers });
      }
      const latestFollowers = perClient.size ? [...perClient.values()].reduce((a, f) => a + f.latest, 0) : null;
      const firstFollowers = perClient.size ? [...perClient.values()].reduce((a, f) => a + f.first, 0) : null;
      const sum = (k: 'reach' | 'views' | 'engagement' | 'profileViews' | 'linkClicks') => rows.reduce((a, r) => a + r[k], 0);
      // one point per day, adding up the clients
      const days = new Map<string, { date: string; reach: number; engagement: number; views: number }>();
      for (const r of rows) {
        const date = r.date.toISOString().slice(0, 10);
        const d = days.get(date) ?? { date, reach: 0, engagement: 0, views: 0 };
        d.reach += r.reach; d.engagement += r.engagement; d.views += r.views;
        days.set(date, d);
      }
      return {
        followers: latestFollowers, followersChange: latestFollowers !== null && firstFollowers !== null && latestFollowers !== firstFollowers ? latestFollowers - firstFollowers : null,
        reach: sum('reach'), views: sum('views'), engagement: sum('engagement'), profileViews: sum('profileViews'), linkClicks: sum('linkClicks'),
        series: [...days.values()],
      };
    };

    res.json({
      range: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), days },
      ads: {
        totals: summarize(current),
        previous: summarize(previous),
        series: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v })),
        campaigns: byCampaign.map((c) => ({
          id: c.campaignId, name: names.get(c.campaignId)?.name ?? '—', status: names.get(c.campaignId)?.status ?? null,
          ...summarize([{ spend: c._sum.spend ?? 0, reach: 0, impressions: c._sum.impressions ?? 0, clicks: c._sum.clicks ?? 0, conversions: c._sum.conversions ?? 0, conversionValue: c._sum.conversionValue ?? 0 }]),
        })),
      },
      facebook: socialFor('FACEBOOK'),
      instagram: socialFor('INSTAGRAM'),
      topPosts: posts.map((p) => ({
        id: p.id, channel: p.channel, permalink: p.permalink, caption: p.caption?.slice(0, 160) ?? null, mediaType: p.mediaType, thumbnailUrl: p.thumbnailUrl,
        postedAt: p.postedAt, reach: p.reach, views: p.views, likes: p.likes, comments: p.comments, shares: p.shares, saves: p.saves, engagement: p.engagement,
        client: scope.role === 'CLIENT' ? undefined : p.client.companyName,
      })),
      sync: {
        linkedClients: links.length,
        lastSyncAt: links.reduce<Date | null>((m, l) => (l.lastSyncAt && (!m || l.lastSyncAt > m) ? l.lastSyncAt : m), null),
        // CLIENT users never see internal error text
        errors: scope.role === 'CLIENT' ? 0 : links.filter((l) => l.lastSyncError).length,
      },
    });
  }),
);

// ── creatives of one campaign with their results in a period (staff and the client who owns the campaign) ──

metaRouter.get(
  '/campaigns/:campaignId/creatives',
  requirePermOrClient('meta.view'),
  asyncHandler(async (req, res) => {
    const scope = req.scope!;
    const campaignId = idParam(req, 'campaignId');
    const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, client: clientWhere(scope) }, select: { id: true, clientId: true } });
    if (!campaign) throw Errors.notFound();
    const range = resolveRange({ from: qs(req.query, 'from'), to: qs(req.query, 'to'), days: qs(req.query, 'days'), ago: qs(req.query, 'ago') }, new Date());
    if (!range) throw Errors.validation({ from: 'invalid_range' });
    const ads = await prisma.adCreative.findMany({
      where: { campaignId },
      include: { daily: { where: { date: { gte: range.from, lte: range.to } }, select: { spend: true, reach: true, impressions: true, clicks: true, conversions: true, conversionValue: true } } },
    });
    const items = ads
      .map((a) => ({
        id: a.id, name: a.name, status: a.status, format: a.format, image: a.imageUrl ?? a.thumbnailUrl, headline: a.headline, body: a.body, callToAction: a.callToAction,
        results: summarize(a.daily),
      }))
      .sort((x, y) => y.results.spend - x.results.spend);
    res.json({ range: { from: range.from.toISOString().slice(0, 10), to: range.to.toISOString().slice(0, 10), days: range.days }, items });
  }),
);
