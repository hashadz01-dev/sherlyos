import { describe, expect, it } from "vitest"
import { casesFromPoLine, matchPurchaseOrder } from "../../supabase/functions/_shared/po-match"
import { normalizePoExtract, SHERLYS_GSTIN } from "../../supabase/functions/_shared/po-schema"
import { extractPurchaseOrderFromText } from "../../supabase/functions/_shared/po-text"
import { canExtractAttachment, poExtractErrorMessage, poStatusLabel } from "../../src/lib/po-intake/rules"
import { looksLikePurchaseOrderMail } from "../../src/lib/po-intake/classify"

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

describe("extractPurchaseOrderFromText", () => {
  it("reads PO number, buyer, and a product line from document text", () => {
    const extract = extractPurchaseOrderFromText(
      [
        "Purchase Order",
        "PO No: PO-1042",
        "Buyer: More Retail",
        "GSTIN: 32AAAAA0000A1Z5",
        "AVT Premium Tea Dust 250g 10 cases 120 1200",
        "Grand Total: 1200",
      ].join("\n"),
      { subject: "Purchase Order" },
    )
    expect(extract.is_purchase_order).toBe(true)
    expect(extract.po_number).toBe("PO-1042")
    expect(extract.buyer_name).toBe("More Retail")
    expect(extract.lines[0]?.quantity).toBe(10)
    expect(extract.grand_total).toBe(1200)
  })

  it("reads a sideways More Retail photo after OCR and ignores the WhatsApp filename date", () => {
    const extract = extractPurchaseOrderFromText(
      [
        "More Retail Private Limited",
        "PAN No: AAACP2678Q Purchase Order (Original) PO Number: 14683156 Page 1/2",
        "More GSTIN Number: 32AAACP2678Q12Z PO Date: 03-DEC-2026",
        "Delivery Date: 09-DEC-2026 TIN/GSTIN: 32ADUPTSS554F 124",
        "Expiry Date: 10-DEC-2026",
        "Nandini Goodlife Shim",
        "1 04012000 100087670 Skimmed Mik UHT I 8906036670441 83.0 73.87 EA 3840 0.0 28366.08",
        "Lit Tetra Pack",
        "Neng Ghee 500 MI SGST 2.5%",
        "2 04059020 CGST 2.5%",
        "100089956 8906036670878 460.0 3982286 EA 720 143362 2867246",
        "3 04012 Nandini Goodlife Cow",
        "000 100090074 Milk UHT 180 M1 Fino 8906036673947 16.0 14.54 EA 1080.0 0.0 15703.2",
        "Total qty : 1536",
        "Tax Amount (INR): 1433.62",
        "Grand Total (INR) 7417536",
      ].join("\n"),
      { subject: "Purchase Order", filename: "WhatsApp Image 2026-12-15 at 5.41.37 PM.jpeg" },
    )
    expect(extract.buyer_name).toBe("More Retail Private Limited")
    expect(extract.po_number).toBe("14683156")
    expect(extract.po_date).toBe("2026-12-03")
    expect(extract.delivery_date).toBe("2026-12-09")
    expect(extract.expiry_date).toBe("2026-12-10")
    expect(extract.grand_total).toBe(74175.36)
    expect(extract.lines.map((line) => line.quantity)).toEqual([384, 72, 1080])
    expect(extract.lines[0]?.description).toMatch(/Goodlife/i)
    expect(extract.lines[1]?.description).toMatch(/Ghee/i)
    expect(extract.lines[1]?.amount).toBe(28672.46)
  })

  it("does not treat sideways OCR noise as purchase lines", () => {
    const extract = extractPurchaseOrderFromText("I : SQ 2\nE | 2 = 8 HEE 2 8\n) i re} S = 7", {
      filename: "WhatsApp Image 2026-12-15 at 5.41.37 PM.jpeg",
    })
    expect(extract.lines).toHaveLength(0)
    expect(extract.po_date).toBeNull()
  })
})

describe("PO intake labels", () => {
  it("accepts PDF and photo attachments only", () => {
    expect(canExtractAttachment("application/pdf", "po.pdf")).toBe(true)
    expect(canExtractAttachment("image/jpeg", "scan.jpg")).toBe(true)
    expect(canExtractAttachment("application/vnd.ms-excel", "po.xls")).toBe(true)
    expect(canExtractAttachment("application/zip", "po.zip")).toBe(false)
  })

  it("labels review status for the inbox button", () => {
    expect(poStatusLabel("extracted")).toBe("Needs review")
    expect(poStatusLabel("converted")).toBe("Converted")
  })

  it("turns a depleted Gemini credit error into the billing step", () => {
    expect(
      poExtractErrorMessage(
        "Your prepayment credits are depleted. Please go to AI Studio to manage billing.",
      ),
    ).toContain("https://aistudio.google.com/billing")
  })
})

describe("purchase-order mail classification", () => {
  it("treats a Purchase Order subject as a purchase order, not a shop-order body check", () => {
    expect(
      looksLikePurchaseOrderMail({
        subject: "Purchase Order",
        snippet: "we need some materials pls see that I have attached",
      }),
    ).toBe(true)
  })

  it("does not treat an ordinary shop order as a purchase order", () => {
    expect(
      looksLikePurchaseOrderMail({
        subject: "Please send 10 cartons",
        snippet: "AVT Premium Tea Dust 250g",
      }),
    ).toBe(false)
  })
})
