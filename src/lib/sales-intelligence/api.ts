import { callRpc } from "@/lib/masters/api"
import type { ExportPayload, ReportPage } from "@/lib/reports/api"

export type SalesRouteOption = {
  id: string
  code: string
  name: string
  weekday: string | null
}

export type SalesIntelligenceOptions = {
  routes: SalesRouteOption[]
}

export type SalespersonReportRow = {
  salesperson_id: string
  salesperson_name: string
  delivered_cases: number
  dispatched_cases: number
  undelivered_cases: number
  shop_count: number
  order_count: number
  sku_count: number
}

export type SalesSkuReportRow = {
  product_id: string
  product_sku: string
  product_name: string
  delivered_cases: number
  dispatched_cases: number
  shop_count: number
  order_count: number
}

export type SalesRouteReportRow = {
  route_id: string | null
  route_code: string
  route_name: string
  weekday: string | null
  delivered_cases: number
  dispatched_cases: number
  shop_count: number
  order_count: number
  sku_count: number
}

export type SalesShopReportRow = {
  shop_id: string
  shop_name: string
  route_id: string | null
  route_code: string
  route_name: string
  delivered_cases: number
  dispatched_cases: number
  undelivered_cases: number
  order_count: number
  sku_count: number
  salesperson_count: number
  href: string
}

export type SalesShopSkuReportRow = {
  shop_id: string
  shop_name: string
  product_id: string
  product_sku: string
  product_name: string
  delivered_cases: number
  dispatched_cases: number
  order_count: number
  rank_in_shop: number
  href: string
}

export type SalesReportKind = "salesperson" | "sku" | "route" | "shop" | "shop_sku"

function viewer(userId: string | undefined) {
  return userId ?? "signed-out"
}

export const salesIntelligenceKeys = {
  options: (userId: string | undefined) =>
    ["sales-intelligence-options", viewer(userId)] as const,
  salesperson: (userId: string | undefined, filters: Record<string, unknown>) =>
    ["sales-salesperson-report", viewer(userId), filters] as const,
  sku: (userId: string | undefined, filters: Record<string, unknown>) =>
    ["sales-sku-report", viewer(userId), filters] as const,
  route: (userId: string | undefined, filters: Record<string, unknown>) =>
    ["sales-route-report", viewer(userId), filters] as const,
  shop: (userId: string | undefined, filters: Record<string, unknown>) =>
    ["sales-shop-report", viewer(userId), filters] as const,
  shopSku: (userId: string | undefined, filters: Record<string, unknown>) =>
    ["sales-shop-sku-report", viewer(userId), filters] as const,
}

export function listSalesIntelligenceOptions() {
  return callRpc<SalesIntelligenceOptions>("list_sales_intelligence_options", {})
}

export function listSalesSalespersonReport(args: Record<string, unknown>) {
  return callRpc<ReportPage<SalespersonReportRow>>("list_sales_salesperson_report", args)
}

export function listSalesSkuReport(args: Record<string, unknown>) {
  return callRpc<ReportPage<SalesSkuReportRow>>("list_sales_sku_report", args)
}

export function listSalesRouteReport(args: Record<string, unknown>) {
  return callRpc<ReportPage<SalesRouteReportRow>>("list_sales_route_report", args)
}

export function listSalesShopReport(args: Record<string, unknown>) {
  return callRpc<ReportPage<SalesShopReportRow>>("list_sales_shop_report", args)
}

export function listSalesShopSkuReport(args: Record<string, unknown>) {
  return callRpc<ReportPage<SalesShopSkuReportRow> & { top_n?: number }>(
    "list_sales_shop_sku_report",
    args,
  )
}

export function exportSalesIntelligenceReport(args: Record<string, unknown>) {
  return callRpc<ExportPayload>("export_sales_intelligence_report", args)
}
