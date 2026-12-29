export const verificationStatuses = [
  "draft",
  "counting",
  "submitted",
  "recount",
  "review",
  "closed",
] as const

export type VerificationStatus = (typeof verificationStatuses)[number]

export const closureResults = [
  "matched",
  "variance_recorded",
  "correction_requested",
] as const

export type ClosureResult = (typeof closureResults)[number]

export const photoUploadStatuses = [
  "idle",
  "selected",
  "uploading",
  "attached",
  "error",
] as const

export type PhotoUploadStatus = (typeof photoUploadStatuses)[number]

/** Workbook variance reasons (Pipeline 4). Codes are stored; labels are UI-only. */
export const varianceReasonCodes = [
  "counting_error",
  "unrecorded_damage",
  "loading_difference",
  "delivery_return_pending",
  "stock_in_not_posted",
  "godown_transfer_pending",
  "wrong_crate_allocation",
  "other",
] as const

export type VarianceReasonCode = (typeof varianceReasonCodes)[number]

export const varianceReasonLabels: Record<VarianceReasonCode, string> = {
  counting_error: "Counting Error",
  unrecorded_damage: "Unrecorded Damage",
  loading_difference: "Loading Difference",
  delivery_return_pending: "Delivery Return Pending",
  stock_in_not_posted: "Stock-In Not Posted",
  godown_transfer_pending: "Godown Transfer Pending",
  wrong_crate_allocation: "Wrong Crate Allocation",
  other: "Other",
}

const maxCases = 1_000_000

export function parseCaseCount(value: string) {
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed) || trimmed.length > 7 || Number(trimmed) > maxCases) {
    return {
      ok: false as const,
      message: "quantity must be a whole number of carton cases",
    }
  }
  return { ok: true as const, cases: Number(trimmed) }
}

/**
 * Physical counts are posted as whole carton cases.
 * Extra pieces convert only when they fill complete cases from billed_units_per_case.
 */
export function parsePhysicalCount(input: {
  casesText: string
  piecesText: string
  unitsPerCase: number | null
}) {
  const casesBlank = input.casesText.trim() === ""
  const piecesBlank = input.piecesText.trim() === ""
  if (casesBlank && piecesBlank) {
    return {
      ok: false as const,
      message: "enter cases, pieces, or both",
    }
  }

  const casesParsed = parseCaseCount(casesBlank ? "0" : input.casesText)
  if (!casesParsed.ok) return casesParsed

  const piecesParsed = parseCaseCount(piecesBlank ? "0" : input.piecesText)
  if (!piecesParsed.ok) {
    return {
      ok: false as const,
      message: "quantity must be a whole number of pieces",
    }
  }

  if (piecesParsed.cases === 0) {
    return { ok: true as const, cases: casesParsed.cases }
  }

  const units = input.unitsPerCase
  if (units == null || !Number.isFinite(units) || units <= 0) {
    return {
      ok: false as const,
      message: "this product has no pack size, so count whole cases only",
    }
  }

  // Verification posts carton cases; leftover loose pieces cannot change the case count.
  if (piecesParsed.cases % units !== 0) {
    return {
      ok: false as const,
      message: `pieces must fill whole cases (${units} pieces per case)`,
    }
  }

  const cases = casesParsed.cases + piecesParsed.cases / units
  if (cases > maxCases) {
    return {
      ok: false as const,
      message: "quantity must be a whole number of carton cases",
    }
  }
  return { ok: true as const, cases }
}

export function countStatus(line: {
  countedCases: number | null
  recountCases: number | null
  recountRequested: boolean
}) {
  if (line.countedCases === null) return "uncounted"
  if (line.recountRequested) return "recount requested"
  if (line.recountCases !== null) return "recounted"
  return "counted"
}

export function reconciledExpected(expectedCases: number, movementCases: number) {
  return expectedCases + movementCases
}

export function finalVariance(physicalCases: number | null, reconciledCases: number) {
  if (physicalCases === null) return null
  return physicalCases - reconciledCases
}

export function recountRequired(varianceCases: number | null, recountCases: number | null) {
  return varianceCases !== null && varianceCases !== 0 && recountCases === null
}

/** Final confirmed cases: physical when matched; otherwise recount. */
export function finalConfirmedCases(input: {
  expectedCases: number
  countedCases: number | null
  recountCases: number | null
}) {
  if (input.countedCases === null) return null
  if (input.countedCases === input.expectedCases) return input.countedCases
  return input.recountCases
}

export function adjustmentQuantity(input: {
  expectedCases: number
  finalConfirmed: number | null
}) {
  if (input.finalConfirmed === null) return null
  return input.finalConfirmed - input.expectedCases
}

export function sameIdSet(left: string[], right: string[]) {
  if (left.length !== right.length) return false
  const pending = [...right]
  return left.every((id) => {
    const index = pending.indexOf(id)
    if (index < 0) return false
    pending.splice(index, 1)
    return true
  })
}

export function verificationActions(input: {
  canVerify: boolean
  canCount: boolean
  canStart: boolean
  canSubmit: boolean
  canReport: boolean
  status: VerificationStatus
}) {
  const open = input.status !== "closed"
  const counting = input.status === "counting"
  const returned = input.status === "recount"
  const reviewing =
    input.status === "submitted" || input.status === "recount" || input.status === "review"
  // SK counts during counting; after manager return, only recount lines.
  const canAssistCounts = input.canVerify || input.canCount
  return {
    canStart: input.canStart,
    canSaveCount: canAssistCounts && counting,
    // Store Keeper submits the count, then reviews and closes it.
    canSubmit:
      input.canSubmit &&
      !input.canVerify &&
      (input.status === "counting" || input.status === "recount"),
    canReport: input.canVerify && input.canReport && reviewing,
    canRequestRecount: input.canVerify && (input.status === "submitted" || input.status === "review"),
    canReturn: input.canVerify && (input.status === "submitted" || input.status === "review"),
    canSaveRecount:
      canAssistCounts &&
      (returned || counting),
    canSetVarianceReason: canAssistCounts && (counting || returned),
    canReview: input.canVerify && reviewing,
    canReviewInactive: input.canVerify && open,
    canUpload: canAssistCounts && open && input.status !== "submitted",
    // GM may close from counting (self-complete) or after SK submit / review.
    canClose:
      input.canVerify &&
      (input.status === "counting" ||
        input.status === "submitted" ||
        input.status === "recount" ||
        input.status === "review"),
    readOnly: !input.canVerify && !input.canCount && !input.canStart && !input.canSubmit,
  }
}

export function canCloseVerification(input: {
  canVerify: boolean
  status: VerificationStatus
  blockers: string[]
  /**
   * Lines the manager has ticked in "Return for recount" but not yet returned.
   * Closing while any are ticked would skip the recount the manager just asked for.
   */
  recountLineCount?: number
}) {
  return verificationActions({
    canVerify: input.canVerify,
    canCount: false,
    canStart: false,
    canSubmit: false,
    canReport: false,
    status: input.status,
  }).canClose &&
    input.blockers.length === 0 &&
    (input.recountLineCount ?? 0) === 0
}

export function suggestedClosureResult(varianceCount: number): ClosureResult {
  return varianceCount === 0 ? "matched" : "variance_recorded"
}

export function startVerificationIssues(input: {
  godownId: string
  businessDate: string
  zoneIds: string[]
  crateIds: string[]
}) {
  const issues: string[] = []
  if (!input.godownId) issues.push("Select a godown.")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.businessDate)) issues.push("Enter a business date.")
  // Daily count always covers the whole godown; empty means the site has no layout yet.
  if (input.zoneIds.length === 0) issues.push("This godown has no active zones.")
  if (input.crateIds.length === 0) issues.push("This godown has no active crates.")
  return issues
}

/** Open (non-closed) daily count for a godown, if the list indicators already know it. */
export function openVerificationForGodown(
  indicators: { godown_id: string; open_verification_id: string | null }[],
  godownId: string,
) {
  if (!godownId) return null
  const match = indicators.find((item) => item.godown_id === godownId)
  return match?.open_verification_id ?? null
}

export function scopeSelectionReady(input: {
  zoneIds: string[]
  crateIds: string[]
  crates: { id: string; zone_id: string }[]
}) {
  if (input.zoneIds.length === 0 || input.crateIds.length === 0) return false
  const zones = new Set(input.zoneIds)
  const selected = input.crates.filter((crate) => input.crateIds.includes(crate.id))
  if (selected.length !== input.crateIds.length) return false
  if (selected.some((crate) => !zones.has(crate.zone_id))) return false
  return input.zoneIds.every((zoneId) => selected.some((crate) => crate.zone_id === zoneId))
}

/** Completion % = checked crates / planned crates × 100 (workbook rule). */
export function completionPercent(checkedCrates: number, plannedCrates: number) {
  if (plannedCrates <= 0) return 0
  return Math.round((checkedCrates / plannedCrates) * 100)
}

export function queueLabel(status: VerificationStatus, returnedAt: string | null | undefined) {
  if (status === "counting") return "Draft"
  if (status === "recount" || returnedAt) return "Returned for Recount"
  if (status === "submitted" || status === "review") return "Submitted"
  if (status === "closed") return "Completed"
  return status
}

export type PhotoUploadState = {
  status: PhotoUploadStatus
  message: string | null
}

export function photoUploadTransition(
  state: PhotoUploadState,
  event:
    | { type: "select" }
    | { type: "invalid"; message: string }
    | { type: "start" }
    | { type: "fail"; message: string }
    | { type: "finish" }
    | { type: "reset" },
): PhotoUploadState {
  if (event.type === "reset") return { status: "idle", message: null }
  if (event.type === "select") return { status: "selected", message: null }
  if (event.type === "invalid" || event.type === "fail") {
    return { status: "error", message: event.message }
  }
  if (event.type === "start") {
    if (state.status === "error") return state
    return { status: "uploading", message: "Uploading photo" }
  }
  if (state.status !== "uploading") return state
  return { status: "attached", message: null }
}

export function evidenceSatisfiesClosure(evidence: { verifiedAt: string | null }[]) {
  return evidence.some((item) => item.verifiedAt !== null)
}

export function verificationErrorMessage(error: unknown) {
  if (error instanceof Error && error.message.trim()) {
    const message = error.message.trim()
    if (/open verification already exists/i.test(message)) {
      return "An open verification already exists for this godown. Open it and close it before starting another."
    }
    if (/quarantine locations cannot be used for ordinary stock posting/i.test(message)) {
      return "This godown includes a quarantine crate. Refresh the page and start the count again. The snapshot records the physical count and does not post that stock."
    }
    if (/stock_verification_lines_status_check/i.test(message)) {
      return "The recount could not be saved. Refresh the page and save the recount again."
    }
    return message
  }
  return "The verification could not be saved."
}

/**
 * One line for the list banner. Listing every authorized godown repeats the same
 * sentence dozens of times on fixture-heavy local databases.
 */
export function missingVerificationNotice(
  indicators: { missing_today: boolean; last_verification_date: string | null }[],
): string | null {
  const missing = indicators.filter((item) => item.missing_today)
  if (missing.length === 0) return null
  const noneClosed = missing.filter((item) => !item.last_verification_date).length
  const subject =
    missing.length === 1
      ? "1 authorized godown has no verification for today."
      : `${missing.length} authorized godowns have no verification for today.`
  const closedNote =
    noneClosed === 0
      ? ""
      : noneClosed === missing.length
        ? " No closed verification is on record."
        : ` ${noneClosed} have no closed verification on record.`
  return `${subject}${closedNote} Receiving and transfers remain available.`
}

/** Correction Ready requires a closed variance count plus an approved adjustment request. */
export function correctionReady(input: {
  closureResult: ClosureResult | null
  adjustmentStatus: string | null
}) {
  if (input.closureResult !== "variance_recorded" && input.closureResult !== "correction_requested") {
    return false
  }
  return input.adjustmentStatus === "approved"
}
