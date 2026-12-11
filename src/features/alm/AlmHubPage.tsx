/**
 * ALM Overview dashboard — punch-based KPIs, trends, attention lists, and
 * punch-in device breakdown (Office / Godown). Leave / LOP registers are not
 * live yet, so those figures stay at zero until those modules ship.
 *
 * When the holiday calendar marks the selected day, the godown is closed and
 * attendance is not required there — a banner says so above the KPI strip.
 */
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import {
  Ban,
  CircleDot,
  Clock3,
  Fingerprint,
  UserRoundX,
  Users,
  type LucideIcon,
} from "lucide-react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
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
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  attendanceKeys,
  listAttendanceDevices,
  listDeviceUserDailyForDate,
  listDeviceUserDailyRange,
} from "@/lib/attendance/api"
import {
  buildAttentionRows,
  buildDeviceBreakdown,
  buildOverviewKpis,
  buildRecentPunchRows,
  buildTrendSeries,
  filterDayRowsByDevice,
  findHolidayCoveringDate,
  formatOverviewDayLabel,
  godownHolidayBannerText,
  isGodownPunchDevice,
  listIstDateKeys,
  mergeDeviceUserDailyByPerson,
  punchDeviceLabel,
  shiftIstDateKey,
} from "@/lib/attendance/overview"
import { formatIstTime, istDateKey } from "@/lib/attendance/rules"
import { employeeKeys, listEmployeeDirectory } from "@/lib/employees/api"
import { leaveKeys, listHolidays } from "@/lib/leave/api"
import { LEAVE_READ } from "@/lib/leave/rules"
import { useAccess } from "@/lib/access/use-access"
import { cn } from "cn"

type KpiTone = "default" | "success" | "warning" | "danger" | "info"

type KpiCard = {
  key: string
  label: string
  value: number
  icon: LucideIcon
  tone: KpiTone
  /** Optional deep-link when the KPI opens a filtered list elsewhere. */
  to?: string
}

const actionLinks = [
  { to: "/alm/daily-register", label: "Today's attendance register" },
  { to: "/alm/corrections", label: "Attendance corrections" },
  { to: "/alm/punch-attendance", label: "Attendance mapping" },
  { to: "/alm/leave", label: "Leave & Applications" },
  { to: "/alm/holidays", label: "Holiday calendar" },
] as const

export function AlmHubPage() {
  useDocumentTitle("ALM Overview", "Attendance overview for the selected IST day.")
  const { can } = useAccess()
  const canReadHolidays = can(LEAVE_READ)
  const [workDate, setWorkDate] = useState(() => istDateKey())
  const [deviceSerial, setDeviceSerial] = useState<string | "all">("all")

  const fromDate = shiftIstDateKey(workDate, -9)
  const holidayYear = Number(workDate.slice(0, 4))
  const dateKeys = useMemo(
    () => listIstDateKeys(fromDate, workDate),
    [fromDate, workDate],
  )

  const employees = useQuery({
    queryKey: employeeKeys.directory("all"),
    queryFn: listEmployeeDirectory,
  })
  const devices = useQuery({
    queryKey: attendanceKeys.devices,
    queryFn: listAttendanceDevices,
  })
  const dayPunches = useQuery({
    queryKey: attendanceKeys.deviceUsersDay(workDate),
    queryFn: () => listDeviceUserDailyForDate(workDate),
  })
  const rangePunches = useQuery({
    queryKey: attendanceKeys.deviceUsersRange(fromDate, workDate),
    queryFn: () => listDeviceUserDailyRange(fromDate, workDate),
  })
  // Holiday calendar needs leave.read; skip quietly when the viewer only has attendance.
  const holidays = useQuery({
    queryKey: leaveKeys.holidays(holidayYear),
    queryFn: () => listHolidays(holidayYear),
    enabled: canReadHolidays,
  })

  const loading =
    employees.isLoading ||
    devices.isLoading ||
    dayPunches.isLoading ||
    rangePunches.isLoading

  const error =
    employees.error ||
    devices.error ||
    dayPunches.error ||
    rangePunches.error

  const staff = employees.data ?? []
  const deviceList = devices.data ?? []
  // When viewing all devices, merge Office + Godown into one In/Out per person so a
  // mid-day device hop (e.g. Filiman 08:20 Office then 12:59 Godown) is not shown as In.
  const dayRows = useMemo(() => {
    const filtered = filterDayRowsByDevice(dayPunches.data ?? [], deviceSerial)
    return deviceSerial === "all"
      ? mergeDeviceUserDailyByPerson(filtered)
      : filtered
  }, [dayPunches.data, deviceSerial])
  const rangeRows = useMemo(() => {
    const filtered = filterDayRowsByDevice(rangePunches.data ?? [], deviceSerial)
    return deviceSerial === "all"
      ? mergeDeviceUserDailyByPerson(filtered)
      : filtered
  }, [rangePunches.data, deviceSerial])

  const kpis = useMemo(
    () => buildOverviewKpis(staff, dayRows, "all"),
    [staff, dayRows],
  )
  const attention = useMemo(
    () => buildAttentionRows(staff, dayRows, "all"),
    [staff, dayRows],
  )
  const recent = useMemo(
    () => buildRecentPunchRows(staff, dayRows, "all"),
    [staff, dayRows],
  )
  const trend = useMemo(() => {
    // Match overview KPIs: Owner (leave-only) is not punch staff
    const active = kpis.activeStaff
    return buildTrendSeries(dateKeys, rangeRows, active)
  }, [dateKeys, rangeRows, kpis.activeStaff])
  // Roster = lookback window so Active is not forced equal to today's Present.
  const breakdown = useMemo(
    () =>
      buildDeviceBreakdown(
        dayPunches.data ?? [],
        deviceList,
        rangePunches.data ?? dayPunches.data ?? [],
      ),
    [dayPunches.data, deviceList, rangePunches.data],
  )

  const coveringHoliday = useMemo(
    () => findHolidayCoveringDate(holidays.data ?? [], workDate),
    [holidays.data, workDate],
  )
  const godownHolidayMessage = godownHolidayBannerText(workDate, coveringHoliday)

  // Guest / visiting and Off / holiday tiles are out of the strip; godown holidays
  // use the banner under the leave strip instead of a KPI count.
  const kpiCards: KpiCard[] = [
    {
      key: "active",
      label: "Active staff",
      value: kpis.activeStaff,
      icon: Users,
      tone: "default",
      // Opens the HR directory filtered to the same active headcount.
      to: "/employees?status=active",
    },
    { key: "present", label: "Present", value: kpis.present, icon: Fingerprint, tone: "success" },
    { key: "half", label: "½ LOP", value: kpis.halfLop, icon: CircleDot, tone: "warning" },
    { key: "lop", label: "LOP", value: kpis.lop, icon: Ban, tone: "danger" },
    { key: "leave", label: "On leave", value: kpis.onLeave, icon: UserRoundX, tone: "info" },
    { key: "pending", label: "Pending punch", value: kpis.pendingPunch, icon: Clock3, tone: "warning" },
  ]

  const selectedDevice = deviceList.find((row) => row.serial_number === deviceSerial)
  const scopeLabel =
    deviceSerial === "all"
      ? "All punch-in devices"
      : selectedDevice
        ? punchDeviceLabel(selectedDevice.device_name, selectedDevice.location)
        : "Punch-in device"

  return (
    <section className="min-w-0 space-y-5">
      <header className="flex flex-col gap-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 sm:p-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-navy sm:text-2xl">
            ALM Overview
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {formatOverviewDayLabel(workDate)}
            <span className="mx-1.5 text-slate-300" aria-hidden="true">
              ·
            </span>
            {scopeLabel}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            Present and pending punch use live device punches. Leave and LOP stay at
            zero until those registers are built.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1.5 text-sm font-medium">
            <span className="leading-none text-slate-600">Date</span>
            <input
              type="date"
              aria-label="Overview date"
              value={workDate}
              onChange={(event) => {
                if (event.target.value) setWorkDate(event.target.value)
              }}
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            <span className="leading-none text-slate-600">Punch-in device</span>
            <select
              aria-label="Punch-in device filter"
              value={deviceSerial}
              onChange={(event) =>
                setDeviceSerial(
                  event.target.value === "all" ? "all" : event.target.value,
                )
              }
              className="h-10 min-w-[14rem] rounded-lg border border-input bg-transparent px-2.5 text-sm"
            >
              <option value="all">All punch-in devices</option>
              {deviceList.map((device) => (
                <option key={device.serial_number} value={device.serial_number}>
                  {punchDeviceLabel(device.device_name, device.location)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {kpis.leaveAwaitingApproval > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 ring-1 ring-amber-200/80">
          <p className="text-sm font-medium text-amber-950">
            {kpis.leaveAwaitingApproval} leave awaiting your approval
          </p>
          <Button asChild size="sm" className="bg-amber-600 hover:bg-amber-600/90">
            <Link to="/alm/leave?tab=approvals">Open approvals</Link>
          </Button>
        </div>
      ) : (
        <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-600 ring-1 ring-slate-200/80">
          No leave awaiting approval. Leave workflows are not live yet — attendance
          mapping and the daily register are available now.
        </div>
      )}

      {/* Godown holiday notice — sits where the red mark was, under the leave strip. */}
      {godownHolidayMessage ? (
        <div
          role="status"
          className="rounded-2xl bg-sky-50 px-4 py-3 text-sm font-medium text-sky-950 ring-1 ring-sky-200/80"
        >
          {godownHolidayMessage}
        </div>
      ) : null}

      {loading ? <LoadingBlock label="Loading ALM overview" /> : null}

      {error ? (
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={Fingerprint}
            title="Overview could not be loaded"
            description={
              error instanceof Error ? error.message : "Attendance data is unavailable."
            }
          />
        </div>
      ) : null}

      {!loading && !error ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
            {kpiCards.map((card) => (
              <KpiTile
                key={card.key}
                label={card.label}
                value={card.value}
                icon={card.icon}
                tone={card.tone}
                to={card.to}
              />
            ))}
          </div>

          {/* Wired under the KPI strip so Office / Godown split is visible without scrolling past charts. */}
          <DeviceBreakdownTable
            rows={breakdown}
            deviceSerial={deviceSerial}
            godownHolidayMessage={godownHolidayMessage}
            onSelectDevice={setDeviceSerial}
          />

          <div className="grid gap-4 xl:grid-cols-2">
            <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-navy">Attendance trend</h2>
                  <p className="text-xs text-slate-500">
                    {formatTrendRange(fromDate, workDate)} · Leave/LOP lines stay at
                    zero until those modules ship
                  </p>
                </div>
                <Link to="/alm/daily-register" className="text-sm font-medium text-brand">
                  Register
                </Link>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trend} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="label"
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
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line
                      type="monotone"
                      dataKey="present"
                      name="Present"
                      stroke="#0f766e"
                      strokeWidth={2}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="incomplete"
                      name="Incomplete"
                      stroke="#d97706"
                      strokeWidth={2}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="absent"
                      name="No punch"
                      stroke="#b91c1c"
                      strokeWidth={2}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="leave"
                      name="Leave"
                      stroke="#2563eb"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="lop"
                      name="LOP"
                      stroke="#9f1239"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-navy">Repeat LOP staff</h2>
                  <p className="text-xs text-slate-500">2+ LOP days</p>
                </div>
                <Link to="/alm/leave?tab=approvals" className="text-sm font-medium text-brand">
                  Leave approvals
                </Link>
              </div>
              <div className="flex h-64 items-center justify-center">
                <EmptyState
                  title="No LOP register yet"
                  description="Repeat LOP charts appear here after leave approvals go live."
                />
              </div>
              {/* Keep chart shell ready for later LOP data without inventing values. */}
              <div className="hidden h-64" aria-hidden="true">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={[]} layout="vertical">
                    <XAxis type="number" hide />
                    <YAxis type="category" dataKey="name" width={120} />
                    <Bar dataKey="days" fill="#0f766e" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <section className="rounded-2xl bg-white ring-1 ring-slate-200/80">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <h2 className="text-sm font-semibold text-navy">Needs attention today</h2>
                <Link to="/alm/daily-register" className="text-sm font-medium text-brand">
                  Full register
                </Link>
              </div>
              <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
                {attention.length === 0 ? (
                  <li className="px-4 py-8">
                    <EmptyState
                      title="Nothing flagged"
                      description="Missing out punches, unmapped device users, and staff with no punch appear here."
                    />
                  </li>
                ) : (
                  attention.map((row) => (
                    <li
                      key={row.key}
                      className="flex items-start justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-navy">{row.name}</p>
                        <p className="truncate text-xs text-slate-500">{row.detail}</p>
                      </div>
                      <StatusBadge tone={row.tone}>{row.tag}</StatusBadge>
                    </li>
                  ))
                )}
              </ul>
            </section>

            <section className="rounded-2xl bg-white ring-1 ring-slate-200/80">
              <div className="border-b border-slate-100 px-4 py-3">
                <h2 className="text-sm font-semibold text-navy">
                  Recent check-in &amp; check-out
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Latest punch on this date first. In is the earliest punch of the day,
                  Out the latest — across Office and Godown.
                </p>
              </div>
              <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
                {recent.length === 0 ? (
                  <li className="px-4 py-8">
                    <EmptyState
                      title="No punches on this day"
                      description="Sync devices on Attendance mapping, then reopen this overview."
                    />
                  </li>
                ) : (
                  recent.map((row) => (
                    <li key={row.key} className="px-4 py-3">
                      <p className="font-medium text-navy">{row.name}</p>
                      <p className="text-xs text-slate-500">{row.detail}</p>
                      <p className="mt-1 text-sm text-slate-700">
                        In {formatIstTime(row.inTime)}
                        {row.outTime
                          ? ` · Out ${formatIstTime(row.outTime)}`
                          : " · Not checked out"}
                        <span className="text-slate-400"> · {row.statusLabel}</span>
                      </p>
                    </li>
                  ))
                )}
              </ul>
            </section>
          </div>

          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-navy">Actions</h2>
            <div className="flex flex-wrap gap-2">
              {actionLinks.map((action) => (
                <Link
                  key={action.to}
                  to={action.to}
                  className="rounded-full bg-white px-3.5 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-200/80 transition hover:ring-brand/40"
                >
                  {action.label}
                </Link>
              ))}
              <Link
                to="/alm/leave?tab=approvals"
                className="rounded-full bg-amber-50 px-3.5 py-2 text-sm font-medium text-amber-900 ring-1 ring-amber-200/80"
              >
                Pending approvals ({kpis.leaveAwaitingApproval})
              </Link>
            </div>
          </section>
        </>
      ) : null}
    </section>
  )
}

function DeviceBreakdownTable({
  rows,
  deviceSerial,
  godownHolidayMessage,
  onSelectDevice,
}: {
  rows: ReturnType<typeof buildDeviceBreakdown>
  deviceSerial: string | "all"
  godownHolidayMessage: string | null
  onSelectDevice: (serial: string | "all") => void
}) {
  return (
    <section className="rounded-2xl bg-white ring-1 ring-slate-200/80">
      <div className="border-b border-slate-100 px-4 py-3">
        <h2 className="text-xs font-semibold tracking-[0.14em] text-slate-500 uppercase">
          Punch-in device breakdown
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Office and Godown devices · click a row to focus the summary above
        </p>
      </div>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Punch-in device</TableHead>
              <TableHead className="text-right">Active</TableHead>
              <TableHead className="text-right">Present</TableHead>
              <TableHead className="text-right">½ LOP</TableHead>
              <TableHead className="text-right">LOP</TableHead>
              <TableHead className="text-right">On leave</TableHead>
              <TableHead className="text-right">Attendance rate</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-sm text-slate-500">
                  No punch-in devices are configured yet.
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => {
                const selected = row.deviceSerial === deviceSerial
                // Godown rate is blank on a holiday — attendance is not tracked there.
                const godownHoliday =
                  Boolean(godownHolidayMessage) && isGodownPunchDevice(row.label)
                return (
                  <TableRow
                    key={row.deviceSerial}
                    className={cn("cursor-pointer", selected && "bg-slate-50")}
                    onClick={() =>
                      onSelectDevice(
                        deviceSerial === row.deviceSerial ? "all" : row.deviceSerial,
                      )
                    }
                  >
                    <TableCell className="font-medium text-navy">{row.label}</TableCell>
                    <TableCell className="text-right">{row.active}</TableCell>
                    <TableCell className="text-right">{row.present}</TableCell>
                    <TableCell className="text-right">{row.halfLop}</TableCell>
                    <TableCell className="text-right">{row.lop}</TableCell>
                    <TableCell className="text-right">{row.onLeave}</TableCell>
                    <TableCell className="text-right">
                      {godownHoliday
                        ? "—"
                        : row.attendanceRate == null
                          ? "—"
                          : `${row.attendanceRate}%`}
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>
    </section>
  )
}

function KpiTile({
  label,
  value,
  icon: Icon,
  tone,
  to,
}: {
  label: string
  value: number
  icon: LucideIcon
  tone: KpiTone
  to?: string
}) {
  const valueClass =
    tone === "success"
      ? "text-emerald-700"
      : tone === "warning"
        ? "text-amber-700"
        : tone === "danger"
          ? "text-rose-700"
          : tone === "info"
            ? "text-sky-700"
            : "text-navy"

  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold tracking-[0.12em] text-slate-500 uppercase">
          {label}
        </p>
        <Icon className="size-4 text-slate-400" aria-hidden="true" />
      </div>
      <p className={cn("mt-2 text-2xl font-semibold tracking-tight", valueClass)}>
        {value}
      </p>
    </>
  )

  if (to) {
    return (
      <Link
        to={to}
        aria-label={`Open ${label.toLowerCase()} list`}
        className="block rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-200/80 transition hover:ring-brand/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        {body}
      </Link>
    )
  }

  return (
    <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-200/80">{body}</div>
  )
}

function formatTrendRange(from: string, to: string) {
  return `${formatTrendDay(from)}–${formatTrendDay(to)}`
}

function formatTrendDay(workDate: string) {
  const [y, m, d] = workDate.split("-").map(Number)
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d, 6, 30, 0)))
}
