/**
 * Official invoice reference from TallyPrime. Tally issues and numbers the sales
 * invoice; SherlysOS only records it, so one sale never carries two numbers.
 */
import type { InvoiceTaxPreview } from "@/lib/invoices/tax-preview"
import { callRpc } from "@/lib/masters/api"
import type {
  ShopTaxIdentity,
  StatutorySellerIdentity,
} from "@/lib/statutory/api"

export type TallyInvoiceReference = {
  id: string
  invoice_note_id: string
  invoice_number: string
  invoice_date: string
  invoice_total: number | string
  /** E-invoices need Tally's signed QR, so ours stays a marked reference copy. */
  is_e_invoice: boolean
  tax_snapshot: InvoiceTaxPreview
  seller_snapshot: StatutorySellerIdentity
  shop_tax_snapshot: ShopTaxIdentity
}

export type CompanyBillDetails = {
  bank_branch: string | null
  payment_qr: string | null
}

export const tallyInvoiceKeys = {
  reference: (noteId: string) => ["tally-invoice-reference", noteId] as const,
  billDetails: ["company-bill-details"] as const,
}

/** The live database may not have the Tally tables until the migration is approved. */
function isMissingTallyRpc(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /not available on the connected database yet/i.test(message)
}

export async function getTallyInvoiceReference(noteId: string) {
  try {
    return await callRpc<TallyInvoiceReference | null>("get_tally_invoice_reference", {
      p_invoice_note_id: noteId,
    })
  } catch (error) {
    if (isMissingTallyRpc(error)) return null
    throw error
  }
}

export function recordTallyInvoiceReference(options: {
  noteId: string
  expectedVersion: number
  invoiceNumber: string
  invoiceDate: string
  invoiceTotal: number
  isEInvoice: boolean
}) {
  return callRpc<TallyInvoiceReference>("record_tally_invoice_reference", {
    p_invoice_note_id: options.noteId,
    p_expected_version: options.expectedVersion,
    p_invoice_number: options.invoiceNumber,
    p_invoice_date: options.invoiceDate,
    p_invoice_total: options.invoiceTotal,
    p_is_e_invoice: options.isEInvoice,
  })
}

export function removeTallyInvoiceReference(noteId: string, reason: string) {
  return callRpc<null>("remove_tally_invoice_reference", {
    p_invoice_note_id: noteId,
    p_reason: reason,
  })
}

export async function getCompanyBillDetails() {
  try {
    return await callRpc<CompanyBillDetails>("get_company_bill_details", {})
  } catch (error) {
    // Existing bills still print; QR and branch stay blank until the migration is live.
    if (isMissingTallyRpc(error)) return { bank_branch: null, payment_qr: null }
    throw error
  }
}

export function setCompanyBillDetails(details: {
  bankBranch: string
  paymentQr: string
}) {
  return callRpc<CompanyBillDetails>("set_company_bill_details", {
    p_bank_branch: details.bankBranch,
    p_payment_qr: details.paymentQr,
  })
}
