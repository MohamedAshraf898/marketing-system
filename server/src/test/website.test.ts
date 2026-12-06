import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../db';
import { app, buildWorld } from './helpers';

const body = (over: Record<string, unknown> = {}) => ({
  name: 'Layla Test', company: 'Bloom Cafe', email: 'layla@bloom.example.org', phone: '+971 50 123 4567',
  service: 'MEDIA_BUYING', budget: '5,000 AED', message: 'We want to grow our online orders.', locale: 'ar', elapsedMs: 9000, ...over,
});
const post = (b: object, origin = 'https://ogoperation.com') => request(app).post('/api/public/website-request').set('Origin', origin).send(b);

beforeAll(async () => { await buildWorld(); });

describe('website request intake', () => {
  it('creates a lead client and a NEW request, and notifies admins', async () => {
    const res = await post(body());
    expect(res.status).toBe(201);
    expect(res.headers['access-control-allow-origin']).toBe('https://ogoperation.com');
    const client = await prisma.client.findFirst({ where: { email: 'layla@bloom.example.org' } });
    expect(client?.status).toBe('LEAD');
    expect(client?.companyName).toBe('Bloom Cafe');
    const req = await prisma.request.findFirst({ where: { clientId: client!.id } });
    expect(req?.status).toBe('NEW');
    expect(req?.type).toBe('CAMPAIGN');
    expect(req?.description).toContain('+971 50 123 4567');
    const admins = await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } });
    const n = await prisma.notification.count({ where: { entityId: req!.id, userId: { in: admins.map((a) => a.id) } } });
    expect(n).toBe(admins.length);
  });

  it('reuses an existing client with the same email', async () => {
    await post(body({ email: 'LAYLA@bloom.example.org', service: 'BRANDING' }));
    expect(await prisma.client.count({ where: { email: { equals: 'layla@bloom.example.org', mode: 'insensitive' } } })).toBe(1);
  });

  it('answers OPTIONS preflight for the website only', async () => {
    const ok = await request(app).options('/api/public/website-request').set('Origin', 'https://www.ogoperation.com');
    expect(ok.status).toBe(204);
    const bad = await post(body(), 'https://evil.example.com');
    expect(bad.status).toBe(403);
  });

  it('rejects invalid input and silently drops bots', async () => {
    const bad = await post(body({ email: 'nope', message: '' }));
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields).toMatchObject({ email: 'invalid', message: 'invalid' });
    const before = await prisma.request.count();
    expect((await post(body({ website: 'http://spam', email: 'bot@spam.example.org' }))).status).toBe(201);
    expect((await post(body({ elapsedMs: 300, email: 'fast@spam.example.org' }))).status).toBe(201);
    expect(await prisma.request.count()).toBe(before);
  });

  it('limits one address to 3 requests an hour', async () => {
    for (let i = 0; i < 3; i++) await post(body({ email: 'flood@site.example.org' }));
    expect((await post(body({ email: 'flood@site.example.org' }))).status).toBe(429);
  });
});
