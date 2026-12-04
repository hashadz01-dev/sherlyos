import { describe, expect, it } from "vitest"
import {
  BLANK,
  DEFAULT_RESTOCK_TEMPLATE,
  missingFields,
  renderRestockMail,
  renderRestockPreview,
  templateForSupplier,
  type RestockContext,
} from "@/lib/emails/restock-templates"

const avt: RestockContext = { supplierName: "AVT", template: DEFAULT_RESTOCK_TEMPLATE }

const filled = {
  product: "Tea Dust 1kg",
  quantity: "20 cartons",
  required_by: "2026-12-10",
  delivery_location: "Godown-1",
}

describe("restock template", () => {
  it("shows a blank for every required field that is still empty", () => {
    const { subject, text } = renderRestockMail(avt, {})
    expect(subject).toBe(`Restock request - ${BLANK}`)
    expect(text).toContain(`Product: ${BLANK}`)
    expect(text).toContain(`Quantity: ${BLANK}`)
    expect(text).toContain(`Required by: ${BLANK}`)
    expect(text).toContain(`Deliver to: ${BLANK}`)
  })

  it("greets the supplier by name from the record", () => {
    expect(renderRestockMail(avt, {}).text.startsWith("Dear AVT,")).toBe(true)
    expect(renderRestockMail({ ...avt, supplierName: "Parry's" }, {}).text).toContain("Dear Parry's,")
  })

  it("fills the typed values and writes the date out", () => {
    const { subject, text } = renderRestockMail(avt, filled)
    expect(subject).toBe("Restock request - Tea Dust 1kg")
    expect(text).toContain("Product: Tea Dust 1kg\nQuantity: 20 cartons\nRequired by: 10 Dec 2026\nDeliver to: Godown-1")
    expect(text).not.toContain(BLANK)
  })

  it("drops an empty optional notes line without leaving a gap or a placeholder", () => {
    const { text } = renderRestockMail(avt, filled)
    expect(text).not.toContain("{{")
    // No run of two or more empty lines where the notes would have been.
    expect(text).not.toMatch(/\n\n\n/)
    expect(text).toContain("Deliver to: Godown-1\n\nKindly confirm")
  })

  it("includes the notes when given", () => {
    const { text } = renderRestockMail(avt, { ...filled, notes: "Please pack separately." })
    expect(text).toContain("Deliver to: Godown-1\n\nPlease pack separately.\n\nKindly confirm")
  })

  it("keeps the subject on one line", () => {
    const { subject } = renderRestockMail(avt, { ...filled, product: "Tea\r\nBcc: evil@x.com" })
    expect(subject).not.toMatch(/[\r\n]/)
  })

  it("trims values and treats whitespace-only input as empty", () => {
    expect(renderRestockMail(avt, { ...filled, quantity: "  5 cartons  " }).text).toContain("Quantity: 5 cartons")
    expect(renderRestockMail(avt, { ...filled, quantity: "   " }).text).toContain(`Quantity: ${BLANK}`)
  })

  it("does not expand placeholders typed into a field", () => {
    const { text } = renderRestockMail(avt, { ...filled, product: "{{quantity}}" })
    expect(text).toContain("Product: {{quantity}}")
    expect(text).toContain("Quantity: 20 cartons")
  })

  it("renders an unknown placeholder as nothing, never as braces", () => {
    const template = { ...DEFAULT_RESTOCK_TEMPLATE, subject: "Hi {{nope}}there" }
    expect(renderRestockMail({ supplierName: "AVT", template }, filled).subject).toBe("Hi there")
  })

  it("leaves an invalid date as typed instead of printing undefined", () => {
    expect(renderRestockMail(avt, { ...filled, required_by: "2026-13-40" }).text).toContain("Required by: 2026-13-40")
  })
})

describe("restock preview", () => {
  it("marks only unfilled required fields as blanks", () => {
    const { body } = renderRestockPreview(avt, { product: "Tea" })
    const blanks = body.filter((part) => part.blank).map((part) => part.text)
    expect(blanks).toEqual([BLANK, BLANK, BLANK])
    expect(body.map((part) => part.text).join("")).toContain("Product: Tea")
  })

  it("does not treat a typed double underscore as a blank", () => {
    const { body } = renderRestockPreview(avt, { ...filled, product: "a__b" })
    expect(body.some((part) => part.blank)).toBe(false)
  })

  it("matches the mail that is sent", () => {
    const parts = renderRestockPreview(avt, { product: "Tea" })
    const mail = renderRestockMail(avt, { product: "Tea" })
    expect(parts.body.map((part) => part.text).join("")).toBe(mail.text)
    expect(parts.subject.map((part) => part.text).join("")).toBe(mail.subject)
  })
})

describe("required fields", () => {
  it("lists what is still empty, in template order, and ignores optional fields", () => {
    expect(missingFields(DEFAULT_RESTOCK_TEMPLATE, {}).map((field) => field.key)).toEqual([
      "product",
      "quantity",
      "required_by",
      "delivery_location",
    ])
    expect(missingFields(DEFAULT_RESTOCK_TEMPLATE, filled)).toEqual([])
  })
})

describe("template per supplier", () => {
  it("uses the default for any supplier without its own wording, whatever the case", () => {
    expect(templateForSupplier("AVT")).toBe(DEFAULT_RESTOCK_TEMPLATE)
    expect(templateForSupplier("  Kera ")).toBe(DEFAULT_RESTOCK_TEMPLATE)
  })
})
