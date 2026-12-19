# Edge Functions

Private operations that cannot live entirely in PostgreSQL.

## Deployed functions

| Function | Purpose |
|---|---|
| `create-employee` / `update-employee` / `delete-employee` | Admin user lifecycle |
| `provision-employee-login` | Create and link Auth logins for active HR employees |
| `send-shop-document` | Email a queued shop ledger document via Resend |
| `gmail-inbox` | Reads the `jeffin@hashadz.com` Gmail inbox and sends mail from it, for the Operations email screen |
| `po-intake` | Reads a customer PO from a Gmail PDF, photo, spreadsheet, or document without a paid model, then stores a review draft |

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

`gmail-inbox` reads mail with the Gmail API (`gmail.readonly`) and sends it with the `send` action (`gmail.send`). Every action checks `emails.inbox.read` through `assert_email_inbox_read`. It never deletes or labels mail. The only thing it stores is the cached order Yes/No answer per message (`email_order_checks`, through `save_email_order_checks`); sent mail is kept by Gmail in the mailbox's Sent folder. The MIME builder is `_shared/compose-mime.ts`. Setup steps are in `docs/gmail-inbox.md`. After this change, re-run `npm run gmail:authorize` once so the token includes the send scope.

Secrets (never `VITE_*`):

- `GMAIL_CLIENT_ID`
- `GMAIL_CLIENT_SECRET`
- `GMAIL_REFRESH_TOKEN`

```bash
npm run gmail:authorize
npx supabase secrets set --env-file .env.gmail --project-ref ypkfondrkhkydkgovwup
npx supabase functions deploy gmail-inbox --project-ref ypkfondrkhkydkgovwup
```

## Purchase-order intake

`po-intake` downloads one Gmail attachment, stores it in `po-documents`, and asks Gemini for a purchase-order JSON draft. Callers need `emails.inbox.read`. Review and `create_order` stay in PostgreSQL. Setup is in `docs/po-intake.md`.

Secrets (never `VITE_*`):

- `GEMINI_API_KEY`
- `GMAIL_CLIENT_ID`
- `GMAIL_CLIENT_SECRET`
- `GMAIL_REFRESH_TOKEN`

```bash
npx supabase secrets set GEMINI_API_KEY=your-key --remote=ypkfondrkhkydkgovwup
npx supabase functions deploy po-intake --project-ref ypkfondrkhkydkgovwup
```
