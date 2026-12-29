import { callRpc } from "@/lib/masters/api"

export const pricingKeys = {
  list: (productId: string, shopId: string, includeInactive: boolean) =>
    ["product-selling-prices", productId, shopId, includeInactive] as const,
}

export type ProductSellingPrice = {
  id: string
  product_id: string
  sku: string
  product_name: string
  shop_id: string | null
  shop_code: string | null
  shop_name: string | null
  currency_code: "INR"
  unit_amount: number | string
  effective_from: string
  effective_to: string | null
  is_active: boolean
}

export function listProductSellingPrices(options: {
  productId?: string | null
  shopId?: string | null
  includeInactive?: boolean
}) {
  return callRpc<ProductSellingPrice[]>("list_product_selling_prices", {
    p_product_id: options.productId || null,
    p_shop_id: options.shopId || null,
    p_include_inactive: options.includeInactive ?? false,
  })
}

export function upsertProductSellingPrice(options: {
  productId: string
  shopId: string | null
  unitAmount: number
  effectiveFrom: string
  effectiveTo?: string | null
  priceId?: string | null
}) {
  return callRpc<ProductSellingPrice>("upsert_product_selling_price", {
    p_product_id: options.productId,
    p_shop_id: options.shopId,
    p_unit_amount: options.unitAmount,
    p_effective_from: options.effectiveFrom,
    p_effective_to: options.effectiveTo ?? null,
    p_price_id: options.priceId ?? null,
  })
}

export function deactivateProductSellingPrice(priceId: string) {
  return callRpc<{ id: string; is_active: boolean }>(
    "deactivate_product_selling_price",
    { p_price_id: priceId },
  )
}

/** Save the HSN/SAC printed on delivery notes and invoice notes. */
export function setProductHsnSac(options: { productId: string; hsnSacCode: string | null }) {
  return callRpc<{ id: string; sku: string; hsn_sac_code: string | null }>("set_product_hsn_sac", {
    p_product_id: options.productId,
    p_hsn_sac_code: options.hsnSacCode,
  })
}

export function setProductBillingConversion(options: {
  productId: string
  billingUnit: string
  billedUnitsPerCase: number
  /** Optional net grams per piece; case weight = piece × billed units per case. */
  pieceWeightGrams?: number | null
}) {
  return callRpc<{
    product_id: string
    billing_unit: string
    billed_units_per_case: number | string
    piece_weight_grams?: number | string | null
    case_weight_grams?: number | string | null
    case_weight_kg?: number | string | null
  }>("set_product_billing_conversion", {
    p_product_id: options.productId,
    p_billing_unit: options.billingUnit,
    p_billed_units_per_case: options.billedUnitsPerCase,
    p_piece_weight_grams: options.pieceWeightGrams ?? null,
  })
}

export function setProductPieceWeight(options: {
  productId: string
  pieceWeightGrams: number
}) {
  return callRpc<{
    product_id: string
    piece_weight_grams: number | string
    billed_units_per_case: number | string | null
    case_weight_grams: number | string | null
    case_weight_kg: number | string | null
  }>("set_product_piece_weight", {
    p_product_id: options.productId,
    p_piece_weight_grams: options.pieceWeightGrams,
  })
}
