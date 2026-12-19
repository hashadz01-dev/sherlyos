/**
 * Capture an email attachment, read the purchase order without a paid model, and store the review draft.
 * PDFs, spreadsheets, and Word files are read on the server. Photos are stored, then the browser
 * reads them with OCR and sends the text back. Callers need emails.inbox.read.
 *
 * POST body:
 *   { action: "extract", messageId, attachmentId, threadId?, senderEmail?, subject?, filename?, mimeType? }
 *   { action: "finish", documentId, text }
 */
import { createClient } from "jsr:@supabase/supabase-js@2"
import { matchPurchaseOrder, type PoMatchCatalog } from "../_shared/po-match.ts"
import { needsPhotoOcr, readPurchaseOrderDocument } from "../_shared/po-read-free.ts"
import { PO_SCHEMA_VERSION, type PoExtract } from "../_shared/po-schema.ts"
import { extractPurchaseOrderFromText } from "../_shared/po-text.ts"

type UserClient = ReturnType<typeof createClient>

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me"
const MAX_ATTACHMENT_BYTES = 10_000_000
const ALLOWED_MIME = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/plain",
  "text/csv",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
])
const MESSAGE_ID_PATTERN = /^[A-Za-z0-9_-]{6,100}$/
const ATTACHMENT_ID_PATTERN = /^[A-Za-z0-9_-]{6,2000}$/

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}

class IntakeError extends Error {
  status: number
  code: string
  constructor(message: string, status: number, code: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  })
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function base64UrlToBytes(data: string) {
  const base64 = data.replace(/-/g, "+").replace(/_/g, "/")
  const binary = atob(base64)
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

async function sha256Hex(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

function mimeFromName(filename: string, mimeType: string) {
  const mime = mimeType.toLowerCase()
  if (ALLOWED_MIME.has(mime)) return mime
  const lower = filename.toLowerCase()
  if (lower.endsWith(".pdf")) return "application/pdf"
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg"
  if (lower.endsWith(".png")) return "image/png"
  if (lower.endsWith(".webp")) return "image/webp"
  if (lower.endsWith(".csv")) return "text/csv"
  if (lower.endsWith(".txt")) return "text/plain"
  if (lower.endsWith(".xls")) return "application/vnd.ms-excel"
  if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  if (lower.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  }
  return mime
}

function extensionFor(mime: string, filename: string) {
  const lower = filename.toLowerCase()
  const dotted = lower.match(/\.([a-z0-9]+)$/)?.[1]
  if (dotted) return dotted
  if (mime === "application/pdf") return "pdf"
  if (mime === "image/png") return "png"
  if (mime === "image/webp") return "webp"
  if (mime.startsWith("text/")) return "txt"
  return "bin"
}

let cachedToken: { value: string; expiresAt: number } | null = null

async function getAccessToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value
  const clientId = Deno.env.get("GMAIL_CLIENT_ID")?.trim() || ""
  const clientSecret = Deno.env.get("GMAIL_CLIENT_SECRET")?.trim() || ""
  const refreshToken = Deno.env.get("GMAIL_REFRESH_TOKEN")?.trim() || ""
  if (!clientId || !clientSecret || !refreshToken) {
    throw new IntakeError(
      "Gmail is not connected yet. Run the Gmail authorize step and set the Gmail secrets.",
      503,
      "not_connected",
    )
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  })
  const payload = (await response.json().catch(() => ({}))) as {
    access_token?: string
    expires_in?: number
    error?: string
  }
  if (!response.ok || !payload.access_token) {
    throw new IntakeError("Google did not accept the Gmail connection.", 502, "reauthorize")
  }
  cachedToken = {
    value: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 3000) * 1000,
  }
  return cachedToken.value
}

async function gmailAttachment(messageId: string, attachmentId: string) {
  const token = await getAccessToken()
  const response = await fetch(
    `${GMAIL_API}/messages/${messageId}/attachments/${attachmentId}`,
    { headers: { Authorization: `Bearer ${token}` } },
  )
  const payload = (await response.json().catch(() => ({}))) as { size?: number; data?: string }
  if (!response.ok || !payload.data) {
    throw new IntakeError("Could not read that attachment from Gmail.", 502, "gmail_error")
  }
  if ((payload.size ?? 0) > MAX_ATTACHMENT_BYTES) {
    throw new IntakeError("That attachment is too large to extract here.", 413, "too_large")
  }
  return base64UrlToBytes(payload.data)
}

async function extractAttachment(body: Record<string, unknown>, userClient: UserClient, admin: UserClient) {
  const messageId = text(body.messageId)
  const attachmentId = text(body.attachmentId)
  if (!MESSAGE_ID_PATTERN.test(messageId) || !ATTACHMENT_ID_PATTERN.test(attachmentId)) {
    throw new IntakeError("That attachment is not valid.", 400, "bad_request")
  }

  const filename = text(body.filename) || "attachment"
  const mimeType = mimeFromName(filename, text(body.mimeType) || "application/octet-stream")
  if (!ALLOWED_MIME.has(mimeType)) {
    throw new IntakeError("Only a PDF, photo, spreadsheet, Word, or text purchase order can be read.", 415, "unsupported")
  }

  const bytes = await gmailAttachment(messageId, attachmentId)
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new IntakeError("That attachment is empty or too large.", 413, "too_large")
  }

  const sha256 = await sha256Hex(bytes)
  const now = new Date()
  const storagePath = `po/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${sha256}.${extensionFor(mimeType, filename)}`

  const uploaded = await admin.storage.from("po-documents").upload(storagePath, bytes, {
    contentType: mimeType,
    upsert: true,
  })
  if (uploaded.error) {
    console.error("po_store_failed", { message: uploaded.error.message })
    throw new IntakeError("Could not store the purchase order file.", 500, "storage_error")
  }

  const begun = await userClient.rpc("begin_po_capture", {
    p_sha256: sha256,
    p_storage_path: storagePath,
    p_mime_type: mimeType,
    p_filename: filename,
    p_byte_size: bytes.byteLength,
    p_gmail_message_id: messageId,
    p_gmail_attachment_id: attachmentId,
    p_gmail_thread_id: text(body.threadId),
    p_sender_email: text(body.senderEmail),
    p_subject: text(body.subject),
  })
  if (begun.error) throw new IntakeError(begun.error.message, 400, "capture_failed")
  const capture = begun.data as { id: string; status: string; duplicate: boolean }

  // The same file already extracted: reuse the stored draft.
  if (capture.duplicate && capture.status !== "failed" && capture.status !== "extracting") {
    const existing = await userClient.rpc("get_po_document", { p_document_id: capture.id })
    if (existing.error) throw new IntakeError(existing.error.message, 400, "capture_failed")
    const detail = existing.data as { document?: { po_number?: string | null; buyer_name?: string | null } }
    const unreadPhoto =
      needsPhotoOcr(mimeType) && !detail.document?.po_number && !detail.document?.buyer_name
    // A photo whose first OCR pass stored junk has neither buyer nor PO number. Read it again.
    if (!unreadPhoto) return existing.data as Record<string, unknown>
  }

  // A photo has no text layer. The browser reads it with OCR and finishes the extract.
  if (needsPhotoOcr(mimeType)) {
    return { needsClientOcr: true, documentId: capture.id }
  }

  try {
    const documentText = await readPurchaseOrderDocument(mimeType, filename, bytes)
    const extract = extractPurchaseOrderFromText(documentText, {
      subject: text(body.subject),
      filename,
    })
    return await saveExtract(userClient, capture.id, extract, text(body.senderEmail), "local-text")
  } catch (caught) {
    const reason = caught instanceof Error ? caught.message : "Extraction failed"
    await userClient.rpc("fail_po_extraction", { p_document_id: capture.id, p_reason: reason })
    throw caught
  }
}

/** Match the extract to shops and products, then store the review draft. */
async function saveExtract(
  userClient: UserClient,
  documentId: string,
  extract: PoExtract,
  senderEmail: string,
  model: string,
) {
  const catalogResult = await userClient.rpc("get_po_match_catalog")
  if (catalogResult.error) throw new IntakeError(catalogResult.error.message, 400, "catalog_failed")
  const catalog = catalogResult.data as PoMatchCatalog
  const matched = matchPurchaseOrder(extract, catalog, senderEmail || null)

  let status = "extracted"
  let rejection: string | null = null
  if (extract.legibility === "unreadable") {
    status = "unreadable"
    rejection = "The file is too unclear to read."
  } else if (!extract.is_purchase_order) {
    status = "not_po"
    rejection = "This file does not look like a purchase order."
  }

  const saved = await userClient.rpc("complete_po_extraction", {
    p_document_id: documentId,
    p_status: status,
    p_model: `${model}/schema-${PO_SCHEMA_VERSION}`,
    p_extraction: extract,
    p_header: {
      ...extract,
      shop_id: matched.shop_id,
      shop_match_method: matched.shop_match_method,
      rejection_reason: rejection,
    },
    p_lines: matched.lines,
    p_flags: matched.flags,
  })
  if (saved.error) throw new IntakeError(saved.error.message, 400, "save_failed")
  console.info("po_extracted", { documentId, status, lines: matched.lines.length, model })
  return saved.data as Record<string, unknown>
}

/** Finish a photo purchase order from text the browser read locally. */
async function finishPhotoExtract(body: Record<string, unknown>, userClient: UserClient) {
  const documentId = text(body.documentId)
  const ocrText = typeof body.text === "string" ? body.text : ""
  if (!/^[0-9a-f-]{36}$/i.test(documentId)) {
    throw new IntakeError("That purchase order is not valid.", 400, "bad_request")
  }
  const existing = await userClient.rpc("get_po_document", { p_document_id: documentId })
  if (existing.error) throw new IntakeError(existing.error.message, 400, "capture_failed")
  const detail = existing.data as {
    document?: { status?: string; filename?: string; subject?: string; po_number?: string | null; buyer_name?: string | null }
  }
  const status = detail.document?.status
  const unreadPhoto = status === "extracted" && !detail.document?.po_number && !detail.document?.buyer_name
  if (status && status !== "extracting" && status !== "failed" && !unreadPhoto) {
    return existing.data as Record<string, unknown>
  }
  try {
    const extract = extractPurchaseOrderFromText(ocrText, {
      filename: detail.document?.filename,
    })
    return await saveExtract(userClient, documentId, extract, "", "local-ocr")
  } catch (caught) {
    const reason = caught instanceof Error ? caught.message : "Extraction failed"
    await userClient.rpc("fail_po_extraction", { p_document_id: documentId, p_reason: reason })
    throw caught
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })
  if (request.method !== "POST") return json(405, { error: "Use POST to extract a purchase order." })

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  const authorization = request.headers.get("Authorization")
  if (!supabaseUrl || !anonKey || !serviceKey || !authorization) {
    return json(401, { error: "Not signed in.", code: "unauthorized" })
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return json(400, { error: "The request could not be read.", code: "bad_request" })
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
  })
  const allowed = await userClient.rpc("assert_email_inbox_read")
  if (allowed.error) {
    return json(403, {
      error: allowed.error.message || "Not allowed to read company email.",
      code: "forbidden",
    })
  }

  try {
    const action = text(body.action)
    if (action !== "extract" && action !== "finish") {
      return json(400, { error: "Unknown action.", code: "bad_request" })
    }
    const admin = createClient(supabaseUrl, serviceKey)
    const startedAt = Date.now()
    const result =
      action === "finish"
        ? await finishPhotoExtract(body, userClient)
        : await extractAttachment(body, userClient, admin)
    console.info("po_intake_timing", { ms: Date.now() - startedAt })
    return json(200, result)
  } catch (caught) {
    if (caught instanceof IntakeError) {
      return json(caught.status, { error: caught.message, code: caught.code })
    }
    console.error("po_intake_failed", {
      message: caught instanceof Error ? caught.message : String(caught),
    })
    return json(500, { error: "Could not extract this purchase order.", code: "extract_error" })
  }
})
