// leadMessagesRouter -> /api/m   (no session, no origin check: opened from emails and called by Meta)
//   GET  /stop/:token   the "stop these messages" link in every lead email: a page with one button
//   POST /stop/:token   that button, and mail apps' one-click unsubscribe (List-Unsubscribe-Post): stops the follow-ups
//   GET  /whatsapp      Meta's webhook check (hub.challenge), answered only with our WHATSAPP_VERIFY_TOKEN
//   POST /whatsapp      Meta's webhook: a lead's reply stops their follow-ups and tells the account manager to call;
//                       a failed delivery is written on its message. Signed with WHATSAPP_APP_SECRET (checked).
import { Router, type Response } from 'express';
import { prisma } from '../db';
import { asyncHandler } from '../lib/http';
import { validWebhookSignature } from '../integrations/whatsapp';
import { markReplied, stopFollowUps } from '../services/leadMachine';

export const leadMessagesRouter = Router();

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function page(res: Response, status: number, locale: string, title: string, body: string) {
  const ar = locale === 'ar';
  res.status(status)
    .setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'")
    .setHeader('Cache-Control', 'no-store')
    .type('html')
    .send(`<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>
<body style="margin:0;background:#f2f3f5;font-family:-apple-system,Segoe UI,Tahoma,Arial,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center">
<main style="background:#fff;border-radius:16px;padding:32px 28px;max-width:420px;margin:16px;text-align:center"><h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1>${body}</main></body></html>`);
}

const lead = (token: string) => (token.length >= 20 && token.length <= 64 ? prisma.lead.findUnique({ where: { token } }) : Promise.resolve(null));

leadMessagesRouter.get('/stop/:token', asyncHandler(async (req, res) => {
  const l = await lead(req.params.token);
  const loc = l?.locale ?? 'ar';
  const ar = loc === 'ar';
  if (!l) return page(res, 404, loc, ar ? 'الرابط غير صحيح' : 'This link is not valid', '');
  if (l.optedOutAt) return page(res, 200, loc, ar ? 'أوقفنا الرسائل' : 'Messages stopped', `<p style="color:#52525b">${ar ? 'لن تصلك رسائل أخرى منا عن هذا الطلب.' : 'You will not get more messages from us about this request.'}</p>`);
  page(res, 200, loc, ar ? 'إيقاف الرسائل' : 'Stop the messages',
    `<p style="color:#52525b;line-height:1.7">${ar ? `لن تصلك رسائل أخرى عن طلب ${esc(l.brand)}.` : `You will not get more messages about ${esc(l.brand)}'s request.`}</p>
<form method="post"><button style="background:#e11d2e;color:#fff;border:0;border-radius:12px;padding:12px 24px;font-size:15px;font-weight:700;cursor:pointer">${ar ? 'أوقف الرسائل' : 'Stop the messages'}</button></form>`);
}));

leadMessagesRouter.post('/stop/:token', asyncHandler(async (req, res) => {
  const l = await lead(req.params.token);
  const loc = l?.locale ?? 'ar';
  const ar = loc === 'ar';
  if (!l) return page(res, 404, loc, ar ? 'الرابط غير صحيح' : 'This link is not valid', '');
  const now = new Date();
  if (!l.optedOutAt) await prisma.lead.update({ where: { id: l.id }, data: { optedOutAt: now } });
  await stopFollowUps(l.id, 'OPTED_OUT', now);
  page(res, 200, loc, ar ? 'أوقفنا الرسائل' : 'Messages stopped', `<p style="color:#52525b">${ar ? 'لن تصلك رسائل أخرى منا عن هذا الطلب.' : 'You will not get more messages from us about this request.'}</p>`);
}));

leadMessagesRouter.get('/whatsapp', (req, res) => {
  const want = process.env.WHATSAPP_VERIFY_TOKEN?.trim();
  if (want && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === want) {
    return res.type('text').send(String(req.query['hub.challenge'] ?? ''));
  }
  res.sendStatus(403);
});

type WaValue = {
  messages?: { from?: string; type?: string; text?: { body?: string }; button?: { text?: string }; interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } } }[];
  statuses?: { id?: string; status?: string; errors?: { code?: number; title?: string }[] }[];
};

leadMessagesRouter.post('/whatsapp', asyncHandler(async (req, res) => {
  if (!validWebhookSignature((req as { rawBody?: string }).rawBody, req.get('x-hub-signature-256'))) return res.sendStatus(401);
  const values: WaValue[] = (req.body?.entry ?? []).flatMap((e: { changes?: { value?: WaValue }[] }) => (e.changes ?? []).map((c) => c.value ?? {}));
  for (const v of values) {
    for (const m of v.messages ?? []) {
      if (!m.from) continue;
      const l = await prisma.lead.findFirst({ where: { waId: m.from.replace(/\D/g, '') }, orderBy: { createdAt: 'desc' } });
      if (!l) continue;
      const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? `[${m.type ?? 'message'}]`;
      await markReplied(l, text, null);
    }
    for (const s of v.statuses ?? []) {
      if (s.status !== 'failed' || !s.id) continue;
      const e = s.errors?.[0];
      await prisma.leadMessage.updateMany({ where: { providerId: s.id, channel: 'WHATSAPP' }, data: { status: 'FAILED', reason: `WA_${e?.code ?? 'ERROR'}: ${(e?.title ?? '').slice(0, 160)}` } });
    }
  }
  res.sendStatus(200);
}));
