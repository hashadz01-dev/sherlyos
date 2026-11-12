/**
 * Presentation helpers for warehouse sites.
 * Machine codes (gd_1) stay in the database and URLs; screens show Godown 1.
 */

const GODOWN_CODE = /^gd[_-]?(\d+)$/i
const GODOWN_TITLE = /^godown[\s_-]*(\d+)$/i

/** True when a string is a numbered godown code or title such as gd_1 / Godown-1. */
export function isNumberedGodownLabel(value: string | null | undefined): boolean {
  const trimmed = value?.trim() ?? ""
  return GODOWN_CODE.test(trimmed) || GODOWN_TITLE.test(trimmed)
}

/**
 * People-facing godown title. Prefer the numbered code when present so
 * Godown-1 (gd_1) collapses to a single “Godown 1” label.
 * Godown 7 is the surplus / reserved site from the Branch-1 blueprint.
 */
export function formatGodownLabel(input: {
  code?: string | null
  name?: string | null
}): string {
  const code = input.code?.trim() ?? ""
  const name = input.name?.trim() ?? ""

  const fromCode = code.match(GODOWN_CODE)
  if (fromCode) return labelForGodownNumber(Number(fromCode[1]))

  // Strip a trailing reserved marker so re-formatting stays idempotent.
  const bareName = name.replace(/\s*\(Reserved\)\s*$/i, "").trim()
  const fromName = bareName.match(GODOWN_TITLE) ?? bareName.match(GODOWN_CODE)
  if (fromName) return labelForGodownNumber(Number(fromName[1]))

  return name || code || "Godown"
}

function labelForGodownNumber(n: number): string {
  return n === 7 ? `Godown ${n} (Reserved)` : `Godown ${n}`
}
