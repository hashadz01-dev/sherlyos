/**
 * ALM Dash — per-employee attendance and leave dashboard.
 * Attendance readers pick any staff login. Other staff see their own figures.
 * Calendar, day punches, KPIs, and punch-in graphs all read live month data.
 */
import { useEffect, useMemo, useState } from "react"
import { Link, useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Search,
  Users,
} from "lucide-react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { DeliveryAttendancePanel } from "@/features/alm/DeliveryAttendancePanel"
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
import { StaffAvatar } from "@/features/alm/StaffAvatar"
import { useStaffPhotoMap } from "@/features/alm/use-staff-photos"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { getMyProfile, myProfileKeys } from "@/lib/alm/sidebar-profile"
import {
  buildAlmDashKpis,
  buildPunchInSeries,
  buildStatusMix,
  formatPunchInAxis,
  formatPunchInTick,
  punchInAxisScale,
} from "@/lib/attendance/alm-dash"
import {
  attendanceKeys,
  listAttendanceDevices,
  listDeviceUserDailyForDate,
  listDeviceUserDailyRange,
  type DeviceUserDaily,
} from "@/lib/attendance/api"
import { mergeDeviceUserDailyByPerson, punchDeviceLabel } from "@/lib/attendance/overview"
import { attendanceRuleKeys, getAttendanceRules } from "@/lib/attendance/mercy-api"
import {
  classifyStaffMonth,
  formatShiftWindow,
  type StaffDayKind,
} from "@/lib/attendance/staff-calendar"
import {
  ATTENDANCE_READ,
  DEFAULT_SHIFT_END,
  DEFAULT_SHIFT_START,
  dayOutPunchAt,
  formatIstTime,
  istDateKey,
} from "@/lib/attendance/rules"
import {
  employeeKeys,
  listCurrentEmployeeShifts,
  listEmployeeDirectory,
} from "@/lib/employees/api"
import {
  isAttendanceExemptDesignation,
  isDeliveryAttendanceDesignation,
} from "@/lib/employees/rules"
import {
  getLeaveBalance,
  leaveKeys,
  listEmployeeLeaveInRange,
  listHolidays,
} from "@/lib/leave/api"
import {
  WEEKDAY_HEADERS,
  buildMonthGrid,
  daysInMonth,
  formatMonthHeading,
  parseDateKey,
  shiftMonth,
  toDateKey,
} from "@/lib/leave/calendar-grid"
import { formatLeaveBalance } from "@/lib/leave/rules"
import { matchesSearch } from "@/lib/masters/filters"
import { cn } from "cn"

const LEGEND: { kind: StaffDayKind; label: string; className: string }[] = [
  { kind: "present", label: "Present", className: "bg-emerald-500" },
  { kind: "half_lop", label: "½ LOP", className: "bg-amber-500" },
  { kind: "lop", label: "LOP", className: "bg-rose-500" },
  { kind: "leave", label: "Leave", className: "bg-sky-500" },
  { kind: "leave_pending", label: "Leave awaiting approval", className: "bg-sky-300" },
  { kind: "holiday", label: "Holiday", className: "bg-violet-500" },
  { kind: "off", label: "Off", className: "bg-slate-400" },
]

function dayCellClass(kind: StaffDayKind, selected: boolean): string {
  const base =
    "flex min-h-[4.75rem] flex-col rounded-lg border px-1.5 py-1.5 text-left transition"
  const selectedRing = selected ? " ring-2 ring-[#0e6fc4] ring-offset-1" : ""
  switch (kind) {
    case "present":
      return `${base} border-emerald-200 bg-emerald-50 text-emerald-950${selectedRing}`
    case "half_lop":
      return `${base} border-amber-200 bg-amber-50 text-amber-950${selectedRing}`
    case "lop":
      return `${base} border-rose-200 bg-rose-50 text-rose-950${selectedRing}`
    case "leave":
      return `${base} border-sky-200 bg-sky-50 text-sky-950${selectedRing}`
    case "leave_pending":
      return `${base} border-sky-100 bg-sky-50/70 text-sky-900${selectedRing}`
    case "holiday":
      return `${base} border-violet-200 bg-violet-50 text-violet-950${selectedRing}`
    case "off":
      return `${base} border-slate-200 bg-slate-100 text-slate-700${selectedRing}`
    default:
      return `${base} border-border bg-white text-navy hover:bg-slate-50${selectedRing}`
  }
}

export function AlmDashPage() {
  useDocumentTitle("ALM Dash")
  const access = useAccess()
  const canPickStaff = access.can(ATTENDANCE_READ)
  const [searchParams, setSearchParams] = useSearchParams()
  const empParam = searchParams.get("emp")

  const todayKey = istDateKey()
  const todayParts = parseDateKey(todayKey)
  const [year, setYear] = useState(todayParts.year)
  const [month, setMonth] = useState(todayParts.month)
  const [search, setSearch] = useState("")
  const [loginOnly, setLoginOnly] = useState(true)
  const [selectedDate, setSelectedDate] = useState(todayKey)

  const fromDate = toDateKey(year, month, 1)
  const toDate = toDateKey(year, month, daysInMonth(year, month))

  const ownProfile = useQuery({
    queryKey: myProfileKeys.month(fromDate, toDate, "all"),
    queryFn: () => getMyProfile(fromDate, toDate, "all"),
    enabled: !canPickStaff,
  })

  const employees = useQuery({
    queryKey: employeeKeys.directory("all"),
    queryFn: listEmployeeDirectory,
    staleTime: 5 * 60_000,
    enabled: canPickStaff,
  })
  const shifts = useQuery({
    queryKey: employeeKeys.currentShifts,
    queryFn: listCurrentEmployeeShifts,
    staleTime: 5 * 60_000,
    enabled: canPickStaff,
  })
  const holidays = useQuery({
    queryKey: leaveKeys.holidays(year),
    queryFn: () => listHolidays(year),
    staleTime: 5 * 60_000,
  })
  const attendanceRules = useQuery({
    queryKey: attendanceRuleKeys.all,
    queryFn: getAttendanceRules,
  })
  const devices = useQuery({
    queryKey: attendanceKeys.devices,
    queryFn: listAttendanceDevices,
    enabled: canPickStaff,
    staleTime: 5 * 60_000,
  })

  const staffRows = useMemo(() => {
    const rows = (employees.data ?? []).filter((row) => row.status === "active")
    const loginRows = loginOnly ? rows.filter((row) => row.login_linked) : rows
    return loginRows.sort((a, b) => a.full_name.localeCompare(b.full_name))
  }, [employees.data, loginOnly])

  const filteredStaff = useMemo(
    () =>
      staffRows.filter((row) =>
        matchesSearch(search, [
          row.full_name,
          row.employee_code,
          row.designation,
          row.email ?? "",
        ]),
      ),
    [staffRows, search],
  )
  const staffPhotos = useStaffPhotoMap(filteredStaff.map((row) => row.photo_path))

  const selectedId = useMemo(() => {
    if (!canPickStaff) return ownProfile.data?.employee?.id ?? null
    if (empParam && staffRows.some((row) => row.id === empParam)) return empParam
    return filteredStaff[0]?.id ?? staffRows[0]?.id ?? null
  }, [canPickStaff, ownProfile.data?.employee?.id, empParam, staffRows, filteredStaff])

  const selectedEmployee = canPickStaff
    ? (staffRows.find((row) => row.id === selectedId) ??
      employees.data?.find((row) => row.id === selectedId) ??
      null)
    : ownProfile.data?.employee
      ? {
          id: ownProfile.data.employee.id,
          full_name: ownProfile.data.employee.full_name,
          employee_code: ownProfile.data.employee.employee_code,
          designation: ownProfile.data.employee.designation,
          photo_path: ownProfile.data.employee.photo_path,
          login_linked: true,
          email: ownProfile.data.login?.email ?? ownProfile.data.employee.email ?? null,
        }
      : null

  useEffect(() => {
    if (!canPickStaff || !selectedId) return
    if (empParam === selectedId) return
    setSearchParams({ emp: selectedId }, { replace: true })
  }, [canPickStaff, selectedId, empParam, setSearchParams])

  const staffPunches = useQuery({
    queryKey: attendanceKeys.staffMonth(selectedId ?? "none", fromDate, toDate),
    enabled: canPickStaff && Boolean(selectedId),
    queryFn: async () => {
      const rows = await listDeviceUserDailyRange(fromDate, toDate)
      return mergeDeviceUserDailyByPerson(rows).filter(
        (row) => row.employee_id === selectedId,
      )
    },
  })

  const leaveRows = useQuery({
    queryKey: leaveKeys.employeeMonth(selectedId ?? "none", fromDate, toDate),
    enabled: canPickStaff && Boolean(selectedId),
    queryFn: () => listEmployeeLeaveInRange(selectedId!, fromDate, toDate),
  })

  const leaveBalance = useQuery({
    queryKey: leaveKeys.balance(selectedId, year),
    enabled: Boolean(selectedId),
    queryFn: () => getLeaveBalance({ employeeId: selectedId, year }),
  })

  const dayPunches = useQuery({
    queryKey: ["attendance", "alm-dash-day", selectedId ?? "none", selectedDate],
    enabled: canPickStaff && Boolean(selectedId),
    queryFn: async () => {
      const rows = await listDeviceUserDailyForDate(selectedDate)
      return rows.filter((row) => row.employee_id === selectedId)
    },
  })

  const punchExempt = isAttendanceExemptDesignation(
    canPickStaff
      ? selectedEmployee && "designation" in selectedEmployee
        ? selectedEmployee.designation
        : null
      : ownProfile.data?.employee?.designation,
  )

  const shift = canPickStaff
    ? (shifts.data ?? []).find((row) => row.employee_id === selectedId)
    : ownProfile.data?.shift
  const shiftStart = shift?.start_time ?? DEFAULT_SHIFT_START
  const shiftEnd = shift?.end_time ?? DEFAULT_SHIFT_END

  const punchByDate = useMemo(() => {
    const map = new Map<string, DeviceUserDaily | { first_punch_at: string; last_punch_at: string; punch_count: number; work_date: string }>()
    const rows = canPickStaff ? (staffPunches.data ?? []) : (ownProfile.data?.punches ?? [])
    for (const row of rows) {
      map.set(row.work_date, row)
    }
    return map
  }, [canPickStaff, staffPunches.data, ownProfile.data?.punches])

  const holidayRows = useMemo(
    () =>
      canPickStaff
        ? (holidays.data ?? [])
        : (ownProfile.data?.holidays ?? holidays.data ?? []),
    [canPickStaff, holidays.data, ownProfile.data?.holidays],
  )
  const leaveApplications = useMemo(
    () =>
      canPickStaff
        ? (leaveRows.data ?? [])
        : (ownProfile.data?.leave_applications ?? []),
    [canPickStaff, leaveRows.data, ownProfile.data?.leave_applications],
  )

  const dayViews = useMemo(() => {
    const grid = buildMonthGrid(year, month)
    const dateKeys = grid.flatMap((cell) => (cell.dateKey ? [cell.dateKey] : []))
    const classified = classifyStaffMonth({
      dateKeys,
      todayKey,
      punches: punchByDate,
      holidays: holidayRows,
      leaveApplications,
      shiftStart,
      shiftEnd,
      rules: attendanceRules.data,
      allowEarlyOut: isDeliveryAttendanceDesignation(selectedEmployee?.designation),
    })
    if (!punchExempt) return classified
    const views = new Map(classified)
    for (const [dateKey, view] of classified) {
      if (view.kind === "lop" || view.kind === "half_lop" || view.label === "No punch") {
        views.set(dateKey, { ...view, kind: "empty", label: "" })
      }
    }
    return views
  }, [
    year,
    month,
    todayKey,
    punchByDate,
    holidayRows,
    leaveApplications,
    shiftStart,
    shiftEnd,
    attendanceRules.data,
    punchExempt,
    selectedEmployee?.designation,
  ])

  const kpis = useMemo(() => buildAlmDashKpis([...dayViews.values()]), [dayViews])
  const punchSeries = useMemo(
    () => buildPunchInSeries([...dayViews.values()], punchByDate),
    [dayViews, punchByDate],
  )
  const punchAxis = useMemo(() => punchInAxisScale(punchSeries), [punchSeries])
  const statusMix = useMemo(() => buildStatusMix(kpis), [kpis])
  const selectedView = dayViews.get(selectedDate) ?? null
  const selectedPunch = punchByDate.get(selectedDate) ?? null
  const grid = useMemo(() => buildMonthGrid(year, month), [year, month])
  const todayView = dayViews.get(todayKey) ?? null
  const leaveChip = formatLeaveBalance(leaveBalance.data?.entitled, leaveBalance.data?.used)
  const loadingDash =
    holidays.isLoading ||
    attendanceRules.isLoading ||
    (canPickStaff
      ? employees.isLoading || staffPunches.isLoading || leaveRows.isLoading
      : ownProfile.isLoading)

  function goMonth(delta: number) {
    const next = shiftMonth(year, month, delta)
    setYear(next.year)
    setMonth(next.month)
    // Keep the punch record on a day that belongs to the month now on screen.
    const monthStart = toDateKey(next.year, next.month, 1)
    const monthEnd = toDateKey(next.year, next.month, daysInMonth(next.year, next.month))
    if (selectedDate < monthStart || selectedDate > monthEnd) {
      setSelectedDate(
        todayKey >= monthStart && todayKey <= monthEnd ? todayKey : monthStart,
      )
    }
  }

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="ALM Dash"
        description="Attendance and leave dashboard for each employee login — calendar, day punches, KPIs, and punch-in graphs."
      />

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {canPickStaff ? (
          <aside
            aria-label="Employee logins"
            className="flex h-[min(24rem,55vh)] w-full shrink-0 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border lg:sticky lg:top-4 lg:h-[calc(100vh-7.5rem)] lg:w-[22rem]"
          >
            <div className="shrink-0 space-y-2 border-b border-border p-3">
              <p className="text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                Employee logins
              </p>
              <label className="relative block">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search employee logins"
                  placeholder="Search name, code, or email"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className="h-10 w-full rounded-lg border border-input bg-transparent pr-3 pl-9 text-sm"
                />
              </label>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={loginOnly}
                  onChange={(event) => setLoginOnly(event.target.checked)}
                />
                Show linked logins only
              </label>
            </div>
            {employees.isLoading ? (
              <LoadingBlock />
            ) : employees.isError ? (
              <EmptyState
                icon={Users}
                title="Employee list could not be loaded"
                description={employees.error.message}
              />
            ) : filteredStaff.length === 0 ? (
              <EmptyState
                icon={Users}
                title="No employee logins match"
                description="Link a login on Employees, or clear the login filter."
              />
            ) : (
              <ul className="panel-scroll min-h-0 flex-1 divide-y divide-border overflow-y-auto overscroll-y-contain">
                {filteredStaff.map((row) => {
                  const active = row.id === selectedId
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => setSearchParams({ emp: row.id })}
                        className={cn(
                          "flex w-full items-center gap-3 px-3 py-2.5 text-left transition",
                          active ? "bg-[#eef6fc]" : "hover:bg-slate-50",
                        )}
                      >
                        <StaffAvatar
                          name={row.full_name}
                          photoPath={row.photo_path}
                          photoUrl={
                            row.photo_path ? (staffPhotos.get(row.photo_path) ?? null) : null
                          }
                          active={active}
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-navy">
                            {row.full_name}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {row.employee_code} · {row.designation}
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {row.login_linked ? row.email || "Login linked" : "No login"}
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </aside>
        ) : null}

        <div className="min-w-0 flex-1 space-y-4">
          {!selectedEmployee ? (
            <div className="rounded-2xl bg-card p-6 ring-1 ring-border">
              {loadingDash ? (
                <LoadingBlock label="Loading ALM Dash…" />
              ) : (
                <EmptyState
                  icon={Users}
                  title="Pick an employee"
                  description="Choose a login from the list to open that person’s attendance and leave dashboard."
                />
              )}
            </div>
          ) : (
            <>
              <header className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-navy">{selectedEmployee.full_name}</h2>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {selectedEmployee.employee_code} · {selectedEmployee.designation} ·{" "}
                      {formatShiftWindow(shiftStart, shiftEnd)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {selectedEmployee.login_linked
                        ? selectedEmployee.email || "Login linked"
                        : "No login linked"}
                      {canPickStaff ? (
                        <>
                          {" · "}
                          <Link
                            to={`/employees/${selectedEmployee.id}`}
                            className="text-[#0e6fc4] underline-offset-2 hover:underline"
                          >
                            HR profile
                          </Link>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <StatusBadge tone="info">Leave {leaveChip}</StatusBadge>
                    {todayView ? (
                      <StatusBadge tone={todayView.kind === "present" ? "success" : "warning"}>
                        Today · {todayView.label || "—"}
                      </StatusBadge>
                    ) : null}
                  </div>
                </div>
              </header>

              {loadingDash ? <LoadingBlock label="Loading attendance…" /> : null}

              {isDeliveryAttendanceDesignation(selectedEmployee.designation) ? (
                <DeliveryAttendancePanel
                  employeeId={selectedEmployee.id}
                  workDate={selectedDate}
                />
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                <KpiCard label="Present" value={punchExempt ? "—" : String(kpis.present)} />
                <KpiCard label="½ LOP" value={punchExempt ? "—" : String(kpis.halfLop)} />
                <KpiCard label="LOP" value={punchExempt ? "—" : String(kpis.lop)} />
                <KpiCard label="Leave days" value={String(kpis.leave)} />
                <KpiCard label="Casual leave" value={leaveChip} />
              </div>

              <section className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Previous month"
                    onClick={() => goMonth(-1)}
                  >
                    <ChevronLeft className="size-4" />
                  </Button>
                  <div className="text-center">
                    <p className="text-base font-semibold text-navy">
                      {formatMonthHeading(year, month)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {punchExempt
                        ? "Leave-only calendar"
                        : `${kpis.present} present · ${kpis.halfLop} ½ LOP · ${kpis.lop} LOP · ${kpis.leave} leave`}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Next month"
                    onClick={() => goMonth(1)}
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                </div>

                <div className="overflow-x-auto">
                  <div className="grid min-w-[40rem] grid-cols-7 gap-1.5">
                    {WEEKDAY_HEADERS.map((label) => (
                      <div
                        key={label}
                        className="px-1 pb-1 text-center text-[11px] font-semibold tracking-[0.12em] text-muted-foreground"
                      >
                        {label}
                      </div>
                    ))}
                    {grid.map((cell, index) => {
                      if (!cell.dateKey) {
                        return <div key={`pad-${index}`} className="min-h-[4.75rem]" />
                      }
                      const view = dayViews.get(cell.dateKey)!
                      return (
                        <button
                          key={cell.dateKey}
                          type="button"
                          onClick={() => setSelectedDate(cell.dateKey!)}
                          className={dayCellClass(view.kind, cell.dateKey === selectedDate)}
                        >
                          <span className="text-sm font-semibold">{cell.dayOfMonth}</span>
                          {view.inTime ? (
                            <span className="mt-1 text-[10px] leading-tight tabular-nums">
                              {view.label !== "Present" ? `${view.label} · ` : ""}
                              {view.inTime}
                              {view.outTime ? ` – ${view.outTime}` : ""}
                            </span>
                          ) : view.label ? (
                            <span className="mt-1 text-[10px] font-medium leading-tight">
                              {view.label}
                            </span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {selectedView ? (
                  <p className="mt-3 text-sm text-muted-foreground">
                    {selectedDate}:{" "}
                    <span className="font-medium text-foreground">{selectedView.label || "—"}</span>
                    {selectedView.inTime
                      ? ` · ${selectedView.inTime}${selectedView.outTime ? ` – ${selectedView.outTime}` : ""}`
                      : ""}
                    {selectedView.holidayName ? ` · ${selectedView.holidayName}` : ""}
                  </p>
                ) : null}

                <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
                  {LEGEND.map((item) => (
                    <li key={item.kind} className="inline-flex items-center gap-1.5">
                      <span className={cn("size-2.5 rounded-full", item.className)} />
                      {item.label}
                    </li>
                  ))}
                </ul>
              </section>

              <section className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
                <div className="mb-3 flex items-center gap-2">
                  <Clock3 className="size-4 text-[#0e6fc4]" />
                  <div>
                    <h3 className="text-sm font-semibold text-navy">Punch-in record · {selectedDate}</h3>
                    <p className="text-xs text-muted-foreground">
                      IST punches for the selected calendar day.
                    </p>
                  </div>
                </div>
                {punchExempt ? (
                  <p className="text-sm text-muted-foreground">
                    Owner designation is leave-only. Punch records stay hidden.
                  </p>
                ) : canPickStaff && dayPunches.isLoading ? (
                  <LoadingBlock />
                ) : canPickStaff && (dayPunches.data?.length ?? 0) > 0 ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Device</TableHead>
                        <TableHead>In</TableHead>
                        <TableHead>Out</TableHead>
                        <TableHead>Punches</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(dayPunches.data ?? []).map((row) => {
                        const device = (devices.data ?? []).find(
                          (item) => item.serial_number === row.device_serial,
                        )
                        return (
                        <TableRow key={`${row.device_serial}-${row.device_user_id}`}>
                          <TableCell>
                            {punchDeviceLabel(
                              device?.device_name ?? row.device_serial,
                              device?.location ?? null,
                            )}
                          </TableCell>
                          <TableCell>{formatIstTime(row.first_punch_at)}</TableCell>
                          <TableCell>
                            {formatIstTime(
                              dayOutPunchAt({
                                punchCount: row.punch_count,
                                lastPunchAt: row.last_punch_at,
                                firstPunchAt: row.first_punch_at,
                                allowEarlyOut: isDeliveryAttendanceDesignation(
                                  selectedEmployee.designation,
                                ),
                                workDate: row.work_date,
                                shiftStart,
                                shiftEnd,
                              }),
                            )}
                          </TableCell>
                          <TableCell>{row.punch_count}</TableCell>
                        </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                ) : selectedPunch ? (
                  <dl className="grid grid-cols-3 gap-3 text-sm">
                    <div>
                      <dt className="text-xs text-muted-foreground">In</dt>
                      <dd className="font-medium">{formatIstTime(selectedPunch.first_punch_at)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Out</dt>
                      <dd className="font-medium">
                        {formatIstTime(
                          dayOutPunchAt({
                            punchCount: selectedPunch.punch_count,
                            lastPunchAt: selectedPunch.last_punch_at,
                            firstPunchAt: selectedPunch.first_punch_at,
                            allowEarlyOut: isDeliveryAttendanceDesignation(
                              selectedEmployee.designation,
                            ),
                            workDate: selectedDate,
                            shiftStart,
                            shiftEnd,
                          }),
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Punches</dt>
                      <dd className="font-medium">{selectedPunch.punch_count}</dd>
                    </div>
                  </dl>
                ) : (
                  <EmptyState
                    icon={Clock3}
                    title="No punch on this day"
                    description={
                      selectedView?.label
                        ? `${selectedView.label}${selectedView.holidayName ? ` · ${selectedView.holidayName}` : ""}`
                        : "No device punch is recorded for this employee on the selected day."
                    }
                  />
                )}
              </section>

              {!punchExempt ? (
                <div className="grid gap-4 xl:grid-cols-2">
                  <section className="rounded-2xl bg-card p-4 ring-1 ring-border">
                    <h3 className="text-sm font-semibold text-navy">Punch-in graph</h3>
                    <p className="mb-3 text-xs text-muted-foreground">
                      First IST punch-in for each day this month.
                    </p>
                    {punchSeries.every((point) => point.punchInMinutes == null) ? (
                      <EmptyState
                        icon={CalendarDays}
                        title="No punch-in times this month"
                        description="The graph fills after mapped device punches arrive."
                      />
                    ) : (
                      <div className="h-64">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart
                            data={punchSeries}
                            margin={{ top: 16, right: 8, left: 4, bottom: 0 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                            <XAxis
                              dataKey="label"
                              tick={{ fontSize: 11, fill: "#64748b" }}
                              tickLine={false}
                              axisLine={{ stroke: "#e2e8f0" }}
                            />
                            <YAxis
                              type="number"
                              domain={punchAxis.domain}
                              ticks={punchAxis.ticks}
                              niceTicks="none"
                              tickFormatter={(value: number) => formatPunchInTick(value)}
                              tick={{ fontSize: 11, fill: "#64748b" }}
                              tickLine={false}
                              axisLine={false}
                              width={48}
                            />
                            <Tooltip
                              formatter={(value) =>
                                typeof value === "number" ? formatPunchInAxis(value) : "—"
                              }
                              labelFormatter={(label) => `Day ${label}`}
                            />
                            <Line
                              type="monotone"
                              dataKey="punchInMinutes"
                              name="Punch-in"
                              stroke="#0e6fc4"
                              strokeWidth={2}
                              dot={{ r: 3 }}
                              connectNulls={false}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </section>

                  <section className="rounded-2xl bg-card p-4 ring-1 ring-border">
                    <h3 className="text-sm font-semibold text-navy">Attendance mix</h3>
                    <p className="mb-3 text-xs text-muted-foreground">
                      Present, ½ LOP, LOP, and leave days this month.
                    </p>
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={statusMix} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                          <XAxis
                            dataKey="name"
                            tick={{ fontSize: 11, fill: "#64748b" }}
                            tickLine={false}
                            axisLine={{ stroke: "#e2e8f0" }}
                          />
                          <YAxis
                            allowDecimals={false}
                            tick={{ fontSize: 11, fill: "#64748b" }}
                            tickLine={false}
                            axisLine={false}
                            width={36}
                          />
                          <Tooltip />
                          <Bar dataKey="days" name="Days" radius={[6, 6, 0, 0]}>
                            {statusMix.map((row) => (
                              <Cell key={row.name} fill={row.fill} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </section>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function KpiCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-card px-4 py-3 ring-1 ring-border">
      <p className="text-xs font-medium tracking-[0.08em] text-muted-foreground uppercase">
        {label}
      </p>
      <p className="mt-1 text-2xl font-semibold text-navy">{value}</p>
    </div>
  )
}
