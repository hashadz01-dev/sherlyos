/**
 * Gmail inbox and compose for the Operations email screen (jeffin@hashadz.com).
 * Secrets: GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN
 * (scopes gmail.readonly to read, gmail.send to send; re-run `npm run gmail:authorize` to add send).
 * Caller must hold emails.inbox.read (checked by assert_email_inbox_read) for every action, sending included.
 * Reading writes nothing to Gmail or the database. Sending only creates the outgoing message,
 * which Gmail keeps in the mailbox's Sent folder. The Google credentials never reach the browser.
 *
 * POST body:
 *   { action: "list", query?, pageToken?, pageSize? }   -> inbox page of message summaries
 *   { action: "message", messageId }                     -> one full message (text, html, attachments, order check)
 *   { action: "classify", messageIds }                   -> order check (Yes/No) for up to 12 messages, cached
 *   { action: "attachment", messageId, attachmentId }    -> attachment bytes as base64url
 *   { action: "thread", threadId }                        -> every message in a conversation, oldest first (metadata)
 *   { action: "send", to, cc?, subject, text, attachments? } -> sends a plain-text mail through Gmail
 */
import { createClient } from "jsr:@supabase/supabase-js@2"
import {
  base64ByteLength,
  buildMimeMessage,
  isBase64,
  MAX_COMPOSE_ATTACHMENT_BYTES,
  MAX_COMPOSE_ATTACHMENTS,
  MAX_COMPOSE_RECIPIENTS,
  parseAddressList,
  type ComposeAttachment,
} from "../_shared/compose-mime.ts"
import {
  checkOrderEmail,
  htmlToPlainText,
  ORDER_RULES_VERSION,
  type OrderCatalog,
  type OrderCheck,
} from "../_shared/order-match.ts"

/** The caller's own Supabase client, so row level security and permission checks apply to them. */
type UserClient = ReturnType<typeof createClient>

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me"
const MAX_ATTACHMENT_BYTES = 10_000_000
const SUMMARY_CHUNK = 10
// Inline pictures are embedded in the HTML, so keep the count and size small.
const MAX_INLINE_IMAGES = 20
const MAX_INLINE_IMAGE_BYTES = 1_000_000
const MAX_HTML_CHARS = 1_500_000
// Messages checked per classify request, and how much of one message body is read for the check.
const MAX_CLASSIFY = 12
const MAX_CHECK_TEXT_CHARS = 80_000
// The product list changes rarely, so it is kept for a few minutes instead of being read for every request.
const CATALOG_TTL_MS = 5 * 60_000

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
}

/** Error with an HTTP status and a stable code the screen can react to. */
class GmailError extends Error {
  status: number
  code: string
  constructor(message: string, status: number, code: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

type Header = { name?: string; value?: string }

type Part = {
  mimeType?: string
  filename?: string
  headers?: Header[]
  body?: { attachmentId?: string; size?: number; data?: string }
  parts?: Part[]
}

type GmailMessage = {
  id: string
  threadId?: string
  labelIds?: string[]
  snippet?: string
  internalDate?: string
  payload?: Part
}

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  })
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

// ---------------------------------------------------------------------------
// Decoding helpers
// ---------------------------------------------------------------------------

function base64UrlToBytes(data: string) {
  const base64 = data.replace(/-/g, "+").replace(/_/g, "/")
  const binary = atob(base64)
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

/** Gmail returns header values as sent, so RFC 2047 words like =?UTF-8?B?...?= may remain. */
function decodeMimeWords(value: string) {
  return value
    .replace(/(\?=)\s+(=\?)/g, "$1$2")
    .replace(
      /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g,
      (_match, charset: string, encoding: string, payload: string) => {
        try {
          const bytes =
            encoding.toUpperCase() === "B"
              ? Uint8Array.from(atob(payload), (char) => char.charCodeAt(0))
              : Uint8Array.from(
                  payload
                    .replace(/_/g, " ")
                    .replace(/=([0-9A-Fa-f]{2})/g, (_hex, code: string) =>
                      String.fromCharCode(parseInt(code, 16)),
                    ),
                  (char) => char.charCodeAt(0),
                )
          return new TextDecoder(charset).decode(bytes)
        } catch {
          return payload
        }
      },
    )
}

/** Gmail snippets arrive HTML-escaped (&#39;, &amp;). */
function decodeEntities(value: string) {
  return value.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase()
    if (lower === "amp") return "&"
    if (lower === "lt") return "<"
    if (lower === "gt") return ">"
    if (lower === "quot") return '"'
    if (lower === "apos") return "'"
    const code = lower.startsWith("#x")
      ? parseInt(lower.slice(2), 16)
      : parseInt(lower.slice(1), 10)
    return Number.isFinite(code) && code > 0 && code < 0x110000
      ? String.fromCodePoint(code)
      : match
  })
}

function header(headers: Header[] | undefined, name: string) {
  const found = headers?.find((item) => item.name?.toLowerCase() === name.toLowerCase())
  return decodeMimeWords(found?.value?.trim() ?? "")
}

function charsetOf(part: Part) {
  const type = header(part.headers, "Content-Type")
  return type.match(/charset="?([^";\s]+)"?/i)?.[1] ?? "utf-8"
}

/** Decode a body part with the charset its Content-Type declares. */
function decodePart(part: Part) {
  const data = part.body?.data
  if (!data) return ""
  const bytes = base64UrlToBytes(data)
  try {
    return new TextDecoder(charsetOf(part)).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

// ---------------------------------------------------------------------------
// Google access
// ---------------------------------------------------------------------------

let cachedToken: { value: string; expiresAt: number } | null = null

/** Exchange the stored refresh token for a short-lived access token (cached per warm instance). */
async function getAccessToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value
  }
  const clientId = Deno.env.get("GMAIL_CLIENT_ID")?.trim() || ""
  const clientSecret = Deno.env.get("GMAIL_CLIENT_SECRET")?.trim() || ""
  const refreshToken = Deno.env.get("GMAIL_REFRESH_TOKEN")?.trim() || ""
  if (!clientId || !clientSecret || !refreshToken) {
    throw new GmailError(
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
    console.error("gmail_token_refresh_failed", {
      status: response.status,
      error: payload.error,
    })
    throw new GmailError(
      payload.error === "invalid_grant"
        ? "Gmail access has expired or was revoked. Run the Gmail authorize step again."
        : "Google did not accept the Gmail connection.",
      502,
      "reauthorize",
    )
  }
  cachedToken = {
    value: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 3000) * 1000,
  }
  return cachedToken.value
}

/** GET a Gmail API path. Retries once with a fresh token if Google answers 401. */
async function gmailGet<T>(
  path: string,
  params?: URLSearchParams,
  retried = false,
): Promise<T> {
  const token = await getAccessToken()
  const query = params ? `?${params.toString()}` : ""
  const response = await fetch(`${GMAIL_API}/${path}${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (response.status === 401 && !retried) {
    cachedToken = null
    return gmailGet<T>(path, params, true)
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "")
    console.error("gmail_request_failed", {
      path: path.split("?")[0].replace(/\/[A-Za-z0-9_-]{12,}/g, "/…"),
      status: response.status,
      detail: detail.slice(0, 300),
    })
    if (response.status === 403) {
      throw new GmailError(
        "Gmail refused access. Check that the Gmail API is enabled and the gmail.readonly scope was approved.",
        502,
        "forbidden",
      )
    }
    if (response.status === 404) {
      throw new GmailError("That message was not found in Gmail.", 404, "not_found")
    }
    throw new GmailError(`Gmail request failed (${response.status}).`, 502, "gmail_error")
  }
  return (await response.json()) as T
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function summarize(message: GmailMessage) {
  const headers = message.payload?.headers
  const internal = Number(message.internalDate)
  return {
    id: message.id,
    threadId: message.threadId ?? message.id,
    from: header(headers, "From"),
    to: header(headers, "To"),
    subject: header(headers, "Subject"),
    date: Number.isFinite(internal) ? new Date(internal).toISOString() : null,
    snippet: decodeEntities(message.snippet ?? ""),
    unread: message.labelIds?.includes("UNREAD") ?? false,
    // multipart/mixed is how mail with attached files is wrapped.
    hasAttachments: (message.payload?.mimeType ?? "").startsWith("multipart/mixed"),
  }
}

// Only the fields the list needs, which keeps each response small.
const SUMMARY_FIELDS = "id,threadId,labelIds,snippet,internalDate,payload(mimeType,headers)"
const GMAIL_BATCH_URL = "https://www.googleapis.com/batch/gmail/v1"

/** Query string for a metadata-only message read. */
function summaryParams() {
  const params = new URLSearchParams({ format: "metadata", fields: SUMMARY_FIELDS })
  for (const name of ["From", "To", "Subject", "Date"]) {
    params.append("metadataHeaders", name)
  }
  return params
}

/** One message on its own. Used when a batch cannot be used or misses a message. */
async function fetchSummary(id: string) {
  return summarize(await gmailGet<GmailMessage>(`messages/${id}`, summaryParams()))
}

/**
 * Read many messages in ONE Gmail request (multipart batch) instead of one request each.
 * `query` is the message query string: summary fields for the list, or format=full for the order check.
 * Returns the messages Gmail answered with 200, keyed by id. Missing ones are left for the caller to retry.
 */
async function fetchMessagesBatch(
  ids: string[],
  query: string,
  retried = false,
): Promise<Map<string, GmailMessage>> {
  const found = new Map<string, GmailMessage>()
  if (ids.length === 0) return found

  const boundary = `batch_${crypto.randomUUID()}`
  // Each part is a complete inner request: headers, a blank line, then the request line and a blank line.
  const body =
    ids
      .map(
        (id, index) =>
          `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <item${index}>\r\n\r\nGET /gmail/v1/users/me/messages/${id}?${query}\r\n\r\n`,
      )
      .join("") + `--${boundary}--`

  const token = await getAccessToken()
  const response = await fetch(GMAIL_BATCH_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/mixed; boundary=${boundary}`,
    },
    body,
  })
  if (response.status === 401 && !retried) {
    cachedToken = null
    return fetchMessagesBatch(ids, query, true)
  }
  if (!response.ok) {
    throw new Error(`Gmail batch failed (${response.status}).`)
  }

  const responseBoundary = (response.headers.get("content-type") ?? "")
    .match(/boundary="?([^";]+)"?/i)?.[1]
  if (!responseBoundary) throw new Error("Gmail batch answered without a boundary.")

  const text = await response.text()
  for (const part of text.split(`--${responseBoundary}`)) {
    // Parts echo the Content-ID we sent, prefixed with "response-".
    const index = part.match(/Content-ID:\s*<response-item(\d+)>/i)?.[1]
    const status = part.match(/HTTP\/[\d.]+\s+(\d{3})/)
    if (index === undefined || !status || status[1] !== "200") continue

    // The JSON body follows the inner response headers.
    const afterStatus = part.indexOf(status[0]) + status[0].length
    const start = part.indexOf("{", afterStatus)
    const end = part.lastIndexOf("}")
    if (start === -1 || end <= start) continue
    try {
      const message = JSON.parse(part.slice(start, end + 1)) as GmailMessage
      if (message.id) found.set(message.id, message)
    } catch {
      // A damaged part is simply retried on its own by the caller.
    }
  }
  return found
}

async function listInbox(body: Record<string, unknown>, userClient: UserClient) {
  const query = text(body.query).slice(0, 300)
  const pageToken = text(body.pageToken).slice(0, 400)
  const requested = Number(body.pageSize)
  const pageSize = Number.isFinite(requested)
    ? Math.min(Math.max(Math.trunc(requested), 1), 50)
    : 25

  const params = new URLSearchParams({ maxResults: String(pageSize) })
  // Only the two mailbox labels the screen offers. Anything else falls back to the Inbox, so the
  // request cannot be used to read other labels.
  const label = text(body.label) === "SENT" ? "SENT" : "INBOX"
  params.append("labelIds", label)
  if (query) params.set("q", query)
  if (pageToken) params.set("pageToken", pageToken)

  const listing = await gmailGet<{
    messages?: Array<{ id: string }>
    nextPageToken?: string
    resultSizeEstimate?: number
  }>("messages", params)

  const ids = (listing.messages ?? []).map((item) => item.id)

  // One batched request covers the whole page. If it fails, every message is read on its own instead.
  // Messages already checked for orders are looked up at the same time, so they show Yes/No at once.
  const [batched, cachedChecks] = await Promise.all([
    fetchMessagesBatch(ids, summaryParams().toString()).catch((caught) => {
      console.warn("gmail_batch_failed", {
        message: caught instanceof Error ? caught.message : String(caught),
      })
      return new Map<string, GmailMessage>()
    }),
    loadOrderChecks(userClient, ids),
  ])
  const byId = new Map(
    [...batched].map(([id, message]) => [id, summarize(message)] as const),
  )

  // Anything the batch missed is fetched singly, in small groups to stay inside Gmail's rate limit.
  const missing = ids.filter((id) => !byId.has(id))
  for (let index = 0; index < missing.length; index += SUMMARY_CHUNK) {
    const results = await Promise.all(
      missing.slice(index, index + SUMMARY_CHUNK).map((id) =>
        fetchSummary(id).catch((caught) => {
          console.warn("gmail_summary_failed", {
            message: caught instanceof Error ? caught.message : String(caught),
          })
          return null
        }),
      ),
    )
    for (const item of results) if (item) byId.set(item.id, item)
  }

  // Keep Gmail's newest-first order. orderCheck is null until the message has been checked for orders.
  const summaries = ids.flatMap((id) => {
    const item = byId.get(id)
    return item ? [{ ...item, orderCheck: cachedChecks[id] ?? null }] : []
  })

  console.info("gmail_inbox_listed", {
    count: summaries.length,
    batched: batched.size,
    fetchedSingly: missing.length,
    orderChecksCached: Object.keys(cachedChecks).length,
    label,
    hasQuery: Boolean(query),
  })
  return {
    messages: summaries,
    nextPageToken: listing.nextPageToken ?? null,
    resultSizeEstimate: listing.resultSizeEstimate ?? summaries.length,
  }
}

/** An image referenced from the HTML as cid:<contentId>, such as a logo sent inside the message. */
type CidImage = {
  contentId: string
  mimeType: string
  attachmentId: string | null
  data: string | null
  size: number
}

type Collected = {
  text: string[]
  html: string[]
  attachments: Array<{
    attachmentId: string
    filename: string
    mimeType: string
    size: number
    inline: boolean
  }>
  cidImages: CidImage[]
}

/** Walk the MIME tree and gather readable bodies, downloadable files, and inline images. */
function collectParts(part: Part, out: Collected) {
  const mimeType = (part.mimeType ?? "").toLowerCase()
  if (part.filename && part.body?.attachmentId) {
    const disposition = header(part.headers, "Content-Disposition").toLowerCase()
    out.attachments.push({
      attachmentId: part.body.attachmentId,
      filename: part.filename,
      mimeType: part.mimeType ?? "application/octet-stream",
      size: part.body.size ?? 0,
      inline: disposition.startsWith("inline"),
    })
  } else if (mimeType === "text/plain" && part.body?.data) {
    out.text.push(decodePart(part))
  } else if (mimeType === "text/html" && part.body?.data) {
    out.html.push(decodePart(part))
  }

  // Images with a Content-ID can be shown in the body through cid: links.
  // SVG is skipped because it can carry active content.
  const contentId = header(part.headers, "Content-ID").replace(/^<|>$/g, "").trim()
  if (
    contentId &&
    /^image\/[a-z0-9.+-]+$/.test(mimeType) &&
    mimeType !== "image/svg+xml" &&
    (part.body?.attachmentId || part.body?.data)
  ) {
    out.cidImages.push({
      contentId,
      mimeType,
      attachmentId: part.body.attachmentId ?? null,
      data: part.body.data ?? null,
      size: part.body.size ?? 0,
    })
  }
  for (const child of part.parts ?? []) collectParts(child, out)
}

/** Gmail sends base64url; data: URLs need standard base64 with padding. */
function toStandardBase64(data: string) {
  const base64 = data.replace(/-/g, "+").replace(/_/g, "/")
  return base64 + "=".repeat((4 - (base64.length % 4)) % 4)
}

/**
 * Replace cid: image references with data: URLs so inline pictures show inside the sandboxed frame.
 * Returns the used attachment ids so the screen can hide those pictures from the file list.
 */
async function inlineContentIds(messageId: string, html: string, images: CidImage[]) {
  const usedAttachmentIds = new Set<string>()
  let result = html

  for (const image of images.slice(0, MAX_INLINE_IMAGES)) {
    // Skip images the body does not reference, and images too large to embed.
    const pattern = new RegExp(`cid:${image.contentId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "gi")
    if (!pattern.test(result)) continue
    pattern.lastIndex = 0
    if (image.size > MAX_INLINE_IMAGE_BYTES) continue

    let data = image.data
    if (!data && image.attachmentId) {
      try {
        const fetched = await gmailGet<{ data?: string }>(
          `messages/${messageId}/attachments/${image.attachmentId}`,
        )
        data = fetched.data ?? null
      } catch (caught) {
        console.warn("gmail_inline_image_failed", {
          message: caught instanceof Error ? caught.message : String(caught),
        })
        continue
      }
    }
    if (!data) continue

    result = result.replace(
      pattern,
      `data:${image.mimeType};base64,${toStandardBase64(data)}`,
    )
    if (image.attachmentId) usedAttachmentIds.add(image.attachmentId)
  }
  return { html: result, usedAttachmentIds }
}

// ---------------------------------------------------------------------------
// Order check: is this message an order request (a catalogue product with a quantity)?
// The rules live in ../_shared/order-match.ts. Results are cached in the database by message id.
// ---------------------------------------------------------------------------

const MESSAGE_ID_PATTERN = /^[A-Za-z0-9_-]{6,100}$/

/** Cached order checks for some message ids. A cache problem never blocks the inbox. */
async function loadOrderChecks(userClient: UserClient, ids: string[]) {
  if (ids.length === 0) return {} as Record<string, OrderCheck>
  const { data, error } = await userClient.rpc("get_email_order_checks", {
    p_ids: ids,
    p_version: ORDER_RULES_VERSION,
  })
  if (error) {
    console.warn("gmail_order_cache_read_failed", { message: error.message })
    return {} as Record<string, OrderCheck>
  }
  return (data ?? {}) as Record<string, OrderCheck>
}

async function saveOrderChecks(userClient: UserClient, checks: Record<string, OrderCheck>) {
  if (Object.keys(checks).length === 0) return
  const { error } = await userClient.rpc("save_email_order_checks", {
    p_version: ORDER_RULES_VERSION,
    p_checks: checks,
  })
  if (error) console.warn("gmail_order_cache_write_failed", { message: error.message })
}

let cachedCatalog: { value: OrderCatalog; expiresAt: number } | null = null

/** Product and shop names to match mail against. Without them nothing can be called an order. */
async function loadCatalog(userClient: UserClient): Promise<OrderCatalog> {
  if (cachedCatalog && cachedCatalog.expiresAt > Date.now()) return cachedCatalog.value
  const { data, error } = await userClient.rpc("get_email_order_catalog")
  if (error || !data) {
    console.warn("gmail_order_catalog_failed", { message: error?.message ?? "empty" })
    return { products: [], shops: [] }
  }
  const catalog = data as OrderCatalog
  cachedCatalog = { value: catalog, expiresAt: Date.now() + CATALOG_TTL_MS }
  return catalog
}

/** Split `Name <addr@x.com>` and return just the address. */
function senderAddress(from: string) {
  return from.match(/<([^<>]+)>/)?.[1]?.trim() ?? from.trim()
}

/** Run the order rules on a message whose parts have already been collected. */
function checkCollected(
  collected: Collected,
  headers: Header[] | undefined,
  catalog: OrderCatalog,
): OrderCheck {
  // Plain text is preferred. HTML-only mail (or a near-empty plain part) is turned into text lines.
  const plain = collected.text.join("\n")
  const body = plain.trim().length >= 20 ? plain : htmlToPlainText(collected.html.join("\n"))
  // Attachment names are part of the mail. A product and quantity printed in the file name counts.
  const attachmentNames = collected.attachments
    .filter((attachment) => !attachment.inline)
    .map((attachment) => attachment.filename)
    .join("\n")
  return checkOrderEmail({
    subject: header(headers, "Subject"),
    fromAddress: senderAddress(header(headers, "From")),
    text: `${body}\n${attachmentNames}`.slice(0, MAX_CHECK_TEXT_CHARS),
    catalog,
  })
}

/**
 * Check several messages for orders. Already-checked ones come from the cache; the rest are read in full
 * (one Gmail batch request), checked, and cached. Used by the list screen after the list itself has shown.
 */
async function classifyMessages(body: Record<string, unknown>, userClient: UserClient) {
  const ids = (Array.isArray(body.messageIds) ? body.messageIds : [])
    .map((value) => text(value))
    .filter((value) => MESSAGE_ID_PATTERN.test(value))
    .slice(0, MAX_CLASSIFY)

  const checks = await loadOrderChecks(userClient, ids)
  const missing = ids.filter((id) => !checks[id])

  if (missing.length > 0) {
    const catalog = await loadCatalog(userClient)
    const fullQuery = new URLSearchParams({ format: "full" }).toString()
    const messages = await fetchMessagesBatch(missing, fullQuery).catch((caught) => {
      console.warn("gmail_batch_failed", {
        message: caught instanceof Error ? caught.message : String(caught),
      })
      return new Map<string, GmailMessage>()
    })
    // Anything the batch missed is read on its own.
    await Promise.all(
      missing
        .filter((id) => !messages.has(id))
        .map((id) =>
          gmailGet<GmailMessage>(`messages/${id}`, new URLSearchParams({ format: "full" }))
            .then((message) => void messages.set(id, message))
            .catch((caught) => {
              console.warn("gmail_summary_failed", {
                message: caught instanceof Error ? caught.message : String(caught),
              })
            }),
        ),
    )

    const fresh: Record<string, OrderCheck> = {}
    for (const id of missing) {
      const message = messages.get(id)
      if (!message?.payload) continue
      const collected: Collected = { text: [], html: [], attachments: [], cidImages: [] }
      collectParts(message.payload, collected)
      fresh[id] = checkCollected(collected, message.payload.headers, catalog)
    }
    await saveOrderChecks(userClient, fresh)
    Object.assign(checks, fresh)
    console.info("gmail_order_checked", {
      requested: ids.length,
      fromCache: ids.length - missing.length,
      checked: Object.keys(fresh).length,
      orders: Object.values(fresh).filter((check) => check.isOrder).length,
    })
  }

  return { checks }
}

async function readMessage(body: Record<string, unknown>, userClient: UserClient) {
  const messageId = text(body.messageId)
  if (!MESSAGE_ID_PATTERN.test(messageId)) {
    throw new GmailError("That message id is not valid.", 400, "bad_request")
  }
  const message = await gmailGet<GmailMessage>(
    `messages/${messageId}`,
    new URLSearchParams({ format: "full" }),
  )

  const collected: Collected = { text: [], html: [], attachments: [], cidImages: [] }
  if (message.payload) collectParts(message.payload, collected)

  const headers = message.payload?.headers
  const summary = summarize(message)
  // Defense in depth only: the screen also renders HTML in a sandboxed frame with no scripts.
  const stripped = collected.html
    .join("\n")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<(iframe|object|embed)[\s\S]*?<\/\1>/gi, "")
  // Embed inline pictures while the order check runs; the check reuses the list's cached answer if there is one.
  const [inlined, orderCheck] = await Promise.all([
    inlineContentIds(messageId, stripped, collected.cidImages),
    (async (): Promise<OrderCheck | null> => {
      try {
        const cached = (await loadOrderChecks(userClient, [messageId]))[messageId]
        if (cached) return cached
        const fresh = checkCollected(collected, headers, await loadCatalog(userClient))
        await saveOrderChecks(userClient, { [messageId]: fresh })
        return fresh
      } catch (caught) {
        // The message must still open if the order check fails.
        console.warn("gmail_order_check_failed", {
          message: caught instanceof Error ? caught.message : String(caught),
        })
        return null
      }
    })(),
  ])
  const html = inlined.html.slice(0, MAX_HTML_CHARS)
  // Pictures already shown in the body are not repeated as file downloads.
  const attachments = collected.attachments.filter(
    (item) => !(item.inline && inlined.usedAttachmentIds.has(item.attachmentId)),
  )

  console.info("gmail_message_read", {
    attachments: attachments.length,
    inlineImages: inlined.usedAttachmentIds.size,
    hasHtml: html.length > 0,
  })
  return {
    id: summary.id,
    threadId: summary.threadId,
    from: summary.from,
    to: summary.to,
    cc: header(headers, "Cc"),
    replyTo: header(headers, "Reply-To"),
    subject: summary.subject,
    date: summary.date,
    unread: summary.unread,
    snippet: summary.snippet,
    text: collected.text.join("\n").slice(0, 200_000),
    html,
    attachments,
    orderCheck,
  }
}

/**
 * Every message in one conversation, sent and received, oldest first. The Send view uses it to stack
 * the replies under the company's own mail. Gmail returns the whole thread here, including replies
 * that sit in the Inbox label. Metadata only, like the list; bodies come from the `message` action.
 */
async function readThread(body: Record<string, unknown>) {
  const threadId = text(body.threadId)
  if (!MESSAGE_ID_PATTERN.test(threadId)) {
    throw new GmailError("That thread id is not valid.", 400, "bad_request")
  }
  const params = new URLSearchParams({
    format: "metadata",
    fields: `messages(${SUMMARY_FIELDS})`,
  })
  for (const name of ["From", "To", "Subject", "Date"]) params.append("metadataHeaders", name)
  const thread = await gmailGet<{ messages?: GmailMessage[] }>(`threads/${threadId}`, params)
  // ISO dates sort correctly as text; a message without a date sorts first.
  const messages = (thread.messages ?? [])
    .map(summarize)
    .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""))
  console.info("gmail_thread_read", { messages: messages.length })
  return { messages }
}

async function readAttachment(body: Record<string, unknown>) {
  const messageId = text(body.messageId)
  const attachmentId = text(body.attachmentId)
  if (
    !/^[A-Za-z0-9_-]{6,100}$/.test(messageId) ||
    !/^[A-Za-z0-9_-]{6,2000}$/.test(attachmentId)
  ) {
    throw new GmailError("That attachment is not valid.", 400, "bad_request")
  }
  const attachment = await gmailGet<{ size?: number; data?: string }>(
    `messages/${messageId}/attachments/${attachmentId}`,
  )
  if (!attachment.data) {
    throw new GmailError("Gmail returned an empty attachment.", 502, "gmail_error")
  }
  if ((attachment.size ?? 0) > MAX_ATTACHMENT_BYTES) {
    throw new GmailError("That attachment is too large to open here. Download it in Gmail.", 413, "too_large")
  }
  console.info("gmail_attachment_read", { size: attachment.size ?? null })
  return { size: attachment.size ?? 0, data: attachment.data }
}

// ---------------------------------------------------------------------------
// Compose: send a plain-text mail (with optional attachments) through Gmail
// ---------------------------------------------------------------------------

const GMAIL_SEND_UPLOAD_URL =
  "https://www.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media"
const MAX_SUBJECT_CHARS = 300
const MAX_BODY_CHARS = 100_000

/** Validate the request and return a clean message, or throw a 400 the screen can show as-is. */
function parseComposeRequest(body: Record<string, unknown>) {
  const to = parseAddressList(text(body.to))
  const cc = parseAddressList(text(body.cc))
  if (to.invalid.length > 0 || cc.invalid.length > 0) {
    const bad = [...to.invalid, ...cc.invalid].slice(0, 3).join(", ")
    throw new GmailError(`These addresses are not valid: ${bad}`, 400, "bad_request")
  }
  if (to.valid.length === 0) {
    throw new GmailError("Add at least one recipient in To.", 400, "bad_request")
  }
  if (to.valid.length + cc.valid.length > MAX_COMPOSE_RECIPIENTS) {
    throw new GmailError(`A message can have at most ${MAX_COMPOSE_RECIPIENTS} recipients.`, 400, "bad_request")
  }

  const subject = text(body.subject).slice(0, MAX_SUBJECT_CHARS)
  // The body keeps its own line breaks and spacing, so it is not trimmed like the short fields.
  const content = typeof body.text === "string" ? body.text.slice(0, MAX_BODY_CHARS) : ""
  if (!subject && !content.trim()) {
    throw new GmailError("Write a subject or a message before sending.", 400, "bad_request")
  }

  const rawAttachments = Array.isArray(body.attachments) ? body.attachments : []
  if (rawAttachments.length > MAX_COMPOSE_ATTACHMENTS) {
    throw new GmailError(`Attach at most ${MAX_COMPOSE_ATTACHMENTS} files.`, 400, "bad_request")
  }
  let totalBytes = 0
  const attachments: ComposeAttachment[] = rawAttachments.map((item) => {
    const entry = (item ?? {}) as Record<string, unknown>
    const data = typeof entry.data === "string" ? entry.data : ""
    if (!isBase64(data)) {
      throw new GmailError("An attachment could not be read. Attach it again.", 400, "bad_request")
    }
    totalBytes += base64ByteLength(data)
    return {
      filename: text(entry.filename) || "attachment",
      mimeType: text(entry.mimeType) || "application/octet-stream",
      data,
    }
  })
  if (totalBytes > MAX_COMPOSE_ATTACHMENT_BYTES) {
    throw new GmailError(
      `Attachments are too large. Keep the total under ${Math.floor(MAX_COMPOSE_ATTACHMENT_BYTES / 1_000_000)} MB.`,
      413,
      "too_large",
    )
  }
  return { to: to.valid, cc: cc.valid, subject, text: content, attachments, totalBytes }
}

/** POST the finished message to Gmail. Retries once with a fresh token if Google answers 401. */
async function gmailSend(raw: string, retried = false): Promise<{ id: string; threadId: string }> {
  const token = await getAccessToken()
  const response = await fetch(GMAIL_SEND_UPLOAD_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "message/rfc822" },
    body: raw,
  })
  if (response.status === 401 && !retried) {
    cachedToken = null
    return gmailSend(raw, true)
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "")
    console.error("gmail_send_failed", { status: response.status, detail: detail.slice(0, 300) })
    // 403 is how Google reports a token that was approved for reading only.
    if (response.status === 403) {
      throw new GmailError(
        "Sending is not enabled yet. Run the Gmail authorize step again and approve sending, then store the new secrets.",
        502,
        "reauthorize_send",
      )
    }
    if (response.status === 400) {
      throw new GmailError("Gmail did not accept this message. Check the addresses and try again.", 400, "bad_request")
    }
    throw new GmailError(`Gmail could not send the message (${response.status}).`, 502, "gmail_error")
  }
  const sent = (await response.json().catch(() => ({}))) as { id?: string; threadId?: string }
  return { id: sent.id ?? "", threadId: sent.threadId ?? "" }
}

async function sendMessage(body: Record<string, unknown>) {
  const message = parseComposeRequest(body)
  const sent = await gmailSend(buildMimeMessage(message))
  // Counts only: addresses and message text are personal data and stay out of the logs.
  console.info("gmail_message_sent", {
    to: message.to.length,
    cc: message.cc.length,
    attachments: message.attachments.length,
    attachmentBytes: message.totalBytes,
  })
  return { sent: true, id: sent.id, threadId: sent.threadId }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders })
  }
  if (request.method !== "POST") {
    return json(405, { error: "Use POST to read the inbox." })
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")
  const authorization = request.headers.get("Authorization")
  if (!supabaseUrl || !anonKey || !authorization) {
    return json(401, { error: "Not signed in.", code: "unauthorized" })
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return json(400, { error: "The request could not be read.", code: "bad_request" })
  }

  // Only people with emails.inbox.read may read the mailbox.
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
  })
  // The Google token is fetched at the same time as the permission check, since neither depends on the other.
  // No mail is read until the check passes, and a token failure is reported later by the real request.
  const [allowed] = await Promise.all([
    userClient.rpc("assert_email_inbox_read"),
    getAccessToken().catch(() => undefined),
  ])
  if (allowed.error) {
    console.warn("gmail_inbox_denied", { message: allowed.error.message })
    return json(403, {
      error: allowed.error.message || "Not allowed to read company email.",
      code: "forbidden",
    })
  }

  try {
    const action = text(body.action)
    const startedAt = Date.now()
    let result: Record<string, unknown> | null = null
    if (action === "list") result = await listInbox(body, userClient)
    else if (action === "message") result = await readMessage(body, userClient)
    else if (action === "classify") result = await classifyMessages(body, userClient)
    else if (action === "attachment") result = await readAttachment(body)
    else if (action === "thread") result = await readThread(body)
    else if (action === "send") result = await sendMessage(body)
    if (result) {
      // Timing for the Gmail work only, so slow requests can be told apart from slow startup.
      console.info("gmail_inbox_timing", { action, gmailMs: Date.now() - startedAt })
      return json(200, result)
    }
    return json(400, { error: "Unknown action.", code: "bad_request" })
  } catch (caught) {
    if (caught instanceof GmailError) {
      return json(caught.status, { error: caught.message, code: caught.code })
    }
    console.error("gmail_inbox_failed", {
      message: caught instanceof Error ? caught.message : String(caught),
    })
    return json(500, { error: "Could not read the inbox.", code: "gmail_error" })
  }
})
