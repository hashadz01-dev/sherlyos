/**
 * Send a queued shop ledger document by email via Resend.
 * Secrets: RESEND_API_KEY, optional SHOP_DOCUMENT_FROM, SHOP_DOCUMENT_TEST_RECIPIENT.
 * Caller must hold shops.document_send (Accounts / Admin).
 */
import { createClient } from "jsr:@supabase/supabase-js@2"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
}

type SendBody = {
  dispatchId?: unknown
  pdfBase64?: unknown
  filename?: unknown
  htmlBody?: unknown
}

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  })
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders })
  }

  if (request.method !== "POST") {
    return json(405, { error: "Use POST to send a shop document." })
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")
  const authorization = request.headers.get("Authorization")
  const resendKey = Deno.env.get("RESEND_API_KEY")
  const fromAddress =
    Deno.env.get("SHOP_DOCUMENT_FROM")?.trim() ||
    "Sherlys Distributors <onboarding@resend.dev>"
  const testRecipient = Deno.env.get("SHOP_DOCUMENT_TEST_RECIPIENT")?.trim() || ""

  if (!supabaseUrl || !anonKey || !authorization) {
    return json(401, { error: "Not signed in." })
  }
  if (!resendKey) {
    return json(503, {
      error:
        "Email sending is not configured. Set RESEND_API_KEY on the Edge Function.",
    })
  }

  let body: SendBody
  try {
    body = (await request.json()) as SendBody
  } catch {
    return json(400, { error: "The request could not be read." })
  }

  const dispatchId = text(body.dispatchId)
  const pdfBase64 = text(body.pdfBase64)
  const filename = text(body.filename) || "shop-document.pdf"
  const htmlBody = text(body.htmlBody)

  if (!dispatchId) {
    return json(400, { error: "Missing dispatch id." })
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
  })

  // Mark sending so the ledger shows progress before Resend responds.
  const sending = await userClient.rpc("complete_shop_document_dispatch", {
    p_dispatch_id: dispatchId,
    p_status: "sending",
    p_provider: "resend",
  })
  if (sending.error) {
    return json(403, { error: sending.error.message || "Not authorized to send." })
  }

  const dispatchRow = await userClient
    .from("shop_document_dispatches")
    .select(
      "id, shop_id, source_type, source_id, recipient, subject, reference_number, status",
    )
    .eq("id", dispatchId)
    .maybeSingle()

  if (dispatchRow.error || !dispatchRow.data) {
    return json(404, { error: "Dispatch not found." })
  }

  const intendedTo = text(dispatchRow.data.recipient)
  if (!intendedTo) {
    await userClient.rpc("complete_shop_document_dispatch", {
      p_dispatch_id: dispatchId,
      p_status: "failed",
      p_provider: "resend",
      p_error_message: "Shop has no email on file.",
    })
    return json(400, { error: "Shop has no email on file." })
  }

  // Temporary test override until sales@ domain is verified on Resend.
  const toAddress = testRecipient || intendedTo
  const subject = text(dispatchRow.data.subject) || "Shop document"
  const ref = text(dispatchRow.data.reference_number) || dispatchId
  const sourceType = text(dispatchRow.data.source_type)

  const defaultHtml = `
    <p>Dear shopkeeper,</p>
    <p>Please find your <strong>${sourceType === "debit_note" ? "debit note" : "invoice note"}</strong>
    <strong>${ref}</strong> from Sherlys Distributors &amp; Agents.</p>
    ${
      testRecipient
        ? `<p><em>Test delivery: intended recipient was ${intendedTo}.</em></p>`
        : ""
    }
    <p>This copy is for your records. Reply to this address if you have questions.</p>
  `

  const attachments =
    pdfBase64.length > 0
      ? [
          {
            filename,
            content: pdfBase64,
          },
        ]
      : undefined

  let resendResponse: Response
  try {
    resendResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [toAddress],
        subject: testRecipient
          ? `[TEST → ${intendedTo}] ${subject}`
          : subject,
        html: htmlBody || defaultHtml,
        attachments,
      }),
    })
  } catch (caught) {
    const message =
      caught instanceof Error ? caught.message : "Resend request failed"
    await userClient.rpc("complete_shop_document_dispatch", {
      p_dispatch_id: dispatchId,
      p_status: "failed",
      p_provider: "resend",
      p_error_message: message.slice(0, 500),
    })
    return json(502, { error: message })
  }

  const resendJson = (await resendResponse.json().catch(() => ({}))) as {
    id?: string
    message?: string
    name?: string
  }

  if (!resendResponse.ok) {
    const message =
      resendJson.message ||
      resendJson.name ||
      `Resend error ${resendResponse.status}`
    await userClient.rpc("complete_shop_document_dispatch", {
      p_dispatch_id: dispatchId,
      p_status: "failed",
      p_provider: "resend",
      p_error_message: String(message).slice(0, 500),
    })
    return json(502, { error: String(message) })
  }

  const completed = await userClient.rpc("complete_shop_document_dispatch", {
    p_dispatch_id: dispatchId,
    p_status: "sent",
    p_provider: "resend",
    p_provider_message_id: resendJson.id ?? null,
  })

  if (completed.error) {
    return json(500, {
      error: completed.error.message || "Sent, but could not record status.",
      providerMessageId: resendJson.id ?? null,
    })
  }

  return json(200, {
    ok: true,
    dispatchId,
    providerMessageId: resendJson.id ?? null,
    deliveredTo: toAddress,
    intendedRecipient: intendedTo,
  })
})
