/**
 * Shop-return Debit Notes — Accounts creates/issues priced return documents
 * for the shopkeeper from verified shop-return damage reports.
 */
import { callRpc } from "@/lib/masters/api"

export type DebitNoteStatus = "draft" | "issued" | "cancelled"

export type DebitNoteSource = {
  damage_report_id: string
  report_number: string
  shop_id: string
  shop_name: string
  godown_id: string
  godown_name: string
  verified_at: string | null
  returned_cases: number
}

export type DebitNoteListRow = {
  id: string
  note_number: string
  status: DebitNoteStatus
  shop_id: string
  shop_name: string
  damage_report_id: string
  damage_report_number: string
  returned_cases: number
  grand_total: number | string
  created_at: string
  issued_at: string | null
}

export type DebitNoteLine = {
  id: string
  line_no: number
  damage_report_line_id: string
  product_id: string
  product_sku: string
  product_name: string
  quantity_cases: number
  invoice_note_id: string
  invoice_note_line_id: string
  invoice_note_number: string
  unit_amount: number | string
  line_amount: number | string
  billing_unit: string | null
  billed_units_per_case: number | string | null
}

export type DebitNoteDetail = {
  id: string
  note_number: string
  status: DebitNoteStatus
  version: number
  damage_report_id: string
  damage_report_number: string
  shop_id: string
  shop_name: string
  godown_id: string
  godown_name: string
  returned_cases: number
  subtotal_amount: number | string
  cgst_amount: number | string
  sgst_amount: number | string
  igst_amount: number | string
  tax_amount: number | string
  grand_total: number | string
  notes: string | null
  created_by: string
  created_by_name: string
  created_at: string
  issued_by: string | null
  issued_by_name: string | null
  issued_at: string | null
  lines: DebitNoteLine[]
}

export const debitNoteKeys = {
  all: ["shop-return-debit-notes"] as const,
  list: (status?: string | null) =>
    [...debitNoteKeys.all, "list", status ?? "all"] as const,
  sources: [...["shop-return-debit-notes"] as const, "sources"] as const,
  detail: (id: string) => [...debitNoteKeys.all, "detail", id] as const,
}

export function listShopReturnDebitNoteSources() {
  return callRpc<DebitNoteSource[]>("list_shop_return_debit_note_sources", {})
}

export function listShopReturnDebitNotes(status?: string | null) {
  return callRpc<DebitNoteListRow[]>("list_shop_return_debit_notes", {
    p_status: status && status !== "all" ? status : null,
  })
}

export function getShopReturnDebitNote(debitNoteId: string) {
  return callRpc<DebitNoteDetail>("get_shop_return_debit_note", {
    p_debit_note_id: debitNoteId,
  })
}

export function createShopReturnDebitNote(input: {
  damageReportId: string
  idempotencyKey: string
}) {
  return callRpc<DebitNoteDetail>("create_shop_return_debit_note", {
    p_damage_report_id: input.damageReportId,
    p_idempotency_key: input.idempotencyKey,
  })
}

export function issueShopReturnDebitNote(input: {
  debitNoteId: string
  expectedVersion: number
}) {
  return callRpc<DebitNoteDetail>("issue_shop_return_debit_note", {
    p_debit_note_id: input.debitNoteId,
    p_expected_version: input.expectedVersion,
  })
}
