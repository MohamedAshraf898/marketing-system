import { describe, expect, it } from 'vitest';
import { buildEmail, notificationPath, notificationSentence } from '../integrations/email';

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
});
