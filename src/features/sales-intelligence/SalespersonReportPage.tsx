import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { BranchFilterNote, ReportBranchSelect } from "@/features/reports/BranchFilterNote"
import { ReportDateField } from "@/features/reports/ReportControls"
import { ReportTable } from "@/features/reports/ReportTable"
import { useReportBranchFilter } from "@/features/reports/use-report-branch-filter"
import { SalesExportButton } from "@/features/sales-intelligence/SalesExportButton"
import { SalesIntelligenceLinks } from "@/features/sales-intelligence/SalesIntelligenceLinks"
import { useSalesDateFilters } from "@/features/sales-intelligence/use-sales-date-filters"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  listSalesSalespersonReport,
  salesIntelligenceKeys,
} from "@/lib/sales-intelligence/api"

export function SalespersonReportPage() {
  useDocumentTitle("Salesperson performance")
  const { session } = useAuth()
  const { branchId, setBranchId, branches } = useReportBranchFilter()
  const dates = useSalesDateFilters()
  const [page, setPage] = useState(1)
  const filters = {
    filter_branch: branchId || null,
    posted_from: dates.posted_from,
    posted_to: dates.posted_to,
    page,
    page_size: 50,
  }
  const report = useQuery({
    queryKey: salesIntelligenceKeys.salesperson(session?.user.id, filters),
    queryFn: () => listSalesSalespersonReport(filters),
  })

  return (
    <section>
      <PageHeader
        title="Salesperson performance"
        description="Delivered carton cases after proof of delivery. Salesperson is the order creator, matching operational order reports."
        action={<SalesExportButton reportKind="salesperson" filters={filters} />}
      />
      <SalesIntelligenceLinks />
      {report.isLoading ? <LoadingBlock label="Loading salesperson performance" /> : null}
      {report.error ? (
        <p role="alert" className="text-sm text-destructive">
          {report.error.message}
        </p>
      ) : null}
      <div className="mb-4 grid gap-3 md:grid-cols-3">
        <ReportBranchSelect
          value={branchId}
          onChange={(value) => {
            setBranchId(value)
            setPage(1)
          }}
          branches={branches}
        />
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
            "Salesperson",
            "Delivered",
            "Dispatched",
            "Undelivered",
            "Shops",
            "Orders",
            "SKUs",
          ]}
          emptyTitle="No delivered volume"
          emptyDescription="Rows appear after dispatch proof of delivery in godowns you can access."
          page={report.data.page}
          pageSize={report.data.page_size}
          total={report.data.total_count}
          onPage={setPage}
        >
          {report.data.rows.map((row) => (
            <tr key={row.salesperson_id} className="border-t border-slate-100">
              <td className="px-4 py-3 font-medium">{row.salesperson_name}</td>
              <td className="px-4 py-3 text-right">{row.delivered_cases}</td>
              <td className="px-4 py-3 text-right">{row.dispatched_cases}</td>
              <td className="px-4 py-3 text-right">{row.undelivered_cases}</td>
              <td className="px-4 py-3 text-right">{row.shop_count}</td>
              <td className="px-4 py-3 text-right">{row.order_count}</td>
              <td className="px-4 py-3 text-right">{row.sku_count}</td>
            </tr>
          ))}
        </ReportTable>
      ) : null}
    </section>
  )
}
