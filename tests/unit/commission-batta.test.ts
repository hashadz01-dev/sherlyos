import { describe, expect, it } from "vitest"
import migration from "../../supabase/migrations/20261217160000_commission_batta.sql?raw"
import autoSync from "../../supabase/migrations/20261217190000_commission_batta_auto_sync.sql?raw"
import otAlias from "../../supabase/migrations/20261217191000_commission_batta_ot_alias.sql?raw"
import monthPage from "../../src/features/commission-batta/CommissionBattaPage.tsx?raw"
import withoutBatta from "../../supabase/migrations/20261217200000_commission_without_batta.sql?raw"
import battaTabs from "../../supabase/migrations/20261222183000_commission_batta_tabs.sql?raw"
import battaShopRule from "../../supabase/migrations/20261222184000_commission_batta_shop_rule.sql?raw"
import battaTargetShop from "../../supabase/migrations/20261222185000_commission_batta_target_shop.sql?raw"
import battaRebuild from "../../supabase/migrations/20261222190000_commission_batta_rebuild.sql?raw"
import detailNegative from "../../supabase/migrations/20261217210000_commission_detail_and_negative.sql?raw"
import popupLinks from "../../supabase/migrations/20261217220000_commission_popup_links.sql?raw"
import autoPayroll from "../../supabase/migrations/20261219174000_commission_auto_payroll.sql?raw"
import {
  formatCommissionEntryType,
  formatCommissionMonth,
  overtimeHours,
  splitDeliveryPool,
} from "@/lib/commission-batta/rules"
import { computePayLine } from "@/lib/payroll/rules"
import { navigationGroups, navigationItems } from "@/app/navigation"

describe("Commission and batta rules", () => {
  it("splits a delivery pool and gives the last crew member the remainder", () => {
    expect(splitDeliveryPool(310, 3)).toEqual([103.33, 103.33, 103.34])
  })

  it("starts overtime after the shift end plus the unpaid grace", () => {
    // 18:45 punch, shift ends 17:30, grace 30 minutes → OT from 18:00.
    expect(
      overtimeHours({
        lastPunchMinutes: 18 * 60 + 45,
        shiftEndMinutes: 17 * 60 + 30,
        graceMinutes: 30,
      }),
    ).toBe(0.75)
    expect(
      overtimeHours({
        lastPunchMinutes: 17 * 60 + 50,
        shiftEndMinutes: 17 * 60 + 30,
        graceMinutes: 30,
      }),
    ).toBe(0)
  })

  it("names each commission head", () => {
    expect(formatCommissionEntryType("collection")).toBe("Collection commission")
    expect(formatCommissionEntryType("batta")).toBe("Batta")
    expect(formatCommissionEntryType("negative")).toBe("Negative commission")
    expect(formatCommissionMonth("2026-12")).toBe("December 2026")
  })
})

describe("Commission and batta migration", () => {
  it("seeds the agreed starting rates and keeps extra batta off salary", () => {
    expect(migration).toContain("0.6")
    expect(migration).toContain("batta_long_helper numeric(14, 2) not null default 525")
    expect(migration).toContain("batta_short_helper numeric(14, 2) not null default 325")
    expect(migration).toContain("commission_extra_batta")
    expect(migration).toContain("is_immigrant_worker")
    expect(migration).toContain("attendance_daily_summary")
    expect(migration).toContain("commission_batta_apply_payroll")
  })

  it("rebuilds the month from operations when the screen opens", () => {
    expect(autoSync).toContain("commission_batta_sync_month")
    expect(autoSync).toContain("perform app_private.commission_batta_sync_month(p_year_month)")
    expect(otAlias).toContain("exempt_dispatch")
    expect(monthPage).not.toContain("Recalculate")
    expect(monthPage).not.toContain("Apply to payroll")
    expect(autoPayroll).toContain("commission_batta_write_payroll")
    expect(autoPayroll).toContain("perform app_private.commission_batta_write_payroll(p_year_month)")
  })

  it("keeps a constant audit table and opens batta on its own tab", () => {
    expect(monthPage).toContain(">Audit<")
    expect(monthPage).toContain("Amounts for")
    expect(monthPage.indexOf(">Audit<")).toBeGreaterThan(monthPage.indexOf('label="Payable"'))
    expect(monthPage).toContain('aria-label="Commission and batta"')
    expect(monthPage).toContain('"Commission"')
    expect(monthPage).toContain('"Batta"')
    expect(monthPage).toContain('label="Batta"')
    expect(monthPage).not.toContain("Extra batta")
    expect(withoutBatta).toContain("entry_type <> 'batta'")
    expect(battaTabs).toContain("commission_batta_sync_batta")
    expect(battaTabs).toContain("'batta'")
    expect(battaShopRule).toContain("shop_rule_row")
    expect(battaTargetShop).toContain("target_shop")
    expect(battaRebuild).toContain("entry_type = 'batta'")
  })

  it("shows sale detail and clears cancelled commission before payroll", () => {
    expect(detailNegative).toContain("sales_commission_clearings")
    expect(detailNegative).toContain("'negative'")
    expect(detailNegative).toContain("source_amount")
    expect(monthPage).toContain("Negative")
    expect(monthPage).toContain("AppModal")
    expect(monthPage).toContain('["Date", "Time", "Hours", "Amount"]')
    expect(monthPage).toContain("<th className={thClass}>Head</th>")
    expect(popupLinks).toContain("commission_batta_enrich_month")
    expect(popupLinks).toContain("'/orders/'")
    expect(popupLinks).toContain("'/dispatch/'")
    expect(popupLinks).toContain("occurred_at")
  })
})

describe("Commission and batta navigation", () => {
  it("adds a separate sidebar group after Payroll", () => {
    expect(navigationGroups.indexOf("Commission & Batta")).toBe(
      navigationGroups.indexOf("Payroll") + 1,
    )
    expect(
      navigationItems
        .filter((item) => item.group === "Commission & Batta")
        .map((item) => item.to),
    ).toEqual(["/commission-batta", "/commission-batta/config"])
  })
})

describe("Payroll compute includes commission heads", () => {
  it("adds collection, delivery and overtime into gross", () => {
    const result = computePayLine(
      {
        basic: 10000,
        da: 0,
        hra: 0,
        travel: 0,
        food: 0,
        salesCommission: 100,
        collectionCommission: 50,
        deliveryCommission: 25,
        cleaning: 0,
        incentive: 0,
        overtime: 325,
        batta: 775,
        milkUnloading: 0,
        lop: 0,
        advanceRequest: 0,
        otherDeduction: 0,
        advanceOutstanding: 0,
        pfApplicable: false,
        esiApplicable: false,
        ptApplicable: false,
      },
      {
        pfEmployeeRate: 0.12,
        pfEmployerRate: 0.12,
        pfWageCeiling: 15000,
        esiEmployeeRate: 0.0075,
        esiEmployerRate: 0.0325,
        esiWageCeiling: 21000,
        ptAmount: 0,
        welfareAmount: 0,
        rounding: "nearest",
      },
    )
    expect(result.gross).toBe(11275)
  })
})
