import { describe, expect, it } from "vitest"
import {
  base64UrlToBytes,
  buildMailFrameDocument,
  escapeHtml,
  formatFileSize,
  formatFullDate,
  formatMailDate,
  formatRecipients,
  parseSender,
} from "@/lib/emails/format"

describe("mail formatting", () => {
  it("splits a sender into name and address", () => {
    expect(parseSender('"Nidhin PD" <nidhin@hashadz.com>')).toEqual({
      name: "Nidhin PD",
      address: "nidhin@hashadz.com",
    })
    expect(parseSender("Facebook <notification@facebookmail.com>").name).toBe("Facebook")
    expect(parseSender("plain@example.com")).toEqual({
      name: "plain@example.com",
      address: "plain@example.com",
    })
  })

  it("shows recipients as bare addresses", () => {
    expect(formatRecipients('"jeffin@hashadz.com" <jeffin@hashadz.com>')).toBe("jeffin@hashadz.com")
    expect(formatRecipients('"Ops, Team" <ops@x.com>, plain@y.org')).toBe("ops@x.com, plain@y.org")
    // Repeats are listed once, and an empty header gives nothing to show.
    expect(formatRecipients("a@x.com, A <a@x.com>")).toBe("a@x.com")
    expect(formatRecipients("")).toBe("")
  })

  it("shows a time for today and a date for older mail", () => {
    const now = new Date("2026-12-02T12:00:00")
    expect(formatMailDate("2026-12-02T08:30:00", now)).toMatch(/8:30/)
    expect(formatMailDate("2026-11-20T08:30:00", now)).not.toMatch(/8:30/)
    expect(formatMailDate(null, now)).toBe("—")
    expect(formatMailDate("not a date", now)).toBe("—")
  })

  it("formats file sizes", () => {
    expect(formatFileSize(0)).toBe("—")
    expect(formatFileSize(512)).toBe("512 B")
    expect(formatFileSize(2048)).toBe("2 KB")
    expect(formatFileSize(3 * 1024 * 1024)).toBe("3.0 MB")
  })

  it("decodes base64url attachment data", () => {
    // "hi?>" encodes to "aGk_Pg" in base64url (uses - and _ instead of + and /).
    expect(Array.from(base64UrlToBytes("aGk_Pg"))).toEqual([104, 105, 63, 62])
  })

  it("escapes plain text before it is shown as HTML", () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">&')).toBe(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;",
    )
  })

  it("formats the full date for the reading view", () => {
    expect(formatFullDate(null)).toBe("—")
    expect(formatFullDate("not a date")).toBe("—")
    expect(formatFullDate("2026-11-30T07:05:00Z")).toMatch(/2026/)
  })

  it("wraps message html with a policy that blocks scripts and remote content", () => {
    const frame = buildMailFrameDocument("<p>Hello</p>")
    expect(frame).toContain("<p>Hello</p>")
    expect(frame).toContain("default-src 'none'")
    expect(frame).toContain("img-src data: https:")
    expect(frame).toContain("form-action 'none'")
  })

  it("removes sender base URLs and meta refreshes so the frame cannot be redirected", () => {
    const frame = buildMailFrameDocument(
      '<base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example"><p>Hi</p>',
    )
    expect(frame).not.toContain("evil.example")
    expect(frame).toContain("<p>Hi</p>")
  })
})
