/**
 * Sample-style TAX INVOICE PDF for the invoice-note page.
 * Copies priced / statutory / tax-preview payload fields only — does not allocate a legal number.
 */
import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"
import type { InvoiceNoteDetail } from "@/lib/invoices/api"
import type { InvoiceTaxPreview } from "@/lib/invoices/tax-preview"
import type { ShopTaxIdentity, StatutorySellerIdentity } from "@/lib/statutory/api"
import { INVOICE_DRAFT_WATERMARK } from "@/lib/invoices/rules"

function text(value: string | null | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : "—"
}

function amount(value: number | string | null | undefined) {
  const n = typeof value === "number" ? value : Number(value ?? Number.NaN)
  if (!Number.isFinite(n)) return "—"
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n)
}

function num(value: number | string | null | undefined) {
  const n = typeof value === "number" ? value : Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}

function formatInvoiceDate(value: string | null | undefined) {
  if (!value) return "—"
  const raw = value.includes("T") ? value : `${value}T00:00:00`
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return value
  return date
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" })
    .replace(/ /g, "-")
}

export type InvoiceTaxPdfInput = {
  note: InvoiceNoteDetail
  seller?: StatutorySellerIdentity | null
  shopTax?: ShopTaxIdentity | null
  taxPreview?: InvoiceTaxPreview | null
}

export function taxInvoicePdfFilename(note: InvoiceNoteDetail) {
  return `${note.note_number}-tax-invoice.pdf`
}

export function buildInvoiceTaxDocumentPdf(input: InvoiceTaxPdfInput): Uint8Array {
  const { note, seller = null, shopTax = null, taxPreview = null } = input
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" })
  const pageWidth = doc.internal.pageSize.getWidth()
  const margin = 10
  const contentWidth = pageWidth - margin * 2
  const taxReady = Boolean(taxPreview?.calculated && !taxPreview.stale)
  const watermark = note.watermark || INVOICE_DRAFT_WATERMARK

  const sellerName =
    seller?.legal_name ||
    note.seller_identity?.legal_name ||
    note.company.legal_name ||
    "Sherly's Distributors & Agents"
  const sellerAddress =
    seller?.registered_address ||
    note.seller_identity?.registered_address ||
    note.company.registered_address
  const sellerGstin =
    seller?.gstin || note.seller_identity?.gstin || note.company.tax_id || null
  const partyName =
    shopTax?.billing_name ||
    note.customer_identity?.billing_name ||
    note.shop.name
  const partyAddress =
    shopTax?.billing_address ||
    note.customer_identity?.billing_address ||
    note.shop.address
  const partyGstin = shopTax?.gstin || note.customer_identity?.gstin || null
  const grandTotal = taxReady
    ? taxPreview?.invoice_total ?? note.grand_total
    : note.grand_total
  const taxAmount = taxReady ? num(taxPreview?.tax_amount) : 0

  const drawWatermark = () => {
    doc.saveGraphicsState()
    doc.setTextColor(220, 90, 90)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(14)
    doc.text(watermark, pageWidth / 2, doc.internal.pageSize.getHeight() / 2, {
      align: "center",
      angle: -24,
    })
    doc.restoreGraphicsState()
  }

  drawWatermark()
  let y = margin

  doc.setDrawColor(0)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8)
  doc.setTextColor(60, 60, 60)
  doc.text("(ORIGINAL FOR RECIPIENT)", margin, y)
  y += 5

  doc.setTextColor(20, 20, 20)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.text(sellerName, margin, y)
  doc.setFontSize(12)
  doc.text("TAX INVOICE", pageWidth - margin, y, { align: "right" })
  y += 5

  doc.setFont("helvetica", "normal")
  doc.setFontSize(8)
  const leftLines = [
    sellerAddress,
    seller?.contact_phone ? `Ph: ${seller.contact_phone}` : null,
    seller?.fssai_license ? `FSSAI LIC NO.${seller.fssai_license}` : null,
    seller?.pan ? `PAN No.${seller.pan}` : null,
    seller?.msme_registration ? `MSME Regn No.${seller.msme_registration}` : null,
    sellerGstin ? `GSTIN/UIN: ${sellerGstin}` : null,
    seller?.state_name || seller?.state_code
      ? `State Name : ${text(seller?.state_name)}${seller?.state_code ? `, Code : ${seller.state_code}` : ""}`
      : null,
    seller?.contact_email ? `E-Mail : ${seller.contact_email}` : null,
  ].filter(Boolean) as string[]

  for (const line of leftLines) {
    const wrapped = doc.splitTextToSize(line, contentWidth * 0.62)
    doc.text(wrapped, margin, y)
    y += wrapped.length * 3.6
  }

  const metaY = margin + 5
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8)
  doc.text(`Invoice No. ${note.legal_invoice_number || note.note_number}`, pageWidth - margin, metaY + 6, {
    align: "right",
  })
  doc.text(
    `Dated ${formatInvoiceDate(note.as_of_date ?? note.dispatch_confirmed_at)}`,
    pageWidth - margin,
    metaY + 10,
    { align: "right" },
  )
  doc.text(`Ref. No. ${text(note.dispatch_number)}`, pageWidth - margin, metaY + 14, {
    align: "right",
  })

  y = Math.max(y, metaY + 18) + 2
  doc.line(margin, y, pageWidth - margin, y)
  y += 5

  doc.setFont("helvetica", "bold")
  doc.text(`Party : ${partyName}`, margin, y)
  y += 4
  doc.setFont("helvetica", "normal")
  if (partyAddress) {
    const addr = doc.splitTextToSize(partyAddress, contentWidth)
    doc.text(addr, margin, y)
    y += addr.length * 3.6
  }
  if (note.shop.phone) {
    doc.text(`MOB:${note.shop.phone}`, margin, y)
    y += 3.6
  }
  if (partyGstin) {
    doc.text(`GSTIN/UIN: ${partyGstin}`, margin, y)
    y += 3.6
  }
  if (shopTax?.state_name || shopTax?.state_code) {
    doc.text(
      `State Name : ${text(shopTax?.state_name)}${shopTax?.state_code ? `, Code : ${shopTax.state_code}` : ""}`,
      margin,
      y,
    )
    y += 3.6
  }

  y += 2
  let tableEndY = y

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, top: 14, bottom: 14 },
    head: [
      [
        "Sl",
        "Description of Goods",
        "HSN/SAC",
        "GST",
        "Qty Billed",
        "Qty Shipped",
        "Rate",
        "per",
        "Amount",
      ],
    ],
    body: [
      ...note.lines.map((line, index) => {
        const previewLine = taxPreview?.lines?.find(
          (row) => row.invoice_note_line_id === line.id,
        )
        const lineTax = taxReady ? num(previewLine?.tax_amount) : 0
        const taxable = taxReady
          ? num(previewLine?.taxable_value ?? line.line_amount)
          : num(line.line_amount)
        const gstRate =
          taxReady && taxable > 0 ? `${((lineTax / taxable) * 100).toFixed(0)} %` : "—"
        return [
          String(index + 1),
          `${line.product_name}\n${line.product_sku}`,
          text(line.hsn_sac_code),
          gstRate,
          `${String(line.billed_quantity)} ${line.billing_unit}`,
          `${line.shipped_cases} cases`,
          amount(line.unit_amount),
          line.billing_unit,
          amount(line.line_amount),
        ]
      }),
      [
        { content: "Total", colSpan: 8, styles: { fontStyle: "bold", halign: "right" } },
        { content: amount(grandTotal), styles: { fontStyle: "bold", halign: "right" } },
      ],
    ],
    styles: { fontSize: 7, cellPadding: 1.2, overflow: "linebreak", lineColor: [0, 0, 0] },
    headStyles: { fillColor: [245, 245, 245], textColor: 20, fontStyle: "bold" },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) drawWatermark()
      if (data.cursor) tableEndY = data.cursor.y
    },
  })

  y = tableEndY + 5
  doc.setFontSize(8)
  doc.setFont("helvetica", "normal")
  doc.text("Amount Chargeable (in words)", margin, y)
  doc.text("E. & O.E", pageWidth - margin, y, { align: "right" })
  y += 4
  doc.setFont("helvetica", "bold")
  const words = doc.splitTextToSize(text(note.amount_in_words), contentWidth - 20)
  doc.text(words, margin, y)
  y += words.length * 3.8 + 3

  const hsnMap = new Map<string, number>()
  for (const line of note.lines) {
    const code = text(line.hsn_sac_code)
    const previewLine = taxPreview?.lines?.find(
      (row) => row.invoice_note_line_id === line.id,
    )
    const taxable = taxReady
      ? num(previewLine?.taxable_value ?? line.line_amount)
      : num(line.line_amount)
    hsnMap.set(code, (hsnMap.get(code) ?? 0) + taxable)
  }

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [["HSN/SAC", "Taxable Value"]],
    body: [
      ...[...hsnMap.entries()].map(([code, taxable]) => [code, amount(taxable)]),
      [
        { content: "Total", styles: { fontStyle: "bold" } },
        {
          content: amount(
            taxReady ? taxPreview?.taxable_value ?? note.subtotal_amount : note.grand_total,
          ),
          styles: { fontStyle: "bold", halign: "right" },
        },
      ],
    ],
    styles: { fontSize: 7, cellPadding: 1.2, lineColor: [0, 0, 0] },
    headStyles: { fillColor: [245, 245, 245], textColor: 20, fontStyle: "bold" },
    columnStyles: { 1: { halign: "right" } },
    didDrawPage: (data) => {
      if (data.cursor) tableEndY = data.cursor.y
    },
  })

  y = tableEndY + 5
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8)
  doc.text(`Tax Amount (in words) : ${taxAmount === 0 ? "NIL" : amount(taxAmount)}`, margin, y)
  y += 6

  const leftX = margin
  const rightX = margin + contentWidth / 2 + 2
  doc.setFont("helvetica", "bold")
  doc.text(`Company's PAN : ${text(seller?.pan)}`, leftX, y)
  doc.text("Company's Bank Details", rightX, y)
  y += 4
  doc.setFont("helvetica", "normal")
  doc.text(`Bank Name : ${text(seller?.bank_name)}`, rightX, y)
  y += 3.6
  doc.text(`A/c No. : ${text(seller?.bank_account_number)}`, rightX, y)
  y += 3.6
  doc.text(`IFSC Code : ${text(seller?.bank_ifsc)}`, rightX, y)
  y += 3.6
  doc.text(`A/c Name : ${text(seller?.bank_account_name)}`, rightX, y)

  const declY = y - 10.8
  doc.setFont("helvetica", "bold")
  doc.text("Declaration", leftX, declY)
  doc.setFont("helvetica", "normal")
  const declaration = doc.splitTextToSize(
    "We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.",
    contentWidth / 2 - 4,
  )
  doc.text(declaration, leftX, declY + 4)

  y = Math.max(y, declY + 4 + declaration.length * 3.6) + 8
  doc.setFont("helvetica", "bold")
  doc.text(`for ${sellerName}`, pageWidth - margin, y, { align: "right" })
  y += 14
  doc.line(pageWidth - margin - 45, y, pageWidth - margin, y)
  y += 4
  doc.setFont("helvetica", "normal")
  doc.text(seller?.signature_caption?.trim() || "Authorised Signatory", pageWidth - margin, y, {
    align: "right",
  })

  y += 8
  doc.setFontSize(7)
  doc.setTextColor(90, 90, 90)
  doc.text("This is a Computer Generated Invoice", pageWidth / 2, y, { align: "center" })

  return new Uint8Array(doc.output("arraybuffer"))
}

export function downloadInvoiceTaxDocumentPdf(input: InvoiceTaxPdfInput) {
  const bytes = buildInvoiceTaxDocumentPdf(input)
  const blob = new Blob([Uint8Array.from(bytes)], { type: "application/pdf" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = taxInvoicePdfFilename(input.note)
  link.click()
  URL.revokeObjectURL(url)
}
