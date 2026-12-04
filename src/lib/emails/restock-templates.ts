/**
 * Restock email templates for the Email inbox.
 * A template is a subject and a body with `{{key}}` placeholders. The compose window shows one input
 * per field on the left and the finished email on the right. Pure helpers (no React, no network),
 * so the filling rules are unit tested.
 *
 * Every supplier uses DEFAULT_RESTOCK_TEMPLATE for now. To give one supplier its own wording, add an
 * entry to SUPPLIER_TEMPLATES keyed by the supplier name in lower case.
 */

/** What an unfilled required field shows in the preview and in the text, until it is filled. */
export const BLANK = "__"

/**
 * Private marker placed around blanks while rendering, so the preview can highlight them without
 * mistaking "__" typed by the user for a blank. Never leaves this module.
 */
const MARK = "\u0001"

/** Placeholder filled from the supplier record, never typed. */
const SUPPLIER_KEY = "supplier"

export type TemplateField = {
  /** Name used in `{{key}}` placeholders. Letters, digits and underscores only. */
  key: string
  label: string
  /** "date" is entered with a date picker and written as "5 Dec 2026". */
  kind: "text" | "date" | "textarea"
  placeholder?: string
  /** Optional fields may stay empty; they render as nothing instead of a blank, and never block sending. */
  optional?: boolean
}

export type RestockTemplate = {
  subject: string
  body: string
  fields: TemplateField[]
}

/** A template together with the supplier it is being written to. */
export type RestockContext = {
  supplierName: string
  template: RestockTemplate
}

/** What the user typed, by field key. */
export type TemplateValues = Record<string, string>

/** A run of rendered text; `blank` runs are unfilled required fields and are highlighted. */
export type PreviewPart = { text: string; blank: boolean }

export const DEFAULT_RESTOCK_TEMPLATE: RestockTemplate = {
  subject: "Restock request - {{product}}",
  body: [
    "Dear {{supplier}},",
    "",
    "Please arrange the following restock for Sherlys distributors & agents.",
    "",
    "Product: {{product}}",
    "Quantity: {{quantity}}",
    "Required by: {{required_by}}",
    "Deliver to: {{delivery_location}}",
    "",
    "{{notes}}",
    "",
    "Kindly confirm the availability and the delivery date.",
    "",
    "Thank you,",
    "Sherlys distributors & agents",
  ].join("\n"),
  fields: [
    { key: "product", label: "Product", kind: "text", placeholder: "e.g. AVT Premium Tea Dust 1kg" },
    { key: "quantity", label: "Quantity", kind: "text", placeholder: "e.g. 100 cartons" },
    { key: "required_by", label: "Required by", kind: "date" },
    { key: "delivery_location", label: "Deliver to", kind: "text", placeholder: "e.g. Godown-1" },
    { key: "notes", label: "Notes", kind: "textarea", optional: true, placeholder: "Anything else the supplier should know" },
  ],
}

/** Supplier-specific wording, keyed by lower-case supplier name. Empty: all suppliers share the default. */
const SUPPLIER_TEMPLATES: Record<string, RestockTemplate> = {}

/** The template for a supplier: its own when one is registered, otherwise the default. */
export function templateForSupplier(name: string): RestockTemplate {
  return SUPPLIER_TEMPLATES[name.trim().toLowerCase()] ?? DEFAULT_RESTOCK_TEMPLATE
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** The typed value as it appears in the mail: control characters dropped, trimmed, dates written out. */
function formatValue(field: TemplateField, raw: string): string {
  // Control characters (other than tab and line breaks) are never wanted in a mail, and \u0001 is our marker.
  // eslint-disable-next-line no-control-regex -- matching control characters is the point here
  const cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim()
  if (field.kind !== "date") return cleaned
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned)
  if (!match) return cleaned
  const month = MONTHS[Number(match[2]) - 1]
  // An out-of-range month falls back to the raw text instead of printing "undefined".
  return month ? `${Number(match[3])} ${month} ${match[1]}` : cleaned
}

/**
 * Fill a template text. Unfilled required fields become a marked blank; unfilled optional fields
 * become nothing. An unknown placeholder also becomes nothing, so `{{...}}` never reaches a supplier.
 * `oneLine` flattens line breaks (used for the subject, which must stay on one line).
 */
function fillMarked(
  text: string,
  context: RestockContext,
  values: TemplateValues,
  oneLine: boolean,
): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (key === SUPPLIER_KEY) return context.supplierName.trim()
    const field = context.template.fields.find((candidate) => candidate.key === key)
    if (!field) return ""
    const value = formatValue(field, values[key] ?? "")
    if (value) return oneLine ? value.replace(/\s+/g, " ") : value
    return field.optional ? "" : `${MARK}${BLANK}${MARK}`
  })
}

/** Body with an empty optional line closed up: no run of more than one blank line, no trailing space. */
function tidyBody(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim()
}

/** The subject and plain-text body to send, with any unfilled required field shown as "__". */
export function renderRestockMail(
  context: RestockContext,
  values: TemplateValues,
): { subject: string; text: string } {
  const strip = (marked: string) => marked.split(MARK).join("")
  return {
    subject: strip(fillMarked(context.template.subject, context, values, true)).trim(),
    text: strip(tidyBody(fillMarked(context.template.body, context, values, false))),
  }
}

/** Same email as renderRestockMail, split into runs so the preview can highlight the blanks. */
export function renderRestockPreview(
  context: RestockContext,
  values: TemplateValues,
): { subject: PreviewPart[]; body: PreviewPart[] } {
  // Splitting on the marker alternates normal and blank runs, starting with a normal one.
  const toParts = (marked: string): PreviewPart[] =>
    marked
      .split(MARK)
      .map((text, index) => ({ text, blank: index % 2 === 1 }))
      .filter((part) => part.text !== "")
  return {
    subject: toParts(fillMarked(context.template.subject, context, values, true)),
    body: toParts(tidyBody(fillMarked(context.template.body, context, values, false))),
  }
}

/** Required fields that are still empty, in template order. Sending waits until this is empty. */
export function missingFields(template: RestockTemplate, values: TemplateValues): TemplateField[] {
  return template.fields.filter(
    (field) => !field.optional && formatValue(field, values[field.key] ?? "") === "",
  )
}
