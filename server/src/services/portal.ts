import type { ProfitSettings } from '@prisma/client';
import { prisma } from '../db';
import { storeDay } from './shopify';

/**
 * Client portal numbers (catalogPortal): the store sales chart, the "social numbers" block that depends on the client's
 * business model, and the net profit calculator. Every function takes ONE clientId that the route already checked.
 */

export const BUSINESS_MODELS = ['ECOMMERCE', 'LEADS', 'AWARENESS'] as const;
export type BusinessModel = (typeof BUSINESS_MODELS)[number];

const DAY = 86_400_000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export interface Window { from: Date; to: Date; days: number; prevFrom: Date }

/** "Today" for a client: the store's own calendar day when it has a Shopify store, else UTC. */
export async function clientToday(clientId: string): Promise<Date> {
  const store = await prisma.shopifyStore.findUnique({ where: { clientId }, select: { timezone: true } });
  return new Date(`${storeDay(new Date(), store?.timezone ?? null)}T12:00:00.000Z`);
}

// ───────────────────────── portal overview ─────────────────────────

export type KpiFormat = 'money' | 'number' | 'ratio' | 'percent';
export interface Kpi { key: string; value: number | null; previous: number | null; format: KpiFormat; invert?: boolean }

type AdSum = { spend: number; reach: number; impressions: number; clicks: number; conversions: number; conversionValue: number };
const sumAds = (rows: AdSum[]): AdSum =>
  rows.reduce<AdSum>((a, r) => ({ spend: a.spend + r.spend, reach: a.reach + r.reach, impressions: a.impressions + r.impressions, clicks: a.clicks + r.clicks, conversions: a.conversions + r.conversions, conversionValue: a.conversionValue + r.conversionValue }),
    { spend: 0, reach: 0, impressions: 0, clicks: 0, conversions: 0, conversionValue: 0 });

type SalesSum = { orders: number; revenue: number; refunds: number };
const sumSales = (rows: SalesSum[]): SalesSum => rows.reduce<SalesSum>((a, r) => ({ orders: a.orders + r.orders, revenue: a.revenue + r.revenue, refunds: a.refunds + r.refunds }), { orders: 0, revenue: 0, refunds: 0 });

type SocialRow = { channel: string; date: Date; followers: number | null; reach: number; views: number; engagement: number; linkClicks: number };
function sumSocial(rows: SocialRow[]) {
  // followers are a running total per channel: latest known minus first known in the window, then the channels added up
  const perChannel = new Map<string, { first: number; latest: number }>();
  for (const r of [...rows].sort((a, b) => a.date.getTime() - b.date.getTime())) {
    if (r.followers === null) continue;
    const f = perChannel.get(r.channel);
    perChannel.set(r.channel, { first: f?.first ?? r.followers, latest: r.followers });
  }
  const growth = perChannel.size ? [...perChannel.values()].reduce((n, f) => n + (f.latest - f.first), 0) : null;
  const followers = perChannel.size ? [...perChannel.values()].reduce((n, f) => n + f.latest, 0) : null;
  return {
    reach: rows.reduce((n, r) => n + r.reach, 0), views: rows.reduce((n, r) => n + r.views, 0),
    engagement: rows.reduce((n, r) => n + r.engagement, 0), linkClicks: rows.reduce((n, r) => n + r.linkClicks, 0),
    followers, followersGrowth: growth,
  };
}

const div = (a: number, b: number) => (b > 0 ? a / b : null);

export async function portalOverview(clientId: string, w: Window) {
  const { from, to, days, prevFrom } = w;
  const reportWhere = { clientId, campaign: { platform: 'META' as const } };
  const adSelect = { spend: true, reach: true, impressions: true, clicks: true, conversions: true, conversionValue: true } as const;
  const [client, store, link, salesNow, salesPrev, adsNow, adsPrev, socialNow, socialPrev] = await Promise.all([
    prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { businessModel: true } }),
    prisma.shopifyStore.findUnique({ where: { clientId }, select: { shopName: true, currency: true, lastSyncAt: true } }),
    prisma.metaLink.findUnique({ where: { clientId }, select: { adAccountId: true, pageId: true, instagramId: true } }),
    prisma.shopifyDaily.findMany({ where: { clientId, date: { gte: from, lte: to } }, select: { date: true, orders: true, revenue: true, refunds: true } }),
    prisma.shopifyDaily.findMany({ where: { clientId, date: { gte: prevFrom, lt: from } }, select: { orders: true, revenue: true, refunds: true } }),
    prisma.report.findMany({ where: { ...reportWhere, date: { gte: from, lte: to } }, select: adSelect }),
    prisma.report.findMany({ where: { ...reportWhere, date: { gte: prevFrom, lt: from } }, select: adSelect }),
    prisma.socialDaily.findMany({ where: { clientId, date: { gte: from, lte: to } }, select: { channel: true, date: true, followers: true, reach: true, views: true, engagement: true, linkClicks: true } }),
    prisma.socialDaily.findMany({ where: { clientId, date: { gte: prevFrom, lt: from } }, select: { channel: true, date: true, followers: true, reach: true, views: true, engagement: true, linkClicks: true } }),
  ]);

  // ── store sales chart ──
  let shopify = null as null | {
    shopName: string | null; currency: string | null; lastSyncAt: Date | null;
    totals: { sales: number; orders: number; aov: number; refunds: number }; previous: { sales: number; orders: number; aov: number };
    series: Array<{ date: string; sales: number; orders: number }>;
  };
  const sNow = sumSales(salesNow);
  const sPrev = sumSales(salesPrev);
  if (store) {
    const byDay = new Map<string, { date: string; sales: number; orders: number }>();
    for (let i = 0; i < days; i++) { const date = dayKey(new Date(from.getTime() + i * DAY)); byDay.set(date, { date, sales: 0, orders: 0 }); }
    for (const r of salesNow) { const d = byDay.get(dayKey(r.date)); if (d) { d.sales += r.revenue; d.orders += r.orders; } }
    shopify = {
      shopName: store.shopName, currency: store.currency, lastSyncAt: store.lastSyncAt,
      totals: { sales: round2(sNow.revenue), orders: sNow.orders, aov: round2(div(sNow.revenue, sNow.orders) ?? 0), refunds: round2(sNow.refunds) },
      previous: { sales: round2(sPrev.revenue), orders: sPrev.orders, aov: round2(div(sPrev.revenue, sPrev.orders) ?? 0) },
      series: [...byDay.values()].map((d) => ({ ...d, sales: round2(d.sales) })),
    };
  }

  // ── social numbers, by business model ──
  const model: BusinessModel = (client.businessModel as BusinessModel | null) ?? (store ? 'ECOMMERCE' : 'AWARENESS');
  const aNow = sumAds(adsNow);
  const aPrev = sumAds(adsPrev);
  const hasAds = !!link?.adAccountId || adsNow.length > 0 || adsPrev.length > 0;
  const hasSocial = socialNow.length > 0 || socialPrev.length > 0;
  const soNow = sumSocial(socialNow);
  const soPrev = sumSocial(socialPrev);
  const kpis: Kpi[] = [];
  const add = (key: string, value: number | null, previous: number | null, format: KpiFormat, invert?: boolean) =>
    kpis.push({ key, value: value === null ? null : round2(value), previous: previous === null ? null : round2(previous), format, ...(invert ? { invert } : {}) });

  if (model === 'ECOMMERCE') {
    // sales come from the store when there is one, else from the value Meta tracked for purchases
    const salesNowV = store ? sNow.revenue : aNow.conversionValue;
    const salesPrevV = store ? sPrev.revenue : aPrev.conversionValue;
    if (store || hasAds) add('sales', salesNowV, salesPrevV, 'money');
    if (store) add('orders', sNow.orders, sPrev.orders, 'number');
    if (hasAds) {
      add('roas', div(salesNowV, aNow.spend), div(salesPrevV, aPrev.spend), 'ratio');
      add('purchases', aNow.conversions, aPrev.conversions, 'number');
      add('spend', aNow.spend, aPrev.spend, 'money');
    }
  } else if (model === 'LEADS') {
    if (hasAds) {
      add('leads', aNow.conversions, aPrev.conversions, 'number');
      add('costPerLead', div(aNow.spend, aNow.conversions), div(aPrev.spend, aPrev.conversions), 'money', true);
      add('spend', aNow.spend, aPrev.spend, 'money');
      add('clicks', aNow.clicks, aPrev.clicks, 'number');
    }
    if (hasSocial && soNow.linkClicks + soPrev.linkClicks > 0) add('linkClicks', soNow.linkClicks, soPrev.linkClicks, 'number');
  } else {
    if (hasAds || hasSocial) add('reach', aNow.reach + soNow.reach, aPrev.reach + soPrev.reach, 'number');
    if (hasAds) add('impressions', aNow.impressions, aPrev.impressions, 'number');
    if (hasSocial) {
      if (soNow.followersGrowth !== null) add('followersGrowth', soNow.followersGrowth, soPrev.followersGrowth, 'number');
      add('engagement', soNow.engagement, soPrev.engagement, 'number');
      add('views', soNow.views, soPrev.views, 'number');
    }
  }

  return {
    range: { from: dayKey(from), to: dayKey(to), days },
    businessModel: client.businessModel, model,
    shopify,
    social: { hasAds, hasSocial, followers: soNow.followers, kpis },
  };
}

// ───────────────────────── net profit ─────────────────────────

export const PROFIT_FIELDS = ['cogsPercent', 'tabbySharePercent', 'tabbyFeePercent', 'tamaraSharePercent', 'tamaraFeePercent', 'shippingPerOrder', 'otherMonthly'] as const;
export type ProfitInputs = Record<(typeof PROFIT_FIELDS)[number], number>;

export const defaultProfitInputs = (): ProfitInputs => ({ cogsPercent: 0, tabbySharePercent: 0, tabbyFeePercent: 0, tamaraSharePercent: 0, tamaraFeePercent: 0, shippingPerOrder: 0, otherMonthly: 0 });

export function profitInputsOf(row: ProfitSettings | null): ProfitInputs & { updatedAt: Date | null } {
  const base = defaultProfitInputs();
  if (!row) return { ...base, updatedAt: null };
  for (const k of PROFIT_FIELDS) base[k] = row[k];
  return { ...base, updatedAt: row.updatedAt };
}

/** Pure math (tested on its own): Net sales − COGS − Tabby − Tamara − shipping − ad spend − other costs = net profit. */
export function computeProfit(s: ProfitInputs, d: { grossSales: number; refunds: number; orders: number; adSpend: number; days: number }) {
  const netSales = d.grossSales - d.refunds;
  const cogs = (netSales * s.cogsPercent) / 100;
  const tabbyFees = (netSales * (s.tabbySharePercent / 100) * s.tabbyFeePercent) / 100;
  const tamaraFees = (netSales * (s.tamaraSharePercent / 100) * s.tamaraFeePercent) / 100;
  const shipping = d.orders * s.shippingPerOrder;
  // fixed monthly costs prorated by day: a month is 365 / 12 days
  const otherCosts = (s.otherMonthly * 12 * d.days) / 365;
  const netProfit = netSales - cogs - tabbyFees - tamaraFees - shipping - d.adSpend - otherCosts;
  return {
    grossSales: round2(d.grossSales), refunds: round2(d.refunds), netSales: round2(netSales), orders: d.orders,
    cogs: round2(cogs), tabbyFees: round2(tabbyFees), tamaraFees: round2(tamaraFees), shipping: round2(shipping), adSpend: round2(d.adSpend), otherCosts: round2(otherCosts),
    netProfit: round2(netProfit),
    netMargin: netSales > 0 ? round2((netProfit / netSales) * 100) : null,
    profitPerOrder: d.orders > 0 ? round2(netProfit / d.orders) : null,
  };
}

export async function profitReport(clientId: string, w: Window) {
  const { from, to, days } = w;
  const [settingsRow, store, sales, spend] = await Promise.all([
    prisma.profitSettings.findUnique({ where: { clientId } }),
    prisma.shopifyStore.findUnique({ where: { clientId }, select: { shopName: true, currency: true, lastSyncAt: true } }),
    prisma.shopifyDaily.aggregate({ where: { clientId, date: { gte: from, lte: to } }, _sum: { revenue: true, refunds: true, orders: true } }),
    prisma.report.aggregate({ where: { clientId, campaign: { platform: 'META' }, date: { gte: from, lte: to } }, _sum: { spend: true } }),
  ]);
  const settings = profitInputsOf(settingsRow);
  return {
    range: { from: dayKey(from), to: dayKey(to), days },
    store: store ? { shopName: store.shopName, currency: store.currency, lastSyncAt: store.lastSyncAt } : null,
    settings,
    result: computeProfit(settings, {
      grossSales: sales._sum.revenue ?? 0, refunds: sales._sum.refunds ?? 0, orders: sales._sum.orders ?? 0, adSpend: spend._sum.spend ?? 0, days,
    }),
  };
}

// ───────────────────────── client home ─────────────────────────

/** Monday of the week that `today` (a client-local day at 12:00 UTC) is in, as a date-only value. */
export function weekStartOf(today: Date): Date {
  const day = new Date(`${dayKey(today)}T00:00:00.000Z`);
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);
}

/** What the agency delivered: deliverables sent to the client (designs, videos ...). */
export const HOME_WORK_TYPES = ['DESIGN', 'VIDEO', 'REEL', 'STORY', 'BANNER', 'COPY', 'OTHER'] as const;

/**
 * The client's first page, kept to what a client needs at a glance:
 * sales, ad spend and what each 1 of ad spend brought back (for the picked window, same sources as the Meta and Shopify pages),
 * this week's sales against the weekly target, the work delivered this week, the posts coming up on the content calendar
 * and how many items wait for their approval.
 */
/** Store sales in one currency over ad spend in another is not a return: no figure is shown then (same rule as the Shopify page). */
export const currenciesDiffer = (store?: { currency: string | null } | null, meta?: { currency: string | null } | null): boolean =>
  !!store?.currency && !!meta?.currency && store.currency.toUpperCase() !== meta.currency.toUpperCase();

export async function portalHome(clientId: string, w: Window, today: Date) {
  const { from, to, days } = w;
  const weekFrom = weekStartOf(today);
  const weekTo = new Date(`${dayKey(today)}T00:00:00.000Z`);
  const adWhere = { clientId, campaign: { platform: 'META' as const } };
  const in14 = new Date(weekTo.getTime() + 14 * DAY);
  const [client, store, metaLink, sales, ads, weekSales, weekAds, work, pendingApprovals, upcoming] = await Promise.all([
    prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { weeklySalesTarget: true } }),
    prisma.shopifyStore.findUnique({ where: { clientId }, select: { currency: true } }),
    prisma.metaLink.findUnique({ where: { clientId }, select: { currency: true } }),
    prisma.shopifyDaily.findMany({ where: { clientId, date: { gte: from, lte: to } }, select: { orders: true, revenue: true, refunds: true } }),
    prisma.report.aggregate({ where: { ...adWhere, date: { gte: from, lte: to } }, _sum: { spend: true, conversionValue: true } }),
    prisma.shopifyDaily.findMany({ where: { clientId, date: { gte: weekFrom, lte: weekTo } }, select: { orders: true, revenue: true, refunds: true } }),
    prisma.report.aggregate({ where: { ...adWhere, date: { gte: weekFrom, lte: weekTo } }, _sum: { conversionValue: true } }),
    prisma.deliverable.findMany({
      where: { clientId, submittedAt: { gte: weekFrom } },
      orderBy: { submittedAt: 'desc' },
      take: 20,
      select: { id: true, name: true, type: true, status: true, submittedAt: true },
    }),
    prisma.deliverable.count({ where: { clientId, status: 'PENDING_APPROVAL' } }),
    // posts on the content calendar for the next 14 days; the client only sees what was sent to them (same rule as the calendar)
    prisma.contentItem.findMany({
      where: { clientId, deliverable: { is: { submittedAt: { not: null } } }, publishDate: { gte: weekTo, lt: in14 }, status: { not: 'REJECTED' } },
      orderBy: { publishDate: 'asc' },
      take: 8,
      select: { id: true, title: true, platform: true, contentType: true, publishDate: true },
    }),
  ]);
  // sales come from the store when there is one, else from the purchase value Meta tracked
  const salesSource: 'store' | 'ads' = store ? 'store' : 'ads';
  const salesNow = store ? sumSales(sales).revenue : ads._sum.conversionValue ?? 0;
  const spend = ads._sum.spend ?? 0;
  const weekAchieved = store ? sumSales(weekSales).revenue : weekAds._sum.conversionValue ?? 0;
  const target = client.weeklySalesTarget && client.weeklySalesTarget > 0 ? client.weeklySalesTarget : null;
  const byType: Record<string, number> = {};
  for (const d of work) byType[d.type] = (byType[d.type] ?? 0) + 1;
  return {
    range: { from: dayKey(from), to: dayKey(to), days },
    sales: round2(salesNow), salesSource,
    spend: round2(spend),
    perDirham: currenciesDiffer(store, metaLink) ? null : spend > 0 ? round2(salesNow / spend) : null,
    currencyMismatch: currenciesDiffer(store, metaLink),
    weekTarget: { from: dayKey(weekFrom), to: dayKey(weekTo), target, achieved: round2(weekAchieved), percent: target ? Math.round((weekAchieved / target) * 100) : null },
    work: { from: dayKey(weekFrom), total: work.length, byType, items: work },
    pendingApprovals,
    upcoming,
  };
}
