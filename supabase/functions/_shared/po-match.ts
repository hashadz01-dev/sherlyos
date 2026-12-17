/**
 * Match an extracted PO to Sherlys shops and products, then convert quantities to cases.
 * Auto-accept only GSTIN, alias, and a unique high-scoring name. Everything else stays for review.
 */

import { SHERLYS_GSTIN, type PoExtract, type PoLineExtract } from "./po-schema.ts"

export type PoCatalogProduct = {
  id: string
  sku: string
  name: string
  billed_units_per_case: number | string | null
}

export type PoCatalogShop = {
  id: string
  name: string
  email: string | null
  gstin: string | null
}

export type PoMatchCatalog = {
  products: PoCatalogProduct[]
  shops: PoCatalogShop[]
  buyer_aliases: Array<{ alias_kind: string; alias_value: string; shop_id: string }>
  item_aliases: Array<{ buyer_key: string; buyer_item_code: string; product_id: string }>
}

export type PoSuggestion = { id: string; name: string; score: number }

export type MatchedPoLine = PoLineExtract & {
  product_id: string | null
  product_name: string | null
  match_method: string | null
  match_score: number | null
  requested_cases: number | null
  suggestions: PoSuggestion[]
}

export type PoFlag = {
  line_no: number | null
  rule_code: string
  severity: "blocking" | "warning"
  message: string
}

export type MatchedPo = {
  shop_id: string | null
  shop_match_method: string | null
  lines: MatchedPoLine[]
  flags: PoFlag[]
}

const CASE_UNITS = /^(c\/s|cs|car|cars|case|cases|ctn|ctns|carton|cartons|box|boxes)$/i
const PIECE_UNITS = /^(ea|each|eaches|pc|pcs|nos|no|unit|units|pkt|pack|packs)$/i

function compact(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "")
}

function tokens(value: string) {
  return value
    .toLowerCase()
    .replace(/(\d+(?:\.\d+)?)\s*(gms?|grams?|kgs?|ml|ltrs?|litres?|g|l)\b/g, "$1$2")
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1)
}

function unitsPerCase(product: PoCatalogProduct) {
  const value = product.billed_units_per_case
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function buyerKey(extract: PoExtract) {
  return extract.buyer_gstin || (extract.buyer_name ? compact(extract.buyer_name) : "unknown")
}

function scoreName(description: string, product: PoCatalogProduct) {
  const wanted = new Set(tokens(description))
  const have = tokens(product.name)
  if (wanted.size === 0 || have.length === 0) return 0
  const hits = have.filter((token) => wanted.has(token)).length
  const skuHit = compact(description).includes(compact(product.sku)) ? 0.25 : 0
  return Math.min(1, hits / Math.max(have.length, 1) + skuHit)
}

function matchShop(extract: PoExtract, catalog: PoMatchCatalog, senderEmail: string | null) {
  const gstin = extract.buyer_gstin
  if (gstin) {
    const alias = catalog.buyer_aliases.find(
      (item) => item.alias_kind === "gstin" && item.alias_value.toUpperCase() === gstin,
    )
    if (alias) return { shop_id: alias.shop_id, shop_match_method: "alias_gstin" }
    const shops = catalog.shops.filter((shop) => (shop.gstin ?? "").toUpperCase() === gstin)
    if (shops.length === 1) return { shop_id: shops[0].id, shop_match_method: "gstin" }
  }

  const email = (extract.buyer_email || senderEmail || "").toLowerCase()
  if (email) {
    const alias = catalog.buyer_aliases.find(
      (item) => item.alias_kind === "email" && item.alias_value.toLowerCase() === email,
    )
    if (alias) return { shop_id: alias.shop_id, shop_match_method: "alias_email" }
    const shops = catalog.shops.filter((shop) => (shop.email ?? "").toLowerCase() === email)
    if (shops.length === 1) return { shop_id: shops[0].id, shop_match_method: "email" }
  }

  if (extract.buyer_name) {
    const alias = catalog.buyer_aliases.find(
      (item) => item.alias_kind === "name" && compact(item.alias_value) === compact(extract.buyer_name ?? ""),
    )
    if (alias) return { shop_id: alias.shop_id, shop_match_method: "alias_name" }
    const exact = catalog.shops.filter((shop) => compact(shop.name) === compact(extract.buyer_name ?? ""))
    if (exact.length === 1) return { shop_id: exact[0].id, shop_match_method: "name" }
  }

  return { shop_id: null, shop_match_method: null }
}

function matchProduct(line: PoLineExtract, extract: PoExtract, catalog: PoMatchCatalog) {
  const key = buyerKey(extract)
  if (line.buyer_item_code) {
    const alias = catalog.item_aliases.find(
      (item) =>
        item.buyer_key === key &&
        item.buyer_item_code.toUpperCase() === line.buyer_item_code!.toUpperCase(),
    )
    if (alias) {
      const product = catalog.products.find((item) => item.id === alias.product_id)
      if (product) {
        return {
          product,
          match_method: "alias_item",
          match_score: 1,
          suggestions: [{ id: product.id, name: product.name, score: 1 }],
        }
      }
    }
  }

  const ranked = catalog.products
    .map((product) => ({ product, score: scoreName(line.description, product) }))
    .filter((item) => item.score >= 0.45)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)

  const best = ranked[0]
  const unique = best && (!ranked[1] || best.score - ranked[1].score >= 0.15) && best.score >= 0.75
  return {
    product: unique ? best.product : null,
    match_method: unique ? "name" : ranked.length > 0 ? "suggested" : null,
    match_score: best?.score ?? null,
    suggestions: ranked.map((item) => ({
      id: item.product.id,
      name: item.product.name,
      score: Number(item.score.toFixed(3)),
    })),
  }
}

/** Convert the printed quantity into whole Sherlys cases when the unit is clear. */
export function casesFromPoLine(line: PoLineExtract, product: PoCatalogProduct | null) {
  if (line.quantity == null || line.quantity <= 0) return null
  const uom = (line.uom_raw ?? "").trim()
  const carPack = uom.match(/car\s*=\s*(\d+)\s*ea/i)
  const pack = line.units_per_pack ?? (carPack ? Number(carPack[1]) : null)
  const perCase = product ? unitsPerCase(product) : null

  if (!uom || CASE_UNITS.test(uom) || carPack) {
    if (Number.isInteger(line.quantity)) return line.quantity
    return null
  }

  if (PIECE_UNITS.test(uom) && perCase && line.quantity % perCase === 0) {
    return line.quantity / perCase
  }

  if (pack && perCase && pack === perCase && Number.isInteger(line.quantity)) {
    return line.quantity
  }

  if (!uom && perCase && line.quantity % perCase === 0) {
    return line.quantity / perCase
  }

  if (!uom && Number.isInteger(line.quantity) && !perCase) {
    return line.quantity
  }

  return null
}

export function matchPurchaseOrder(
  extract: PoExtract,
  catalog: PoMatchCatalog,
  senderEmail: string | null,
): MatchedPo {
  const shop = matchShop(extract, catalog, senderEmail)
  const flags: PoFlag[] = []
  const lines = extract.lines.map((line) => {
    const matched = matchProduct(line, extract, catalog)
    const requested_cases = casesFromPoLine(line, matched.product)
    if (!matched.product) {
      flags.push({
        line_no: line.line_no,
        rule_code: "product_unmatched",
        severity: "blocking",
        message: `Match "${line.description}" to a Sherlys product, or mark it not ours.`,
      })
    }
    if (matched.product && requested_cases == null) {
      flags.push({
        line_no: line.line_no,
        rule_code: "cases_unclear",
        severity: "blocking",
        message: `Quantity ${line.quantity ?? "?"} ${line.uom_raw ?? ""} does not convert to whole cases.`.trim(),
      })
    }
    return {
      ...line,
      product_id: matched.product?.id ?? null,
      product_name: matched.product?.name ?? null,
      match_method: matched.match_method,
      match_score: matched.match_score,
      requested_cases,
      suggestions: matched.suggestions,
    }
  })

  if (!extract.is_purchase_order) {
    flags.push({
      line_no: null,
      rule_code: "not_po",
      severity: "blocking",
      message: "This file does not look like a purchase order.",
    })
  }
  if (extract.legibility === "unreadable") {
    flags.push({
      line_no: null,
      rule_code: "unreadable",
      severity: "blocking",
      message: "The file is too unclear to read. Ask for a clearer copy.",
    })
  }
  if (!shop.shop_id) {
    flags.push({
      line_no: null,
      rule_code: "shop_unmatched",
      severity: "blocking",
      message: "Match the buyer to a shop before creating an order.",
    })
  }
  if (extract.supplier_gstin && extract.supplier_gstin !== SHERLYS_GSTIN) {
    flags.push({
      line_no: null,
      rule_code: "supplier_gstin",
      severity: "blocking",
      message: "The supplier GSTIN on this PO is not Sherlys.",
    })
  }
  for (const warning of extract.warnings) {
    flags.push({ line_no: null, rule_code: "extractor", severity: "warning", message: warning })
  }

  return { ...shop, lines, flags }
}
