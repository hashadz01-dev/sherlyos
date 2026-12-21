import { callRpc } from "@/lib/masters/api"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"

export type ReceivingRefillOption = {
  id: string
  request_number: string
  supplier_id: string
  destination_godown_id: string
  supplier_name: string
  godown_name: string
}

export type ReceivingOptions = {
  godowns: { id: string; code: string; name: string }[]
  suppliers: { id: string; name: string }[]
  products: {
    id: string
    sku: string
    name: string
    /** Catalog company for this SKU. Receipt pickers hide other suppliers. */
    supplier_id: string | null
    expiry_policy: "expiry_controlled" | "non_expiring" | null
    billing_unit?: string | null
    billed_units_per_case?: number | string | null
    /** Current default catalog sell rate per billed piece, if one is active. */
    current_selling_price_per_piece?: number | string | null
  }[]
  zones: { id: string; branch_id: string; code: string; name: string }[]
  crates: { id: string; zone_id: string; code: string; name: string | null }[]
  refill_requests?: ReceivingRefillOption[]
}

export type ReceiptLotAttribution = {
  id: string
  carton_quantity: number
  manufacturer_lot_code: string | null
  manufactured_on: string | null
  expiry_date: string | null
  sort_order: number
}

export type ReceiptLine = {
  id: string
  product_id: string
  product_sku: string
  product_name: string
  expiry_policy: "expiry_controlled" | "non_expiring" | null
  zone_id: string
  zone_code: string
  destination_crate_id: string
  crate_code: string
  document_cases: number
  counted_cases: number
  damaged_cases: number
  accepted_cases: number
  /** INR sell price per carton case at receive time; null on legacy lines. */
  price_per_case: number | string | null
  /** INR purchase cost of one billed piece; null on legacy lines. */
  buying_price_per_piece: number | string | null
  /** INR sell price of one billed piece; null on legacy lines. */
  selling_price_per_piece: number | string | null
  /** Pack conversion snapshotted at receiving. */
  billed_units_per_case: number | string | null
  lot_attributions: ReceiptLotAttribution[]
}

export type ReceiptAudit = {
  action: string
  actor_name: string | null
  occurred_at: string
  metadata: Record<string, unknown>
}

export type ReceiptTransaction = {
  id: string
  reference_number: string
  receipt_line_id: string
  quantity: number
}

export type ReceiptReceivingProof = {
  id: string
  finalized: boolean
  mime_type: string | null
  uploaded_at: string
  note?: string | null
}

export type StockReceipt = {
  id: string
  receipt_number: string
  godown_id: string
  godown_code: string
  godown_name: string
  supplier_id: string
  supplier_name: string
  document_reference: string
  received_date: string
  status: "draft" | "submitted" | "held" | "posted" | "cancelled"
  notes: string | null
  hold_reason: string | null
  created_by: string
  creator_name: string | null
  created_at: string
  updated_at: string
  verified_by: string | null
  verifier_name: string | null
  verified_at: string | null
  posted_at: string | null
  cancelled_by: string | null
  canceller_name: string | null
  cancelled_at: string | null
  cancellation_reason: string | null
  refill_request_id?: string | null
  refill_request_number?: string | null
  lines: ReceiptLine[]
  transactions: ReceiptTransaction[]
  audit: ReceiptAudit[]
  receiving_proofs?: ReceiptReceivingProof[]
}

export type ReceiptSummary = {
  id: string
  receipt_number: string
  godown_id: string
  godown_code: string
  godown_name: string
  supplier_name: string
  document_reference: string
  received_date: string
  status: StockReceipt["status"]
  creator_name: string | null
  created_by: string
  verified_at: string | null
  posted_at: string | null
  refill_request_id?: string | null
  refill_request_number?: string | null
}

export type ReceiptLinePayload = {
  product_id: string
  destination_crate_id: string
  document_cases: number
  counted_cases: number
  damaged_cases: number
  buying_price_per_piece: number
  selling_price_per_piece: number
}

export function listReceivingOptions() {
  return callRpc<ReceivingOptions>("list_receiving_options", {})
}

export function listStockReceipts() {
  return callRpc<ReceiptSummary[]>("list_stock_receipts", {})
}

export function getStockReceipt(targetReceipt: string) {
  return callRpc<StockReceipt>("get_stock_receipt", { target_receipt: targetReceipt })
}

export function createStockReceipt(args: {
  target_godown: string
  target_supplier: string
  supplier_document: string
  received_on: string
  receipt_notes: string | null
  line_items: ReceiptLinePayload[]
  target_refill_request?: string | null
}) {
  return callRpc<StockReceipt>("create_stock_receipt", args)
}

export function updateStockReceipt(args: {
  target_receipt: string
  target_godown: string
  target_supplier: string
  supplier_document: string
  received_on: string
  receipt_notes: string | null
  line_items: ReceiptLinePayload[]
  target_refill_request?: string | null
}) {
  return callRpc<StockReceipt>("update_stock_receipt", args)
}

export function submitStockReceipt(targetReceipt: string) {
  return callRpc<StockReceipt>("submit_stock_receipt", { target_receipt: targetReceipt })
}

export function holdStockReceipt(targetReceipt: string, reason: string) {
  return callRpc<StockReceipt>("hold_stock_receipt", {
    target_receipt: targetReceipt,
    reason,
  })
}

export function releaseStockReceipt(targetReceipt: string) {
  return callRpc<StockReceipt>("release_stock_receipt", { target_receipt: targetReceipt })
}

export function cancelStockReceipt(targetReceipt: string, reason: string) {
  return callRpc<StockReceipt>("cancel_stock_receipt", {
    target_receipt: targetReceipt,
    reason,
  })
}

export function verifyStockReceipt(targetReceipt: string, idempotencyKey: string) {
  return callRpc<StockReceipt>("verify_stock_receipt", {
    target_receipt: targetReceipt,
    idempotency_key: idempotencyKey,
  })
}

export type ReceiptLotAttributionInput = {
  carton_quantity: number
  manufacturer_lot_code?: string | null
  manufactured_on?: string | null
  expiry_date?: string | null
}

export function setStockReceiptLineLotAttributions(
  targetReceiptLine: string,
  attributions: ReceiptLotAttributionInput[],
) {
  return callRpc<ReceiptLotAttribution[]>("set_stock_receipt_line_lot_attributions", {
    target_receipt_line: targetReceiptLine,
    attributions,
  })
}

/** First-classify only. Reclassification stays on Admin set_product_expiry_policy. */
export function classifyUnclassifiedProductForReceiving(
  targetProduct: string,
  newPolicy: "expiry_controlled" | "non_expiring",
) {
  return callRpc<{ id: string; expiry_policy: "expiry_controlled" | "non_expiring" }>(
    "classify_unclassified_product_for_receiving",
    {
      target_product: targetProduct,
      new_policy: newPolicy,
    },
  )
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ""
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

/** Signed preview for finalized receiving proofs only. Never log the returned URL. */
export async function receiptReceivingProofPreview(proofId: string) {
  const located = await callRpc<{
    bucket: string
    path: string
    mime_type: string | null
  }>("get_receipt_receiving_proof_url", { target_proof: proofId })
  const supabase = getSupabaseBrowserClient()
  if (!supabase) {
    throw new Error("Supabase is not configured.")
  }
  const signed = await supabase.storage
    .from(located.bucket)
    .createSignedUrl(located.path, 60)
  if (signed.error || !signed.data?.signedUrl) {
    throw new Error(signed.error?.message ?? "Receiving proof preview is unavailable.")
  }
  return signed.data.signedUrl
}

/**
 * Create catalog row, upload bytes to the private bucket, then finalize through
 * the trusted RPC. Browser upload success is never treated as finalization.
 */
export async function uploadReceiptReceivingProof(
  receiptId: string,
  file: File,
  note: string,
  onStatus?: (status: "uploading" | "finalizing") => void,
) {
  const created = await callRpc<{ id: string; bucket: string; path: string }>(
    "create_receipt_receiving_proof_upload",
    {
      target_receipt: receiptId,
      photo_note: note.trim() || null,
    },
  )
  const supabase = getSupabaseBrowserClient()
  if (!supabase) {
    throw new Error("Supabase is not configured.")
  }
  onStatus?.("uploading")
  const uploaded = await supabase.storage
    .from(created.bucket)
    .upload(created.path, file, { contentType: file.type, upsert: false })
  if (uploaded.error) {
    throw new Error(uploaded.error.message)
  }
  onStatus?.("finalizing")
  const payload = new Uint8Array(await file.arrayBuffer())
  await callRpc<null>("finalize_receipt_receiving_proof_upload", {
    target_proof: created.id,
    image_base64: bytesToBase64(payload),
  })
  return created.id
}

/** Remove a receiving proof before the receipt is posted or cancelled. */
export function discardReceiptReceivingProof(targetProof: string) {
  return callRpc<StockReceipt>("discard_receipt_receiving_proof", {
    target_proof: targetProof,
  })
}
