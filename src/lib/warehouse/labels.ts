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

/** Short godown mark used inside a storage location code: gd_1 → G1. */
export function formatGodownShortCode(input: {
  code?: string | null
  name?: string | null
}): string {
  const code = input.code?.trim() ?? ""
  const name = input.name?.trim() ?? ""
  const fromCode = code.match(GODOWN_CODE)
  if (fromCode) return `G${Number(fromCode[1])}`
  const bareName = name.replace(/\s*\(Reserved\)\s*$/i, "").trim()
  const fromName = bareName.match(GODOWN_TITLE) ?? bareName.match(GODOWN_CODE)
  if (fromName) return `G${Number(fromName[1])}`
  return code || bareName
}

function locationToken(name: string | null | undefined, code: string | null | undefined, prefix: RegExp) {
  const fromName = name?.trim().replace(prefix, "").trim() ?? ""
  // "Zone C" and "Crate 02" collapse to the code letters already printed on the location.
  if (fromName && fromName !== name?.trim()) return fromName.replace(/\s+/g, "")
  return code?.trim() || fromName
}

/**
 * One code for the whole storage place: godown, zone, and crate.
 * Godown-1, Zone C, Crate 02 reads as G1-C-C-02.
 */
export function formatStorageLocationCode(input: {
  godown_code?: string | null
  godown_name?: string | null
  zone_code?: string | null
  zone_name?: string | null
  crate_code?: string | null
  crate_name?: string | null
}): string {
  const godown = formatGodownShortCode({ code: input.godown_code, name: input.godown_name })
  const zone = locationToken(input.zone_name, input.zone_code, /^zone[\s_-]*/i)
  const crateCode = input.crate_code?.trim() ?? ""
  const crateName = locationToken(input.crate_name, input.crate_code, /^crate[\s_-]*/i)
  // Crate codes already carry the zone letter (C-02). Keep that full crate code.
  const crate = crateCode || crateName
  return [godown, zone, crate].filter(Boolean).join("-")
}
