import {
  BarChart3, Building2, CalendarDays, CheckCircle2, ClipboardCheck, ClipboardList, Clock, FileSignature, FolderKanban, FolderOpen, Gauge, LayoutDashboard, LifeBuoy, Megaphone,
  Palette, Receipt, ScrollText, UserCog, Users, CalendarRange, CalendarCheck2, ListTodo, UsersRound, Radar, FileBarChart, Activity, Calculator, TrendingUp, ShoppingBag, type LucideIcon,
} from 'lucide-react';
import type { JobRole, Role } from '@shared/enums';
import type { TKey } from '@/i18n';

/** `perm`: staff need this permission to see the item (UI only - the API enforces it). CLIENT users ignore `perm`. */
export interface NavItem { to: string; icon: LucideIcon; label: TKey; end?: boolean; perm?: string; anyPerm?: string[]; roles?: Role[] }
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
const accounting = I('/accounting', Calculator, 'nav.accounting', { anyPerm: ['profit.view', 'expenses.view', 'budgets.manage'] });
export const auditNav = I('/audit-log', ScrollText, 'nav.auditLog', { roles: ['ADMIN'] });
void Building2;

/**
 * A short, focused menu for each job role (only what that person works with every day). Everything is still filtered by
 * permissions, so an administrator who grants extra permissions can also open those pages from search / links.
 */
const JOB_MENUS: Record<JobRole, NavSection[]> = {
  OPERATIONS_MANAGER: [
    { items: [dashboard, performance, teamOverview, teamTasks, workload, projects, clients] },
    { title: 'nav.section.tasks', items: [myTasks, tasks] },
    { title: 'nav.section.team', items: [attendance, time, teamReports, onboarding] },
    { items: [meta, shopify, approvals, requests, calendar] },
  ],
  ACCOUNT_MANAGER: [
    { items: [dashboard, clients, projects, campaigns, meta, shopify, content, approvals, requests, reports] },
    { title: 'nav.section.tasks', items: [myTasks, tasks, teamTasks] },
    { title: 'nav.section.team', items: [workload, attendance, time] },
    { title: 'nav.section.finance', items: [accounting, contracts, invoices] },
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
    { items: [dashboard, campaigns, meta, shopify, reports, accounting, deliverables, approvals, content] },
    { title: 'nav.section.tasks', items: [myTasks, tasks] },
    { title: 'nav.section.team', items: [attendance, time] },
  ],
  ACCOUNTANT: [
    { items: [dashboard, accounting, invoices, contracts, clients, meta, shopify, reports] },
    { title: 'nav.section.tasks', items: [myTasks, tasks] },
    { title: 'nav.section.team', items: [attendance, time, teamReports] },
  ],
};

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
export function navSections(role: Role, can: (perm: string) => boolean, jobRoles: JobRole[] = []): NavSection[] {
  const sections: NavSection[] =
    role === 'CLIENT'
      ? [{ items: [dashboard, clientMeta, clientShopify, projects, clientTasks, campaigns, content, approvals, requests, calendar, reports, files, contracts, invoices] }]
      : role === 'TEAM' && jobRoles.length
        ? mergedJobMenu(jobRoles)
        : [
            { items: [dashboard, clients, projects, campaigns, meta, shopify, content, deliverables, approvals, requests, calendar, reports, files] },
            { title: 'nav.section.tasks', items: [myTasks, tasks, teamTasks] },
            { title: 'nav.section.team', items: [performance, teamOverview, attendance, time, workload, teamReports, onboarding] },
            { title: 'nav.section.finance', items: [accounting, contracts, invoices] },
            { title: 'shell.system', items: [users, auditNav] },
          ];
  const allowed = (i: NavItem) => role === 'CLIENT' || ((!i.perm || can(i.perm)) && (!i.anyPerm || i.anyPerm.some((p) => can(p))));
  return sections
    .map((s) => ({ ...s, items: s.items.filter((i) => (!i.roles || i.roles.includes(role)) && allowed(i)) }))
    .filter((s) => s.items.length > 0);
}

/** Phone bottom bar per job role (falls back to the role's default). */
export const JOB_BOTTOM: Record<JobRole, string[]> = {
  OPERATIONS_MANAGER: ['/', '/performance', '/team-tasks', '/attendance'],
  ACCOUNT_MANAGER: ['/', '/clients', '/meta', '/approvals'],
  WEB_DEVELOPER: ['/', '/my-tasks', '/requests', '/attendance'],
  DESIGNER: ['/', '/my-tasks', '/content', '/approvals'],
  VIDEO_EDITOR: ['/', '/my-tasks', '/content', '/approvals'],
  MEDIA_BUYER: ['/', '/campaigns', '/meta', '/reports'],
  CONTENT_CREATOR: ['/', '/my-tasks', '/content', '/meta'],
  ACCOUNTANT: ['/', '/accounting', '/invoices', '/contracts'],
};

/** Items shown in the phone bottom bar (the rest live behind "More"). */
export const BOTTOM: Record<Role, string[]> = {
  CLIENT: ['/', '/tasks', '/approvals', '/requests'],
  TEAM: ['/', '/my-tasks', '/attendance', '/approvals'],
  ADMIN: ['/', '/tasks', '/team-overview', '/approvals'],
};
