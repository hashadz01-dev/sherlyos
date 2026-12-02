import { describe, expect, it } from "vitest"
import {
  checkOrderEmail,
  htmlToPlainText,
  type OrderCatalog,
} from "../../supabase/functions/_shared/order-match"

/** A slice of the real catalogue, including the size and pack-count traps. */
const catalog: OrderCatalog = {
  products: [
    { id: "p-dust-250", sku: "AVT-PREM-DUST-250G", name: "AVT Premium Tea Dust 250g" },
    { id: "p-dust-1kg", sku: "AVT-PREM-DUST-1KG", name: "AVT Premium Tea Dust 1kg" },
    { id: "p-gold-100", sku: "AVT-GOLD-100G", name: "AVT Gold Cup 100g" },
    { id: "p-gold-250", sku: "AVT-GOLD-250G", name: "AVT Gold Cup 250g" },
    { id: "p-green-10", sku: "AVT-GTEA-BAG-10", name: "AVT Green Tea Bags 10" },
    { id: "p-green-100", sku: "AVT-GTEA-BAG-100", name: "AVT Green Tea Bags 100" },
    { id: "p-bags-25", sku: "AVT-TEABAG-25", name: "AVT Tea Bags 25" },
    { id: "p-bags-100", sku: "AVT-TEABAG-100", name: "AVT Tea Bags 100" },
    { id: "p-ghee-100", sku: "AVT-GHEE-100ML", name: "AVT Ghee 100ml" },
  ],
  shops: [{ id: "s-raj", name: "Raj Stores", email: "raj@example.com" }],
}

const check = (text: string, extra: Partial<{ subject: string; fromAddress: string; catalog: OrderCatalog }> = {}) =>
  checkOrderEmail({
    subject: extra.subject ?? "",
    fromAddress: extra.fromAddress ?? "someone@example.com",
    text,
    catalog: extra.catalog ?? catalog,
  })

describe("checkOrderEmail", () => {
  it("says yes when a catalogue product has a quantity, and finds the shop by name", () => {
    const result = check("Hi,\nPlease send 20 cases of Premium Tea Dust 250g for Raj Stores.\nThanks")
    expect(result.isOrder).toBe(true)
    expect(result.products).toEqual([
      expect.objectContaining({ id: "p-dust-250", quantity: 20, unit: "cases" }),
    ])
    expect(result.shop).toEqual({ id: "s-raj", name: "Raj Stores", inCatalogue: true })
  })

  it("keeps sizes apart: 1kg is not 250g", () => {
    const result = check("20 cases of premium tea dust 1kg")
    expect(result.products.map((product) => product.id)).toEqual(["p-dust-1kg"])
  })

  it("accepts a size written without its unit and with other spellings", () => {
    expect(check("5 cases premium tea dust 250").products.map((p) => p.id)).toEqual(["p-dust-250"])
    expect(check("8 cases premium tea dust 250 gms").products.map((p) => p.id)).toEqual(["p-dust-250"])
    expect(check("2 cases premium tea dust 1000g").products.map((p) => p.id)).toEqual(["p-dust-1kg"])
  })

  it("does not read the pack count in a product name as the quantity", () => {
    const result = check("10 boxes of AVT Tea Bags 100")
    expect(result.products).toEqual([
      expect.objectContaining({ id: "p-bags-100", quantity: 10, unit: "boxes" }),
    ])
  })

  it("keeps only the more specific product when one name contains another", () => {
    const result = check("AVT Green Tea Bags 100 - 5 boxes")
    expect(result.products.map((product) => product.id)).toEqual(["p-green-100"])
  })

  it("pairs each product with the quantity next to it in one sentence", () => {
    const result = check("Please send 20 cases AVT Gold Cup 100g and 5 cases AVT Ghee 100ml")
    const byId = Object.fromEntries(result.products.map((product) => [product.id, product.quantity]))
    expect(byId).toEqual({ "p-gold-100": 20, "p-ghee-100": 5 })
  })

  it("reads product and quantity from an HTML table row", () => {
    const text = htmlToPlainText(
      "<table><tr><td>Item</td><td>Qty</td></tr><tr><td>AVT Gold Cup 100g</td><td>12</td></tr><tr><td>AVT Gold Cup 250g</td><td>6</td></tr></table>",
    )
    const result = check(text)
    const byId = Object.fromEntries(result.products.map((product) => [product.id, product.quantity]))
    expect(result.isOrder).toBe(true)
    expect(byId).toEqual({ "p-gold-100": 12, "p-gold-250": 6 })
  })

  it("matches a SKU written in the mail", () => {
    const result = check("AVT-GOLD-250G x 4")
    expect(result.products).toEqual([expect.objectContaining({ id: "p-gold-250", quantity: 4 })])
  })

  it("says no when a product is named without a quantity", () => {
    const result = check("Do you stock AVT Gold Cup 250g?")
    expect(result.isOrder).toBe(false)
    expect(result.products).toHaveLength(1)
    expect(result.reason).toMatch(/no quantity/i)
  })

  it("says no for mail with no catalogue product", () => {
    const result = check("Black Friday sale! Up to 50% off. Order now.", { subject: "Big sale" })
    expect(result.isOrder).toBe(false)
    expect(result.reason).toMatch(/no product/i)
  })

  it("ignores an old order quoted further down a reply", () => {
    const result = check(
      "Thanks, noted.\n\nOn Mon, Nov 28, 2026 at 10:01 AM Jeffin <j@example.com> wrote:\n> 20 cases of AVT Gold Cup 100g",
    )
    expect(result.isOrder).toBe(false)
  })

  it("finds the shop by sender address, or by a Shop line when it is not in the list", () => {
    expect(check("10 cases AVT Ghee 100ml", { fromAddress: "RAJ@example.com" }).shop).toEqual({
      id: "s-raj",
      name: "Raj Stores",
      inCatalogue: true,
    })
    const labelled = check("Shop: Lakshmi Traders\n10 cases AVT Ghee 100ml", {
      catalog: { products: catalog.products, shops: [] },
    })
    expect(labelled.isOrder).toBe(true)
    expect(labelled.shop).toEqual({ id: null, name: "Lakshmi Traders", inCatalogue: false })
  })

  it("does not call a mail an order when the product list is empty", () => {
    const result = check("20 cases of AVT Gold Cup 100g", { catalog: { products: [], shops: [] } })
    expect(result.isOrder).toBe(false)
    expect(result.reason).toMatch(/not available/i)
  })
})

describe("htmlToPlainText", () => {
  it("turns block tags into lines and decodes entities", () => {
    expect(htmlToPlainText("<p>Hello<br>World &amp; Co</p><style>p{color:red}</style>")).toBe(
      "Hello\nWorld & Co",
    )
  })
})
