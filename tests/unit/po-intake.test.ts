import { describe, expect, it } from "vitest"
import { casesFromPoLine, matchPurchaseOrder } from "../../supabase/functions/_shared/po-match"
import { normalizePoExtract, SHERLYS_GSTIN } from "../../supabase/functions/_shared/po-schema"
import { canExtractAttachment, poStatusLabel } from "../../src/lib/po-intake/rules"

const catalog = {
  products: [
    {
      id: "p-dust-250",
      sku: "AVT-PREM-DUST-250G",
      name: "AVT Premium Tea Dust 250g",
      billed_units_per_case: 20,
    },
    {
      id: "p-gold-250",
      sku: "AVT-GOLD-250G",
      name: "AVT Gold Cup 250g",
      billed_units_per_case: 24,
    },
  ],
  shops: [
    {
      id: "s-more",
      name: "More Retail",
      email: "po@moreretail.example",
      gstin: "32AAAAA0000A1Z5",
    },
  ],
  buyer_aliases: [],
  item_aliases: [
    { buyer_key: "32AAAAA0000A1Z5", buyer_item_code: "MR-100", product_id: "p-dust-250" },
  ],
}

describe("normalizePoExtract", () => {
  it("keeps printed buyer codes and drops empty lines", () => {
    const extract = normalizePoExtract({
      is_purchase_order: true,
      legibility: "good",
      buyer_gstin: " 32aaaaa0000a1z5 ",
      lines: [
        { line_no: 1, description: "AVT Premium Tea Dust 250g", quantity: "40", uom_raw: "EA" },
        { description: "   " },
      ],
    })
    expect(extract.buyer_gstin).toBe("32AAAAA0000A1Z5")
    expect(extract.lines).toHaveLength(1)
    expect(extract.lines[0]?.quantity).toBe(40)
  })
})

describe("casesFromPoLine", () => {
  const product = catalog.products[0]!

  it("treats CAR quantities as cases", () => {
    expect(
      casesFromPoLine(
        {
          line_no: 1,
          buyer_item_code: null,
          ean: null,
          hsn: null,
          description: "Tea",
          quantity: 3,
          uom_raw: "CAR",
          units_per_pack: null,
          rate: null,
          amount: null,
        },
        product,
      ),
    ).toBe(3)
  })

  it("converts pieces only when they divide into whole cases", () => {
    expect(
      casesFromPoLine(
        {
          line_no: 1,
          buyer_item_code: null,
          ean: null,
          hsn: null,
          description: "Tea",
          quantity: 40,
          uom_raw: "EA",
          units_per_pack: null,
          rate: null,
          amount: null,
        },
        product,
      ),
    ).toBe(2)
    expect(
      casesFromPoLine(
        {
          line_no: 1,
          buyer_item_code: null,
          ean: null,
          hsn: null,
          description: "Tea",
          quantity: 25,
          uom_raw: "EA",
          units_per_pack: null,
          rate: null,
          amount: null,
        },
        product,
      ),
    ).toBeNull()
  })
})

describe("matchPurchaseOrder", () => {
  it("matches the shop by GSTIN and the line by buyer item alias", () => {
    const extract = normalizePoExtract({
      is_purchase_order: true,
      legibility: "good",
      buyer_name: "More Retail Pvt Ltd",
      buyer_gstin: "32AAAAA0000A1Z5",
      supplier_gstin: SHERLYS_GSTIN,
      lines: [
        {
          line_no: 1,
          buyer_item_code: "MR-100",
          description: "Buyer tea dust",
          quantity: 2,
          uom_raw: "CAR",
        },
      ],
    })
    const matched = matchPurchaseOrder(extract, catalog, null)
    expect(matched.shop_id).toBe("s-more")
    expect(matched.shop_match_method).toBe("gstin")
    expect(matched.lines[0]?.product_id).toBe("p-dust-250")
    expect(matched.lines[0]?.requested_cases).toBe(2)
    expect(matched.flags.filter((flag) => flag.severity === "blocking")).toEqual([])
  })

  it("blocks a PO whose supplier GSTIN is not Sherlys", () => {
    const extract = normalizePoExtract({
      is_purchase_order: true,
      legibility: "good",
      buyer_name: "More Retail",
      supplier_gstin: "29BBBBB0000B1Z5",
      lines: [{ line_no: 1, description: "Unknown item", quantity: 1, uom_raw: "CAR" }],
    })
    const matched = matchPurchaseOrder(extract, catalog, "po@moreretail.example")
    expect(matched.flags.map((flag) => flag.rule_code)).toEqual(
      expect.arrayContaining(["supplier_gstin", "product_unmatched"]),
    )
  })
})

describe("PO intake labels", () => {
  it("accepts PDF and photo attachments only", () => {
    expect(canExtractAttachment("application/pdf", "po.pdf")).toBe(true)
    expect(canExtractAttachment("image/jpeg", "scan.jpg")).toBe(true)
    expect(canExtractAttachment("application/vnd.ms-excel", "po.xls")).toBe(false)
  })

  it("labels review status for the inbox button", () => {
    expect(poStatusLabel("extracted")).toBe("Needs review")
    expect(poStatusLabel("converted")).toBe("Converted")
  })
})
