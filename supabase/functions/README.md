# Edge Functions

Private operations that cannot live entirely in PostgreSQL.

## Deployed functions

| Function | Purpose |
|---|---|
| `create-employee` / `update-employee` / `delete-employee` | Admin user lifecycle |
| `send-shop-document` | Email a queued shop ledger document via Resend |
| `gmail-inbox` | Read-only view of the `jeffin@hashadz.com` Gmail inbox for the Operations email screen |

## Shop document email secrets

Set on the project (never in `VITE_*`):

```bash
npx supabase secrets set RESEND_API_KEY=re_xxx
npx supabase secrets set SHOP_DOCUMENT_FROM="Sherlys Distributors <jeffin@hashadz.com>"
npx supabase secrets set SHOP_DOCUMENT_TEST_RECIPIENT=jeffinhashadz@gmail.com
```

- `RESEND_API_KEY` — required for Send to shop.
- `SHOP_DOCUMENT_FROM` — verified Resend sender (`jeffin@hashadz.com`).
- `SHOP_DOCUMENT_TEST_RECIPIENT` — when set, every send goes here (temporary test inbox). Clear it for real shop delivery.

Deploy:

```bash
npx supabase functions deploy send-shop-document --project-ref ypkfondrkhkydkgovwup
```

## Gmail inbox

`gmail-inbox` reads mail with the Gmail API. It is read-only (`gmail.readonly`), checks `emails.inbox.read` through `assert_email_inbox_read`, and never writes to Gmail. The only thing it stores is the cached order Yes/No answer per message (`email_order_checks`, through `save_email_order_checks`). Setup steps are in `docs/gmail-inbox.md`.

Secrets (never `VITE_*`):

- `GMAIL_CLIENT_ID`
- `GMAIL_CLIENT_SECRET`
- `GMAIL_REFRESH_TOKEN`

```bash
npm run gmail:authorize
npx supabase secrets set --env-file .env.gmail --project-ref ypkfondrkhkydkgovwup
npx supabase functions deploy gmail-inbox --project-ref ypkfondrkhkydkgovwup
```
