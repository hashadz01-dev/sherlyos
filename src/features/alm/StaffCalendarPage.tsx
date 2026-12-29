/**
 * ALM Staff calendar — pick an employee, then see their month as present / LOP /
 * leave / holiday / weekly off, driven by punches + leave + holiday calendar.
 */
import { useEffect, useMemo, useState } from "react"
import { Link, useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { CalendarDays, ChevronLeft, ChevronRight, Search, Users } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { StaffAvatar } from "@/features/alm/StaffAvatar"
import { useStaffPhotoMap } from "@/features/alm/use-staff-photos"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  attendanceKeys,
  listDeviceUserDailyRange,
  type DeviceUserDaily,
} from "@/lib/attendance/api"
import { mergeDeviceUserDailyByPerson } from "@/lib/attendance/overview"
import { attendanceRuleKeys, getAttendanceRules } from "@/lib/attendance/mercy-api"
import {
  classifyStaffMonth,
  countPresentDays,
  formatShiftWindow,
  type StaffDayKind,
} from "@/lib/attendance/staff-calendar"
import { istDateKey } from "@/lib/attendance/rules"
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
    "flex min-h-[5.25rem] flex-col rounded-lg border px-1.5 py-1.5 text-left transition"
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
    case "future":
    case "empty":
    default:
      return `${base} border-border bg-white text-navy hover:bg-slate-50${selectedRing}`
  }
}

export function StaffCalendarPage() {
  useDocumentTitle("Staff calendar")
  const [searchParams, setSearchParams] = useSearchParams()
  const empParam = searchParams.get("emp")

  const todayKey = istDateKey()
  const todayParts = parseDateKey(todayKey)
  const [year, setYear] = useState(todayParts.year)
  const [month, setMonth] = useState(todayParts.month)
  const [search, setSearch] = useState("")
  const [selectedDate, setSelectedDate] = useState(todayKey)

  const fromDate = toDateKey(year, month, 1)
  const toDate = toDateKey(year, month, daysInMonth(year, month))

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
  const holidays = useQuery({
    queryKey: leaveKeys.holidays(year),
    queryFn: () => listHolidays(year),
    staleTime: 5 * 60_000,
  })
  const attendanceRules = useQuery({
    queryKey: attendanceRuleKeys.all,
    queryFn: getAttendanceRules,
  })

  const activeStaff = useMemo(
    () =>
      (employees.data ?? [])
        .filter(
          (row) =>
            row.status === "active" && !isAttendanceExemptDesignation(row.designation),
        )
        // Name order matches the familiar staff-picker sidebar.
        .sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [employees.data],
  )

  const filteredStaff = useMemo(
    () =>
      activeStaff.filter((row) =>
        matchesSearch(search, [row.full_name, row.employee_code, row.designation]),
      ),
    [activeStaff, search],
  )
  const staffPhotos = useStaffPhotoMap(filteredStaff.map((row) => row.photo_path))

  const selectedId = useMemo(() => {
    if (empParam && activeStaff.some((row) => row.id === empParam)) return empParam
    return filteredStaff[0]?.id ?? activeStaff[0]?.id ?? null
  }, [empParam, activeStaff, filteredStaff])

  const selectedEmployee = activeStaff.find((row) => row.id === selectedId) ?? null
  const shift = (shifts.data ?? []).find((row) => row.employee_id === selectedId)

  // Keep ?emp= in sync when the directory loads or the user picks someone.
  useEffect(() => {
    if (!selectedId) return
    if (empParam === selectedId) return
    setSearchParams({ emp: selectedId }, { replace: true })
  }, [selectedId, empParam, setSearchParams])

  const punches = useQuery({
    queryKey: attendanceKeys.staffMonth(selectedId ?? "none", fromDate, toDate),
    enabled: Boolean(selectedId),
    queryFn: async () => {
      const rows = await listDeviceUserDailyRange(fromDate, toDate)
      return mergeDeviceUserDailyByPerson(rows).filter(
        (row) => row.employee_id === selectedId,
      )
    },
  })

  const leaveRows = useQuery({
    queryKey: leaveKeys.employeeMonth(selectedId ?? "none", fromDate, toDate),
    enabled: Boolean(selectedId),
    queryFn: () => listEmployeeLeaveInRange(selectedId!, fromDate, toDate),
  })

  const punchByDate = useMemo(() => {
    const map = new Map<string, DeviceUserDaily>()
    for (const row of punches.data ?? []) {
      map.set(row.work_date, row)
    }
    return map
  }, [punches.data])

  const dayViews = useMemo(() => {
    const grid = buildMonthGrid(year, month)
    const dateKeys = grid.flatMap((cell) => (cell.dateKey ? [cell.dateKey] : []))
    return classifyStaffMonth({
      dateKeys,
      todayKey,
      punches: punchByDate,
      holidays: holidays.data ?? [],
      leaveApplications: leaveRows.data ?? [],
      shiftStart: shift?.start_time,
      shiftEnd: shift?.end_time,
      rules: attendanceRules.data,
      allowEarlyOut: isDeliveryAttendanceDesignation(selectedEmployee?.designation),
    })
  }, [
    year,
    month,
    todayKey,
    punchByDate,
    holidays.data,
    leaveRows.data,
    shift?.start_time,
    shift?.end_time,
    attendanceRules.data,
    selectedEmployee?.designation,
  ])

  const presentCount = useMemo(
    () => countPresentDays([...dayViews.values()]),
    [dayViews],
  )

  const selectedView = dayViews.get(selectedDate) ?? null
  const grid = useMemo(() => buildMonthGrid(year, month), [year, month])

  function goMonth(delta: number) {
    const next = shiftMonth(year, month, delta)
    setYear(next.year)
    setMonth(next.month)
  }

  function selectEmployee(id: string) {
    setSearchParams({ emp: id })
  }

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Staff calendar"
        description="One employee’s month — punches, leave, Sundays, and company holidays."
      />

      {/* Staff picker sidebar (left) + month board (right). List scrolls in its own panel. */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <aside
          aria-label="Staff list"
          className="flex h-[min(24rem,55vh)] w-full shrink-0 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border lg:sticky lg:top-4 lg:h-[calc(100vh-7.5rem)] lg:w-[22rem]"
        >
          <div className="shrink-0 border-b border-border p-3">
            <p className="mb-2 text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
              Staff
            </p>
            <label className="relative block">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search staff"
                placeholder="Search staff"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-10 w-full rounded-lg border border-input bg-transparent pr-3 pl-9 text-sm"
              />
            </label>
          </div>
          {employees.isLoading ? (
            <LoadingBlock />
          ) : employees.isError ? (
            <EmptyState
              icon={Users}
              title="Staff list could not be loaded"
              description={employees.error.message}
            />
          ) : filteredStaff.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No staff match"
              description="Try another search, or map device users under Attendance mapping."
            />
          ) : (
            <ul className="panel-scroll min-h-0 flex-1 divide-y divide-border overflow-y-auto overscroll-y-contain">
              {filteredStaff.map((row) => {
                const active = row.id === selectedId
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => selectEmployee(row.id)}
                      className={cn(
                        "flex w-full items-center gap-3 px-3 py-2.5 text-left transition",
                        active ? "bg-[#eef6fc]" : "hover:bg-slate-50",
                      )}
                    >
                      <StaffAvatar
                        name={row.full_name}
                        photoPath={row.photo_path}
                        photoUrl={row.photo_path ? (staffPhotos.get(row.photo_path) ?? null) : null}
                        active={active}
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-navy">
                          {row.full_name}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {row.employee_code} · {row.designation}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </aside>

        {/* Month board */}
        <div className="min-w-0 flex-1 rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
          {!selectedEmployee ? (
            <EmptyState
              icon={CalendarDays}
              title="Pick a staff member"
              description="Choose someone from the list to open their calendar."
            />
          ) : (
            <>
              <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-navy">
                    {selectedEmployee.full_name}
                  </h2>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {formatShiftWindow(shift?.start_time, shift?.end_time)} ·{" "}
                    <Link
                      to={`/employees/${selectedEmployee.id}`}
                      className="text-[#0e6fc4] underline-offset-2 hover:underline"
                    >
                      Profile
                    </Link>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {LEGEND.filter((item) =>
                    ["present", "half_lop", "lop", "leave"].includes(item.kind),
                  ).map((item) => (
                    <span
                      key={item.kind}
                      className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700"
                    >
                      <span className={cn("size-2 rounded-full", item.className)} />
                      {item.label}
                    </span>
                  ))}
                </div>
              </header>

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
                    {presentCount} present day{presentCount === 1 ? "" : "s"} this month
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

              {punches.isLoading || leaveRows.isLoading || holidays.isLoading || attendanceRules.isLoading ? (
                <LoadingBlock />
              ) : (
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
                        return <div key={`pad-${index}`} className="min-h-[5.25rem]" />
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
                          {view.kind === "present" || view.kind === "half_lop" || (view.kind === "lop" && view.inTime) ? (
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
                          {view.holidayName && view.kind !== "holiday" ? (
                            <span className="mt-0.5 line-clamp-1 text-[9px] opacity-70">
                              {view.holidayName}
                            </span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {selectedView ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  {selectedDate}:{" "}
                  <span className="font-medium text-foreground">
                    {selectedView.label || "—"}
                  </span>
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
            </>
          )}
        </div>
      </div>
    </section>
  )
}
