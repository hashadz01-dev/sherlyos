# Gmail inbox in SherlysOS

The **Email inbox** screen (Operations) shows the mail received at `jeffin@hashadz.com`, read live from Gmail. You can search it, open a message, read the text or formatted body, download attachments, and see which mail is an order (Yes/No column).

It is read-only. SherlysOS cannot send, delete, label, or mark mail as read through this connection. Nothing is copied into the database.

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
   - Add the scope `https://www.googleapis.com/auth/gmail.readonly`.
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

SherlysOS does not send mail from this screen. Send from Gmail. Shop invoice and debit note emails still go out through Resend from `send-shop-document`.

## Order column

Each message is read in full (text and HTML, quoted replies removed) and checked against the product list. The answer is **Yes** when the mail names a Sherlys product **and** a quantity for it, for example "10 x Avt Tea 250g" or a table row. A named product with no quantity, marketing mail and shipping notices show **No**. The shop is detected (a `Shop:` line, the sender address, or a name from the shops list) and shown on the message page, but it is not required for Yes.

Answers are stored in `email_order_checks` for one day and re-checked when `ORDER_RULES_VERSION` in `supabase/functions/_shared/order-match.ts` changes. The list shows the stored answers at once and checks the rest after it appears ("Checking..."). Creating a shop order stays manual.