/**
 * Resend inbound webhook → store mail in inbound_emails for the ops inbox.
 * Secrets: RESEND_API_KEY, RESEND_WEBHOOK_SECRET.
 * verify_jwt must be false; authenticity is Svix signature verification.
 *
 * Pipeline: jeffin@hashadz.com forwards → inbox@inbound.hashadz.com (Resend MX)
 * → email.received webhook → this function → SherlysOS Email inbox.
 */
import { createClient } from "jsr:@supabase/supabase-js@2"
import { Webhook } from "npm:svix@1.37.0"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, svix-id, svix-timestamp, svix-signature",
}

type ResendReceivedEvent = {
  type?: string
  created_at?: string
  data?: {
    email_id?: string
    from?: string
    to?: string[]
    cc?: string[]
    bcc?: string[]
    message_id?: string
    subject?: string
    created_at?: string
    attachments?: Array<{
      id?: string
      filename?: string
      content_type?: string
      content_disposition?: string
      content_id?: string
    }>
  }
}

type ReceivedEmailBody = {
  html?: string | null
  text?: string | null
  headers?: Record<string, string> | null
  message_id?: string | null
}

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  })
}

/** Pull bare address from `Name <addr@x.com>` or plain addr. */
function bareAddress(value: string) {
  const match = value.match(/<([^<>]+)>\s*$/)
  return (match ? match[1] : value).trim().toLowerCase()
}

/**
 * Lightweight enquiry scrutiny for ops triage (phones / order cues).
 * Full order creation stays a human step in SherlysOS.
 */
function extractEnquirySignals(input: {
  subject: string
  textBody: string
  fromAddress: string
}) {
  const haystack = `${input.subject}\n${input.textBody}`
  const phones = Array.from(
    new Set(
      (haystack.match(/(?:\+?\d[\d\s\-()]{7,}\d)/g) ?? [])
        .map((value) => value.replace(/\s+/g, " ").trim())
        .filter((value) => value.replace(/\D/g, "").length >= 8),
    ),
  ).slice(0, 8)

  const lower = haystack.toLowerCase()
  const looksLikeOrderEnquiry =
    /\b(order|enquiry|inquiry|quotation|quote|stock|cases?|pcs|pieces|urgent)\b/i.test(
      haystack,
    )

  return {
    from: input.fromAddress,
    phones,
    looks_like_order_enquiry: looksLikeOrderEnquiry,
    subject_preview: input.subject.slice(0, 200),
    keyword_hits: [
      "order",
      "enquiry",
      "inquiry",
      "quote",
      "quotation",
      "stock",
      "urgent",
    ].filter((word) => lower.includes(word)),
  }
}

async function fetchReceivedEmail(apiKey: string, emailId: string) {
  const response = await fetch(
    `https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`,
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
    },
  )
  if (!response.ok) {
    const detail = await response.text().catch(() => "")
    throw new Error(
      `Resend receiving.get failed (${response.status}): ${detail.slice(0, 300)}`,
    )
  }
  return (await response.json()) as ReceivedEmailBody
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders })
  }

  if (request.method !== "POST") {
    return json(405, { error: "Use POST for Resend webhooks." })
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  const resendKey = Deno.env.get("RESEND_API_KEY")
  const webhookSecret = Deno.env.get("RESEND_WEBHOOK_SECRET")

  if (!supabaseUrl || !serviceRoleKey) {
    console.error("inbound_webhook_missing_supabase_env")
    return json(500, { error: "Supabase service env is not configured." })
  }
  if (!resendKey || !webhookSecret) {
    console.error("inbound_webhook_missing_resend_env")
    return json(503, {
      error:
        "Inbound email is not configured. Set RESEND_API_KEY and RESEND_WEBHOOK_SECRET.",
    })
  }

  const payload = await request.text()
  const svixId = request.headers.get("svix-id")
  const svixTimestamp = request.headers.get("svix-timestamp")
  const svixSignature = request.headers.get("svix-signature")

  if (!svixId || !svixTimestamp || !svixSignature) {
    return json(400, { error: "Missing Svix signature headers." })
  }

  let event: ResendReceivedEvent
  try {
    // Raw body required — re-stringifying JSON breaks the signature.
    const wh = new Webhook(webhookSecret)
    event = wh.verify(payload, {
      "svix-id": svixId,
      "svix-timestamp": svixTimestamp,
      "svix-signature": svixSignature,
    }) as ResendReceivedEvent
  } catch (error) {
    console.warn("inbound_webhook_invalid_signature", {
      message: error instanceof Error ? error.message : String(error),
    })
    return json(400, { error: "Invalid webhook signature." })
  }

  // Ack non-inbound events so Resend does not retry endlessly.
  if (event.type !== "email.received") {
    console.info("inbound_webhook_ignored_event", { type: event.type })
    return json(200, { ok: true, ignored: true, type: event.type ?? null })
  }

  const emailId = event.data?.email_id?.trim()
  if (!emailId) {
    return json(400, { error: "Webhook missing email_id." })
  }

  const fromRaw = event.data?.from?.trim() || "unknown@unknown"
  const fromAddress = bareAddress(fromRaw)
  const toAddresses = (event.data?.to ?? []).map(bareAddress)
  const ccAddresses = (event.data?.cc ?? []).map(bareAddress)
  const subject = event.data?.subject?.trim() || ""
  const attachmentMeta = event.data?.attachments ?? []

  console.info("inbound_webhook_received", {
    emailId,
    fromAddress,
    toAddresses,
    subject,
  })

  let body: ReceivedEmailBody = {}
  try {
    body = await fetchReceivedEmail(resendKey, emailId)
  } catch (error) {
    // Still store metadata so ops can see the arrival; body can be backfilled later.
    console.error("inbound_webhook_body_fetch_failed", {
      emailId,
      message: error instanceof Error ? error.message : String(error),
    })
  }

  const textBody = body.text ?? ""
  const htmlBody = body.html ?? ""
  const extracted = extractEnquirySignals({
    subject,
    textBody: textBody || htmlBody.replace(/<[^>]+>/g, " "),
    fromAddress,
  })

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data, error } = await admin.rpc("upsert_inbound_email", {
    p_provider: "resend",
    p_provider_email_id: emailId,
    p_message_id: body.message_id ?? event.data?.message_id ?? null,
    p_from_address: fromAddress,
    p_to_addresses: toAddresses,
    p_cc_addresses: ccAddresses,
    p_subject: subject,
    p_text_body: textBody || null,
    p_html_body: htmlBody || null,
    p_received_at: event.data?.created_at ?? event.created_at ?? new Date().toISOString(),
    p_attachment_count: attachmentMeta.length,
    p_attachments: attachmentMeta,
    p_headers: body.headers ?? {},
    p_raw_webhook: event,
    p_extracted: extracted,
  })

  if (error) {
    console.error("inbound_webhook_upsert_failed", {
      emailId,
      message: error.message,
    })
    return json(500, { error: "Failed to store inbound email." })
  }

  console.info("inbound_webhook_stored", { emailId, id: data })
  return json(200, { ok: true, id: data })
})
