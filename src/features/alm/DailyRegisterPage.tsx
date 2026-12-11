/**
 * ALM daily register: one row per mapped employee for a chosen IST day, with the first (in)
 * and last (out) punch. Only mapped device users appear; the rest are listed on Attendance mapping.
 */
import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { CalendarDays } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { attendanceKeys, listDailyPunches } from "@/lib/attendance/api"
import { dayStatus, formatIstTime, istDateKey } from "@/lib/attendance/rules"
import { employeeKeys, listEmployeeDirectory } from "@/lib/employees/api"

export function DailyRegisterPage() {
  useDocumentTitle("Daily register")
  const [workDate, setWorkDate] = useState(() => istDateKey())

  const punches = useQuery({
    queryKey: attendanceKeys.daily(workDate),
    queryFn: () => listDailyPunches(workDate),
  })
  // Shared with the Employees page, so the directory is usually cached already
  const employees = useQuery({
    queryKey: employeeKeys.directory("all"),
    queryFn: listEmployeeDirectory,
  })

  const employeeById = useMemo(
    () => new Map((employees.data ?? []).map((row) => [row.id, row])),
    [employees.data],
  )

  // Join punches to names and sort by employee code so the register reads in order
  const rows = useMemo(
    () =>
      (punches.data ?? [])
        .map((punch) => ({
          ...punch,
          employee: employeeById.get(punch.employee_id),
        }))
        .sort((a, b) =>
          (a.employee?.employee_code ?? "").localeCompare(b.employee?.employee_code ?? ""),
        ),
    [punches.data, employeeById],
  )

  return (
    <section className="min-w-0">
      <PageHeader
        title="Daily register"
        description="In and out punches for mapped employees on one IST day. Times are IST."
        action={
          <label className="grid gap-1.5 text-sm font-medium">
            <span className="leading-none">Work date</span>
            <input
              type="date"
              aria-label="Work date"
              value={workDate}
              onChange={(event) => {
                if (event.target.value) setWorkDate(event.target.value)
              }}
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
            />
          </label>
        }
      />

      {punches.isLoading || employees.isLoading ? (
        <LoadingBlock />
      ) : punches.isError ? (
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={CalendarDays}
            title="Register could not be loaded"
            description={punches.error.message}
          />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={CalendarDays}
            title="No mapped punches on this day"
            description="Punches show here once their device user ID is mapped to an employee on the Attendance mapping screen."
          />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-card ring-1 ring-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee ID</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>In</TableHead>
                <TableHead>Out</TableHead>
                <TableHead>Punches</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const status = dayStatus(row.punch_count)
                return (
                  <TableRow key={`${row.employee_id}-${row.work_date}`}>
                    <TableCell className="font-medium">
                      {row.employee?.employee_code ?? "—"}
                    </TableCell>
                    <TableCell>{row.employee?.full_name ?? "Unknown employee"}</TableCell>
                    <TableCell>{formatIstTime(row.first_punch_at)}</TableCell>
                    <TableCell>
                      {row.punch_count > 1 ? formatIstTime(row.last_punch_at) : "—"}
                    </TableCell>
                    <TableCell>{row.punch_count}</TableCell>
                    <TableCell>
                      <StatusBadge tone={status.needsAttention ? "warning" : "success"}>
                        {status.label}
                      </StatusBadge>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  )
}
