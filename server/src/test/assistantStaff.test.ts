import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { fromFranco, soundsLike } from '../services/assistant/franco';
import { calculate, fact } from '../services/assistant/knowledge';
import { STAFF_EXAMPLES } from '../services/assistant/staffExamples';
import { understandStaff } from '../services/assistant/staffUnderstand';
import { understand } from '../services/assistant/understand';
import { makeQuestions } from './questions/make';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

// OG Agent for the team: what it understands (no database), then who may learn what.

const T = '2026-12-26';
const PEOPLE = ['Sara Hassan', 'عمر خالد', 'Laila Mansour', 'Hana Samir', 'Youssef Nabil'].map((name) => ({ id: name.split(' ')[0], name }));
const CLIENTS = [{ id: 'L', name: 'Lumen Coffee Roasters', more: 'Nadia Farouk' }, { id: 'A', name: 'شركة الأفق', more: 'منى السيد' }];
const read = (s: string, last?: Parameters<typeof understandStaff>[4]) => understandStaff(s, T, PEOPLE, CLIENTS, last);

describe('the thousand questions (test/questions)', () => {
  // one line per meaning; teaching new sentences must not lose the old ones
  it.each([['client', (s: string) => understand(s, T).kind as string], ['staff', (s: string) => understandStaff(s, T, [...PEOPLE, ...['Goda', 'Youmna'].map((n) => ({ id: n, name: n }))], [...CLIENTS, ...['Cloud Home', 'baynounah', 'MOOR', 'Touq Group'].map((n) => ({ id: n, name: n }))]).topic as string]] as const)('%s', (name, meaning) => {
    const all = readFileSync(join(__dirname, 'questions', `${name}.txt`), 'utf8').split('\n').filter(Boolean)
      .flatMap((l) => l.slice(l.indexOf(': ') + 2).split('|').map((s) => [s, l.slice(0, l.indexOf(': ')).replace('mine', 'tasks')]));
    const wrong = all.filter(([s, k]) => meaning(s) !== k);
    expect(wrong.length / all.length, wrong.map((x) => x.join(' ≠ ')).join('\n')).toBeLessThan(0.025);
  });
});

describe('the ten thousand questions (test/questions/patterns.txt)', () => {
  // written out of patterns: Arabic dialects, English and Franco, half a client's and half the team's
  const people = ['Sara Hassan', 'عمر خالد', 'Laila Mansour', 'Hana Samir', 'Youssef Nabil'].map((name) => ({ id: name, name }));
  it.each(['client', 'staff'] as const)('%s', (side) => {
    const all = makeQuestions(5000).filter((q) => q.side === side);
    expect(all).toHaveLength(5000);
    expect(new Set(all.map((q) => q.text)).size).toBe(5000);
    const wrong = all.map((q) => {
      if (side === 'staff') return [q.text, q.meaning, understandStaff(q.text, T, people, CLIENTS).topic];
      const r = understand(q.text, T), [kind, detail] = q.meaning.split(':');
      return [q.text, q.meaning, r.kind === kind && (!detail || (kind === 'rank' ? r.dimension === detail : r.metrics.includes(detail as never))) ? q.meaning : r.kind];
    }).filter(([, want, got]) => want !== got);
    expect(wrong.length / all.length, wrong.slice(0, 40).map((x) => x.join(' ≠ ')).join('\n')).toBeLessThan(0.01);
  });
});

describe('which client is meant', () => {
  const clients = [{ id: 'P', name: 'Pochinki Salon', more: 'علي', old: true }, { id: 'H', name: 'Cloud Home', more: 'test' }, { id: 'M', name: 'MOOR', more: 'OMAR' }, { id: 'S', name: 'Saeed Almemari' }, { id: 'X', name: 'Mazzah', more: 'غير موثّق', old: true }];
  const people = [{ id: 'O', name: 'Omar Ghonim' }, { id: 'R', name: 'Sara Hassan' }];
  it.each([
    ['اي اللي تم علي cloudhome الشهر دا', 'report', 'H'], ['اعملي ريبورت عن اللي تم في كلاود هوم الشهر دا', 'report', 'H'], ['e3mely report 3an cloud home elshahr da', 'report', 'H'],
    ['what was done for Cloud Home last month', 'report', 'H'], ['cloudhome', 'client', 'H'], ['مشاريع مور', 'projects', 'M'], ['تاسكات سعيد', 'tasks', 'S'],
    ['ايه اللي علي النهارده', 'tasks', null], ['تاسكات غير مكتملة', 'tasks', null], ['سعر الذهب كام', 'unknown', null], ['تقرير الحضور الشهر ده', 'attendance', null],
  ])('%s', (question, topic, client) => {
    const r = understandStaff(question, T, people, clients);
    expect([r.topic, r.clientId]).toEqual([topic, client]);
  });
});

describe('understanding the team', () => {
  it.each([
    ["meen met2a5ar fel taskat", 'tasks'], ["meen gheyab elnaharda", 'attendance'], ["fe leads gdeda", 'leads'], ["kam 3ameel 3andena", 'clients'],
    ["meen lesa madafa3sh", 'invoices'], ["sarafna kam 3al e3lanat elshahr da", 'figures'], ["warini fawateer lumen", 'invoices'], ["sara 3andaha eh bokra", 'tasks'],
    ["el 3o2od elly hate5las orayeb", 'contracts'], ["masareef el sherka elshahr da", 'expenses'], ["مين النهارده مجاش الشغل", 'attendance'], ["هات التاسكات اللي عدت معادها", 'tasks'],
    ["سارة وراها ايه", 'tasks'], ["عمر خالد خلص كام مهمة الشهر ده", 'tasks'], ["اخبار لومن", 'client'], ["لومن صرفت كام على ميتا امبارح", 'figures'],
    ["مبيعات الأفق الشهر اللي فات", 'figures'], ["مين ماسك لومن", 'clients'], ["كام فلوس لينا عند الأفق", 'invoices'], ["هل الأفق دفعت", 'invoices'],
    ["مين فاضي ياخد تاسك جديد", 'workload'], ["في ليدز محدش استلمها", 'leads'], ["ايه الاجتماعات اللي عندنا بكرة", 'meetings'], ["كام ساعة اشتغلت هنا على لومن", 'time'],
    ["ايه اللي هينزل بكرة على انستا", 'content'], ["في عملاء مستنيين رد", 'messages'], ["حد طلب اجازة", 'leave'], ["مين بياخد اجازة بكرة", 'leave'],
    ["الشركة كسبانة ولا لا", 'profit'], ["اعلى عميل في المبيعات", 'figures'], ["انهي عميل العائد بتاعه اضعف", 'figures'], ["قارن صرف نوفمبر بديسمبر", 'figures'],
    ["ايه التصاميم اللي العملاء لسه ما وافقوش عليها", 'approvals'], ["العميل طلب تعديل على ايه", 'approvals'], ["في شكاوى", 'complaints'], ["عندي ايه النهارده", 'tasks'],
    ["رقم تليفون لومن", 'client'], ["مين المصممين عندنا", 'team'], ["المشاريع اللي اتأخرت", 'projects'], ["how many active clients do we have", 'clients'],
    ["who is overloaded this week", 'workload'], ["what is omar doing", 'tasks'], ["did lumen pay the last invoice", 'invoices'], ["top campaigns this month", 'figures'],
    ["contracts expiring next month", 'contracts'], ["who came late yesterday", 'attendance'], ["how many leads did we get this week", 'leads'], ["leads from tiktok this week", 'leads'],
    ["what did we deliver to lumen in november", 'work'], ["summary please", 'briefing'], ["كم سعر تصوير المنتجات", 'services'], ["وش المهام المتأخرة عندنا", 'tasks'],
    ["شو وضع لومن هالشهر", 'client'], ["قديش حصلنا هالشهر", 'invoices'], ["مين رئيس الجمهورية", 'unknown'], ["اكتبلي قصيدة", 'unknown'],
    ["who won the world cup", 'unknown'], ["الحملات اللي واقفة", 'campaigns'], ["كام حملة شغالة دلوقتي", 'campaigns'], ["ملاحظاتنا عن لومن", 'notes'],
    ["طلبات العملاء اللي لسه مفتوحة", 'requests'], ["مين اكتر حد خلص شغل", 'tasks'], ["رواتب الشهر ده كام", 'expenses'], ["العملاء الجداد الشهر ده", 'clients'],
    ["الناس اللي شغالة من البيت", 'attendance'], ["نسبة الليدز اللي حجزت", 'leads'], ["ايه اللي فاتني", 'news'], ["عربون مين وصل", 'orders'],
    ["العملاء اللي لسه بيتجهزوا", 'onboarding'],
    ["ezay el sho8l elnaharda", 'briefing'], ["kam lead geh elnaharda", 'leads'], ["meen 3ando meeting bokra", 'meetings'], ["lumen 3amla eh", 'client'],
    ["el ofo2 sarafet kam 3la google", 'figures'], ["fe 7ad agaza bokra", 'leave'], ["meen gab a3la roas", 'figures'], ["7asalna kam men el fawateer elshahr da", 'invoices'],
    ["omar 5alas eh el osbo3 da", 'tasks'], ["ايش آخر المستجدات", 'briefing'], ["وش وضع المتأخرات", 'tasks'], ["مين من الفريق ما سجل حضور", 'attendance'],
    ["كم باقي لنا فلوس عند العملاء", 'invoices'], ["اي عميل يحتاج متابعة", 'briefing'], ["هات اسماء العملاء اللي مادفعوا", 'invoices'], ["كم صار لنا من عميل جديد هالشهر", 'clients'],
    ["مين مسؤول عن حساب الأفق", 'clients'], ["الأفق وافق على التصاميم", 'approvals'], ["ايش طلبات الأفق", 'requests'], ["كم فيديو سلمنا لومن الشهر الماضي", 'work'],
    ["ليلى عندها كام مهمة مفتوحة", 'tasks'], ["هل سارة موجودة اليوم", 'attendance'], ["مين اشتغل على لومن اكتر وقت", 'time'], ["ايه مواعيد النشر الاسبوع الجاي", 'content'],
    ["فين عقد لومن", 'contracts'], ["نسبة انجاز المشاريع", 'projects'], ["كام حملة على سناب", 'campaigns'], ["ايه اضعف حملة عندنا", 'figures'],
    ["كلمني عن الليدز بتوع امبارح", 'leads'], ["show me everything late", 'tasks'], ["who should i follow up with", 'briefing'], ["which clients are paused", 'clients'],
    ["how much did we collect in november", 'invoices'], ["is hana overloaded", 'workload'], ["what did lumen say in the chat", 'messages'], ["leads nobody contacted", 'leads'],
    ["next meeting", 'meetings'], ["compare ad spend november vs december", 'figures'], ["what is due this week", 'tasks'], ["meen elly mesh sha8al 3ala 7aga", 'workload'],
    ["7ad etakhar elnaharda", 'attendance'], ["fawateer el shahr da kam", 'invoices'], ["sara 5alaset kam task elosbo3 da", 'tasks'], ["a5er lead geh men feen", 'leads'],
    ["lumen mabe3at embare7", 'figures'], ["el ofo2 3ayez eh", 'requests'], ["3andena kam mashroo3 sha8al", 'projects'], ["emta 3a2d lumen hay5las", 'contracts'],
    ["meen el designers", 'team'], ["ايش اللي متعطل عندنا", 'tasks'], ["كم مهمة على عمر", 'tasks'], ["كم موظف حضر اليوم", 'attendance'],
    ["الأفق كم فاتورة عليهم", 'invoices'], ["افضل عميل من ناحية المبيعات", 'figures'], ["كم صرفت الشركة على البرامج", 'expenses'], ["من طلب سلفة", 'staffreq'],
    ["ايه المحتوى اللي اتأخر نشره", 'content'], ["عملاء بدون مدير حساب", 'clients'], ["الشهر ده احسن ولا اللي فات في الاعلانات", 'figures'], ["ايه الطلبات اللي لسه محدش بدأ فيها", 'requests'],
    ["كام ساعة سجلتها هنا الشهر ده", 'time'], ["في عقود محتاجة تتجدد", 'contracts'], ["اجتماع بكرة الساعة كام", 'meetings'], ["any late invoices", 'invoices'],
    ["is anyone on vacation next week", 'leave'], ["what is youssef doing today", 'tasks'], ["show me lumen campaigns", 'campaigns'], ["which client asked for changes", 'approvals'],
    ["how much did lumen spend on google", 'figures'], ["our revenue this month", 'profit'], ["who is the account manager of lumen", 'clients'], ["what are we publishing tomorrow", 'content'],
    ["give me a quick summary", 'briefing'], ["hours on lumen this month", 'time'], ["did anyone complain", 'complaints'], ["what is new", 'news'],
    ["unassigned tasks", 'tasks'], ["meen etakhar fe taslim el sho8l", 'tasks'], ["mafeesh 7ad mesta2zen bokra?", 'leave'], ["كم دخل علينا فلوس هالشهر", 'invoices'],
    ["مين يقدر يستلم شغل جديد", 'workload'], ["آخر تصميم اتبعت لومن", 'work'], ["lumen contract", 'contracts'], ["ايش المطلوب من ليلى بكرة", 'tasks'],
    ["كم عميل محتمل جانا امس", 'leads'], ["ميزانية حملات الأفق", 'campaigns'], ["tasks lumen", 'tasks'], ["مبيعات كل عميل الاسبوع اللي فات", 'figures'],
    ["who worked on lumen this week", 'time'], ["مشروع لومن فاضل عليه قد ايه", 'projects'], ["مين ما خلص شغله", 'tasks'], ["any client waiting on us", 'messages'],
    ["هل في حد غايب", 'attendance'], ["كام فاتورة طلعناها الشهر ده", 'invoices'], ["ايه اللي العملاء رفضوه", 'approvals'], ["spend on snapchat all clients", 'figures'],
    ["new clients in december", 'clients'], ["مين احسن اكونت مانجر في الليدز", 'leads'], ["show omar tasks for next week", 'tasks'], ["بكام خدمة الموشن", 'services'],
    ["what does lumen want", 'requests'], ["is lumen onboarded", 'onboarding'],
  ])('%s', (question, topic) => expect(read(question).topic).toBe(topic));

  it('finds people and clients in either script', () => {
    expect(read('سارة وراها ايه').personId).toBe('Sara');
    expect(read('what is omar doing').personId).toBe('عمر');
    expect(read('fawateer el ofo2').clientId).toBe('A');
    expect(read('مبيعات لومن').clientId).toBe('L');
    expect(read('e7na kasbanin wala la').personId).toBeNull(); // "we", not Hana
    expect([soundsLike('يارا', 'yara'), soundsLike('محمد', 'mohamed'), soundsLike('يارا', 'mohamed')]).toEqual([true, true, false]);
  });

  it('keeps the subject in a follow-up', () => {
    const late = read('ايه التاسكات المتأخرة');
    const each = read('لكل موظف', late);
    expect([each.topic, each.q.state, each.by]).toEqual(['tasks', 'late', 'person']);
    const sara = read('w sara?', each);
    expect([sara.topic, sara.q.state, sara.personId, sara.by]).toEqual(['tasks', 'late', 'Sara', null]);
    const spend = read('صرفنا كام على الاعلانات الشهر اللي فات');
    const snap = read('وعلى سناب؟', spend);
    expect([snap.topic, snap.q.platform, snap.q.period.from]).toEqual(['figures', 'SNAPCHAT', '2026-11-01']);
    expect(read('كام عميل عندنا', late).topic).toBe('clients');
  });

  it('knows nearly every sentence it was taught, quickly', () => {
    const lines = Object.entries(STAFF_EXAMPLES).flatMap(([topic, l]) => l!.split('|').map((q) => ({ topic: topic === 'mine' ? 'tasks' : topic, q })));
    const start = performance.now();
    const right = lines.filter((x) => read(x.q).topic === x.topic || (x.topic === 'client' && read(x.q).topic === 'clients')).length;
    expect(lines.length).toBeGreaterThan(450);
    expect(right / lines.length).toBeGreaterThan(0.95);
    expect((performance.now() - start) / lines.length).toBeLessThan(12);
  });

  it('turns Franco into Arabic and leaves English alone', () => {
    expect(fromFranco('sarafna kam elshahr da')).toBe('صرفنا كام الشهر ده');
    for (const s of ['overdue tasks', 'who is overloaded', 'top 5 campaigns', 'did lumen pay', 'men perfume campaign', 'leads from tiktok this week']) expect(fromFranco(s)).toBe(s);
  });

  it('calculates and explains without a record', () => {
    expect(calculate('2+3*(4-1)/2')).toBe(6.5);
    expect([calculate('2+'), calculate('1/0'), calculate('process')]).toEqual([null, null, null]);
    expect(fact('15% من 2000', 'ar')!.text[0]).toContain('300');
    expect(fact('1200 * 3', 'en')!.text[0]).toContain('3,600');
    expect(fact('يعني ايه ROAS', 'ar')!.text[0]).toContain('ROAS');
    for (const s of ['مبيعات 1-12', 'صرفنا كام 2026-12-01', 'what is my roas', 'المهام 24/12']) expect(fact(s, 'ar')).toBeNull();
  });
});

describe('answers to the team', () => {
  let w: World;
  let admin: Agent, ops: Agent, am: Agent;
  interface Res { reply: { understood: boolean; text: string[]; table?: { rows: string[][] }; suggestions: string[] }; query: { topic: string; clientId: string | null; personId: string | null } }
  const ask = async (a: Agent, question: string, last?: unknown) => { const r = await a.post('/api/assistant').send({ question, last }); expect(r.status, question).toBe(200); return r.body as Res; };
  const all = (r: Res) => JSON.stringify([r.reply.text, r.reply.table?.rows ?? [], r.reply.suggestions]);
  const REFUSED = 'غير متاحة لحسابك';
  const past = new Date('2026-01-05T00:00:00.000Z');

  beforeAll(async () => {
    w = await buildWorld();
    await prisma.user.update({ where: { id: w.teamA.id }, data: { name: 'Yara Adel', jobRole: 'ACCOUNT_MANAGER', jobRoles: ['ACCOUNT_MANAGER'] } });
    await prisma.user.update({ where: { id: w.teamB.id }, data: { name: 'Mona Fathy', jobRole: 'OPERATIONS_MANAGER', jobRoles: ['OPERATIONS_MANAGER'] } });
    await prisma.client.update({ where: { id: w.clientA.id }, data: { status: 'ACTIVE', accountManagerId: w.teamA.id } });
    await prisma.client.update({ where: { id: w.clientB.id }, data: { status: 'ACTIVE' } });
    await prisma.task.createMany({ data: [
      { clientId: w.clientA.id, projectId: w.projA.id, title: 'Alpha late work', dueDate: past, assignedToId: w.teamA.id },
      { clientId: w.clientB.id, projectId: w.projB.id, title: 'BETASECRET late work', dueDate: past, assignedToId: w.teamB.id },
    ] });
    const inv = { issueDate: past, dueDate: past, amount: 100, status: 'SENT' as const };
    await prisma.invoice.createMany({ data: [{ ...inv, clientId: w.clientA.id, invoiceNumber: 'INV-A', total: 1500 }, { ...inv, clientId: w.clientB.id, invoiceNumber: 'INV-BETASECRET', total: 7654 }] });
    await prisma.expense.create({ data: { category: 'SALARY', description: 'PAYSECRET', amount: 4321, date: new Date(), createdById: w.admin.id } });
    await prisma.internalNote.create({ data: { clientId: w.clientB.id, authorId: w.admin.id, body: 'BETASECRET note' } });
    await prisma.complaint.create({ data: { reporterId: w.admin.id, description: 'COMPLAINTSECRET', happenedOn: past } });
    [admin, ops, am] = await Promise.all(['admin@t.test', 'teamb@t.test', 'teama@t.test'].map((e) => loginAs(e)));
  });

  it('answers the administrator about everything', async () => {
    const late = await ask(admin, 'ايه التاسكات المتأخرة');
    expect(late.reply.text[0]).toBe('المهام المتأخرة: 2.');
    expect((await ask(admin, 'yara 3andaha taskat met2a5ara')).reply.text[0]).toBe('المهام المتأخرة لـYara Adel: 1.');
    expect(all(await ask(admin, 'مين لسه مدفعش'))).toContain('7,654');
    expect(all(await ask(admin, 'مصاريف الشهر ده'))).toContain('4,321');
    expect((await ask(admin, 'مين ماسك Alpha')).reply.text[0]).toContain('Yara Adel');
    expect(all(await ask(admin, 'alpha spend in january 2026'))).toContain('100');
  });

  it('an account manager never learns about other clients, money, attendance or pay', async () => {
    const seen: string[] = [];
    for (const s of ['ملخص اليوم', 'المهام المتأخرة', 'المهام المتأخرة لكل موظف', 'مين لسه مدفعش', 'فواتير Beta', 'كل حاجة عن Beta Co', 'ملاحظات عن Beta', 'BETASECRET', 'betasecret late work', 'B1 Awareness', 'B Video', 'B request', 'ايه اللي مستني موافقة العملاء', 'طلبات العملاء المفتوحة', 'الحملات الشغالة', 'كام عميل عندنا', 'المشاريع المفتوحة', 'spend by client in january 2026', 'best campaign in january 2026', 'مين عليه ضغط', 'في شكاوى', 'مين مستني رد', 'اخر الملفات']) seen.push(all(await ask(am, s)));
    expect(seen.join('\n')).toContain('Alpha');
    expect(seen.join('\n')).not.toMatch(/SECRET|Beta|B1 Awareness|7,654/);
    for (const s of ['مين حاضر النهارده', 'مصاريف الشهر ده', 'صافي ربح الوكالة', 'رواتب الشهر ده كام', 'مرتب Mona', 'ساعات Mona']) expect((await ask(am, s)).reply.text[0], s).toContain(REFUSED);
  });

  it('operations sees every client and the attendance, not the money', async () => {
    expect((await ask(ops, 'المهام المتأخرة')).reply.text[0]).toBe('المهام المتأخرة: 2.');
    expect((await ask(ops, 'مين حاضر النهارده')).reply.text[0]).not.toContain(REFUSED);
    for (const s of ['مين لسه مدفعش', 'مصاريف الشهر ده', 'صافي ربح الوكالة', 'العقود اللي هتخلص قريب', 'مرتب Yara كام']) expect((await ask(ops, s)).reply.text[0], s).toContain(REFUSED);
    expect((await ask(ops, 'في شكاوى')).reply.text[0]).toBe('الشكاوى التي سجّلتها: 0.');
  });

  it('reports what was done for a client, and only to those who see that client', async () => {
    await prisma.task.createMany({ data: [
      { clientId: w.clientA.id, projectId: w.projA.id, title: 'Alpha banner finished', status: 'DONE', completedAt: new Date(), assignedToId: w.teamA.id },
      { clientId: w.clientB.id, projectId: w.projB.id, title: 'BETASECRET finished', status: 'DONE', completedAt: new Date() },
    ] });
    const r = await ask(admin, 'اعملي ريبورت عن اللي تم في Alpha الشهر ده');
    expect(r.query.topic).toBe('report');
    expect(r.reply.text.join(' ')).toContain('مهام منجزة 1');
    expect(all(r)).toContain('Alpha banner finished');
    expect(all(r)).not.toContain('BETASECRET');
    const everyone = await ask(admin, 'اعملي ريبورت عن الشغل اللي تم الشهر ده');
    expect(everyone.reply.table?.rows.map((x) => x[0])).toEqual(expect.arrayContaining(['Alpha Co', 'Beta Co']));
    expect((await ask(am, 'اعملي ريبورت عن اللي تم في Beta الشهر ده')).reply.text[0]).toContain('لم أجد «beta»');
    for (const s of ['اعملي ريبورت عن Beta الشهر ده', 'اعملي ريبورت عن الشغل اللي تم الشهر ده']) expect(all(await ask(am, s)), s).not.toMatch(/SECRET|Beta Co/);
    expect((await ask(admin, 'اعمل تاسك جديدة لـ Yara')).reply.text[0]).toContain('أقرأ البيانات');
  });

  it('does not trust the names the page sends back', async () => {
    const { query } = await ask(admin, 'فواتير Beta');
    expect(query.clientId).toBe(w.clientB.id);
    const r = await ask(am, 'والمتأخر؟', query);
    expect(all(r)).not.toMatch(/Beta|SECRET|7,654/);
    expect((await am.post('/api/assistant').send({ question: 'x', last: { ...query, extra: 1 } })).status).toBe(400);
  });

  it('puts the whole list in a saved file, within the same permissions', async () => {
    await prisma.task.createMany({ data: Array.from({ length: 14 }, (_, i) => ({ title: `Extra ${i}`, clientId: w.clientB.id, createdById: w.admin.id })) });
    const save = async (a: Agent, question: string) => (await a.post('/api/assistant').send({ question, full: true })).body;
    expect((await ask(admin, 'كل التاسكات المفتوحة')).reply.table!.rows).toHaveLength(10);
    const { reply } = await save(admin, 'كل التاسكات المفتوحة');
    expect(reply.table.rows.length).toBeGreaterThan(14);
    expect(reply.text.join(' ')).not.toContain('هذه أول');
    expect(JSON.stringify(await save(am, 'كل التاسكات المفتوحة'))).not.toMatch(/Extra|Beta|SECRET/);
    expect((await save(ops, 'مين لسه مدفعش')).reply.text[0]).toContain(REFUSED);
    await prisma.task.deleteMany({ where: { title: { startsWith: 'Extra ' } } });
  });

  it('only reads: it says so when asked to change something', async () => {
    const n = await prisma.task.count();
    expect((await ask(admin, 'اعمل تاسك جديدة ليارا')).reply.text[0]).toContain('أقرأ البيانات وأجيب فقط');
    expect(await prisma.task.count()).toBe(n);
  });

  it('answers every topic without an error, and says when it does not know', async () => {
    for (const lines of Object.values(STAFF_EXAMPLES)) for (const s of lines!.split('|').filter((_, i) => i % 4 === 0)) for (const a of [admin, am]) expect(all(await ask(a, s)), s).not.toMatch(/undefined|NaN|null|Infinity|\[object/);
    expect((await ask(admin, 'مين رئيس الجمهورية')).reply.understood).toBe(false);
  });
});
