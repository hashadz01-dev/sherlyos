/**
 * Signed-in ALM profile — same banner/card layout as the HR employee profile,
 * plus today’s punch and month calendar at the top, then HR cards and the
 * punch-in record. Statutory/bank data stays on the admin employee page.
 */
import { useMemo, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CalendarDays, ChevronLeft, ChevronRight, Link2Off, Pencil } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ProfilePhotoCropDialog } from "@/features/alm/ProfilePhotoCropDialog"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  getMyProfile,
  myProfileKeys,
  sidebarProfileKeys,
  updateMyProfile,
  type MyProfilePunchDay,
  type SidebarProfileEmployee,
} from "@/lib/alm/sidebar-profile"
import { attendanceRuleKeys, getAttendanceRules } from "@/lib/attendance/mercy-api"
import {
  classifyStaffMonth,
  countPresentDays,
  type StaffDayKind,
  type StaffDayView,
} from "@/lib/attendance/staff-calendar"
import {
  dayOutPunchAt,
  dayStatus,
  DEFAULT_SHIFT_END,
  DEFAULT_SHIFT_START,
  formatIstTime,
  istDateKey,
} from "@/lib/attendance/rules"
import {
  clearOwnProfilePhoto,
  resolveEmployeePhotoUrl,
  uploadOwnProfilePhoto,
} from "@/lib/employees/api"
import {
  WEEKDAY_LABELS,
  departmentForEmployee,
  employeeInitials,
  formatShiftClockTime,
  shiftDurationMinutes,
  visibleEmployeeDepartment,
} from "@/lib/employees/rules"
import {
  WEEKDAY_HEADERS,
  buildMonthGrid,
  daysInMonth,
  formatMonthHeading,
  parseDateKey,
  shiftMonth,
  toDateKey,
} from "@/lib/leave/calendar-grid"
import { getLeaveApprover, leaveKeys } from "@/lib/leave/api"
import { formatLeaveBalance } from "@/lib/leave/rules"
import { notify } from "@/lib/utilities/notify"
import { cn } from "cn"

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-slate-300"

type ProfileEditForm = {
  full_name: string
  phone: string
  email: string
  date_of_birth: string
  gender: string
  emergency_contact_name: string
  emergency_contact_phone: string
  address: string
}

function emptyEditForm(): ProfileEditForm {
  return {
    full_name: "",
    phone: "",
    email: "",
    date_of_birth: "",
    gender: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
    address: "",
  }
}

function formFromEmployee(
  employee: SidebarProfileEmployee,
  loginEmail: string | null | undefined,
): ProfileEditForm {
  return {
    full_name: employee.full_name ?? "",
    phone: employee.phone ?? "",
    email: employee.email ?? loginEmail ?? "",
    date_of_birth: employee.date_of_birth ?? "",
    gender: employee.gender ?? "",
    emergency_contact_name: employee.emergency_contact_name ?? "",
    emergency_contact_phone: employee.emergency_contact_phone ?? "",
    address: employee.address ?? "",
  }
}

function genderLabel(raw: string | null | undefined): string | null {
  if (!raw) return null
  if (raw === "female") return "Female"
  if (raw === "male") return "Male"
  if (raw === "other") return "Other"
  if (raw === "undisclosed") return "Prefer not to say"
  return raw
}

const LEGEND: { kind: StaffDayKind; label: string; className: string }[] = [
  { kind: "present", label: "Present", className: "bg-emerald-500" },
  { kind: "half_lop", label: "½ LOP", className: "bg-amber-500" },
  { kind: "lop", label: "LOP", className: "bg-rose-500" },
  { kind: "leave", label: "Leave", className: "bg-sky-500" },
  { kind: "leave_pending", label: "Leave awaiting approval", className: "bg-sky-300" },
  { kind: "holiday", label: "Holiday", className: "bg-violet-500" },
  { kind: "off", label: "Off", className: "bg-slate-400" },
]

function displayValue(value: ReactNode): ReactNode {
  if (value == null || value === "") {
    return <span className="text-slate-400">Not set</span>
  }
  return value
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-h-[3.75rem] min-w-0 flex-col justify-start gap-1.5">
      <dt className="text-xs font-medium leading-4 text-slate-500">{label}</dt>
      <dd className="min-h-5 text-sm font-medium leading-5 text-slate-900 break-words">
        {displayValue(value)}
      </dd>
    </div>
  )
}

function FieldGrid({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-1 gap-x-10 gap-y-5 sm:grid-cols-2">{children}</dl>
}

function EditField({
  label,
  children,
  className = "",
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={`grid min-w-0 gap-1.5 ${className}`}>
      <span className="text-xs font-medium leading-4 text-slate-500">{label}</span>
      {children}
    </label>
  )
}

function StatCell({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 px-4 py-3.5">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="truncate text-sm font-semibold text-slate-900">{displayValue(value)}</dd>
    </div>
  )
}

function ProfileCard({
  title,
  subtitle,
  children,
  className = "",
}: {
  title: string
  subtitle?: string
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={`flex h-full flex-col rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70 sm:p-6 ${className}`}
    >
      <header className="mb-5 shrink-0 space-y-1 border-b border-slate-100 pb-4">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {subtitle ? <p className="text-xs text-slate-500">{subtitle}</p> : null}
      </header>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  )
}

function formatDateLabel(raw: string | null | undefined): string | null {
  if (!raw) return null
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return raw
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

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
    default:
      return `${base} border-border bg-white text-navy hover:bg-slate-50${selectedRing}`
  }
}

export function MyProfilePage() {
  useDocumentTitle("Profile")
  const queryClient = useQueryClient()
  const todayKey = istDateKey()
  const todayParts = parseDateKey(todayKey)
  const [year, setYear] = useState(todayParts.year)
  const [month, setMonth] = useState(todayParts.month)
  const [selectedDate, setSelectedDate] = useState(todayKey)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<ProfileEditForm>(emptyEditForm)
  const photoInputRef = useRef<HTMLInputElement>(null)
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null)

  const fromDate = toDateKey(year, month, 1)
  const toDate = toDateKey(year, month, daysInMonth(year, month))

  const profile = useQuery({
    queryKey: myProfileKeys.month(fromDate, toDate, "all"),
    // Profile always shows the merged punch record across every device.
    queryFn: () => getMyProfile(fromDate, toDate, "all"),
    staleTime: 60_000,
    // Keep the current month on screen while the next month loads.
    placeholderData: keepPreviousData,
  })

  const data = profile.data
  const employee = data?.employee ?? null
  const attendance = data?.attendance ?? null
  const leave = data?.leave ?? null
  const shift = data?.shift ?? null
  const workDate = data?.work_date ?? todayKey
  const punchExempt = Boolean(employee?.punch_exempt)

  const photoUrl = useQuery({
    queryKey: ["employee-photo", employee?.photo_path ?? "none"],
    queryFn: () => resolveEmployeePhotoUrl(employee?.photo_path ?? null),
    enabled: Boolean(employee?.photo_path),
  })
  const leaveApprover = useQuery({
    queryKey: leaveKeys.approver(employee?.id ?? null),
    queryFn: () => getLeaveApprover(employee?.id),
    enabled: Boolean(employee?.id),
  })
  const attendanceRules = useQuery({
    queryKey: attendanceRuleKeys.all,
    queryFn: getAttendanceRules,
  })

  const shiftStart = shift?.start_time ?? DEFAULT_SHIFT_START
  const shiftEnd = shift?.end_time ?? DEFAULT_SHIFT_END
  const shiftInfo = shiftDurationMinutes(shiftStart, shiftEnd, shift?.break_minutes ?? 0)
  // Company default is 8:30 AM – 5:30 PM when HR has not recorded a personal shift.
  const shiftHours = `${formatShiftClockTime(shiftStart)} – ${formatShiftClockTime(shiftEnd)}${
    shiftInfo.overnight ? " (overnight)" : ""
  }`
  const weeklyOff =
    shift?.weekly_off == null ? null : (WEEKDAY_LABELS[shift.weekly_off] ?? String(shift.weekly_off))

  const punchByDate = useMemo(() => {
    const map = new Map<string, MyProfilePunchDay>()
    for (const row of data?.punches ?? []) {
      map.set(row.work_date, row)
    }
    return map
  }, [data?.punches])

  const dayViews = useMemo(() => {
    const grid = buildMonthGrid(year, month)
    const dateKeys = grid.flatMap((cell) => (cell.dateKey ? [cell.dateKey] : []))
    const classified = classifyStaffMonth({
      dateKeys,
      todayKey,
      punches: punchByDate,
      holidays: data?.holidays ?? [],
      leaveApplications: data?.leave_applications ?? [],
      shiftStart: shift?.start_time,
      shiftEnd: shift?.end_time,
      rules: attendanceRules.data,
    })
    const views = new Map<string, StaffDayView>()
    for (const [dateKey, view] of classified) {
      if (
        punchExempt &&
        (view.kind === "lop" || view.kind === "half_lop" || view.label === "No punch")
      ) {
        views.set(dateKey, { ...view, kind: "empty", label: "" })
      } else {
        views.set(dateKey, view)
      }
    }
    return views
  }, [
    year,
    month,
    todayKey,
    punchByDate,
    data?.holidays,
    data?.leave_applications,
    punchExempt,
    shift?.start_time,
    shift?.end_time,
    attendanceRules.data,
  ])

  const presentCount = useMemo(() => countPresentDays([...dayViews.values()]), [dayViews])
  const lopCount = useMemo(
    () => [...dayViews.values()].filter((day) => day.kind === "lop").length,
    [dayViews],
  )
  const halfLopCount = useMemo(
    () => [...dayViews.values()].filter((day) => day.kind === "half_lop").length,
    [dayViews],
  )

  const todayStatus = useMemo(() => {
    if (!employee) return null
    if (punchExempt) return { label: "Leave only", needsAttention: false }
    return dayStatus({
      punchCount: attendance?.punch_count ?? 0,
      lastPunchAt: attendance?.last_punch_at,
      workDate,
      shiftStart,
      shiftEnd,
    })
  }, [employee, punchExempt, attendance, workDate, shiftStart, shiftEnd])

  const inTime = attendance?.first_punch_at ? formatIstTime(attendance.first_punch_at) : "—"
  const outTime = attendance
    ? formatIstTime(
        dayOutPunchAt({
          punchCount: attendance.punch_count,
          lastPunchAt: attendance.last_punch_at,
          workDate,
          shiftStart,
          shiftEnd,
        }),
      )
    : "—"

  const selectedView = dayViews.get(selectedDate) ?? null
  const grid = useMemo(() => buildMonthGrid(year, month), [year, month])
  const punchRows = useMemo(
    () => [...(data?.punches ?? [])].sort((a, b) => b.work_date.localeCompare(a.work_date)),
    [data?.punches],
  )

  function goMonth(delta: number) {
    const next = shiftMonth(year, month, delta)
    setYear(next.year)
    setMonth(next.month)
  }

  function patchForm<K extends keyof ProfileEditForm>(key: K, value: ProfileEditForm[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  function startEdit() {
    if (!employee) return
    setForm(formFromEmployee(employee, data?.login?.email))
    setEditing(true)
  }

  function cancelEdit() {
    setEditing(false)
    setForm(emptyEditForm())
  }

  const saveProfile = useMutation({
    mutationFn: () =>
      updateMyProfile({
        full_name: form.full_name.trim(),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        date_of_birth: form.date_of_birth || null,
        gender: form.gender || null,
        emergency_contact_name: form.emergency_contact_name.trim() || null,
        emergency_contact_phone: form.emergency_contact_phone.trim() || null,
        address: form.address.trim() || null,
      }),
    onSuccess: async () => {
      notify.success("Profile updated")
      setEditing(false)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: myProfileKeys.all }),
        queryClient.invalidateQueries({ queryKey: sidebarProfileKeys.all }),
      ])
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const savePhoto = useMutation({
    mutationFn: (file: File) => {
      if (!employee) throw new Error("HR profile is not linked.")
      return uploadOwnProfilePhoto(employee.id, file, employee.photo_path)
    },
    onSuccess: async () => {
      setPendingPhoto(null)
      notify.success("Profile photo updated")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: myProfileKeys.all }),
        queryClient.invalidateQueries({ queryKey: sidebarProfileKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["employee-photo"] }),
      ])
    },
    onError: (error: Error) => notify.error(error.message),
  })

  function onPickPhoto(file: File | null) {
    if (!file || savePhoto.isPending) return
    // Allow picking the same file again after cancel or a failed upload.
    if (photoInputRef.current) photoInputRef.current.value = ""
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      notify.error("Use a JPEG, PNG, or WebP image")
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      notify.error("Photo must be 5 MB or smaller")
      return
    }
    // Open the position step so the face can be dragged into the circle before upload.
    setPendingPhoto(file)
  }

  const removePhoto = useMutation({
    mutationFn: () => clearOwnProfilePhoto(employee?.photo_path),
    onSuccess: async () => {
      notify.success("Profile photo removed")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: myProfileKeys.all }),
        queryClient.invalidateQueries({ queryKey: sidebarProfileKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["employee-photo"] }),
      ])
    },
    onError: (error: Error) => notify.error(error.message),
  })

  if (profile.isPending || attendanceRules.isPending) {
    return <LoadingBlock label="Loading profile…" />
  }

  if (profile.isError) {
    return (
      <section>
        <EmptyState
          icon={CalendarDays}
          title="Profile could not be loaded"
          description={profile.error.message}
        />
      </section>
    )
  }

  const displayName = employee?.full_name ?? data?.login?.full_name?.trim() ?? "Signed-in user"
  const department = employee
    ? visibleEmployeeDepartment(
        employee.department ||
          departmentForEmployee({
            designation: employee.designation,
            employmentType: employee.employment_type,
          }),
        "self",
        "self",
      )
    : null
  const employmentTypeLabel = employee?.employment_type
    ? employee.employment_type.charAt(0).toUpperCase() + employee.employment_type.slice(1)
    : null

  return (
    <section className="mx-auto max-w-6xl space-y-5">
      <article className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
        <div
          className="h-24 bg-gradient-to-r from-[var(--color-navy)] via-[var(--color-brand)] to-sky-400"
          aria-hidden
        />
        <div className="px-5 pb-6 sm:px-6">
          <div className="-mt-12 mb-4 w-fit">
            <div className="relative size-24">
              {photoUrl.data ? (
                <img
                  src={photoUrl.data}
                  alt=""
                  width={96}
                  height={96}
                  decoding="async"
                  className="size-24 rounded-full object-cover shadow-sm ring-4 ring-white"
                />
              ) : (
                <span
                  aria-hidden
                  className="flex size-24 items-center justify-center rounded-full bg-slate-100 text-2xl font-semibold text-slate-700 shadow-sm ring-4 ring-white"
                >
                  {employeeInitials(displayName)}
                </span>
              )}
              {employee ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="Edit photo"
                      disabled={savePhoto.isPending || removePhoto.isPending}
                      className="absolute right-0 bottom-0 flex size-8 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand)] disabled:opacity-60"
                    >
                      <Pencil className="size-3.5" aria-hidden />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-44">
                    <DropdownMenuItem
                      disabled={savePhoto.isPending || removePhoto.isPending}
                      onSelect={() => photoInputRef.current?.click()}
                    >
                      {photoUrl.data ? "Change picture" : "Add picture"}
                    </DropdownMenuItem>
                    {photoUrl.data ? (
                      <DropdownMenuItem
                        variant="destructive"
                        disabled={savePhoto.isPending || removePhoto.isPending}
                        onSelect={() => removePhoto.mutate()}
                      >
                        Remove picture
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
            {employee ? (
              <input
                ref={photoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                aria-label="Profile photo"
                onChange={(event) => onPickPhoto(event.target.files?.[0] ?? null)}
              />
            ) : null}
          </div>

          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-2">
              {editing ? (
                <Input
                  aria-label="Full name"
                  value={form.full_name}
                  onChange={(event) => patchForm("full_name", event.target.value)}
                  className="h-10 max-w-md text-lg font-semibold"
                />
              ) : (
                <h1 className="text-2xl font-semibold leading-tight tracking-tight text-slate-900">
                  {displayName}
                </h1>
              )}
              <p className="text-sm leading-6 text-slate-600">
                {employee ? (
                  <>
                    <span className="font-mono">{employee.employee_code}</span>
                    <span className="mx-1.5 text-slate-300" aria-hidden>
                      ·
                    </span>
                    <span>{employee.designation}</span>
                  </>
                ) : (
                  data?.login?.role_name || data?.login?.email || "Login profile"
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {employee ? (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                      employee.status === "active"
                        ? "bg-[var(--status-success-bg)] text-[var(--status-success)]"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    <span
                      className={`size-1.5 rounded-full ${
                        employee.status === "active" ? "bg-[var(--status-success)]" : "bg-slate-400"
                      }`}
                    />
                    {employee.status === "active" ? "Active" : "Inactive"}
                  </span>
                ) : null}
                {employmentTypeLabel ? (
                  <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                    {employmentTypeLabel}
                  </span>
                ) : null}
                {employee?.is_non_phone_user ? (
                  <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                    Non-phone user
                  </span>
                ) : null}
                {todayStatus ? (
                  <StatusBadge tone={todayStatus.needsAttention ? "warning" : "success"}>
                    {todayStatus.label}
                  </StatusBadge>
                ) : null}
              </div>
            </div>
            {employee ? (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {editing ? (
                  <>
                    <Button type="button" variant="outline" size="sm" onClick={cancelEdit}>
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={saveProfile.isPending}
                      onClick={() => saveProfile.mutate()}
                    >
                      {saveProfile.isPending ? "Saving…" : "Save"}
                    </Button>
                  </>
                ) : (
                  <Button type="button" variant="outline" size="sm" onClick={startEdit}>
                    <Pencil className="size-3.5" />
                    Edit profile
                  </Button>
                )}
              </div>
            ) : null}
          </div>

          {employee ? (
            <dl className="mt-6 grid grid-cols-2 overflow-hidden rounded-xl bg-slate-50 ring-1 ring-slate-200/60 sm:grid-cols-5 sm:divide-x sm:divide-slate-200/80">
              <StatCell label="Designation" value={employee.designation} />
              <StatCell label="Department" value={department} />
              <StatCell label="Shift" value={shiftHours} />
              <StatCell label="Weekly off" value={weeklyOff} />
              <StatCell label="Casual leave" value={formatLeaveBalance(leave?.entitled, leave?.used)} />
            </dl>
          ) : null}
        </div>
      </article>

      {!data?.linked || !employee ? (
        <div className="rounded-2xl bg-white ring-1 ring-slate-200/70">
          <EmptyState
            icon={Link2Off}
            title="HR profile not linked"
            description="Attendance and leave appear after Admin links this login to an HR employee."
          />
        </div>
      ) : (
        <>
          <ProfileCard title="Today" subtitle="Punch-in and punch-out for this IST day">
            <FieldGrid>
              <Field label="In" value={punchExempt ? "Leave only" : inTime} />
              <Field label="Out" value={punchExempt ? "—" : outTime} />
              <Field label="Status" value={todayStatus?.label ?? "—"} />
              <Field
                label="Pending leave"
                value={String(leave?.pending_count ?? 0)}
              />
            </FieldGrid>
          </ProfileCard>

          <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70 sm:p-6">
            <header className="mb-5 space-y-1 border-b border-slate-100 pb-4">
              <h2 className="text-sm font-semibold text-slate-900">Attendance calendar</h2>
              <p className="text-xs text-slate-500">
                Your punches, leave, Sundays, and company holidays.
              </p>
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
                <p className="text-base font-semibold text-navy">{formatMonthHeading(year, month)}</p>
                <p className="text-xs text-muted-foreground">
                  {punchExempt
                    ? "Leave-only · punch calendar is not required"
                    : `${presentCount} present · ${halfLopCount} ½ LOP · ${lopCount} LOP`}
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
                        <span className="mt-1 text-[10px] font-medium leading-tight">{view.label}</span>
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

          <div className="grid items-stretch gap-5 lg:grid-cols-2">
            <ProfileCard
              className="lg:col-span-2"
              title="Profile"
              subtitle="Contact, personal and work details"
            >
              {editing ? (
                <div className="grid grid-cols-1 gap-x-10 gap-y-5 sm:grid-cols-2">
                  <EditField label="Phone">
                    <Input
                      value={form.phone}
                      onChange={(event) => patchForm("phone", event.target.value)}
                    />
                  </EditField>
                  <EditField label="Email">
                    <Input
                      type="email"
                      value={form.email}
                      onChange={(event) => patchForm("email", event.target.value)}
                    />
                  </EditField>
                  <Field label="Designation" value={employee.designation} />
                  <Field label="Department" value={department} />
                  <Field label="Employment type" value={employmentTypeLabel} />
                  <Field label="Joined" value={formatDateLabel(employee.date_of_joining)} />
                  <EditField label="Date of birth">
                    <Input
                      type="date"
                      value={form.date_of_birth}
                      onChange={(event) => patchForm("date_of_birth", event.target.value)}
                    />
                  </EditField>
                  <EditField label="Gender">
                    <select
                      className={selectClass}
                      value={form.gender}
                      onChange={(event) => patchForm("gender", event.target.value)}
                    >
                      <option value="">Not set</option>
                      <option value="female">Female</option>
                      <option value="male">Male</option>
                      <option value="other">Other</option>
                      <option value="undisclosed">Prefer not to say</option>
                    </select>
                  </EditField>
                  <EditField label="Emergency contact">
                    <Input
                      value={form.emergency_contact_name}
                      onChange={(event) => patchForm("emergency_contact_name", event.target.value)}
                    />
                  </EditField>
                  <EditField label="Emergency phone">
                    <Input
                      value={form.emergency_contact_phone}
                      onChange={(event) => patchForm("emergency_contact_phone", event.target.value)}
                    />
                  </EditField>
                  <Field label="Shift" value={shiftHours} />
                  <Field label="Casual leave balance" value={formatLeaveBalance(leave?.entitled, leave?.used)} />
                  <Field label="Leave approver" value={leaveApprover.data?.name} />
                  <Field label="Non-phone user" value={employee.is_non_phone_user ? "Yes" : "No"} />
                  <EditField label="Address" className="sm:col-span-2">
                    <textarea
                      aria-label="Address"
                      className="min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
                      value={form.address}
                      onChange={(event) => patchForm("address", event.target.value)}
                    />
                  </EditField>
                </div>
              ) : (
                <FieldGrid>
                  <Field label="Phone" value={employee.phone} />
                  <Field label="Email" value={employee.email ?? data?.login?.email} />
                  <Field label="Designation" value={employee.designation} />
                  <Field label="Department" value={department} />
                  <Field label="Employment type" value={employmentTypeLabel} />
                  <Field label="Joined" value={formatDateLabel(employee.date_of_joining)} />
                  <Field label="Date of birth" value={formatDateLabel(employee.date_of_birth)} />
                  <Field label="Gender" value={genderLabel(employee.gender)} />
                  <Field
                    label="Emergency contact"
                    value={[employee.emergency_contact_name, employee.emergency_contact_phone]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                  <Field label="Shift" value={shiftHours} />
                  <Field label="Casual leave balance" value={formatLeaveBalance(leave?.entitled, leave?.used)} />
                  <Field label="Leave approver" value={leaveApprover.data?.name} />
                  <Field label="Non-phone user" value={employee.is_non_phone_user ? "Yes" : "No"} />
                  <Field label="Address" value={employee.address} />
                </FieldGrid>
              )}
            </ProfileCard>
          </div>

          {!punchExempt ? (
            <section className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
              <div className="border-b border-slate-100 px-5 py-4 sm:px-6">
                <h2 className="text-sm font-semibold text-slate-900">Punch-in record</h2>
                <p className="text-xs text-slate-500">Days with a punch this month. Times are IST.</p>
              </div>
              {punchRows.length === 0 ? (
                <EmptyState
                  icon={CalendarDays}
                  title="No punches this month"
                  description="Punch-in days appear here after the device sync maps your employee ID."
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>In</TableHead>
                      <TableHead>Out</TableHead>
                      <TableHead>Punches</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {punchRows.map((row) => (
                      <TableRow key={row.work_date}>
                        <TableCell className="font-medium">{row.work_date}</TableCell>
                        <TableCell>{formatIstTime(row.first_punch_at)}</TableCell>
                        <TableCell>
                          {row.punch_count > 1 ? formatIstTime(row.last_punch_at) : "—"}
                        </TableCell>
                        <TableCell>{row.punch_count}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </section>
          ) : null}

          <p className="text-sm text-muted-foreground">
            Need time off?{" "}
            <Link to="/alm/leave" className="font-medium text-[#0e6fc4] hover:underline">
              Open Leave & Applications
            </Link>
          </p>
        </>
      )}

      <ProfilePhotoCropDialog
        file={pendingPhoto}
        open={Boolean(pendingPhoto)}
        saving={savePhoto.isPending}
        onOpenChange={(open) => {
          if (!open && !savePhoto.isPending) setPendingPhoto(null)
        }}
        onConfirm={(file) => savePhoto.mutate(file)}
      />
    </section>
  )
}
