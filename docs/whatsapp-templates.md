# WhatsApp templates for the website leads (client machine)

WhatsApp Business only lets a business start a conversation with a **template Meta approved beforehand**. These are the
ten templates the system sends (`server/src/services/leadCopy.ts`). Create each one in
**WhatsApp Manager → Message templates → Create template**, in **both languages** (Arabic `ar` and English `en`),
with **exactly the name, variables and buttons below**. The system sends only the variables; the text lives in Meta.

Booking button (every "احجز" / "Book" button below): type **Visit website**, URL type **Dynamic**:

```
https://mohamedashraf898.github.io/New-Era/thanks.html{{1}}
```

Example value for the review: `?t=example&lang=ar`. When the landing page moves to ogoperation.com, change the
`LANDING_URL` setting **and** this button URL in every template (Meta re-reviews them).

| # | Name | Category | When |
|---|------|----------|------|
| 1 | `og_welcome` | Utility | the moment the form is sent |
| 2 | `og_f1_spot` | Marketing | day 1 |
| 3 | `og_f2_story` | Marketing | day 3 |
| 4 | `og_f3_objection` | Marketing | day 7 |
| 5 | `og_f4_spots` | Marketing | day 14 |
| 6 | `og_f5_close` | Marketing | day 30 |
| 7 | `og_booked` | Utility | the meeting is booked |
| 8 | `og_invoice` | Utility | the offer after the diagnosis meeting (50% payment link) |
| 9 | `og_invoice_reminder` | Utility | 24 hours later, still unpaid |
| 10 | `og_portal` | Utility | the first payment arrived (portal + registration form) |
| 11 | `og_meeting_reminder` | Utility | a day and an hour before the meeting |
| 12 | `og_no_show` | Utility | the account manager marked that the lead did not come (once) |

Payment button (`og_invoice`, `og_invoice_reminder`): type **Visit website**, URL type **Dynamic**:

```
https://system.ogoperation.com/api/m/pay/{{1}}
```

Example value for the review: `example`. The system sends the lead's token; the page forwards to the current Nomod checkout.

---

### 1. `og_welcome`
Variables: `{{1}}` first name · `{{2}}` brand. Button: booking (dynamic), text «احجز موعدك» / "Book your meeting".

**ar**
```
أهلًا {{1}}، معك عمر من أوبريشن جين.
طلب {{2}} وصلنا ونراجعه.
الخطوة التالية: احجز موعد التشخيص من هنا 👇
```
**en**
```
Hi {{1}}, this is Omar from Operation Gen.
We got {{2}}'s request and we're reviewing it.
Next step: book your diagnosis meeting here 👇
```
(The mockup shows Omar's 30-second video on top. Once the video exists, add a **Video** header to this template and
tell me: the system then has to send the video with it.)

### 2. `og_f1_spot`
Variables: `{{1}}` first name · `{{2}}` brand. Button: booking (dynamic), «احجز» / "Book".

**ar**
```
أهلًا {{1}}، طلب {{2}} ما زال عندنا، وموعدك محجوز لك حتى الغد.
```
**en**
```
Hi {{1}}, {{2}}'s request is still with us, and your spot is held until tomorrow.
```

### 3. `og_f2_story`
Variables: `{{1}}` first name · `{{2}}` the success story (one paragraph, from `LEAD_STORIES`) · `{{3}}` brand.
Button: booking (dynamic), «احجز» / "Book".

**ar**
```
أهلًا {{1}}،
{{2}}
نقدر نعمل الشيء نفسه مع {{3}}.
```
**en**
```
Hi {{1}},
{{2}}
We can do the same for {{3}}.
```

### 4. `og_f3_objection`
Variables: `{{1}}` first name · `{{2}}` link to Omar's one-minute video (`LEAD_OBJECTION_VIDEO_URL`). No button.

**ar**
```
أهلًا {{1}}، إذا كان ما يوقفك السعر أو التوقيت، عمر يجاوبك في دقيقة:
{{2}}
```
**en**
```
Hi {{1}}, if price or timing is what's stopping you, Omar answers it in one minute:
{{2}}
```

### 5. `og_f4_spots`
Variables: `{{1}}` first name · `{{2}}` spots left this month (counted by the system). Button: booking (dynamic), «احجز» / "Book".

**ar**
```
أهلًا {{1}}، باقي {{2}} أماكن هذا الشهر.
```
**en**
```
Hi {{1}}, {{2}} spots are left this month.
```

### 6. `og_f5_close`
Variables: `{{1}}` first name. Button: **Quick reply** «نعم» / "Yes" (a tap counts as a reply and reaches the account manager).

**ar**
```
أهلًا {{1}}، سأغلق طلبك. إذا كنت ما زلت مهتمًا، رد بكلمة نعم.
```
**en**
```
Hi {{1}}, I'm going to close your request. If you're still interested, reply with yes.
```

### 7. `og_booked`
Variables: `{{1}}` first name · `{{2}}` the meeting time (e.g. «الأربعاء 24 ديسمبر، 2:00 م»). No button.

**ar**
```
أهلًا {{1}}، تم حجز موعد التشخيص: {{2}} (بتوقيت الإمارات).
جهّز رابط حسابك أو موقعك، ونراك في الاجتماع.
```
**en**
```
Hi {{1}}, your diagnosis meeting is booked: {{2}} (UAE time).
Have your account or site link ready. See you in the meeting.
```

### 8. `og_invoice`
Variables: `{{1}}` first name · `{{2}}` brand · `{{3}}` the first payment (e.g. «1,375 درهم»). Button: payment (dynamic), «ادفع الدفعة الأولى» / "Pay the first 50%".

**ar**
```
أهلًا {{1}}، عرض {{2}} جاهز حسب ما اتفقنا عليه في الاجتماع.
الدفعة الأولى 50%: {{3}}، والباقي بعد ما نبدأ. التفاصيل في إيميلك.
```
**en**
```
Hi {{1}}, {{2}}'s offer is ready, as we agreed in the meeting.
First payment, 50%: {{3}}; the rest once we start. The details are in your email.
```

### 9. `og_invoice_reminder`
Variables: `{{1}}` first name · `{{2}}` brand · `{{3}}` the first payment. Button: payment (dynamic), «ادفع» / "Pay".

**ar**
```
أهلًا {{1}}، الدفعة الأولى لعرض {{2}} ({{3}}) ما زالت بانتظارك. أول ما تصل نبدأ التجهيز.
```
**en**
```
Hi {{1}}, the first payment for {{2}} ({{3}}) is still waiting. As soon as it arrives we start getting ready.
```

### 10. `og_portal`
Variables: `{{1}}` first name · `{{2}}` brand · `{{3}}` the email the portal link went to. No button (the one-time
password link goes by email only).

**ar**
```
أهلًا {{1}}، وصلت الدفعة الأولى و{{2}} صار رسميًا معنا 🎉
أرسلنا رابط بوابتك وفورم التسجيل إلى {{3}}. مدير حسابك يتواصل معك لتحديد اجتماع البداية خلال 48 ساعة.
```
**en**
```
Hi {{1}}, your first payment arrived and {{2}} is officially with us 🎉
We sent your portal link and the registration form to {{3}}. Your account manager will reach out to set the kickoff meeting within 48 hours.
```

---

## Settings (Cloudflare secrets / vars on the `famolya` Worker)

| Setting | What | Needed for |
|---------|------|-----------|
| `RESEND_API_KEY` (secret) | Resend API key, domain ogoperation.com verified in Resend | every email |
| `MAIL_FROM` | e.g. `OG System <notifications@ogoperation.com>` (client notification emails too; staff get none unless `STAFF_EMAILS` is `on`) | every email |
| `LEAD_MAIL_FROM` | optional, e.g. `عمر من أوبريشن جين <omar@ogoperation.com>`; else `MAIL_FROM` | lead emails |
| `WHATSAPP_TOKEN` (secret) | permanent system-user token with `whatsapp_business_messaging` | WhatsApp |
| `WHATSAPP_PHONE_ID` | the number's Phone number ID (WhatsApp → API setup) | WhatsApp |
| `WHATSAPP_APP_SECRET` (secret) | the Meta app's secret (replies are signed with it) | WhatsApp replies |
| `WHATSAPP_VERIFY_TOKEN` (secret) | any long random text, typed again in the app's webhook settings | WhatsApp replies |
| `LEAD_MEETING_REMINDERS` | `off` when Zoho Bookings sends its own reminders (else the client gets both) | meeting reminders |
| `LEAD_VIDEO_URL` | Omar's 30-second video | welcome email |
| `LEAD_STORIES` | JSON: `[{"industries":["BEAUTY"],"problems":["ADS_NOT_SELLING"],"ar":"…","en":"…"}]` (filters optional) | day 3 |
| `LEAD_OBJECTION_VIDEO_URL` | Omar's one-minute video | day 7 |
| `LEAD_PRICING_URL` | the prices page (else the email button books) | day 7 email |
| `LEAD_MONTHLY_SLOTS` | new clients a month (the system subtracts this month's paid leads) | day 14 |
| `NOMOD_API_KEY` (secret) + `NOMOD_WEBHOOK_SECRET` (secret) | Nomod; webhook URL `https://system.ogoperation.com/api/nomod/webhook` | the offer's 50% link, payment confirmed by itself |
| `ZOHO_BOOKINGS_SECRET` (secret) | the same random value in the Zoho Bookings Custom Function (header `x-og-secret`); see docs/zoho-bookings.md | bookings recorded on the lead, follow-ups stop |
| `LEAD_AUDIENCE_AD_ACCOUNT` + `LEAD_AUDIENCE_TOKEN` (secret, optional) | the agency ad account (act_… or digits) and a Meta token with `ads_management` on it (else the agency Meta connection is used, which then needs `ads_management`); the ad account must accept Meta's Custom Audience terms | the weekly audience of leads who never replied (step 4) |

Webhook (Meta app → WhatsApp → Configuration): callback URL `https://system.ogoperation.com/api/m/whatsapp`,
verify token = `WHATSAPP_VERIFY_TOKEN`, subscribe to **messages**.

A step without what it needs is skipped and shown on the Website leads page; it is never sent half done.

### 11. `og_meeting_reminder`
Variables: `{{1}}` first name · `{{2}}` when (day and time, UAE). No button. Text: the MEETING_DAY text in `server/src/services/leadCopy.ts`.
Needs the meeting time, which Zoho sends (docs/zoho-bookings.md).

### 12. `og_no_show`
Variable: `{{1}}` first name. Button: the booking page (Dynamic), like `og_welcome`. Text: NO_SHOW in `server/src/services/leadCopy.ts`.
