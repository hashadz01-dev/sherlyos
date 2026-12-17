/**
 * Capture an email attachment, extract a purchase order with Gemini, and store the review draft.
 * Secrets: GEMINI_API_KEY, GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN.
 * The Gemini key never reaches the browser. Callers need emails.inbox.read.
 *
 * POST body:
 *   { action: "extract", messageId, attachmentId, threadId?, senderEmail?, subject?, filename?, mimeType? }
 */
import { createClient } from "jsr:@supabase/supabase-js@2"
import { matchPurchaseOrder, type PoMatchCatalog } from "../_shared/po-match.ts"
import {
  normalizePoExtract,
  PO_EXTRACT_PROMPT,
  PO_RESPONSE_SCHEMA,
  PO_SCHEMA_VERSION,
} from "../_shared/po-schema.ts"

type UserClient = ReturnType<typeof createClient>

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me"
const MAX_ATTACHMENT_BYTES = 10_000_000
const ALLOWED_MIME = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"])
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

function bytesToBase64(bytes: Uint8Array) {
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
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
  return mime
}

function extensionFor(mime: string) {
  if (mime === "application/pdf") return "pdf"
  if (mime === "image/png") return "png"
  if (mime === "image/webp") return "webp"
  return "jpg"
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

/** Strip a markdown fence if the model wraps JSON despite the schema. */
function parseModelJson(rawText: string) {
  const trimmed = rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")
  return JSON.parse(trimmed)
}

async function generateGemini(
  apiKey: string,
  model: string,
  mimeType: string,
  bytes: Uint8Array,
  generationConfig: Record<string, unknown>,
) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: PO_EXTRACT_PROMPT },
              { inlineData: { mimeType, data: bytesToBase64(bytes) } },
            ],
          },
        ],
        generationConfig,
      }),
    },
  )
  const payload = (await response.json().catch(() => ({}))) as {
    error?: { message?: string }
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
  }
  return { response, payload }
}

async function callGemini(mimeType: string, bytes: Uint8Array) {
  const apiKey = Deno.env.get("GEMINI_API_KEY")?.trim() || ""
  if (!apiKey) {
    throw new IntakeError("Gemini is not configured. Set the GEMINI_API_KEY secret.", 503, "not_configured")
  }
  const model = Deno.env.get("GEMINI_MODEL")?.trim() || "gemini-3.8-flash"
  // Current generateContent structured-output shape, then the older schema fields if the API rejects it.
  let result = await generateGemini(apiKey, model, mimeType, bytes, {
    responseFormat: {
      text: {
        mimeType: "application/json",
        schema: PO_RESPONSE_SCHEMA,
      },
    },
  })
  if (result.response.status === 400) {
    result = await generateGemini(apiKey, model, mimeType, bytes, {
      responseMimeType: "application/json",
      responseSchema: PO_RESPONSE_SCHEMA,
    })
  }
  if (!result.response.ok) {
    console.error("po_gemini_failed", {
      status: result.response.status,
      message: result.payload.error?.message ?? null,
    })
    throw new IntakeError(
      result.payload.error?.message || "Gemini could not read this purchase order.",
      502,
      "gemini_error",
    )
  }
  const rawText =
    result.payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? ""
  try {
    return { model, extract: normalizePoExtract(parseModelJson(rawText)) }
  } catch {
    throw new IntakeError("Gemini returned a purchase order that could not be read.", 502, "gemini_error")
  }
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
    throw new IntakeError("Only PDF, JPEG, PNG, and WebP purchase orders can be extracted.", 415, "unsupported")
  }

  const bytes = await gmailAttachment(messageId, attachmentId)
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new IntakeError("That attachment is empty or too large.", 413, "too_large")
  }

  const sha256 = await sha256Hex(bytes)
  const now = new Date()
  const storagePath = `po/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${sha256}.${extensionFor(mimeType)}`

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

  // The same file already extracted: reuse the stored draft instead of spending another Gemini call.
  if (capture.duplicate && capture.status !== "failed" && capture.status !== "extracting") {
    const existing = await userClient.rpc("get_po_document", { p_document_id: capture.id })
    if (existing.error) throw new IntakeError(existing.error.message, 400, "capture_failed")
    return existing.data as Record<string, unknown>
  }

  try {
    const gemini = await callGemini(mimeType, bytes)
    const catalogResult = await userClient.rpc("get_po_match_catalog")
    if (catalogResult.error) throw new IntakeError(catalogResult.error.message, 400, "catalog_failed")
    const catalog = catalogResult.data as PoMatchCatalog
    const matched = matchPurchaseOrder(gemini.extract, catalog, text(body.senderEmail) || null)

    let status = "extracted"
    let rejection: string | null = null
    if (gemini.extract.legibility === "unreadable") {
      status = "unreadable"
      rejection = "The file is too unclear to read."
    } else if (!gemini.extract.is_purchase_order) {
      status = "not_po"
      rejection = "This file does not look like a purchase order."
    }

    const saved = await userClient.rpc("complete_po_extraction", {
      p_document_id: capture.id,
      p_status: status,
      p_model: `${gemini.model}/schema-${PO_SCHEMA_VERSION}`,
      p_extraction: gemini.extract,
      p_header: {
        ...gemini.extract,
        shop_id: matched.shop_id,
        shop_match_method: matched.shop_match_method,
        rejection_reason: rejection,
      },
      p_lines: matched.lines,
      p_flags: matched.flags,
    })
    if (saved.error) throw new IntakeError(saved.error.message, 400, "save_failed")
    console.info("po_extracted", {
      documentId: capture.id,
      status,
      lines: matched.lines.length,
      duplicate: capture.duplicate,
    })
    return saved.data as Record<string, unknown>
  } catch (caught) {
    const reason = caught instanceof Error ? caught.message : "Extraction failed"
    await userClient.rpc("fail_po_extraction", { p_document_id: capture.id, p_reason: reason })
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
    if (text(body.action) !== "extract") {
      return json(400, { error: "Unknown action.", code: "bad_request" })
    }
    const admin = createClient(supabaseUrl, serviceKey)
    const startedAt = Date.now()
    const result = await extractAttachment(body, userClient, admin)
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
