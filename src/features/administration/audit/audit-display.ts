/** Display helpers for the admin audit trail. Raw codes stay in the database. */

export type AuditMetadata = Record<string, unknown>

/** Visible facts before a row asks to expand. Longer chip lists crowd the trail. */
export const AUDIT_FACT_PREVIEW = 3

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function formatAuditAction(action: string) {
  const words = action.replaceAll("_", " ").replaceAll(".", " ").trim()
  if (!words) return action
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function formatAuditWhen(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

/** Keep long UUIDs from stretching the row; the full value stays on the title. */
export function shortAuditId(value: string | null | undefined) {
  if (!value) return "—"
  return value.length > 12 ? `${value.slice(0, 8)}…` : value
}

export function formatAuditRecord(table: string, entityId: string | null) {
  const label = table.replaceAll("_", " ")
  return entityId ? `${label} · ${shortAuditId(entityId)}` : label
}

function formatMetadataValue(value: unknown): string {
  if (value == null) return "—"
  if (typeof value === "boolean") return value ? "Yes" : "No"
  if (typeof value === "string") {
    // Full UUIDs are the main reason detail chips wrap into a crowded block.
    return UUID_PATTERN.test(value) ? shortAuditId(value) : value
  }
  if (typeof value === "number") return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

const PRIMARY_FACT_KEYS = new Set([
  "reference_number",
  "document_reference",
  "employee_code",
  "sku",
  "ticket_no",
  "role",
  "scenario",
  "amount",
  "reason",
  "quantity",
  "method",
])

function isUuid(value: unknown) {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

/** Surface the human facts first so the preview is useful before anyone expands the row. */
function factRank(key: string, value: unknown) {
  if (PRIMARY_FACT_KEYS.has(key)) return 0
  if (key === "id" || key.endsWith("_id") || isUuid(value)) return 2
  return 1
}

/** Turn stored JSON into short labeled facts staff can scan. */
export function formatAuditMetadata(metadata: AuditMetadata | null | undefined) {
  if (!metadata) return []
  return Object.entries(metadata)
    // Null keys such as refill_request_id add an empty chip and no audit meaning.
    .filter(([, value]) => value != null && value !== "")
    .sort(([leftKey, leftValue], [rightKey, rightValue]) => {
      return factRank(leftKey, leftValue) - factRank(rightKey, rightValue)
    })
    .map(([key, value]) => ({
      key,
      label: key.replaceAll("_", " "),
      value: formatMetadataValue(value),
      title: typeof value === "string" ? value : undefined,
    }))
}

export function auditRowMatches(
  row: {
    action: string
    entity_table: string
    entity_id: string | null
    metadata: AuditMetadata | null
  },
  term: string,
) {
  if (!term) return true
  const haystack = [
    row.action,
    formatAuditAction(row.action),
    row.entity_table,
    row.entity_id ?? "",
    JSON.stringify(row.metadata ?? {}),
  ]
    .join(" ")
    .toLowerCase()
  return haystack.includes(term)
}
