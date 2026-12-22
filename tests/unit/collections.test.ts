import { describe, expect, it } from "vitest"
import { findNavigationItem, navigationItems } from "@/app/navigation"
import {
  COLLECTION_PAGE_SIZE,
  collectionNavPermissions,
  collectionNeedsUpiCode,
  collectionViewLabel,
  formatCollectionMoney,
  shopMatchesCollectionView,
  tabStatusLabel,
} from "@/lib/collections/rules"
import { paginateRows } from "@/lib/orders/verification"
import { visibleNavigationItems } from "@/lib/access/navigation-visibility"
import { hasNavPreload } from "@/lib/routing/preload-nav"

describe("shop collection module", () => {
  it("adds Collection to the operations sidebar for collection permissions", () => {
    const item = navigationItems.find((entry) => entry.to === "/collections")
    expect(item?.label).toBe("Collection")
    expect(item?.anyPermissions).toEqual([...collectionNavPermissions])
    expect(hasNavPreload("/collections")).toBe(true)
    expect(findNavigationItem("/collections/shop-1")?.label).toBe("Collection")
  })

  it("shows Collection for salesperson, accounts, and admin grants", () => {
    const salesperson = visibleNavigationItems(navigationItems, (permission) =>
      ["orders.capture", "collections.read", "collections.record"].includes(permission),
    )
    const accounts = visibleNavigationItems(navigationItems, (permission) =>
      ["collections.read", "collections.record"].includes(permission),
    )
    const admin = visibleNavigationItems(navigationItems, (permission) =>
      permission === "collections.read",
    )
    expect(salesperson.some((item) => item.to === "/collections")).toBe(true)
    expect(accounts.some((item) => item.to === "/collections")).toBe(true)
    expect(admin.some((item) => item.to === "/collections")).toBe(true)
  })

  it("does not treat a missing delivered amount as zero rupees", () => {
    expect(formatCollectionMoney(null, false)).toBe("—")
    expect(formatCollectionMoney(1200, true)).toContain("1,200")
  })

  it("labels an open tab and a cleared tab", () => {
    expect(collectionViewLabel("due")).toBe("Yet to collect")
    expect(collectionViewLabel("collected")).toBe("Collected")
    expect(tabStatusLabel(250, false)).toBe("Yet to collect")
    expect(tabStatusLabel(0, true)).toBe("Tab cleared")
  })

  it("keeps a cleared shop on the collected view and off the due view", () => {
    const cleared = { collected_amount: 3600, yet_to_collect: 0, tab_cleared: true }
    expect(shopMatchesCollectionView("due", cleared)).toBe(false)
    expect(shopMatchesCollectionView("collected", cleared)).toBe(true)
    expect(shopMatchesCollectionView("all", cleared)).toBe(true)
  })

  it("asks for a UPI transfer code only when the method is UPI", () => {
    expect(collectionNeedsUpiCode("upi")).toBe(true)
    expect(collectionNeedsUpiCode("cash")).toBe(false)
    expect(collectionNeedsUpiCode("bank")).toBe(false)
  })

  it("pages collection tables at ten rows", () => {
    expect(COLLECTION_PAGE_SIZE).toBe(10)
    const rows = Array.from({ length: 23 }, (_, index) => index + 1)
    expect(paginateRows(rows, 1, COLLECTION_PAGE_SIZE).rows).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ])
    expect(paginateRows(rows, 3, COLLECTION_PAGE_SIZE).rows).toEqual([21, 22, 23])
  })
})
