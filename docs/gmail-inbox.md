# Gmail inbox in SherlysOS

The **Email inbox** screen (Operations) shows the mail received at `jeffin@hashadz.com`, read live from Gmail. You can search it, open a message, read the text or formatted body, download attachments, and see which mail is an order (Yes/No column). It has five views, chosen with the filter box at the top, in this order:

- **Order** (opens first): only the messages the order check marked **Yes**, received on or after 1 December 2026. Older mail is not read for this view (the Gmail search is limited with `after:2026/11/30`, and the exact date is checked in the browser).
- **Restock**: one tile per active supplier, with a search box that filters the tiles. Choosing a supplier opens a compose window with the supplier's email already in **To**. If the supplier has no email saved, **To** stays empty. Supplier tiles need `suppliers.read`.
- **Send**: the mail the company sent (Gmail's Sent label), in the same table layout as All inbox (To, Subject, Sent), grouped by conversation so a sent mail and its replies are one row. Opening a row goes to the message page. Every message page (Order, Send or All inbox) loads the whole thread (the `thread` action of `gmail-inbox`) and shows every message with its body, stacked one below the other, oldest first, including replies.
- **All inbox**: every message in the Gmail inbox.
- **Purchase orders**: Search mail on this tab, limited to likely purchase-order emails (subject or body mentions a purchase order, or a file is named like a PO). Matching mail is synced and the analyzed buyer, PO number, and lines appear under the list.

**Compose** (top right) opens the same window with an empty **To**. You can add Cc, type a subject and message, attach files, and send. Mail is sent through Gmail from `jeffin@hashadz.com`, so it appears in that mailbox's Sent folder. SherlysOS cannot delete, label, or mark mail as read through this connection. Nothing is copied into the database.

Anyone with `emails.inbox.read` (Admin, Accounts, Office Manager) can read the **whole inbox**, including non-order mail.

## How it works

1. The screen calls the `gmail-inbox` Edge Function with the signed-in user's session.
2. The function checks `emails.inbox.read`, then calls the Gmail API with a stored refresh token.
3. The Google client id, secret, and refresh token are Edge Function secrets. They never reach the browser.

## One-time setup

Sign in as `jeffin@hashadz.com` for every Google step.

1. **Project.** In https://console.cloud.google.com create a project (for example `SherlysOS Mail`).
2. **Gmail API.** APIs & Services → Library → Gmail API → Enable.
3. **Consent screen.** Google Auth Platform → set it up.
   - If `hashadz.com` is Google Workspace, choose **Internal**. Tokens do not expire.
   - Otherwise choose **External**, add `jeffin@hashadz.com` as a test user, and click **Publish app**. In Testing mode the token expires after 7 days.
   - Add the scopes `https://www.googleapis.com/auth/gmail.readonly` (read) and `https://www.googleapis.com/auth/gmail.send` (send).
4. **OAuth client.** Credentials → Create credentials → OAuth client ID → **Desktop app**. Copy the client id and secret.
5. **Authorize.** In PowerShell, from the project folder:

   ```powershell
   $env:GMAIL_CLIENT_ID = "your-client-id"
   $env:GMAIL_CLIENT_SECRET = "your-client-secret"
   npm run gmail:authorize
   ```

   Open the link it prints, sign in as `jeffin@hashadz.com`, and approve. The script writes `.env.gmail`. If Google shows an "unverified app" warning, choose Advanced → Go to the app.
6. **Store the secrets.**

   ```bash
   npx supabase secrets set --env-file .env.gmail --project-ref ypkfondrkhkydkgovwup
   ```

   Then delete `.env.gmail`. It is git-ignored, but it holds live credentials.
7. **Deploy** (once, and after any change to the function):

   ```bash
   npx supabase functions deploy gmail-inbox --project-ref ypkfondrkhkydkgovwup
   ```

Open **Email inbox** in SherlysOS. Until step 6 is done the screen says Gmail is not connected.

## Fixing "Gmail access has expired"

Run steps 5 and 6 again. This happens if the token was revoked, the account password changed, or the app stayed in Testing mode for more than 7 days.

## Disconnecting

Revoke the app at https://myaccount.google.com/permissions, then remove the secrets:

```bash
npx supabase secrets unset GMAIL_CLIENT_ID GMAIL_CLIENT_SECRET GMAIL_REFRESH_TOKEN --project-ref ypkfondrkhkydkgovwup
```

## Sending

The compose window calls the `send` action of `gmail-inbox`. It needs the `gmail.send` scope on the stored refresh token.

**If the token was created before sending was added**, sending shows "Sending is not enabled yet". Fix it once: add the `gmail.send` scope on the Google consent screen (step 3), then repeat steps 5 to 7 (authorize, store the secrets, deploy). Reading keeps working in the meantime.

Rules the server enforces: at least one valid recipient in **To**, at most 20 recipients, a subject or a message, up to 10 attachments and 10 MB in total. The message is plain text. Anyone with `emails.inbox.read` can send, the same people who can read the inbox. The server never logs addresses or message text, only counts.

Shop invoice and debit note emails still go out through Resend from `send-shop-document`.

## Order column

Each message is read in full (text and HTML, quoted replies removed) and checked against the product list. The answer is **Yes** when the mail names a Sherlys product **and** a quantity for it, for example "10 x Avt Tea 250g" or a table row. A named product with no quantity, marketing mail and shipping notices show **No**. The shop is detected (a `Shop:` line, the sender address, or a name from the shops list) and shown on the message page, but it is not required for Yes.

Answers are stored in `email_order_checks` for one day and re-checked when `ORDER_RULES_VERSION` in `supabase/functions/_shared/order-match.ts` changes. The list shows the stored answers at once and checks the rest after it appears ("Checking..."). Creating a shop order stays manual.

PDF and photo attachments can be extracted as purchase orders. See `docs/po-intake.md`. The inbox itself still does not copy mail into the database.