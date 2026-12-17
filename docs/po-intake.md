# Purchase orders from email attachments

Customer purchase orders arrive as PDF or photo attachments on `jeffin@hashadz.com`. SherlysOS stores the file, asks Gemini to read it, matches the buyer and lines to shops and products, and leaves a draft for Accounts. Nothing is added to a shop order until a reviewer confirms the lines.

This is customer PO intake. It is not supplier purchasing.

## Who can do what

| Action | Permission |
|---|---|
| See the inbox, extract a PO, open the queue | `emails.inbox.read` (Admin, Accounts, Office Manager) |
| Save a review, reject, remember aliases | `po_intake.review` (Admin, Accounts) |
| Create the draft shop order | `po_intake.review` and `orders.capture` (Accounts) |

Admin can review. Creating the order stays with Accounts.

## How to use it

1. Open **Email inbox** and open a message that has a PDF, JPEG, PNG, or WebP attachment.
2. Choose **Extract PO**. SherlysOS reads that file only. Other attachments stay download-only.
3. Check the file against the scraped header and lines on **Purchase orders**.
4. Match the shop, match each product, enter whole cases, or mark a line **Not ours**.
5. **Save review**, then **Create draft order**. The order is a normal draft. Stock does not move.

The same file is stored once (SHA-256). A second extract of that file opens the existing draft.

Excel, Word, and blur-score checks are out of this version. A photo Gemini cannot read is marked unreadable so Accounts can ask for a clearer copy.

## How it works

1. The browser calls the `po-intake` Edge Function with the signed-in session.
2. The function checks `emails.inbox.read`, downloads the Gmail attachment, stores it in the private `po-documents` bucket, and calls Gemini with `GEMINI_API_KEY`.
3. Gemini returns JSON. SherlysOS matches shop (GSTIN, alias, email, name) and product (buyer item alias, then name). Cases are filled only when the unit and pack size are clear.
4. Review and order creation go through PostgreSQL functions. Tables have no direct grants.

The Gemini key is an Edge Function secret. It never goes in `VITE_*` or the browser.

## Setup

The Gmail secrets from `docs/gmail-inbox.md` must already be set. Then:

```bash
npx supabase secrets set GEMINI_API_KEY=your-key --remote=ypkfondrkhkydkgovwup
npx supabase functions deploy po-intake --project-ref ypkfondrkhkydkgovwup
```

Apply `supabase/migrations/20261217180000_po_intake.sql` on the same project.

Optional: `GEMINI_MODEL` defaults to `gemini-3.8-flash`.

Unpaid Gemini API use can be used by Google to improve their products. Use a paid Gemini project before sending live customer POs if that is not acceptable.

## After a failed extract

The message page shows **Retry extract**. The stored file is reused. A failed extract does not create an order.
