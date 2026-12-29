/**
 * One reading of an invoice note for the printed bill. The page and the PDF both
 * render this, so they cannot disagree. GST comes from the server tax preview;
 * this only adds those amounts up per HSN code. The invoice number comes from Tally.
 */
import type { InvoiceNoteDetail } from "@/lib/invoices/api"
import {
  billBank,
  billParty,
  billSeller,
  cases,
  companyPrintDetails,
  sellerForPrint,
  formatBillAmount,
  formatBillDate,
  formatBillRate,
  rupeesInWords,
  toNumber,
  type BillSheet,
  type BillTaxSummary,
} from "@/lib/invoices/bill-sheet"
import { TALLY_E_INVOICE_WATERMARK } from "@/lib/invoices/rules"
import type {
  CompanyBillDetails,
  TallyInvoiceReference,
} from "@/lib/invoices/tally-invoice"
import type {
  InvoiceTaxPreview,
  InvoiceTaxPreviewLine,
} from "@/lib/invoices/tax-preview"
import type {
  ShopTaxIdentity,
  StatutorySellerIdentity,
} from "@/lib/statutory/api"

export type TaxInvoiceInput = {
  note: InvoiceNoteDetail
  /** Verified/active seller row when present. Fills PAN, FSSAI, bank, etc. */
  seller?: StatutorySellerIdentity | null
  shopTax?: ShopTaxIdentity | null
  taxPreview?: InvoiceTaxPreview | null
  /** Once recorded, its frozen seller, customer, and GST details replace the live ones. */
  tally?: TallyInvoiceReference | null
  billDetails?: CompanyBillDetails | null
}

const taxKinds = [
  { label: "CGST", rate: "cgst_rate", amount: "cgst_amount" },
  { label: "SGST", rate: "sgst_rate", amount: "sgst_amount" },
  { label: "IGST", rate: "igst_rate", amount: "igst_amount" },
] as const

/** The supply kind picks the taxes. A wholly 0% bill has none to print. */
function kindsFor(preview: InvoiceTaxPreview) {
  if (toNumber(preview.tax_amount) === 0) return []
  return taxKinds.filter(
    (kind) =>
      (kind.label === "IGST") === (preview.supply_kind === "inter_state"),
  )
}

/** CGST and SGST together, as Tally shows it beside each item. */
function combinedRate(preview: InvoiceTaxPreview, line: InvoiceTaxPreviewLine) {
  const rates =
    preview.supply_kind === "inter_state"
      ? [line.igst_rate]
      : [line.cgst_rate, line.sgst_rate]
  if (rates.some((rate) => rate == null)) return null
  return formatBillRate(rates.reduce<number>((sum, r) => sum + toNumber(r), 0))
}

const add = (
  lines: InvoiceTaxPreviewLine[],
  key: "taxable_value" | "tax_amount" | (typeof taxKinds)[number]["amount"],
) =>
  formatBillAmount(
    lines.reduce((sum, l) => sum + Math.round(toNumber(l[key]) * 100), 0) / 100,
  )

/** One row per HSN code and rate, in the order the goods appear. */
function summarize(
  preview: InvoiceTaxPreview,
  lines: InvoiceTaxPreviewLine[],
): BillTaxSummary {
  const kinds = kindsFor(preview)
  const groups = new Map<string, InvoiceTaxPreviewLine[]>()
  for (const line of lines) {
    const key = [line.hsn_sac_code, combinedRate(preview, line)].join("|")
    groups.set(key, [...(groups.get(key) ?? []), line])
  }
  return {
    kinds: kinds.map((kind) => kind.label),
    rows: [...groups.values()].map((group) => ({
      hsn: group[0].hsn_sac_code,
      taxable: add(group, "taxable_value"),
      taxes: kinds.map((kind) => ({
        rate: formatBillRate(group[0][kind.rate]) ?? "—",
        amount: add(group, kind.amount),
      })),
      total: add(group, "tax_amount"),
    })),
    totals: {
      taxable: formatBillAmount(preview.taxable_value),
      taxes: kinds.map((kind) => formatBillAmount(preview[kind.amount])),
      total: formatBillAmount(preview.tax_amount),
    },
  }
}

export function buildTaxInvoiceView({
  note,
  seller: liveSeller = null,
  shopTax: liveShopTax = null,
  taxPreview = null,
  tally = null,
  billDetails = null,
}: TaxInvoiceInput): BillSheet {
  const seller = tally?.seller_snapshot ?? liveSeller
  const shopTax = tally?.shop_tax_snapshot ?? liveShopTax
  const livePreview =
    taxPreview?.calculated && !taxPreview.stale ? taxPreview : null
  const preview = tally?.tax_snapshot ?? livePreview
  const calculatedTotal = preview?.invoice_total ?? note.grand_total
  const grandTotal = tally?.invoice_total ?? calculatedTotal
  /** Difference between the rounded Tally total and the line totals. */
  const roundOff =
    Math.round((toNumber(grandTotal) - toNumber(calculatedTotal)) * 100) / 100
  const taxedLine = (id: string) =>
    preview?.lines?.find((row) => row.invoice_note_line_id === id)
  const units = new Set(note.lines.map((line) => line.billing_unit))

  return {
    title: "TAX INVOICE",
    /**
     * Production bills print clean. An e-invoice copy stays marked, because
     * this printout is not the signed Tally e-invoice.
     */
    watermark: tally?.is_e_invoice ? TALLY_E_INVOICE_WATERMARK : null,
    numberLabel: "Invoice No.",
    // Blank until Tally issues one: our own note number is not an invoice number.
    number: tally?.invoice_number ?? null,
    reference: note.order_number,
    dated: formatBillDate(
      tally?.invoice_date ?? note.as_of_date ?? note.dispatch_confirmed_at,
    ),
    seller: billSeller(seller, {
      name: note.seller_identity?.legal_name || note.company.legal_name,
      address:
        note.seller_identity?.registered_address ||
        note.company.registered_address,
      gstin: note.seller_identity?.gstin || note.company.tax_id,
      stateCode: note.seller_identity?.state_code,
    }),
    party: billParty(
      shopTax,
      {
        name: note.customer_identity?.billing_name || note.shop.name,
        address: note.customer_identity?.billing_address || note.shop.address,
        phone: note.shop.phone,
      },
      note.customer_identity?.gstin,
    ),
    rows: note.lines.map((line, index) => {
      const taxed = taxedLine(line.id)
      return {
        id: line.id,
        serial: index + 1,
        name: line.product_name,
        hsn: line.hsn_sac_code || taxed?.hsn_sac_code || null,
        gstRate: preview && taxed ? combinedRate(preview, taxed) : null,
        shipped: cases(line.shipped_cases),
        billed: `${toNumber(line.billed_quantity)} ${line.billing_unit}`,
        rate: formatBillAmount(line.unit_amount),
        per: line.billing_unit,
        amount: formatBillAmount(taxed?.taxable_value ?? line.line_amount),
      }
    }),
    adjustments: [
      ...(preview
        ? kindsFor(preview).map((kind) => ({
            label: kind.label,
            amount: formatBillAmount(preview[kind.amount]),
          }))
        : []),
      ...(roundOff
        ? [{ label: "Round Off", amount: formatBillAmount(roundOff) }]
        : []),
    ],
    totals: {
      shipped: cases(note.billed_cases),
      // Different units cannot be added into one quantity.
      billed:
        units.size === 1
          ? `${toNumber(note.billed_quantity)} ${[...units][0]}`
          : "",
      amount: grandTotal == null ? null : formatBillAmount(grandTotal),
      words: rupeesInWords(grandTotal),
    },
    taxSummary: preview
      ? summarize(
          preview,
          note.lines.flatMap((line) => taxedLine(line.id) ?? []),
        )
      : null,
    taxWords: preview
      ? toNumber(preview.tax_amount) === 0
        ? "NIL"
        : rupeesInWords(preview.tax_amount)
      : null,
    note: preview ? null : "GST has not been calculated for this invoice.",
    pan: sellerForPrint(seller).pan || null,
    bank: billBank(
      seller,
      billDetails?.bank_branch || companyPrintDetails.bank_branch,
    ),
    /** Saved bill QR wins. Otherwise print the bank QR from the Tally invoice. */
    paymentQr: billDetails?.payment_qr || companyPrintDetails.payment_qr,
    declaration:
      "We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.",
    signature:
      sellerForPrint(seller).signature_caption?.trim() || "Authorised Signatory",
    footer: "This is a Computer Generated Invoice",
  }
}
