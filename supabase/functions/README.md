# Edge Functions

Private operations that cannot live entirely in PostgreSQL.

## Deployed functions

| Function | Purpose |
|---|---|
| `create-employee` / `update-employee` / `delete-employee` | Admin user lifecycle |
| `send-shop-document` | Email a queued shop ledger document via Resend |

## Shop document email secrets

Set on the project (never in `VITE_*`):

```bash
npx supabase secrets set RESEND_API_KEY=re_xxx
npx supabase secrets set SHOP_DOCUMENT_FROM="Sherlys Distributors <onboarding@resend.dev>"
npx supabase secrets set SHOP_DOCUMENT_TEST_RECIPIENT=jeffinhashadz@gmail.com
```

- `RESEND_API_KEY` — required for Send to shop.
- `SHOP_DOCUMENT_FROM` — verified Resend sender. Use `onboarding@resend.dev` until the company domain is verified.
- `SHOP_DOCUMENT_TEST_RECIPIENT` — when set, every send goes here (temporary test inbox). Clear it for real shop delivery.

Deploy:

```bash
npx supabase functions deploy send-shop-document --project-ref ypkfondrkhkydkgovwup
```
