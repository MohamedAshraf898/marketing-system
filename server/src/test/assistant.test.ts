import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { normalize, previousPeriod, understand, type Query } from '../services/assistant/understand';
import { EXAMPLES } from '../services/assistant/examples';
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

  it.each([
    ['قولي الحاجات اللي طلبتها هتخلص امتا', 'requests'], ['الطلبات اللي بعتها للفريق هتجيلي امتا', 'requests'], ['ال tasks بتاعتي هتيجي امتا', 'tasks'], ['في حاجة متأخرة', 'tasks'],
    ['المشروع وصل لفين', 'projects'], ['when is the store ready', 'projects'], ['ايه الحملات الشغالة', 'campaigns'], ['قالولي ايه عن سناب', 'messages'], ['نفذتوا التعديلات اللي طلبتها', 'comments'], ['فين ملف الشعار', 'files'],
    ['احسن بوست عندي', 'posts'], ['كسبت كام صافي الشهر ده', 'profit'], ['ايه الجديد', 'news'], ['بكام جلسة التصوير', 'services'], ['how much do my competitors spend', 'unknown'],
  ])('portal data: %s', (question, kind) => expect(understand(question, T).kind).toBe(kind));

  it('keeps a list for "and the late ones?", but lets a new question go', () => {
    const last = understand('ال tasks بتاعتي هتيجي امتا', T);
    const late = understand('وايه المتأخر', T, last);
    expect([late.kind, late.state]).toEqual(['tasks', 'late']);
    expect(understand('بكام جلسة التصوير', T, last).kind).toBe('services');
  });

  it('understands every example it was taught, quickly', () => {
    const lines = Object.entries(EXAMPLES).flatMap(([kind, l]) => l!.split('|').map((q) => ({ kind, q })));
    const right = lines.filter((x) => understand(x.q, T).kind === x.kind).length;
    expect(lines.length).toBeGreaterThan(700);
    expect(right / lines.length).toBeGreaterThan(0.93);
    const start = performance.now();
    for (const x of lines) understand(x.q, T);
    expect((performance.now() - start) / lines.length).toBeLessThan(5);
  });

  it.each([
    // Franco
    ['3ayz a3raf el mabe3at kam elshahr da', 'metric sales', '2026-12-01..2026-12-25'], ['sarafna kam 3la snap el osbo3 elly fat', 'metric spend SNAPCHAT', '2026-12-14..2026-12-20'],
    ['anhy 7amla a7san wa7da', 'rank campaign', '2026-12-01..2026-12-25'], ['kam talab gaty mn elmatgar embare7', 'metric orders', '2026-12-24..2026-12-24'], ['feen talabaty', 'requests', null],
    ['3alaya fawateer?', 'invoices', null], ['fe rasayel gdeda', 'messages', null], ['bte3raf te3mel eh', 'help', null],
    // English stays English
    ['what is my best campaign', 'rank campaign', '2026-12-01..2026-12-25'], ['how much did i spend on meta last week', 'metric spend META', '2026-12-14..2026-12-20'],
  ])('franco or english: %s', (question, what, when) => {
    const q = understand(question, T);
    expect(when ? short(q) : q.kind).toBe(what);
    if (when) expect(range(q.period)).toBe(when);
    expect(q.language).toBe(/^(what|how) /.test(question) ? 'en' : 'ar');
  });

  it.each([
    ["el e3lanat 3amla eh el osbo3 da", 'overview'], ["bekam be3na embare7", 'metric sales'], ["fein el design elly talabto", 'requests'], ["3ayez akalem el account manager", 'manager'],
    ["momken te2oly a7san montag eh", 'rank product'], ["law sama7t el fatora gahza?", 'invoices'], ["emta hayenzel el post", 'upcoming'], ["el campaign sha8ala wala la", 'campaigns'],
    ["eh ra2yak a3mel eh 3ashan el mabe3at tezeed", 'advice'], ["wesselna kam men el target", 'target'], ["كم طلع لنا ربح من الحملات", 'profit'], ["ليش الطلبات قلت هالاسبوع", 'why'],
    ["شو صار بالتصميم اللي طلبته", 'requests'], ["متى موعد نشر البوست الجاي", 'upcoming'], ["ايش اللي ينتظر مني", 'approvals'], ["عندي كام فاتورة لسه", 'invoices'],
    ["اقدر اشوف العقد فين", 'contract'], ["how are my ads doing", 'overview'], ["when will my request be ready", 'requests'], ["which product sells most", 'rank product'],
    ["is tiktok better than meta", 'rank platform'], ["any invoices due", 'invoices'], ["show me last month numbers", 'overview'], ["el mabe3at a5barha eh", 'metric sales'],
    ["ana saraft kam fel e3lanat men awel el shahr", 'metric spend'], ["fe 7aga mestaneya mowafa2ty", 'approvals'], ["ba3tolkom talab lesa magash", 'requests'], ["a7san yom mabe3at kan emta", 'rank day'],
    ["eh elly mafrood yenzel bokra", 'upcoming'], ["meen mas2ool 3an 7esaby", 'manager'], ["كم كلفني كل طلب", 'metric cpa'], ["ايش اسوأ منصة عندي", 'rank platform'],
    ["ابغى اعرف وضع مشروعي", 'projects'], ["كم باقي ادفع لكم", 'invoices'], ["قارن هالشهر بالشهر اللي قبله", 'overview'], ["وين اشوف ملفات الهوية", 'files'],
    ["سويتوا لي كم تصميم", 'work'], ["my last invoice", 'invoices'], ["how many orders yesterday", 'metric orders'], ["what ads are running now", 'campaigns'],
    ["ليه الاوردرات قليلة", 'why'], ["ينفع تعملولي جلسة تصوير بكام", 'services'], ["3amalna mabe3at kam el osbo3 elly fat", 'metric sales'], ["el tasmeem beta3y wesel fen", 'requests'],
    ["a2al 7amla gabet nata2eg", 'rank campaign'], ["3andy eh lazem adfa3o", 'invoices'], ["كيف كان الشهر الماضي", 'overview'], ["ارخص منصة في تكلفة الليد", 'rank platform'],
    ["ابي اكلم احد", 'manager'], ["what should i improve", 'advice'], ["how close are we to the goal", 'target'], ["show my files", 'files'],
  ])('more ways to ask: %s', (question, what) => {
    const q = understand(question, T);
    expect(what.includes(' ') ? short(q).replace(' worst', '') : q.kind).toBe(what);
  });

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
  let alice: Agent, bob: Agent, designer: Agent;
  const day = (n: number) => new Date(Date.UTC(2026, 8, n));
  const ask = async (a: Agent, question: string, last?: unknown) => { const r = await a.post('/api/assistant').send({ question, last }); expect(r.status).toBe(200); return r.body as { reply: { understood: boolean; language: string; text: string[]; table?: { head: string[]; rows: string[][] } }; query: Query }; };
  const all = (r: { reply: { text: string[]; table?: { rows: string[][] } } }) => JSON.stringify([r.reply.text, r.reply.table?.rows ?? []]);

  beforeAll(async () => {
    w = await buildWorld();
    [alice, bob, designer] = await Promise.all(['alice@alpha.test', 'bob@beta.test', 'teamc@t.test'].map((e) => loginAs(e)));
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

  it('answers about tasks, requests, projects, notes and messages, and only the shared ones', async () => {
    const [a, b] = [w.clientA.id, w.clientB.id];
    const staff = await prisma.user.findFirstOrThrow({ where: { email: 'admin@t.test' } });
    const me = await prisma.user.findFirstOrThrow({ where: { email: 'alice@alpha.test' } });
    const other = await prisma.user.findFirstOrThrow({ where: { email: 'bob@beta.test' } });
    const far = new Date('2099-03-05T00:00:00.000Z');
    const hiddenProject = await prisma.project.create({ data: { clientId: a, name: 'SECRETPROJECT', visibleToClient: false } });
    await prisma.project.create({ data: { clientId: a, name: 'Falcon website', status: 'IN_PROGRESS', dueDate: far } });
    await prisma.task.createMany({ data: [
      { clientId: a, title: 'Falcon landing layout', visibility: 'CLIENT_VISIBLE', dueDate: far },
      { clientId: a, title: 'SECRETTASK margin', visibility: 'INTERNAL', dueDate: far },
      { clientId: a, title: 'SECRETINPROJECT', visibility: 'CLIENT_VISIBLE', projectId: hiddenProject.id, dueDate: far },
      { clientId: b, title: 'SECRETBETA task', visibility: 'CLIENT_VISIBLE', dueDate: far },
    ] });
    await prisma.request.createMany({ data: [{ clientId: a, userId: me.id, title: 'Thank you card', type: 'DESIGN', description: 'x', dueDate: far, status: 'IN_PROGRESS' }, { clientId: b, userId: other.id, title: 'SECRETBETA request', type: 'DESIGN', description: 'x' }] });
    await prisma.deliverable.create({ data: { clientId: a, name: 'SECRETDRAFT banner', type: 'DESIGN', status: 'DRAFT' } });
    await prisma.chatMessage.createMany({ data: [{ clientId: a, senderId: staff.id, body: 'The budget goes up on Sunday' }, { clientId: b, senderId: staff.id, body: 'SECRETBETA chat' }] });
    await prisma.file.create({ data: { clientId: a, fileName: 'SECRETFILE.pdf', filePath: 'x', fileType: 'application/pdf', uploadedById: staff.id, visibleToClient: false } });

    const due = await ask(alice, 'الحاجات اللي طلبتها هتخلص امتى');
    expect(all(due)).toContain('Thank you card');
    expect(all(due)).toContain('2099');
    expect(all(await ask(alice, 'ايه التاسكات المفتوحة'))).toContain('Falcon landing layout');
    expect(all(await ask(alice, 'where is the thank you card'))).toContain('Delivery date: 5 March 2099');
    expect(all(await ask(alice, 'falcon website'))).toContain('% done');
    expect(all(await ask(alice, 'what did they tell me about the budget'))).toContain('Sunday');

    const seen: string[] = [];
    for (const s of ['الحاجات اللي طلبتها هتخلص امتى', 'ايه التاسكات المفتوحة', 'مشاريعي', 'SECRETPROJECT', 'secrettask margin', 'secretinproject', 'secretbeta task', 'secretbeta request', 'secretdraft banner', 'فين الملفات', 'secretfile', 'اخر رسالة', 'any new messages about secretbeta', 'ايه الجديد', 'my feedback', 'latest files', 'اخر تصميم عملتوه']) seen.push(all(await ask(alice, s)));
    expect(seen.join('\n')).not.toMatch(/SECRET/);
  });

  it('is not for team members outside the three roles, checks its input and keeps what it did not understand', async () => {
    expect((await designer.post('/api/assistant').send({ question: 'مبيعات' })).status).toBe(403);
    expect((await designer.get('/api/assistant')).status).toBe(403);
    expect((await alice.post('/api/assistant').send({ question: '' })).status).toBe(400);
    expect((await alice.post('/api/assistant').send({ question: 'x'.repeat(501) })).status).toBe(400);
    const before = await prisma.assistantMiss.count();
    const r = await ask(alice, 'مين رئيس الجمهورية');
    expect(r.reply.understood).toBe(false);
    expect(await prisma.assistantMiss.count()).toBe(before + 1);
  });

  it('a client sees one return figure (their home page\'s) and no net profit before the costs are in', async () => {
    await prisma.shopifyStore.create({ data: { clientId: w.clientA.id, shopDomain: 'a-return.myshopify.com', currency: 'AED', authType: 'token', secretEnc: 'x', secretHint: '1234' } });
    await prisma.shopifyDaily.create({ data: { clientId: w.clientA.id, date: day(5), orders: 10, revenue: 20000 } });
    const home = (await alice.get('/api/portal/home?from=2026-09-01&to=2026-09-30')).body;
    expect(home.perDirham).toBe(20); // 20,000 store sales over 1,000 on Meta (Google's 500 is not on the home page)
    expect((await ask(alice, 'what is my roas in september 2026')).reply.text[0]).toContain(`${home.perDirham}x`);
    expect((await ask(alice, 'google roas september 2026')).reply.text.join(' ')).toContain('12x'); // one platform keeps its own
    // an ad account in another currency: no figure anywhere, instead of a wrong one
    await prisma.metaLink.create({ data: { clientId: w.clientA.id, currency: 'USD' } });
    const mixed = (await alice.get('/api/portal/home?from=2026-09-01&to=2026-09-30')).body;
    expect([mixed.perDirham, mixed.currencyMismatch]).toEqual([null, true]);
    expect((await ask(alice, 'what is my roas in september 2026')).reply.text.join(' ')).toContain('different currency');
    await prisma.metaLink.delete({ where: { clientId: w.clientA.id } });
    const profit = await ask(alice, 'net profit september 2026');
    expect(profit.reply.text.join(' ')).toContain('not shown yet');
    expect(all(profit)).not.toMatch(/\d/);
    await prisma.profitSettings.create({ data: { clientId: w.clientA.id, cogsPercent: 50 } });
    const known = await ask(alice, 'net profit september 2026');
    expect(known.reply.text[0]).toContain('AED');
    expect((known.reply as { link?: { to: string } }).link?.to).toBe('/chat');
  });

  it('answers every kind of question without an error', async () => {
    for (const s of ['أهلا', 'شكرا', 'تقدر تعمل ايه', 'ليش نزلت المبيعات في سبتمبر 2026', 'ازاي ازود المبيعات', 'وصلنا كم من الهدف', 'ايش المحتوى القادم المجدول', 'متى ينتهي عقدي', 'مين مدير حسابي', 'ايش خدماتكم', 'اكثر منتج مبيعا', 'افضل اعلان في سبتمبر 2026', 'افضل يوم في سبتمبر 2026', 'كم متابع عندي', 'اسوأ حملة في سبتمبر 2026', 'compare september 2026 to october 2026', 'cost per lead in september 2026', 'ctr and cpc on google in september 2026', 'المشروع وصل لفين', 'ايه الحملات الشغالة', 'في رسايل جديدة', 'my feedback', 'فين الملفات', 'احسن بوست عندي', 'صافي الربح كام', 'ايه الجديد', 'دفعتلكم كام', 'الاسعار', 'في حاجة متأخرة']) {
      const r = await ask(alice, s);
      expect(r.reply.understood, s).toBe(true);
      expect(all(r), s).not.toMatch(/undefined|NaN|null|Infinity/);
    }
  });
});
