/**
 * TAX INVOICE for the invoice-note page, laid out like the TallyPrime bill.
 * Uses priced snapshot + optional statutory/tax-preview fields only — never invents GST.
 * The invoice number is the one TallyPrime issued.
 */
import { BillSheetDocument } from "@/features/invoices/BillSheetDocument"
import { BillSheetFit } from "@/features/invoices/BillSheetFit"
import {
  buildTaxInvoiceView,
  type TaxInvoiceInput,
} from "@/lib/invoices/tax-invoice-view"

export function InvoiceTaxDocument(props: TaxInvoiceInput) {
  const sheet = buildTaxInvoiceView(props)
  return (
    <BillSheetFit>
      <BillSheetDocument
        sheet={sheet}
        copyLabel="ORIGINAL FOR RECIPIENT"
        className="invoice-tax-print"
      />
      {/* Printed only. The first copy's watermark already repeats on every page. */}
      <div className="hidden break-before-page print:block">
        <BillSheetDocument
          sheet={{ ...sheet, watermark: null }}
          copyLabel="DUPLICATE FOR TRANSPORTER"
          className="invoice-tax-print"
        />
      </div>
    </BillSheetFit>
  )
}
