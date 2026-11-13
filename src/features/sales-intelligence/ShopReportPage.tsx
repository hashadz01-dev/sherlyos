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
  listSalesShopReport,
  salesIntelligenceKeys,
} from "@/lib/sales-intelligence/api"

export function ShopReportPage() {
  useDocumentTitle("Shop-wise report")
  const { session } = useAuth()
  const { branchId, setBranchId, branches } = useReportBranchFilter()
  const dates = useSalesDateFilters()
  const [routeId, setRouteId] = useState("")
  const [page, setPage] = useState(1)
  const options = useQuery({
    queryKey: salesIntelligenceKeys.options(session?.user.id),
    queryFn: listSalesIntelligenceOptions,
  })
  const filters = {
    filter_branch: branchId || null,
    filter_route: routeId || null,
    posted_from: dates.posted_from,
    posted_to: dates.posted_to,
    page,
    page_size: 50,
  }
  const report = useQuery({
    queryKey: salesIntelligenceKeys.shop(session?.user.id, filters),
    queryFn: () => listSalesShopReport(filters),
  })

  return (
    <section>
      <PageHeader
        title="Shop-wise report"
        description="Delivered volume per shop. Open a shop for the sales-statement ledger preview when you have statement permission."
        action={<SalesExportButton reportKind="shop" filters={filters} />}
      />
      <SalesIntelligenceLinks />
      {report.isLoading ? <LoadingBlock label="Loading shop report" /> : null}
      {report.error ? (
        <p role="alert" className="text-sm text-destructive">
          {report.error.message}
        </p>
      ) : null}
      <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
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
          columns={[
            "Shop",
            "Route",
            "Delivered",
            "Dispatched",
            "Undelivered",
            "Orders",
            "SKUs",
          ]}
          emptyTitle="No shop volume"
          emptyDescription="Shops appear after proof of delivery in the selected scope."
          page={report.data.page}
          pageSize={report.data.page_size}
          total={report.data.total_count}
          onPage={setPage}
        >
          {report.data.rows.map((row) => (
            <tr key={row.shop_id} className="border-t border-slate-100">
              <td className="px-4 py-3 font-medium">
                <Link to={row.href} className="text-slate-900 underline-offset-2 hover:underline">
                  {row.shop_name}
                </Link>
              </td>
              <td className="px-4 py-3">{row.route_name}</td>
              <td className="px-4 py-3 text-right">{row.delivered_cases}</td>
              <td className="px-4 py-3 text-right">{row.dispatched_cases}</td>
              <td className="px-4 py-3 text-right">{row.undelivered_cases}</td>
              <td className="px-4 py-3 text-right">{row.order_count}</td>
              <td className="px-4 py-3 text-right">{row.sku_count}</td>
            </tr>
          ))}
        </ReportTable>
      ) : null}
    </section>
  )
}
