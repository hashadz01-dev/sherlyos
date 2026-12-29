/**
 * TAX INVOICE PDF in the TallyPrime layout, the file version of InvoiceTaxDocument.
 * Copies priced / statutory / tax-preview payload fields only. Tally issues the number.
 */
import { jsPDF } from "jspdf"
import autoTable, { type CellDef, type RowInput } from "jspdf-autotable"
import type { InvoiceNoteDetail } from "@/lib/invoices/api"
import type { BillSheet } from "@/lib/invoices/bill-sheet"
import { invoiceQrCells } from "@/lib/invoices/invoice-qr"
import {
  buildTaxInvoiceView,
  type TaxInvoiceInput,
} from "@/lib/invoices/tax-invoice-view"

export type InvoiceTaxPdfInput = TaxInvoiceInput & {
  /** PNG bytes of the Sherly's logo. The letterhead is text-only without it. */
  logo?: Uint8Array | null
}

const margin = 12
const lineHeight = 4.2
const bodySize = 9
const hairline = 0.2
const qrSize = 30
const copyLabels = ["ORIGINAL FOR RECIPIENT", "DUPLICATE FOR TRANSPORTER"]

export function taxInvoicePdfFilename(
  note: InvoiceNoteDetail,
  invoiceNumber = note.note_number,
) {
  return `${invoiceNumber.replaceAll("/", "-")}-tax-invoice.pdf`
}

type Align = "left" | "center" | "right"
type Weight = "normal" | "bold" | "italic" | "bolditalic"

export function buildInvoiceTaxDocumentPdf(
  input: InvoiceTaxPdfInput,
): Uint8Array {
  const sheet = buildTaxInvoiceView(input)
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
    compress: true,
  })
  copyLabels.forEach((label, index) => {
    if (index) doc.addPage()
    drawCopy(doc, sheet, label, input.logo ?? null)
  })
  return new Uint8Array(doc.output("arraybuffer"))
}

function drawCopy(
  doc: jsPDF,
  sheet: BillSheet,
  copyLabel: string,
  logo: Uint8Array | null,
) {
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const right = pageWidth - margin
  const center = pageWidth / 2
  const width = right - margin
  const bottom = pageHeight - margin
  const firstPage = doc.getNumberOfPages()

  const text = (
    value: string | string[],
    x: number,
    y: number,
    weight: Weight = "normal",
    align: Align = "left",
    size = bodySize,
  ) => {
    doc.setFont("helvetica", weight)
    doc.setFontSize(size)
    doc.setTextColor(0)
    doc.text(value, x, y, { align })
  }
  const wrap = (
    value: string,
    maxWidth: number,
    weight: Weight = "normal",
  ): string[] => {
    doc.setFont("helvetica", weight)
    doc.setFontSize(bodySize)
    return doc.splitTextToSize(value, maxWidth) as string[]
  }
  /** Label, colon, bold value. */
  const field = (
    label: string,
    value: string,
    x: number,
    y: number,
    gap: number,
  ) => {
    text(label, x, y)
    text(":", x + gap, y)
    text(value, x + gap + 2, y, "bold")
  }
  const line = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    w = hairline,
  ) => {
    doc.setDrawColor(0)
    doc.setLineWidth(w)
    doc.line(x1, y1, x2, y2)
  }

  // Reference corner
  let y = margin + 2
  text(`(${copyLabel})`, center, y, "bolditalic", "center")
  y += 5
  text(sheet.numberLabel, margin, y)
  if (sheet.number) text(sheet.number, margin + 19, y, "bold")
  text(sheet.dated, right, y, "bold", "right")
  text("Dated", right - doc.getTextWidth(sheet.dated) - 4, y, "normal", "right")
  text("Ref. No.", margin, y + 5)
  if (sheet.reference) text(sheet.reference, margin + 19, y + 5)

  // Letterhead
  if (logo) {
    const height = 17
    const { width: w, height: h } = doc.getImageProperties(logo)
    const logoWidth = (height * w) / h
    doc.addImage(logo, "PNG", center - logoWidth / 2, y - 2, logoWidth, height)
    y += height + 2
  } else {
    y += 5
  }
  text(sheet.seller.name, center, y, "bold", "center", 10)
  for (const row of sheet.seller.lines) {
    const wrapped = wrap(row, width)
    text(wrapped, center, (y += lineHeight), "normal", "center")
    y += (wrapped.length - 1) * lineHeight
  }
  y += 8
  text(sheet.title, center, y, "bold", "center", 12)
  y += 6

  // Party, centred as one block
  const partyGap = sheet.party.state ? 21 : 11
  const partyName = wrap(sheet.party.name, 90, "bold")
  const partyLines = sheet.party.lines.flatMap((row) => wrap(row, 90))
  const partyWidth =
    partyGap +
    2 +
    Math.max(
      ...[...partyLines, sheet.party.state ?? ""].map((row) => {
        doc.setFont("helvetica", "normal")
        return doc.getTextWidth(row)
      }),
      ...partyName.map((row) => {
        doc.setFont("helvetica", "bold")
        return doc.getTextWidth(row)
      }),
    )
  const partyX = center - partyWidth / 2
  text("Party", partyX, y)
  text(":", partyX + partyGap, y)
  text(partyName, partyX + partyGap + 2, y, "bold")
  y += partyName.length * lineHeight
  if (partyLines.length) {
    text(partyLines, partyX + partyGap + 2, y)
    y += partyLines.length * lineHeight
  }
  if (sheet.party.state) {
    text("State Name", partyX, y)
    text(":", partyX + partyGap, y)
    text(sheet.party.state, partyX + partyGap + 2, y)
    y += lineHeight
  }

  // Goods
  const widths = [8, 0, 18, 11, 17, 18, 19, 10, 28]
  widths[1] = width - widths.reduce((total, w) => total + w, 0)
  const edges = widths.reduce(
    (all, w) => [...all, all[all.length - 1] + w],
    [margin],
  )
  const columnLines = (top: number, end: number) => {
    for (const x of edges) line(x, top, x, end)
  }
  const box = {
    font: "helvetica",
    fontSize: bodySize,
    textColor: 0,
    lineColor: 0,
    overflow: "linebreak",
  } as const
  const tall = (content: string): CellDef => ({ content, rowSpan: 2 })
  const rightCell = (content: string, bold = false): CellDef => ({
    content,
    styles: { halign: "right", fontStyle: bold ? "bold" : "normal" },
  })
  const pageEnds: number[] = []
  autoTable(doc, {
    startY: y,
    theme: "plain",
    margin,
    rowPageBreak: "avoid",
    head: [
      [
        tall("Sl\nNo."),
        tall("Description of Goods"),
        tall("HSN/SAC"),
        tall("GST\nRate"),
        { content: "Quantity", colSpan: 2 },
        tall("Rate"),
        tall("per"),
        tall("Amount"),
      ],
      ["Shipped", "Billed"],
    ],
    body: [
      ...sheet.rows.map((row): RowInput => [
        rightCell(String(row.serial)),
        { content: row.name, styles: { fontStyle: "bold" } },
        row.hsn ?? "—",
        rightCell(row.gstRate ?? "—"),
        rightCell(row.shipped),
        rightCell(row.billed, true),
        rightCell(row.rate),
        rightCell(row.per),
        rightCell(row.amount, true),
      ]),
      ...sheet.adjustments.map((row): RowInput => [
        "",
        {
          content: row.label,
          styles: { halign: "right", fontStyle: "bolditalic" },
        },
        ...Array.from({ length: 6 }, () => ""),
        rightCell(row.amount, true),
      ]),
    ],
    styles: {
      ...box,
      lineWidth: { left: hairline, right: hairline, top: 0, bottom: 0 },
      cellPadding: { top: 0.8, bottom: 0.8, left: 1, right: 1 },
    },
    headStyles: {
      fontStyle: "normal",
      halign: "center",
      valign: "top",
      lineWidth: hairline,
    },
    columnStyles: Object.fromEntries(
      widths.map((cellWidth, index) => [index, { cellWidth }]),
    ),
    didDrawPage: ({ cursor }) => {
      pageEnds.push(cursor?.y ?? y)
    },
  })

  // Everything under the goods stays together, so its height is needed first.
  const words = wrap(sheet.totals.words ?? "—", width, "bold")
  const taxWords = sheet.taxWords
    ? wrap(sheet.taxWords, width - 42, "bold")
    : []
  const declaration = wrap(sheet.declaration, width / 2 - 4)
  const totalHeight = 6.5
  const summary = sheet.taxSummary
  const taxed = Boolean(summary?.kinds.length)
  const summaryHeight = summary
    ? 3 + ((taxed ? 2 : 1) + summary.rows.length + 1) * 5
    : 0
  const bankHeight = Math.max(
    (sheet.bank.length + 1) * lineHeight + 1,
    sheet.paymentQr ? qrSize : 0,
  )
  const closingHeight =
    totalHeight +
    5 +
    (words.length + 1) * lineHeight +
    summaryHeight +
    (taxWords.length + (sheet.note ? 1 : 0)) * lineHeight +
    3 +
    bankHeight +
    6 +
    Math.max((declaration.length + 1) * lineHeight, 18) +
    7

  // Close the box on each page the goods ran past.
  const goodsEnd = pageEnds.pop() ?? y
  pageEnds.forEach((end, index) => {
    doc.setPage(firstPage + index)
    line(margin, end, right, end)
  })
  doc.setPage(firstPage + pageEnds.length)

  // The goods box runs down to the closing block, as on the Tally bill.
  let totalTop = bottom - closingHeight
  if (goodsEnd > totalTop) {
    line(margin, goodsEnd, right, goodsEnd)
    doc.addPage()
    totalTop = margin
  } else {
    columnLines(goodsEnd, totalTop)
  }
  line(margin, totalTop, right, totalTop)
  columnLines(totalTop, totalTop + totalHeight)
  line(margin, totalTop + totalHeight, right, totalTop + totalHeight, 0.5)
  y = totalTop + 4.4
  text("Total", edges[2] - 1, y, "normal", "right")
  text(sheet.totals.shipped, edges[5] - 1, y, "bold", "right")
  text(sheet.totals.billed, edges[6] - 1, y, "bold", "right")
  text(sheet.totals.amount ?? "—", right - 1, y, "bold", "right", 10)
  if (sheet.totals.amount) {
    const x = right - 1 - doc.getTextWidth(sheet.totals.amount) - 3.2
    drawRupee(doc, x, y)
  }

  y = totalTop + totalHeight + 5
  text("Amount Chargeable (in words)", margin, y)
  text("E. & O.E", right, y, "italic", "right")
  y += lineHeight
  text(words, margin, y, "bold")
  y += words.length * lineHeight

  if (summary) {
    const taxedHead: RowInput[] = [
      [
        tall("HSN/SAC"),
        tall("Taxable Value"),
        ...summary.kinds.map((content) => ({ content, colSpan: 2 })),
        tall("Total Tax Amount"),
      ],
      summary.kinds.flatMap(() => ["Rate", "Amount"]),
    ]
    autoTable(doc, {
      startY: y - 1,
      theme: "plain",
      margin: { left: margin, right: margin, top: margin, bottom: 0 },
      head: taxed ? taxedHead : [["HSN/SAC", "Taxable Value"]],
      body: [
        ...summary.rows.map((row): RowInput => [
          row.hsn,
          rightCell(row.taxable),
          ...row.taxes.flatMap((tax) => [
            rightCell(tax.rate),
            rightCell(tax.amount),
          ]),
          ...(taxed ? [rightCell(row.total)] : []),
        ]),
        [
          rightCell("Total", true),
          rightCell(summary.totals.taxable, true),
          ...summary.totals.taxes.flatMap((amount) => [
            "",
            rightCell(amount, true),
          ]),
          ...(taxed ? [rightCell(summary.totals.total, true)] : []),
        ],
      ],
      styles: {
        ...box,
        fontSize: 8.5,
        lineWidth: hairline,
        minCellHeight: 5,
        cellPadding: { top: 0.8, bottom: 0.4, left: 1, right: 1 },
      },
      headStyles: { fontStyle: "normal", halign: "center" },
      columnStyles: {
        1: { cellWidth: 27 },
        ...Object.fromEntries(
          summary.kinds.flatMap((_, index) => [
            [2 + index * 2, { cellWidth: 14 }],
            [3 + index * 2, { cellWidth: 23 }],
          ]),
        ),
        ...(taxed ? { [2 + summary.kinds.length * 2]: { cellWidth: 30 } } : {}),
      },
    })
    y += summaryHeight
  }
  if (taxWords.length) {
    text("Tax Amount (in words)  :", margin, y)
    text(taxWords, margin + 38, y, "bold")
    y += taxWords.length * lineHeight
  }
  if (sheet.note) {
    text(sheet.note, margin, y, "normal", "left", 8)
    y += lineHeight
  }

  y += 3
  field("Company's PAN", sheet.pan ?? "—", margin, y, 26)
  const bankX = margin + width * 0.42
  text("Company's Bank Details", bankX, y, "bold")
  sheet.bank.forEach((row, index) => {
    field(
      row.label,
      row.value ?? "—",
      bankX,
      y + 1 + (index + 1) * lineHeight,
      19,
    )
  })
  if (sheet.paymentQr) {
    const { size, cells } = invoiceQrCells(sheet.paymentQr)
    const unit = qrSize / size
    doc.setFillColor("#000000")
    // One path keeps hairline gaps from showing between neighbouring modules.
    for (const [column, row] of cells) {
      doc.rect(
        right - qrSize + column * unit,
        y - 3 + row * unit,
        unit,
        unit,
        null,
      )
    }
    doc.fill()
  }

  y += bankHeight + 6
  text("Declaration", margin, y)
  line(margin, y + 0.8, margin + doc.getTextWidth("Declaration"), y + 0.8)
  text(declaration, margin, y + lineHeight)
  text(`for ${sheet.seller.name}`, right, y, "bold", "right")
  text(sheet.signature, right, y + 16, "normal", "right")
  text(sheet.footer, center, bottom - 1, "normal", "center", 8.5)
  const footerHalf = doc.getTextWidth(sheet.footer) / 2
  line(center - footerHalf, bottom, center + footerHalf, bottom)

  // Watermark and page numbers, once the page count is known.
  const lastPage = doc.getNumberOfPages()
  const pages = lastPage - firstPage + 1
  for (let page = firstPage; page <= lastPage; page += 1) {
    doc.setPage(page)
    if (sheet.watermark)
      drawWatermark(doc, sheet.watermark, center, pageHeight / 2)
    if (pages > 1) {
      text(
        `Page ${page - firstPage + 1} of ${pages}`,
        right,
        pageHeight - 6,
        "normal",
        "right",
        8,
      )
    }
  }
}

/** The built-in PDF fonts have no rupee sign, so it is drawn. */
function drawRupee(doc: jsPDF, x: number, baseline: number) {
  const top = baseline - 2.5
  doc.setDrawColor(0)
  doc.setLineWidth(0.3)
  doc.line(x, top, x + 1.9, top)
  doc.line(x, top + 0.75, x + 1.9, top + 0.75)
  doc.lines([[1.5, 0, 1.5, 1.5, 0, 1.5]], x + 0.3, top)
  doc.line(x + 0.1, top + 1.5, x + 0.4, top + 1.5)
  doc.line(x + 0.2, top + 1.5, x + 1.5, baseline)
}

function drawWatermark(doc: jsPDF, value: string, x: number, y: number) {
  doc.saveGraphicsState()
  doc.setGState(doc.GState({ opacity: 0.25 }))
  doc.setFont("helvetica", "bold")
  doc.setFontSize(22)
  doc.setTextColor(220, 60, 60)
  // jsPDF rotates around the text start, so step back half the width along the slope.
  const angle = 24
  const radians = (angle * Math.PI) / 180
  const reach = doc.getTextWidth(value) / 2
  doc.text(
    value,
    x - reach * Math.cos(radians),
    y + reach * Math.sin(radians),
    { angle },
  )
  doc.restoreGraphicsState()
}

async function loadLogo(src: string) {
  try {
    const response = await fetch(src)
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null
  } catch {
    // The bill is still valid without its logo.
    return null
  }
}

export async function downloadInvoiceTaxDocumentPdf(
  input: TaxInvoiceInput,
  logoSrc: string,
) {
  const bytes = buildInvoiceTaxDocumentPdf({
    ...input,
    logo: await loadLogo(logoSrc),
  })
  const blob = new Blob([Uint8Array.from(bytes)], { type: "application/pdf" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = taxInvoicePdfFilename(input.note, input.tally?.invoice_number)
  link.click()
  URL.revokeObjectURL(url)
}
