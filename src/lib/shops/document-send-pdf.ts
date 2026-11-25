/**
 * One-page PDF summary attached when Accounts sends a ledger document by email.
 * Full tax-layout PDFs stay on the document detail screens.
 */
import { jsPDF } from "jspdf"
import type { ShopStatementEntry } from "@/lib/shops/rules"

function dash(value: string | null | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : "—"
}

export function shopDocumentSendFilename(
  referenceNumber: string,
  sourceType: string,
) {
  const slug = referenceNumber.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "")
  const kind = sourceType === "debit_note" ? "debit-note" : "invoice-note"
  return `${slug || kind}.pdf`
}

export function buildShopDocumentSendPdf(input: {
  shopName: string
  shopEmail: string | null
  entry: ShopStatementEntry
}): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" })
  const title =
    input.entry.sourceType === "debit_note" ? "Debit note" : "Invoice note"

  doc.setFont("helvetica", "bold")
  doc.setFontSize(14)
  doc.text("Sherlys Distributors & Agents", 20, 24)
  doc.setFontSize(12)
  doc.text(`${title} for shopkeeper`, 20, 34)

  doc.setFont("helvetica", "normal")
  doc.setFontSize(10)
  const lines = [
    `Shop: ${dash(input.shopName)}`,
    `Email: ${dash(input.shopEmail)}`,
    `Reference: ${dash(input.entry.referenceNumber)}`,
    `Date: ${dash(input.entry.transactionDate)}`,
    `Particulars: ${dash(input.entry.particulars)}`,
    `Amount: ${dash(input.entry.billAmount.display)}`,
    `Status: ${dash(input.entry.statusLabel)}`,
    `Remarks: ${dash(input.entry.remarks)}`,
  ]
  let y = 48
  for (const line of lines) {
    doc.text(line, 20, y)
    y += 8
  }

  doc.setFontSize(8)
  doc.setTextColor(100)
  doc.text(
    "Operational document copy. Invoice notes are not statutory tax invoices.",
    20,
    280,
  )

  const bytes = doc.output("arraybuffer")
  const view = new Uint8Array(bytes)
  let binary = ""
  for (let i = 0; i < view.length; i += 1) {
    binary += String.fromCharCode(view[i]!)
  }
  return btoa(binary)
}
