import type { JobRole } from './enums';

// Granular permissions for ADMIN / TEAM users. Shared by the API (enforcement) and the web app (hide what is not allowed).
//
//  ADMIN  -> always has every permission (cannot be reduced).
//  TEAM   -> gets DEFAULT_TEAM_PERMISSIONS unless an administrator saved a custom list for that user.
//  CLIENT -> never has any internal permission (the API ignores anything stored for a client).
//
// The API is the only place these are ENFORCED; the web app only uses them to avoid dead-end buttons.

export const PERMISSION_GROUPS = [
  { id: 'clients', permissions: ['clients.view', 'clients.create', 'clients.edit', 'clients.delete', 'contacts.manage', 'notes.internal', 'onboarding.manage'] },
  { id: 'projects', permissions: ['projects.view', 'projects.create', 'projects.edit', 'projects.delete'] },
  { id: 'tasks', permissions: ['tasks.view', 'tasks.create', 'tasks.assign', 'tasks.edit_all', 'tasks.delete', 'tasks.view_team', 'tasks.manage_spaces', 'tasks.templates', 'tasks.automations'] },
  { id: 'campaigns', permissions: ['campaigns.view', 'campaigns.create', 'campaigns.edit', 'campaigns.delete'] },
  { id: 'content', permissions: ['content.view', 'content.manage'] },
  { id: 'deliverables', permissions: ['deliverables.create', 'deliverables.approve'] },
  { id: 'reports', permissions: ['reports.view', 'reports.create', 'reports.export'] },
  { id: 'finance', permissions: ['invoices.view', 'invoices.manage', 'contracts.view', 'contracts.manage', 'expenses.view', 'expenses.manage', 'budgets.manage', 'profit.view'] },
  { id: 'meta', permissions: ['meta.view', 'meta.manage'] },
  { id: 'shopify', permissions: ['shopify.view', 'shopify.manage'] },
  { id: 'files', permissions: ['files.upload', 'files.delete'] },
  { id: 'time', permissions: ['time.track', 'time.view_all', 'workload.view'] },
  { id: 'performance', permissions: ['performance.view'] },
  { id: 'attendance', permissions: ['attendance.track', 'attendance.view_all', 'attendance.manage', 'leave.approve'] },
  { id: 'system', permissions: ['audit_logs.view'] },
] as const;

export type Permission = (typeof PERMISSION_GROUPS)[number]['permissions'][number];

export const ALL_PERMISSIONS: Permission[] = PERMISSION_GROUPS.flatMap((g) => [...g.permissions]) as Permission[];

/**
 * What a TEAM member can do out of the box. This equals what team members could do before phase 2
 * (view assigned clients / campaigns, create deliverables, upload files, add reports ...) plus everyday work tools.
 * Money (invoices, contracts), people-cost data (time.view_all, workload), team-lead tools (team tasks, spaces, templates,
 * automations, attendance oversight, leave approval) and destructive actions are opt-in.
 */
export const DEFAULT_TEAM_PERMISSIONS: Permission[] = [
  'clients.view', 'contacts.manage', 'notes.internal', 'onboarding.manage',
  'projects.view', 'projects.create', 'projects.edit',
  'tasks.view', 'tasks.create', 'tasks.assign',
  'campaigns.view', 'meta.view', 'shopify.view',
  'content.view', 'content.manage',
  'deliverables.create', 'deliverables.approve',
  'reports.view', 'reports.create', 'reports.export',
  'files.upload', 'files.delete',
  'time.track',
  'attendance.track',
];

/**
 * Out-of-the-box permissions for each job role (used when the administrator has not saved a custom list).
 * The administrator can still tick / untick anything per person.
 */
const BASE: Permission[] = ['clients.view', 'projects.view', 'tasks.view', 'tasks.create', 'files.upload', 'time.track', 'attendance.track'];

export const JOB_ROLE_PERMISSIONS: Record<JobRole, Permission[]> = {
  // runs the team day to day: sees everyone's work, time and attendance, and the performance screen
  OPERATIONS_MANAGER: [
    ...BASE, 'clients.edit', 'contacts.manage', 'notes.internal', 'onboarding.manage',
    'projects.create', 'projects.edit', 'tasks.assign', 'tasks.edit_all', 'tasks.view_team', 'tasks.manage_spaces', 'tasks.templates', 'tasks.automations',
    'campaigns.view', 'content.view', 'deliverables.approve', 'reports.view', 'reports.export', 'files.delete',
    'time.view_all', 'workload.view', 'attendance.view_all', 'attendance.manage', 'leave.approve', 'performance.view', 'meta.view', 'shopify.view', 'shopify.manage',
  ],
  ACCOUNT_MANAGER: [
    ...BASE, 'clients.create', 'clients.edit', 'contacts.manage', 'notes.internal', 'onboarding.manage',
    'projects.create', 'projects.edit', 'tasks.assign', 'tasks.edit_all', 'tasks.view_team', 'tasks.manage_spaces', 'tasks.templates', 'tasks.automations',
    'campaigns.view', 'campaigns.create', 'campaigns.edit', 'content.view', 'content.manage', 'deliverables.create', 'deliverables.approve',
    'reports.view', 'reports.create', 'reports.export', 'files.delete', 'workload.view', 'invoices.view', 'contracts.view', 'meta.view', 'meta.manage', 'budgets.manage', 'shopify.view', 'shopify.manage',
  ],
  WEB_DEVELOPER: [...BASE, 'deliverables.create', 'shopify.view', 'shopify.manage'],
  DESIGNER: [...BASE, 'content.view', 'deliverables.create'],
  VIDEO_EDITOR: [...BASE, 'content.view', 'deliverables.create'],
  // runs the paid ads: campaigns, Meta results and ad budgets for the clients they are assigned to
  MEDIA_BUYER: [
    ...BASE, 'campaigns.view', 'campaigns.create', 'campaigns.edit', 'meta.view', 'meta.manage', 'budgets.manage', 'shopify.view', 'shopify.manage',
    'reports.view', 'reports.create', 'reports.export', 'content.view', 'deliverables.create',
  ],
  CONTENT_CREATOR: [...BASE, 'campaigns.view', 'content.view', 'content.manage', 'deliverables.create', 'reports.view', 'meta.view'],
  ACCOUNTANT: [
    'clients.view', 'projects.view', 'tasks.view', 'tasks.create', 'time.track', 'attendance.track', 'files.upload',
    'campaigns.view', 'reports.view', 'reports.export', 'meta.view', 'shopify.view',
    'invoices.view', 'invoices.manage', 'contracts.view', 'contracts.manage', 'expenses.view', 'expenses.manage', 'budgets.manage', 'profit.view', 'time.view_all',
  ],
};

/**
 * Permissions that only ever apply to ADMIN. The audit log is administrator-only by design, so this key cannot be
 * granted to a TEAM member (the API strips it from any custom list).
 */
export const ADMIN_ONLY_PERMISSIONS: Permission[] = ['audit_logs.view'];

/** Job roles of a TEAM member: the list when set, else the single (older) main role. */
export const jobRolesOf = (u: { jobRole?: JobRole | null; jobRoles?: readonly JobRole[] | null }): JobRole[] =>
  u.jobRoles && u.jobRoles.length ? [...new Set(u.jobRoles)] : u.jobRole ? [u.jobRole] : [];

/** Default list for a TEAM member: everything their job roles' presets allow together, or the general defaults. */
export const defaultPermissionsFor = (jobRoles: JobRole | readonly JobRole[] | null | undefined): Permission[] => {
  const list = jobRoles == null ? [] : typeof jobRoles === 'string' ? [jobRoles] : [...jobRoles];
  if (!list.length) return DEFAULT_TEAM_PERMISSIONS;
  return [...new Set(list.flatMap((j) => JOB_ROLE_PERMISSIONS[j]))];
};

export const isPermission = (v: unknown): v is Permission => typeof v === 'string' && (ALL_PERMISSIONS as string[]).includes(v);
