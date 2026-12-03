/** Display and file helpers for the Gmail inbox screens. */

/** Split `Name <addr@x.com>` into a display name and a bare address. */
export function parseSender(value: string) {
  const match = value.match(/^\s*"?([^"<]*?)"?\s*<([^<>]+)>\s*$/)
  if (match) {
    const address = match[2].trim()
    return { name: match[1].trim() || address, address }
  }
  const address = value.trim()
  return { name: address, address }
}

/**
 * Turn a To or Cc header into bare addresses, joined with commas.
 * `"jeffin@hashadz.com" <jeffin@hashadz.com>` becomes `jeffin@hashadz.com`. Commas inside a quoted
 * name or an angle-bracket address do not split recipients. Repeats are listed once.
 */
export function formatRecipients(header: string) {
  const parts: string[] = []
  let current = ""
  let inQuotes = false
  let inAngle = false
  for (const char of header) {
    if (char === '"' && !inAngle) inQuotes = !inQuotes
    else if (char === "<" && !inQuotes) inAngle = true
    else if (char === ">" && !inQuotes) inAngle = false
    if (char === "," && !inQuotes && !inAngle) {
      parts.push(current)
      current = ""
    } else {
      current += char
    }
  }
  parts.push(current)
  const addresses = parts
    .map((part) => parseSender(part.trim()).address)
    .filter((address) => address.length > 0)
  return [...new Set(addresses)].join(", ")
}

/** Show a time for today's mail and a short date for older mail. */
export function formatMailDate(iso: string | null, now = new Date()) {
  if (!iso) return "—"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "—"
  const sameDay = date.toDateString() === now.toDateString()
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
      })
}

/** Full date for the reading view, e.g. "Mon, Nov 30, 2026, 12:35 PM". */
export function formatFullDate(iso: string | null) {
  if (!iso) return "—"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "—"
  return date.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

/** Escape text before it goes into HTML, so plain-text mail cannot inject markup. */
export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function formatFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Same rules as the Edge Function's recipient check, so mistakes show before the mail is sent. */
const ADDRESS_PATTERN = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]+$/

/** Split a typed recipient list (commas, semicolons, new lines) into valid and invalid entries. */
export function parseRecipients(raw: string) {
  const valid: string[] = []
  const invalid: string[] = []
  for (const part of raw.split(/[,;\n]+/)) {
    const address = part.trim()
    if (!address) continue
    if (ADDRESS_PATTERN.test(address)) valid.push(address)
    else invalid.push(address)
  }
  return { valid, invalid }
}

/** Read a chosen file as standard base64 (the part after the data: URL comma). */
export function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`))
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : ""
      resolve(result.slice(result.indexOf(",") + 1))
    }
    reader.readAsDataURL(file)
  })
}

/** Gmail returns attachment bytes as base64url. */
export function base64UrlToBytes(data: string) {
  const base64 = data.replace(/-/g, "+").replace(/_/g, "/")
  const binary = atob(base64)
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

/**
 * Content-Security-Policy for the message frame.
 * Scripts, plugins, forms and other origins stay blocked. Images, fonts and stylesheets load from https
 * (and inline data URLs) so mail renders as it does in Gmail. Opening a link is still a deliberate click.
 */
const MAIL_FRAME_CSP =
  "default-src 'none'; img-src data: https:; style-src 'unsafe-inline' https:; font-src data: https:; form-action 'none'; base-uri 'none'"

/**
 * Base styles for the frame. Gmail gives the mail its own styling and only adds a readable
 * margin, so the frame keeps padding and wraps long lines and wide tables instead of cropping them.
 * The frame is sized to the mail, so html and body must not be capped at the frame's height.
 * Otherwise mail that sets height:100% or overflow:hidden on them would clip inside the frame.
 * The selectors are more specific than a plain html or body rule, so they also win against
 * mail that marks its own html and body rules !important.
 */
const MAIL_FRAME_CSS = [
  "html{background:#fff}",
  "html:root,html:root>body{height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important}",
  "body{margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#202124;overflow-wrap:anywhere}",
  "img{max-width:100%;height:auto}",
  "table{max-width:100%}",
].join("")

/**
 * Wrap message HTML for a sandboxed iframe that cannot run scripts.
 * Sender-set base URLs and meta refreshes are removed so they cannot redirect the frame.
 */
export function buildMailFrameDocument(html: string) {
  const body = html
    .replace(/<meta[^>]*http-equiv\s*=\s*["']?refresh[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "")
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${MAIL_FRAME_CSP}"><base target="_blank"><style>${MAIL_FRAME_CSS}</style></head><body>${body}</body></html>`
}
