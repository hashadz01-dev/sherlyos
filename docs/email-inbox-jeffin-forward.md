# Jeffin forward → Resend → SherlysOS inbox

Goal: keep `jeffin@hashadz.com` on the current mailbox provider, forward copies into Resend on a **subdomain**, then show them in SherlysOS **Email inbox**.

Do **not** put Resend MX on root `hashadz.com` — that can break existing personal/company mail.

## Architecture

1. Customer / shop writes to `jeffin@hashadz.com` (unchanged).
2. Mailbox forwards (or BCC rules) to `inbox@inbound.hashadz.com`.
3. Resend receives on subdomain MX → webhook `email.received`.
4. Edge Function `resend-inbound-webhook` stores the message.
5. Ops open **Email inbox** in SherlysOS (`emails.inbox.read`).

## A. Resend receiving (subdomain)

1. In Resend → Domains, add **`inbound.hashadz.com`** (or enable receiving on that subdomain).
2. Keep root `hashadz.com` for **sending only** (already verified).
3. Add the **MX** (and any other) records Resend shows for `inbound.hashadz.com` in cPanel Zone Editor.
4. Verify receiving on that subdomain.
5. Test address: `inbox@inbound.hashadz.com`.

## B. Webhook

1. Resend → Webhooks → add endpoint:

   `https://ypkfondrkhkydkgovwup.supabase.co/functions/v1/resend-inbound-webhook`

2. Subscribe to **`email.received`**.
3. Copy the signing secret → set Supabase secret:

   ```bash
   npx supabase secrets set RESEND_WEBHOOK_SECRET=whsec_xxx --project-ref ypkfondrkhkydkgovwup
   ```

4. Ensure `RESEND_API_KEY` is already set (used to fetch body/headers).

5. Deploy:

   ```bash
   npx supabase functions deploy resend-inbound-webhook --project-ref ypkfondrkhkydkgovwup --no-verify-jwt
   ```

## C. Forward from jeffin@hashadz.com

Wherever that mailbox lives (Google Workspace / cPanel / Titan / other):

1. Open forwarding / filters for `jeffin@hashadz.com`.
2. Forward **all mail** (or only enquiry mail) to `inbox@inbound.hashadz.com`.
3. Keep a copy in Jeffin’s mailbox so personal webmail still works.
4. Send a test message to `jeffin@…` and confirm it appears in Resend Receiving and in SherlysOS **Email inbox**.

### Google Workspace example

Settings → Forwarding → Add forwarding address → `inbox@inbound.hashadz.com` → confirm → forward a copy.

### cPanel / webmail example

Email Routing / Forwarders → Add forwarder from `jeffin@hashadz.com` → `inbox@inbound.hashadz.com`.

## D. SherlysOS

- Nav: **Email inbox** (Admin, Accounts, Office Manager).
- Mark messages Reviewed / Ignored after scrutiny.
- Extracted phones / enquiry keywords are triage hints only — create shop orders manually until a later phase wires auto-capture.

## Sending from Jeffin

Root domain sending is already verified. Point the Edge Function from-address:

```bash
npx supabase secrets set SHOP_DOCUMENT_FROM="Sherlys Distributors <jeffin@hashadz.com>" --project-ref ypkfondrkhkydkgovwup
```

Clear `SHOP_DOCUMENT_TEST_RECIPIENT` when ready for real shop delivery.
