// The client machine's messages to a website lead: the welcome, the five follow-ups and the booking confirmation.
// Each step has an email (Resend) and a WhatsApp template. WhatsApp only sends templates Meta approved beforehand, so the
// WhatsApp texts live in Meta (docs/whatsapp-templates.md has them word for word): only the variables are sent from
// here, so a change to a template's variables or buttons means changing both. The {{n}} order of `wa.params` is the template's variable order.
//
// Business content the copy depends on comes from settings, never invented here:
//   LEAD_VIDEO_URL            Omar's 30-second message (welcome email)
//   LEAD_OBJECTION_VIDEO_URL  Omar's one-minute answer to "too expensive" / "not now" (day 7: skipped without it)
//   LEAD_PRICING_URL          the prices page (day 7 button; the booking link when unset)
//   LEAD_MONTHLY_SLOTS        new clients a month (day 14 counts what is left: skipped without it or when none are left)
//   LEAD_STORIES              success stories as JSON (day 3 picks one by field and problem: skipped without a match)

export type Step = 'WELCOME' | 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'BOOKED' | 'MEETING_DAY' | 'MEETING_HOUR' | 'NO_SHOW' | 'INVOICE' | 'INVOICE_REMINDER' | 'PORTAL';
export type OfferLine = { name: string; amount: number; days?: number | null; share?: number | null };
export type OrderedService = { name: string; nameAr: string | null; price: number; priceType: string; priceFrom: boolean };
export type Story = { industries?: string[]; problems?: string[]; ar: string; en: string };

export interface CopyInput {
  locale: string;
  firstName: string;
  brand: string;
  bookUrl: string;
  videoUrl?: string | null;
  story?: Story | null;
  objectionVideoUrl?: string | null;
  pricingUrl?: string | null;
  slotsLeft?: number | null;
  meetingAt?: Date | null;
  offer?: { lines: OfferLine[]; total: number; deposit: number; payUrl: string | null; expiresAt?: Date | null } | null; // payUrl: our /api/m/pay/:token redirect (null: no Nomod link)
  order?: OrderedService[] | null; // the services they picked (a service order); empty for a free diagnosis
  portalUrl?: string | null; // the one-time "choose your password" link (email only)
  email?: string;
}

export interface Copy {
  subject: string;
  lines: string[]; // email paragraphs
  video?: { url: string; label: string };
  button?: { url: string; label: string };
  foot: string[];
  plain?: boolean; // a plain letter with a text link: no dark header, no big button
  wa: { template: string; params: string[]; button?: string }; // button = the URL button's dynamic suffix
}

const ar = (l: string) => l === 'ar';
export const money = (n: number, l: string) => `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${ar(l) ? 'درهم' : 'AED'}`;
/** A picked service with its menu price, as the lead saw it: "• Photo shoot: 750 AED". */
const orderedLine = (s: OrderedService, l: string) => {
  const A = ar(l);
  const price = s.priceType === 'PERCENT_OF_SPEND' ? (A ? `${s.price}% من ميزانية الإعلانات` : `${s.price}% of the ad spend`)
    : `${s.priceFrom ? (A ? 'من ' : 'from ') : ''}${money(s.price, l)}${s.priceType === 'MONTHLY' ? (A ? ' في الشهر' : ' a month') : ''}`;
  return `• ${(A && s.nameAr) || s.name}: ${price}`;
};
const sign = (l: string) => (ar(l) ? 'عمر، أوبريشن جين' : 'Omar, Operation Gen');
const whenText = (d: Date, l: string) =>
  new Intl.DateTimeFormat(ar(l) ? 'ar-AE' : 'en-GB', { timeZone: 'Asia/Dubai', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(d);
const dayText = (d: Date, l: string) => new Intl.DateTimeFormat(ar(l) ? 'ar-AE' : 'en-GB', { timeZone: 'Asia/Dubai', weekday: 'long', day: 'numeric', month: 'long' }).format(d);
/** WhatsApp template parameters cannot hold line breaks, tabs or more than 4 spaces in a row. */
export const waText = (s: string) => s.replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 900);

/** The booking link's suffix after the landing page address: the WhatsApp button's {{1}}. */
export const bookSuffix = (token: string, locale: string, order = false) => `?t=${encodeURIComponent(token)}&lang=${locale === 'ar' ? 'ar' : 'en'}${order ? '&for=order' : ''}`;

/** What a step says, or the reason it has nothing to say yet (the step is then recorded as skipped). */
export function copyFor(step: Step, i: CopyInput, token: string): Copy | { skip: string } {
  const A = ar(i.locale);
  // a service order gets a consultation meeting, everyone else the free diagnosis (the same words as the thank-you page)
  const order = !!i.order?.length;
  const book = { url: i.bookUrl, label: order ? (A ? 'احجز اجتماع الاستشارة' : 'Book the consultation') : A ? 'احجز موعد التشخيص' : 'Book the diagnosis' };
  const session = order ? (A ? 'اجتماع الاستشارة' : 'consultation meeting') : A ? 'جلسة التشخيص المجاني' : 'free diagnosis session';
  const foot = [sign(i.locale)];
  const suffix = bookSuffix(token, i.locale, order);
  switch (step) {
    case 'WELCOME': // a plain letter that reads as a confirmation: with the red booking button Gmail filed it under Promotions
      return {
        subject: A ? `وصلنا طلبك يا ${i.firstName}` : `We got your request, ${i.firstName}`,
        lines: order
          ? (A
            ? [`أهلًا ${i.firstName}،`, `طلب ${i.brand} وصلنا، ونراجعه الآن. الخدمات التي اخترتها:`, ...i.order!.map((s) => orderedLine(s, i.locale)), 'الخطوة التالية: احجز اجتماع الاستشارة، لنتأكد أن الخدمة تناسب ما تحتاجه. بعده نؤكد لك السعر وموعد التسليم بالإيميل.']
            : [`Hi ${i.firstName},`, `${i.brand}'s order reached us and we are reviewing it now. The services you picked:`, ...i.order!.map((s) => orderedLine(s, i.locale)), 'Next step: book a consultation meeting, so we can make sure the service fits what you need. After it we confirm the price and the delivery date by email.'])
          : A
          ? [`أهلًا ${i.firstName}،`, `طلب ${i.brand} وصلنا، ونراجعه الآن.`, 'الخطوة التالية: احجز موعد التشخيص. في الاجتماع نوضّح لك أين المشكلة.']
          : [`Hi ${i.firstName},`, `${i.brand}'s request reached us and we are reviewing it now.`, 'Next step: book your diagnosis meeting. In it we show you where the problem is.'],
        plain: true,
        video: i.videoUrl ? { url: i.videoUrl, label: A ? '▶ رسالة من عمر · 30 ثانية' : '▶ A message from Omar · 30 seconds' } : undefined,
        button: book,
        foot: [A ? 'قبل الاجتماع، جهّز رابط حسابك أو موقعك.' : 'Before the meeting, have your account or site link ready.', ...foot],
        wa: { template: 'og_welcome', params: [i.firstName, i.brand], button: suffix },
      };
    case 'F1':
      return {
        subject: A ? `طلب ${i.brand} ما زال عندنا` : `${i.brand}'s request is still with us`,
        lines: A
          ? [`أهلًا ${i.firstName}،`, `طلب ${i.brand} ما زال عندنا، وموعدك محجوز لك حتى الغد.`]
          : [`Hi ${i.firstName},`, `${i.brand}'s request is still with us, and your spot is held until tomorrow.`],
        button: { url: i.bookUrl, label: A ? 'احجز' : 'Book' },
        foot,
        wa: { template: 'og_f1_spot', params: [i.firstName, i.brand], button: suffix },
      };
    case 'F2': {
      if (!i.story) return { skip: 'NO_STORY' };
      const story = A ? i.story.ar : i.story.en;
      return {
        subject: A ? `${i.firstName}، علامة تجارية تشبه ${i.brand}` : `${i.firstName}, a brand like ${i.brand}`,
        lines: [A ? `أهلًا ${i.firstName}،` : `Hi ${i.firstName},`, story, A ? `نقدر نعمل الشيء نفسه مع ${i.brand}.` : `We can do the same for ${i.brand}.`],
        button: { url: i.bookUrl, label: A ? 'احجز' : 'Book' },
        foot,
        wa: { template: 'og_f2_story', params: [i.firstName, waText(story), i.brand], button: suffix },
      };
    }
    case 'F3': {
      if (!i.objectionVideoUrl) return { skip: 'NO_OBJECTION_VIDEO' };
      const prices = i.pricingUrl ? { url: i.pricingUrl, label: A ? 'شوف الأسعار' : 'See the prices' } : book;
      return {
        subject: A ? 'غالي؟ أو ليس وقته؟' : 'Too expensive? Not the right time?',
        lines: A
          ? [`أهلًا ${i.firstName}،`, 'إذا كان ما يوقفك السعر أو التوقيت، عمر يجاوبك في دقيقة.']
          : [`Hi ${i.firstName},`, 'If price or timing is what is stopping you, Omar answers it in one minute.'],
        video: { url: i.objectionVideoUrl, label: A ? '▶ عمر يجاوب · دقيقة' : '▶ Omar answers · one minute' },
        button: prices,
        foot,
        wa: { template: 'og_f3_objection', params: [i.firstName, i.objectionVideoUrl] }, // no button: the video link is in the text
      };
    }
    case 'F4': {
      if (!i.slotsLeft || i.slotsLeft < 1) return { skip: i.slotsLeft === null || i.slotsLeft === undefined ? 'NO_SLOTS_SETTING' : 'NO_SLOTS_LEFT' };
      const n = String(i.slotsLeft);
      return {
        subject: A ? `باقي ${n} أماكن هذا الشهر` : `${n} spots left this month`,
        lines: A ? [`أهلًا ${i.firstName}،`, `باقي ${n} أماكن هذا الشهر.`] : [`Hi ${i.firstName},`, `${n} spots are left this month.`],
        button: { url: i.bookUrl, label: A ? 'احجز' : 'Book' },
        foot,
        wa: { template: 'og_f4_spots', params: [i.firstName, n], button: suffix },
      };
    }
    case 'F5':
      return {
        subject: A ? `هل نغلق طلب ${i.brand}؟` : `Shall we close ${i.brand}'s request?`,
        lines: A
          ? [`أهلًا ${i.firstName}،`, 'سأغلق طلبك. إذا كنت ما زلت مهتمًا، رد بكلمة نعم.']
          : [`Hi ${i.firstName},`, 'I am going to close your request. If you are still interested, reply with yes.'],
        foot,
        wa: { template: 'og_f5_close', params: [i.firstName] },
      };
    case 'INVOICE':
    case 'INVOICE_REMINDER': {
      const o = i.offer;
      if (!o) return { skip: 'NO_OFFER' };
      if (!o.payUrl) return { skip: 'NO_PAYMENT_LINK' };
      const dep = money(o.deposit, i.locale);
      const first = step === 'INVOICE';
      const lines = o.lines.map((l) => `• ${l.name}: ${money(l.amount, i.locale)}`
        + (l.share ? (A ? ` + ${l.share}% من المبيعات` : ` + ${l.share}% of sales`) : '')
        + (l.days ? (A ? ` · مدة التسليم: ${l.days} يوم` : ` · delivery: ${l.days} days`) : ''));
      const delivery = o.lines.some((l) => l.days) ? [A ? 'المدة تبدأ من يوم استلام كل المطلوب.' : 'Delivery time starts the day we receive everything we need.'] : [];
      const until = o.expiresAt ? [A ? `العرض صالح حتى ${dayText(o.expiresAt, i.locale)}.` : `The offer is open until ${dayText(o.expiresAt, i.locale)}.`] : [];
      return {
        subject: first ? (A ? `عرض ${i.brand} جاهز` : `${i.brand}'s offer is ready`) : (A ? `تذكير: الدفعة الأولى لعرض ${i.brand}` : `Reminder: the first payment for ${i.brand}`),
        lines: first
          ? (A
            ? [`أهلًا ${i.firstName}،`, `عرض ${i.brand} جاهز، حسب ما اتفقنا عليه في الاجتماع:`, ...lines, `الإجمالي: ${money(o.total, i.locale)}. الدفعة الأولى 50%: ${dep}، والباقي بعد ما نبدأ.`, ...delivery, ...until]
            : [`Hi ${i.firstName},`, `${i.brand}'s offer is ready, as we agreed in the meeting:`, ...lines, `Total: ${money(o.total, i.locale)}. First payment, 50%: ${dep}; the rest once we start.`, ...delivery, ...until])
          : (A
            ? [`أهلًا ${i.firstName}،`, `الدفعة الأولى لعرض ${i.brand} (${dep}) ما زالت بانتظارك. أول ما تصل نبدأ التجهيز.`, ...until]
            : [`Hi ${i.firstName},`, `The first payment for ${i.brand} (${dep}) is still waiting. As soon as it arrives we start getting ready.`, ...until]),
        button: { url: o.payUrl, label: A ? `ادفع الدفعة الأولى (${dep})` : `Pay the first 50% (${dep})` },
        foot,
        wa: { template: first ? 'og_invoice' : 'og_invoice_reminder', params: [i.firstName, i.brand, dep], button: encodeURIComponent(token) },
      };
    }
    case 'PORTAL': {
      if (!i.portalUrl) return { skip: 'NO_PORTAL_ACCOUNT' };
      return {
        subject: A ? `أهلًا بك في أوبريشن جين يا ${i.firstName}` : `Welcome to Operation Gen, ${i.firstName}`,
        lines: A
          ? [`أهلًا ${i.firstName}،`, `وصلت الدفعة الأولى، و${i.brand} صار رسميًا معنا.`, '1. ادخل على بوابتك واختر كلمة السر (الرابط صالح 7 أيام).', '2. كمّل فورم التسجيل: البيانات، الخدمات، الهدف، الميزانية والصلاحيات.', '3. مدير حسابك يتواصل معك لتحديد اجتماع البداية خلال 48 ساعة.']
          : [`Hi ${i.firstName},`, `Your first payment arrived and ${i.brand} is officially with us.`, '1. Open your portal and choose your password (the link works for 7 days).', '2. Fill in the registration form: details, services, goal, budget and access.', '3. Your account manager will reach out to set the kickoff meeting within 48 hours.'],
        button: { url: i.portalUrl, label: A ? 'ادخل على البوابة' : 'Open your portal' },
        foot,
        wa: { template: 'og_portal', params: [i.firstName, i.brand, i.email ?? ''] },
      };
    }
    case 'MEETING_DAY':
    case 'MEETING_HOUR': {
      if (!i.meetingAt) return { skip: 'NO_MEETING_TIME' };
      const when = whenText(i.meetingAt, i.locale);
      const day = step === 'MEETING_DAY';
      return {
        subject: day ? (A ? `تذكير: ${session} غدًا` : `Reminder: your ${session} is tomorrow`) : (A ? `${session} ${order ? 'يبدأ' : 'تبدأ'} قريبًا` : `Your ${session} starts soon`),
        lines: A
          ? [`أهلًا ${i.firstName}،`, `نذكّرك ب${session}: ${when} (بتوقيت الإمارات).`, 'رابط الدخول في رسالة تأكيد الحجز.']
          : [`Hi ${i.firstName},`, `A reminder of your ${session}: ${when} (UAE time).`, 'The link to join is in your booking confirmation.'],
        foot,
        wa: { template: 'og_meeting_reminder', params: [i.firstName, when] },
      };
    }
    case 'NO_SHOW':
      return {
        subject: A ? 'لم نلتقِ في الجلسة، اختر موعدًا آخر' : 'We missed you. Pick another time',
        lines: A
          ? [`أهلًا ${i.firstName}،`, `انتظرناك في ${session} ولم نلتقِ. لا مشكلة، اختر موعدًا آخر يناسبك.`]
          : [`Hi ${i.firstName},`, `We waited for you in the ${session}. No problem, pick another time that suits you.`],
        button: { url: i.bookUrl, label: A ? 'اختر موعدًا آخر' : 'Pick another time' },
        foot,
        wa: { template: 'og_no_show', params: [i.firstName], button: suffix },
      };
    case 'BOOKED': {
      const when = i.meetingAt ? whenText(i.meetingAt, i.locale) : null;
      return {
        subject: order ? (A ? 'تم حجز اجتماع الاستشارة' : 'Your consultation meeting is booked') : A ? 'تم حجز موعد التشخيص' : 'Your diagnosis meeting is booked',
        lines: A
          ? [`أهلًا ${i.firstName}،`, when ? `موعدك: ${when} (بتوقيت الإمارات).` : 'وصلنا حجزك.', 'جهّز رابط حسابك أو موقعك، ونراك في الاجتماع.']
          : [`Hi ${i.firstName},`, when ? `Your meeting: ${when} (UAE time).` : 'We have your booking.', 'Have your account or site link ready. See you in the meeting.'],
        foot,
        wa: { template: 'og_booked', params: [i.firstName, when ?? (A ? 'كما اخترت في الحجز' : 'as you picked it')] },
      };
    }
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The email: the mockup's layout (dark header with the name, red video card and button), in plain tables for mail apps. */
export function emailHtml(c: Copy, locale: string, stopUrl: string): { html: string; text: string } {
  const A = ar(locale);
  const dir = A ? 'rtl' : 'ltr';
  const align = A ? 'right' : 'left';
  const brandName = A ? 'أوبريشن <span style="color:#e11d2e">جين</span>' : 'Operation <span style="color:#e11d2e">Gen</span>';
  const stop = A ? 'لا تريد رسائل أخرى؟ أوقفها من هنا' : 'No more messages? Stop them here';
  const p = (s: string, i: number) => `<tr><td style="font-size:${i === 0 ? 15 : 16}px;color:#18181b;line-height:1.7;padding-bottom:14px">${esc(s)}</td></tr>`;
  const link = (l: { url: string; label: string }) => `<p style="margin:0 0 16px"><a href="${esc(l.url)}">${esc(l.label)}</a></p>`;
  const letter = `<!doctype html><html lang="${A ? 'ar' : 'en'}" dir="${dir}"><body dir="${dir}" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.8;color:#222;text-align:${align}">
${c.lines.map((s) => `<p style="margin:0 0 16px">${esc(s)}</p>`).join('\n')}
${c.video ? link(c.video) : ''}${c.button ? link(c.button) : ''}
${c.foot.map((s) => `<p style="margin:0 0 6px">${esc(s)}</p>`).join('\n')}
<p style="margin:24px 0 0;font-size:12px"><a href="${esc(stopUrl)}" style="color:#777">${stop}</a></p>
</body></html>`;
  const html = c.plain ? letter : `<!doctype html><html lang="${A ? 'ar' : 'en'}" dir="${dir}"><body style="margin:0;background:#f2f3f5;font-family:-apple-system,Segoe UI,Tahoma,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden;text-align:${align}" dir="${dir}">
<tr><td style="background:#1b1b1b;padding:20px 26px;font-size:19px;font-weight:800;color:#fff">${brandName}</td></tr>
<tr><td style="padding:26px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${c.lines.map(p).join('\n')}
${c.video ? `<tr><td style="padding:4px 0 20px"><a href="${esc(c.video.url)}" style="display:block;background:#b5121b;background-image:linear-gradient(135deg,#e11d2e,#1b1b1b);border-radius:14px;padding:56px 16px;text-align:center;color:#fff;text-decoration:none;font-weight:700;font-size:16px">${esc(c.video.label)}</a></td></tr>` : ''}
${c.button ? `<tr><td style="padding:2px 0 22px"><a href="${esc(c.button.url)}" style="display:inline-block;background:#e11d2e;color:#fff;text-decoration:none;padding:13px 26px;border-radius:12px;font-size:15px;font-weight:700">${esc(c.button.label)}</a></td></tr>` : ''}
${c.foot.map((s) => `<tr><td style="font-size:13px;color:#6b7280;line-height:1.7">${esc(s)}</td></tr>`).join('\n')}
<tr><td style="padding-top:22px;font-size:11px"><a href="${esc(stopUrl)}" style="color:#9ca3af">${stop}</a></td></tr>
</table></td></tr></table></td></tr></table></body></html>`;
  const text = [
    ...c.lines,
    c.video ? `${c.video.label}: ${c.video.url}` : null,
    c.button ? `${c.button.label}: ${c.button.url}` : null,
    '',
    ...c.foot,
    '',
    `${stop}: ${stopUrl}`,
  ].filter((x) => x !== null).join('\n\n');
  return { html, text };
}
