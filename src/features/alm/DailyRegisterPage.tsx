/**
 * ALM daily register: one row per mapped employee for a chosen IST day, with the first (in)
 * and last (out) punch. Only mapped device users appear; the rest are listed on Attendance mapping.
 * Out / Complete use the shift-end window (last hour before shift end); LOP cutoffs can replace this later.
 * Managers with attendance.manage can edit In/Out; each save writes the corrections ledger.
 */
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { CalendarDays, Pencil } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { AttendanceCorrectionDialog } from "@/features/alm/AttendanceCorrectionDialog"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { attendanceKeys, listDailyPunches, type DailyPunchRow } from "@/lib/attendance/api"
import {
  ATTENDANCE_MANAGE,
  dayOutPunchAt,
  dayStatus,
  formatIstTime,
  istDateKey,
} from "@/lib/attendance/rules"
import {
  employeeKeys,
  listCurrentEmployeeShifts,
  listEmployeeDirectory,
} from "@/lib/employees/api"
import { isDeliveryAttendanceDesignation } from "@/lib/employees/rules"

type EditTarget = {
  employeeId: string
  employeeCode: string
  employeeName: string
  punch: DailyPunchRow
}

export function DailyRegisterPage() {
  useDocumentTitle("Daily register")
  const { can } = useAccess()
  const canCorrect = can(ATTENDANCE_MANAGE)
  const [workDate, setWorkDate] = useState(() => istDateKey())
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null)

  const punches = useQuery({
    queryKey: attendanceKeys.daily(workDate),
    queryFn: () => listDailyPunches(workDate),
  })
  // Shared with the Employees page, so the directory is usually cached already
  const employees = useQuery({
    queryKey: employeeKeys.directory("all"),
    queryFn: listEmployeeDirectory,
    staleTime: 5 * 60_000,
  })
  const shifts = useQuery({
    queryKey: employeeKeys.currentShifts,
    queryFn: listCurrentEmployeeShifts,
    staleTime: 5 * 60_000,
  })

  const employeeById = useMemo(
    () => new Map((employees.data ?? []).map((row) => [row.id, row])),
    [employees.data],
  )
  const shiftByEmployeeId = useMemo(
    () => new Map((shifts.data ?? []).map((row) => [row.employee_id, row])),
    [shifts.data],
  )

  // Join punches to names and sort by employee code so the register reads in order
  const rows = useMemo(
    () =>
      (punches.data ?? [])
        .map((punch) => ({
          ...punch,
          employee: employeeById.get(punch.employee_id),
          shift: shiftByEmployeeId.get(punch.employee_id),
        }))
        .sort((a, b) =>
          (a.employee?.employee_code ?? "").localeCompare(b.employee?.employee_code ?? ""),
        ),
    [punches.data, employeeById, shiftByEmployeeId],
  )

  return (
    <section className="min-w-0">
      <PageHeader
        title="Daily register"
        description="In and out punches for mapped employees on one IST day. Out counts only in the last hour before shift end. Times are IST."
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

      {punches.isLoading || employees.isLoading || shifts.isLoading ? (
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
                {canCorrect ? <TableHead className="text-right">Actions</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const statusInput = {
                  punchCount: row.punch_count,
                  lastPunchAt: row.last_punch_at,
                  firstPunchAt: row.first_punch_at,
                  allowEarlyOut: isDeliveryAttendanceDesignation(row.employee?.designation),
                  workDate: row.work_date,
                  shiftStart: row.shift?.start_time,
                  shiftEnd: row.shift?.end_time,
                }
                const status = dayStatus(statusInput)
                const outAt = dayOutPunchAt(statusInput)
                return (
                  <TableRow key={`${row.employee_id}-${row.work_date}`}>
                    <TableCell className="font-medium">
                      {row.employee?.employee_code ?? "—"}
                    </TableCell>
                    <TableCell>{row.employee?.full_name ?? "Unknown employee"}</TableCell>
                    <TableCell>{formatIstTime(row.first_punch_at)}</TableCell>
                    <TableCell>{formatIstTime(outAt)}</TableCell>
                    <TableCell>{row.punch_count}</TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={
                          status.label === "Complete"
                            ? "success"
                            : status.needsAttention
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {status.label}
                      </StatusBadge>
                    </TableCell>
                    {canCorrect ? (
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Edit attendance for ${row.employee?.full_name ?? row.employee_id}`}
                          onClick={() =>
                            setEditTarget({
                              employeeId: row.employee_id,
                              employeeCode: row.employee?.employee_code ?? "—",
                              employeeName: row.employee?.full_name ?? "Unknown employee",
                              punch: {
                                employee_id: row.employee_id,
                                work_date: row.work_date,
                                first_punch_at: row.first_punch_at,
                                last_punch_at: row.last_punch_at,
                                punch_count: row.punch_count,
                              },
                            })
                          }
                        >
                          <Pencil className="size-4" />
                          <span className="ml-1.5">Edit</span>
                        </Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {editTarget ? (
        <AttendanceCorrectionDialog
          open
          onOpenChange={(next) => {
            if (!next) setEditTarget(null)
          }}
          workDate={workDate}
          employeeId={editTarget.employeeId}
          employeeCode={editTarget.employeeCode}
          employeeName={editTarget.employeeName}
          punch={editTarget.punch}
        />
      ) : null}
    </section>
  )
}
