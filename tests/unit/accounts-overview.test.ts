import { describe, expect, it } from "vitest"
import {
  accountsCountPhrase,
  accountsIstDay,
  accountsMoneySpent,
  accountsPeriod,
  accountsReadableAmount,
  accountsSpendTotal,
  casesHeldBackDetail,
  ageingGroupsAddUp,
  allocateShopAgeing,
  billAmountOrMissing,
  accountsBillStepAmountDisplay,
  overviewPageKind,
  overviewTopBarTitle,
  parseOverviewView,
  pettyCashTargetLine,
  previousAccountsPeriod,
  purchaseOrdersFromEmailLabel,
  showAccountsOwnerSwitch,
  stockBuyDecision,
  unfinishedBillStep,
} from "@/lib/reports/accounts-overview"

function canFrom(permissions: string[]) {
  return (permission: string) => permissions.includes(permission)
}

describe("accounts overview helpers", () => {
  it("keeps 1:00 AM IST on that IST day", () => {
    // 2026-12-30 19:30 UTC is 2026-12-31 01:00 IST.
    expect(accountsIstDay(new Date("2026-12-30T19:30:00.000Z"))).toBe("2026-12-31")
  })

  it("builds the previous period of equal length", () => {
    const period = accountsPeriod("30", "2026-12-31")
    expect(period.from).toBe("2026-12-02")
    expect(period.to).toBe("2026-12-31")
    expect(previousAccountsPeriod(period)).toEqual({ from: "2026-11-02", to: "2026-12-01" })
  })

  it("adds ageing groups up to yet to collect, including a part payment and an opening balance", () => {
    const groups = allocateShopAgeing(
      7500,
      [
        { deliveredOn: "2026-12-28", amount: 4000 },
        { deliveredOn: "2026-12-10", amount: 3000 },
      ],
      "2026-12-31",
    )
    // Newest delivery keeps 4,000. A part payment leaves 3,000 on the 10 Dec
    // delivery, and 500 of an opening balance has no delivery date.
    expect(groups.days_0_7).toBe(4000)
    expect(groups.days_16_30).toBe(3000)
    expect(groups.no_delivery_date).toBe(500)
    expect(ageingGroupsAddUp(groups, 7500)).toBe(true)
  })

  it("does not list a shop that paid in full", () => {
    const groups = allocateShopAgeing(0, [{ deliveredOn: "2026-12-20", amount: 5000 }], "2026-12-31")
    expect(groups.days_0_7 + groups.days_8_15 + groups.no_delivery_date).toBe(0)
  })

  it("gives each unfinished dispatch exactly one step", () => {
    expect(
      unfinishedBillStep({ openStatus: null, tallyReady: true, hasTally: false }),
    ).toBe("not_prepared")
    expect(
      unfinishedBillStep({ openStatus: "draft", tallyReady: true, hasTally: false }),
    ).toBe("not_submitted")
    expect(
      unfinishedBillStep({ openStatus: "submitted", tallyReady: true, hasTally: false }),
    ).toBe("to_review")
    expect(
      unfinishedBillStep({ openStatus: "reviewed", tallyReady: true, hasTally: false }),
    ).toBe("tally_number")
    expect(
      unfinishedBillStep({ openStatus: "reviewed", tallyReady: true, hasTally: true }),
    ).toBeNull()
  })

  it("returns a cancelled bill to Not prepared", () => {
    expect(
      unfinishedBillStep({ openStatus: "cancelled", tallyReady: true, hasTally: false }),
    ).toBe("not_prepared")
  })

  it("does not count a reviewed bill as unfinished when Tally is not set up", () => {
    expect(
      unfinishedBillStep({ openStatus: "reviewed", tallyReady: false, hasTally: false }),
    ).toBeNull()
  })

  it("does not treat a missing price as zero", () => {
    expect(billAmountOrMissing(null)).toBeNull()
    expect(billAmountOrMissing(undefined)).toBeNull()
    expect(billAmountOrMissing(0)).toBe(0)
  })

  it("buys when stock covers exactly 9 days", () => {
    const decision = stockBuyDecision({
      freeCases: 6,
      onOrderCases: 3,
      soldPerDay: 1,
      deliveryCount: 4,
    })
    expect(decision.shouldBuy).toBe(true)
    expect(decision.buyCases).toBe(10)
  })

  it("chooses the Accounts page, owner Overview, or operations page", () => {
    expect(overviewPageKind(canFrom(["orders.verify", "reports.read"]))).toBe("accounts")
    expect(overviewPageKind(canFrom(["reports.read", "employees.manage"]))).toBe("owner")
    expect(overviewPageKind(canFrom(["stock.read", "operations.monitor"]))).toBe("operations")
    expect(
      showAccountsOwnerSwitch(canFrom(["orders.verify", "employees.manage", "reports.read"])),
    ).toBe(true)
    expect(parseOverviewView("owner", canFrom(["orders.verify", "employees.manage"]))).toBe("owner")
    expect(parseOverviewView("owner", canFrom(["orders.verify"]))).toBe("accounts")
  })

  it("shows Amount not known when no delivery in a step has an amount", () => {
    expect(
      accountsBillStepAmountDisplay({
        count: 3,
        amount: null,
        without_amount: 3,
        no_price: 0,
      }),
    ).toEqual({ amountText: "Amount not known", notes: [] })
  })

  it("keeps a partial bill total and names the deliveries without an amount", () => {
    expect(
      accountsBillStepAmountDisplay({
        count: 3,
        amount: 1200,
        without_amount: 1,
        no_price: 0,
      }),
    ).toEqual({ amountText: "₹1,200", notes: ["1 without an amount"] })
  })

  it("uses the singular for one held case and one shop", () => {
    expect(casesHeldBackDetail(1)).toBe("1 case is held back from sale")
    expect(casesHeldBackDetail(0)).toBe("0 cases are held back from sale")
    expect(casesHeldBackDetail(3)).toBe("3 cases are held back from sale")
    expect(accountsCountPhrase(1, "shop", "shops")).toBe("1 shop")
    expect(accountsCountPhrase(2, "shop", "shops")).toBe("2 shops")
    expect(accountsCountPhrase(1, "delivery", "deliveries")).toBe("1 delivery")
    expect(accountsCountPhrase(1, "case", "cases")).toBe("1 case")
  })

  it("uses the singular purchase-order label when one order is waiting", () => {
    expect(purchaseOrdersFromEmailLabel(1)).toBe("Purchase order from email")
    expect(purchaseOrdersFromEmailLabel(2)).toBe("Purchase orders from email")
  })

  it("names the petty-cash target in rupees", () => {
    expect(pettyCashTargetLine(25000, 25000)).toBe("At the ₹25,000 target")
  })

  it("leaves calculated commission out of Money spent", () => {
    const spent = accountsMoneySpent({
      pettyExpenses: 1500,
      recurringPayments: 0,
      pettyRequired: true,
      recurringRequired: true,
      commission: 48109.88,
    })
    expect(spent).toBe(1500)
  })

  it("keeps Money spent equal to Where money went", () => {
    const spent = accountsMoneySpent({
      pettyExpenses: 1500,
      recurringPayments: 0,
      pettyRequired: true,
      recurringRequired: true,
    })
    expect(spent).toBe(accountsSpendTotal([{ amount: 1500 }]))
  })

  it("does not turn an unreadable value into zero", () => {
    expect(
      accountsMoneySpent({
        pettyExpenses: null,
        recurringPayments: 0,
        pettyRequired: true,
        recurringRequired: true,
      }),
    ).toBeNull()
    expect(accountsReadableAmount(null)).toBeNull()
    expect(accountsReadableAmount(undefined)).toBeNull()
    expect(accountsReadableAmount(0)).toBe(0)
  })

  it("titles the top bar Accounts or Overview on the shared home path", () => {
    expect(overviewTopBarTitle("/", null, canFrom(["orders.verify"]))).toBe("Accounts")
    expect(overviewTopBarTitle("/", null, canFrom(["reports.read"]))).toBe("Overview")
    expect(overviewTopBarTitle("/", null, canFrom(["stock.read"]))).toBeNull()
    expect(overviewTopBarTitle("/collections", null, canFrom(["orders.verify"]))).toBeNull()
  })
})
