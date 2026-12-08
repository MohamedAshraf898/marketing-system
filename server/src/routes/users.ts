import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { JOB_ROLES, LOCALES, ROLES, TARGET_KINDS, TARGET_PERIODS, USER_STATUSES, type JobRole } from '../../../shared/src/enums';
import { isPermission, jobRolesOf, type Permission } from '../../../shared/src/permissions';
import { effectivePermissions, parsePermissions, sanitizePermissionList } from '../authz/permissions';
import { hashPassword, passwordProblem } from '../auth/password';
import { adminOnly, authenticate, staffOnly } from '../auth/middleware';
import { deleteUserSessions } from '../auth/sessions';
import { prisma } from '../db';
import { ctxOf } from '../lib/context';
import { Errors } from '../lib/errors';
import { asyncHandler, idParam, pageMeta, paging, parse, qs, qsEnum } from '../lib/http';
import { audit } from '../services/audit';
import { mayAssignAnyone } from '../services/projects';
import { and } from '../services/serializers';

export const usersRouter = Router();
export const teamMembersRouter = Router();

const userSelect = {
  id: true, name: true, email: true, role: true, clientId: true, avatar: true, locale: true, status: true,
  lastLoginAt: true, createdAt: true, updatedAt: true, permissions: true, jobRole: true, jobRoles: true, jobTitle: true, monthlySalary: true,
  responsibilities: true, weeklyUnitsTarget: true, targetKind: true, targetPeriod: true, monthlyTarget: true,
  client: { select: { id: true, companyName: true } },
} satisfies Prisma.UserSelect;

/**
 * Replaces the raw stored JSON with what an administrator needs to see: the effective permission list and whether it was
 * customised (false = role defaults). Only ever used inside the ADMIN-only router.
 */
function withPermissions<T extends { role: 'ADMIN' | 'TEAM' | 'CLIENT'; permissions: string | null; jobRole: JobRole | null; jobRoles: JobRole[] }>(u: T) {
  const { permissions, ...rest } = u;
  return { ...rest, jobRoles: jobRolesOf(u), permissions: [...effectivePermissions({ role: u.role, permissions, jobRole: u.jobRole, jobRoles: u.jobRoles })], permissionsCustom: u.role === 'TEAM' && parsePermissions(permissions) !== null };
}

const passwordField = z.string().superRefine((v, c) => {
  const p = passwordProblem(v);
  if (p) c.addIssue({ code: 'custom', message: p });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(200),
  password: passwordField,
  role: z.enum(ROLES),
  clientId: z.string().nullish(),
  locale: z.enum(LOCALES).optional(),
  clientIds: z.array(z.string()).max(500).optional(),
  campaignIds: z.array(z.string()).max(1000).optional(),
  jobRole: z.enum(JOB_ROLES).nullish(),
  jobRoles: z.array(z.enum(JOB_ROLES)).max(JOB_ROLES.length).optional(),
  jobTitle: z.string().trim().max(100).nullish(),
  monthlySalary: z.number().min(0).max(1e9).nullish(),
  responsibilities: z.string().trim().max(5000).transform((v) => (v === '' ? null : v)).nullish(),
  weeklyUnitsTarget: z.number().int().min(0).max(10000).nullish(),
  targetKind: z.enum(TARGET_KINDS).nullish(),
  targetPeriod: z.enum(TARGET_PERIODS).nullish(),
  monthlyTarget: z.number().int().min(0).max(100000).nullish(),
});

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().email().max(200),
    password: passwordField,
    role: z.enum(ROLES),
    clientId: z.string().nullable(),
    status: z.enum(USER_STATUSES),
    locale: z.enum(LOCALES),
    jobRole: z.enum(JOB_ROLES).nullable(),
    jobRoles: z.array(z.enum(JOB_ROLES)).max(JOB_ROLES.length),
    jobTitle: z.string().trim().max(100).nullable(),
    monthlySalary: z.number().min(0).max(1e9).nullable(),
    responsibilities: z.string().trim().max(5000).transform((v) => (v === '' ? null : v)).nullable(),
    weeklyUnitsTarget: z.number().int().min(0).max(10000).nullable(),
    targetKind: z.enum(TARGET_KINDS).nullable(),
    targetPeriod: z.enum(TARGET_PERIODS).nullable(),
    monthlyTarget: z.number().int().min(0).max(100000).nullable(),
  })
  .partial()
  .strict();

/**
 * A team member can have several job roles. `jobRoles` (main role first) wins; the older single `jobRole` still works and
 * means a list of one. Returns undefined when the request changes neither.
 */
function jobRoleData(body: { jobRole?: JobRole | null; jobRoles?: JobRole[] }): { jobRole: JobRole | null; jobRoles: JobRole[] } | undefined {
  if (body.jobRoles !== undefined) {
    const list = [...new Set(body.jobRoles)];
    return { jobRole: list[0] ?? null, jobRoles: list };
  }
  if (body.jobRole !== undefined) return { jobRole: body.jobRole, jobRoles: body.jobRole ? [body.jobRole] : [] };
  return undefined;
}

/** A CLIENT user belongs to exactly one client; ADMIN/TEAM never do. */
async function assertRoleClientRule(role: string, clientId: string | null | undefined) {
  if (role === 'CLIENT') {
    if (!clientId) throw Errors.validation({ clientId: 'required' });
    const c = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, clientType: true } });
    if (!c || c.clientType === 'INTERNAL') throw Errors.validation({ clientId: 'invalid_choice' }); // an internal client has no portal
  } else if (clientId) {
    throw Errors.validation({ clientId: 'not_allowed' });
  }
}

async function setAssignments(userId: string, clientIds: string[], campaignIds: string[]) {
  // the clients this person is account manager of always stay assigned (they're changed from the client's profile)
  const managed = await prisma.client.findMany({ where: { accountManagerId: userId }, select: { id: true } });
  clientIds = [...new Set([...clientIds, ...managed.map((c) => c.id)])];
  const [clients, campaigns] = await Promise.all([
    prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true } }),
    prisma.campaign.findMany({ where: { id: { in: campaignIds } }, select: { id: true } }),
  ]);
  if (clients.length !== new Set(clientIds).size) throw Errors.validation({ clientIds: 'invalid_choice' });
  if (campaigns.length !== new Set(campaignIds).size) throw Errors.validation({ campaignIds: 'invalid_choice' });
  await prisma.$transaction([
    prisma.clientAssignment.deleteMany({ where: { userId } }),
    prisma.campaignAssignment.deleteMany({ where: { userId } }),
    ...(clients.length ? [prisma.clientAssignment.createMany({ data: clients.map((c) => ({ userId, clientId: c.id })) })] : []),
    ...(campaigns.length ? [prisma.campaignAssignment.createMany({ data: campaigns.map((c) => ({ userId, campaignId: c.id })) })] : []),
  ]);
}

// ───────────── ADMIN: user management ─────────────
usersRouter.use(authenticate, adminOnly);

usersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const p = paging(req.query, 25);
    const q = qs(req.query, 'q');
    const role = qsEnum(req.query, 'role', ROLES);
    const status = qsEnum(req.query, 'status', USER_STATUSES);
    const clientId = qs(req.query, 'clientId');
    const where = and<Prisma.UserWhereInput>(
      role ? { role } : undefined,
      status ? { status } : undefined,
      clientId ? { clientId } : undefined,
      q ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { email: { contains: q, mode: 'insensitive' as const } }] } : undefined,
    );
    const [total, items] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({ where, orderBy: [{ role: 'asc' }, { name: 'asc' }], skip: p.skip, take: p.take, select: userSelect }),
    ]);
    res.json({ items: items.map(withPermissions), meta: pageMeta(p, total) });
  }),
);

usersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const body = parse(createSchema, req.body);
    await assertRoleClientRule(body.role, body.clientId);
    if (await prisma.user.findUnique({ where: { email: body.email }, select: { id: true } })) {
      throw Errors.validation({ email: 'email_taken' });
    }
    const user = await prisma.user.create({
      data: {
        name: body.name,
        email: body.email,
        role: body.role,
        clientId: body.role === 'CLIENT' ? body.clientId! : null,
        locale: body.locale ?? 'en',
        passwordHash: await hashPassword(body.password),
        trackAttendance: body.role === 'TEAM', // administrators can opt in from Attendance > Members
        ...(body.role === 'TEAM' ? jobRoleData(body) ?? {} : {}),
        jobTitle: body.jobTitle ?? null,
        monthlySalary: body.role === 'CLIENT' ? null : (body.monthlySalary ?? null),
        responsibilities: body.role === 'CLIENT' ? null : (body.responsibilities ?? null),
        weeklyUnitsTarget: body.role === 'CLIENT' ? null : (body.weeklyUnitsTarget ?? null),
        targetKind: body.role === 'CLIENT' ? null : (body.targetKind ?? null),
        targetPeriod: body.role === 'CLIENT' ? null : (body.targetPeriod ?? null),
        monthlyTarget: body.role === 'CLIENT' ? null : (body.monthlyTarget ?? null),
      },
      select: userSelect,
    });
    if (body.role === 'TEAM' && (body.clientIds?.length || body.campaignIds?.length)) {
      await setAssignments(user.id, body.clientIds ?? [], body.campaignIds ?? []);
    }
    await audit(ctx, 'USER_CREATED', 'user', user.id, { role: user.role, email: user.email });
    res.status(201).json({ item: withPermissions(user) });
  }),
);

usersRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const user = await prisma.user.findUnique({ where: { id }, select: userSelect });
    if (!user) throw Errors.notFound();
    const [clientAssignments, campaignAssignments] = await Promise.all([
      prisma.clientAssignment.findMany({ where: { userId: id }, select: { client: { select: { id: true, companyName: true } } } }),
      prisma.campaignAssignment.findMany({
        where: { userId: id },
        select: { campaign: { select: { id: true, name: true, client: { select: { id: true, companyName: true } } } } },
      }),
    ]);
    res.json({
      item: { ...withPermissions(user), clients: clientAssignments.map((a) => a.client), campaigns: campaignAssignments.map((a) => a.campaign) },
    });
  }),
);

usersRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const id = idParam(req);
    const body = parse(updateSchema, req.body);
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound();

    if (id === ctx.user.id && ((body.role && body.role !== existing.role) || body.status === 'INACTIVE')) {
      throw Errors.badRequest('CANNOT_MODIFY_SELF', 'You cannot change your own role or deactivate yourself.');
    }
    const role = body.role ?? existing.role;
    const clientId = body.clientId !== undefined ? body.clientId : existing.clientId;
    await assertRoleClientRule(role, role === 'CLIENT' ? clientId : null);

    if (body.email && body.email !== existing.email) {
      const taken = await prisma.user.findUnique({ where: { email: body.email }, select: { id: true } });
      if (taken) throw Errors.validation({ email: 'email_taken' });
    }

    const { password, jobRole: _jobRole, jobRoles: _jobRoles, ...rest } = body;
    const user = await prisma.user.update({
      where: { id },
      data: {
        ...rest,
        ...(role === 'TEAM' ? jobRoleData(body) ?? {} : {}),
        clientId: role === 'CLIENT' ? clientId : null,
        ...(role !== 'TEAM' ? { permissions: null, jobRole: null, jobRoles: [] } : {}), // a custom permission list / job roles only mean something for TEAM users
        ...(role === 'CLIENT' ? { monthlySalary: null } : {}),
        ...(password ? { passwordHash: await hashPassword(password) } : {}),
      },
      select: userSelect,
    });
    // leaving the TEAM role drops assignments; deactivation / password reset / role change ends all sessions
    if (role !== 'TEAM') {
      await prisma.$transaction([prisma.clientAssignment.deleteMany({ where: { userId: id } }), prisma.campaignAssignment.deleteMany({ where: { userId: id } })]);
    }
    if (password || body.status === 'INACTIVE' || (body.role && body.role !== existing.role)) await deleteUserSessions(id);

    await audit(ctx, 'USER_UPDATED', 'user', id, { changes: Object.keys(body).map((k) => (k === 'password' ? 'passwordReset' : k)) });
    res.json({ item: withPermissions(user) });
  }),
);

usersRouter.put(
  '/:id/assignments',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const id = idParam(req);
    const body = parse(z.object({ clientIds: z.array(z.string()).max(500), campaignIds: z.array(z.string()).max(1000) }).strict(), req.body);
    const user = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true } });
    if (!user) throw Errors.notFound();
    if (user.role !== 'TEAM') throw Errors.badRequest('ASSIGNMENTS_TEAM_ONLY', 'Only team members can be assigned to clients or campaigns.');
    await setAssignments(id, body.clientIds, body.campaignIds);
    await audit(ctx, 'USER_ASSIGNMENTS_UPDATED', 'user', id, { clients: body.clientIds.length, campaigns: body.campaignIds.length });
    res.json({ ok: true });
  }),
);

// PUT /users/:id/permissions  { permissions: string[] | null }   null = back to the role defaults
usersRouter.put(
  '/:id/permissions',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const id = idParam(req);
    const body = parse(z.object({ permissions: z.array(z.string().max(60)).max(200).nullable() }).strict(), req.body);
    const user = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true, permissions: true, jobRole: true, jobRoles: true } });
    if (!user) throw Errors.notFound();
    // ADMIN always has everything, CLIENT never has anything: only TEAM members carry a customisable list
    if (user.role !== 'TEAM') throw Errors.badRequest('PERMISSIONS_TEAM_ONLY', 'Only team members can have custom permissions.');
    if (body.permissions && !body.permissions.every(isPermission)) throw Errors.validation({ permissions: 'invalid_choice' });

    const list: Permission[] | null = body.permissions ? sanitizePermissionList(body.permissions) : null; // dedupes + strips admin-only keys
    const before = effectivePermissions(user);
    const after = effectivePermissions({ role: 'TEAM', permissions: list ? JSON.stringify(list) : null, jobRole: user.jobRole, jobRoles: user.jobRoles });
    await prisma.user.update({ where: { id }, data: { permissions: list ? JSON.stringify(list) : null } });

    const added = [...after].filter((p) => !before.has(p));
    const removed = [...before].filter((p) => !after.has(p));
    await audit(ctx, 'USER_PERMISSIONS_CHANGED', 'user', id, { added, removed, reset: list === null });
    const fresh = await prisma.user.findUniqueOrThrow({ where: { id }, select: userSelect });
    res.json({ item: withPermissions(fresh) });
  }),
);

// ───────────── Staff: list of assignable team members ─────────────
teamMembersRouter.use(authenticate, staffOnly);
teamMembersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    // ?all=1 from an administrator or task manager: every active team member (assigning one to a client's task adds them to its team)
    const all = qs(req.query, 'all') === '1' && mayAssignAnyone(ctxOf(req).scope);
    const clientId = all ? undefined : qs(req.query, 'clientId');
    // ADMINs are always assignable; TEAM members only if they are assigned to that client
    const items = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        OR: [
          { role: 'ADMIN' },
          clientId ? { role: 'TEAM', clientAssignments: { some: { clientId } } } : { role: 'TEAM' },
        ],
      },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, role: true },
    });
    res.json({ items });
  }),
);
