# Zoho Bookings: the diagnosis meeting

The landing page's thank-you page shows the Zoho Bookings calendar (the `/portal-embed` address; the normal booking
page refuses to load inside another page), with the name, email and phone from the form already filled in.
Zoho then tells the system about each booking through a Custom Function, and the system finds the lead by email (else phone).

## 1. The secret
Make one random value and keep it for steps 2 and 3:

    openssl rand -hex 24

## 2. The system
    cd server && npx wrangler secret put ZOHO_BOOKINGS_SECRET

## 3. Zoho Bookings: one Custom Function per event
Needs the Premium plan. Switch to the workspace (Og) → Workflows → Create Workflow → Create new workflow. One workflow each
for **Booked**, **Rescheduled** and **Canceled**: at the exact time of the event, the meeting's event type, action **Execute
custom functions**. Paste the script below, set `eventName` to `booked`, `rescheduled` or `canceled`, put the secret in
`secret`, Save. Done on 2026-12-26 (OG booked, OG rescheduled, OG canceled); a booking arrives within about 35 seconds.

```
eventName = "booked";
secret = "PASTE_THE_SECRET_HERE";
body = Map();
body.put("event", eventName);
body.put("booking_id", bookingInfo.get("booking_id"));
body.put("customer_email", bookingInfo.get("customer_email"));
body.put("customer_name", bookingInfo.get("customer_name"));
body.put("customer_contact_no", bookingInfo.get("customer_contact_no"));
body.put("iso_start_time", bookingInfo.get("iso_start_time"));
body.put("service_name", bookingInfo.get("service_name"));
headers = Map();
headers.put("Content-Type", "application/json");
headers.put("x-og-secret", secret);
response = invokeurl
[
	url :"https://system.ogoperation.com/api/public/bookings/zoho"
	type :POST
	parameters:body.toString()
	headers:headers
];
info response;
```

The answer is `{"matched":true,...}` when the booking was put on a lead, `{"matched":false}` when no lead has that
email or phone (the staff get a notification), and 401 when the secret does not match.

## What the system does
- **Booked**: the lead moves to BOOKED (from NEW, NO_REPLY or DEFERRED) with the meeting time, the follow-ups stop,
  the booking confirmation (email + WhatsApp) goes out once, the account manager and admins are told.
- **Rescheduled**: the new time is saved, the staff are told; nothing is sent to the lead.
- **Canceled**: the booking is cleared and the staff are told to get in touch. Booking again counts as a new booking.
