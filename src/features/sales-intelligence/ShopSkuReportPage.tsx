import { useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { BranchFilterNote, ReportBranchSelect } from "@/features/reports/BranchFilterNote"
import { ReportDateField, ReportSelect } from "@/features/reports/ReportControls"
import { ReportTable } from "@/features/reports/ReportTable"
import { useReportBranchFilter } from "@/features/reports/use-report-branch-filter"
import { SalesExportButton } from "@/features/sales-intelligence/SalesExportButton"
import { SalesIntelligenceLinks } from "@/features/sales-intelligence/SalesIntelligenceLinks"
import { useSalesDateFilters } from "@/features/sales-intelligence/use-sales-date-filters"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  listSalesIntelligenceOptions,
  listSalesShopSkuReport,
  salesIntelligenceKeys,
} from "@/lib/sales-intelligence/api"

export function ShopSkuReportPage() {
  useDocumentTitle("Best-selling SKU by shop")
  const { session } = useAuth()
  const { branchId, setBranchId, branches } = useReportBranchFilter()
  const dates = useSalesDateFilters()
  const [routeId, setRouteId] = useState("")
  const [topN, setTopN] = useState("5")
  const [page, setPage] = useState(1)
  const options = useQuery({
    queryKey: salesIntelligenceKeys.options(session?.user.id),
    queryFn: listSalesIntelligenceOptions,
  })
  const filters = {
    filter_branch: branchId || null,
    filter_route: routeId || null,
    top_n: Number(topN) || 5,
    posted_from: dates.posted_from,
    posted_to: dates.posted_to,
    page,
    page_size: 50,
  }
  const report = useQuery({
    queryKey: salesIntelligenceKeys.shopSku(session?.user.id, filters),
    queryFn: () => listSalesShopSkuReport(filters),
  })

  return (
    <section>
      <PageHeader
        title="Best-selling SKU by shop"
        description="Top products inside each shop by delivered carton cases after proof of delivery."
        action={<SalesExportButton reportKind="shop_sku" filters={filters} />}
      />
      <SalesIntelligenceLinks />
      {report.isLoading ? <LoadingBlock label="Loading shop × SKU report" /> : null}
      {report.error ? (
        <p role="alert" className="text-sm text-destructive">
          {report.error.message}
        </p>
      ) : null}
      <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        <ReportBranchSelect
          value={branchId}
          onChange={(value) => {
            setBranchId(value)
            setPage(1)
          }}
          branches={branches}
        />
        <ReportSelect
          label="Sales route"
          value={routeId}
          onChange={(value) => {
            setRouteId(value)
            setPage(1)
          }}
        >
          <option value="">All routes</option>
          {(options.data?.routes ?? []).map((route) => (
            <option key={route.id} value={route.id}>
              {route.name}
            </option>
          ))}
        </ReportSelect>
        <ReportSelect
          label="Top N per shop"
          value={topN}
          onChange={(value) => {
            setTopN(value)
            setPage(1)
          }}
        >
          <option value="3">Top 3</option>
          <option value="5">Top 5</option>
          <option value="10">Top 10</option>
        </ReportSelect>
        <ReportDateField
          label="From (UTC)"
          value={dates.fromDate}
          onChange={(value) => {
            dates.setFromDate(value)
            setPage(1)
          }}
        />
        <ReportDateField
          label="To (UTC)"
          value={dates.toDate}
          onChange={(value) => {
            dates.setToDate(value)
            setPage(1)
          }}
        />
      </div>
      <div className="mb-4">
        <BranchFilterNote />
      </div>
      {report.data ? (
        <ReportTable
          columns={["Shop", "Rank", "SKU", "Product", "Delivered", "Orders"]}
          emptyTitle="No shop × SKU volume"
          emptyDescription="Rankings appear after proof of delivery line outcomes exist."
          page={report.data.page}
          pageSize={report.data.page_size}
          total={report.data.total_count}
          onPage={setPage}
        >
          {report.data.rows.map((row) => (
            <tr
              key={`${row.shop_id}:${row.product_id}`}
              className="border-t border-slate-100"
            >
              <td className="px-4 py-3 font-medium">
                <Link to={row.href} className="text-slate-900 underline-offset-2 hover:underline">
                  {row.shop_name}
                </Link>
              </td>
              <td className="px-4 py-3 text-right">{row.rank_in_shop}</td>
              <td className="px-4 py-3">{row.product_sku}</td>
              <td className="px-4 py-3">{row.product_name}</td>
              <td className="px-4 py-3 text-right">{row.delivered_cases}</td>
              <td className="px-4 py-3 text-right">{row.order_count}</td>
            </tr>
          ))}
        </ReportTable>
      ) : null}
    </section>
  )
}
