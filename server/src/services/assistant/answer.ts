/** The portal assistant's replies: reads the numbers of ONE client (through their own scope) and writes the sentence. */
import type { Prisma } from '@prisma/client';
import { campaignWhere, contentWhere, contractWhere, deliverableWhere, invoiceWhere, reportWhere, type Scope } from '../../authz/scope';
import { prisma } from '../../db';
import { dayKey, endOfDayUtc, parseDateOnly } from '../../lib/dates';
import { storeDay } from '../shopify';
import { weekStartOf } from '../portal';
import { currenciesDiffer, profitReport } from '../portal';
import { campaignsAnswer, commentsAnswer, filesAnswer, findByName, matchNames, messagesAnswer, named, newsAnswer, postsAnswer, projectsAnswer, requestsAnswer, tasksAnswer, type Out, type RecordCtx } from './records';
import { spanDays, stem, type Dimension, type Metric, type Period, type Query } from './understand';

export interface Reply {
  understood: boolean;
  language: 'ar' | 'en';
  text: string[];
  table?: { head: string[]; rows: string[][] };
  link?: { to: string; label: string };
  suggestions: string[];
}

type Lang = Query['language'];
const round = (n: number, d = 2) => Math.round((n + Number.EPSILON) * 10 ** d) / 10 ** d;
export const num = (n: number, d = 0) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d }).format(n);
const CURRENCY_AR: Record<string, string> = { AED: 'درهم', SAR: 'ريال سعودي', EGP: 'جنيه', KWD: 'دينار كويتي', QAR: 'ريال قطري', BHD: 'دينار بحريني', OMR: 'ريال عماني', USD: 'دولار' };
export const money = (n: number, lang: Lang, cur: string) => {
  const v = num(n, Math.abs(n) >= 1000 ? 0 : 2);
  return lang === 'ar' ? `${v} ${CURRENCY_AR[cur] ?? cur}` : `${cur} ${v}`;
};
export const within = (p: Period) => ({ gte: parseDateOnly(p.from), lte: endOfDayUtc(p.to) });
const div = (a: number, b: number) => (b > 0 ? a / b : null);

export const PLATFORM = {
  ar: { META: 'ميتا', GOOGLE: 'جوجل', TIKTOK: 'تيك توك', SNAPCHAT: 'سناب شات', OTHER: 'منصات أخرى' },
  en: { META: 'Meta', GOOGLE: 'Google', TIKTOK: 'TikTok', SNAPCHAT: 'Snapchat', OTHER: 'Other platforms' },
} as const;
const METRIC: Record<Lang, Record<Metric, string>> = {
  ar: { spend: 'الصرف على الإعلانات', sales: 'المبيعات', roas: 'العائد على الإنفاق', orders: 'طلبات المتجر', aov: 'متوسط قيمة الطلب', refunds: 'المرتجعات', results: 'نتائج الإعلانات (شراء أو عميل محتمل)', cpa: 'تكلفة النتيجة', clicks: 'نقرات الإعلانات', ctr: 'نسبة النقر', cpc: 'تكلفة النقرة', reach: 'وصول الإعلانات', impressions: 'مرات ظهور الإعلانات', followers: 'المتابعون', engagement: 'التفاعل على حساباتك' },
  en: { spend: 'Ad spend', sales: 'Sales', roas: 'Return on ad spend', orders: 'Store orders', aov: 'Average order value', refunds: 'Refunds', results: 'Ad results (purchases or leads)', cpa: 'Cost per result', clicks: 'Ad clicks', ctr: 'Click-through rate', cpc: 'Cost per click', reach: 'Ad reach', impressions: 'Ad impressions', followers: 'Followers', engagement: 'Engagement on your accounts' },
};
const MONEY: Metric[] = ['spend', 'sales', 'aov', 'refunds', 'cpa', 'cpc'];
const LOWER_IS_BETTER: Metric[] = ['cpa', 'cpc', 'refunds'];
const DIMENSION: Record<Lang, Record<Dimension, string>> = {
  ar: { platform: 'المنصة', campaign: 'الحملة', creative: 'الإعلان', product: 'المنتج', day: 'اليوم' },
  en: { platform: 'Platform', campaign: 'Campaign', creative: 'Ad', product: 'Product', day: 'Day' },
};
export const TYPE: Record<Lang, Record<string, string>> = {
  ar: { DESIGN: 'تصميم', VIDEO: 'فيديو', REEL: 'ريلز', STORY: 'ستوري', COPY: 'نص إعلاني', BANNER: 'بانر', OTHER: 'أخرى', POST: 'منشور', CAROUSEL: 'منشور متعدد الصور', ARTICLE: 'مقال', AD: 'إعلان' },
  en: { DESIGN: 'Design', VIDEO: 'Video', REEL: 'Reel', STORY: 'Story', COPY: 'Ad copy', BANNER: 'Banner', OTHER: 'Other', POST: 'Post', CAROUSEL: 'Carousel', ARTICLE: 'Article', AD: 'Ad' },
};

export const dateText = (s: string, lang: Lang, year = true) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(parseDateOnly(s));
const monthText = (s: string, lang: Lang) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(parseDateOnly(s));
export function periodText(p: Period, today: string, lang: Lang): string {
  const ar = lang === 'ar';
  if (p.from === p.to) {
    if (p.from === today) return ar ? 'اليوم' : 'today';
    if (dayKey(new Date(parseDateOnly(today).getTime() - 86_400_000)) === p.from) return ar ? 'أمس' : 'yesterday';
    return dateText(p.from, lang);
  }
  const lastOfMonth = dayKey(new Date(Date.UTC(+p.from.slice(0, 4), +p.from.slice(5, 7), 0)));
  if (p.from.endsWith('-01') && p.to === lastOfMonth) return monthText(p.from, lang);
  if (p.from.endsWith('-01') && p.to === today && p.from.slice(0, 7) === today.slice(0, 7)) return ar ? `${monthText(p.from, lang)} حتى اليوم` : `${monthText(p.from, lang)} so far`;
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  return ar ? `الفترة من ${dateText(p.from, lang, !sameYear)} إلى ${dateText(p.to, lang)}` : `${dateText(p.from, lang, !sameYear)} to ${dateText(p.to, lang)}`;
}

/** "how many videos did you make": only that type of work */
function workType(about: string[]): Prisma.DeliverableWhereInput {
  const t = ` ${about.join(' ')} `;
  const types = [/ (ال)?(فيديو|video)/.test(t) && (['VIDEO', 'REEL'] as const), / (ال)?(ريل|reel)/.test(t) && (['REEL'] as const), / (ال)?(تصميم|تصاميم|design)/.test(t) && (['DESIGN', 'BANNER'] as const), / (ال)?(ستوري|قصص|stor)/.test(t) && (['STORY'] as const)].flatMap((x) => (x ? [...x] : []));
  return types.length ? { type: { in: types } } : {};
}

/** "Today" for a client: the store's own calendar day when it has a store, else the UAE's. */
export async function assistantToday(clientId: string): Promise<string> {
  const store = await prisma.shopifyStore.findUnique({ where: { clientId }, select: { timezone: true } });
  return storeDay(new Date(), store?.timezone ?? 'Asia/Dubai');
}

// ───────────────────────── numbers ─────────────────────────

interface Sums { spend: number; sales: number; results: number; clicks: number; impressions: number; reach: number }
const AD_KEYS: Record<keyof Sums, true> = { spend: true, sales: true, results: true, clicks: true, impressions: true, reach: true };
const zero = (): Sums => ({ spend: 0, sales: 0, results: 0, clicks: 0, impressions: 0, reach: 0 });
const AD_SUM = { spend: true, conversionValue: true, conversions: true, clicks: true, impressions: true, reach: true } as const;
type RawSum = Record<keyof typeof AD_SUM, number | null>;
const toSums = (r: RawSum): Sums => ({ spend: r.spend ?? 0, sales: r.conversionValue ?? 0, results: r.conversions ?? 0, clicks: r.clicks ?? 0, impressions: r.impressions ?? 0, reach: r.reach ?? 0 });
const plus = (a: Sums, b: Sums) => { for (const k of Object.keys(AD_KEYS) as Array<keyof Sums>) a[k] += b[k]; return a; };

interface Ctx { campaignIds: string[] | null; scope: Scope; clientId: string; today: string; lang: Lang; adCur: string; storeCur: string; hasStore: boolean; mixed: boolean }
type Row = Sums & { name: string };
type Value = number | null;
interface Numbers { /** clients: the home page's return on ads (store sales, else what Meta tracked, over Meta spend) */ homeReturn?: Value; ads: Sums; adRows: number; platforms: Row[]; store: { sales: number; orders: number; refunds: number } | null; followers: { latest: number; growth: number } | null; engagement: number | null }

async function campaignRows(c: Ctx, p: Period, platform: Query['platform']) {
  const rows = await prisma.report.groupBy({ by: ['campaignId'], where: { AND: [reportWhere(c.scope), { date: within(p) }, platform ? { campaign: { platform } } : {}, c.campaignIds ? { campaignId: { in: c.campaignIds } } : {}] }, _sum: AD_SUM, _count: true });
  const names = await prisma.campaign.findMany({ where: { clientId: c.clientId, id: { in: rows.map((r) => r.campaignId) } }, select: { id: true, name: true, platform: true } });
  const byId = new Map(names.map((n) => [n.id, n]));
  return rows.flatMap((r) => { const n = byId.get(r.campaignId); return n ? [{ name: n.name, platform: n.platform, count: r._count, ...toSums(r._sum) }] : []; });
}

async function numbersOf(c: Ctx, p: Period, platform: Query['platform']): Promise<Numbers> {
  const [rows, store, social] = await Promise.all([
    campaignRows(c, p, platform),
    c.hasStore && !c.campaignIds ? prisma.shopifyDaily.aggregate({ where: { clientId: c.clientId, date: within(p) }, _sum: { revenue: true, orders: true, refunds: true } }) : null,
    prisma.socialDaily.findMany({ where: { clientId: c.clientId, date: within(p) }, orderBy: { date: 'asc' }, select: { channel: true, followers: true, engagement: true } }),
  ]);
  const ads = zero();
  const per = new Map<string, Row>();
  for (const r of rows) {
    const sums: Sums = { spend: r.spend, sales: r.sales, results: r.results, clicks: r.clicks, impressions: r.impressions, reach: r.reach };
    plus(ads, sums);
    const row = per.get(r.platform) ?? { name: PLATFORM[c.lang][r.platform], ...zero() };
    plus(row, sums);
    per.set(r.platform, row);
  }
  const ch = new Map<string, { first: number; latest: number }>();
  for (const s of social) if (s.followers !== null) ch.set(s.channel, { first: ch.get(s.channel)?.first ?? s.followers, latest: s.followers });
  const list = [...ch.values()];
  const meta = per.get('META');
  return {
    ...(c.scope.role === 'CLIENT' && !c.campaignIds && !platform ? { homeReturn: meta && !c.mixed ? div(store ? store._sum.revenue ?? 0 : meta.sales, meta.spend) : null } : {}),
    ads, adRows: rows.length, platforms: [...per.values()],
    store: store ? { sales: store._sum.revenue ?? 0, orders: store._sum.orders ?? 0, refunds: store._sum.refunds ?? 0 } : null,
    followers: list.length ? { latest: list.reduce((n, f) => n + f.latest, 0), growth: list.reduce((n, f) => n + f.latest - f.first, 0) } : null,
    engagement: social.length ? social.reduce((n, s) => n + s.engagement, 0) : null,
  };
}

/** null = there is no data for it (which is not the same as zero). */
function valueOf(m: Metric, n: Numbers, platform: Query['platform']): Value {
  const a = n.ads;
  const store = platform ? null : n.store;
  const ad = (v: Value) => (n.adRows ? v : null);
  switch (m) {
    case 'sales': return store ? store.sales : ad(a.sales);
    case 'orders': return store ? store.orders : null;
    case 'refunds': return store ? store.refunds : null;
    case 'aov': return store ? div(store.sales, store.orders) : null;
    case 'followers': return n.followers?.latest ?? null;
    case 'engagement': return n.engagement;
    case 'spend': return ad(a.spend);
    case 'roas': return n.homeReturn !== undefined ? n.homeReturn : ad(div(a.sales, a.spend));
    case 'cpa': return ad(div(a.spend, a.results));
    case 'cpc': return ad(div(a.spend, a.clicks));
    case 'ctr': return ad(a.impressions > 0 ? (a.clicks / a.impressions) * 100 : null);
    default: return ad(a[m]);
  }
}
function show(m: Metric, v: number, c: Ctx, fromStore: boolean): string {
  if (m === 'roas') return `${num(round(v), 2)}x`;
  if (m === 'ctr') return `${num(round(v), 2)}%`;
  if (MONEY.includes(m)) return money(v, c.lang, fromStore && ['sales', 'aov', 'refunds'].includes(m) ? c.storeCur : c.adCur);
  return num(v);
}
const change = (now: Value, before: Value) => (now === null || before === null || before === 0 ? null : Math.round(((now - before) / before) * 100));
const signed = (pct: number | null) => (pct === null ? '—' : `${pct > 0 ? '+' : ''}${num(pct)}%`);
function changeText(pct: number | null, lang: Lang): string {
  if (pct === null) return '—';
  if (pct === 0) return lang === 'ar' ? 'بدون تغيير' : 'No change';
  return lang === 'ar' ? `${pct > 0 ? 'زيادة' : 'انخفاض'} ${num(Math.abs(pct))}%` : `${pct > 0 ? 'Up' : 'Down'} ${num(Math.abs(pct))}%`;
}

// ───────────────────────── replies ─────────────────────────

const SUGGEST: Record<Lang, Record<'due' | 'spend' | 'platform' | 'compare' | 'approvals' | 'invoices' | 'work' | 'campaign' | 'product' | 'why', string>> = {
  ar: { due: 'متى تنتهي طلباتي؟', spend: 'كم صرفت وكم بعت هذا الشهر؟', platform: 'ما أفضل منصة هذا الشهر؟', compare: 'قارن هذا الشهر بالشهر الماضي', approvals: 'ما الذي ينتظر موافقتي؟', invoices: 'هل عليّ فواتير؟', work: 'ماذا أنجزتم لي هذا الأسبوع؟', campaign: 'ما أفضل حملة؟', product: 'ما أكثر منتج مبيعًا؟', why: 'لماذا تغيّرت المبيعات؟' },
  en: { due: 'When will my requests be ready?', spend: 'How much did I spend and sell this month?', platform: 'What is my best platform this month?', compare: 'Compare this month to last month', approvals: 'What is waiting for my approval?', invoices: 'Do I have unpaid invoices?', work: 'What did you do for me this week?', campaign: 'What is my best campaign?', product: 'What is my best-selling product?', why: 'Why did sales change?' },
};
type SuggestKey = keyof (typeof SUGGEST)['ar'];
export const starters = (lang: Lang): string[] => (['due', 'spend', 'platform', 'compare', 'approvals', 'invoices', 'work'] as SuggestKey[]).map((k) => SUGGEST[lang][k]);

export async function answer(q: Query, scope: Scope, clientId: string, today: string, full = false): Promise<Reply> {
  const most = (n: number) => (full ? 200 : n); // a saved file holds the whole list
  const lang = q.language;
  const L = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const [store, link] = await Promise.all([
    prisma.shopifyStore.findUnique({ where: { clientId }, select: { currency: true } }),
    prisma.metaLink.findUnique({ where: { clientId }, select: { currency: true } }),
  ]);
  const c: Ctx = { campaignIds: null, scope, clientId, today, lang, adCur: link?.currency || 'AED', storeCur: store?.currency || 'AED', hasStore: !!store, mixed: currenciesDiffer(store, link) };
  const next = (...k: SuggestKey[]) => k.map((x) => SUGGEST[lang][x]);
  const reply = (text: string[], more: Partial<Reply> = {}): Reply => ({ understood: true, language: lang, text, suggestions: [], ...more });
  const chat = { to: '/chat', label: L('راسل مدير حسابك', 'Message your account manager') };
  const when = periodText(q.period, today, lang);
  const platformText = q.platform ? L(` على ${PLATFORM.ar[q.platform]}`, ` on ${PLATFORM.en[q.platform]}`) : '';
  // "in September 2026", but plain "today" / "yesterday"
  const inWhen = q.period.from === q.period.to && ['اليوم', 'أمس', 'today', 'yesterday'].includes(when) ? when : L(`في ${when}`, `for ${when}`);
  const on = platformText;
  const noData = () => reply([L(`لا توجد بيانات مسجلة${on} ${inWhen}.`, `There is no data${on} ${inWhen}.`)], { suggestions: next('compare', 'platform'), link: chat });

  const rc: RecordCtx = {
    scope, clientId, today, q, L, most, money: (n) => money(n, lang, 'AED'),
    date: (d, year = true) => (d ? dateText(dayKey(d), lang, year) : '—'),
    type: (t) => TYPE[lang][t] ?? t, platform: (p) => PLATFORM[lang][p as keyof (typeof PLATFORM)['ar']] ?? p,
  };
  const record = (o: Out, ...k: SuggestKey[]): Reply => reply(o.text, { table: o.table, link: o.link, suggestions: next(...k) });

  // a thing of theirs called by its name: "where is the winter video?"
  if (['unknown', 'work', 'approvals', 'upcoming', 'requests', 'tasks', 'projects', 'campaigns', 'comments', 'news'].includes(q.kind)) {
    const hit = await findByName(rc);
    if (hit) return record(hit);
  } else if (['invoices', 'contract', 'messages', 'profit', 'posts', 'greeting', 'thanks', 'help', 'manager'].includes(q.kind) || (q.kind === 'overview' && !q.platform && !q.compare && !q.metrics.length)) {
    const hit = await findByName(rc, true);
    if (hit) return record(hit);
  } else if (q.kind === 'rank' && q.dimension === 'campaign' && q.about.length) {
    // "how much did the retargeting campaign spend?" is about that one, not a ranking
    const camps = await prisma.campaign.findMany({ where: campaignWhere(scope), select: { name: true } });
    if (matchNames(q.about, camps.map((x) => named(x.name))).length) return figures();
  }

  switch (q.kind) {
    case 'greeting':
    case 'help':
      return reply([L('أهلًا بك! أجيبك من أرقام حسابك مباشرة. اكتب سؤالك بطريقتك.', 'Hello! I answer straight from your account numbers. Ask in your own words.'),
        L('اسألني عن طلباتك ومواعيدها، والمهام والمشاريع والحملات، والصرف والمبيعات، والرسائل والملفات والفواتير. ويمكنك كتابة اسم أي تصميم أو طلب لأخبرك أين وصل.', 'Ask about your requests and their dates, tasks, projects, campaigns, spend and sales, messages, files or invoices. Or type the name of a design or request to see where it stands.')], { suggestions: starters(lang) });
    case 'thanks':
      return reply([L('على الرحب والسعة.', 'You are welcome.')], { suggestions: next('spend', 'approvals') });
    case 'unknown':
      return { ...reply([L('لم أفهم السؤال جيدًا، ولا أريد أن أعطيك رقمًا خاطئًا. جرّب أحد هذه الأسئلة أو راسل مدير حسابك.', 'I did not quite get that, and I do not want to give you a wrong number. Try one of these, or message your account manager.')], { suggestions: starters(lang), link: chat }), understood: false };
    case 'manager': {
      const cl = await prisma.client.findUnique({ where: { id: clientId }, select: { accountManager: { select: { name: true } } } });
      const name = cl?.accountManager?.name;
      return reply([name ? L(`مدير حسابك: ${name}. يمكنك التواصل من صفحة المحادثة.`, `Your account manager is ${name}. You can message them on the chat page.`) : L('راسل فريقنا من صفحة المحادثة وسيرد عليك.', 'Message our team on the chat page and they will reply.')], { link: chat });
    }
    case 'services': {
      const all = await prisma.serviceItem.findMany({ where: { active: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
      const link = { to: '/menu', label: L('قائمة الخدمات', 'Service menu') };
      if (!all.length) return reply([L('تجد كل الخدمات وأسعارها ومدة التسليم في قائمة الخدمات.', 'All services, prices and delivery times are on the service menu.')], { link });
      // here "video" and "store" are the names themselves, so every word counts
      const words = q.about.map(stem);
      const hits = all.filter((s) => { const n = named(`${s.name} ${s.nameAr ?? ''}`).words; return words.some((w) => n.some((x) => x === w)); });
      const price = (s: (typeof all)[number]) => (s.priceType === 'PERCENT_OF_SPEND' ? L(`${num(s.price, 1)}% من الصرف`, `${num(s.price, 1)}% of ad spend`) : `${s.priceFrom ? L('من ', 'From ') : ''}${money(s.price, lang, 'AED')}${s.priceType === 'MONTHLY' ? L(' شهريًا', ' a month') : ''}`);
      return reply([hits.length ? L('الخدمات القريبة من سؤالك:', 'Services close to what you asked for:') : L(`لدينا ${all.length} خدمات في القائمة:`, `There are ${all.length} services on the menu:`)], {
        table: { head: [L('الخدمة', 'Service'), L('السعر', 'Price'), L('التسليم', 'Delivery')], rows: (hits.length ? hits : all).slice(0, most(10)).map((s) => [lang === 'ar' ? s.nameAr || s.name : s.name, price(s), s.deliveryDays ? L(`${s.deliveryDays} أيام`, `${s.deliveryDays} days`) : '—']) }, link,
      });
    }
    case 'approvals': {
      const items = await prisma.deliverable.findMany({ where: { AND: [deliverableWhere(scope), { status: 'PENDING_APPROVAL' }] }, orderBy: { submittedAt: 'desc' }, select: { name: true, type: true, submittedAt: true } });
      if (!items.length) return reply([L('لا يوجد شيء بانتظار موافقتك الآن.', 'Nothing is waiting for your approval right now.')], { suggestions: next('work', 'spend') });
      return reply([L(`عدد الأعمال بانتظار موافقتك: ${items.length}.`, `Waiting for your approval: ${items.length}.`)], {
        table: { head: [L('العمل', 'Item'), L('النوع', 'Type'), L('أُرسل في', 'Sent')], rows: items.slice(0, most(8)).map((i) => [i.name, TYPE[lang][i.type] ?? i.type, i.submittedAt ? dateText(dayKey(i.submittedAt), lang, false) : '—']) },
        link: { to: '/approvals', label: L('افتح الموافقات', 'Open approvals') },
      });
    }
    case 'work': {
      const p: Period = q.periodGiven ? q.period : { from: dayKey(weekStartOf(new Date(`${today}T12:00:00.000Z`))), to: today };
      const w = q.periodGiven ? when : L('هذا الأسبوع', 'this week');
      const items = await prisma.deliverable.findMany({ where: { AND: [deliverableWhere(scope), { submittedAt: q.state === 'last' && !q.periodGiven ? { not: null } : within(p) }, workType(q.about)] }, orderBy: { submittedAt: 'desc' }, select: { name: true, type: true, submittedAt: true } });
      const link = { to: '/deliverables', label: L('كل الأعمال', 'All deliverables') };
      if (q.state === 'last' && !q.periodGiven && items.length) return reply([L(`آخر ما سلّمناه: «${items[0].name}» في ${dateText(dayKey(items[0].submittedAt!), lang)}.`, `The latest delivery: "${items[0].name}" on ${dateText(dayKey(items[0].submittedAt!), lang)}.`)], { link, suggestions: next('approvals', 'work') });
      if (!items.length) return reply([L(`لم نسلّم أعمالًا ${q.periodGiven ? 'في ' : ''}${w} بعد.`, `Nothing was delivered ${q.periodGiven ? 'in ' : ''}${w} yet.`)], { suggestions: next('approvals', 'spend'), link });
      return reply([L(`عدد الأعمال المسلّمة ${q.periodGiven ? 'في ' : ''}${w}: ${items.length}.`, `Delivered ${q.periodGiven ? 'in ' : ''}${w}: ${items.length}.`)], {
        table: { head: [L('العمل', 'Item'), L('النوع', 'Type'), L('التاريخ', 'Date')], rows: items.slice(0, most(8)).map((i) => [i.name, TYPE[lang][i.type] ?? i.type, dateText(dayKey(i.submittedAt!), lang, false)]) }, link,
      });
    }
    case 'upcoming': {
      const items = await prisma.contentItem.findMany({ where: { AND: [contentWhere(scope), { publishDate: { gte: parseDateOnly(today) }, status: { not: 'REJECTED' } }] }, orderBy: { publishDate: 'asc' }, take: 8, select: { title: true, contentType: true, publishDate: true } });
      const link = { to: '/content', label: L('خطة المحتوى', 'Content plan') };
      if (!items.length) return reply([L('لا يوجد محتوى مجدول قادم حتى الآن.', 'No upcoming content is scheduled yet.')], { link });
      return reply([L('هذا هو المحتوى القادم:', 'Here is your upcoming content:')], { table: { head: [L('المحتوى', 'Content'), L('النوع', 'Type'), L('موعد النشر', 'Publish date')], rows: items.map((i) => [i.title, TYPE[lang][i.contentType] ?? i.contentType, dateText(dayKey(i.publishDate!), lang, false)]) }, link });
    }
    case 'requests': return record(await requestsAnswer(rc), 'approvals', 'work');
    case 'tasks': return record(await tasksAnswer(rc), 'work', 'approvals');
    case 'projects': return record(await projectsAnswer(rc), 'work', 'approvals');
    case 'campaigns': return record(await campaignsAnswer(rc), 'campaign', 'platform');
    case 'messages': return record(await messagesAnswer(rc), 'work', 'approvals');
    case 'comments': return record(await commentsAnswer(rc), 'approvals', 'work');
    case 'files': return record(await filesAnswer(rc), 'work');
    case 'posts': return record(await postsAnswer(rc), 'platform', 'campaign');
    case 'news': return record(await newsAnswer(rc), 'approvals', 'spend');
    case 'profit': {
      if (!c.hasStore) return reply([L('يظهر صافي الربح بعد ربط متجرك بالبورتال. يستطيع مدير حسابك ربطه.', 'Net profit shows once your store is connected to the portal. Your account manager can connect it.')], { link: chat });
      const p = await profitReport(clientId, { from: parseDateOnly(q.period.from), to: endOfDayUtc(q.period.to), days: spanDays(q.period), prevFrom: parseDateOnly(q.period.from) });
      const m = (n: number) => money(n, lang, c.storeCur);
      const bare = p.settings.cogsPercent === 0;
      const client = scope.role === 'CLIENT';
      // clients: no net profit until their costs are in, because it would look far better than it is
      if (bare && client) return reply([L('لا نعرض صافي الربح الآن لأن تكلفة البضاعة لم تُسجَّل بعد، وأي رقم سيكون أعلى من الحقيقي. أرسل تكاليفك إلى مدير حسابك لنحسبه لك بدقة.', 'Net profit is not shown yet: the cost of your goods is not recorded, so any figure would be higher than the real one. Send your costs to your account manager and we will work it out.')], { link: chat, suggestions: next('spend', 'compare') });
      return reply([L(`صافي الربح ${inWhen}: ${m(p.result.netProfit)}.`, `Net profit ${inWhen}: ${m(p.result.netProfit)}.`),
        ...(bare ? [L('لم تُدخل تكلفة البضاعة بعد، لذلك الرقم أعلى من الحقيقي. أدخلها في صفحة صافي الربح.', 'The cost of your goods is not filled in yet, so this is higher than the real figure. Add it on the net profit page.')] : []),
        client ? L('الإعلانات المحسوبة هنا هي إعلانات ميتا فقط.', 'Only Meta ads are counted here.') : L('الإعلانات المحسوبة هنا هي إعلانات ميتا فقط، مثل صفحة صافي الربح.', 'Only Meta ads are counted here, as on the net profit page.')], { link: client ? chat : { to: '/profit', label: L('صفحة صافي الربح', 'Net profit page') }, suggestions: next('spend', 'compare') });
    }
    case 'invoices': {
      const items = await prisma.invoice.findMany({ where: { AND: [invoiceWhere(scope), { status: { in: ['SENT', 'PENDING', 'OVERDUE'] } }] }, orderBy: { dueDate: 'asc' }, select: { invoiceNumber: true, total: true, dueDate: true } });
      const link = { to: '/files?tab=invoices', label: L('افتح الفواتير', 'Open invoices') };
      if (q.state === 'done') {
        const paid = await prisma.invoice.findMany({ where: { AND: [invoiceWhere(scope), { status: 'PAID' }, q.periodGiven ? { paidAt: within(q.period) } : {}] }, orderBy: { paidAt: 'desc' }, select: { invoiceNumber: true, total: true, paidAt: true } });
        if (!paid.length) return reply([L('لا توجد فواتير مدفوعة مسجلة.', 'There are no paid invoices recorded.')], { link });
        return reply([L(`دفعت ${money(paid.reduce((n, i) => n + i.total, 0), lang, 'AED')} في ${paid.length} من الفواتير${items.length ? `، والمتبقي ${items.length} غير مدفوعة` : ''}.`, `You paid ${money(paid.reduce((n, i) => n + i.total, 0), lang, 'AED')} across ${paid.length} invoices${items.length ? `; ${items.length} still unpaid` : ''}.`)], { table: { head: [L('الفاتورة', 'Invoice'), L('المبلغ', 'Amount'), L('دُفعت في', 'Paid on')], rows: paid.slice(0, most(8)).map((i) => [i.invoiceNumber, money(i.total, lang, 'AED'), i.paidAt ? dateText(dayKey(i.paidAt), lang) : '—']) }, link });
      }
      if (!items.length) return reply([L('لا توجد عليك فواتير غير مدفوعة.', 'You have no unpaid invoices.')], { link });
      const late = items.filter((i) => dayKey(i.dueDate) < today).length;
      return reply([L(`المطلوب سداده ${money(items.reduce((n, i) => n + i.total, 0), lang, 'AED')}، وعدد الفواتير ${items.length}.`, `You have ${money(items.reduce((n, i) => n + i.total, 0), lang, 'AED')} to pay across ${items.length} invoice${items.length > 1 ? 's' : ''}.`),
        ...(late ? [L(`عدد الفواتير التي تجاوزت موعد الاستحقاق: ${late}.`, `Past the due date: ${late}.`)] : [])], {
        table: { head: [L('الفاتورة', 'Invoice'), L('المبلغ', 'Amount'), L('الاستحقاق', 'Due')], rows: items.slice(0, most(8)).map((i) => [i.invoiceNumber, money(i.total, lang, 'AED'), dateText(dayKey(i.dueDate), lang)]) }, link,
      });
    }
    case 'contract': {
      const items = await prisma.contract.findMany({ where: { AND: [contractWhere(scope), { status: { in: ['ACTIVE', 'EXPIRING'] } }] }, orderBy: { endDate: 'asc' }, select: { name: true, endDate: true } });
      const link = { to: '/files?tab=contracts', label: L('افتح العقود', 'Open contracts') };
      if (!items.length) return reply([L('لا يوجد عقد سارٍ ظاهر في حسابك.', 'There is no active contract in your account.')], { link });
      return reply(items.map((i) => (i.endDate ? L(`عقد «${i.name}» ينتهي في ${dateText(dayKey(i.endDate), lang)}.`, `"${i.name}" ends on ${dateText(dayKey(i.endDate), lang)}.`) : L(`عقد «${i.name}» سارٍ بدون تاريخ انتهاء.`, `"${i.name}" is active with no end date.`))), { link });
    }
    case 'target': {
      const cl = await prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { weeklySalesTarget: true } });
      const week: Period = { from: dayKey(weekStartOf(new Date(`${today}T12:00:00.000Z`))), to: today };
      const got = valueOf('sales', await numbersOf(c, week, null), null) ?? 0;
      const cur = c.hasStore ? c.storeCur : c.adCur;
      if (!cl.weeklySalesTarget) return reply([L(`لم يُحدَّد هدف أسبوعي بعد. مبيعاتك هذا الأسبوع ${money(got, lang, cur)}.`, `No weekly target is set yet. Your sales this week are ${money(got, lang, cur)}.`)], { link: chat });
      const left = cl.weeklySalesTarget - got;
      return reply([L(`حققت ${num((got / cl.weeklySalesTarget) * 100)}% من هدف الأسبوع: ${money(got, lang, cur)} من ${money(cl.weeklySalesTarget, lang, cur)}.`, `You reached ${num((got / cl.weeklySalesTarget) * 100)}% of this week's target: ${money(got, lang, cur)} of ${money(cl.weeklySalesTarget, lang, cur)}.`),
        left > 0 ? L(`المتبقي ${money(left, lang, cur)}.`, `${money(left, lang, cur)} to go.`) : L('تم تحقيق الهدف.', 'The target is reached.')], { suggestions: next('spend', 'platform') });
    }
    case 'rank':
      return rank(q.dimension ?? 'campaign');
    case 'advice': {
      const r = await rank(q.dimension === 'campaign' || q.platform ? 'campaign' : 'platform');
      if (!r.table) return r;
      return { ...r, text: [...r.text, L('هذه قراءة للأرقام فقط. قبل زيادة الميزانية أو إيقاف حملة، راجع القرار مع مدير حسابك.', 'This is only what the numbers say. Before raising a budget or stopping a campaign, check with your account manager.')], link: chat, suggestions: [] };
    }
    default:
      return figures();
  }

  // ── metric / overview / why ──
  async function figures(): Promise<Reply> {
    // figures of one campaign or one product, called by its name
    let of = '';
    if (q.about.length && q.kind !== 'overview') {
      const [camps, sold] = await Promise.all([
        prisma.campaign.findMany({ where: campaignWhere(scope), select: { id: true, name: true } }),
        c.hasStore ? prisma.shopifyProductDaily.groupBy({ by: ['title'], where: { clientId, date: within(q.period) }, _sum: { quantity: true, revenue: true } }) : [],
      ]);
      const products = matchNames(q.about, sold.map((p) => ({ ...p, ...named(p.title) })));
      const hits = matchNames(q.about, camps.map((x) => ({ ...x, ...named(x.name) })));
      if (products.length && q.metrics.every((m) => m === 'sales' || m === 'orders')) {
        const qty = products.reduce((n, p) => n + (p._sum.quantity ?? 0), 0);
        const rev = products.reduce((n, p) => n + (p._sum.revenue ?? 0), 0);
        return reply([L(`${products.length === 1 ? `بعت من «${products[0].title}»` : 'بعت من المنتجات المطابقة'} ${inWhen}: ${num(qty)} قطعة بقيمة ${money(rev, lang, c.storeCur)}.`, `${products.length === 1 ? `"${products[0].title}"` : 'Matching products'} ${inWhen}: ${num(qty)} sold, ${money(rev, lang, c.storeCur)}.`)], {
          ...(products.length > 1 ? { table: { head: [DIMENSION[lang].product, L('العدد', 'Sold'), METRIC[lang].sales], rows: products.sort((a, b) => (b._sum.quantity ?? 0) - (a._sum.quantity ?? 0)).slice(0, 8).map((p) => [p.title, num(p._sum.quantity ?? 0), money(p._sum.revenue ?? 0, lang, c.storeCur)]) } } : {}), suggestions: next('product', 'spend') });
      }
      if (hits.length) { c.campaignIds = hits.map((h) => h.id); of = hits.length === 1 ? hits[0].name : ''; }
    }
    const compare = q.compare;
    const [now, before] = await Promise.all([numbersOf(c, q.period, q.platform), compare ? numbersOf(c, compare, q.platform) : null]);
    const why = q.kind === 'why';
    const fromStore = c.hasStore && !q.platform && !c.campaignIds;
    const on = `${platformText}${of ? L(` في حملة «${of}»`, ` in "${of}"`) : ''}`;
    let list: Metric[] = q.metrics;
    if (!list.length || why) {
      const base: Metric[] = fromStore ? ['sales', 'orders', 'aov', 'spend', 'results', 'roas'] : ['spend', 'sales', 'results', 'roas', 'cpa', 'clicks'];
      list = [...new Set([...q.metrics, ...base])];
      // a client whose ads bring leads has no sales value: leave the empty money lines out
      if (!fromStore && now.ads.sales === 0 && !before?.ads.sales) list = list.filter((m) => q.metrics.includes(m) || !['sales', 'roas'].includes(m));
    }
    const known = list.filter((m) => valueOf(m, now, q.platform) !== null || (before && valueOf(m, before, q.platform) !== null));
    const missing = q.metrics.filter((m) => !known.includes(m));
    if (!known.length) {
      if (c.mixed && scope.role === 'CLIENT' && missing.includes('roas')) return reply([L('لا يمكن حساب العائد لأن حساب الإعلانات بعملة مختلفة عن عملة متجرك.', 'The return cannot be worked out: your ad account uses a different currency from your store.')], { link: chat });
      if (missing.some((m) => ['orders', 'aov', 'refunds'].includes(m)) && !c.hasStore) return reply([L('متجرك غير مربوط بالبورتال، لذلك لا تظهر طلباته هنا. يستطيع مدير حسابك ربطه.', 'Your store is not connected to the portal, so its orders are not here. Your account manager can connect it.')], { link: chat });
      return noData();
    }
    const val = (m: Metric, n: Numbers) => { const v = valueOf(m, n, q.platform); return v === null ? '—' : show(m, v, c, fromStore); };
    const text: string[] = [];
    let table: Reply['table'];

    if (before && compare) {
      const thenText = periodText(compare, today, lang);
      const lead = known.find((m) => q.metrics.includes(m)) ?? (known.includes('sales') ? 'sales' : known[0]);
      const pct = change(valueOf(lead, now, q.platform), valueOf(lead, before, q.platform));
      text.push(pct === null
        ? L(`مقارنة ${when} مع ${thenText}${on}:`, `Comparing ${when} with ${thenText}${on}:`)
        : L(`${METRIC.ar[lead]}${on} ${inWhen}: ${val(lead, now)}، ${pct === 0 ? 'بدون تغيير' : `ب${changeText(pct, 'ar')}`} مقارنة مع ${thenText}.`, `${METRIC.en[lead]}${on} ${inWhen}: ${val(lead, now)}, ${changeText(pct, 'en').toLowerCase()} against ${thenText}.`));
      table = { head: [L('المؤشر', 'Number'), L('الفترة الحالية', 'This period'), L('فترة المقارنة', 'Compared with'), L('التغيير', 'Change')], rows: known.map((m) => [METRIC[lang][m], val(m, now), val(m, before), signed(change(valueOf(m, now, q.platform), valueOf(m, before, q.platform)))]) };
      if (why) text.push(...reasons(now, before), L('الأرقام توضّح ما الذي تغيّر، أما السبب الكامل فيشرحه لك مدير حسابك.', 'The numbers show what changed. Your account manager can explain the full reason.'));
    } else if (known.length === 1) {
      const m = known[0];
      const v = valueOf(m, now, q.platform)!;
      if (m === 'followers' && now.followers) text.push(L(`عدد متابعيك ${num(now.followers.latest)}، والتغيّر ${inWhen}: ${now.followers.growth >= 0 ? '+' : '-'}${num(Math.abs(now.followers.growth))}.`, `You have ${num(now.followers.latest)} followers, ${now.followers.growth >= 0 ? '+' : '-'}${num(Math.abs(now.followers.growth))} ${inWhen}.`));
      else text.push(L(`${METRIC.ar[m]}${on} ${inWhen}: ${show(m, v, c, fromStore)}.`, `${METRIC.en[m]}${on} ${inWhen}: ${show(m, v, c, fromStore)}.`));
      if (m === 'roas') text.push(L(`أي أن كل ${CURRENCY_AR[c.adCur] ?? c.adCur} على الإعلانات حقق ${money(round(v), lang, c.adCur)} مبيعات.`, `So every ${money(1, lang, c.adCur)} of ads brought ${money(round(v), lang, c.adCur)} in sales.`));
      if (m === 'sales') text.push(fromStore ? L('المصدر: متجرك.', 'Source: your store.') : L('المصدر: المبيعات التي سجّلتها منصات الإعلانات.', 'Source: sales tracked by the ad platforms.'));
      if (m === 'spend' && now.platforms.length > 1) table = { head: [DIMENSION[lang].platform, METRIC[lang].spend], rows: [...now.platforms].sort((a, b) => b.spend - a.spend).map((r) => [r.name, money(r.spend, lang, c.adCur)]) };
    } else {
      text.push(L(`أرقامك${on} ${inWhen}:`, `Your numbers${on} ${inWhen}:`));
      table = { head: [L('المؤشر', 'Number'), L('القيمة', 'Value')], rows: known.map((m) => [METRIC[lang][m], val(m, now)]) };
      const roas = valueOf('roas', now, q.platform);
      if (roas && known.includes('spend') && known.includes('sales') && !fromStore) text.push(L(`العائد على الإنفاق ${num(round(roas), 2)}x.`, `Return on ad spend: ${num(round(roas), 2)}x.`));
    }
    // the home page shows Meta's spend alone
    if (!q.platform && known.length > 1 && known.includes('spend') && now.platforms.length > 1) text.push(L(`الصرف يشمل كل منصاتك: ${now.platforms.map((p) => p.name).join('، ')}.`, `Spend covers all your platforms: ${now.platforms.map((p) => p.name).join(', ')}.`));
    // store sales come from everywhere, the return only from sales the ad platforms tracked
    if (fromStore && known.includes('sales') && known.some((m) => ['spend', 'roas', 'results'].includes(m))) text.push(known.includes('roas') ? now.homeReturn !== undefined ? L('المبيعات هي كل مبيعات متجرك، والعائد هو المبيعات ÷ الصرف على إعلانات ميتا، كما في الصفحة الرئيسية.', 'Sales are all of your store sales. The return is sales ÷ Meta ad spend, as on your home page.') : L('المبيعات هي كل مبيعات متجرك، أما العائد فمحسوب من مبيعات الإعلانات فقط.', 'Sales are all of your store sales. The return counts only sales tracked by the ads.') : L('المبيعات هي كل مبيعات متجرك، وليست من الإعلانات وحدها.', 'Sales are all of your store sales, not only those from ads.'));
    if (missing.length) text.push(L(`لا توجد بيانات عن: ${missing.map((m) => METRIC.ar[m]).join('، ')}.`, `No data for: ${missing.map((m) => METRIC.en[m].toLowerCase()).join(', ')}.`));
    return reply(text, { table, suggestions: compare ? next('platform', 'campaign') : next('compare', 'platform') });
  }

  /** What moved the most between two periods: the platform behind it, then spend and what each result costs. */
  function reasons(now: Numbers, before: Numbers): string[] {
    const out: string[] = [];
    const key: 'sales' | 'results' = now.ads.sales + before.ads.sales > 0 ? 'sales' : 'results';
    const moves = [...new Set([...now.platforms, ...before.platforms].map((p) => p.name))].map((name) => ({ name, diff: (now.platforms.find((p) => p.name === name)?.[key] ?? 0) - (before.platforms.find((p) => p.name === name)?.[key] ?? 0) }));
    const total = now.ads[key] - before.ads[key];
    const main = moves.filter((m) => Math.sign(m.diff) === Math.sign(total)).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))[0];
    const amount = (n: number) => (key === 'sales' ? money(Math.abs(n), lang, c.adCur) : num(Math.abs(n)));
    if (total !== 0 && main && moves.length > 1) out.push(L(`أكبر تغيّر في ${key === 'sales' ? 'مبيعات الإعلانات' : 'نتائج الإعلانات'} كان من ${main.name}: ${total > 0 ? 'زيادة' : 'انخفاض'} ${amount(main.diff)}.`, `The biggest move in ad ${key} came from ${main.name}: ${total > 0 ? 'up' : 'down'} ${amount(main.diff)}.`));
    const spend = change(now.ads.spend, before.ads.spend);
    const roas = change(valueOf('roas', now, q.platform), valueOf('roas', before, q.platform));
    if (spend !== null && Math.abs(spend) >= 5) out.push(L(`الصرف على الإعلانات: ${changeText(spend, 'ar')}.`, `Ad spend: ${changeText(spend, 'en').toLowerCase()}.`));
    if (roas !== null && Math.abs(roas) >= 5) out.push(L(`العائد على الإنفاق: ${changeText(roas, 'ar')}.`, `Return on ad spend: ${changeText(roas, 'en').toLowerCase()}.`));
    return out;
  }

  // ── best / worst / each ──
  async function rank(dim: Dimension): Promise<Reply> {
    if (dim === 'product') {
      if (!c.hasStore) return reply([L('متجرك غير مربوط بالبورتال، لذلك لا تظهر المنتجات هنا. يستطيع مدير حسابك ربطه.', 'Your store is not connected to the portal, so products are not here. Your account manager can connect it.')], { link: chat });
      const rows = await prisma.shopifyProductDaily.groupBy({ by: ['title'], where: { clientId, date: within(q.period) }, _sum: { quantity: true, revenue: true } });
      const list = rows.map((r) => ({ name: r.title, qty: r._sum.quantity ?? 0, sales: r._sum.revenue ?? 0 })).filter((r) => r.qty > 0).sort((a, b) => (q.worst ? a.qty - b.qty : b.qty - a.qty) || b.sales - a.sales);
      if (!list.length) return noData();
      return reply([L(`${q.worst ? 'أقل' : 'أكثر'} منتج مبيعًا ${inWhen}: ${list[0].name}، بعدد ${num(list[0].qty)}.`, `${q.worst ? 'Lowest' : 'Best'}-selling product ${inWhen}: ${list[0].name}, ${num(list[0].qty)} sold.`)], {
        table: { head: [DIMENSION[lang].product, L('العدد', 'Sold'), METRIC[lang].sales], rows: list.slice(0, 5).map((r) => [r.name, num(r.qty), money(r.sales, lang, c.storeCur)]) }, suggestions: next('spend', 'campaign'),
      });
    }
    let rows: Row[];
    const useStore = dim === 'day' && c.hasStore && !q.platform && !q.metrics.some((m) => !['sales', 'orders'].includes(m));
    if (dim === 'platform') rows = (await numbersOf(c, q.period, null)).platforms;
    else if (dim === 'campaign') rows = await campaignRows(c, q.period, q.platform);
    else if (dim === 'creative') {
      const g = await prisma.adCreativeDaily.groupBy({ by: ['adId'], where: { ad: { clientId }, date: within(q.period) }, _sum: AD_SUM });
      const ads = new Map((await prisma.adCreative.findMany({ where: { clientId, id: { in: g.map((r) => r.adId) } }, select: { id: true, name: true } })).map((a) => [a.id, a.name]));
      rows = g.flatMap((r) => (ads.has(r.adId) ? [{ name: ads.get(r.adId)!, ...toSums(r._sum) }] : []));
      if (!rows.length) return rank('campaign'); // ads are only synced from Meta: the campaigns are the closest answer
    } else if (useStore) {
      rows = (await prisma.shopifyDaily.findMany({ where: { clientId, date: within(q.period) }, select: { date: true, revenue: true, orders: true } })).map((r) => ({ ...zero(), name: dateText(dayKey(r.date), lang, false), sales: r.revenue, results: r.orders }));
    } else {
      const g = await prisma.report.groupBy({ by: ['date'], where: { AND: [reportWhere(scope), { date: within(q.period) }, q.platform ? { campaign: { platform: q.platform } } : {}] }, _sum: AD_SUM });
      rows = g.map((r) => ({ name: dateText(dayKey(r.date), lang, false), ...toSums(r._sum) }));
    }
    rows = rows.filter((r) => r.spend > 0 || r.sales > 0 || r.results > 0);
    if (!rows.length) return noData();

    const hasSales = rows.some((r) => r.sales > 0);
    const ratio = (r: Row) => div(r.sales, r.spend);
    const cpa = (r: Row) => div(r.spend, r.results);
    const asked = q.metrics.find((m) => ['spend', 'sales', 'results', 'orders', 'roas', 'cpa', 'clicks', 'reach', 'impressions'].includes(m));
    const by: Metric = asked === 'orders' ? 'results' : asked ?? (q.worst ? (hasSales ? 'roas' : 'cpa') : hasSales ? 'sales' : 'results');
    const score = (r: Row): number | null => (by === 'roas' ? ratio(r) : by === 'cpa' ? cpa(r) : r[by as keyof Sums]);
    const lowFirst = LOWER_IS_BETTER.includes(by) !== q.worst;
    const sorted = [...rows].sort((a, b) => { const [x, y] = [score(a), score(b)]; if (x === null || y === null) return x === y ? 0 : (x === null) === (q.worst && by === 'cpa') ? -1 : 1; return lowFirst ? x - y : y - x; });
    const first = sorted[0];
    const cur = useStore ? c.storeCur : c.adCur;
    const fmtScore = (r: Row) => { const s = score(r); return s === null ? '—' : by === 'roas' ? `${num(round(s), 2)}x` : by === 'cpa' || by === 'spend' || by === 'sales' ? money(s, lang, cur) : num(s); };
    const name = DIMENSION[lang][dim];
    const metricName = useStore && by === 'results' ? METRIC[lang].orders : METRIC[lang][by];
    const text = rows.length === 1
      ? [L(`${name}: ${first.name} فقط له بيانات ${inWhen}.`, `Only ${first.name} has data ${inWhen}.`)]
      : by === 'spend'
        ? [L(`${q.worst ? 'الأقل' : 'الأعلى'} صرفًا${on} ${inWhen}: ${first.name} (${fmtScore(first)}).`, `${q.worst ? 'Lowest' : 'Highest'} spend${on} ${inWhen}: ${first.name} (${fmtScore(first)}).`)]
        : [L(`${q.worst ? 'الأضعف' : 'الأفضل'}${on} ${inWhen} حسب ${metricName}: ${first.name} (${fmtScore(first)}).`, `${q.worst ? 'Weakest' : 'Best'} ${name.toLowerCase()}${on} ${inWhen} by ${metricName.toLowerCase()}: ${first.name} (${fmtScore(first)}).`)];
    // the biggest seller is not always the one that pays back the most: say both
    if (!q.worst && by === 'sales' && dim !== 'day' && rows.length > 1) {
      const top = [...rows].filter((r) => ratio(r) !== null).sort((a, b) => ratio(b)! - ratio(a)!)[0];
      if (top && top.name !== first.name) text.push(L(`لكن الأعلى عائدًا على الإنفاق هو ${top.name}: ${num(round(ratio(top)!), 2)}x.`, `But ${top.name} brought back the most for its spend: ${num(round(ratio(top)!), 2)}x.`));
    }
    const shown = dim === 'day' ? sorted.slice(0, 5) : sorted.slice(0, 6);
    // the currency goes in the column title, so five columns fit a phone
    const unit = lang === 'ar' ? CURRENCY_AR[cur] ?? cur : cur;
    const plain = (n: number) => num(Math.round(n));
    const table = useStore
      ? { head: [name, `${METRIC[lang].sales} (${unit})`, L('الطلبات', 'Orders')], rows: shown.map((r) => [r.name, plain(r.sales), num(r.results)]) }
      : { head: [name, `${L('الصرف', 'Spend')} (${unit})`, ...(hasSales ? [`${L('المبيعات', 'Sales')} (${unit})`] : []), L('النتائج', 'Results'), hasSales ? L('العائد', 'Return') : L('تكلفة النتيجة', 'Cost per result')],
          rows: shown.map((r) => [r.name, plain(r.spend), ...(hasSales ? [plain(r.sales)] : []), num(r.results), hasSales ? (ratio(r) === null ? '—' : `${num(round(ratio(r)!), 2)}x`) : cpa(r) === null ? '—' : money(round(cpa(r)!), lang, cur)]) };
    return reply(text, { table, suggestions: dim === 'platform' ? next('campaign', 'compare') : next('platform', 'compare') });
  }
}
