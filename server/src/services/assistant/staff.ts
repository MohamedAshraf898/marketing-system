/**
 * OG Agent for the team (administrators, operations managers, account managers): answers about clients, tasks, people, money,
 * leads ... Every read goes through the same scope filter and permission as the page that shows it (authz/scope.ts), so nobody
 * learns here what they cannot open there. A topic a person may not see gets a plain "not available to you".
 */
import { countPieces, piecesOf, sumPieces } from '../taskPieces';
import type { Prisma } from '@prisma/client';
import type { JobRole } from '../../../../shared/src/enums';
import { ACTIVE_PROJECT_STATUSES, ACTIVE_TASK_STATUSES, OPEN_REQUEST_STATUSES, OUTSTANDING_INVOICE_STATUSES } from '../../../../shared/src/enums';
import { jobRolesOf, type Permission } from '../../../../shared/src/permissions';
import { campaignWhere, clientWhere, contentWhere, contractWhere, deliverableWhere, fileWhere, invoiceWhere, projectWhere, reportWhere, requestWhere, staffClientWhere, taskWhere, timeEntryWhere, type Scope } from '../../authz/scope';
import { prisma } from '../../db';
import { dayKey, endOfDayUtc, parseDateOnly } from '../../lib/dates';
import { chatClientIds, unreadCounts } from '../../routes/chat';
import { WEBSITE_USER_EMAIL } from '../../routes/website';
import { visibleMembers } from '../../routes/workload';
import { dayBoard, loadSchedules, todayKeyFor } from '../attendance';
import { loadProjectStats, progressOf } from '../projects';
import { storeDay } from '../shopify';
import { pastDueWhere } from '../taskDue';
import { answer, dateText, money, num, periodText, PLATFORM, TYPE, within, type Reply } from './answer';
import { fact, PLACES, where } from './knowledge';
import { LABEL, matchNames, named } from './records';
import { strangerIn, understandStaff, whoIn, type Entity, type Last, type StaffQuery, type Topic } from './staffUnderstand';
import { nearlySame, type Period } from './understand';

type AuthUser = NonNullable<Express.Request['user']>;
const TZ = 'Asia/Dubai';
const SHORT = 10, FULL = 200;
const NONE = '__none__';

/** Who may use the team's assistant. */
export function mayAsk(u: Pick<AuthUser, 'role' | 'jobRole' | 'jobRoles'>): boolean {
  if (u.role === 'ADMIN') return true;
  const roles = jobRolesOf(u);
  return u.role === 'TEAM' && (roles.includes('OPERATIONS_MANAGER') || roles.includes('ACCOUNT_MANAGER'));
}

const NEEDS: Partial<Record<Topic, Permission[]>> = {
  tasks: ['tasks.view'], workload: ['workload.view'], projects: ['projects.view'], campaigns: ['campaigns.view'], figures: ['reports.view'], invoices: ['invoices.view'], contracts: ['contracts.view'],
  expenses: ['expenses.view'], profit: ['profit.view'], clients: ['clients.view'], client: ['clients.view'], content: ['content.view'], notes: ['notes.internal'], onboarding: ['clients.view'],
};

const START: Record<'ar' | 'en', Array<[string, Permission?]>> = {
  ar: [['ملخص اليوم'], ['ما المهام المتأخرة؟', 'tasks.view'], ['من عليه ضغط شغل؟', 'workload.view'], ['من حاضر اليوم؟', 'attendance.view_all'], ['ما الذي ينتظر موافقة العملاء؟'], ['الليدز الجديدة هذا الأسبوع'], ['من لم يدفع بعد؟', 'invoices.view'], ['أداء العملاء هذا الشهر', 'reports.view']],
  en: [['Summary of today'], ['Which tasks are overdue?', 'tasks.view'], ['Who is overloaded?', 'workload.view'], ['Who is in today?', 'attendance.view_all'], ['What is waiting for client approval?'], ['New leads this week'], ['Who has not paid yet?', 'invoices.view'], ['Client results this month', 'reports.view']],
};
export const staffStarters = (scope: Scope, lang: 'ar' | 'en') => START[lang].filter(([, p]) => !p || scope.permissions.has(p)).map(([s]) => s).slice(0, 7);

const ROLE: Record<JobRole, [string, string, RegExp]> = {
  OPERATIONS_MANAGER: ['مدير العمليات', 'Operations manager', /اوبريش|عمليات|operation/], ACCOUNT_MANAGER: ['مدير حسابات العملاء', 'Account manager', /اك[ا]?ونت|حسابات|account/], WEB_DEVELOPER: ['مطور مواقع', 'Web developer', /مطور|ويب|develop/],
  DESIGNER: ['مصمم', 'Designer', /مصمم|ديزاين|تصميم|designer/], CONTENT_CREATOR: ['صانع محتوى', 'Content creator', /محتوي|كونتنت|content/], ACCOUNTANT: ['محاسب', 'Accountant', /محاسب|accountant/], VIDEO_EDITOR: ['مونتير فيديو', 'Video editor', /مونتير|فيديو|editor|video/], MEDIA_BUYER: ['ميديا باير', 'Media buyer', /ميديا|media/],
};
const STAGE: Record<string, [string, string]> = { NEW: ['جديد', 'New'], BOOKED: ['حجز اجتماعًا', 'Booked a meeting'], MET: ['تم الاجتماع', 'Met'], INVOICED: ['أُرسلت الفاتورة', 'Invoiced'], WON: ['دفع', 'Paid'], NO_REPLY: ['لا يرد', 'No reply'], NOT_FIT: ['غير مناسب', 'Not a fit'], DEFERRED: ['مؤجل', 'Deferred'] };
const CLIENT: Record<string, [string, string]> = { LEAD: ['عميل محتمل', 'Lead'], PROSPECT: ['مهتم', 'Prospect'], ONBOARDING: ['قيد التجهيز', 'Onboarding'], ACTIVE: ['نشط', 'Active'], PAUSED: ['متوقف', 'Paused'], CHURNED: ['انتهى التعاقد', 'Churned'], ARCHIVED: ['مؤرشف', 'Archived'] };
const EXPENSE: Record<string, [string, string]> = { SALARY: ['الرواتب', 'Salaries'], FREELANCER: ['مستقلون', 'Freelancers'], SOFTWARE: ['برامج وأدوات', 'Software'], AD_SPEND: ['إنفاق إعلاني', 'Ad spend'], RENT: ['إيجار ومكتب', 'Rent'], EQUIPMENT: ['معدات', 'Equipment'], MARKETING: ['تسويق الوكالة', 'Agency marketing'], TAX: ['ضرائب ورسوم', 'Taxes'], OTHER: ['أخرى', 'Other'] };
const PRESENCE: Record<string, [string, string]> = { WORKING: ['يعمل الآن', 'Working'], ON_BREAK: ['في استراحة', 'On break'], CHECKED_OUT: ['انصرف', 'Checked out'], NOT_CHECKED_IN: ['لم يسجّل حضوره', 'Not checked in'], ABSENT: ['غائب', 'Absent'], ON_LEAVE: ['إجازة', 'On leave'], DAY_OFF: ['يوم راحة', 'Day off'], HOLIDAY: ['عطلة', 'Holiday'] };
const LEAVE: Record<string, [string, string]> = { PENDING: ['بانتظار الرد', 'Pending'], APPROVED: ['مقبولة', 'Approved'], REJECTED: ['مرفوضة', 'Rejected'], CANCELLED: ['ملغاة', 'Cancelled'], VACATION: ['سنوية', 'Vacation'], SICK: ['مرضية', 'Sick'], PERSONAL: ['شخصية', 'Personal'], OTHER: ['أخرى', 'Other'] };
const ASK: Record<string, [string, string]> = { TASK_POSTPONE: ['تأجيل مهمة', 'Postpone a task'], SALARY_RAISE: ['زيادة راتب', 'Raise'], ADVANCE: ['سلفة', 'Advance'], EQUIPMENT: ['معدات', 'Equipment'], OTHER: ['أخرى', 'Other'] };
/** the client pages say "your approval": here it is the client's */
const STAFF_LABEL: Record<string, [string, string]> = { WAITING_CLIENT: ['بانتظار العميل', 'Waiting for the client'], CLIENT_APPROVAL: ['بانتظار موافقة العميل', 'Waiting for client approval'], PENDING_APPROVAL: ['بانتظار موافقة العميل', 'Waiting for client approval'], CHANGES_REQUESTED: ['العميل طلب تعديلًا', 'Changes requested'] };

const cut = (s: string, n = 80) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const sum = <T>(l: T[], f: (x: T) => number) => l.reduce((n, x) => n + f(x), 0);
const hours = (min: number) => num(min / 60, 1);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const plus = (d: string, n: number) => dayKey(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));

export interface StaffLast extends Last { pending?: boolean }

export async function staffAnswer(question: string, user: AuthUser, scope: Scope, last?: StaffLast | null, full = false): Promise<{ reply: Reply; query: StaffLast }> {
  const today = storeDay(new Date(), TZ);
  const [people, clients] = await Promise.all([
    prisma.user.findMany({ where: { role: { in: ['ADMIN', 'TEAM'] }, status: 'ACTIVE', email: { not: WEBSITE_USER_EMAIL } }, select: { id: true, name: true, jobRole: true, jobRoles: true, jobTitle: true, role: true }, orderBy: { name: 'asc' } }),
    prisma.client.findMany({ where: scope.role === 'ADMIN' ? {} : { id: { in: scope.fullClientIds } }, select: { id: true, companyName: true, name: true, status: true, accountManagerId: true } }),
  ]);
  const everyClient: Entity[] = clients.map((c) => ({ id: c.id, name: c.companyName, more: c.name, old: ['ARCHIVED', 'CHURNED'].includes(c.status) }));
  // an id sent back by the page only counts when this person may see it
  const before = last;
  if (last && before && ((before.clientId && !clients.some((c) => c.id === before.clientId)) || (before.personId && before.personId !== 'me' && !people.some((p) => p.id === before.personId)))) last = { ...last, clientId: null, personId: null };
  const ROWS = full ? FULL : SHORT; // a saved file holds the whole list
  let u: StaffQuery = understandStaff(question, today, people, everyClient, last);
  // "which one do you mean?" was just answered with a name
  if (last?.pending && (u.clientId || u.personId) && question.trim().split(/\s+/).length <= 8) u = { ...u, topic: last.topic !== 'unknown' ? last.topic : u.clientId ? 'client' : 'tasks', q: { ...last.q, language: u.q.language }, by: null, due: last.due };

  const q = u.q, lang = q.language, ar = lang === 'ar';
  const L = (a: string, e: string) => (ar ? a : e);
  const pick = (p: readonly [string, string] | undefined, or = '') => (p ? L(p[0], p[1]) : or);
  const has = (p: Permission) => scope.permissions.has(p);
  const admin = scope.role === 'ADMIN';
  const label = (g: keyof typeof LABEL, s: string) => pick(STAFF_LABEL[s] ?? (LABEL[g] as Record<string, readonly [string, string]>)[s], s);
  const date = (d: Date | null | undefined, year = false) => (d ? dateText(dayKey(d), lang, year || dayKey(d).slice(0, 4) !== today.slice(0, 4)) : '—');
  const clock = (d: Date) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ }).format(d);
  const aed = (n: number) => money(n, lang, 'AED');
  const me = u.personId === 'me' || u.personId === scope.userId;
  const pid = u.personId === 'me' ? scope.userId : u.personId;
  const person = pid ? people.find((p) => p.id === pid)?.name ?? '' : '';
  const client = u.clientId ? clients.find((c) => c.id === u.clientId)?.companyName ?? '' : '';
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const companyOf = new Map(clients.map((c) => [c.id, c.companyName]));
  // for these a colleague's name means the clients they manage ("Sara's invoices")
  const managed = !!pid && !u.clientId && ['approvals', 'campaigns', 'figures', 'invoices', 'contracts', 'expenses', 'profit', 'orders', 'notes', 'files', 'messages'].includes(u.topic);
  const forWho = client ? `${L(` لـ${client}`, ` for ${client}`)}${person && !me ? ` (${person})` : ''}` : managed ? L(` لعملاء ${person}`, ` for the clients of ${person}`) : person && !me ? L(` لـ${person}`, ` for ${person}`) : '';
  const starters = staffStarters(scope, lang);
  const suggest = (...more: Array<string | false>) => [...more.filter((x): x is string => !!x), ...starters.filter((s) => s !== question)].slice(0, 3);
  const reply = (text: Array<string | false | null | undefined>, more: Partial<Reply> = {}): Reply => ({ understood: true, language: lang, text: text.filter((x): x is string => !!x), suggestions: suggest(), ...more });
  const table = (head: string[], rows: string[][]) => (rows.length ? { table: { head, rows: rows.slice(0, ROWS) } } : {});
  const rest = (n: number) => (n > ROWS ? L(`هذه أول ${ROWS} من ${n}.`, `These are the first ${ROWS} of ${n}.`) : '');
  const to = (path: string, a: string, e: string) => ({ link: { to: path, label: L(a, e) } });
  const own = u.clientId ? { clientId: u.clientId } : managed ? { clientId: { in: clients.filter((c) => c.accountManagerId === pid).map((c) => c.id) } } : {};
  const single = q.period.from === q.period.to;
  const when = periodText(q.period, today, lang);
  const inWhen = single ? when : L(`في ${when}`, /^\d/.test(when) ? `from ${when}` : `in ${when}`);
  const span = (p: Period) => (p.from === p.to ? (p.from === plus(today, 1) ? L('غدًا', 'tomorrow') : periodText(p, today, lang)) : L(`من ${dateText(p.from, lang, false)} إلى ${dateText(p.to, lang, false)}`, `from ${dateText(p.from, lang, false)} to ${dateText(p.to, lang, false)}`));
  const refuse = () => reply([L('هذه البيانات غير متاحة لحسابك. يستطيع مسؤول النظام فتحها لك من صلاحيات المستخدم.', 'Your account cannot see this. An administrator can open it in your permissions.')]);
  const text = ` ${u.text} `;
  const say = (r: Reply) => ({ reply: r, query: { topic: u.topic, q, clientId: u.clientId, personId: u.personId, by: u.by, due: u.due } as StaffLast });

  // ── things that need no record ──
  const known = fact(question, lang);
  if (known) return say(reply(known.text));
  const place = where(u.text);
  if (place) {
    if ((place.admin && !admin) || (place.perm && !has(place.perm))) return say(refuse());
    return say(reply([L(`تجدها في صفحة «${place.ar}».`, `You will find it on the "${place.en}" page.`)], to(place.to, `افتح ${place.ar}`, `Open ${place.en}`)));
  }
  // "make a task for Sara": it reads, it never changes anything (a report is only reading)
  if (u.topic !== 'report' && !/ (ال)?(ريبورت|تقرير|ملخص|report|summary) /.test(text) && /^(ممكن |لو سمحت |please |can you )?(اعمل|اعملي|اعمللي|انشي|اضف|ضيف|ضيفي|احذف|امسح|عدل|غير|ابعت|ابعتي|ارسل|سجل|سجلي|اعتمد|وافق|create|add|make|delete|remove|send|update|change|assign|approve) /.test(u.text) && !/ (ايه|ايش|شو|وش|what)( |$)/.test(text)) {
    const at = PLACES.find((p) => p.re.test(u.text) && (!p.perm || has(p.perm)) && (!p.admin || admin));
    return say(reply([L(`أنا أقرأ البيانات وأجيب فقط، ولا أضيف أو أغيّر أو أرسل شيئًا.${at ? ` يمكنك عملها من صفحة «${at.ar}».` : ''}`, `I only read the data and answer. I do not add, change or send anything.${at ? ` You can do it on the "${at.en}" page.` : ''}`)], at ? to(at.to, `افتح ${at.ar}`, `Open ${at.en}`) : {}));
  }
  if (u.between.length) {
    const r = reply([L('يوجد أكثر من اسم مطابق. من تقصد؟', 'More than one name matches. Which one?')], { suggestions: u.between.map((e) => e.name) });
    return { reply: r, query: { ...say(r).query, pending: true } };
  }
  const needs = NEEDS[u.topic];
  if (needs && !needs.some(has)) return say(refuse());
  return say(await byTopic());

  async function byTopic(): Promise<Reply> {
    switch (u.topic) {
      case 'greeting': return reply([L(`أهلًا ${user.name.split(' ')[0]}! أنا OG Agent. اسألني عن العملاء أو المهام أو الفريق أو الأرقام.`, `Hello ${user.name.split(' ')[0]}! I am OG Agent. Ask me about clients, tasks, the team or the numbers.`)], { suggestions: starters.slice(0, 5) });
      case 'help': return reply([L('أنا OG Agent. أجيب من بيانات السيستم التي تسمح بها صلاحياتك.', 'I am OG Agent. I answer from the system data your permissions allow.'), L('اسألني عن المهام والمتأخر منها، وضغط الشغل، والحضور والإجازات، والعملاء والليدز والاجتماعات، والموافقات والطلبات والمشاريع، والصرف والمبيعات، والفواتير والعقود. اكتب بالعربي أو الإنجليزي أو الفرانكو، ويمكنك كتابة اسم عميل أو زميل أو مهمة.', 'Ask about tasks and what is late, workload, attendance and leave, clients, leads and meetings, approvals, requests and projects, spend and sales, invoices and contracts. Write in Arabic, English or Franco, and use the name of a client, a colleague or a task.')], { suggestions: starters });
      case 'thanks': return reply([L('على الرحب والسعة.', 'You are welcome.')]);
      case 'briefing': return briefing();
      case 'tasks': return tasks();
      case 'workload': return workload();
      case 'team': return team();
      case 'attendance': return attendance();
      case 'leave': return leave();
      case 'staffreq': return staffRequests();
      case 'approvals': return approvals();
      case 'requests': return requests();
      case 'projects': return projects();
      case 'campaigns': return campaigns();
      case 'figures': return u.clientId ? clientFigures() : allFigures();
      case 'invoices': return invoices();
      case 'contracts': return contracts();
      case 'expenses': return expenses();
      case 'profit': return profit();
      case 'clients': return clientList();
      case 'client': return clientCard();
      case 'leads': return leads();
      case 'meetings': return meetings();
      case 'complaints': return complaints();
      case 'time': return time();
      case 'content': return content();
      case 'orders': return orders();
      case 'messages': return messages();
      case 'notes': return notes();
      case 'files': return files();
      case 'news': return news();
      case 'work': return work();
      case 'report': return report();
      case 'onboarding': return onboarding();
      case 'services': return { ...(await answer({ ...q, kind: 'services' }, scope, NONE, today)), suggestions: suggest() };
      default: return (await byName()) ?? { ...reply([L('لم أفهم السؤال جيدًا، ولا أريد أن أعطيك معلومة خاطئة. أجيب من بيانات السيستم فقط، فجرّب أحد هذه الأسئلة أو اكتب اسم العميل أو المهمة.', 'I did not quite get that, and I do not want to tell you something wrong. I only answer from the system data: try one of these, or type the name of a client or a task.')], { suggestions: starters }), understood: false };
    }
  }

  // ───────────────────────── one thing by its name ─────────────────────────

  /** the words that may name a thing, without the people and clients already recognised */
  function about(): string[] {
    const used = [...(u.clientId ? everyClient.filter((c) => c.id === u.clientId) : []), ...people.filter((p) => p.id === u.personId)];
    return q.about.filter((w) => !used.length || !whoIn(w, used).length);
  }
  async function byName(strong = false): Promise<Reply | null> {
    const words = about();
    if (!words.length) return null;
    const seesLeads = mayAsk(user);
    const [tk, pr, ca, de, rq, le, co] = await Promise.all([
      has('tasks.view') ? prisma.task.findMany({ where: { AND: [taskWhere(scope), { archivedAt: null }, own] }, orderBy: { updatedAt: 'desc' }, take: 600, select: { id: true, title: true, status: true, dueDate: true, client: { select: { companyName: true } }, assignedTo: { select: { name: true } }, assignees: { select: { user: { select: { name: true } } } } } }) : [],
      has('projects.view') ? prisma.project.findMany({ where: { AND: [projectWhere(scope), own] }, take: 300, select: { id: true, name: true, status: true, dueDate: true, client: { select: { companyName: true } } } }) : [],
      has('campaigns.view') ? prisma.campaign.findMany({ where: { AND: [campaignWhere(scope), own] }, orderBy: { createdAt: 'desc' }, take: 300, select: { id: true, name: true, status: true, endDate: true, platform: true, client: { select: { companyName: true } } } }) : [],
      prisma.deliverable.findMany({ where: { AND: [deliverableWhere(scope), own] }, orderBy: { updatedAt: 'desc' }, take: 400, select: { id: true, name: true, status: true, submittedAt: true, client: { select: { companyName: true } } } }),
      prisma.request.findMany({ where: { AND: [requestWhere(scope), own] }, orderBy: { createdAt: 'desc' }, take: 300, select: { id: true, title: true, status: true, dueDate: true, client: { select: { companyName: true } }, assignedTo: { select: { name: true } } } }),
      seesLeads ? prisma.lead.findMany({ orderBy: { createdAt: 'desc' }, take: 300, select: { name: true, brand: true, phone: true, stage: true, createdAt: true, accountManagerId: true } }) : [],
      has('content.view') ? prisma.contentItem.findMany({ where: { AND: [contentWhere(scope), own] }, orderBy: { publishDate: 'desc' }, take: 300, select: { title: true, status: true, publishDate: true, client: { select: { companyName: true } } } }) : [],
    ]);
    interface Hit { words: string[]; name: string; row: string[]; to: string; line: string }
    const hit = (name: string, type: string, status: string, whose: string, d: string, path: string, extra = ''): Hit => ({ ...named(name), name, row: [name, type, status, whose, d], to: path, line: [`${type}: «${name}»`, whose, status, d !== '—' && d, extra].filter(Boolean).join(L('، ', ', ')) + '.' });
    const list: Hit[] = [
      ...tk.map((t) => hit(t.title, L('مهمة', 'Task'), label('task', t.status), t.client?.companyName ?? '', date(t.dueDate), '/tasks', [...new Set([t.assignedTo?.name, ...t.assignees.map((a) => a.user.name)].filter(Boolean))].join(' + '))),
      ...pr.map((p) => hit(p.name, L('مشروع', 'Project'), label('project', p.status), p.client.companyName, date(p.dueDate), `/projects/${p.id}`)),
      ...ca.map((c) => hit(c.name, L('حملة', 'Campaign'), label('campaign', c.status), c.client.companyName, date(c.endDate), `/campaigns/${c.id}`)),
      ...de.map((d) => hit(d.name, L('عمل', 'Deliverable'), label('deliverable', d.status), d.client.companyName, date(d.submittedAt), `/deliverables/${d.id}`)),
      ...rq.map((r) => hit(r.title, L('طلب', 'Request'), label('request', r.status), r.client.companyName, date(r.dueDate), `/requests/${r.id}`, r.assignedTo?.name)),
      ...le.map((l) => hit(`${l.name} (${l.brand})`, L('ليد', 'Lead'), pick(STAGE[l.stage]), l.accountManagerId ? nameOf.get(l.accountManagerId) ?? '' : L('بدون مسؤول', 'no owner'), date(l.createdAt), '/leads', l.phone)),
      ...co.map((c) => hit(c.title, L('محتوى', 'Content'), label('content', c.status), c.client.companyName, date(c.publishDate), '/content')),
    ];
    let hits = matchNames(words, list);
    if (strong) hits = hits.filter((h) => h.words.length && h.words.filter((w) => named(words.join(' ')).words.includes(w)).length >= Math.max(2, h.words.length * 0.6));
    if (!strong) hits = hits.filter((h) => words.filter((w) => h.words.some((x) => x === w || nearlySame(x, w))).length >= Math.ceil(words.length * 0.6));
    if (!hits.length || hits.length > 25) return null;
    if (hits.length === 1) return reply([hits[0].line], to(hits[0].to, 'افتح الصفحة', 'Open the page'));
    return reply([L(`وجدت ${hits.length} نتائج مطابقة:`, `I found ${hits.length} matches:`), rest(hits.length)], table([L('الاسم', 'Name'), L('النوع', 'Type'), L('الحالة', 'Status'), L('العميل / المسؤول', 'Client / owner'), L('التاريخ', 'Date')], hits.map((h) => h.row)));
  }

  // ───────────────────────── tasks and people ─────────────────────────

  async function tasks(): Promise<Reply> {
    if (!u.by && !u.personId && !q.state && !u.due && about().length) { const hit = await byName(true); if (hit) return hit; }
    const urgent = /عاجل|مستعجل|urgent|priority|اولويه/.test(text), review = /مراجعه|ريفيو|review/.test(text), blocked = /واقف|معلق|متعطل|blocked|on hold|stuck/.test(text), nobody = /(من غير|بدون|بلا|no|without) (مسوول|حد|اونر|owner|assignee)|unassigned|محدش/.test(text);
    const done = q.state === 'done' || /خلص|سلم|انجز|finish|completed|done/.test(text) && !/ما خلص|لسه|مخلص/.test(text);
    const late = q.state === 'late';
    const week: Period = { from: plus(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)), to: today };
    const p = q.periodGiven ? q.period : week;
    const due = !done && !late ? u.due : null;
    const whose: Prisma.TaskWhereInput = pid ? { OR: [{ assignedToId: pid }, { assignees: { some: { userId: pid } } }] } : {};
    const base: Prisma.TaskWhereInput = { AND: [taskWhere(scope), { archivedAt: null }, own, whose] };
    const filter: Prisma.TaskWhereInput = done ? { status: 'DONE', completedAt: within(p) } : { status: { in: review ? ['REVIEW'] : blocked ? ['BLOCKED'] : ACTIVE_TASK_STATUSES }, AND: [
      late ? pastDueWhere() : {}, due ? { dueDate: { gte: parseDateOnly(due.from), lte: endOfDayUtc(due.to) } } : {}, urgent ? { priority: { in: ['URGENT', 'HIGH'] } } : {}, nobody ? { assignedToId: null, assignees: { none: {} } } : {}] };
    const rows = await prisma.task.findMany({ where: { AND: [base, filter] }, orderBy: done ? { completedAt: 'desc' } : [{ dueDate: { sort: 'asc', nulls: 'last' } }], take: 3000, select: { title: true, units: true, status: true, dueDate: true, completedAt: true, clientId: true, client: { select: { companyName: true } }, assignedToId: true, assignees: { select: { userId: true } } } });
    const owners = (t: (typeof rows)[number]) => [...new Set([t.assignedToId, ...t.assignees.map((a) => a.userId)].filter((x): x is string => !!x))];
    const kind = done ? L(`المهام المنجزة ${p === week ? 'هذا الأسبوع' : single ? when : `في ${when}`}`, `Tasks finished ${p === week ? 'this week' : inWhen}`)
      : late ? L('المهام المتأخرة', 'Overdue tasks') : review ? L('المهام قيد المراجعة', 'Tasks in review') : blocked ? L('المهام المعلّقة', 'Tasks on hold') : nobody ? L('المهام بدون مسؤول', 'Tasks without an owner') : urgent ? L('المهام العاجلة والمهمة', 'Urgent and high-priority tasks')
        : due ? L(`المهام المطلوبة ${span(due)}`, `Tasks due ${span(due)}`) : L('المهام المفتوحة', 'Open tasks');
    const link = to(me ? '/my-tasks' : '/tasks', 'افتح المهام', 'Open tasks');
    const title = `${kind}${me ? L(' عندك', ' of yours') : forWho}: ${sumPieces(rows)}.`;
    // a day with nothing due can still have late work behind it
    const overdue = !late && !done && !review && !blocked && !nobody ? await countPieces({ AND: [base, { status: { in: ACTIVE_TASK_STATUSES } }, pastDueWhere()] }) : 0;
    const lateLine = overdue ? L(`المتأخر منها حتى الآن: ${overdue}.`, `Overdue right now: ${overdue}.`) : '';
    if (!rows.length) return reply([title, lateLine], { ...link, suggestions: suggest(overdue > 0 && L(me ? 'مهامي المتأخرة' : 'المهام المتأخرة', me ? 'My overdue tasks' : 'Overdue tasks')) });
    if (u.by && !u.personId) {
      const count = new Map<string, number>();
      for (const t of rows) for (const k of u.by === 'person' ? owners(t).length ? owners(t) : [''] : [t.clientId ?? '']) count.set(k, (count.get(k) ?? 0) + piecesOf(t));
      const few = q.worst || /اقل|least|fewest/.test(text);
      const list = [...count].map(([id, n]) => ({ name: id ? (u.by === 'person' ? nameOf.get(id) : companyOf.get(id)) ?? L('غير ظاهر', 'Hidden') : u.by === 'person' ? L('بدون مسؤول', 'No owner') : L('بدون عميل', 'No client'), id, n })).sort((a, b) => (few ? a.n - b.n : b.n - a.n));
      const first = list.find((x) => x.id) ?? list[0];
      return reply([title, L(`${few ? 'الأقل' : 'الأكثر'}: ${first.name} (${first.n}).`, `${few ? 'Fewest' : 'Most'}: ${first.name} (${first.n}).`)], { ...table([u.by === 'person' ? L('الاسم', 'Name') : L('العميل', 'Client'), L('عدد المهام', 'Tasks')], list.map((x) => [x.name, String(x.n)])), ...link });
    }
    return reply([title, due && lateLine, rest(rows.length)], { ...table([L('المهمة', 'Task'), done ? L('انتهت', 'Finished') : L('الموعد', 'Due'), ...(person ? [] : [L('المسؤول', 'Owner')]), ...(client ? [] : [L('العميل', 'Client')]), ...(done ? [] : [L('الحالة', 'Status')])],
      rows.map((t) => [`${cut(t.title, 60)}${piecesOf(t) > 1 ? ` ×${piecesOf(t)}` : ''}`, date(done ? t.completedAt : t.dueDate), ...(person ? [] : [owners(t).map((o) => nameOf.get(o) ?? '').filter(Boolean).join(' + ') || '—']), ...(client ? [] : [t.client?.companyName ?? '—']), ...(done ? [] : [label('task', t.status)])])), ...link, suggestions: suggest(!late && overdue > 0 && L(me ? 'مهامي المتأخرة' : 'المهام المتأخرة', me ? 'My overdue tasks' : 'Overdue tasks'), !person && L('المهام المتأخرة لكل موظف', 'Overdue tasks per person')) });
  }

  async function workload(): Promise<Reply> {
    const members = (await visibleMembers(scope)).filter((m) => m.role === 'TEAM' && nameOf.has(m.id) && (!pid || m.id === pid));
    const rows = await prisma.task.findMany({ where: { AND: [taskWhere(scope), { archivedAt: null, status: { in: ACTIVE_TASK_STATUSES } }, own] }, take: 5000, select: { id: true, units: true, dueDate: true, estimatedHours: true, assignedToId: true, assignees: { select: { userId: true } } } });
    const lateIds = new Set((await prisma.task.findMany({ where: { AND: [{ id: { in: rows.map((r) => r.id) } }, pastDueWhere()] }, select: { id: true } })).map((t) => t.id));
    const soon = plus(today, 7);
    const list = members.map((m) => {
      const mine = rows.filter((t) => t.assignedToId === m.id || t.assignees.some((a) => a.userId === m.id));
      return { name: m.name, open: sumPieces(mine), late: sumPieces(mine.filter((t) => lateIds.has(t.id))), week: sumPieces(mine.filter((t) => t.dueDate && dayKey(t.dueDate) >= today && dayKey(t.dueDate) <= soon)) };
    });
    if (!list.length) return reply([L('لا يوجد أعضاء فريق ظاهرون لك هنا.', 'There are no team members you can see here.')]);
    const free = /فاضي|(is|are) free|وقت|اقل|اديله|ياخد|capacity|more work|least/.test(text);
    const load = (x: (typeof list)[number]) => x.late * 2 + x.week * 1.5 + x.open;
    list.sort((a, b) => (free ? load(a) - load(b) : load(b) - load(a)));
    const line = pid ? L(`${list[0].name}: المهام المفتوحة ${list[0].open}، المتأخر منها ${list[0].late}، والمطلوب خلال 7 أيام ${list[0].week}.`, `${list[0].name}: ${list[0].open} open tasks, ${list[0].late} overdue and ${list[0].week} due in 7 days.`)
      : free ? L(`الأخف حملًا الآن: ${list[0].name}، والمهام المفتوحة ${list[0].open}.`, `The lightest load now: ${list[0].name}, with ${list[0].open} open tasks.`) : L(`الأكثر ضغطًا الآن: ${list[0].name}، والمهام المفتوحة ${list[0].open}، المتأخر منها ${list[0].late}.`, `The heaviest load now: ${list[0].name}, with ${list[0].open} open tasks, ${list[0].late} overdue.`);
    return reply([line, !pid && L('الترتيب حسب عدد المهام ومواعيدها، وليس حجم كل مهمة.', 'Ordered by the number of tasks and their dates, not by how big each one is.')], { ...(pid ? {} : table([L('الاسم', 'Name'), L('مفتوحة', 'Open'), L('متأخرة', 'Overdue'), L('خلال 7 أيام', 'Next 7 days')], list.map((x) => [x.name, String(x.open), String(x.late), String(x.week)]))), ...to('/workload', 'افتح ضغط العمل', 'Open workload') });
  }

  async function team(): Promise<Reply> {
    const roles = (Object.keys(ROLE) as JobRole[]).filter((r) => ROLE[r][2].test(text));
    const list = people.filter((p) => (pid ? p.id === pid : !roles.length || jobRolesOf(p).some((r) => roles.includes(r))) && (pid || p.role === 'TEAM'));
    const job = (p: (typeof people)[number]) => jobRolesOf(p).map((r) => pick([ROLE[r][0], ROLE[r][1]])).join(' + ') || p.jobTitle || (p.role === 'ADMIN' ? L('مسؤول النظام', 'Administrator') : '—');
    if (!list.length) return reply([L('لا يوجد أحد بهذه الوظيفة في الفريق.', 'Nobody on the team has that role.')]);
    if (pid) return reply([`${list[0].name}: ${job(list[0])}.`], { suggestions: suggest(L(`مهام ${list[0].name}`, `Tasks of ${list[0].name}`)) });
    return reply([L(`العدد: ${list.length}.`, `There are ${list.length}.`), rest(list.length)], table([L('الاسم', 'Name'), L('الوظيفة', 'Role')], list.map((p) => [p.name, job(p)])));
  }

  async function attendance(): Promise<Reply> {
    const all = has('attendance.view_all') || has('attendance.manage');
    if (!all && ((u.personId && !me) || (!u.personId && !/(^| )(انا|حضوري|my|i) /.test(text)))) return refuse();
    const who = all ? pid : scope.userId;
    const link = to('/attendance', 'افتح الحضور', 'Open attendance');
    const now = new Date();
    const book = await loadSchedules();
    const thisDay = todayKeyFor(book.def, now);
    const everyDay = q.periodGiven && !single || /كام مره|كم مره|مرات|بيتاخر|how (often|many times)/.test(text);
    if (!everyDay) {
      const key = q.periodGiven ? q.period.from : thisDay;
      const board = (await dayBoard(key, book, now, who ?? undefined, !!who)).filter((r) => r.user && nameOf.has(r.userId));
      const state = (r: (typeof board)[number]) => pick(PRESENCE[r.presence], r.presence);
      const inAt = (r: (typeof board)[number]) => (r.checkInAt ? clock(new Date(r.checkInAt)) : '—');
      if (who) { const r = board[0]; return r ? reply([L(`${nameOf.get(who)}: ${state(r)}${r.checkInAt ? `، وسجّل الدخول ${inAt(r)}` : ''}${r.lateMinutes ? `، والتأخير ${r.lateMinutes} دقيقة` : ''}.`, `${nameOf.get(who)}: ${state(r)}${r.checkInAt ? `, checked in at ${inAt(r)}` : ''}${r.lateMinutes ? `, ${r.lateMinutes} minutes late` : ''}.`)], link) : reply([L('لا يوجد سجل حضور لهذا اليوم.', 'There is no attendance record for that day.')], link); }
      const came = board.filter((r) => r.checkInAt), off = board.filter((r) => ['ON_LEAVE', 'DAY_OFF', 'HOLIDAY'].includes(r.presence)), missing = board.filter((r) => !r.checkInAt && !off.includes(r)), late = came.filter((r) => r.lateMinutes > 0);
      const wantLate = /اتاخر|متاخر|تاخير|late/.test(text), wantMissing = /غايب|غياب|مجاش|مجوش|absent|لسه|ما حضر|not in/.test(text), wantHome = /بيت|home|remote/.test(text);
      const list = wantLate ? late : wantMissing ? missing : wantHome ? came.filter((r) => r.remote) : came;
      const dayName = key === thisDay ? L('اليوم', 'today') : dateText(key, lang, false);
      const lead = wantLate ? L(`المتأخرون ${dayName}: ${late.length}.`, `Late ${dayName}: ${late.length}.`) : wantMissing ? L(`لم يسجّلوا حضورهم ${dayName}: ${missing.length}.`, `No check-in ${dayName}: ${missing.length}.`) : wantHome ? L(`يعملون من المنزل ${dayName}: ${list.length}.`, `Working from home ${dayName}: ${list.length}.`) : board.length === off.length ? L(`لا يوجد أحد مطلوب منه الحضور ${dayName}.`, `Nobody is due in ${dayName}.`) : L(`سجّل الحضور ${dayName} ${came.length} من ${board.length - off.length}.`, `${came.length} of ${board.length - off.length} checked in ${dayName}.`);
      const more = !wantLate && !wantMissing && !wantHome ? [late.length > 0 && L(`المتأخرون: ${late.length}.`, `Late: ${late.length}.`), missing.length > 0 && L(`لم يسجّلوا بعد: ${missing.map((r) => r.user!.name).slice(0, 8).join('، ')}.`, `Not in yet: ${missing.map((r) => r.user!.name).slice(0, 8).join(', ')}.`), off.length > 0 && L(`إجازة أو راحة: ${off.map((r) => r.user!.name).slice(0, 8).join('، ')}.`, `On leave or off: ${off.map((r) => r.user!.name).slice(0, 8).join(', ')}.`)] : [];
      return reply([lead, ...more, rest(list.length)], { ...table([L('الاسم', 'Name'), L('الدخول', 'In'), L('التأخير', 'Late'), L('الحالة', 'State')], list.map((r) => [r.user!.name, inAt(r), r.lateMinutes ? L(`${r.lateMinutes} د`, `${r.lateMinutes} min`) : '—', state(r)])), ...link });
    }
    const g = await prisma.attendance.findMany({ where: { date: within(q.period), userId: who ?? { in: people.map((p) => p.id) } }, select: { userId: true, status: true, lateMinutes: true, workedMinutes: true, checkInAt: true } });
    if (!g.length) return reply([L(`لا يوجد حضور مسجل ${inWhen}.`, `No attendance is recorded ${inWhen}.`)], link);
    const per = [...new Set(g.map((r) => r.userId))].map((id) => { const r = g.filter((x) => x.userId === id); return { name: nameOf.get(id) ?? '', days: r.filter((x) => x.checkInAt).length, late: r.filter((x) => x.lateMinutes > 0).length, absent: r.filter((x) => x.status === 'ABSENT').length, worked: sum(r, (x) => x.workedMinutes) }; });
    const byLate = /تاخ|تاخير|اتاخر|بيتاخر|late/.test(text), byAbsent = /غياب|غايب|absent/.test(text);
    per.sort((a, b) => (byAbsent ? b.absent - a.absent : byLate ? b.late - a.late : b.days - a.days));
    const f = per[0];
    return reply([who ? L(`${f.name} ${inWhen}: أيام الحضور ${f.days}، والتأخير ${f.late}، والغياب ${f.absent}.`, `${f.name} ${inWhen}: in on ${f.days} days, late ${f.late} times, absent ${f.absent}.`)
      : byAbsent ? L(`الأكثر غيابًا ${inWhen}: ${f.name} (${f.absent}).`, `Most absences ${inWhen}: ${f.name} (${f.absent}).`) : byLate ? L(`الأكثر تأخرًا ${inWhen}: ${f.name} (عدد المرات: ${f.late}).`, `Late most often ${inWhen}: ${f.name} (${f.late} times).`) : L(`حضور الفريق ${inWhen}:`, `Team attendance ${inWhen}:`)],
    { ...table([L('الاسم', 'Name'), L('أيام الحضور', 'Days in'), L('تأخير', 'Late'), L('غياب', 'Absent'), L('ساعات', 'Hours')], per.map((x) => [x.name, String(x.days), String(x.late), String(x.absent), hours(x.worked)])), ...link });
  }

  async function leave(): Promise<Reply> {
    const all = has('leave.approve') || has('attendance.view_all');
    if (!all && u.personId && !me) return refuse();
    const mine = !all || me;
    const waiting = /مستني|بانتظار|معلق|محتاج|pending|waiting|طلبات/.test(text) && !u.due;
    const w = u.due ?? (q.periodGiven ? q.period : null);
    const rows = await prisma.leaveRequest.findMany({ where: { ...(mine ? { userId: scope.userId } : pid ? { userId: pid } : {}), ...(w ? { startDate: { lte: endOfDayUtc(w.to) }, endDate: { gte: parseDateOnly(w.from) }, status: { in: ['PENDING', 'APPROVED'] } } : waiting ? { status: 'PENDING' } : mine || pid ? {} : { endDate: { gte: parseDateOnly(today) }, status: { in: ['PENDING', 'APPROVED'] } }) }, orderBy: { startDate: mine || pid ? 'desc' : 'asc' }, take: 100, select: { userId: true, type: true, startDate: true, endDate: true, status: true } });
    const link = to('/attendance', 'افتح الإجازات', 'Open leave');
    const what = `${mine ? L('إجازاتك', 'Your leave') : waiting && !w ? L('طلبات الإجازة بانتظار الرد', 'Leave requests waiting for an answer') : w ? L('الإجازات', 'Leave') : L('الإجازات الحالية والقادمة', 'Current and coming leave')}${person && !me ? L(` لـ${person}`, ` of ${person}`) : ''}${w ? ` ${span(w)}` : ''}`;
    return reply([`${what}: ${rows.length}.`], { ...table([...(mine ? [] : [L('الاسم', 'Name')]), L('النوع', 'Type'), L('من', 'From'), L('إلى', 'To'), L('الحالة', 'Status')], rows.map((r) => [...(mine ? [] : [nameOf.get(r.userId) ?? '—']), pick(LEAVE[r.type]), date(r.startDate), date(r.endDate), pick(LEAVE[r.status])])), ...link });
  }

  async function staffRequests(): Promise<Reply> {
    const rows = await prisma.staffRequest.findMany({ where: { ...(admin && !me ? { status: 'PENDING' as const } : { requesterId: scope.userId }) }, orderBy: { createdAt: 'desc' }, take: 50, select: { type: true, status: true, requesterId: true, requestedDate: true, createdAt: true } });
    const all = admin && !me;
    return reply([all ? L(`طلبات الموظفين بانتظار الرد: ${rows.length}.`, `Staff requests waiting for an answer: ${rows.length}.`) : L(`طلباتك المسجلة: ${rows.length}.`, `Your requests: ${rows.length}.`), !admin && L('طلبات الزملاء تظهر لك في الصفحة إذا كانت مراجعتها عليك.', 'Requests of colleagues show on the page when they are yours to review.')], { ...table([...(all ? [L('الاسم', 'Name')] : []), L('النوع', 'Type'), L('أُرسل', 'Sent'), L('الحالة', 'Status')], rows.map((r) => [...(all ? [nameOf.get(r.requesterId) ?? '—'] : []), pick(ASK[r.type]), date(r.createdAt), pick(LEAVE[r.status])])), ...to('/my-requests', 'افتح الطلبات', 'Open requests') });
  }

  async function time(): Promise<Reply> {
    if (!has('time.view_all') && u.personId && !me) return refuse();
    const p = q.periodGiven ? q.period : { from: plus(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)), to: today };
    const w = q.periodGiven ? inWhen : L('هذا الأسبوع', 'this week');
    const onlyMine = !has('time.view_all') || me;
    const rows = await prisma.timeEntry.findMany({ where: { AND: [timeEntryWhere(scope), own, { startedAt: within(p), endedAt: { not: null } }, onlyMine ? { userId: scope.userId } : pid ? { userId: pid } : {}] }, select: { userId: true, clientId: true, durationSec: true }, take: 20_000 });
    const link = to('/time', 'افتح الوقت', 'Open time');
    const total = sum(rows, (r) => r.durationSec) / 60;
    const who = onlyMine ? L('ساعاتك المسجلة', 'Your tracked hours') : L('الساعات المسجلة', 'Tracked hours');
    if (!rows.length) return reply([L(`لا توجد ساعات مسجلة${forWho} ${w}.`, `No hours are tracked${forWho} ${w}.`)], link);
    const byClient = u.by === 'client' || onlyMine || (!!pid && !u.clientId);
    const g = new Map<string, number>();
    for (const r of rows) { const k = (byClient ? r.clientId : r.userId) ?? ''; g.set(k, (g.get(k) ?? 0) + r.durationSec / 60); }
    const list = [...g].map(([id, m]) => ({ name: (byClient ? companyOf.get(id) : nameOf.get(id)) ?? L('بدون عميل', 'No client'), m })).sort((a, b) => b.m - a.m);
    return reply([`${who}${forWho} ${w}: ${hours(total)}.`, rest(list.length)], { ...(list.length > 1 ? table([byClient ? L('العميل', 'Client') : L('الاسم', 'Name'), L('الساعات', 'Hours')], list.map((x) => [x.name, hours(x.m)])) : {}), ...link });
  }

  // ───────────────────────── client work ─────────────────────────

  function groupByClient<T extends { client: { companyName: string } | null }>(rows: T[]): string[][] {
    const g = new Map<string, number>();
    for (const r of rows) { const k = r.client?.companyName ?? '—'; g.set(k, (g.get(k) ?? 0) + 1); }
    return [...g].sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, String(n)]);
  }

  async function approvals(): Promise<Reply> {
    const changes = /تعديل|changes|revision/.test(text);
    const rows = await prisma.deliverable.findMany({ where: { AND: [deliverableWhere(scope), own, { status: changes ? 'CHANGES_REQUESTED' : 'PENDING_APPROVAL' }] }, orderBy: { submittedAt: 'asc' }, take: 500, select: { name: true, type: true, submittedAt: true, clientComment: true, client: { select: { companyName: true } } } });
    const link = to('/approvals', 'افتح الموافقات', 'Open approvals');
    const title = `${changes ? L('أعمال طلب العملاء تعديلها', 'Work clients asked to change') : L('أعمال بانتظار موافقة العملاء', 'Work waiting for client approval')}${forWho}: ${rows.length}.`;
    if (u.by === 'client' && rows.length) return reply([title], { ...table([L('العميل', 'Client'), L('العدد', 'Count')], groupByClient(rows)), ...link });
    const old = rows[0]?.submittedAt ? daysBetween(dayKey(rows[0].submittedAt), today) : 0;
    return reply([title, !changes && old > 1 && L(`الأقدم: «${rows[0].name}» (${rows[0].client.companyName})، منذ ${date(rows[0].submittedAt)}.`, `The oldest: "${rows[0].name}" (${rows[0].client.companyName}), ${old} days ago.`), rest(rows.length)], { ...table([L('العمل', 'Item'), L('العميل', 'Client'), changes ? L('الملاحظة', 'Note') : L('أُرسل', 'Sent')], rows.map((r) => [cut(r.name, 50), r.client.companyName, changes ? cut(r.clientComment ?? '—', 60) : date(r.submittedAt)])), ...link, suggestions: suggest(!changes && L('تعديلات طلبها العملاء', 'Changes clients asked for')) });
  }

  async function requests(): Promise<Reply> {
    const late = q.state === 'late', done = q.state === 'done', fresh = /جديد|جديده|new/.test(text), nobody = /محدش|من غير|بدون|unassigned|no owner/.test(text);
    const rows = await prisma.request.findMany({ where: { AND: [requestWhere(scope), own, pid ? { assignedToId: pid } : {}, { status: done ? 'COMPLETED' : fresh && !q.periodGiven ? 'NEW' : { in: OPEN_REQUEST_STATUSES } }, late ? { dueDate: { lt: parseDateOnly(today) } } : {}, nobody ? { assignedToId: null } : {}, q.periodGiven ? (done ? { completedAt: within(q.period) } : { createdAt: within(q.period) }) : {}] }, orderBy: { createdAt: 'desc' }, take: 1000, select: { title: true, status: true, createdAt: true, dueDate: true, client: { select: { companyName: true } }, assignedTo: { select: { name: true } } } });
    const link = to('/requests', 'افتح الطلبات', 'Open requests');
    const kind = late ? L('طلبات العملاء المتأخرة', 'Late client requests') : done ? L('طلبات العملاء المكتملة', 'Completed client requests') : fresh ? L('طلبات العملاء الجديدة', 'New client requests') : nobody ? L('طلبات بدون مسؤول', 'Requests without an owner') : L('طلبات العملاء المفتوحة', 'Open client requests');
    const title = `${kind}${forWho}${q.periodGiven ? ` ${inWhen}` : ''}: ${rows.length}.`;
    if (u.by === 'client' && rows.length) return reply([title], { ...table([L('العميل', 'Client'), L('العدد', 'Count')], groupByClient(rows)), ...link });
    return reply([title, rest(rows.length)], { ...table([L('الطلب', 'Request'), L('العميل', 'Client'), L('المسؤول', 'Owner'), L('الموعد', 'Due'), L('الحالة', 'Status')], rows.map((r) => [cut(r.title, 50), r.client.companyName, r.assignedTo?.name ?? '—', date(r.dueDate), label('request', r.status)])), ...link });
  }

  async function projects(): Promise<Reply> {
    const late = q.state === 'late', done = q.state === 'done';
    if (!late && !done && !u.clientId && about().length) { const hit = await byName(true); if (hit) return hit; }
    const rows = await prisma.project.findMany({ where: { AND: [projectWhere(scope), own, pid ? { projectManagerId: pid } : {}, done ? { status: 'COMPLETED', ...(q.periodGiven ? { completedAt: within(q.period) } : {}) } : { status: { in: ACTIVE_PROJECT_STATUSES } }, late ? { dueDate: { lt: parseDateOnly(today) } } : u.due ? { dueDate: { gte: parseDateOnly(u.due.from), lte: endOfDayUtc(u.due.to) } } : {}] }, orderBy: { dueDate: { sort: 'asc', nulls: 'last' } }, take: 200, select: { id: true, name: true, status: true, dueDate: true, client: { select: { companyName: true } } } });
    const stats = await loadProjectStats(rows.slice(0, ROWS).map((r) => r.id));
    return reply([`${late ? L('المشاريع المتأخرة', 'Late projects') : done ? L('المشاريع المكتملة', 'Completed projects') : L('المشاريع الجارية', 'Active projects')}${forWho}: ${rows.length}.`, rest(rows.length)], { ...table([L('المشروع', 'Project'), L('العميل', 'Client'), L('الإنجاز', 'Progress'), L('الموعد', 'Due'), L('الحالة', 'Status')], rows.slice(0, ROWS).map((r) => [r.name, r.client.companyName, `${progressOf(stats.get(r.id)!, r.status)}%`, date(r.dueDate), label('project', r.status)])), ...to('/projects', 'افتح المشاريع', 'Open projects') });
  }

  async function campaigns(): Promise<Reply> {
    const paused = /واقف|متوقف|paused|stopped/.test(text), ended = /خلصت|انتهت|ended|completed/.test(text), ending = !!u.due || /هتخلص|بتخلص|هتنتهي|ending/.test(text);
    const until = u.due?.to ?? plus(today, 14);
    const rows = await prisma.campaign.findMany({ where: { AND: [campaignWhere(scope), own, q.platform ? { platform: q.platform } : {}, { status: paused ? 'PAUSED' : ended ? 'COMPLETED' : 'RUNNING' }, ending ? { endDate: { gte: parseDateOnly(u.due?.from ?? today), lte: endOfDayUtc(until) } } : {}] }, orderBy: [{ endDate: { sort: 'asc', nulls: 'last' } }], take: 500, select: { name: true, platform: true, endDate: true, budget: true, client: { select: { companyName: true } } } });
    const title = `${ending ? L(`حملات تنتهي حتى ${dateText(until, lang, false)}`, `Campaigns ending by ${dateText(until, lang, false)}`) : paused ? L('الحملات المتوقفة', 'Paused campaigns') : ended ? L('الحملات المنتهية', 'Ended campaigns') : L('الحملات الشغالة', 'Running campaigns')}${q.platform ? L(` على ${PLATFORM.ar[q.platform]}`, ` on ${PLATFORM.en[q.platform]}`) : ''}${forWho}: ${rows.length}.`;
    const link = to('/campaigns', 'افتح الحملات', 'Open campaigns');
    if (u.by === 'client' && rows.length) return reply([title], { ...table([L('العميل', 'Client'), L('العدد', 'Count')], groupByClient(rows)), ...link });
    return reply([title, rest(rows.length)], { ...table([L('الحملة', 'Campaign'), L('العميل', 'Client'), L('المنصة', 'Platform'), L('الميزانية', 'Budget'), L('تنتهي', 'Ends')], rows.map((r) => [cut(r.name, 50), r.client.companyName, PLATFORM[lang][r.platform], r.budget ? num(r.budget) : '—', date(r.endDate)])), ...link, suggestions: suggest(has('reports.view') && L('أفضل حملة هذا الشهر', 'Best campaign this month')) });
  }

  async function content(): Promise<Reply> {
    const w = u.due ?? (q.periodGiven ? q.period : { from: today, to: plus(today, 6) });
    const late = q.state === 'late';
    const rows = await prisma.contentItem.findMany({ where: { AND: [contentWhere(scope), own, pid ? { assignedToId: pid } : {}, late ? { publishDate: { lt: parseDateOnly(today) }, status: { notIn: ['PUBLISHED', 'REJECTED'] } } : { publishDate: { gte: parseDateOnly(w.from), lte: endOfDayUtc(w.to) }, status: { not: 'REJECTED' } }] }, orderBy: { publishDate: 'asc' }, take: 500, select: { title: true, contentType: true, status: true, publishDate: true, client: { select: { companyName: true } } } });
    return reply([`${late ? L('محتوى فات موعده ولم يُنشر', 'Content past its date and not published') : L(`المحتوى ${span(w)}`, `Content ${span(w)}`)}${forWho}: ${rows.length}.`, rest(rows.length)], { ...table([L('المحتوى', 'Content'), L('العميل', 'Client'), L('النوع', 'Type'), L('النشر', 'Publish'), L('الحالة', 'Status')], rows.map((r) => [cut(r.title, 50), r.client.companyName, TYPE[lang][r.contentType] ?? r.contentType, date(r.publishDate), label('content', r.status)])), ...to('/content', 'افتح المحتوى', 'Open content') });
  }

  async function work(): Promise<Reply> {
    const p = q.periodGiven ? q.period : { from: plus(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)), to: today };
    const types = [/فيديو|video/.test(text) && ['VIDEO', 'REEL'], /ريل|reel/.test(text) && ['REEL'], /تصميم|تصاميم|design/.test(text) && ['DESIGN', 'BANNER']].flatMap((x) => (x ? x : [])) as Prisma.EnumDeliverableTypeFilter['in'];
    const latest = q.state === 'last' && !q.periodGiven;
    const rows = await prisma.deliverable.findMany({ where: { AND: [deliverableWhere(scope), own, pid ? { createdById: pid } : {}, { submittedAt: latest ? { not: null } : within(p) }, Array.isArray(types) && types.length ? { type: { in: types } } : {}] }, orderBy: { submittedAt: 'desc' }, take: latest ? 5 : 1000, select: { name: true, type: true, submittedAt: true, status: true, client: { select: { companyName: true } } } });
    return reply([latest ? L('آخر ما أُرسل للعملاء:', 'The latest sent to clients:') : L(`ما أُرسل للعملاء${forWho} ${q.periodGiven ? inWhen : 'هذا الأسبوع'}: ${rows.length}.`, `Sent to clients${forWho} ${q.periodGiven ? inWhen : 'this week'}: ${rows.length}.`), rest(rows.length)], { ...(u.by === 'client' ? table([L('العميل', 'Client'), L('العدد', 'Count')], groupByClient(rows)) : table([L('العمل', 'Item'), L('العميل', 'Client'), L('النوع', 'Type'), L('أُرسل', 'Sent'), L('الحالة', 'Status')], rows.map((r) => [cut(r.name, 50), r.client.companyName, TYPE[lang][r.type] ?? r.type, date(r.submittedAt), label('deliverable', r.status)]))), ...to('/deliverables', 'افتح الأعمال', 'Open deliverables') });
  }

  /** What was done in a period: for one client the list itself, for everyone a line for each client. */
  async function report(): Promise<Reply> {
    // a client this person does not see (or a misspelt name): say so instead of reporting on everyone
    const stranger = !u.clientId && !u.between.length ? strangerIn(u.text) : null;
    if (stranger) return reply([L(`لم أجد «${stranger}» بين العملاء المتاحين لك. تأكد من الاسم، أو اطلب التقرير بدون اسم ليشمل كل عملائك.`, `I did not find "${stranger}" among the clients you can see. Check the name, or ask without a name to cover all your clients.`)], { suggestions: clients.filter((c) => c.status === 'ACTIVE').slice(0, 4).map((c) => L(`تقرير ${c.companyName} هذا الشهر`, `${c.companyName} report this month`)) });
    const p: Period = q.periodGiven ? q.period : { from: `${today.slice(0, 8)}01`, to: today };
    const title = q.periodGiven ? inWhen : L('هذا الشهر', 'this month');
    const whose = { client: { select: { companyName: true } } } as const;
    const open: Prisma.TaskWhereInput = { AND: [taskWhere(scope), own, { archivedAt: null, status: { in: ACTIVE_TASK_STATUSES } }] };
    const [tk, de, co, rq, openTasks, late, ads] = await Promise.all([
      has('tasks.view') ? prisma.task.findMany({ where: { AND: [taskWhere(scope), own, { archivedAt: null, status: 'DONE', completedAt: within(p) }] }, orderBy: { completedAt: 'desc' }, take: 3000, select: { title: true, units: true, completedAt: true, assignedTo: { select: { name: true } }, ...whose } }) : [],
      prisma.deliverable.findMany({ where: { AND: [deliverableWhere(scope), own, { submittedAt: within(p) }] }, orderBy: { submittedAt: 'desc' }, take: 1000, select: { name: true, submittedAt: true, createdBy: { select: { name: true } }, ...whose } }),
      has('content.view') ? prisma.contentItem.findMany({ where: { AND: [contentWhere(scope), own, { status: 'PUBLISHED', publishDate: { gte: parseDateOnly(p.from), lte: endOfDayUtc(p.to) } }] }, orderBy: { publishDate: 'desc' }, take: 1000, select: { title: true, publishDate: true, ...whose } }) : [],
      prisma.request.findMany({ where: { AND: [requestWhere(scope), own, { status: 'COMPLETED', completedAt: within(p) }] }, orderBy: { completedAt: 'desc' }, take: 1000, select: { title: true, completedAt: true, assignedTo: { select: { name: true } }, ...whose } }),
      has('tasks.view') ? countPieces(open) : 0, has('tasks.view') ? countPieces({ AND: [open, pastDueWhere()] }) : 0,
      u.clientId && has('reports.view') ? prisma.report.aggregate({ where: { AND: [reportWhere(scope), own, { date: within(p) }] }, _sum: { spend: true, conversionValue: true, conversions: true } }) : null,
    ]);
    const done = [
      ...de.map((x) => ({ type: L('عمل أُرسل', 'Sent work'), name: x.name, at: x.submittedAt, by: x.createdBy?.name, of: x.client.companyName, k: 1 })), ...tk.map((x) => ({ type: L('مهمة', 'Task'), name: `${x.title}${piecesOf(x) > 1 ? ` ×${piecesOf(x)}` : ''}`, at: x.completedAt, by: x.assignedTo?.name, of: x.client?.companyName ?? L('بدون عميل', 'No client'), k: 0, pieces: piecesOf(x) })),
      ...co.map((x) => ({ type: L('منشور', 'Post'), name: x.title, at: x.publishDate, by: undefined, of: x.client.companyName, k: 2 })), ...rq.map((x) => ({ type: L('طلب', 'Request'), name: x.title, at: x.completedAt, by: x.assignedTo?.name, of: x.client.companyName, k: 3 })),
    ].sort((a, b) => +(b.at ?? 0) - +(a.at ?? 0));
    const counts = [has('tasks.view') && L(`مهام منجزة ${sumPieces(tk)}`, `${sumPieces(tk)} tasks finished`), L(`أعمال أُرسلت للعميل ${de.length}`, `${de.length} items sent to the client`), has('content.view') && L(`منشورات نُشرت ${co.length}`, `${co.length} posts published`), L(`طلبات اكتملت ${rq.length}`, `${rq.length} requests completed`)].filter(Boolean).join(L('، ', ', '));
    const text = [L(`تقرير ما تم${forWho} ${title}:`, `Work done${forWho} ${title}:`), `${counts}.`];
    if (ads?._sum.spend) {
      const cur = (await prisma.metaLink.findUnique({ where: { clientId: u.clientId! }, select: { currency: true } }))?.currency || 'AED';
      text.push(L(`الإعلانات: صرف ${money(ads._sum.spend, lang, cur)}، ونتائج ${num(ads._sum.conversions ?? 0)}${ads._sum.conversionValue ? `، ومبيعات ${money(ads._sum.conversionValue, lang, cur)}` : ''}.`, `Ads: ${money(ads._sum.spend, lang, cur)} spent, ${num(ads._sum.conversions ?? 0)} results${ads._sum.conversionValue ? ` and ${money(ads._sum.conversionValue, lang, cur)} in sales` : ''}.`));
    }
    if (has('tasks.view')) text.push(L(`المتبقي الآن: مهام مفتوحة ${openTasks}، المتأخر منها ${late}.`, `Still open: ${openTasks} tasks, ${late} of them overdue.`));
    if (u.clientId) return reply([...text, rest(done.length)], { ...table([L('البند', 'Item'), L('النوع', 'Type'), L('التاريخ', 'Date'), L('المسؤول', 'By')], done.map((x) => [cut(x.name, 60), x.type, date(x.at), x.by ?? '—'])), ...to(`/clients/${u.clientId}`, 'افتح صفحة العميل', 'Open the client'), suggestions: suggest(L(`المهام المتأخرة لـ${client}`, `Overdue tasks for ${client}`), has('reports.view') && L(`أداء ${client} هذا الشهر`, `${client} results this month`)) });
    const g = new Map<string, number[]>();
    for (const x of done) { const n = g.get(x.of) ?? [0, 0, 0, 0]; n[x.k] += (x as { pieces?: number }).pieces ?? 1; g.set(x.of, n); }
    const rows = [...g].sort((a, b) => sum(b[1], (x) => x) - sum(a[1], (x) => x));
    return reply([...text, rest(rows.length)], table([L('العميل', 'Client'), L('مهام', 'Tasks'), L('أعمال', 'Sent'), L('منشورات', 'Posts'), L('طلبات', 'Requests')], rows.map(([name, n]) => [name, ...n.map(String)])));
  }
  async function orders(): Promise<Reply> {
    const w: Prisma.ServiceOrderWhereInput = admin ? {} : { clientId: { in: scope.visibleClientIds } };
    const paid = /عربون|deposit|دفع|paid|تاكيد|confirm/.test(text);
    const rows = await prisma.serviceOrder.findMany({ where: { AND: [w, own, paid ? { status: 'DEPOSIT_PAID' } : { status: { notIn: ['CANCELLED', 'BALANCE_PAID'] } }] }, orderBy: { createdAt: 'desc' }, take: 200, select: { number: true, clientId: true, total: true, status: true, createdAt: true } });
    return reply([`${paid ? L('طلبات خدمات دُفعت دفعتها الأولى وتنتظر التأكيد', 'Service orders with the first payment in, waiting to be confirmed') : L('طلبات الخدمات المفتوحة', 'Open service orders')}${forWho}: ${rows.length}.`], { ...table([L('الرقم', 'Number'), L('العميل', 'Client'), L('الإجمالي', 'Total'), L('الحالة', 'Status'), L('التاريخ', 'Date')], rows.map((r) => [String(r.number), companyOf.get(r.clientId) ?? '—', aed(r.total), label('order', r.status), date(r.createdAt)])), ...to('/orders', 'افتح طلبات الخدمات', 'Open service orders') });
  }

  async function messages(): Promise<Reply> {
    const ids = await chatClientIds(scope);
    if (u.clientId) {
      if (ids && !ids.includes(u.clientId)) return refuse();
      const rows = await prisma.chatMessage.findMany({ where: { clientId: u.clientId }, orderBy: { createdAt: 'desc' }, take: 5, select: { body: true, senderId: true, createdAt: true } });
      const senders = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.senderId) } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
      if (!rows.length) return reply([L(`لا توجد رسائل مع ${client}.`, `There are no messages with ${client}.`)], to('/chat', 'افتح المحادثات', 'Open chats'));
      return reply([L(`آخر الرسائل مع ${client}:`, `Latest messages with ${client}:`)], { ...table([L('من', 'From'), L('الرسالة', 'Message'), L('التاريخ', 'Date')], rows.map((r) => [senders.get(r.senderId) ?? '—', cut(r.body || L('مرفق', 'Attachment')), date(r.createdAt)])), ...to('/chat', 'افتح المحادثات', 'Open chats') });
    }
    const lasts = await prisma.chatMessage.findMany({ where: ids ? { clientId: { in: ids } } : {}, orderBy: [{ clientId: 'asc' }, { createdAt: 'desc' }], distinct: ['clientId'], select: { clientId: true, body: true, senderId: true, createdAt: true } });
    const [fromClient, unread] = await Promise.all([prisma.user.findMany({ where: { id: { in: lasts.map((l) => l.senderId) }, role: 'CLIENT' }, select: { id: true } }), unreadCounts(scope.userId, ids)]);
    const theirs = new Set(fromClient.map((x) => x.id));
    const waiting = lasts.filter((l) => theirs.has(l.senderId)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return reply([L(`عملاء آخر رسالة في محادثتهم منهم وتنتظر ردًا: ${waiting.length}.`, `Clients who wrote last and are waiting for a reply: ${waiting.length}.`), L(`رسائل لم تقرأها: ${sum([...unread.values()], (n) => n)}.`, `Messages you have not read: ${sum([...unread.values()], (n) => n)}.`)], { ...table([L('العميل', 'Client'), L('آخر رسالة', 'Last message'), L('منذ', 'Since')], waiting.map((l) => [companyOf.get(l.clientId) ?? '—', cut(l.body || L('مرفق', 'Attachment'), 60), date(l.createdAt)])), ...to('/chat', 'افتح المحادثات', 'Open chats') });
  }

  async function notes(): Promise<Reply> {
    const rows = await prisma.internalNote.findMany({ where: { AND: [staffClientWhere(scope), own] }, orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }], take: 8, select: { body: true, createdAt: true, author: { select: { name: true } }, client: { select: { companyName: true } } } });
    if (!rows.length) return reply([L(`لا توجد ملاحظات داخلية${forWho}.`, `There are no internal notes${forWho}.`)]);
    return reply([L(`الملاحظات الداخلية${forWho}:`, `Internal notes${forWho}:`)], { ...table([...(client ? [] : [L('العميل', 'Client')]), L('الملاحظة', 'Note'), L('كتبها', 'By'), L('التاريخ', 'Date')], rows.map((r) => [...(client ? [] : [r.client.companyName]), cut(r.body, 120), r.author.name, date(r.createdAt)])), ...(u.clientId ? to(`/clients/${u.clientId}`, 'افتح صفحة العميل', 'Open the client') : {}) });
  }

  async function files(): Promise<Reply> {
    const all = await prisma.file.findMany({ where: { AND: [fileWhere(scope), own] }, orderBy: { createdAt: 'desc' }, take: 300, select: { fileName: true, createdAt: true, client: { select: { companyName: true } }, uploadedBy: { select: { name: true } } } });
    const words = about().filter((w) => !/ملف|file|فايل/.test(w));
    const hits = words.length ? matchNames(words, all.map((f) => ({ ...f, ...named(f.fileName.replace(/[._-]+/g, ' ')) }))) : [];
    const rows = hits.length ? hits : all;
    return reply([hits.length ? L(`ملفات مطابقة${forWho}: ${hits.length}.`, `Matching files${forWho}: ${hits.length}.`) : rows.length ? L(`أحدث الملفات${forWho}:`, `Latest files${forWho}:`) : L(`لا توجد ملفات${forWho}.`, `There are no files${forWho}.`)], { ...table([L('الملف', 'File'), L('العميل', 'Client'), L('رفعه', 'By'), L('التاريخ', 'Date')], rows.map((f) => [f.fileName, f.client?.companyName ?? '—', f.uploadedBy?.name ?? '—', date(f.createdAt)])), ...to('/files', 'افتح الملفات', 'Open files') });
  }

  async function news(): Promise<Reply> {
    const n = await prisma.notification.count({ where: { userId: scope.userId, readAt: null } });
    return reply([n ? L(`الإشعارات غير المقروءة: ${n}.`, `You have ${n} unread notifications.`) : L('لا توجد إشعارات جديدة.', 'There is nothing new.')], { ...to('/notifications', 'افتح الإشعارات', 'Open notifications'), suggestions: suggest(L('ملخص اليوم', 'Summary of today')) });
  }

  // ───────────────────────── clients and leads ─────────────────────────

  async function clientList(): Promise<Reply> {
    const link = to('/clients', 'افتح العملاء', 'Open clients');
    const rows = await prisma.client.findMany({ where: clientWhere(scope), orderBy: { createdAt: 'desc' }, select: { id: true, companyName: true, status: true, createdAt: true, accountManagerId: true } });
    if (u.clientId) {
      const c = rows.find((r) => r.id === u.clientId)!;
      const am = c.accountManagerId && nameOf.get(c.accountManagerId);
      return reply([am ? L(`مدير حساب ${c.companyName}: ${am}.`, `${c.companyName} is managed by ${am}.`) : L(`${c.companyName} ليس له مدير حساب بعد.`, `${c.companyName} has no account manager yet.`)], to(`/clients/${c.id}`, 'افتح صفحة العميل', 'Open the client'));
    }
    const statuses = /واقف|متوقف|paused/.test(text) ? ['PAUSED'] : /مشيوا|مشيو|سابونا|انتهي|churn|left/.test(text) ? ['CHURNED'] : /محتمل|prospect/.test(text) ? ['LEAD', 'PROSPECT'] : ['ACTIVE', 'ONBOARDING', 'PAUSED'];
    const nobody = /من غير|بدون|without|no (account )?manager/.test(text);
    const fresh = /جديد|جداد|جدد|new/.test(text);
    let list = rows.filter((r) => statuses.includes(r.status) && (!nobody || !r.accountManagerId) && (!pid || r.accountManagerId === pid));
    if (fresh || q.periodGiven) { const p = q.periodGiven ? q.period : { from: plus(today, -29), to: today }; list = list.filter((r) => dayKey(r.createdAt) >= p.from && dayKey(r.createdAt) <= p.to); }
    if (u.by === 'person') {
      const g = new Map<string, number>();
      for (const r of list) g.set(r.accountManagerId ?? '', (g.get(r.accountManagerId ?? '') ?? 0) + 1);
      return reply([L(`العملاء الحاليون: ${list.length}.`, `Current clients: ${list.length}.`)], { ...table([L('مدير الحساب', 'Account manager'), L('العملاء', 'Clients')], [...g].sort((a, b) => b[1] - a[1]).map(([id, n]) => [nameOf.get(id) ?? L('بدون مدير حساب', 'Nobody'), String(n)])), ...link });
    }
    const active = list.filter((r) => r.status === 'ACTIVE').length;
    const title = nobody ? L('عملاء بدون مدير حساب', 'Clients without an account manager') : fresh ? L(`عملاء جدد ${q.periodGiven ? inWhen : 'آخر 30 يومًا'}`, `New clients ${q.periodGiven ? inWhen : 'in the last 30 days'}`) : statuses.length === 1 ? L(`عملاء حالتهم «${CLIENT[statuses[0]][0]}»`, `Clients with status "${CLIENT[statuses[0]][1]}"`) : me ? L('عملاؤك', 'Your clients') : person ? L(`عملاء ${person}`, `Clients of ${person}`) : L('العملاء الحاليون', 'Current clients');
    return reply([`${title}: ${list.length}.`, !nobody && !fresh && statuses.length === 3 && list.length > 0 && L(`النشط منهم ${active}.`, `${active} of them are active.`), rest(list.length)], { ...table([L('العميل', 'Client'), L('الحالة', 'Status'), L('مدير الحساب', 'Account manager'), L('منذ', 'Since')], list.map((r) => [r.companyName, pick(CLIENT[r.status]), (r.accountManagerId && nameOf.get(r.accountManagerId)) || '—', date(r.createdAt)])), ...link });
  }

  async function clientCard(): Promise<Reply> {
    if (!u.clientId) return reply([L('أي عميل تقصد؟ اكتب اسمه.', 'Which client? Type the name.')], { suggestions: clients.filter((c) => c.status === 'ACTIVE').slice(0, 5).map((c) => c.companyName) });
    const id = u.clientId;
    const c = await prisma.client.findFirstOrThrow({ where: { AND: [clientWhere(scope), { id }] }, select: { companyName: true, name: true, email: true, phone: true, website: true, status: true, accountManagerId: true } });
    const link = to(`/clients/${id}`, 'افتح صفحة العميل', 'Open the client');
    if (/رقم|تليفون|موبايل|ايميل|phone|email|contact|عنوان/.test(text)) return reply([L(`التواصل مع ${c.companyName}: ${c.name}.`, `Contact for ${c.companyName}: ${c.name}.`), c.phone ? L(`الهاتف: ${c.phone}`, `Phone: ${c.phone}`) : L('لا يوجد رقم مسجل.', 'No phone number is saved.'), L(`الإيميل: ${c.email}`, `Email: ${c.email}`)], link);
    const month: Period = { from: `${today.slice(0, 8)}01`, to: today };
    const open: Prisma.TaskWhereInput = { AND: [taskWhere(scope), { clientId: id, archivedAt: null, status: { in: ACTIVE_TASK_STATUSES } }] };
    const [openTasks, late, pending, reqs, running, spend, unpaid, contract] = await Promise.all([
      has('tasks.view') ? countPieces(open) : null, has('tasks.view') ? countPieces({ AND: [open, pastDueWhere()] }) : null,
      prisma.deliverable.count({ where: { AND: [deliverableWhere(scope), { clientId: id, status: 'PENDING_APPROVAL' }] } }),
      prisma.request.count({ where: { AND: [requestWhere(scope), { clientId: id, status: { in: OPEN_REQUEST_STATUSES } }] } }),
      has('campaigns.view') ? prisma.campaign.count({ where: { AND: [campaignWhere(scope), { clientId: id, status: 'RUNNING' }] } }) : null,
      has('reports.view') ? prisma.report.aggregate({ where: { AND: [reportWhere(scope), { clientId: id, date: within(month) }] }, _sum: { spend: true, conversionValue: true, conversions: true } }) : null,
      has('invoices.view') ? prisma.invoice.aggregate({ where: { AND: [invoiceWhere(scope), { clientId: id, status: { in: OUTSTANDING_INVOICE_STATUSES } }] }, _sum: { total: true }, _count: true }) : null,
      has('contracts.view') ? prisma.contract.findFirst({ where: { AND: [contractWhere(scope), { clientId: id, status: { in: ['ACTIVE', 'EXPIRING'] } }] }, orderBy: { endDate: 'desc' }, select: { endDate: true } }) : null,
    ]);
    const cur = (await prisma.metaLink.findUnique({ where: { clientId: id }, select: { currency: true } }))?.currency || 'AED';
    const rows: Array<[string, string] | false> = [
      openTasks !== null && [L('المهام المفتوحة', 'Open tasks'), `${openTasks}${late ? L(` (${late} متأخرة)`, ` (${late} overdue)`) : ''}`], [L('بانتظار موافقته', 'Waiting for approval'), String(pending)], [L('طلباته المفتوحة', 'Open requests'), String(reqs)],
      running !== null && [L('حملات شغالة', 'Running campaigns'), String(running)], !!spend?._sum.spend && [L('صرف الإعلانات هذا الشهر', 'Ad spend this month'), money(spend._sum.spend, lang, cur)], !!spend?._sum.conversionValue && [L('مبيعات الإعلانات هذا الشهر', 'Ad sales this month'), money(spend._sum.conversionValue, lang, cur)],
      !!unpaid && [L('فواتير غير مدفوعة', 'Unpaid invoices'), unpaid._count ? `${aed(unpaid._sum.total ?? 0)} (${unpaid._count})` : '0'], !!contract?.endDate && [L('ينتهي العقد', 'Contract ends'), date(contract.endDate, true)],
    ];
    const am = c.accountManagerId && nameOf.get(c.accountManagerId);
    return reply([L(`${c.companyName}: ${pick(CLIENT[c.status])}${am ? `، ومدير الحساب ${am}` : '، وبدون مدير حساب'}.`, `${c.companyName}: ${pick(CLIENT[c.status]).toLowerCase()}, ${am ? `managed by ${am}` : 'no account manager'}.`)], { ...table([L('البند', 'Item'), L('القيمة', 'Value')], rows.filter((r): r is [string, string] => !!r)), ...link, suggestions: [...(late ? [L('والمتأخر؟', 'And the late tasks?')] : []), ...(has('reports.view') ? [L(`أداء ${c.companyName} هذا الشهر`, `${c.companyName} results this month`)] : []), L(`رسائل ${c.companyName}`, `Messages from ${c.companyName}`)] });
  }

  async function onboarding(): Promise<Reply> {
    const rows = await prisma.client.findMany({ where: { AND: [admin ? {} : { id: { in: scope.fullClientIds } }, u.clientId ? { id: u.clientId } : { onboardingStatus: 'IN_PROGRESS', status: { notIn: ['LEAD', 'ARCHIVED', 'CHURNED'] } }] }, select: { id: true, companyName: true, onboardingItems: { select: { title: true, done: true, dueDate: true }, orderBy: { position: 'asc' } } } });
    const link = to('/onboarding', 'افتح تهيئة العملاء', 'Open onboarding');
    if (u.clientId) { const left = rows[0]?.onboardingItems.filter((i) => !i.done) ?? []; return reply([left.length ? L(`الناقص في تهيئة ${client}: ${left.length} من ${rows[0].onboardingItems.length}.`, `Still missing for ${client}: ${left.length} of ${rows[0].onboardingItems.length}.`) : L(`لا يوجد شيء ناقص في تهيئة ${client}.`, `Nothing is missing for ${client}.`)], { ...table([L('الخطوة', 'Step'), L('الموعد', 'Due')], left.map((i) => [i.title, date(i.dueDate)])), ...link }); }
    return reply([L(`عملاء قيد التهيئة: ${rows.length}.`, `Clients in onboarding: ${rows.length}.`)], { ...table([L('العميل', 'Client'), L('تم', 'Done'), L('الخطوة التالية', 'Next step')], rows.map((r) => [r.companyName, `${r.onboardingItems.filter((i) => i.done).length}/${r.onboardingItems.length}`, r.onboardingItems.find((i) => !i.done)?.title ?? '—'])), ...link });
  }

  async function leads(): Promise<Reply> {
    const link = to('/leads', 'افتح الليدز', 'Open leads');
    const src = /(من|from) .*(ميتا|فيس|انستا|meta|facebook|instagram)|META/.test(`${text}${q.platform ?? ''}`) || q.platform ? { META: ['fb', 'facebook', 'ig', 'instagram', 'meta'], GOOGLE: ['google', 'youtube'], TIKTOK: ['tiktok'], SNAPCHAT: ['snap', 'snapchat'] }[q.platform ?? 'META'] : null;
    const nobody = /محدش|من غير|بدون|without|unassigned|no owner/.test(text), hot = /ساخن|سخن|احسن|اقوي|hot|best/.test(text), paid = /دفع|paid|بقي عميل/.test(text), fresh = /جديد|جداد|new/.test(text), rate = /نسبه|معدل|تحويل|conversion|rate/.test(text), sources = /منين|من وين|مصدر|مصادر|where .*from|source/.test(text);
    const period = q.periodGiven ? q.period : rate || sources || u.by ? { from: plus(today, -89), to: today } : null;
    // days here are the UAE's, as on the leads page
    const range = period ? { createdAt: { gte: new Date(parseDateOnly(period.from).getTime() - 4 * 3_600_000), lt: new Date(parseDateOnly(plus(period.to, 1)).getTime() - 4 * 3_600_000) } } : {};
    const w: Prisma.LeadWhereInput = { AND: [range, pid ? { accountManagerId: pid } : {}, nobody ? { accountManagerId: null, stage: { in: ['NEW', 'BOOKED', 'MET', 'INVOICED'] } } : {}, hot ? { score: { gte: 4 } } : {}, paid ? { paidAt: { not: null } } : {}, fresh && !period ? { stage: 'NEW' } : {}, src ? { OR: src.map((s) => ({ utmSource: { contains: s, mode: 'insensitive' as const } })) } : {}] };
    const rows = await prisma.lead.findMany({ where: w, orderBy: { createdAt: 'desc' }, take: 5000, select: { name: true, brand: true, phone: true, stage: true, createdAt: true, accountManagerId: true, utmSource: true, bookedAt: true, paidAt: true } });
    const w2 = period ? (q.periodGiven ? inWhen : L('آخر 90 يومًا', 'in the last 90 days')) : '';
    const title = `${nobody ? L('ليدز بدون مسؤول', 'Leads without an owner') : hot ? L('ليدز ساخنة', 'Hot leads') : paid ? L('ليدز دفعت', 'Leads who paid') : fresh ? L('ليدز جديدة', 'New leads') : L('الليدز', 'Leads')}${person ? L(` مع ${me ? 'ك' : person}`, ` with ${me ? 'you' : person}`).replace('مع ك', 'معك') : ''}${w2 ? ` ${w2}` : ''}: ${rows.length}.`;
    if (!rows.length) return reply([title], link);
    if (rate) { const b = rows.filter((r) => r.bookedAt || ['BOOKED', 'MET', 'INVOICED', 'WON'].includes(r.stage)).length, d = rows.filter((r) => r.paidAt).length; return reply([title, L(`حجز اجتماعًا ${b} (${num((b / rows.length) * 100)}%)، ودفع ${d} (${num((d / rows.length) * 100)}%).`, `${b} booked a meeting (${num((b / rows.length) * 100)}%) and ${d} paid (${num((d / rows.length) * 100)}%).`)], link); }
    if (sources || u.by === 'person') {
      const g = new Map<string, number>();
      for (const r of rows) { const k = sources ? r.utmSource ?? L('مباشر أو غير معروف', 'Direct or unknown') : r.accountManagerId ? nameOf.get(r.accountManagerId) ?? '—' : L('بدون مسؤول', 'No owner'); g.set(k, (g.get(k) ?? 0) + 1); }
      return reply([title], { ...table([sources ? L('المصدر', 'Source') : L('المسؤول', 'Owner'), L('العدد', 'Count')], [...g].sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, String(n)])), ...link });
    }
    const none = rows.filter((r) => !r.accountManagerId && r.stage === 'NEW').length;
    return reply([title, !nobody && !pid && none > 0 && L(`منهم ${none} جديد بدون مسؤول.`, `${none} of them are new with no owner.`), rest(rows.length)], { ...table([L('الاسم', 'Name'), L('البراند', 'Brand'), L('الهاتف', 'Phone'), L('المرحلة', 'Stage'), L('المسؤول', 'Owner'), L('التاريخ', 'Date')], rows.map((r) => [r.name, r.brand, r.phone, pick(STAGE[r.stage]), (r.accountManagerId && nameOf.get(r.accountManagerId)) || '—', date(r.createdAt)])), ...link, suggestions: suggest(L('من أين تأتي الليدز؟', 'Where do leads come from?'), L('الاجتماعات القادمة', 'Upcoming meetings')) });
  }

  async function meetings(): Promise<Reply> {
    const missed = /محضرش|ما حضر|no ?show/.test(text);
    const p = u.due ?? (q.periodGiven ? q.period : { from: today, to: plus(today, 30) });
    const gulf = (d: string) => new Date(parseDateOnly(d).getTime() - 4 * 3_600_000);
    const rows = await prisma.lead.findMany({ where: { AND: [pid ? { accountManagerId: pid } : {}, missed ? { noShows: { gt: 0 } } : { meetingAt: { gte: gulf(p.from), lt: gulf(plus(p.to, 1)) } }] }, orderBy: { meetingAt: 'asc' }, take: 200, select: { name: true, brand: true, phone: true, meetingAt: true, accountManagerId: true, noShows: true } });
    return reply([missed ? L(`ليدز لم يحضروا اجتماعهم: ${rows.length}.`, `Leads who missed their meeting: ${rows.length}.`) : L(`اجتماعات الليدز ${span(p)}: ${rows.length}.`, `Lead meetings ${span(p)}: ${rows.length}.`), rows.length > 0 && !missed && L('المواعيد بتوقيت الإمارات.', 'Times are UAE time.')], { ...table([L('الاسم', 'Name'), L('البراند', 'Brand'), L('الموعد', 'When'), L('المسؤول', 'Owner'), L('الهاتف', 'Phone')], rows.map((r) => [r.name, r.brand, r.meetingAt ? `${dateText(storeDay(r.meetingAt, TZ), lang, false)} ${clock(r.meetingAt)}` : '—', (r.accountManagerId && nameOf.get(r.accountManagerId)) || '—', r.phone])), ...to('/leads', 'افتح الليدز', 'Open leads') });
  }

  async function complaints(): Promise<Reply> {
    const rows = await prisma.complaint.findMany({ where: { ...(admin ? { status: { not: 'CLOSED' as const } } : { reporterId: scope.userId }) }, orderBy: { createdAt: 'desc' }, take: 100, select: { status: true, reporterId: true, createdAt: true } });
    const st: Record<string, [string, string]> = { NEW: ['جديدة', 'New'], IN_REVIEW: ['قيد المراجعة', 'In review'], CLOSED: ['مغلقة', 'Closed'] };
    return reply([admin ? L(`الشكاوى المفتوحة: ${rows.length}.`, `Open complaints: ${rows.length}.`) : L(`الشكاوى التي سجّلتها: ${rows.length}.`, `Complaints you filed: ${rows.length}.`), rows.length > 0 && L('التفاصيل في الصفحة نفسها.', 'The details are on the page.')], { ...table([...(admin ? [L('سجّلها', 'Filed by')] : []), L('الحالة', 'Status'), L('التاريخ', 'Date')], rows.map((r) => [...(admin ? [nameOf.get(r.reporterId) ?? '—'] : []), pick(st[r.status]), date(r.createdAt)])), ...to('/complaints', 'افتح الشكاوى', 'Open complaints') });
  }

  // ───────────────────────── money ─────────────────────────

  async function invoices(): Promise<Reply> {
    const link = to('/invoices', 'افتح الفواتير', 'Open invoices');
    const collected = /حصل|تحصيل|collected|received/.test(text) || (q.state === 'done' && !/لسه|مدفعش/.test(text));
    const issued = /اصدر|طلعنا|issued|sent/.test(text) || (/فواتير|invoices/.test(text) && q.periodGiven && !q.state && !/مدفع|unpaid|مستحق|دفع/.test(text));
    const late = q.state === 'late' || /فات|overdue/.test(text) && !q.periodGiven;
    const base: Prisma.InvoiceWhereInput = { AND: [invoiceWhere(scope), own] };
    const select = { invoiceNumber: true, total: true, dueDate: true, paidAt: true, issueDate: true, status: true, client: { select: { companyName: true } } } satisfies Prisma.InvoiceSelect;
    const month: Period = q.periodGiven ? q.period : { from: `${today.slice(0, 8)}01`, to: today };
    const w = q.periodGiven ? inWhen : L('هذا الشهر', 'this month');
    // "did they pay?" about one client: what is open, and the last payment
    if (u.clientId && !issued && !late && (!collected || !q.periodGiven)) {
      const [open, paid] = await Promise.all([prisma.invoice.findMany({ where: { AND: [base, { status: { in: OUTSTANDING_INVOICE_STATUSES } }] }, orderBy: { dueDate: 'asc' }, select }), prisma.invoice.findFirst({ where: { AND: [base, { status: 'PAID' }] }, orderBy: { paidAt: 'desc' }, select })]);
      return reply([open.length ? L(`على ${client} ${aed(sum(open, (i) => i.total))} (عدد الفواتير: ${open.length}).`, `${client} owes ${aed(sum(open, (i) => i.total))} across ${open.length} invoice${open.length > 1 ? 's' : ''}.`) : L(`لا توجد على ${client} فواتير غير مدفوعة.`, `${client} has no unpaid invoices.`), paid && L(`آخر دفعة: ${aed(paid.total)} في ${date(paid.paidAt, true)}.`, `Last payment: ${aed(paid.total)} on ${date(paid.paidAt, true)}.`)], { ...table([L('الفاتورة', 'Invoice'), L('المبلغ', 'Amount'), L('الاستحقاق', 'Due')], open.map((i) => [i.invoiceNumber, aed(i.total), date(i.dueDate)])), ...link });
    }
    const rows = await prisma.invoice.findMany({ where: { AND: [base, collected ? { status: 'PAID', paidAt: within(month) } : issued ? { status: { notIn: ['DRAFT', 'CANCELLED'] }, issueDate: within(month) } : { status: { in: OUTSTANDING_INVOICE_STATUSES } }, late ? { dueDate: { lt: parseDateOnly(today) } } : {}] }, orderBy: collected ? { paidAt: 'desc' } : { dueDate: 'asc' }, take: 2000, select });
    const total = sum(rows, (r) => r.total);
    const title = collected ? L(`المحصّل ${w}: ${aed(total)} (عدد الفواتير: ${rows.length}).`, `Collected ${w}: ${aed(total)} from ${rows.length} invoices.`) : issued ? L(`الفواتير الصادرة ${w}: ${rows.length} بقيمة ${aed(total)}.`, `Invoices issued ${w}: ${rows.length}, worth ${aed(total)}.`) : late ? L(`الفواتير المتأخرة: ${rows.length} بقيمة ${aed(total)}.`, `Overdue invoices: ${rows.length}, worth ${aed(total)}.`) : L(`غير المدفوع: ${aed(total)} (عدد الفواتير: ${rows.length}).`, `Unpaid: ${aed(total)} across ${rows.length} invoices.`);
    if (!collected && !issued && !u.clientId && (u.by || /مين|من لم|who|انهي/.test(text))) {
      const g = new Map<string, { n: number; t: number; late: number }>();
      for (const r of rows) { const x = g.get(r.client.companyName) ?? { n: 0, t: 0, late: 0 }; x.n++; x.t += r.total; if (dayKey(r.dueDate) < today) x.late++; g.set(r.client.companyName, x); }
      return reply([title], { ...table([L('العميل', 'Client'), L('المبلغ', 'Amount'), L('الفواتير', 'Invoices'), L('متأخرة', 'Overdue')], [...g].sort((a, b) => b[1].t - a[1].t).map(([k, x]) => [k, aed(x.t), String(x.n), String(x.late)])), ...link });
    }
    return reply([title, rest(rows.length)], { ...table([L('الفاتورة', 'Invoice'), L('العميل', 'Client'), L('المبلغ', 'Amount'), collected ? L('دُفعت', 'Paid') : L('الاستحقاق', 'Due')], rows.map((r) => [r.invoiceNumber, r.client.companyName, aed(r.total), date(collected ? r.paidAt : r.dueDate)])), ...link });
  }

  async function contracts(): Promise<Reply> {
    const ending = !!u.due || /قريب|هتخلص|بتخلص|هيخلص|هتنتهي|تنتهي|تجديد|expir|ending|soon|renew/.test(text);
    const until = u.due?.to ?? plus(today, 60);
    const rows = await prisma.contract.findMany({ where: { AND: [contractWhere(scope), own, { status: { in: ['ACTIVE', 'EXPIRING'] } }, ending && !u.clientId ? { endDate: { gte: parseDateOnly(u.due?.from ?? today), lte: endOfDayUtc(until) } } : {}] }, orderBy: { endDate: { sort: 'asc', nulls: 'last' } }, take: 300, select: { name: true, endDate: true, value: true, client: { select: { companyName: true } } } });
    const title = `${ending && !u.clientId ? L(`عقود تنتهي حتى ${dateText(until, lang)}`, `Contracts ending by ${dateText(until, lang)}`) : L('العقود السارية', 'Active contracts')}${forWho}: ${rows.length}.`;
    return reply([title, /قيم|value|worth/.test(text) && L(`إجمالي قيمتها ${aed(sum(rows, (r) => r.value))}.`, `Together worth ${aed(sum(rows, (r) => r.value))}.`), rest(rows.length)], { ...table([L('العقد', 'Contract'), L('العميل', 'Client'), L('ينتهي', 'Ends'), L('القيمة', 'Value')], rows.map((r) => [r.name, r.client.companyName, date(r.endDate, true), aed(r.value)])), ...to('/contracts', 'افتح العقود', 'Open contracts') });
  }

  async function expenses(): Promise<Reply> {
    if (pid && /رواتب|راتب|مرتب|salar|(^| )pay( |$)/.test(text)) return admin ? reply([L(`راتب ${person} لا أعرضه في المحادثة. ستجده في صفحة المستخدمين.`, `I do not show the salary of ${person} in the chat. It is on the users page.`)], to('/users', 'افتح المستخدمين', 'Open users')) : refuse();
    const cat = /رواتب|مرتبات|salar/.test(text) ? 'SALARY' : /ايجار|rent/.test(text) ? 'RENT' : /سوفتوير|برامج|software|tools/.test(text) ? 'SOFTWARE' : /فريلانس|مستقل|freelanc/.test(text) ? 'FREELANCER' : /معدات|equipment/.test(text) ? 'EQUIPMENT' : /ضرايب|رسوم|tax/.test(text) ? 'TAX' : null;
    const rows = await prisma.expense.findMany({ where: { AND: [own, { date: within(q.period) }, cat ? { category: cat } : {}] }, select: { category: true, amount: true } });
    const total = sum(rows, (r) => r.amount), link = to('/accounting', 'افتح الحسابات', 'Open accounting');
    const title = `${cat ? pick(EXPENSE[cat]) : L('المصروفات', 'Expenses')}${forWho} ${inWhen}: ${aed(total)}.`;
    if (!rows.length) return reply([L(`لا توجد مصروفات مسجلة${forWho} ${inWhen}.`, `No expenses are recorded${forWho} ${inWhen}.`)], link);
    const g = new Map<string, number>();
    for (const r of rows) g.set(r.category, (g.get(r.category) ?? 0) + r.amount);
    return reply([title], { ...(cat ? {} : table([L('البند', 'Category'), L('المبلغ', 'Amount')], [...g].sort((a, b) => b[1] - a[1]).map(([k, n]) => [pick(EXPENSE[k]), aed(n)]))), ...link });
  }

  /** the same figures as the accounting page: invoices issued (without tax) less everything spent */
  async function profit(): Promise<Reply> {
    const p = within(q.period), link = to('/accounting', 'افتح الحسابات', 'Open accounting');
    const [inv, paid, exp] = await Promise.all([
      prisma.invoice.groupBy({ by: ['clientId'], where: { ...own, status: { notIn: ['DRAFT', 'CANCELLED'] }, issueDate: p }, _sum: { amount: true } }),
      prisma.invoice.aggregate({ where: { ...own, status: 'PAID', paidAt: p }, _sum: { total: true } }),
      prisma.expense.findMany({ where: { ...own, date: p }, select: { clientId: true, amount: true } }),
    ]);
    const revenue = sum(inv, (i) => i._sum.amount ?? 0), spent = sum(exp, (e) => e.amount);
    if (!revenue && !spent) return reply([L(`لا توجد فواتير أو مصروفات مسجلة ${inWhen}.`, `No invoices or expenses are recorded ${inWhen}.`)], link);
    if (u.by === 'client') {
      const rows = inv.map((i) => { const cost = sum(exp.filter((e) => e.clientId === i.clientId), (e) => e.amount); return { name: companyOf.get(i.clientId) ?? '—', rev: i._sum.amount ?? 0, cost }; }).sort((a, b) => (q.worst ? a.rev - a.cost - b.rev + b.cost : b.rev - b.cost - a.rev + a.cost));
      if (rows.length) return reply([L(`الأعلى ${inWhen}: ${rows[0].name} (${aed(rows[0].rev - rows[0].cost)}).`, `Highest ${inWhen}: ${rows[0].name} (${aed(rows[0].rev - rows[0].cost)}).`), L('هذا بعد المصروفات المسجلة على العميل، وقبل تكلفة ساعات الفريق.', 'This is after expenses recorded on the client, before the cost of team hours.')], { ...table([L('العميل', 'Client'), L('الفواتير', 'Invoiced'), L('المصروفات', 'Expenses'), L('الفرق', 'Difference')], rows.map((r) => [r.name, aed(r.rev), aed(r.cost), aed(r.rev - r.cost)])), ...link });
    }
    const net = revenue - spent;
    return reply([L(`${net >= 0 ? 'صافي الربح' : 'صافي الخسارة'}${forWho} ${inWhen}: ${aed(Math.abs(net))}.`, `Net ${net >= 0 ? 'profit' : 'loss'}${forWho} ${inWhen}: ${aed(Math.abs(net))}.`)], { ...table([L('البند', 'Item'), L('المبلغ', 'Amount')], [[L('الفواتير الصادرة (بدون ضريبة)', 'Invoiced (without tax)'), aed(revenue)], [L('المحصّل', 'Collected'), aed(paid._sum.total ?? 0)], [L('المصروفات', 'Expenses'), aed(spent)]]), ...link });
  }

  // ───────────────────────── ads and sales ─────────────────────────

  /** One client's figures: the same engine that answers the client, reading only this client, in the team's words. */
  async function clientFigures(): Promise<Reply> {
    const id = u.clientId!;
    const only: Scope = { ...scope, role: 'TEAM', clientId: null, fullClientIds: [id], campaignIds: [], visibleClientIds: [id] };
    const kind = ['metric', 'rank', 'overview', 'why', 'advice', 'target'].includes(q.kind) ? q.kind : q.metrics.length ? 'metric' : 'overview';
    const r = await answer({ ...q, kind, about: kind === 'overview' ? [] : about() }, only, id, today);
    const words: Array<[RegExp, string]> = ar
      ? [[/ يستطيع مدير حسابك ربطه\./, ' يمكن ربطه من صفحة شوبيفاي.'], [/أما السبب الكامل فيشرحه لك مدير حسابك\./, 'أما السبب الكامل فيحتاج مراجعة الحساب نفسه.'], [/راجع القرار مع مدير حسابك\./, 'راجع الحساب نفسه.'], [/متجرك/g, 'متجر العميل'], [/أرقامك/g, `أرقام ${client}`], [/متابعيك/g, 'المتابعين'], [/منصاتك/g, 'المنصات'], [/مبيعاتك/g, 'المبيعات'], [/^بعت من/, 'المباع من'], [/^حققت/, 'تحقق'], [/بالبورتال/g, 'بالسيستم']]
      : [[/ Your account manager can connect it\./, ' It can be connected on the Shopify page.'], [/Your account manager can explain the full reason\./, 'The full reason needs a look at the account.'], [/check with your account manager\./, 'look at the account itself.'], [/your store/gi, "the client's store"], [/Your numbers/g, `${client}'s numbers`], [/You have (.*) followers/, '$1 followers'], [/all your platforms/g, 'all platforms'], [/Your sales/g, 'Sales'], [/^You reached/, 'Reached'], [/the portal/g, 'the system']];
    const says = r.text.map((s) => words.reduce((t, [re, w]) => t.replace(re, w), s));
    if (!says[0].includes(client)) says[0] = `${client}: ${says[0]}`;
    return { ...r, text: says, ...to(`/clients/${id}`, 'افتح صفحة العميل', 'Open the client'), suggestions: suggest(L('قارن بالشهر الماضي', 'Compare to last month'), L('أفضل حملة؟', 'Best campaign?')) };
  }

  interface Line { id: string; name: string; cur: string; spend: number; sales: number; results: number; store: number | null }
  async function perClient(p: Period): Promise<Line[]> {
    const [ads, store, meta, shops] = await Promise.all([
      prisma.report.groupBy({ by: ['clientId'], where: { AND: [reportWhere(scope), own, { date: within(p) }, q.platform ? { campaign: { platform: q.platform } } : {}] }, _sum: { spend: true, conversionValue: true, conversions: true } }),
      has('shopify.view') && !q.platform ? prisma.shopifyDaily.groupBy({ by: ['clientId'], where: { AND: [staffClientWhere(scope), own, { date: within(p) }] }, _sum: { revenue: true } }) : [],
      prisma.metaLink.findMany({ where: staffClientWhere(scope), select: { clientId: true, currency: true } }), prisma.shopifyStore.findMany({ where: staffClientWhere(scope), select: { clientId: true, currency: true } }),
    ]);
    const cur = new Map([...shops, ...meta].map((m) => [m.clientId, m.currency || 'AED']));
    return [...new Set([...ads.map((a) => a.clientId), ...store.map((s) => s.clientId)])].map((id) => { const a = ads.find((x) => x.clientId === id)?._sum, s = store.find((x) => x.clientId === id); return { id, name: companyOf.get(id) ?? '—', cur: cur.get(id) ?? 'AED', spend: a?.spend ?? 0, sales: a?.conversionValue ?? 0, results: a?.conversions ?? 0, store: s ? s._sum.revenue ?? 0 : null }; });
  }

  /** All the clients this person covers. Amounts in different currencies are never added together. */
  async function allFigures(): Promise<Reply> {
    const link = to('/reports', 'افتح التقارير', 'Open reports');
    const on = q.platform ? L(` على ${PLATFORM.ar[q.platform]}`, ` on ${PLATFORM.en[q.platform]}`) : '';
    const none = () => reply([L(`لا توجد بيانات إعلانات${on} ${inWhen}.`, `There is no ad data${on} ${inWhen}.`)], link);
    if (q.kind === 'rank' && !u.by && (q.dimension === 'campaign' || q.dimension === 'platform' || q.dimension === 'creative')) {
      const g = await prisma.report.groupBy({ by: ['campaignId'], where: { AND: [reportWhere(scope), own, { date: within(q.period) }, q.platform ? { campaign: { platform: q.platform } } : {}] }, _sum: { spend: true, conversionValue: true, conversions: true } });
      const camps = new Map((await prisma.campaign.findMany({ where: { AND: [campaignWhere(scope), { id: { in: g.map((x) => x.campaignId) } }] }, select: { id: true, name: true, platform: true, client: { select: { companyName: true } } } })).map((c) => [c.id, c]));
      let rows = g.flatMap((x) => { const c = camps.get(x.campaignId); return c ? [{ name: cut(c.name, 45), who: c.client.companyName, platform: c.platform as string, spend: x._sum.spend ?? 0, sales: x._sum.conversionValue ?? 0, results: x._sum.conversions ?? 0 }] : []; });
      if (q.dimension === 'platform') { const m = new Map<string, (typeof rows)[number]>(); for (const r of rows) { const x = m.get(r.platform); if (x) { x.spend += r.spend; x.sales += r.sales; x.results += r.results; } else m.set(r.platform, { ...r, name: PLATFORM[lang][r.platform as keyof (typeof PLATFORM)['ar']] ?? r.platform, who: '' }); } rows = [...m.values()]; }
      rows = rows.filter((r) => r.spend > 0);
      if (!rows.length) return none();
      const back = (r: (typeof rows)[number]) => r.sales / r.spend;
      const by = q.metrics.includes('spend') ? 'spend' : q.metrics.includes('results') ? 'results' : q.metrics.includes('sales') ? 'sales' : 'return';
      const score = (r: (typeof rows)[number]) => (by === 'return' ? back(r) : r[by]);
      rows.sort((a, b) => (q.worst ? score(a) - score(b) : score(b) - score(a)));
      const f = rows[0];
      return reply([L(`${q.worst ? 'الأضعف' : 'الأفضل'}${on} ${inWhen}: ${f.name}${f.who ? ` (${f.who})` : ''}${by === 'return' ? `، بعائد ${num(back(f), 2)}x` : ''}.`, `${q.worst ? 'Weakest' : 'Best'}${on} ${inWhen}: ${f.name}${f.who ? ` (${f.who})` : ''}${by === 'return' ? `, with a ${num(back(f), 2)}x return` : ''}.`), rest(rows.length)], { ...table([q.dimension === 'platform' ? L('المنصة', 'Platform') : L('الحملة', 'Campaign'), ...(q.dimension === 'platform' ? [] : [L('العميل', 'Client')]), L('الصرف', 'Spend'), L('المبيعات', 'Sales'), L('النتائج', 'Results'), L('العائد', 'Return')], rows.map((r) => [r.name, ...(q.dimension === 'platform' ? [] : [r.who]), num(r.spend), num(r.sales), num(r.results), `${num(back(r), 2)}x`])), ...link });
    }
    const [now, before] = await Promise.all([perClient(q.period), q.compare ? perClient(q.compare) : null]);
    if (!now.length) return none();
    const sold = (l: Line) => (l.store !== null && !q.platform ? l.store : l.sales);
    const ret = (l: Line) => (l.spend > 0 ? l.sales / l.spend : 0);
    const wants = (m: string) => q.metrics.includes(m as never);
    const by: 'spend' | 'sales' | 'results' | 'roas' = wants('roas') ? 'roas' : wants('results') || wants('cpa') ? 'results' : wants('spend') && !wants('sales') ? 'spend' : wants('sales') || wants('orders') ? 'sales' : /اضعف|خسران|worst|weak|losing|perform|اداء/.test(text) ? 'roas' : 'sales';
    const score = (l: Line) => (by === 'spend' ? l.spend : by === 'sales' ? sold(l) : by === 'results' ? l.results : ret(l));
    const low = q.worst || /اضعف|خسران|اقل|worst|weak|least|lowest|losing/.test(text);
    const list = now.filter((l) => !['roas', 'results'].includes(by) || l.spend > 0).sort((a, b) => (low ? score(a) - score(b) : score(b) - score(a)));
    if (!list.length) return none();
    const totals = (lines: Line[], f: (l: Line) => number) => [...new Set(lines.map((l) => l.cur))].map((c) => [c, sum(lines.filter((l) => l.cur === c), f)] as const).filter(([, n]) => n > 0).map(([c, n]) => money(n, lang, c)).join(L(' و', ' and ')) || '0';
    const show = (l: Line) => (by === 'roas' ? `${num(ret(l), 2)}x` : by === 'results' ? num(l.results) : money(score(l), lang, l.cur));
    const ranked = u.by === 'client' || q.kind === 'rank';
    const measure = by === 'spend' ? (l: Line) => l.spend : by === 'results' ? (l: Line) => l.results : sold;
    // one change per currency: dirhams and dollars are not added together
    const changes = before ? (by === 'results' ? [''] : [...new Set(now.map((l) => l.cur))]).flatMap((c) => {
      const of = (lines: Line[]) => sum(lines.filter((l) => !c || l.cur === c), measure);
      const [a, b] = [of(now), of(before)];
      return b > 0 ? [{ c, pct: Math.round(((a - b) / b) * 100) }] : [];
    }) : [];
    const changed = changes.map(({ c, pct }) => `${pct >= 0 ? L('زيادة', 'up') : L('انخفاض', 'down')} ${num(Math.abs(pct))}%${changes.length > 1 ? ` (${c})` : ''}`).join(L(' و', ' and '));
    return reply([
      ranked ? L(`${low ? 'الأقل' : 'الأعلى'}${on} ${inWhen}: ${list[0].name} (${show(list[0])}).`, `${low ? 'Lowest' : 'Highest'}${on} ${inWhen}: ${list[0].name} (${show(list[0])}).`)
        : L(`${inWhen}${on}: الصرف ${totals(now, (l) => l.spend)}، والمبيعات ${totals(now, sold)}، والنتائج ${num(sum(now, (l) => l.results))}.`, `${inWhen[0].toUpperCase()}${inWhen.slice(1)}${on}: spend ${totals(now, (l) => l.spend)}, sales ${totals(now, sold)}, results ${num(sum(now, (l) => l.results))}.`),
      before && q.compare && (!changed ? L('لا تكفي بيانات الفترة السابقة للمقارنة.', 'There is not enough data in the earlier period to compare.') : L(`${by === 'spend' ? 'الصرف' : by === 'results' ? 'النتائج' : 'المبيعات'}: ${changed} مقارنة مع ${periodText(q.compare, today, lang)}.`, `${by === 'spend' ? 'Spend' : by === 'results' ? 'Results' : 'Sales'}: ${changed} against ${periodText(q.compare, today, lang)}.`)),
      rest(list.length),
    ], { ...table([L('العميل', 'Client'), L('الصرف', 'Spend'), L('المبيعات', 'Sales'), L('النتائج', 'Results'), L('عائد الإعلانات', 'Ad return')], list.map((l) => [l.name, money(l.spend, lang, l.cur), money(sold(l), lang, l.cur), num(l.results), l.spend > 0 && l.sales > 0 ? `${num(ret(l), 2)}x` : '—'])), ...link, suggestions: suggest(L('أفضل حملة هذا الشهر', 'Best campaign this month'), L('قارن بالشهر الماضي', 'Compare to last month')) });
  }

  // ───────────────────────── the day at a glance ─────────────────────────

  async function briefing(): Promise<Reply> {
    const base: Prisma.TaskWhereInput = { AND: [taskWhere(scope), { archivedAt: null, status: { in: ACTIVE_TASK_STATUSES } }] };
    const gulf = (d: string) => new Date(parseDateOnly(d).getTime() - 4 * 3_600_000);
    const [late, dueToday, pending, newReq, newLeads, noOwner, calls, overdueInv, leaveWait] = await Promise.all([
      countPieces({ AND: [base, pastDueWhere()] }), countPieces({ AND: [base, { dueDate: parseDateOnly(today) }] }),
      prisma.deliverable.count({ where: { AND: [deliverableWhere(scope), { status: 'PENDING_APPROVAL' }] } }), prisma.request.count({ where: { AND: [requestWhere(scope), { status: 'NEW' }] } }),
      prisma.lead.count({ where: { createdAt: { gte: gulf(today) } } }), prisma.lead.count({ where: { stage: 'NEW', accountManagerId: null } }),
      prisma.lead.findMany({ where: { meetingAt: { gte: gulf(today), lt: gulf(plus(today, 1)) } }, orderBy: { meetingAt: 'asc' }, select: { brand: true, meetingAt: true } }),
      has('invoices.view') ? prisma.invoice.count({ where: { AND: [invoiceWhere(scope), { status: { in: OUTSTANDING_INVOICE_STATUSES }, dueDate: { lt: parseDateOnly(today) } }] } }) : null,
      has('leave.approve') ? prisma.leaveRequest.count({ where: { status: 'PENDING' } }) : null,
    ]);
    let present: [string, string] | null = null;
    if (has('attendance.view_all')) { const now = new Date(), book = await loadSchedules(); const b = (await dayBoard(todayKeyFor(book.def, now), book, now)).filter((r) => nameOf.has(r.userId)); const working = b.filter((r) => !['ON_LEAVE', 'DAY_OFF', 'HOLIDAY'].includes(r.presence)); present = [L('الحضور', 'Checked in'), L(`${b.filter((r) => r.checkInAt).length} من ${working.length}`, `${b.filter((r) => r.checkInAt).length} of ${working.length}`)]; }
    const first = [late > 0 && L(`مهام متأخرة (${late})`, `${late} overdue tasks`), noOwner > 0 && L(`ليدز بدون مسؤول (${noOwner})`, `${noOwner} leads without an owner`), !!overdueInv && L(`فواتير متأخرة (${overdueInv})`, `${overdueInv} overdue invoices`), pending > 0 && L(`أعمال بانتظار موافقة العملاء (${pending})`, `${pending} items waiting for client approval`)].filter((x): x is string => !!x);
    const rows: Array<[string, string] | null | false> = [[L('مهام متأخرة', 'Overdue tasks'), String(late)], [L('مهام مطلوبة اليوم', 'Tasks due today'), String(dueToday)], [L('بانتظار موافقة العملاء', 'Waiting for clients'), String(pending)], [L('طلبات عملاء جديدة', 'New client requests'), String(newReq)], [L('ليدز اليوم', 'Leads today'), String(newLeads)], [L('ليدز بدون مسؤول', 'Leads without an owner'), String(noOwner)], overdueInv !== null && [L('فواتير متأخرة', 'Overdue invoices'), String(overdueInv)], leaveWait !== null && [L('إجازات تنتظر الرد', 'Leave to answer'), String(leaveWait)], present];
    return reply([first.length ? L(`يحتاج انتباهك: ${first.join('، ')}.`, `Needs attention: ${first.join(', ')}.`) : L('لا يوجد شيء متأخر الآن.', 'Nothing is late right now.'), calls.length > 0 && L(`اجتماعات اليوم: ${calls.map((c) => `${c.brand} ${clock(c.meetingAt!)}`).join('، ')}.`, `Meetings today: ${calls.map((c) => `${c.brand} ${clock(c.meetingAt!)}`).join(', ')}.`)], { ...table([L('البند', 'Item'), L('العدد', 'Count')], rows.filter((r): r is [string, string] => !!r)), ...to('/', 'افتح لوحة التحكم', 'Open the dashboard'), suggestions: suggest(late > 0 && L('المهام المتأخرة لكل موظف', 'Overdue tasks per person'), noOwner > 0 && L('ليدز بدون مسؤول', 'Leads without an owner')) });
  }
}
