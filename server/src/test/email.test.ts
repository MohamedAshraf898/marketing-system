import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildEmail, emailChannel, notificationPath, notificationSentence } from '../integrations/email';

describe('notification email', () => {
  it('uses the same sentence and link as the bell, in the reader\'s language', () => {
    expect(notificationSentence('en', 'NEW_REQUEST', { by: 'Sara', title: 'Logo' })).toBe('Sara created a new request: Logo');
    expect(notificationSentence('ar', 'NEW_REQUEST', { by: 'سارة', title: 'شعار' })).toContain('سارة');
    expect(notificationPath('task', 't1')).toBe('/tasks?open=t1');
    const m = buildEmail({ recipient: { id: 'u', name: 'Mo <b>', email: 'mo@x.com' }, locale: 'en', type: 'NEW_REQUEST', data: { by: 'Sara', title: '<script>' }, entity: 'request', entityId: 'r1' });
    expect(m.subject).toContain('Sara created a new request');
    expect(m.html).toContain('/requests/r1');
    expect(m.html).not.toContain('<script>');
    expect(m.html).not.toContain('Mo <b>');
  });

  it('goes to clients only, and to the team too with STAFF_EMAILS=on', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('MAIL_FROM', 'OG <x@og.test>');
    vi.stubEnv('STAFF_EMAILS', '');
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const send = (role?: string) => emailChannel.send({ recipient: { id: 'u', name: 'Mo', email: 'mo@x.com', role }, locale: 'en', type: 'NEW_REQUEST', data: {} });
    for (const role of ['ADMIN', 'TEAM', undefined]) await send(role);
    expect(fetchMock).not.toHaveBeenCalled();
    await send('CLIENT');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.stubEnv('STAFF_EMAILS', 'on');
    await send('TEAM');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
});
