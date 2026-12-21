// WhatsApp Business (Meta Cloud API): sends the lead machine's approved templates and checks the webhook's signature.
// Turned on by three secrets, all from the Meta app (WhatsApp > API setup):
//   WHATSAPP_TOKEN         a permanent system-user token with whatsapp_business_messaging
//   WHATSAPP_PHONE_ID      the sending number's "Phone number ID" (not the number itself)
//   WHATSAPP_APP_SECRET    the app secret: replies come signed with it
// and WHATSAPP_VERIFY_TOKEN, any long random text, typed both here and in the app's webhook settings.
// Only a number registered on the Cloud API can send, and only templates Meta approved (docs/whatsapp-templates.md).
import crypto from 'node:crypto';

const env = process.env;
const GRAPH = 'https://graph.facebook.com/v21.0';

export const whatsappConfigured = () => !!env.WHATSAPP_TOKEN?.trim() && !!env.WHATSAPP_PHONE_ID?.trim();

/** A phone number as WhatsApp ids it: digits only, with the country code (UAE numbers typed as 05... get 971). */
export function waIdOf(phone: string): string {
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^05\d{8}$/.test(d)) d = `971${d.slice(1)}`;
  return d;
}

export type SendResult = { ok: true; id: string | null } | { ok: false; reason: string };

export async function sendTemplate(to: string, template: string, lang: string, params: string[], buttonSuffix?: string): Promise<SendResult> {
  if (!whatsappConfigured()) return { ok: false, reason: 'NOT_CONFIGURED' };
  const components: unknown[] = [];
  if (params.length) components.push({ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) });
  if (buttonSuffix) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: buttonSuffix }] });
  try {
    const res = await fetch(`${GRAPH}/${env.WHATSAPP_PHONE_ID!.trim()}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.WHATSAPP_TOKEN!.trim()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: { name: template, language: { code: lang }, components } }),
      signal: AbortSignal.timeout(8000),
    });
    const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { code?: number; message?: string } };
    if (!res.ok) return { ok: false, reason: `HTTP_${res.status}${body.error?.code ? `_${body.error.code}` : ''}: ${(body.error?.message ?? '').slice(0, 160)}` };
    return { ok: true, id: body.messages?.[0]?.id ?? null };
  } catch (err) {
    return { ok: false, reason: (err as Error)?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK' };
  }
}

/** Meta signs every webhook call: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, exact body). */
export function validWebhookSignature(rawBody: string | undefined, header: string | undefined): boolean {
  const secret = env.WHATSAPP_APP_SECRET?.trim();
  if (!secret || !rawBody || !header?.startsWith('sha256=')) return false;
  const want = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const got = header.slice(7);
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
