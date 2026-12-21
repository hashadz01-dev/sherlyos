import { describe, expect, it } from "vitest"
import { navigationItems } from "@/app/navigation"
import { stockMovementLabel, stockTransactionLabel } from "@/lib/inventory/labels"
import {
  acceptedCases,
  normalizeDocumentReference,
  receiptActions,
  canEditReceiptLotAttributions,
  canEditReceiptReceivingProofs,
  receiptLineNeedsExpiryClassification,
  productsForReceivingSupplier,
  receiptTotals,
  receivingErrorMessage,
} from "@/lib/receiving/rules"
import {
  awaitingReceiptVerification,
  receiptRecordPath,
  receivingVerificationRows,
} from "@/lib/receiving/verification"
import { isNavigationPathActive } from "@/lib/access/navigation-visibility"
import { receiptFormSchema } from "@/lib/validations/receiving"

const ids = {
  godownId: "11111111-1111-4111-8111-111111111111",
  supplierId: "22222222-2222-4222-8222-222222222222",
  productId: "33333333-3333-4333-8333-333333333333",
  otherProductId: "44444444-4444-4444-8444-444444444444",
  zoneId: "55555555-5555-4555-8555-555555555555",
  crateId: "66666666-6666-4666-8666-666666666666",
  otherCrateId: "77777777-7777-4777-8777-777777777777",
}

function receipt(lines: Array<Record<string, string>>) {
  return {
    godownId: ids.godownId,
    supplierId: ids.supplierId,
    documentReference: "Inv 15",
    receivedDate: "2026-10-15",
    notes: "",
    lines: lines.map((line) => ({
      productId: ids.productId,
      zoneId: ids.zoneId,
      crateId: ids.crateId,
      documentCases: "1",
      countedCases: "1",
      damagedCases: "0",
      buyingPricePerPiece: "80.00",
      sellingPricePerPiece: "120.50",
      ...line,
    })),
  }
}

describe("receiving rules", () => {
  it("normalizes a supplier document reference", () => {
    expect(normalizeDocumentReference("  INV   15 ")).toBe("inv 15")
  })

  it("calculates accepted cases from counted and damaged cases", () => {
    expect(acceptedCases(10, 3)).toBe(7)
    expect(acceptedCases(4, 4)).toBe(0)
  })

  it("totals several receipt lines", () => {
    expect(
      receiptTotals([
        { documentCases: 8, countedCases: 6, damagedCases: 1 },
        { documentCases: 2, countedCases: 2, damagedCases: 2 },
      ]),
    ).toEqual({
      documentCases: 10,
      countedCases: 8,
      damagedCases: 3,
      acceptedCases: 5,
    })
  })

  it("limits actions to the caller's permission and the receipt status", () => {
    expect(
      receiptActions({
        status: "draft",
        isCreator: true,
        canExecute: true,
        canVerify: false,
      }).canVerify,
    ).toBe(false)
    expect(
      receiptActions({
        status: "submitted",
        isCreator: false,
        canExecute: false,
        canVerify: true,
      }).canVerify,
    ).toBe(true)
    expect(
      receiptActions({
        status: "submitted",
        isCreator: true,
        canExecute: true,
        canVerify: true,
      }).canVerify,
    ).toBe(false)
    expect(
      receiptActions({
        status: "posted",
        isCreator: true,
        canExecute: true,
        canVerify: true,
      }),
    ).toMatchObject({
      canEdit: false,
      canCancelOwn: false,
      canCancelAsManager: false,
      canVerify: false,
    })
    expect(
      receiptActions({
        status: "held",
        isCreator: true,
        canExecute: true,
        canVerify: false,
      }).canRelease,
    ).toBe(true)
  })

  it("lets only the creating Store Keeper edit draft lots and proofs", () => {
    expect(
      canEditReceiptLotAttributions({
        dualWrite: true,
        status: "draft",
        isCreator: true,
        canExecute: true,
      }),
    ).toBe(true)
    expect(
      canEditReceiptLotAttributions({
        dualWrite: true,
        status: "submitted",
        isCreator: false,
        canExecute: false,
      }),
    ).toBe(false)
    expect(canEditReceiptReceivingProofs("draft")).toBe(true)
    expect(canEditReceiptReceivingProofs("submitted")).toBe(false)
  })

  it("surfaces the database error message", () => {
    expect(receivingErrorMessage(new Error("document reference was already used"))).toBe(
      "document reference was already used",
    )
    expect(
      receivingErrorMessage(new Error("product expiry policy is unclassified")),
    ).toBe("Classify this product as expiry-controlled or non-expiring before saving lots.")
    expect(receivingErrorMessage("nope")).toBe("The receipt could not be saved.")
    expect(
      receivingErrorMessage(new Error("product does not belong to this supplier")),
    ).toBe("Choose products from the selected supplier.")
    expect(
      receivingErrorMessage(
        new Error("receipt line abc requires lot attributions totaling accepted_cases (10)"),
      ),
    ).toBe("Save lot attributions totaling accepted cases before continuing.")
  })

  it("lists only the selected supplier's products for receiving", () => {
    const catalog = [
      { id: ids.productId, supplier_id: ids.supplierId },
      { id: ids.otherProductId, supplier_id: "99999999-9999-4999-8999-999999999999" },
    ]
    expect(productsForReceivingSupplier(catalog, "")).toEqual([])
    expect(productsForReceivingSupplier(catalog, ids.supplierId).map((row) => row.id)).toEqual([
      ids.productId,
    ])
    expect(
      productsForReceivingSupplier(catalog, ids.supplierId, new Set([ids.otherProductId])),
    ).toEqual([])
  })

  it("blocks dual-write lots until an accepted line is classified", () => {
    expect(receiptLineNeedsExpiryClassification(null, 8)).toBe(true)
    expect(receiptLineNeedsExpiryClassification("expiry_controlled", 8)).toBe(false)
    expect(receiptLineNeedsExpiryClassification("non_expiring", 8)).toBe(false)
    expect(receiptLineNeedsExpiryClassification(null, 0)).toBe(false)
  })

  it("labels a posted receipt in inventory history", () => {
    expect(stockTransactionLabel("RECEIPT")).toBe("Receipt")
    expect(
      stockMovementLabel({
        transactionType: "RECEIPT",
        sourceCrateCode: null,
        destinationCrateCode: "A1",
      }),
    ).toBe("A1")
  })
})

describe("receiving form", () => {
  it("accepts several products and crates when damaged cases do not exceed the count", () => {
    const parsed = receiptFormSchema.safeParse(
      receipt([
        { documentCases: "8", countedCases: "6", damagedCases: "1" },
        {
          productId: ids.otherProductId,
          crateId: ids.otherCrateId,
          documentCases: "0",
          countedCases: "2",
          damagedCases: "2",
        },
      ]),
    )
    expect(parsed.success).toBe(true)
  })

  it("rejects a missing document, a decimal, a negative, and too much damage", () => {
    expect(
      receiptFormSchema.safeParse(receipt([{ documentCases: "1" }])).success &&
        receiptFormSchema.safeParse({
          ...receipt([{ documentCases: "1" }]),
          documentReference: "   ",
        }).success,
    ).toBe(false)
    expect(receiptFormSchema.safeParse(receipt([{ countedCases: "1.5" }])).success).toBe(false)
    expect(receiptFormSchema.safeParse(receipt([{ damagedCases: "-1" }])).success).toBe(false)
    expect(
      receiptFormSchema.safeParse(receipt([{ countedCases: "2", damagedCases: "3" }])).success,
    ).toBe(false)
  })

  it("requires positive buying and selling prices per piece with at most two decimals", () => {
    expect(receiptFormSchema.safeParse(receipt([{ buyingPricePerPiece: "" }])).success).toBe(false)
    expect(receiptFormSchema.safeParse(receipt([{ sellingPricePerPiece: "0" }])).success).toBe(false)
    expect(receiptFormSchema.safeParse(receipt([{ buyingPricePerPiece: "12.345" }])).success).toBe(
      false,
    )
    expect(
      receiptFormSchema.safeParse(
        receipt([{ buyingPricePerPiece: "80.00", sellingPricePerPiece: "99.99" }]),
      ).success,
    ).toBe(true)
  })

  it("accepts comma-grouped piece prices and stores them without commas", () => {
    const western = receiptFormSchema.safeParse(receipt([{ sellingPricePerPiece: "6,500" }]))
    expect(western.success).toBe(true)
    if (western.success) expect(western.data.lines[0]?.sellingPricePerPiece).toBe("6500")

    const indian = receiptFormSchema.safeParse(receipt([{ buyingPricePerPiece: "1,50,000.50" }]))
    expect(indian.success).toBe(true)
    if (indian.success) expect(indian.data.lines[0]?.buyingPricePerPiece).toBe("150000.50")

    const grouped = receiptFormSchema.safeParse(receipt([{ sellingPricePerPiece: "10,500.00" }]))
    expect(grouped.success).toBe(true)
    if (grouped.success) expect(grouped.data.lines[0]?.sellingPricePerPiece).toBe("10500.00")
  })
})

describe("receiving navigation", () => {
  it("shows receiving to store keepers and monitoring admins", () => {
    expect(navigationItems.find((item) => item.to === "/receiving")?.anyPermissions).toEqual([
      "receiving.execute",
      "receiving.verify",
      "operations.monitor",
    ])
  })

  it("keeps verification and details inside one Receiving window", () => {
    expect(navigationItems.find((item) => item.to === "/receiving/box")).toBeUndefined()
    expect(
      navigationItems.find((item) => item.to === "/receiving/verification"),
    ).toBeUndefined()
    expect(isNavigationPathActive("/receiving", "/receiving")).toBe(true)
    expect(
      isNavigationPathActive(
        "/receiving",
        "/receiving/96173d7e-3d94-4843-96c2-c7bb6d6eea",
      ),
    ).toBe(true)
    expect(receiptRecordPath("abc")).toBe("/receiving/abc")
  })
})

describe("receiving verification section", () => {
  it("treats submitted and held receipts as awaiting verification", () => {
    expect(
      awaitingReceiptVerification([
        { id: "1", status: "draft" } as never,
        { id: "2", status: "submitted" } as never,
        { id: "3", status: "held" } as never,
        { id: "4", status: "posted" } as never,
      ]).map((row) => row.id),
    ).toEqual(["2", "3"])
  })

  it("lists posted history in verification and keeps drafts off it", () => {
    const rows = [
      { id: "1", status: "draft" },
      { id: "2", status: "submitted" },
      { id: "3", status: "posted" },
    ] as never
    expect(receivingVerificationRows(rows, "all").map((row) => row.id)).toEqual([
      "2",
      "3",
    ])
    expect(receivingVerificationRows(rows, "posted").map((row) => row.id)).toEqual([
      "3",
    ])
  })
})
