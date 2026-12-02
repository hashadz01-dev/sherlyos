# Edge Functions

Private operations that cannot live entirely in PostgreSQL.

## Deployed functions

| Function | Purpose |
|---|---|
| `create-employee` / `update-employee` / `delete-employee` | Admin user lifecycle |
| `send-shop-document` | Email a queued shop ledger document via Resend |
| `resend-inbound-webhook` | Store Resend `email.received` events in `inbound_emails` (ops inbox) |

## Shop document email secrets

Set on the project (never in `VITE_*`):

```bash
npx supabase secrets set RESEND_API_KEY=re_xxx
npx supabase secrets set SHOP_DOCUMENT_FROM="Sherlys Distributors <jeffin@hashadz.com>"
npx supabase secrets set SHOP_DOCUMENT_TEST_RECIPIENT=jeffinhashadz@gmail.com
```

- `RESEND_API_KEY` — required for Send to shop and inbound body fetch.
- `SHOP_DOCUMENT_FROM` — verified Resend sender (`jeffin@hashadz.com` once domain DNS is verified).
- `SHOP_DOCUMENT_TEST_RECIPIENT` — when set, every send goes here (temporary test inbox). Clear it for real shop delivery.

Deploy:

```bash
npx supabase functions deploy send-shop-document --project-ref ypkfondrkhkydkgovwup
```

## Inbound email (Jeffin forward)

Receiving must use subdomain MX (e.g. `inbound.hashadz.com`), not root MX. See `docs/email-inbox-jeffin-forward.md`.

```bash
npx supabase secrets set RESEND_WEBHOOK_SECRET=whsec_xxx
npx supabase functions deploy resend-inbound-webhook --project-ref ypkfondrkhkydkgovwup --no-verify-jwt
```

- Webhook URL: `https://ypkfondrkhkydkgovwup.supabase.co/functions/v1/resend-inbound-webhook`
- Event: `email.received`
- Forward `jeffin@hashadz.com` → `inbox@inbound.hashadz.com` in the mailbox host.
