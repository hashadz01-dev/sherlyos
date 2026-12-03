import { describe, expect, it } from "vitest"
import {
  base64ByteLength,
  buildMimeMessage,
  encodeHeaderValue,
  isBase64,
  parseAddressList,
  safeFilename,
} from "../../supabase/functions/_shared/compose-mime"
import {
  draftForSupplier,
  EMPTY_DRAFT,
  isDraftDirty,
  MAX_ATTACHMENT_BYTES,
  validateDraft,
} from "@/lib/emails/compose"
import { parseRecipients } from "@/lib/emails/format"

/** Decode the base64 body of the first text part, to check what a mail client would show. */
function decodeBase64Body(base64: string) {
  const bytes = Uint8Array.from(atob(base64.replace(/\s+/g, "")), (char) => char.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

describe("recipient parsing", () => {
  it("accepts commas, semicolons and new lines, and drops duplicates", () => {
    const { valid, invalid } = parseAddressList("a@x.com; b@y.org\nA@X.com , c@z.in")
    expect(valid).toEqual(["a@x.com", "b@y.org", "c@z.in"])
    expect(invalid).toEqual([])
  })

  it("flags entries that are not plain addresses", () => {
    const { valid, invalid } = parseAddressList("ok@x.com, not-an-email, bad@, <a@b.com>, a b@c.com")
    expect(valid).toEqual(["ok@x.com"])
    expect(invalid).toEqual(["not-an-email", "bad@", "<a@b.com>", "a b@c.com"])
  })

  it("matches the browser-side check", () => {
    const text = "ok@x.com, nope, two@y.org"
    expect(parseRecipients(text)).toEqual(parseAddressList(text))
  })

  it("never lets a line break into a header through an address", () => {
    expect(parseAddressList("a@x.com\r\nBcc: evil@x.com").invalid.length).toBeGreaterThan(0)
  })
})

describe("header encoding", () => {
  it("leaves plain ASCII alone and strips line breaks", () => {
    expect(encodeHeaderValue("Restock request")).toBe("Restock request")
    expect(encodeHeaderValue("Hi\r\nBcc: evil@x.com")).toBe("Hi Bcc: evil@x.com")
  })

  it("encodes non-ASCII text as RFC 2047 words that decode back", () => {
    const encoded = encodeHeaderValue("Réapprovisionnement ₹ 5,000 — urgent: please confirm the delivery date")
    expect(encoded).toMatch(/^=\?UTF-8\?B\?/)
    const decoded = encoded
      .split(/\r\n /)
      .map((word) => decodeBase64Body(word.replace(/^=\?UTF-8\?B\?|\?=$/g, "")))
      .join("")
    expect(decoded).toBe("Réapprovisionnement ₹ 5,000 — urgent: please confirm the delivery date")
    // Every encoded word stays inside the 75-character limit.
    for (const word of encoded.split(/\r\n /)) expect(word.length).toBeLessThanOrEqual(75)
  })
})

describe("attachment helpers", () => {
  it("cleans file names", () => {
    expect(safeFilename('..\\inv"oice:1.pdf')).toBe(".._inv_oice_1.pdf")
    expect(safeFilename("   ")).toBe("attachment")
  })

  it("recognises base64 and measures its decoded size", () => {
    expect(isBase64("aGVsbG8=")).toBe(true)
    expect(isBase64("not base64!")).toBe(false)
    expect(isBase64("")).toBe(false)
    expect(base64ByteLength("aGVsbG8=")).toBe(5)
  })
})

describe("mime message", () => {
  const base = { to: ["a@x.com", "b@y.org"], cc: [], subject: "Restock", text: "Hello\nWorld", attachments: [] }

  it("builds a single-part plain-text message", () => {
    const raw = buildMimeMessage(base, "BOUNDARY")
    const [head, body] = raw.split("\r\n\r\n")
    expect(head).toContain("To: a@x.com, b@y.org")
    expect(head).toContain("Subject: Restock")
    expect(head).toContain("Content-Type: text/plain; charset=UTF-8")
    expect(head).not.toMatch(/^Cc:/m)
    // No From or Date: Gmail adds them, so a caller cannot send as someone else.
    expect(head).not.toMatch(/^From:/m)
    expect(decodeBase64Body(body)).toBe("Hello\r\nWorld")
  })

  it("includes Cc and keeps non-Latin text intact", () => {
    const raw = buildMimeMessage({ ...base, cc: ["c@z.in"], text: "₹ 5,000 ✓" }, "B")
    expect(raw).toContain("Cc: c@z.in")
    expect(decodeBase64Body(raw.split("\r\n\r\n")[1])).toBe("₹ 5,000 ✓")
  })

  it("wraps attachments in multipart/mixed", () => {
    const raw = buildMimeMessage(
      {
        ...base,
        attachments: [{ filename: "po 1.pdf", mimeType: "application/pdf", data: "aGVsbG8=" }],
      },
      "BOUNDARY",
    )
    expect(raw).toContain('Content-Type: multipart/mixed; boundary="BOUNDARY"')
    expect(raw).toContain("--BOUNDARY\r\nContent-Type: text/plain; charset=UTF-8")
    expect(raw).toContain("Content-Type: application/pdf")
    expect(raw).toContain('filename="po 1.pdf"; filename*=UTF-8\'\'po%201.pdf')
    expect(raw).toContain("aGVsbG8=")
    expect(raw.trimEnd().endsWith("--BOUNDARY--")).toBe(true)
  })

  it("replaces an unusable content type instead of echoing it into a header", () => {
    const raw = buildMimeMessage(
      { ...base, attachments: [{ filename: "a.bin", mimeType: "x\r\nBcc: evil@x.com", data: "aGVsbG8=" }] },
      "B",
    )
    expect(raw).toContain("Content-Type: application/octet-stream")
    expect(raw).not.toMatch(/^Bcc:/m)
  })
})

describe("supplier prefill", () => {
  it("fills To with the supplier's email when there is one", () => {
    expect(draftForSupplier({ email: "orders@avt.in" })).toEqual({ ...EMPTY_DRAFT, to: "orders@avt.in" })
    expect(draftForSupplier({ email: "  orders@avt.in " }).to).toBe("orders@avt.in")
  })

  it("leaves To empty when the supplier has no email", () => {
    expect(draftForSupplier({ email: null }).to).toBe("")
    expect(draftForSupplier({ email: "   " }).to).toBe("")
  })
})

describe("draft rules", () => {
  const ready = { ...EMPTY_DRAFT, to: "a@x.com", subject: "Hi", text: "Body" }

  it("passes a complete draft", () => {
    expect(validateDraft(ready, [])).toBeNull()
  })

  it("needs a valid recipient", () => {
    expect(validateDraft({ ...ready, to: "" }, [])).toMatch(/at least one recipient/)
    expect(validateDraft({ ...ready, to: "nope" }, [])).toMatch(/not valid/)
    expect(validateDraft({ ...ready, cc: "also-bad" }, [])).toMatch(/not valid/)
  })

  it("needs a subject or a message", () => {
    expect(validateDraft({ ...ready, subject: " ", text: "" }, [])).toMatch(/subject or a message/)
    expect(validateDraft({ ...ready, subject: "" }, [])).toBeNull()
  })

  it("limits attachment size", () => {
    expect(validateDraft(ready, [{ size: MAX_ATTACHMENT_BYTES + 1 }])).toMatch(/too large/)
    expect(validateDraft(ready, [{ size: 1000 }])).toBeNull()
  })

  it("knows when a draft has been changed", () => {
    const start = draftForSupplier({ email: "orders@avt.in" })
    expect(isDraftDirty(start, start, 0)).toBe(false)
    expect(isDraftDirty(start, { ...start, text: "x" }, 0)).toBe(true)
    expect(isDraftDirty(start, start, 1)).toBe(true)
  })
})
