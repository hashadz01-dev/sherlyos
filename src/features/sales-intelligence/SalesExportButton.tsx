import { useState } from "react"
import { Button } from "@/components/ui/button"
import { downloadReportCsv } from "@/lib/reports/api"
import {
  exportSalesIntelligenceReport,
  type SalesReportKind,
} from "@/lib/sales-intelligence/api"

/** CSV export for Sales Intelligence kinds — separate from M4 operations export. */
export function SalesExportButton({
  reportKind,
  filters,
}: {
  reportKind: SalesReportKind
  filters: Record<string, unknown>
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function onExport() {
    setBusy(true)
    setMessage(null)
    try {
      const exportFilters = Object.fromEntries(
        Object.entries(filters).filter(([key]) => key !== "page" && key !== "page_size"),
      )
      const payload = await exportSalesIntelligenceReport({
        report_kind: reportKind,
        ...exportFilters,
      })
      downloadReportCsv(`sales-${reportKind}-utc.csv`, payload.csv)
      setMessage(
        payload.truncated
          ? `Exported ${payload.row_count} of ${payload.total_count} authorized rows.`
          : `Exported ${payload.row_count} rows.`,
      )
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Export failed")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" variant="outline" disabled={busy} onClick={() => void onExport()}>
        {busy ? "Exporting" : "Export CSV"}
      </Button>
      {message ? (
        <p role="status" className="text-xs text-muted-foreground">
          {message}
        </p>
      ) : null}
    </div>
  )
}
