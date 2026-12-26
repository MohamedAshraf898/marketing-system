import {
  BarChart3, Building2, CalendarDays, CheckCircle2, ClipboardCheck, ClipboardList, Clock, FileSignature, FolderKanban, FolderOpen, Gauge, LayoutDashboard, LifeBuoy, Megaphone,
  Palette, Receipt, ScrollText, UserCog, Users, CalendarRange, CalendarCheck2, ListTodo, UsersRound, Radar, FileBarChart, Activity, Calculator, TrendingUp, ShoppingBag, Briefcase, Inbox, Bell, Settings, type LucideIcon,
} from 'lucide-react';
import { MessagesSquare, MessageCircleMore } from 'lucide-react';
import { BookOpen, MessageSquareWarning } from 'lucide-react';
import { ShoppingCart, UtensilsCrossed, Magnet } from 'lucide-react';
import type { JobRole, Role } from '@shared/enums';
import { defaultPermissionsFor } from '@shared/permissions';
import type { TKey } from '@/i18n';

/** `perm`: staff need this permission to see the item (UI only - the API enforces it). CLIENT users ignore `perm`. */
export interface NavItem { to: string; icon: LucideIcon; label: TKey; end?: boolean; perm?: string; anyPerm?: string[]; roles?: Role[]; ecommerceClient?: boolean; onboardingClient?: boolean }
export interface NavSection { title?: TKey; items: NavItem[] }

const I = (to: string, icon: LucideIcon, label: TKey, extra: Partial<NavItem> = {}): NavItem => ({ to, icon, label, ...extra });

const dashboard = I('/', LayoutDashboard, 'nav.dashboard', { end: true });
const clients = I('/clients', Users, 'nav.clients', { perm: 'clients.view' });
const projects = I('/projects', FolderKanban, 'nav.projects', { perm: 'projects.view' });
const tasks = I('/tasks', ClipboardList, 'nav.tasks', { perm: 'tasks.view' });
const campaigns = I('/campaigns', Megaphone, 'nav.campaigns', { perm: 'campaigns.view' });
const content = I('/content', CalendarRange, 'nav.content', { perm: 'content.view' });
const deliverables = I('/deliverables', Palette, 'nav.deliverables');
const approvals = I('/approvals', CheckCircle2, 'nav.approvals');
const requests = I('/requests', LifeBuoy, 'nav.requests');
const calendar = I('/calendar', CalendarDays, 'nav.calendar');
const reports = I('/reports', BarChart3, 'nav.reports', { perm: 'reports.view' });
const files = I('/files', FolderOpen, 'nav.files');
const contracts = I('/contracts', FileSignature, 'nav.contracts', { perm: 'contracts.view' });
const invoices = I('/invoices', Receipt, 'nav.invoices', { perm: 'invoices.view' });
const time = I('/time', Clock, 'nav.time', { perm: 'time.track' });
const workload = I('/workload', Gauge, 'nav.workload', { perm: 'workload.view' });
const jobBook = I('/job-book', BookOpen, 'nav.jobBook', { roles: ['TEAM', 'ADMIN'] });
const complaints = I('/complaints', MessageSquareWarning, 'nav.complaints', { roles: ['TEAM', 'ADMIN'] });
const accountManager = I('/account-manager', Briefcase, 'nav.accountManager', { roles: ['ADMIN', 'TEAM'] }); // ACCOUNT_MANAGER / OPERATIONS_MANAGER menus
const adminAccountManager = { ...accountManager, roles: ['ADMIN'] as Role[] }; // default menu: administrators only
const onboarding = I('/onboarding', ClipboardCheck, 'nav.onboarding', { perm: 'clients.view' });
const myTasks = I('/my-tasks', ListTodo, 'nav.myTasks', { perm: 'tasks.view' });
const teamTasks = I('/team-tasks', UsersRound, 'nav.teamTasks', { perm: 'tasks.view_team' });
const attendance = I('/attendance', CalendarCheck2, 'nav.attendance', { anyPerm: ['attendance.track', 'attendance.view_all', 'leave.approve'] });
const teamOverview = I('/team-overview', Radar, 'nav.teamOverview', { anyPerm: ['attendance.view_all', 'workload.view', 'tasks.view_team'] });
const teamReports = I('/team-reports', FileBarChart, 'nav.teamReports', { anyPerm: ['attendance.view_all', 'tasks.view_team'] });
const clientTasks = I('/tasks', ClipboardList, 'nav.tasks');
const users = I('/users', UserCog, 'nav.users', { roles: ['ADMIN'] });
const meta = I('/meta', Activity, 'nav.meta', { perm: 'meta.view' });
const clientMeta = I('/meta', Activity, 'nav.meta');
const shopify = I('/shopify', ShoppingBag, 'nav.shopify', { perm: 'shopify.view' });
const clientShopify = I('/shopify', ShoppingBag, 'nav.shopify');
const performance = I('/performance', TrendingUp, 'nav.performance', { perm: 'performance.view' });
const chat = I('/chat', MessagesSquare, 'nav.chat'); // catalogChat: client <-> agency chat (unread badge in AppShell)
const teamChat = I('/team-chat', MessageCircleMore, 'nav.teamChat', { roles: ['ADMIN', 'TEAM'] }); // teamChat: internal staff chat (unread badge in AppShell)
const profit = I('/profit', Calculator, 'nav.profit', { anyPerm: ['profit.view', 'shopify.view'] });
const clientIntake = I('/welcome', ClipboardCheck, 'nav.intake', { onboardingClient: true }); // the registration form: new clients (ONBOARDING) only
const clientProfit = I('/profit', Calculator, 'nav.profit', { ecommerceClient: true }); // CLIENT users with an e-commerce store only
const accounting = I('/accounting', Calculator, 'nav.accounting', { anyPerm: ['profit.view', 'expenses.view', 'budgets.manage'] });
const myRequests = I('/my-requests', Inbox, 'nav.myRequests', { roles: ['TEAM'] });
const serviceMenu = I('/menu', UtensilsCrossed, 'nav.menu', { perm: 'clients.view' }); // catalogMenu: order services (clients: always)
const leads = I('/leads', Magnet, 'nav.leads', { roles: ['ADMIN', 'TEAM'] }); // website leads: ADMIN, OPERATIONS_MANAGER, ACCOUNT_MANAGER (API scopes)
const serviceOrders = I('/orders', ShoppingCart, 'nav.orders', { perm: 'clients.view' });
const notificationsNav = I('/notifications', Bell, 'nav.notifications');
const settingsNav = I('/settings', Settings, 'nav.settings');
export const auditNav = I('/audit-log', ScrollText, 'nav.auditLog', { roles: ['ADMIN'] });
void Building2;

/**
 * A short, focused menu for each job role (only what that person works with every day). Everything is still filtered by
 * permissions, so an administrator who grants extra permissions can also open those pages from search / links.
 */
const JOB_MENUS: Record<JobRole, NavSection[]> = {
  OPERATIONS_MANAGER: [
    { items: [dashboard, accountManager, leads, chat, performance, teamOverview, teamTasks, workload, projects, clients] },
    { title: 'nav.section.tasks', items: [myTasks, tasks] },
    { title: 'nav.section.team', items: [attendance, time, teamReports, onboarding] },
    { items: [meta, shopify, approvals, requests, calendar] },
  ],
  ACCOUNT_MANAGER: [
    { items: [dashboard, accountManager, leads, chat, clients, projects, campaigns, meta, shopify, content, approvals, requests, reports] },
    { title: 'nav.section.tasks', items: [myTasks, tasks, teamTasks] },
    { title: 'nav.section.team', items: [workload, attendance, time] },
    { title: 'nav.section.finance', items: [accounting, profit, contracts, invoices, serviceOrders, serviceMenu] },
  ],
  WEB_DEVELOPER: [
    { items: [dashboard, myTasks, tasks, projects, requests, files, calendar] },
    { title: 'nav.section.team', items: [attendance, time] },
  ],
  DESIGNER: [
    { items: [dashboard, myTasks, tasks, content, deliverables, approvals, files, calendar] },
    { title: 'nav.section.team', items: [attendance, time] },
  ],
  VIDEO_EDITOR: [
    { items: [dashboard, myTasks, tasks, content, deliverables, approvals, files, calendar] },
    { title: 'nav.section.team', items: [attendance, time] },
  ],
  CONTENT_CREATOR: [
    { items: [dashboard, myTasks, tasks, content, calendar, meta, deliverables, approvals, files] },
    { title: 'nav.section.team', items: [attendance, time] },
  ],
  MEDIA_BUYER: [
    { items: [dashboard, campaigns, meta, shopify, profit, reports, accounting, deliverables, approvals, content] },
    { title: 'nav.section.tasks', items: [myTasks, tasks] },
    { title: 'nav.section.team', items: [attendance, time] },
  ],
  ACCOUNTANT: [
    { items: [dashboard, accounting, profit, invoices, serviceOrders, serviceMenu, contracts, clients, meta, shopify, reports] },
    { title: 'nav.section.tasks', items: [myTasks, tasks] },
    { title: 'nav.section.team', items: [attendance, time, teamReports] },
  ],
};

/** Job roles that execute the work. A TEAM member whose roles are ALL of these gets the short executor menu and lands on My Tasks. */
export const EXECUTOR_JOB_ROLES: JobRole[] = ['DESIGNER', 'VIDEO_EDITOR', 'CONTENT_CREATOR', 'WEB_DEVELOPER', 'MEDIA_BUYER'];
export const isExecutor = (role: Role | undefined, jobRoles: JobRole[]): boolean =>
  role === 'TEAM' && jobRoles.length > 0 && jobRoles.every((j) => EXECUTOR_JOB_ROLES.includes(j));

const EXECUTOR_MENU: NavSection[] = [{ items: [myTasks, attendance, time, myRequests, notificationsNav, settingsNav] }];
/** Every staff page, to offer an executor the pages an administrator explicitly granted beyond their job role's defaults. */
const ALL_STAFF_ITEMS: NavItem[] = [
  dashboard, clients, projects, campaigns, meta, shopify, content, deliverables, approvals, requests, calendar, reports, files,
  tasks, teamTasks, performance, teamOverview, workload, teamReports, onboarding, accounting, contracts, invoices,
];

/** A team member's job roles, main one first (older accounts only have the single `jobRole`). */
export const jobRolesOf = (u: { jobRole?: JobRole | null; jobRoles?: JobRole[] | null }): JobRole[] =>
  u.jobRoles && u.jobRoles.length ? u.jobRoles : u.jobRole ? [u.jobRole] : [];

/** One menu for several job roles: sections with the same title are joined (in the main role's order), each page once. */
function mergedJobMenu(roles: JobRole[]): NavSection[] {
  if (roles.length === 1) return JOB_MENUS[roles[0]];
  const byKey = new Map<string, NavSection>();
  const seen = new Set<string>();
  for (const r of roles) {
    JOB_MENUS[r].forEach((sec, i) => {
      // titled sections join by title; untitled ones are either the top block or a trailing "more" block
      const key = sec.title ?? (i === 0 ? 'top' : 'more');
      if (!byKey.has(key)) byKey.set(key, { ...sec, items: [] });
      const target = byKey.get(key)!;
      for (const item of sec.items) if (!seen.has(item.to)) { seen.add(item.to); target.items.push(item); }
    });
  }
  return [...byKey.values()].filter((s) => s.items.length > 0);
}

/** Sidebar sections for a role; `can` filters staff items by permission. */
export function navSections(role: Role, can: (perm: string) => boolean, jobRoles: JobRole[] = [], permissions?: string[], client?: { businessModel?: string | null; hasShopify?: boolean; status?: string } | null): NavSection[] {
  let sections: NavSection[];
  if (isExecutor(role, jobRoles)) {
    // executors: only their daily tools, plus any page an administrator granted on purpose (beyond the job role's defaults)
    const defaults = new Set<string>(defaultPermissionsFor(jobRoles));
    const granted = (permissions ?? []).filter((p) => !defaults.has(p));
    const extra = ALL_STAFF_ITEMS.filter((i) => (i.perm && granted.includes(i.perm)) || (i.anyPerm && i.anyPerm.some((p) => granted.includes(p))));
    // web developers connect the stores they build: Shopify is part of their daily work
    if (jobRoles.includes('WEB_DEVELOPER') && !extra.includes(shopify)) extra.unshift(shopify);
    sections = [...EXECUTOR_MENU, ...(extra.length ? [{ title: 'nav.section.more' as TKey, items: extra }] : [])];
  } else sections =
    role === 'CLIENT'
      ? [{ items: [dashboard, clientIntake, chat, clientMeta, clientShopify, clientProfit, projects, clientTasks, campaigns, content, approvals, requests, calendar, reports, files, contracts, invoices, serviceMenu, serviceOrders] }]
      : role === 'TEAM' && jobRoles.length
        ? mergedJobMenu(jobRoles)
        : [
            { items: [dashboard, leads, chat, clients, projects, campaigns, meta, shopify, content, deliverables, approvals, requests, calendar, reports, files] },
            { title: 'nav.section.tasks', items: [myTasks, tasks, teamTasks] },
            { title: 'nav.section.team', items: [adminAccountManager, performance, teamOverview, attendance, time, workload, teamReports, onboarding] },
            { title: 'nav.section.finance', items: [accounting, profit, contracts, invoices, serviceOrders, serviceMenu] },
            { title: 'shell.system', items: [users, auditNav] },
          ];
  if (role === 'TEAM' && !isExecutor(role, jobRoles)) {
    const team = sections.find((s) => s.title === 'nav.section.team') ?? sections[sections.length - 1];
    if (team && !team.items.some((i) => i.to === myRequests.to)) sections = sections.map((s) => (s === team ? { ...s, items: [...s.items, myRequests] } : s));
  }
  // every staff member (every job role, executors too) has the team chat: right after the client chat, else second in the first block
  if (role !== 'CLIENT' && !sections.some((s) => s.items.some((i) => i.to === teamChat.to))) {
    const withChat = sections.find((s) => s.items.some((i) => i.to === chat.to));
    const target = withChat ?? sections[0];
    if (target) {
      const items = [...target.items];
      const at = withChat ? items.findIndex((i) => i.to === chat.to) + 1 : Math.min(1, items.length);
      items.splice(at, 0, teamChat);
      sections = sections.map((s) => (s === target ? { ...s, items } : s));
    }
  }
  // every staff member has a job book (administrators open anybody's from there)
  if (role !== 'CLIENT') {
    const home = sections.find((s) => s.title === 'nav.section.team') ?? sections[sections.length - 1];
    if (home && !home.items.some((i) => i.to === jobBook.to)) sections = sections.map((s) => (s === home ? { ...s, items: [...s.items, jobBook] } : s));
    // and can raise a complaint with the administrators (administrators read them there)
    const withBook = sections.find((s) => s.items.some((i) => i.to === jobBook.to));
    if (withBook && !withBook.items.some((i) => i.to === complaints.to)) sections = sections.map((s) => (s === withBook ? { ...s, items: [...s.items, complaints] } : s));
  }
  const ecommerce = !!client?.hasShopify && (!client.businessModel || client.businessModel === 'ECOMMERCE');
  const onboardingNow = client?.status === 'ONBOARDING';
  const allowed = (i: NavItem) => (role === 'CLIENT' && (!i.ecommerceClient || ecommerce) && (!i.onboardingClient || onboardingNow)) || (role !== 'CLIENT' && (!i.perm || can(i.perm)) && (!i.anyPerm || i.anyPerm.some((p) => can(p))));
  return sections
    .map((s) => ({ ...s, items: s.items.filter((i) => (!i.roles || i.roles.includes(role)) && allowed(i)) }))
    .filter((s) => s.items.length > 0);
}

/** Phone bottom bar per job role (falls back to the role's default). */
export const JOB_BOTTOM: Record<JobRole, string[]> = {
  OPERATIONS_MANAGER: ['/', '/performance', '/team-tasks', '/attendance'],
  ACCOUNT_MANAGER: ['/', '/clients', '/meta', '/approvals'],
  // executors (see EXECUTOR_JOB_ROLES): their home is My Tasks
  WEB_DEVELOPER: ['/my-tasks', '/attendance', '/my-requests', '/notifications'],
  DESIGNER: ['/my-tasks', '/attendance', '/my-requests', '/notifications'],
  VIDEO_EDITOR: ['/my-tasks', '/attendance', '/my-requests', '/notifications'],
  MEDIA_BUYER: ['/my-tasks', '/attendance', '/my-requests', '/notifications'],
  CONTENT_CREATOR: ['/my-tasks', '/attendance', '/my-requests', '/notifications'],
  ACCOUNTANT: ['/', '/accounting', '/invoices', '/contracts'],
};

/** Items shown in the phone bottom bar (the rest live behind "More"). */
export const BOTTOM: Record<Role, string[]> = {
  CLIENT: ['/', '/tasks', '/approvals', '/requests'],
  TEAM: ['/', '/my-tasks', '/attendance', '/approvals'],
  ADMIN: ['/', '/tasks', '/team-overview', '/approvals'],
};
