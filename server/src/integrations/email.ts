// Email copy of the clients' in-app notifications (staff have the bell and web push; STAFF_EMAILS=on mails them too), sent through Resend's HTTP API (works on Node and on Cloudflare Workers).
// Turned on by two settings: RESEND_API_KEY (secret) and MAIL_FROM, e.g. "OG System <notifications@ogoperation.com>"
// (the domain must be verified in Resend). APP_URL is the web address used for the "Open" button.
// The texts are the web app's own notification sentences (client/src/i18n), so email and bell always say the same.
import { en } from '../../../client/src/i18n/en';
import { ar } from '../../../client/src/i18n/ar';
import { registerChannel } from './registry';
import type { OutboundChannel, OutboundMessage } from './types';

const env = process.env;
const apiKey = () => env.RESEND_API_KEY?.trim() ?? '';
const from = () => env.MAIL_FROM?.trim() ?? '';
const appUrl = () => (env.APP_URL?.trim() || (env.CLIENT_ORIGIN ?? '').split(',')[0]?.trim() || 'https://system.ogoperation.com').replace(/\/+$/, '');

type Dict = Record<string, string>;
const dicts: Record<string, Dict> = { en: en as Dict, ar: ar as Dict };

/** Same wording as the bell (NotificationItem.useNotificationText). */
export function notificationSentence(locale: string, type: string, data: Record<string, unknown>): string {
  const dict = dicts[locale] ?? dicts.en;
  const tr = (k: string) => dict[k] ?? dicts.en[k];
  const label = (group: string, v: unknown) => tr(`${group}.${String(v)}`) ?? String(v);
  let s = tr(`notif.${type}`);
  if (!s) return type;
  for (const [k, v] of Object.entries(data ?? {})) {
    // a voice message without text (chat / team chat): "🎤 Voice message" in the reader's language
    const val = k === 'preview' && data.voice && !v ? tr('chat.voiceMessage') ?? '' : k === 'status' ? label('requestStatus', v) : k === 'kind' && type.startsWith('STAFF_REQUEST_') ? label('staffRequestType', v) : k === 'state' && type.startsWith('COMPLAINT_') ? label('complaintStatus', v) : k === 'decision' ? label('leaveStatus', v) : k === 'taskStatus' || (k === 'from' && type === 'TASK_STATUS_CHANGED') ? label('taskStatus', v) : String(v ?? '');
    s = s.replaceAll(`{${k}}`, val);
  }
  return s;
}

/** Same targets as the bell (NotificationItem.notificationLink). */
export function notificationPath(entity: string, id: string | null | undefined): string {
  if (!id) return entity === 'report' ? '/reports' : '/notifications';
  const paths: Record<string, string> = {
    deliverable: `/deliverables/${id}`, request: `/requests/${id}`, campaign: `/campaigns/${id}`, project: `/projects/${id}`,
    client: `/clients/${id}`, task: `/tasks?open=${id}`, content: `/content?open=${id}`, contract: `/contracts?open=${id}`,
    invoice: `/invoices?open=${id}`, report: '/reports', leave: '/attendance?tab=leave', attendance: '/attendance', late_appeal: '/attendance?tab=appeals', job_book: `/job-book?user=${id}`,
    chat: `/chat?client=${id}`,
    staff_request: '/my-requests',
    complaint: `/complaints?open=${id}`,
    service_order: `/orders?open=${id}`,
    team_chat: `/team-chat?c=${id}`,
  };
  return paths[entity] ?? '/notifications';
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Demo / local accounts never get mail. */
const deliverable = (email?: string) => !!email && /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email) && !/\.(local|test|example|invalid|localhost)$/i.test(email) && !/@example\.(com|org|net)$/i.test(email);

export function buildEmail(m: OutboundMessage) {
  const isAr = m.locale === 'ar';
  const dict = dicts[m.locale] ?? dicts.en;
  const appName = dict['app.name'] ?? 'OG System';
  const sentence = notificationSentence(m.locale, m.type, m.data);
  const url = `${appUrl()}${notificationPath(m.entity ?? '', m.entityId)}`;
  const open = isAr ? 'فتح في النظام' : 'Open in the system';
  const hi = isAr ? `مرحبًا ${m.recipient.name}،` : `Hi ${m.recipient.name},`;
  const html = `<!doctype html><html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}"><body style="margin:0;background:#f4f4f5;font-family:-apple-system,Segoe UI,Tahoma,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:14px;padding:28px;text-align:${isAr ? 'right' : 'left'}">
<tr><td style="font-size:13px;color:#71717a;padding-bottom:18px;font-weight:600">${esc(appName)}</td></tr>
<tr><td style="font-size:14px;color:#3f3f46;padding-bottom:8px">${esc(hi)}</td></tr>
<tr><td style="font-size:16px;color:#18181b;line-height:1.55;padding-bottom:24px;font-weight:600">${esc(sentence)}</td></tr>
<tr><td><a href="${esc(url)}" style="display:inline-block;background:#18181b;color:#fff;text-decoration:none;padding:11px 20px;border-radius:10px;font-size:14px;font-weight:600">${open}</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject: `${appName}: ${sentence}`.slice(0, 200), html, text: `${hi}\n\n${sentence}\n\n${open}: ${url}` };
}

/** Off by default: the free Resend plan is kept for the clients' and leads' emails. */
export const staffEmailsOn = () => env.STAFF_EMAILS?.trim().toLowerCase() === 'on';

export const emailChannel: OutboundChannel = {
  channel: 'EMAIL',
  isConfigured: () => !!apiKey() && !!from(),
  async send(m) {
    if (m.recipient.role !== 'CLIENT' && !staffEmailsOn()) return;
    if (!deliverable(m.recipient.email)) return;
    const mail = buildEmail(m);
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: from(), to: [m.recipient.email], subject: mail.subject, html: mail.html, text: mail.text }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.error('[email] send failed', res.status, (await res.text().catch(() => '')).slice(0, 300));
  },
};

registerChannel(emailChannel);
