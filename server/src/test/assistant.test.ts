import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { normalize, previousPeriod, understand, type Query } from '../services/assistant/understand';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

// The portal assistant: what it understands (no database), then the answers and who may read what.

const T = '2026-12-25'; // a Friday
const short = (q: Query) => [q.kind, q.kind === 'rank' ? q.dimension : q.metrics.join('+'), q.platform, q.worst ? 'worst' : ''].filter(Boolean).join(' ');
const range = (p: { from: string; to: string } | null) => p && `${p.from}..${p.to}`;

describe('understanding', () => {
  it.each([
    // Gulf, Egyptian, Levantine, Iraqi, plain Arabic, English
    ['ايش افضل منصة كانت في سبتمبر من ناحية الاعلانات', 'rank platform', '2026-09-01..2026-09-30'],
    ['صرفت كام الشهر ده وبعت بكام', 'metric spend+sales', '2026-12-01..2026-12-25'],
    ['شنو أحسن حملة عندي آخر أسبوع؟', 'rank campaign', '2026-12-19..2026-12-25'],
    ['كم صرفنا على سناب الشهر الماضي', 'metric spend SNAPCHAT', '2026-11-01..2026-11-30'],
    ['قديش صرفت على الفيسبوك من اول الشهر', 'metric spend META', '2026-12-01..2026-12-25'],
    ['شكد صرفنا بشهر 10', 'metric spend', '2026-10-01..2026-10-31'],
    ['مبيعات من ١ الى ١٠ نوفمبر', 'metric sales', '2026-11-01..2026-11-10'],
    ['what is my roas on google in october', 'metric roas GOOGLE', '2026-10-01..2026-10-31'],
    ['which ad performed best last 14 days', 'rank creative', '2026-12-12..2026-12-25'],
    ['دفعت كام على الإعلانات في اكتوبر', 'metric spend', '2026-10-01..2026-10-31'],
    ['كم مبيعاتي امس', 'metric sales', '2026-12-24..2026-12-24'],
    ['spend by platform in november', 'rank platform', '2026-11-01..2026-11-30'],
    ['شو اضعف حملة هالأسبوع', 'rank campaign worst', '2026-12-21..2026-12-25'],
    ['تكلفة العميل كام في سبتمبر', 'metric cpa', '2026-09-01..2026-09-30'],
  ])('%s', (question, what, when) => {
    const q = understand(question, T);
    expect(short(q)).toBe(what);
    expect(range(q.period)).toBe(when);
  });

  it.each([
    ['عليا فواتير ايه لسه مدفعتهاش', 'invoices'], ['كم باقي علي', 'invoices'], ['do i owe you anything', 'invoices'], ['ايه اللي مستني موافقتي', 'approvals'],
    ['اشتغلتوا لي ايه الاسبوع ده', 'work'], ['ايش بينزل الاسبوع الجاي', 'upcoming'], ['وين وصل طلبي', 'requests'], ['متى ينتهي عقدي', 'contract'], ['وصلنا كم من الهدف', 'target'],
    ['ابغى اكلم مدير الحساب', 'manager'], ['انا زعلان من الشغل', 'work'], ['السلام عليكم', 'greeting'], ['شكرا جزيلا', 'thanks'], ['تقدر تعمل ايه؟', 'help'], ['بكم التصوير', 'services'],
    ['اكتبلي كود بايثون يحسب مساحة دايرة', 'unknown'], ['مين رئيس الجمهورية', 'unknown'], ['الطقس ايه النهارده', 'unknown'], ['tell me a joke', 'unknown'], ['كم سعر الدولار', 'unknown'], ['؟؟؟', 'unknown'],
  ])('topic: %s', (question, kind) => expect(understand(question, T).kind).toBe(kind));

  it('forgives a typing mistake and every way of writing a letter', () => {
    expect(short(understand('مبياعتي كام', T))).toBe('metric sales');
    expect(short(understand('كم الاعلانت صرفتت', T))).toContain('spend');
    expect(normalize('المَبيعاااات إلى أُخرى ٢٠٢٦؟')).toBe('المبيعات الي اخري 2026');
  });

  it('compares the month so far with the same days of the month before', () => {
    for (const s of ['الشهر ده احسن ولا اللي فات', 'how did this month compare to last month?', 'قارن هذا الشهر بالشهر الماضي']) {
      const q = understand(s, T);
      expect([q.kind, range(q.period), range(q.compare)]).toEqual(['overview', '2026-12-01..2026-12-25', '2026-11-01..2026-11-25']);
    }
    const months = understand('قارن سبتمبر بأكتوبر', T);
    expect([range(months.period), range(months.compare)]).toEqual(['2026-10-01..2026-10-31', '2026-09-01..2026-09-30']);
    const why = understand('ليش نزلت المبيعات الأسبوع اللي فات', T);
    expect([why.kind, range(why.compare)]).toEqual(['why', '2026-12-07..2026-12-13']);
    expect(range(previousPeriod({ from: '2026-03-01', to: '2026-03-31' }, '2026-03-31'))).toBe('2026-02-01..2026-02-28');
  });

  it('keeps the period only for a follow-up, not for a new full question', () => {
    const last = understand('كم صرفت في اكتوبر', T);
    expect(range(understand('شو أكثر منتج انباع عندي؟', T, last).period)).toBe('2026-12-01..2026-12-25');
    expect(range(understand('كم متابع عندي', T, last).period)).toBe('2026-12-01..2026-12-25');
    expect(range(understand('طيب والمبيعات؟', T, last).period)).toBe('2026-10-01..2026-10-31');
    const compared = understand('طب قارن الشهر ده باللي فات', T, understand('ايش افضل منصة كانت في سبتمبر', T));
    expect([compared.kind, range(compared.period), range(compared.compare)]).toEqual(['overview', '2026-12-01..2026-12-25', '2026-11-01..2026-11-25']);
    expect(short(understand('how much on tiktok last week', T))).toBe('metric spend TIKTOK');
  });

  it('follows up on the question before', () => {
    let q = understand('صرفت كام الشهر ده وبعت بكام', T);
    const steps: Array<[string, string, string]> = [
      ['طب والشهر اللي قبله؟', 'metric spend+sales', '2026-11-01..2026-11-30'], ['والشهر اللي قبله؟', 'metric spend+sales', '2026-10-01..2026-10-31'],
      ['وعلى سناب؟', 'metric spend+sales SNAPCHAT', '2026-10-01..2026-10-31'], ['ايه افضل حملة', 'rank campaign', '2026-10-01..2026-10-31'],
      ['والاسوأ؟', 'rank campaign worst', '2026-10-01..2026-10-31'], ['وامبارح؟', 'rank campaign worst', '2026-12-24..2026-12-24'],
    ];
    for (const [s, what, when] of steps) { q = understand(s, T, q); expect([s, short(q), range(q.period)]).toEqual([s, what, when]); }
  });
});

describe('answers', () => {
  let w: World;
  let alice: Agent, bob: Agent, admin: Agent;
  const day = (n: number) => new Date(Date.UTC(2026, 8, n));
  const ask = async (a: Agent, question: string, last?: unknown) => { const r = await a.post('/api/assistant').send({ question, last }); expect(r.status).toBe(200); return r.body as { reply: { understood: boolean; language: string; text: string[]; table?: { head: string[]; rows: string[][] } }; query: Query }; };
  const all = (r: { reply: { text: string[]; table?: { rows: string[][] } } }) => JSON.stringify([r.reply.text, r.reply.table?.rows ?? []]);

  beforeAll(async () => {
    w = await buildWorld();
    [alice, bob, admin] = await Promise.all(['alice@alpha.test', 'bob@beta.test', 'admin@t.test'].map((e) => loginAs(e)));
    const base = { reach: 1000, impressions: 2000, clicks: 40 };
    await prisma.report.createMany({ data: [
      { clientId: w.clientA.id, campaignId: w.campA1.id, date: day(5), spend: 1000, conversions: 20, conversionValue: 9000, ...base },
      { clientId: w.clientA.id, campaignId: w.campA2.id, date: day(6), spend: 500, conversions: 10, conversionValue: 6000, ...base },
      { clientId: w.clientB.id, campaignId: w.campB1.id, date: day(6), spend: 777, conversions: 3, conversionValue: 7777, ...base },
    ] });
    const inv = { issueDate: day(1), amount: 100, clientId: w.clientA.id };
    await prisma.invoice.createMany({ data: [
      { ...inv, invoiceNumber: 'INV-T-1', dueDate: day(10), total: 1500, status: 'SENT', visibleToClient: true },
      { ...inv, invoiceNumber: 'INV-T-HIDDEN', dueDate: day(10), total: 9999, status: 'SENT', visibleToClient: false },
      { ...inv, invoiceNumber: 'INV-T-DRAFT', dueDate: day(10), total: 8888, status: 'DRAFT', visibleToClient: true },
    ] });
  });

  it('names the biggest seller and the best return, with the right numbers', async () => {
    const r = await ask(alice, 'ايش افضل منصة كانت في سبتمبر 2026');
    expect(r.reply.language).toBe('ar');
    expect(r.reply.text[0]).toContain('ميتا (9,000 درهم)');
    expect(r.reply.text[1]).toContain('جوجل: 12x');
    expect(r.reply.table!.rows).toEqual([['ميتا', '1,000', '9,000', '20', '9x'], ['جوجل', '500', '6,000', '10', '12x']]);
  });

  it('answers in the language of the question and adds the platforms up', async () => {
    const r = await ask(alice, 'how much did I spend in september 2026?');
    expect(r.reply.text[0]).toBe('Ad spend for September 2026: AED 1,500.');
    const next = await ask(alice, 'and sales?', r.query);
    expect(next.reply.text[0]).toBe('Sales for September 2026: AED 15,000.');
  });

  it('says when there is no data instead of showing zero', async () => {
    const r = await ask(alice, 'كم صرفت في مارس 2026');
    expect(r.reply.text[0]).toContain('لا توجد بيانات');
    expect((await ask(alice, 'كم طلب جاني من المتجر')).reply.text[0]).toContain('غير مربوط');
  });

  it('never shows another client, a hidden invoice or a draft', async () => {
    const mine = [];
    for (const s of ['ملخص سبتمبر 2026', 'كل الحملات في سبتمبر 2026', 'هل عليّ فواتير؟', 'what is waiting for my approval', 'Beta Co spend in september 2026', 'ماذا أنجزتم لي', 'طلباتي عندكم']) mine.push(all(await ask(alice, s)));
    const text = mine.join('\n');
    expect(text).toContain('INV-T-1');
    for (const secret of ['B1 Awareness', '777', 'INV-T-HIDDEN', '9,999', 'INV-T-DRAFT', '8,888', 'Beta']) expect(text).not.toContain(secret);
    expect(all(await ask(bob, 'ملخص سبتمبر 2026'))).toContain('777');
    expect(all(await ask(bob, 'هل عليّ فواتير؟'))).not.toContain('INV-T-1');
    // the page cannot point the question at someone else
    const forged = await alice.post('/api/assistant').send({ question: 'ملخص', clientId: w.clientB.id });
    expect(forged.status).toBe(400);
  });

  it('is for signed-in clients only, checks its input and keeps what it did not understand', async () => {
    expect((await admin.post('/api/assistant').send({ question: 'مبيعات' })).status).toBe(403);
    expect((await alice.post('/api/assistant').send({ question: '' })).status).toBe(400);
    expect((await alice.post('/api/assistant').send({ question: 'x'.repeat(501) })).status).toBe(400);
    const before = await prisma.assistantMiss.count();
    const r = await ask(alice, 'مين رئيس الجمهورية');
    expect(r.reply.understood).toBe(false);
    expect(await prisma.assistantMiss.count()).toBe(before + 1);
  });

  it('answers every kind of question without an error', async () => {
    for (const s of ['أهلا', 'شكرا', 'تقدر تعمل ايه', 'ليش نزلت المبيعات في سبتمبر 2026', 'ازاي ازود المبيعات', 'وصلنا كم من الهدف', 'ايش المحتوى القادم المجدول', 'متى ينتهي عقدي', 'مين مدير حسابي', 'ايش خدماتكم', 'اكثر منتج مبيعا', 'افضل اعلان في سبتمبر 2026', 'افضل يوم في سبتمبر 2026', 'كم متابع عندي', 'اسوأ حملة في سبتمبر 2026', 'compare september 2026 to october 2026', 'cost per lead in september 2026', 'ctr and cpc on google in september 2026']) {
      const r = await ask(alice, s);
      expect(r.reply.understood, s).toBe(true);
      expect(all(r), s).not.toMatch(/undefined|NaN|null|Infinity/);
    }
  });
});
