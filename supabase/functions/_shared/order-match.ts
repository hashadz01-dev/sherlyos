/**
 * Order-email classifier for the Operations email inbox.
 *
 * An email counts as an order request when it names at least one product from the Sherlys catalogue
 * AND gives a quantity for it. The shop is detected as well (by sender address, by name, or by a
 * "Shop:" line) and is reported for the person reviewing, but it is not required.
 *
 * This is plain TypeScript with no Deno or browser APIs, so the gmail-inbox Edge Function and the
 * Vitest unit tests run exactly the same code. It uses rules, not AI, so the same mail always gets
 * the same answer. Creating the shop order stays a manual step.
 */

/** Bump when the rules change, so results cached under older rules are re-checked. */
export const ORDER_RULES_VERSION = 1

export type CatalogProduct = { id: string; sku: string; name: string }
export type CatalogShop = { id: string; name: string; email: string | null }
export type OrderCatalog = { products: CatalogProduct[]; shops: CatalogShop[] }

export type OrderProductMatch = {
  id: string
  name: string
  sku: string
  /** Null when the product is named but no quantity sits next to it. */
  quantity: number | null
  unit: string | null
}

export type OrderShopMatch = {
  id: string | null
  name: string
  /** True when the shop is in the shops list, false when only a "Shop:" line named it. */
  inCatalogue: boolean
}

export type OrderCheck = {
  isOrder: boolean
  products: OrderProductMatch[]
  shop: OrderShopMatch | null
  /** One short sentence saying why the answer is Yes or No. */
  reason: string
}

// ---------------------------------------------------------------------------
// Text preparation
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
}

function decodeEntities(value: string) {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase()
    if (lower in ENTITIES) return ENTITIES[lower]
    const code = lower.startsWith("#x")
      ? parseInt(lower.slice(2), 16)
      : lower.startsWith("#")
        ? parseInt(lower.slice(1), 10)
        : NaN
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match
  })
}

/**
 * Turn mail HTML into lines of text. Block tags become line breaks and table cells are joined with " | ",
 * so a table row such as product | quantity stays on one line.
 */
export function htmlToPlainText(html: string) {
  const stripped = html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6]|table|ul|ol|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
  return decodeEntities(stripped)
    .replace(/[ \t\f\v\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** Drop the quoted reply chain and "> quoted" lines, so an old order or price list is not counted again. */
function withoutQuotedReplies(text: string) {
  const cut = text.search(
    /^\s*(?:on\b[\s\S]{8,200}?\bwrote:|-{2,}\s*(?:original|forwarded) message\s*-{2,}|_{8,})/im,
  )
  const body = cut > 0 ? text.slice(0, cut) : text
  return body
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n")
}

/**
 * Lowercase and write sizes one way: "250 gms" and "250 G" become "250g", "1 ltr" becomes "1l",
 * and "1000g" becomes "1kg". Product names and mail go through the same step so they can be compared.
 */
function normalizeSizes(value: string) {
  return value.toLowerCase().replace(
    /(\d+(?:\.\d+)?)\s*(gms?|grams?|kgs?|ml|ltrs?|litres?|liters?|g|l)\b/g,
    (_match, amount: string, unit: string) => {
      let short = unit.startsWith("k")
        ? "kg"
        : unit === "ml"
          ? "ml"
          : unit.startsWith("g")
            ? "g"
            : "l"
      let number = amount
      if (short === "g" && Number(amount) >= 1000 && Number(amount) % 1000 === 0) {
        number = String(Number(amount) / 1000)
        short = "kg"
      }
      return `${number}${short}`
    },
  )
}

/** "bags" and "bag" should match, so a trailing s is dropped from longer words. */
function stem(token: string) {
  return token.length > 3 && token.endsWith("s") && !token.endsWith("ss") ? token.slice(0, -1) : token
}

/** Word tokens in order, each with where it first appears in the text. */
function tokenize(value: string) {
  const tokens: Array<{ token: string; index: number }> = []
  for (const match of value.matchAll(/[a-z0-9]+/g)) {
    tokens.push({ token: stem(match[0]), index: match.index ?? 0 })
  }
  return tokens
}

const compact = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "")

// ---------------------------------------------------------------------------
// Quantities
// ---------------------------------------------------------------------------

type QuantityHit = { value: number; unit: string | null; index: number; end: number }

const QUANTITY_UNITS =
  "cases?|cs|ctns?|cartons?|boxes|box|nos|pcs?|pieces?|packs?|packets?|units?|dozen|doz"

function toHit(match: RegExpMatchArray, value: string, unit: string | null): QuantityHit | null {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0 || number > 100_000) return null
  const index = match.index ?? 0
  return { value: number, unit, index, end: index + match[0].length }
}

/**
 * Find quantities in one normalized line. Clear forms come first ("20 cases", "qty: 20", "x 20");
 * bare numbers (a leading number, "- 20" at the end, or a numeric table cell) are used only when
 * nothing clearer is there, because a bare number is often something else.
 */
function findQuantities(line: string): QuantityHit[] {
  const clear: QuantityHit[] = []
  const add = (hit: QuantityHit | null) => {
    if (hit) clear.push(hit)
  }

  for (const m of line.matchAll(new RegExp(`(?<![\\w.])(\\d{1,6})\\s*(?:x\\s*)?(${QUANTITY_UNITS})\\b`, "g"))) {
    add(toHit(m, m[1], m[2]))
  }
  for (const m of line.matchAll(/\b(?:qty|quantity|qnty)\.?\s*[:\-=]?\s*(\d{1,6})\b/g)) {
    add(toHit(m, m[1], null))
  }
  // "20 x" and "x 20", but not pack notes such as "24 x 100g".
  for (const m of line.matchAll(/(?<![\w.])(\d{1,6})\s*x(?![a-z0-9])(?!\s*\d+(?:g|kg|ml|l)\b)/g)) {
    add(toHit(m, m[1], null))
  }
  for (const m of line.matchAll(/(?<![a-z0-9])x\s*(\d{1,6})(?![\d.])(?!\s*(?:g|kg|ml|l)\b)/g)) {
    add(toHit(m, m[1], null))
  }
  if (clear.length > 0) return clear

  const bare: QuantityHit[] = []
  // A leading number, but not a list marker such as "1." or "2)".
  const leading = line.match(/^[\s\-•*·]*(\d{1,6})(?![\d.,)\w])\s+(?=\S)/)
  if (leading) {
    const hit = toHit(leading, leading[1], null)
    if (hit) bare.push(hit)
  }
  const trailing = line.match(/[-–—:=@]\s*(\d{1,6})\s*$/)
  if (trailing) {
    const hit = toHit(trailing, trailing[1], null)
    if (hit) bare.push({ ...hit, index: (trailing.index ?? 0) + trailing[0].indexOf(trailing[1]) })
  }
  // A numeric table cell, but never the first cell, which is usually a serial number.
  for (const m of line.matchAll(/\|\s*(\d{1,6})\s*(?=\||$)/g)) {
    const hit = toHit(m, m[1], null)
    if (hit) bare.push(hit)
  }
  return bare
}

/** Blank out quantity text so "20 cases" cannot be mistaken for part of a product name. */
function maskHits(line: string, hits: QuantityHit[]) {
  let masked = line
  for (const hit of hits) {
    masked = masked.slice(0, hit.index) + " ".repeat(hit.end - hit.index) + masked.slice(hit.end)
  }
  return masked
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

type PreparedProduct = { product: CatalogProduct; required: string[]; skuCompact: string }

/** A size token such as "250g", "1kg" or "200ml". */
const SIZE_TOKEN = /^(\d+(?:\.\d+)?)(g|kg|ml|l)$/

/**
 * Break each product name into the words a mail must contain to mention it.
 * A brand prefix shared by several products (such as "AVT") is optional, since shops often leave it out.
 */
function prepareCatalog(products: CatalogProduct[]): PreparedProduct[] {
  const tokenized = products.map((product) => ({
    product,
    tokens: Array.from(new Set(tokenize(normalizeSizes(product.name)).map((item) => item.token))),
  }))

  const firstWordCount = new Map<string, number>()
  for (const { tokens } of tokenized) {
    if (tokens[0]) firstWordCount.set(tokens[0], (firstWordCount.get(tokens[0]) ?? 0) + 1)
  }

  return tokenized.flatMap(({ product, tokens }) => {
    const brand = tokens[0] && (firstWordCount.get(tokens[0]) ?? 0) >= 3 ? tokens[0] : null
    const required = tokens.filter((token) => token !== brand)
    return required.length > 0
      ? [{ product, required, skuCompact: compact(product.sku) }]
      : []
  })
}

type LineProductMatch = { prepared: PreparedProduct; position: number }

/**
 * Products named in one line. Every required word must be present, and a size such as "250g"
 * also counts when the mail wrote just "250". When one match contains another (for example a
 * longer product name), only the more specific one is kept.
 */
function matchProducts(masked: string, prepared: PreparedProduct[]): LineProductMatch[] {
  const tokens = tokenize(masked)
  const firstSeen = new Map<string, number>()
  for (const { token, index } of tokens) if (!firstSeen.has(token)) firstSeen.set(token, index)
  const lineCompact = compact(masked)

  const matches: LineProductMatch[] = []
  for (const item of prepared) {
    const positions: number[] = []
    let all = true
    for (const word of item.required) {
      let at = firstSeen.get(word)
      // "250" is accepted for "250g" when it has two or more digits.
      const size = word.match(SIZE_TOKEN)
      if (at === undefined && size && size[1].length >= 2) at = firstSeen.get(size[1])
      if (at === undefined) {
        all = false
        break
      }
      positions.push(at)
    }
    const bySku = item.skuCompact.length >= 6 && lineCompact.includes(item.skuCompact)
    if (all || bySku) {
      const position = positions.length > 0 ? positions.reduce((a, b) => a + b, 0) / positions.length : 0
      matches.push({ prepared: item, position })
    }
  }

  return matches.filter(
    (candidate) =>
      !matches.some(
        (other) =>
          other !== candidate &&
          other.prepared.required.length > candidate.prepared.required.length &&
          candidate.prepared.required.every((word) => other.prepared.required.includes(word)),
      ),
  )
}

/** The quantity closest to a product mention in the same line. */
function nearestQuantity(hits: QuantityHit[], position: number) {
  let best: QuantityHit | null = null
  let bestDistance = Infinity
  for (const hit of hits) {
    const distance = Math.abs((hit.index + hit.end) / 2 - position)
    if (distance < bestDistance) {
      best = hit
      bestDistance = distance
    }
  }
  return best
}

// ---------------------------------------------------------------------------
// Shop
// ---------------------------------------------------------------------------

/** Lines such as "Shop: Raj Stores" or "Customer name - Raj Stores". */
const SHOP_LABEL =
  /\b(?:shop|store|outlet|customer|retailer|firm)(?:\s+name)?\s*[:\-–]\s*([^\n|,;]{2,60})/i

function detectShop(input: {
  fromAddress: string
  haystack: string
  text: string
  shops: CatalogShop[]
}): OrderShopMatch | null {
  const sender = input.fromAddress.trim().toLowerCase()
  if (sender) {
    const byEmail = input.shops.find((shop) => shop.email?.trim().toLowerCase() === sender)
    if (byEmail) return { id: byEmail.id, name: byEmail.name, inCatalogue: true }
  }

  // A shop named in the mail: every word of its name must appear.
  const words = new Set(tokenize(input.haystack.toLowerCase()).map((item) => item.token))
  let best: { shop: CatalogShop; size: number } | null = null
  for (const shop of input.shops) {
    const parts = Array.from(new Set(tokenize(shop.name.toLowerCase()).map((item) => item.token)))
    const enough = parts.length >= 2 || (parts.length === 1 && parts[0].length >= 5)
    if (enough && parts.every((part) => words.has(part)) && (!best || parts.length > best.size)) {
      best = { shop, size: parts.length }
    }
  }
  if (best) return { id: best.shop.id, name: best.shop.name, inCatalogue: true }

  const labelled = input.text.match(SHOP_LABEL)?.[1]?.trim()
  return labelled ? { id: null, name: labelled, inCatalogue: false } : null
}

// ---------------------------------------------------------------------------
// Public check
// ---------------------------------------------------------------------------

/** How many product lines are kept, so one huge mail cannot produce a huge result. */
const MAX_PRODUCTS = 25

export function checkOrderEmail(input: {
  subject: string
  fromAddress: string
  text: string
  catalog: OrderCatalog
}): OrderCheck {
  const prepared = prepareCatalog(input.catalog.products)
  const body = withoutQuotedReplies(input.text)
  const lines = [input.subject, ...body.split(/\r?\n/)]
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 800)

  const found = new Map<string, OrderProductMatch>()
  for (const raw of lines) {
    const line = normalizeSizes(raw)
    const hits = findQuantities(line)
    for (const match of matchProducts(maskHits(line, hits), prepared)) {
      const quantity = nearestQuantity(hits, match.position)
      const existing = found.get(match.prepared.product.id)
      if (!existing) {
        found.set(match.prepared.product.id, {
          id: match.prepared.product.id,
          name: match.prepared.product.name,
          sku: match.prepared.product.sku,
          quantity: quantity?.value ?? null,
          unit: quantity?.unit ?? null,
        })
      } else if (existing.quantity === null && quantity) {
        // A later line gave the quantity for a product named earlier.
        existing.quantity = quantity.value
        existing.unit = quantity.unit
      }
    }
  }

  const products = Array.from(found.values()).slice(0, MAX_PRODUCTS)
  const withQuantity = products.filter((product) => product.quantity !== null).length
  const isOrder = withQuantity > 0

  const shop = detectShop({
    fromAddress: input.fromAddress,
    haystack: `${input.subject}\n${body}`,
    text: body,
    shops: input.catalog.shops,
  })

  let reason: string
  if (isOrder) {
    reason = `${withQuantity} product${withQuantity === 1 ? "" : "s"} with a quantity${shop ? `, shop: ${shop.name}` : ", shop not found"}`
  } else if (products.length > 0) {
    reason = "A product is named but no quantity was found"
  } else if (input.catalog.products.length === 0) {
    reason = "The product list is not available to check against"
  } else {
    reason = "No product from the catalogue was found"
  }

  return { isOrder, products, shop, reason }
}
