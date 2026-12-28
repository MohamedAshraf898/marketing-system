/** The assistant's answers that are not figures: requests, tasks, projects, campaigns, messages, notes, files, posts ...
 *  Every query uses the same scope rules as the page that shows it (authz/scope.ts), so nothing internal can come out. */
import type { Prisma } from '@prisma/client';
import { approvalWhere, campaignWhere, clientTaskWhere, commentWhere, contentWhere, deliverableWhere, fileWhere, proofingWhere, projectWhere, requestWhere, type Scope } from '../../authz/scope';
import { prisma } from '../../db';
import { dayKey, endOfDayUtc, parseDateOnly } from '../../lib/dates';
import { loadProjectStats, progressOf, sortMilestonesForNext } from '../projects';
import { nearlySame, normalize, stem, WORD_CONCEPTS, type Kind, type Query } from './understand';

export interface Out { text: string[]; table?: { head: string[]; rows: string[][] }; link?: { to: string; label: string } }
export interface RecordCtx { most: (n: number) => number;
  scope: Scope; clientId: string; today: string; q: Query;
  L: (ar: string, en: string) => string;
  date: (d: Date | null | undefined, year?: boolean) => string;
  money: (n: number) => string;
  type: (t: string) => string;
  platform: (p: string) => string;
}

export const LABEL = {
  task: { TODO: ['لم تبدأ بعد', 'Not started'], IN_PROGRESS: ['قيد التنفيذ', 'In progress'], REVIEW: ['قيد المراجعة', 'In review'], BLOCKED: ['معلّقة', 'On hold'], DONE: ['منجزة', 'Done'] },
  request: { NEW: ['جديد', 'New'], IN_PROGRESS: ['قيد التنفيذ', 'In progress'], WAITING_CLIENT: ['بانتظار ردك', 'Waiting for you'], COMPLETED: ['مكتمل', 'Completed'], CANCELLED: ['ملغى', 'Cancelled'] },
  order: { AWAITING_DEPOSIT: ['بانتظار الدفعة الأولى', 'Waiting for the first payment'], DEPOSIT_PAID: ['الدفعة الأولى وصلت وقيد التأكيد', 'First payment received'], CONFIRMED: ['قيد التنفيذ', 'In progress'], BALANCE_PAID: ['مدفوع بالكامل', 'Fully paid'], CANCELLED: ['ملغى', 'Cancelled'] },
  project: { PLANNING: ['قيد التخطيط', 'Planning'], IN_PROGRESS: ['قيد التنفيذ', 'In progress'], REVIEW: ['قيد المراجعة', 'In review'], CLIENT_APPROVAL: ['بانتظار موافقتك', 'Waiting for your approval'], COMPLETED: ['مكتمل', 'Completed'], ON_HOLD: ['متوقف مؤقتًا', 'On hold'], CANCELLED: ['ملغى', 'Cancelled'] },
  campaign: { PLANNING: ['قيد التخطيط', 'Planning'], PENDING_APPROVAL: ['بانتظار الموافقة', 'Waiting for approval'], RUNNING: ['شغالة', 'Running'], PAUSED: ['متوقفة', 'Paused'], COMPLETED: ['منتهية', 'Ended'] },
  deliverable: { DRAFT: ['مسودة', 'Draft'], PENDING_APPROVAL: ['بانتظار موافقتك', 'Waiting for your approval'], APPROVED: ['تمت الموافقة', 'Approved'], CHANGES_REQUESTED: ['قيد التعديل بناءً على ملاحظاتك', 'Being changed after your notes'], PUBLISHED: ['منشور', 'Published'] },
  content: { IDEA: ['فكرة', 'Idea'], DRAFT: ['مسودة', 'Draft'], IN_REVIEW: ['قيد المراجعة', 'In review'], CLIENT_APPROVAL: ['بانتظار موافقتك', 'Waiting for your approval'], APPROVED: ['تمت الموافقة', 'Approved'], SCHEDULED: ['مجدول', 'Scheduled'], PUBLISHED: ['منشور', 'Published'], REJECTED: ['مرفوض', 'Rejected'] },
} as const;
type Group = keyof typeof LABEL;
const label = (c: RecordCtx, g: Group, s: string) => { const l = (LABEL[g] as Record<string, readonly [string, string]>)[s]; return l ? c.L(l[0], l[1]) : s; };
const cut = (s: string, n = 90) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const iso = (d: Date) => dayKey(d);
const inPeriod = (c: RecordCtx) => (c.q.periodGiven ? { gte: parseDateOnly(c.q.period.from), lte: endOfDayUtc(c.q.period.to) } : undefined);
const noDate = (c: RecordCtx) => c.L('لم يُحدَّد بعد', 'Not set yet');
const chatLink = (c: RecordCtx) => ({ to: '/chat', label: c.L('راسل مدير حسابك', 'Message your account manager') });
const byDate = <T extends { due: Date | null }>(a: T, b: T) => (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity);
const topTask = { OR: [{ parentId: null }, { parent: { is: { visibility: 'INTERNAL' as const } } }] } satisfies Prisma.TaskWhereInput;
const orderNames = (raw: string): string => { try { return (JSON.parse(raw) as Array<{ name?: string }>).map((i) => i.name).filter(Boolean).join(' + '); } catch { return ''; } };

// ───────────────────────── one thing, by its name ─────────────────────────

interface Named { kind: Kind; name: string; words: string[]; show: () => Promise<Out>; row: () => [string, string, string] }

const tokens = (s: string) => normalize(s).split(' ').filter((w) => w.length >= 3).map(stem);
/** "video", "design", "campaign" ... name a type, not a thing */
const generic = (w: string) => WORD_CONCEPTS.has(w);
const same = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && a[0] === b[0] && nearlySame(a, b));

/** The names that share the question's telling words: every one of them for one word, most of them for more. */
export function matchNames<T extends { words: string[] }>(about: string[], list: T[]): T[] {
  const asked = [...new Set(about.map(stem))];
  const telling = asked.filter((w) => !generic(w));
  if (!telling.length) return [];
  const scored = list.map((item) => {
    const hit = telling.filter((w) => item.words.some((x) => same(w, x))).length;
    return { item, hit, score: hit + asked.filter((w) => generic(w) && item.words.some((x) => same(w, x))).length * 0.3 };
  }).filter((s) => s.hit > 0 && s.hit / telling.length >= 0.5);
  const best = Math.max(0, ...scored.map((s) => s.score));
  return scored.filter((s) => s.score >= best - 0.01).map((s) => s.item);
}
export const named = (name: string) => ({ words: tokens(name) });

/** `strong`: only when two words or more of the question are in the name (used when the question already reads as something else) */
export async function findByName(c: RecordCtx, strong = false): Promise<Out | null> {
  if (!c.q.about.some((w) => !generic(stem(w)))) return null;
  const { scope, clientId, L } = c;
  const [deliverables, requests, orders, tasks, projects, campaigns, content] = await Promise.all([
    prisma.deliverable.findMany({ where: deliverableWhere(scope), orderBy: { submittedAt: 'desc' }, take: 300, select: { id: true, name: true, type: true, status: true, version: true, submittedAt: true, approvedAt: true, clientComment: true } }),
    prisma.request.findMany({ where: requestWhere(scope), orderBy: { createdAt: 'desc' }, take: 150, select: { id: true, title: true, status: true, createdAt: true, dueDate: true, completedAt: true } }),
    prisma.serviceOrder.findMany({ where: { clientId }, orderBy: { createdAt: 'desc' }, take: 50, select: { number: true, items: true, status: true, total: true, createdAt: true } }),
    prisma.task.findMany({ where: { AND: [clientTaskWhere(scope), topTask] }, orderBy: { createdAt: 'desc' }, take: 300, select: { id: true, title: true, status: true, dueDate: true, completedAt: true, project: { select: { name: true } } } }),
    prisma.project.findMany({ where: projectWhere(scope), orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, name: true, status: true, dueDate: true, completedAt: true } }),
    prisma.campaign.findMany({ where: campaignWhere(scope), orderBy: { createdAt: 'desc' }, take: 150, select: { id: true, name: true, status: true, platform: true, startDate: true, endDate: true, budget: true } }),
    prisma.contentItem.findMany({ where: contentWhere(scope), orderBy: { publishDate: 'desc' }, take: 200, select: { title: true, status: true, contentType: true, publishDate: true } }),
  ]);
  const lastNote = async (where: Prisma.CommentWhereInput) => {
    const n = await prisma.comment.findFirst({ where: { AND: [commentWhere(scope), where] }, orderBy: { createdAt: 'desc' }, select: { comment: true, authorType: true, createdAt: true } });
    return n ? [`${n.authorType === 'CLIENT' ? L('آخر تعليق منك', 'Your last comment') : L('آخر تعليق من الفريق', 'Last comment from the team')} (${c.date(n.createdAt, false)}): «${cut(n.comment)}»`] : [];
  };
  const list: Named[] = [
    ...tasks.map((t): Named => ({ kind: 'tasks', name: t.title, ...named(t.title), row: () => [L('مهمة', 'Task'), label(c, 'task', t.status), t.status === 'DONE' ? c.date(t.completedAt) : t.dueDate ? c.date(t.dueDate) : noDate(c)],
      show: async () => ({ text: [L(`مهمة «${t.title}»: ${label(c, 'task', t.status)}.`, `Task "${t.title}": ${label(c, 'task', t.status).toLowerCase()}.`), t.status === 'DONE' ? L(`انتهت في ${c.date(t.completedAt)}.`, `Finished on ${c.date(t.completedAt)}.`) : dueLine(c, t.dueDate), ...(t.project ? [L(`المشروع: ${t.project.name}.`, `Project: ${t.project.name}.`)] : [])], link: { to: `/tasks?open=${t.id}`, label: L('افتح المهمة', 'Open the task') } }) })),
    ...requests.map((r): Named => ({ kind: 'requests', name: r.title, ...named(r.title), row: () => [L('طلب', 'Request'), label(c, 'request', r.status), r.status === 'COMPLETED' ? c.date(r.completedAt) : r.dueDate ? c.date(r.dueDate) : noDate(c)],
      show: async () => ({ text: [L(`طلبك «${r.title}»: ${label(c, 'request', r.status)}.`, `Your request "${r.title}": ${label(c, 'request', r.status).toLowerCase()}.`), r.status === 'COMPLETED' ? L(`اكتمل في ${c.date(r.completedAt)}.`, `Completed on ${c.date(r.completedAt)}.`) : r.status === 'CANCELLED' ? '' : dueLine(c, r.dueDate), L(`أرسلته في ${c.date(r.createdAt)}.`, `You sent it on ${c.date(r.createdAt)}.`), ...(await lastNote({ requestId: r.id }))].filter(Boolean), link: { to: `/requests/${r.id}`, label: L('افتح الطلب', 'Open the request') } }) })),
    ...orders.map((o): Named => { const name = orderNames(o.items); return { kind: 'requests', name, ...named(name), row: () => [L('طلب خدمة', 'Service order'), label(c, 'order', o.status), '—'],
      show: async () => ({ text: [L(`طلب الخدمة رقم ${o.number} «${name}»: ${label(c, 'order', o.status)}.`, `Service order ${o.number} "${name}": ${label(c, 'order', o.status).toLowerCase()}.`), L(`الإجمالي ${c.money(o.total)}.`, `Total ${c.money(o.total)}.`)], link: { to: '/menu?tab=orders', label: L('افتح طلبات الخدمات', 'Open service orders') } }) }; }),
    ...deliverables.map((d): Named => ({ kind: 'work', name: d.name, ...named(d.name), row: () => [c.type(d.type), label(c, 'deliverable', d.status), c.date(d.submittedAt)],
      show: async () => ({ text: [L(`«${d.name}» (${c.type(d.type)}): ${label(c, 'deliverable', d.status)}.`, `"${d.name}" (${c.type(d.type)}): ${label(c, 'deliverable', d.status).toLowerCase()}.`), L(`أُرسل إليك في ${c.date(d.submittedAt)}${d.version > 1 ? `، والنسخة الحالية رقم ${d.version}` : ''}.`, `Sent to you on ${c.date(d.submittedAt)}${d.version > 1 ? `, now version ${d.version}` : ''}.`), ...(d.clientComment ? [L(`آخر ملاحظة منك: «${cut(d.clientComment)}»`, `Your last note: "${cut(d.clientComment)}"`)] : await lastNote({ deliverableId: d.id }))], link: { to: `/deliverables/${d.id}`, label: L('افتح العمل', 'Open it') } }) })),
    ...projects.map((p): Named => ({ kind: 'projects', name: p.name, ...named(p.name), row: () => [L('مشروع', 'Project'), label(c, 'project', p.status), p.dueDate ? c.date(p.dueDate) : noDate(c)], show: () => oneProject(c, p) })),
    ...campaigns.map((x): Named => ({ kind: 'campaigns', name: x.name, ...named(x.name), row: () => [L('حملة', 'Campaign'), label(c, 'campaign', x.status), x.endDate ? c.date(x.endDate) : noDate(c)],
      show: async () => ({ text: [L(`حملة «${x.name}» على ${c.platform(x.platform)}: ${label(c, 'campaign', x.status)}.`, `Campaign "${x.name}" on ${c.platform(x.platform)}: ${label(c, 'campaign', x.status).toLowerCase()}.`), x.endDate ? L(`تاريخ الانتهاء: ${c.date(x.endDate)}.`, `End date: ${c.date(x.endDate)}.`) : L('ليس لها تاريخ انتهاء محدد.', 'It has no end date set.'), ...(x.budget > 0 ? [L(`الميزانية: ${c.money(x.budget)}.`, `Budget: ${c.money(x.budget)}.`)] : [])], link: { to: `/campaigns/${x.id}`, label: L('افتح الحملة', 'Open the campaign') } }) })),
    ...content.map((x): Named => ({ kind: 'upcoming', name: x.title, ...named(x.title), row: () => [c.type(x.contentType), label(c, 'content', x.status), c.date(x.publishDate)],
      show: async () => ({ text: [L(`«${x.title}»: ${label(c, 'content', x.status)}.`, `"${x.title}": ${label(c, 'content', x.status).toLowerCase()}.`), x.publishDate ? L(`موعد النشر: ${c.date(x.publishDate)}.`, `Publish date: ${c.date(x.publishDate)}.`) : L('لم يُحدَّد موعد النشر بعد.', 'No publish date yet.')], link: { to: '/content', label: L('خطة المحتوى', 'Content plan') } }) })),
  ];
  let hits = matchNames(c.q.about, list);
  if (strong) { const asked = [...new Set(c.q.about.map(stem))]; hits = hits.filter((h) => { const n = asked.filter((w) => h.words.some((x) => same(w, x))).length; return n >= 2 && n >= h.words.length * 0.6; }); }
  // "when will the project X ...": the type that was asked for comes first
  const typed = hits.filter((h) => h.kind === c.q.kind);
  if (typed.length) hits = typed;
  // a design that is also on the content calendar is one thing
  else if (hits.some((h) => h.kind === 'work')) hits = hits.filter((h) => h.kind !== 'upcoming' || !hits.some((x) => x.kind === 'work' && normalize(x.name) === normalize(h.name)));
  if (!hits.length) return null;
  if (hits.length === 1) return hits[0].show();
  if (hits.length > 12) return null;
  return { text: [L(`وجدت ${hits.length} نتائج مطابقة:`, `I found ${hits.length} matches:`)], table: { head: [L('الاسم', 'Name'), L('النوع', 'Type'), L('الحالة', 'Status'), L('التاريخ', 'Date')], rows: hits.slice(0, c.most(8)).map((h) => [h.name, ...h.row()]) } };
}

const dueLine = (c: RecordCtx, due: Date | null) => !due ? c.L('لم يُحدَّد موعد التسليم بعد. يستطيع مدير حسابك تأكيده لك.', 'No delivery date is set yet. Your account manager can confirm it.')
  : iso(due) < c.today ? c.L(`كان الموعد ${c.date(due)}، أي أنها متأخرة. راسل مدير حسابك لموعد جديد.`, `It was due on ${c.date(due)}, so it is late. Ask your account manager for a new date.`) : c.L(`موعد التسليم: ${c.date(due)}.`, `Delivery date: ${c.date(due)}.`);

async function oneProject(c: RecordCtx, p: { id: string; name: string; status: Prisma.ProjectGetPayload<object>['status']; dueDate: Date | null; completedAt: Date | null }): Promise<Out> {
  const { L } = c;
  const [stats, milestones] = await Promise.all([loadProjectStats([p.id]), prisma.milestone.findMany({ where: { projectId: p.id }, orderBy: { position: 'asc' }, select: { title: true, dueDate: true, completedAt: true, position: true } })]);
  const next = sortMilestonesForNext(milestones.filter((m) => !m.completedAt))[0];
  return {
    text: [L(`مشروع «${p.name}»: ${label(c, 'project', p.status)}، ونسبة الإنجاز ${progressOf(stats.get(p.id)!, p.status)}%.`, `Project "${p.name}": ${label(c, 'project', p.status).toLowerCase()}, ${progressOf(stats.get(p.id)!, p.status)}% done.`),
      p.status === 'COMPLETED' ? L(`اكتمل في ${c.date(p.completedAt)}.`, `Completed on ${c.date(p.completedAt)}.`) : dueLine(c, p.dueDate),
      ...(next ? [L(`المرحلة التالية: ${next.title}${next.dueDate ? ` (${c.date(next.dueDate)})` : ''}.`, `Next stage: ${next.title}${next.dueDate ? ` (${c.date(next.dueDate)})` : ''}.`)] : [])],
    ...(milestones.length > 1 ? { table: { head: [L('المرحلة', 'Stage'), L('الموعد', 'Due'), L('الحالة', 'Status')], rows: milestones.slice(0, c.most(8)).map((m) => [m.title, m.dueDate ? c.date(m.dueDate, false) : '—', m.completedAt ? L('تمت', 'Done') : L('لم تكتمل', 'Not done')]) } } : {}),
    link: { to: `/projects/${p.id}`, label: L('افتح المشروع', 'Open the project') },
  };
}

// ───────────────────────── lists ─────────────────────────

/** Everything the client asked for: requests, service orders and the tasks shared with them, with the date of each. */
export async function requestsAnswer(c: RecordCtx): Promise<Out> {
  const { scope, clientId, L, q } = c;
  const done = q.state === 'done';
  const [requests, orders, tasks] = await Promise.all([
    prisma.request.findMany({ where: { AND: [requestWhere(scope), { status: { in: done ? ['COMPLETED'] : ['NEW', 'IN_PROGRESS', 'WAITING_CLIENT'] } }] }, orderBy: { createdAt: 'desc' }, take: 50, select: { title: true, status: true, dueDate: true, completedAt: true } }),
    prisma.serviceOrder.findMany({ where: { clientId, status: { in: done ? ['BALANCE_PAID'] : ['AWAITING_DEPOSIT', 'DEPOSIT_PAID', 'CONFIRMED'] } }, orderBy: { createdAt: 'desc' }, take: 20, select: { items: true, status: true } }),
    prisma.task.findMany({ where: { AND: [clientTaskWhere(scope), topTask, { status: done ? 'DONE' : { not: 'DONE' } }] }, orderBy: { dueDate: 'asc' }, take: 50, select: { title: true, status: true, dueDate: true, completedAt: true } }),
  ]);
  let rows = [
    ...requests.map((r) => ({ name: r.title, status: label(c, 'request', r.status), due: done ? r.completedAt : r.dueDate, waiting: r.status === 'WAITING_CLIENT' })),
    ...orders.map((o) => ({ name: orderNames(o.items), status: label(c, 'order', o.status), due: null as Date | null, waiting: o.status === 'AWAITING_DEPOSIT' })),
    ...tasks.map((t) => ({ name: t.title, status: label(c, 'task', t.status), due: done ? t.completedAt : t.dueDate, waiting: false })),
  ].sort(byDate);
  const late = done ? [] : rows.filter((r) => r.due && iso(r.due) < c.today);
  if (q.state === 'late') rows = late;
  const link = { to: '/requests', label: L('كل الطلبات', 'All requests') };
  if (!rows.length) return { text: [q.state === 'late' ? L('لا يوجد شيء متأخر من طلباتك.', 'None of your requests is late.') : done ? L('لا توجد طلبات مكتملة بعد.', 'No completed requests yet.') : L('ليس لديك طلبات مفتوحة الآن.', 'You have no open requests right now.')], link };
  const next = rows.find((r) => r.due && iso(r.due) >= c.today);
  const text = [done ? L(`المكتمل من طلباتك: ${rows.length}.`, `Completed: ${rows.length}.`) : L(`لديك ${rows.length} قيد العمل${next ? `، وأقرب موعد: «${next.name}» في ${c.date(next.due)}` : ''}.`, `${rows.length} in the works${next ? `. The next one: "${next.name}" on ${c.date(next.due)}` : ''}.`)];
  if (late.length && q.state !== 'late') text.push(L(`تجاوز الموعد: ${late.length}. راسل مدير حسابك لموعد جديد.`, `Past the due date: ${late.length}. Ask your account manager for a new date.`));
  const undated = done ? 0 : rows.filter((r) => !r.due).length;
  if (undated && q.when) text.push(L(`بدون موعد محدد: ${undated}. يستطيع مدير حسابك تأكيد الموعد.`, `No date set yet: ${undated}. Your account manager can confirm it.`));
  const waiting = rows.filter((r) => r.waiting).length;
  if (waiting) text.push(L(`بانتظار خطوة منك: ${waiting}.`, `Waiting for you: ${waiting}.`));
  return { text, table: { head: [L('الطلب', 'Item'), L('الحالة', 'Status'), done ? L('اكتمل في', 'Done on') : L('الموعد', 'Due')], rows: rows.slice(0, c.most(12)).map((r) => [r.name, r.status, r.due ? c.date(r.due, false) : noDate(c)]) }, link: (late.length || undated) && q.when ? chatLink(c) : link };
}

export async function tasksAnswer(c: RecordCtx): Promise<Out> {
  const { scope, L, q } = c;
  const all = await prisma.task.findMany({ where: { AND: [clientTaskWhere(scope), topTask] }, orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }], take: 300, select: { title: true, status: true, dueDate: true, completedAt: true } });
  const link = chatLink(c); // clients have no task list page
  if (!all.length) return { text: [L('لا توجد مهام مشتركة معك الآن.', 'No tasks are shared with you right now.')], link };
  const open = all.filter((t) => t.status !== 'DONE');
  const late = open.filter((t) => t.dueDate && iso(t.dueDate) < c.today);
  const done = all.filter((t) => t.status === 'DONE').sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0)).filter((t) => !q.periodGiven || (t.completedAt && iso(t.completedAt) >= q.period.from && iso(t.completedAt) <= q.period.to));
  const list = q.state === 'late' ? late : q.state === 'done' ? done : open;
  const next = open.find((t) => t.dueDate && iso(t.dueDate) >= c.today);
  const text = q.state === 'late' ? [late.length ? L(`المهام المتأخرة: ${late.length}.`, `Late tasks: ${late.length}.`) : L('لا توجد مهام متأخرة.', 'No tasks are late.')]
    : q.state === 'done' ? [L(`المهام المنجزة: ${done.length}.`, `Finished tasks: ${done.length}.`)]
      : [L(`المهام المفتوحة: ${open.length}، والمنجزة: ${done.length}${late.length ? `، والمتأخرة: ${late.length}` : ''}.`, `Open: ${open.length}, finished: ${done.length}${late.length ? `, late: ${late.length}` : ''}.`), ...(next ? [L(`أقرب موعد: «${next.title}» في ${c.date(next.dueDate)}.`, `The next one: "${next.title}" on ${c.date(next.dueDate)}.`)] : [])];
  return { text, ...(list.length ? { table: { head: [L('المهمة', 'Task'), L('الحالة', 'Status'), q.state === 'done' ? L('أُنجزت في', 'Done on') : L('الموعد', 'Due')], rows: list.slice(0, c.most(10)).map((t) => [t.title, label(c, 'task', t.status), (q.state === 'done' ? t.completedAt : t.dueDate) ? c.date(q.state === 'done' ? t.completedAt : t.dueDate, false) : noDate(c)]) } } : {}), link };
}

export async function projectsAnswer(c: RecordCtx): Promise<Out> {
  const { scope, L } = c;
  const list = await prisma.project.findMany({ where: projectWhere(scope), orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, name: true, status: true, dueDate: true, completedAt: true } });
  const link = chatLink(c); // clients have no project list page
  if (!list.length) return { text: [L('لا توجد مشاريع في حسابك الآن.', 'There are no projects in your account right now.')], link };
  const open = list.filter((p) => !['COMPLETED', 'CANCELLED'].includes(p.status));
  if (open.length === 1) return oneProject(c, open[0]);
  const shown = open.length ? open : list;
  const stats = await loadProjectStats(shown.map((p) => p.id));
  return { text: [open.length ? L(`مشاريعك الجارية: ${open.length}.`, `Projects under way: ${open.length}.`) : L('كل مشاريعك مكتملة.', 'All your projects are finished.')], table: { head: [L('المشروع', 'Project'), L('الإنجاز', 'Done'), L('الحالة', 'Status'), L('التسليم', 'Due')], rows: shown.slice(0, c.most(8)).map((p) => [p.name, `${progressOf(stats.get(p.id)!, p.status)}%`, label(c, 'project', p.status), p.dueDate ? c.date(p.dueDate, false) : noDate(c)]) }, link };
}

export async function campaignsAnswer(c: RecordCtx): Promise<Out> {
  const { scope, L, q } = c;
  const list = await prisma.campaign.findMany({ where: { AND: [campaignWhere(scope), q.platform ? { platform: q.platform } : {}] }, orderBy: { createdAt: 'desc' }, take: 100, select: { name: true, platform: true, status: true, endDate: true, budget: true } });
  const link = { to: '/meta', label: L('افتح نتائج الإعلانات', 'Open ad results') };
  if (!list.length) return { text: [L('لا توجد حملات في حسابك الآن.', 'There are no campaigns in your account right now.')], link };
  const running = list.filter((x) => x.status === 'RUNNING');
  const paused = list.filter((x) => x.status === 'PAUSED');
  const shown = [...running, ...list.filter((x) => x.status !== 'RUNNING')].slice(0, running.length > 6 ? running.length : 8).slice(0, 10);
  return { text: [L(`الحملات الشغالة الآن${q.platform ? ` على ${c.platform(q.platform)}` : ''}: ${running.length}${paused.length ? `، والمتوقفة: ${paused.length}` : ''}.`, `Running now${q.platform ? ` on ${c.platform(q.platform)}` : ''}: ${running.length}${paused.length ? `, paused: ${paused.length}` : ''}.`)],
    table: { head: [L('الحملة', 'Campaign'), L('الحالة', 'Status'), L('الميزانية', 'Budget'), L('تنتهي', 'Ends')], rows: shown.map((x) => [x.name, label(c, 'campaign', x.status), x.budget > 0 ? c.money(x.budget) : '—', x.endDate ? c.date(x.endDate, false) : '—']) }, link };
}

export async function messagesAnswer(c: RecordCtx): Promise<Out> {
  const { scope, clientId, L, q } = c;
  const [read, rows] = await Promise.all([
    prisma.chatRead.findUnique({ where: { clientId_userId: { clientId, userId: scope.userId } }, select: { readAt: true } }),
    prisma.chatMessage.findMany({ where: { clientId, ...(q.periodGiven ? { createdAt: inPeriod(c) } : {}) }, orderBy: { createdAt: 'desc' }, take: 300, select: { senderId: true, body: true, createdAt: true, audioDurationMs: true, fileId: true } }),
  ]);
  const link = { to: '/chat', label: L('افتح المحادثة', 'Open the chat') };
  if (!rows.length) return { text: [q.periodGiven ? L('لا توجد رسائل في هذه الفترة.', 'There are no messages in that period.') : L('لا توجد رسائل في المحادثة بعد.', 'There are no messages in the chat yet.')], link };
  const people = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.senderId))] } }, select: { id: true, name: true, role: true } })).map((u) => [u.id, u]));
  const fromTeam = (r: (typeof rows)[number]) => people.get(r.senderId)?.role !== 'CLIENT';
  const unread = rows.filter((r) => fromTeam(r) && (!read || r.createdAt > read.readAt)).length;
  const say = (r: (typeof rows)[number]) => (r.audioDurationMs ? L('رسالة صوتية', 'Voice message') : r.body ? cut(r.body, 140) : L('ملف مرفق', 'Attached file'));
  // "what did you tell me about the budget?"
  const telling = q.about.map(stem).filter((w) => !/^(قال|قلت|كتب|كاتب|رد|كلم|رسا|رسال|محادث|شات|مدير|اكاونت|مانجر|حساب|فريق|جديد|بعت|ارسل|said|say|told|tell|repl|messag|chat|manager|new|unread|write|wrote|anyon)/.test(w));
  const about = telling.length ? rows.filter((r) => { const t = tokens(r.body); return telling.some((w) => t.some((x) => same(w, x))); }) : [];
  const shown = (about.length ? about : rows).slice(0, 5);
  const last = rows.find(fromTeam);
  const text = about.length ? [L(`رسائل المحادثة التي ذكرت ذلك: ${about.length}.`, `Chat messages that mention it: ${about.length}.`)]
    : [last ? L(`آخر رسالة من الفريق (${c.date(last.createdAt, false)}): «${say(last)}»`, `Last message from the team (${c.date(last.createdAt, false)}): "${say(last)}"`) : L('لم يكتب الفريق في المحادثة بعد.', 'The team has not written in the chat yet.'), unread ? L(`رسائل لم تقرأها: ${unread}.`, `Unread messages: ${unread}.`) : L('لا توجد رسائل غير مقروءة.', 'No unread messages.')];
  return { text, table: { head: [L('من', 'From'), L('الرسالة', 'Message'), L('التاريخ', 'Date')], rows: shown.map((r) => [fromTeam(r) ? people.get(r.senderId)?.name ?? L('الفريق', 'Team') : L('أنت', 'You'), say(r), c.date(r.createdAt, false)]) }, link };
}

export async function commentsAnswer(c: RecordCtx): Promise<Out> {
  const { scope, L } = c;
  const created = inPeriod(c);
  const when = created ? { createdAt: created } : {};
  const [comments, decisions, pins, changing] = await Promise.all([
    prisma.comment.findMany({ where: { AND: [commentWhere(scope), when] }, orderBy: { createdAt: 'desc' }, take: 10, select: { comment: true, authorType: true, createdAt: true, deliverable: { select: { name: true } }, request: { select: { title: true } }, project: { select: { name: true } } } }),
    prisma.approval.findMany({ where: { AND: [approvalWhere(scope), when, { comment: { not: null } }] }, orderBy: { createdAt: 'desc' }, take: 10, select: { comment: true, createdAt: true, deliverable: { select: { name: true } } } }),
    prisma.proofingComment.findMany({ where: { AND: [proofingWhere(scope), when] }, orderBy: { createdAt: 'desc' }, take: 10, select: { comment: true, authorType: true, createdAt: true, resolved: true, deliverable: { select: { name: true } } } }),
    prisma.deliverable.findMany({ where: { AND: [deliverableWhere(scope), { status: 'CHANGES_REQUESTED' }] }, select: { name: true } }),
  ]);
  const rows = [
    ...comments.map((x) => ({ at: x.createdAt, on: x.deliverable?.name ?? x.request?.title ?? x.project?.name ?? '—', mine: x.authorType === 'CLIENT', text: x.comment })),
    ...decisions.filter((x) => x.comment?.trim()).map((x) => ({ at: x.createdAt, on: x.deliverable.name, mine: true, text: x.comment! })),
    ...pins.map((x) => ({ at: x.createdAt, on: x.deliverable.name, mine: x.authorType === 'CLIENT', text: `${x.comment}${x.resolved ? L(' (تم)', ' (done)') : ''}` })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime()).filter((r, i, all) => all.findIndex((o) => o.on === r.on && o.text === r.text) === i);
  const link = { to: '/deliverables', label: L('كل الأعمال', 'All deliverables') };
  const text = [changing.length ? L(`قيد التعديل بناءً على ملاحظاتك: ${changing.map((d) => d.name).slice(0, 4).join('، ')}.`, `Being changed after your notes: ${changing.map((d) => d.name).slice(0, 4).join(', ')}.`) : L('لا توجد تعديلات مفتوحة الآن.', 'No changes are open right now.')];
  if (!rows.length) return { text: [...text, L('لا توجد تعليقات مسجلة.', 'There are no comments.')], link };
  return { text: [...text, L('آخر التعليقات:', 'Latest comments:')], table: { head: [L('على', 'On'), L('التعليق', 'Comment'), L('من', 'From'), L('التاريخ', 'Date')], rows: rows.slice(0, c.most(6)).map((r) => [r.on, cut(r.text, 80), r.mine ? L('أنت', 'You') : L('الفريق', 'Team'), c.date(r.at, false)]) }, link };
}

export async function filesAnswer(c: RecordCtx): Promise<Out> {
  const { scope, L, q } = c;
  const created = inPeriod(c);
  const all = await prisma.file.findMany({ where: { AND: [fileWhere(scope), created ? { createdAt: created } : {}] }, orderBy: { createdAt: 'desc' }, take: 300, select: { fileName: true, createdAt: true, deliverable: { select: { name: true } } } });
  const link = { to: '/files?tab=files', label: L('افتح الملفات', 'Open files') };
  const hits = matchNames(q.about, all.map((f) => ({ ...f, ...named(`${f.fileName.replace(/[._-]+/g, ' ')} ${f.deliverable?.name ?? ''}`) })));
  const list = hits.length ? hits : all;
  if (!list.length) return { text: [L('لا توجد ملفات مشتركة معك حتى الآن.', 'No files are shared with you yet.')], link };
  return { text: [hits.length ? L(`الملفات المطابقة: ${hits.length}.`, `Matching files: ${hits.length}.`) : L('أحدث الملفات في حسابك:', 'The latest files in your account:')], table: { head: [L('الملف', 'File'), L('التاريخ', 'Date')], rows: list.slice(0, c.most(8)).map((f) => [f.fileName, c.date(f.createdAt)]) }, link };
}

export async function postsAnswer(c: RecordCtx): Promise<Out> {
  const { clientId, L, q } = c;
  const latest = q.state === 'last' && !q.metrics.length;
  const posts = await prisma.socialPost.findMany({ where: { clientId, ...(q.periodGiven ? { postedAt: inPeriod(c) } : {}) }, orderBy: { postedAt: 'desc' }, take: 300, select: { channel: true, caption: true, postedAt: true, reach: true, likes: true, comments: true, engagement: true } });
  const link = { to: '/meta', label: L('افتح نتائج الإعلانات', 'Open ad results') };
  if (!posts.length) return { text: [q.periodGiven ? L('لا توجد منشورات مسجلة في هذه الفترة.', 'There are no posts recorded in that period.') : L('لا توجد منشورات مسجلة بعد. تظهر هنا بعد ربط حساباتك.', 'There are no posts recorded yet. They show up once your accounts are connected.')], link };
  const list = latest ? posts : [...posts].sort((a, b) => (q.worst ? a.engagement - b.engagement : b.engagement - a.engagement));
  const top = list[0];
  const name = (p: (typeof posts)[number]) => cut(p.caption || L('منشور بدون نص', 'Post without text'), 50);
  return { text: [L(`${latest ? 'آخر منشور' : q.worst ? 'أقل منشور تفاعلًا' : 'أكثر منشور تفاعلًا'}: «${name(top)}» في ${c.date(top.postedAt)}.`, `${latest ? 'Latest post' : q.worst ? 'Weakest post' : 'Best post'}: "${name(top)}" on ${c.date(top.postedAt)}.`),
    L(`التفاعل ${top.engagement.toLocaleString('en-US')}، والوصول ${top.reach.toLocaleString('en-US')}، والإعجابات ${top.likes.toLocaleString('en-US')}، والتعليقات ${top.comments.toLocaleString('en-US')}.`, `Engagement ${top.engagement.toLocaleString('en-US')}, reach ${top.reach.toLocaleString('en-US')}, likes ${top.likes.toLocaleString('en-US')}, comments ${top.comments.toLocaleString('en-US')}.`)],
    table: { head: [L('المنشور', 'Post'), L('التفاعل', 'Engagement'), L('الوصول', 'Reach'), L('التاريخ', 'Date')], rows: list.slice(0, c.most(5)).map((p) => [name(p), p.engagement.toLocaleString('en-US'), p.reach.toLocaleString('en-US'), c.date(p.postedAt, false)]) }, link };
}

export async function newsAnswer(c: RecordCtx): Promise<Out> {
  const { scope, clientId, L, q } = c;
  const from = q.periodGiven ? parseDateOnly(q.period.from) : new Date(parseDateOnly(c.today).getTime() - 6 * 86_400_000);
  const since = { gte: from };
  const [work, waiting, notes, messages, files, tasks, content] = await Promise.all([
    prisma.deliverable.findMany({ where: { AND: [deliverableWhere(scope), { submittedAt: since }] }, orderBy: { submittedAt: 'desc' }, select: { name: true } }),
    prisma.deliverable.count({ where: { AND: [deliverableWhere(scope), { status: 'PENDING_APPROVAL' }] } }),
    prisma.comment.count({ where: { AND: [commentWhere(scope), { createdAt: since, authorType: 'TEAM' }] } }),
    prisma.chatMessage.count({ where: { clientId, createdAt: since, senderId: { not: scope.userId } } }),
    prisma.file.count({ where: { AND: [fileWhere(scope), { createdAt: since }] } }),
    prisma.task.count({ where: { AND: [clientTaskWhere(scope), { status: 'DONE', completedAt: since }] } }),
    prisma.contentItem.count({ where: { AND: [contentWhere(scope), { publishDate: { gte: parseDateOnly(c.today), lte: new Date(parseDateOnly(c.today).getTime() + 7 * 86_400_000) } }] } }),
  ]);
  const rows: string[][] = [];
  const add = (n: number, ar: string, en: string) => { if (n) rows.push([L(ar, en), String(n)]); };
  add(work.length, 'أعمال وصلتك', 'Work sent to you'); add(waiting, 'بانتظار موافقتك', 'Waiting for your approval'); add(tasks, 'مهام أُنجزت', 'Tasks finished'); add(messages, 'رسائل في المحادثة', 'Chat messages'); add(notes, 'تعليقات من الفريق', 'Comments from the team'); add(files, 'ملفات جديدة', 'New files'); add(content, 'محتوى مجدول خلال 7 أيام', 'Content scheduled in the next 7 days');
  const span = q.periodGiven ? L(`منذ ${c.date(from)}`, `since ${c.date(from)}`) : L('خلال آخر 7 أيام', 'in the last 7 days');
  if (!rows.length) return { text: [L(`لا يوجد جديد ${span}.`, `Nothing new ${span}.`)] };
  return { text: [L(`الجديد في حسابك ${span}:`, `New in your account ${span}:`), ...(work.length ? [L(`آخر ما وصلك: «${work[0].name}».`, `The latest: "${work[0].name}".`)] : [])], table: { head: [L('الجديد', 'What'), L('العدد', 'Count')], rows } };
}
