import { describe, expect, it } from "vitest"
import {
  clearingFromCredit,
  commissionAmount,
  commissionPayable,
  negativeCommissionOutstanding,
  pctToTarget,
  ratePctForCredit,
} from "@/lib/sales-commission/rules"

describe("sales commission rate math", () => {
  const plan = {
    targetAmount: 15_000,
    baseRatePct: 10,
    revisedRatePct: 15,
  }

  it("uses a product base rate while that product progress is below its target", () => {
    expect(
      ratePctForCredit({
        progressBefore: 0,
        ...plan,
      }),
    ).toBe(10)
    expect(
      ratePctForCredit({
        progressBefore: 14_999,
        ...plan,
      }),
    ).toBe(10)
  })

  it("keeps base rate for the crossing credit (progress still below target before it)", () => {
    // 14_000 + 2_000 crosses 15_000; rate chosen from progressBefore.
    expect(
      ratePctForCredit({
        progressBefore: 14_000,
        ...plan,
      }),
    ).toBe(10)
    expect(commissionAmount(2_000, 10)).toBe(200)
  })

  it("uses revised rate once progress is at or above target", () => {
    expect(
      ratePctForCredit({
        progressBefore: 15_000,
        ...plan,
      }),
    ).toBe(15)
    expect(
      ratePctForCredit({
        progressBefore: 20_000,
        ...plan,
      }),
    ).toBe(15)
    expect(commissionAmount(1_000, 15)).toBe(150)
  })

  it("rounds commission to two decimal places", () => {
    expect(commissionAmount(123.45, 10)).toBe(12.35)
  })

  it("computes percent to target", () => {
    expect(pctToTarget(7_500, 15_000)).toBe(50)
    expect(pctToTarget(0, 15_000)).toBe(0)
    expect(pctToTarget(15_000, 0)).toBe(0)
  })

  it("tracks outstanding negative commission after clearings", () => {
    expect(negativeCommissionOutstanding(40, 0)).toBe(40)
    expect(negativeCommissionOutstanding(40, 30)).toBe(10)
    expect(negativeCommissionOutstanding(40, 50)).toBe(0)
  })

  it("computes payable as earned minus clawbacks", () => {
    expect(commissionPayable(100, 40)).toBe(60)
    expect(commissionPayable(30, 40)).toBe(0)
    expect(commissionPayable(130, 40)).toBe(90)
  })

  it("clears new credits against outstanding negative first", () => {
    expect(clearingFromCredit(30, 40)).toEqual({
      cleared: 30,
      remainderPayable: 0,
    })
    expect(clearingFromCredit(50, 40)).toEqual({
      cleared: 40,
      remainderPayable: 10,
    })
  })
})
