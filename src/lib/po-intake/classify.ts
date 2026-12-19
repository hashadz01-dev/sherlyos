/**
 * Decide whether an inbox message is a customer purchase order.
 * The shop-order check (catalogue product + quantity in the body) is a different rule:
 * a PO often arrives as an attachment, so the body alone does not name the products.
 */

export type PurchaseOrderMailHint = {
  subject: string
  snippet?: string
  text?: string
  hasAttachments?: boolean
  attachmentNames?: string[]
}

/** Subject or body names a purchase order, or an attached file is named like one. */
export function looksLikePurchaseOrderMail(mail: PurchaseOrderMailHint) {
  const subject = mail.subject ?? ""
  const body = `${mail.snippet ?? ""}\n${mail.text ?? ""}`
  const names = mail.attachmentNames ?? []

  // "Purchase Order" in the subject is the usual customer wording, including the mail in the inbox today.
  if (/\bpurchase[\s_-]*orders?\b/i.test(subject) || /\bpurchase[\s_-]*orders?\b/i.test(body)) {
    return true
  }
  // PO number / P.O. No on the subject, without treating every "PO Box" as a purchase order.
  if (/\b(?:p\.?\s*o\.?)\s*(?:no\.?|number|#)\b/i.test(subject)) return true
  if (/^\s*p\.?\s*o\.?\s*$/i.test(subject)) return true
  if (names.some((name) => /(?:^|[^a-z])(?:po|purchase[\s_-]*order)/i.test(name))) return true
  // An attachment plus "order" language, when the sender says the products are in the file.
  if (
    (mail.hasAttachments || names.length > 0) &&
    /\border\b/i.test(`${subject} ${body}`) &&
    /\battach/i.test(body)
  ) {
    return true
  }
  return false
}
