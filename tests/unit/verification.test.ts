import { describe, expect, it } from "vitest"
import { navigationItems } from "@/app/navigation"
import {
  canCloseVerification,
  countStatus,
  evidenceSatisfiesClosure,
  finalVariance,
  parseCaseCount,
  parsePhysicalCount,
  photoUploadTransition,
  reconciledExpected,
  recountRequired,
  sameIdSet,
  scopeSelectionReady,
  startVerificationIssues,
  suggestedClosureResult,
  verificationActions,
  missingVerificationNotice,
  openVerificationForGodown,
  completionPercent,
  finalConfirmedCases,
  adjustmentQuantity,
  correctionReady,
  verificationErrorMessage,
} from "@/lib/verification/rules"

describe("verification rules", () => {
  it("accepts a whole-case count, including zero", () => {
    expect(parseCaseCount("0")).toEqual({ ok: true, cases: 0 })
    expect(parseCaseCount("12")).toEqual({ ok: true, cases: 12 })
  })

  it("rejects blank, decimal, and negative counts", () => {
    expect(parseCaseCount("").ok).toBe(false)
    expect(parseCaseCount("1.5").ok).toBe(false)
    expect(parseCaseCount("-1").ok).toBe(false)
    expect(parseCaseCount("12 ").ok).toBe(true)
  })

  it("posts cases plus pieces only when pieces fill whole cases", () => {
    expect(
      parsePhysicalCount({ casesText: "2", piecesText: "", unitsPerCase: 24 }),
    ).toEqual({ ok: true, cases: 2 })
    expect(
      parsePhysicalCount({ casesText: "1", piecesText: "24", unitsPerCase: 24 }),
    ).toEqual({ ok: true, cases: 2 })
    expect(
      parsePhysicalCount({ casesText: "", piecesText: "48", unitsPerCase: 24 }),
    ).toEqual({ ok: true, cases: 2 })
    expect(
      parsePhysicalCount({ casesText: "2", piecesText: "5", unitsPerCase: 24 }).ok,
    ).toBe(false)
    expect(
      parsePhysicalCount({ casesText: "1", piecesText: "2", unitsPerCase: null }).ok,
    ).toBe(false)
    expect(parsePhysicalCount({ casesText: "", piecesText: "", unitsPerCase: 24 }).ok).toBe(
      false,
    )
  })

  it("describes count status without treating a missing count as zero", () => {
    expect(
      countStatus({ countedCases: null, recountCases: null, recountRequested: false }),
    ).toBe("uncounted")
    expect(
      countStatus({ countedCases: 0, recountCases: null, recountRequested: false }),
    ).toBe("counted")
    expect(
      countStatus({ countedCases: 4, recountCases: null, recountRequested: true }),
    ).toBe("recount requested")
    expect(
      countStatus({ countedCases: 4, recountCases: 5, recountRequested: false }),
    ).toBe("recounted")
  })

  it("keeps snapshot expected separate from reconciled variance", () => {
    expect(reconciledExpected(8, -3)).toBe(5)
    expect(finalVariance(4, 5)).toBe(-1)
    expect(finalVariance(null, 5)).toBeNull()
    expect(finalVariance(5, reconciledExpected(5, 0))).toBe(0)
  })

  it("explains a recount save that the line status check rejected", () => {
    expect(
      verificationErrorMessage(
        new Error(
          'new row for relation "stock_verification_lines" violates check constraint "stock_verification_lines_status_check"',
        ),
      ),
    ).toBe("The recount could not be saved. Refresh the page and save the recount again.")
  })

  it("requires a recount only for an unresolved variance", () => {
    expect(recountRequired(-1, null)).toBe(true)
    expect(recountRequired(2, 4)).toBe(false)
    expect(recountRequired(0, null)).toBe(false)
    expect(recountRequired(null, null)).toBe(false)
  })

  it("limits actions by permission and status", () => {
    const keeper = verificationActions({
      canVerify: false,
      canCount: true,
      canStart: true,
      canSubmit: true,
      canReport: false,
      status: "counting",
    })
    expect(keeper.canStart).toBe(true)
    expect(keeper.canSaveCount).toBe(true)
    expect(keeper.canSubmit).toBe(true)
    expect(keeper.canClose).toBe(false)
    expect(keeper.readOnly).toBe(false)

    const admin = verificationActions({
      canVerify: false,
      canCount: false,
      canStart: false,
      canSubmit: false,
      canReport: false,
      status: "review",
    })
    expect(admin.readOnly).toBe(true)
    expect(admin.canReview).toBe(false)
    expect(admin.canUpload).toBe(false)

    const manager = verificationActions({
      canVerify: true,
      canCount: false,
      canStart: true,
      canSubmit: true,
      canReport: true,
      status: "submitted",
    })
    expect(manager.canReport).toBe(true)
    expect(manager.canRequestRecount).toBe(true)
    expect(manager.canReturn).toBe(true)
    expect(manager.canClose).toBe(true)
    expect(manager.canSubmit).toBe(false)

    // Store Keeper counting: skip submit, close directly after photo + counts.
    const managerCounting = verificationActions({
      canVerify: true,
      canCount: false,
      canStart: true,
      canSubmit: true,
      canReport: true,
      status: "counting",
    })
    expect(managerCounting.canSubmit).toBe(false)
    expect(managerCounting.canClose).toBe(true)
    expect(managerCounting.canUpload).toBe(true)
    expect(managerCounting.canReturn).toBe(false)
  })

  it("blocks closure until the server blockers are clear", () => {
    expect(
      canCloseVerification({
        canVerify: true,
        status: "review",
        blockers: ["photo evidence is required"],
      }),
    ).toBe(false)
    expect(
      canCloseVerification({
        canVerify: true,
        status: "counting",
        blockers: [],
      }),
    ).toBe(true)
    expect(
      canCloseVerification({
        canVerify: false,
        status: "review",
        blockers: [],
      }),
    ).toBe(false)
    expect(
      canCloseVerification({
        canVerify: true,
        status: "review",
        blockers: [],
      }),
    ).toBe(true)
  })

  it("blocks closure while lines are ticked for recount", () => {
    // Ticked-but-not-returned lines must keep Close disabled.
    expect(
      canCloseVerification({
        canVerify: true,
        status: "submitted",
        blockers: [],
        recountLineCount: 1,
      }),
    ).toBe(false)
    // Unticking every line re-enables Close.
    expect(
      canCloseVerification({
        canVerify: true,
        status: "submitted",
        blockers: [],
        recountLineCount: 0,
      }),
    ).toBe(true)
  })

  it("suggests a closure result from the remaining variance", () => {
    expect(suggestedClosureResult(0)).toBe("matched")
    expect(suggestedClosureResult(1)).toBe("variance_recorded")
  })

  it("validates the start form and scope selection", () => {
    expect(
      startVerificationIssues({
        godownId: "",
        businessDate: "today",
        zoneIds: [],
        crateIds: [],
      }),
    ).toEqual([
      "Select a godown.",
      "Enter a business date.",
      "This godown has no active zones.",
      "This godown has no active crates.",
    ])
    expect(
      scopeSelectionReady({
        zoneIds: ["zone-a", "zone-b"],
        crateIds: ["crate-a"],
        crates: [
          { id: "crate-a", zone_id: "zone-a" },
          { id: "crate-b", zone_id: "zone-b" },
        ],
      }),
    ).toBe(false)
    expect(
      scopeSelectionReady({
        zoneIds: ["zone-a"],
        crateIds: ["crate-a"],
        crates: [{ id: "crate-a", zone_id: "zone-a" }],
      }),
    ).toBe(true)
  })

  it("tracks photo upload state and ignores an unfinalized photo", () => {
    const selected = photoUploadTransition({ status: "idle", message: null }, { type: "select" })
    const uploading = photoUploadTransition(selected, { type: "start" })
    const failed = photoUploadTransition(uploading, { type: "fail", message: "photo content could not be verified" })
    expect(uploading.status).toBe("uploading")
    expect(failed).toEqual({
      status: "error",
      message: "photo content could not be verified",
    })
    expect(evidenceSatisfiesClosure([{ verifiedAt: null }])).toBe(false)
    expect(evidenceSatisfiesClosure([{ verifiedAt: "2026-10-15T00:00:00Z" }])).toBe(true)
  })

  it("matches movement ids without depending on order", () => {
    expect(sameIdSet(["b", "a"], ["a", "b"])).toBe(true)
    expect(sameIdSet(["a"], ["a", "b"])).toBe(false)
  })

  it("returns the database message for an API error", () => {
    expect(verificationErrorMessage(new Error("recount is required"))).toBe("recount is required")
    expect(verificationErrorMessage("no")).toBe("The verification could not be saved.")
    expect(
      verificationErrorMessage(new Error("an open verification already exists for this godown")),
    ).toMatch(/Open it and close it/i)
    expect(
      verificationErrorMessage(
        new Error("quarantine locations cannot be used for ordinary stock posting"),
      ),
    ).toMatch(/does not post that stock/i)
  })

  it("finds the open verification id for a selected godown", () => {
    expect(
      openVerificationForGodown(
        [
          { godown_id: "g1", open_verification_id: "v-open" },
          { godown_id: "g2", open_verification_id: null },
        ],
        "g1",
      ),
    ).toBe("v-open")
    expect(
      openVerificationForGodown([{ godown_id: "g1", open_verification_id: "v-open" }], "g2"),
    ).toBeNull()
  })

  it("collapses missing-today indicators into one banner", () => {
    expect(missingVerificationNotice([])).toBeNull()
    expect(
      missingVerificationNotice([
        { missing_today: true, last_verification_date: null },
        { missing_today: true, last_verification_date: null },
        { missing_today: false, last_verification_date: "2026-10-28" },
      ]),
    ).toBe(
      "2 authorized godowns have no verification for today. No closed verification is on record. Receiving and transfers remain available.",
    )
  })

  it("shows verification to counting, start/submit, and monitoring roles", () => {
    expect(navigationItems.find((item) => item.to === "/stock-verification")?.anyPermissions).toEqual([
      "stock.verify",
      "stock.count_assist",
      "stock.count.start",
      "stock.count.submit",
      "operations.monitor",
    ])
  })

  it("applies workbook final-confirmed and adjustment quantity rules", () => {
    expect(
      finalConfirmedCases({ expectedCases: 50, countedCases: 50, recountCases: null }),
    ).toBe(50)
    expect(
      finalConfirmedCases({ expectedCases: 50, countedCases: 48, recountCases: 48 }),
    ).toBe(48)
    expect(
      finalConfirmedCases({ expectedCases: 48, countedCases: 47, recountCases: 48 }),
    ).toBe(48)
    expect(adjustmentQuantity({ expectedCases: 50, finalConfirmed: 48 })).toBe(-2)
    expect(adjustmentQuantity({ expectedCases: 10, finalConfirmed: 11 })).toBe(1)
    expect(completionPercent(2, 3)).toBe(67)
    expect(
      correctionReady({ closureResult: "correction_requested", adjustmentStatus: "approved" }),
    ).toBe(true)
    expect(correctionReady({ closureResult: "matched", adjustmentStatus: "approved" })).toBe(false)
  })
})
