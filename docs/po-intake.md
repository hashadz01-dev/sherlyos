# Purchase orders from email attachments

Customer purchase orders arrive as PDF, photo, spreadsheet, Word, or text attachments on `jeffin@hashadz.com`. SherlysOS stores the file, reads the text without a paid model, matches the buyer and lines to shops and products, and leaves a draft for Accounts. Nothing is added to a shop order until a reviewer confirms the lines.

This is customer PO intake. It is not supplier purchasing.

## Who can do what

| Action | Permission |
|---|---|
| See the inbox, extract a PO, open the queue | `emails.inbox.read` (Admin, Accounts, Office Manager) |
| Save a review, reject, remember aliases | `po_intake.review` (Admin, Accounts) |
| Create the draft shop order | `po_intake.review` and `orders.capture` (Accounts) |

Admin can review. Creating the order stays with Accounts.

## How to use it

1. Open **Email inbox**. A message whose subject or body is a purchase order is marked **PO**, not as a shop-order Yes/No. Choose **Purchase orders** and use **Search mail** to find that email.
2. SherlysOS syncs that mail, reads the PDF or photo, and shows the analyzed buyer, PO number, dates, total, and lines under **Purchase orders**. Opening the email does the same read.
3. Check the file against the scraped header and lines. **Extract PO** stays available if a file still needs a retry.
4. Match the shop, match each product, enter whole cases, or mark a line **Not ours**.
5. **Save review**, then **Create draft order**. The order is a normal draft. Stock does not move.

The same file is stored once (SHA-256). A second extract of that file opens the existing draft.

A photo is read in the browser with Tesseract. The reader turns a sideways WhatsApp photo upright before reading the buyer, PO number, dates, and lines. A blurry photo can still miss a line, and Accounts can correct it on the review screen.

## How it works

1. The inbox classifies mail from the subject, body, and attachment names. A purchase-order mail is marked **PO**. A shop order is still Yes only when a catalogue product and quantity are found.
2. The browser calls the `po-intake` Edge Function with the signed-in session.
3. The function checks `emails.inbox.read`, downloads the Gmail attachment, and stores it in the private `po-documents` bucket.
4. PDF, spreadsheet, Word, and text files are read on the server. A photo is read in the browser, then the text is sent back.
5. SherlysOS matches shop (GSTIN, alias, email, name) and product (buyer item alias, then name). Cases are filled only when the unit and pack size are clear.
6. Review and order creation go through PostgreSQL functions. Tables have no direct grants.

This path does not call Gemini and does not need AI Studio credits.

## Setup

The Gmail secrets from `docs/gmail-inbox.md` must already be set. Then:

```bash
npx supabase functions deploy po-intake --project-ref ypkfondrkhkydkgovwup
npx supabase functions deploy gmail-inbox --project-ref ypkfondrkhkydkgovwup
```

Apply `supabase/migrations/20261217180000_po_intake.sql` on the same project.

## After a failed extract

The message page shows **Retry extract**. The stored file is reused. A failed extract does not create an order.
