/**
 * Attendance corrections ledger — manual In/Out edits from the daily register.
 * Date filter + back link mirror the daily register chrome.
 */
import { useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { ScrollText } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  attendanceKeys,
  listAttendanceCorrections,
} from "@/lib/attendance/api"
import { formatIstDateTime, formatIstTime, istDateKey } from "@/lib/attendance/rules"

export function AttendanceCorrectionsPage() {
  useDocumentTitle("Attendance corrections")
  const [workDate, setWorkDate] = useState(() => istDateKey())

  const corrections = useQuery({
    queryKey: attendanceKeys.corrections(workDate),
    queryFn: () => listAttendanceCorrections(workDate),
  })

  const rows = corrections.data ?? []

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Attendance corrections"
        description="Audit trail of manual attendance and punch-time changes."
        action={
          <div className="flex flex-nowrap items-center gap-3">
            <label className="flex shrink-0 items-center gap-2 text-sm font-medium">
              <span className="whitespace-nowrap">Work date</span>
              <input
                type="date"
                aria-label="Work date"
                value={workDate}
                onChange={(event) => {
                  if (event.target.value) setWorkDate(event.target.value)
                }}
                className="h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              />
            </label>
            <Button asChild variant="outline" size="sm" className="h-9 shrink-0">
              <Link to="/alm">Back to ALM</Link>
            </Button>
          </div>
        }
      />

      <p className="text-sm text-muted-foreground">
        Corrections are recorded when someone edits In/Out on the{" "}
        <Link to="/alm/daily-register" className="text-[#0e6fc4] underline-offset-2 hover:underline">
          daily register
        </Link>
        .
      </p>

      {corrections.isLoading ? (
        <LoadingBlock />
      ) : corrections.isError ? (
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={ScrollText}
            title="Corrections could not be loaded"
            description={corrections.error.message}
          />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={ScrollText}
            title={`No corrections on ${workDate}`}
            description="Edit a row on the daily register to write the first correction for this day."
          />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-card ring-1 ring-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Employee</TableHead>
                <TableHead>Previous</TableHead>
                <TableHead>Corrected to</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>By</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                    {formatIstDateTime(row.created_at)}
                  </TableCell>
                  <TableCell>
                    <p className="font-medium text-navy">{row.employee_name}</p>
                    <p className="text-xs text-muted-foreground">{row.employee_code}</p>
                  </TableCell>
                  <TableCell className="text-sm tabular-nums">
                    {row.previous_first_punch_at
                      ? `${formatIstTime(row.previous_first_punch_at)}${
                          row.previous_punch_count > 1
                            ? ` – ${formatIstTime(row.previous_last_punch_at)}`
                            : ""
                        }`
                      : "—"}
                  </TableCell>
                  <TableCell className="text-sm font-medium tabular-nums">
                    {formatIstTime(row.new_first_punch_at)}
                    {row.new_last_punch_at !== row.new_first_punch_at
                      ? ` – ${formatIstTime(row.new_last_punch_at)}`
                      : ""}
                  </TableCell>
                  <TableCell className="max-w-xs text-sm">{row.reason}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {row.corrected_by_name}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  )
}
