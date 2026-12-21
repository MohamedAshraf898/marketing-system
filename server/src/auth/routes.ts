import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { LOCALES } from '../../../shared/src/enums';
import { jobRolesOf } from '../../../shared/src/permissions';
import { config } from '../config';
import { prisma } from '../db';
import { Errors } from '../lib/errors';
import { asyncHandler, parse } from '../lib/http';
import { ctxOf } from '../lib/context';
import { audit } from '../services/audit';
import { effectivePermissions } from '../authz/permissions';
import { authenticate } from './middleware';
import { DUMMY_HASH, hashPassword, needsRehash, passwordProblem, verifyPassword } from './password';
import { clearSessionCookie, createSession, deleteSessionByToken, deleteUserSessions } from './sessions';
import { tokenHash } from '../services/leadOffer';

export const authRouter = Router();
export const meRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req, res) =>
    res.status(429).json({ error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many sign-in attempts. Please try again in a few minutes.' } }),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
});

async function publicUser(userId: string) {
  const u = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true, name: true, email: true, role: true, clientId: true, avatar: true, locale: true, lastLoginAt: true, jobTitle: true, permissions: true, jobRole: true, jobRoles: true,
      client: { select: { id: true, name: true, companyName: true, logo: true, status: true, businessModel: true, shopifyStore: { select: { id: true } } } },
    },
  });
  const { client, permissions, jobRoles, ...rest } = u;
  return {
    ...rest,
    jobRoles: jobRolesOf({ jobRole: u.jobRole, jobRoles }),
    // effective permissions (the web app only uses them to hide buttons; the API enforces them)
    permissions: [...effectivePermissions({ role: u.role, permissions, jobRole: u.jobRole, jobRoles })],
    client: client ? { id: client.id, name: client.name, companyName: client.companyName, status: client.status, hasLogo: !!client.logo, businessModel: client.businessModel, hasShopify: !!client.shopifyStore } : null,
  };
}

const appConfig = () => ({ currency: config.currency, maxUploadMb: Math.round(config.maxUploadBytes / 1024 / 1024) });

authRouter.post(
  '/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = parse(loginSchema, req.body);
    const user = await prisma.user.findUnique({ where: { email }, include: { client: { select: { status: true } } } });
    // always run the password check so timing does not reveal whether the email exists
    const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw Errors.invalidCredentials();
    if (user.status !== 'ACTIVE') throw Errors.accountDisabled();
    if (user.role === 'CLIENT' && (!user.clientId || user.client?.status === 'ARCHIVED')) throw Errors.accountDisabled();

    await createSession(req, res, user.id);
    // upgrade older hashes (bcrypt, fewer iterations) now that the password is known to be right
    const passwordHash = needsRehash(user.passwordHash) ? await hashPassword(password) : undefined;
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), ...(passwordHash ? { passwordHash } : {}) } });
    await audit({ user, ip: req.ip ?? null }, 'USER_LOGIN', 'user', user.id, { role: user.role });
    res.json({ user: await publicUser(user.id), config: appConfig() });
  }),
);

// ── the one-time "choose your password" link a new portal client gets after paying (services/leadOffer.ts) ──
const tokenSchema = z.object({ token: z.string().min(20).max(100) }).strict();
const setPasswordSchema = z.object({
  token: z.string().min(20).max(100),
  password: z.string().superRefine((v, c) => {
    const p = passwordProblem(v);
    if (p) c.addIssue({ code: 'custom', message: p });
  }),
}).strict();

async function validToken(token: string) {
  const t = await prisma.userToken.findUnique({ where: { tokenHash: tokenHash(token) }, include: { user: { include: { client: { select: { status: true } } } } } });
  if (!t || t.purpose !== 'SET_PASSWORD' || t.usedAt || t.expiresAt < new Date() || t.user.status !== 'ACTIVE') return null;
  if (t.user.role === 'CLIENT' && (!t.user.clientId || t.user.client?.status === 'ARCHIVED')) return null;
  return t;
}
const linkExpired = () => Errors.conflict('LINK_EXPIRED', 'This link has expired or was already used. Ask your account manager for a new one.');

/** Who the link is for (the page shows their email before they choose a password). */
authRouter.post(
  '/password-link',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const t = await validToken(parse(tokenSchema, req.body).token);
    if (!t) throw linkExpired();
    res.json({ name: t.user.name, email: t.user.email, locale: t.user.locale });
  }),
);

authRouter.post(
  '/set-password',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const b = parse(setPasswordSchema, req.body);
    const t = await validToken(b.token);
    if (!t) throw linkExpired();
    const used = await prisma.userToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: new Date() } });
    if (used.count === 0) throw linkExpired();
    await prisma.user.update({ where: { id: t.userId }, data: { passwordHash: await hashPassword(b.password), lastLoginAt: new Date() } });
    await deleteUserSessions(t.userId);
    await createSession(req, res, t.userId);
    await audit({ user: t.user, ip: req.ip ?? null }, 'USER_PASSWORD_SET', 'user', t.userId, { via: 'link' });
    res.json({ user: await publicUser(t.userId), config: appConfig() });
  }),
);

authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const token = req.cookies?.[config.cookieName];
    if (typeof token === 'string' && token) await deleteSessionByToken(token);
    clearSessionCookie(res);
    res.json({ ok: true });
  }),
);

meRouter.use(authenticate);

meRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ user: await publicUser(ctxOf(req).user.id), config: appConfig() });
  }),
);

const patchMeSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    locale: z.enum(LOCALES).optional(),
    currentPassword: z.string().max(200).optional(),
    newPassword: z
      .string()
      .superRefine((v, c) => {
        const p = passwordProblem(v);
        if (p) c.addIssue({ code: 'custom', message: p });
      })
      .optional(),
  })
  .strict();

meRouter.patch(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const body = parse(patchMeSchema, req.body);
    const data: { name?: string; locale?: string; passwordHash?: string } = {};
    if (body.name) data.name = body.name;
    if (body.locale) data.locale = body.locale;

    if (body.newPassword) {
      if (!body.currentPassword) throw Errors.validation({ currentPassword: 'required' });
      const me = await prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
      if (!(await verifyPassword(body.currentPassword, me.passwordHash))) throw Errors.validation({ currentPassword: 'wrong_password' });
      data.passwordHash = await hashPassword(body.newPassword);
    }
    if (Object.keys(data).length) await prisma.user.update({ where: { id: ctx.user.id }, data });
    if (data.passwordHash) {
      await deleteUserSessions(ctx.user.id, ctx.user.sessionId); // sign out other devices
      await audit(ctx, 'PASSWORD_CHANGED', 'user', ctx.user.id);
    }
    res.json({ user: await publicUser(ctx.user.id), config: appConfig() });
  }),
);
