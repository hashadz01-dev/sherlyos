/**
 * M8.3 employee profile — banner + dense card grid (single page).
 * Active employees can be given a login from this page.
 */
import { useMemo, useState, type ReactNode } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, KeyRound, Pencil } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAuth } from "@/hooks/use-auth"
import { useAccess } from "@/lib/access/use-access"
import {
  employeeKeys,
  getEmployeeProfile,
  getEmployeeStatutory,
  provisionEmployeeLogins,
  resolveEmployeePhotoUrl,
  setHrEmployeeActive,
  upsertEmployeeStatutory,
  type EmployeeStatutory,
} from "@/lib/employees/api"
import {
  loginEmailForEmployee,
  roleCodesForDesignation,
  starterPasswordFromName,
} from "@/lib/employees/login"
import {
  EMPLOYEE_MANAGE,
  EMPLOYEE_STATUTORY_MANAGE,
  EMPLOYEE_STATUTORY_READ,
  canSeeImmigrantWorkerLabel,
  departmentForEmployee,
  visibleEmployeeDepartment,
  WEEKDAY_LABELS,
  employeeInitials,
  formatShiftClockTime,
  formatWorkingDays,
  shiftDurationMinutes,
} from "@/lib/employees/rules"
import { formatInr } from "@/lib/invoices/rules"
import { getLeaveBalance, leaveKeys } from "@/lib/leave/api"
import { LEAVE_READ, formatLeaveBalance, leaveIstYear } from "@/lib/leave/rules"
import { notify } from "@/lib/utilities/notify"

function displayValue(value: ReactNode): ReactNode {
  if (value == null || value === "") {
    return <span className="text-slate-400">Not set</span>
  }
  return value
}

/**
 * Fixed-height field cell so two-column grids keep label/value rows aligned.
 * Short labels + nowrap prevent wraps like "DATE OF / JOINING".
 */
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

/** Equal two-column field grid with consistent gutters. */
function FieldGrid({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-1 gap-x-10 gap-y-5 sm:grid-cols-2">{children}</dl>
  )
}

/** Stats strip cell — equal columns with divider padding. */
function StatCell({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 px-4 py-3.5">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="truncate text-sm font-semibold text-slate-900">
        {displayValue(value)}
      </dd>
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

export function EmployeeProfilePage() {
  const { employeeId = "" } = useParams<{ employeeId: string }>()
  const access = useAccess()
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const canManage = access.can(EMPLOYEE_MANAGE)
  const canProvisionLogin = canManage && access.can("roles.assign")
  const canReadStatutory = access.can(EMPLOYEE_STATUTORY_READ)
  const canManageStatutory = access.can(EMPLOYEE_STATUTORY_MANAGE)
  const canReadLeave = access.can(LEAVE_READ)
  const leaveYear = leaveIstYear()

  const [statForm, setStatForm] = useState<Partial<EmployeeStatutory> | null>(null)
  const [loginEmail, setLoginEmail] = useState("")

  const profile = useQuery({
    queryKey: employeeKeys.detail(employeeId),
    queryFn: () => getEmployeeProfile(employeeId),
    enabled: Boolean(employeeId),
  })

  const employeeName = profile.data?.employee.full_name ?? "Employee"
  useDocumentTitle(employeeName)

  const statutory = useQuery({
    queryKey: employeeKeys.statutory(employeeId),
    queryFn: () => getEmployeeStatutory(employeeId),
    enabled: Boolean(employeeId) && canReadStatutory,
  })

  const photoUrl = useQuery({
    queryKey: [...employeeKeys.detail(employeeId), "photo-url"],
    queryFn: () =>
      resolveEmployeePhotoUrl(profile.data?.employee.photo_path ?? null),
    enabled: Boolean(profile.data?.employee),
  })

  // Casual leave chip stays entitled/entitled until approvals mutate used
  const leaveBalance = useQuery({
    queryKey: leaveKeys.balance(employeeId || null, leaveYear),
    queryFn: () => getLeaveBalance({ employeeId, year: leaveYear }),
    enabled: Boolean(employeeId) && canReadLeave,
  })

  const shiftInfo = useMemo(() => {
    const s = profile.data?.shift
    if (!s) return null
    return shiftDurationMinutes(s.start_time, s.end_time, s.break_minutes)
  }, [profile.data?.shift])

  const casualLeaveLabel = canReadLeave
    ? formatLeaveBalance(leaveBalance.data?.entitled)
    : null

  const toggleActive = useMutation({
    mutationFn: (active: boolean) => setHrEmployeeActive(employeeId, active),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: employeeKeys.detail(employeeId) })
      await queryClient.invalidateQueries({ queryKey: employeeKeys.all })
      notify.success("Status updated")
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const createLogin = useMutation({
    mutationFn: async () => {
      const employee = profile.data?.employee
      if (!employee) throw new Error("Employee is not loaded.")
      if (employee.status !== "active") {
        throw new Error("Only an active employee can get a login.")
      }
      return provisionEmployeeLogins({
        employeeId,
        email: loginEmail.trim() || undefined,
      })
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: employeeKeys.detail(employeeId) })
      await queryClient.invalidateQueries({ queryKey: employeeKeys.all })
      if (result.createdCount > 0) {
        notify.success("Login created.")
        return
      }
      const reason = result.failed[0]?.error || result.skipped[0]?.reason
      notify.error(reason || "The login could not be created.")
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const saveStatutory = useMutation({
    mutationFn: async () => {
      if (!statForm) return
      await upsertEmployeeStatutory({
        employee_id: employeeId,
        ...statForm,
      })
    },
    onSuccess: async () => {
      setStatForm(null)
      await queryClient.invalidateQueries({ queryKey: employeeKeys.statutory(employeeId) })
      // Fixed Basic/DA/HRA also update the open payroll package.
      await queryClient.invalidateQueries({ queryKey: ["payroll", "employee-pay", employeeId] })
      notify.success("Statutory details saved")
    },
    onError: (error: Error) => notify.error(error.message),
  })

  if (profile.isLoading) return <LoadingBlock label="Loading profile…" />
  if (!profile.data) {
    return (
      <section>
        <EmptyState
          title="Missing employee"
          description="This HR record is not available on the connected database."
        />
        <Button asChild variant="outline" className="mt-4">
          <Link to="/employees">Back</Link>
        </Button>
      </section>
    )
  }

  const { employee, shift } = profile.data
  const showImmigrantLabel = canSeeImmigrantWorkerLabel(
    session?.user.id,
    employee.auth_user_id,
  )
  const editingStat = statForm ?? statutory.data ?? {
    employee_id: employeeId,
    pan: "",
    uan: "",
    epf_member_id: "",
    esic_number: "",
    bank_account_number: "",
    bank_ifsc: "",
    bank_name: "",
    pf_applicable: false,
    esi_applicable: false,
    pt_applicable: false,
    pf_enrolled_on: null,
    esi_enrolled_on: null,
    salary_structure_ref: null,
    basic_salary_ref: null,
    da_ref: null,
    hra_ref: null,
    pf_contribution_ref: null,
    esi_contribution_ref: null,
    allowances_notes: null,
    deductions_notes: null,
    updated_at: null,
  }

  const shiftHours = shift
    ? `${formatShiftClockTime(String(shift.start_time))} – ${formatShiftClockTime(String(shift.end_time))}${
        shiftInfo?.overnight ? " (overnight)" : ""
      }`
    : null
  const weeklyOff =
    shift?.weekly_off == null
      ? null
      : (WEEKDAY_LABELS[shift.weekly_off] ?? String(shift.weekly_off))
  const resolvedPhoto = photoUrl.data
  const employmentTypeLabel = employee.employment_type
    ? employee.employment_type.charAt(0).toUpperCase() +
      employee.employment_type.slice(1)
    : null
  const netHours =
    shiftInfo != null ? `${Math.round((shiftInfo.minutes / 60) * 10) / 10} h` : null
  const dirtyStatutory = Boolean(statForm)

  return (
    <section className="mx-auto max-w-6xl space-y-5">
      {/* Breadcrumb — avoids duplicating the name in a second PageHeader */}
      <nav className="flex flex-wrap items-center gap-1.5 text-sm text-slate-500">
        <Link to="/employees" className="hover:text-slate-800">
          Employees
        </Link>
        <span aria-hidden>/</span>
        <span className="font-medium text-slate-800">{employee.full_name}</span>
      </nav>

      {/*
        Hero: only the avatar uses negative margin into the banner.
        Name / meta / actions stay in normal flow below the banner so nothing overlaps.
      */}
      <article className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
        <div
          className="h-24 bg-gradient-to-r from-[var(--color-navy)] via-[var(--color-brand)] to-sky-400"
          aria-hidden
        />

        <div className="px-5 pb-6 sm:px-6">
          {/* Avatar alone overlaps the gradient */}
          <div className="-mt-12 mb-4 w-fit">
            {resolvedPhoto ? (
              <img
                src={resolvedPhoto}
                alt=""
                className="size-24 rounded-full object-cover shadow-sm ring-4 ring-white"
              />
            ) : (
              <span
                aria-hidden
                className="flex size-24 items-center justify-center rounded-full bg-slate-100 text-2xl font-semibold text-slate-700 shadow-sm ring-4 ring-white"
              >
                {employeeInitials(employee.full_name)}
              </span>
            )}
          </div>

          {/* Identity + actions — stacked with clear gaps, never pulled into the banner */}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-2">
              <h1 className="text-2xl font-semibold leading-tight tracking-tight text-slate-900">
                {employee.full_name}
              </h1>
              <p className="text-sm leading-6 text-slate-600">
                <span className="font-mono">{employee.employee_code}</span>
                <span className="mx-1.5 text-slate-300" aria-hidden>
                  ·
                </span>
                <span>{employee.designation}</span>
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                    employee.status === "active"
                      ? "bg-[var(--status-success-bg)] text-[var(--status-success)]"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full ${
                      employee.status === "active"
                        ? "bg-[var(--status-success)]"
                        : "bg-slate-400"
                    }`}
                  />
                  {employee.status === "active" ? "Active" : "Inactive"}
                </span>
                {showImmigrantLabel && employee.is_immigrant_worker ? (
                  <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                    Immigrant worker
                  </span>
                ) : null}
                {employmentTypeLabel ? (
                  <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                    {employmentTypeLabel}
                  </span>
                ) : null}
                {employee.is_non_phone_user ? (
                  <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                    Non-phone user
                  </span>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <Link to="/employees">
                  <ArrowLeft className="size-4" />
                  Back
                </Link>
              </Button>
              {canManage ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-red-600 hover:bg-red-50 hover:text-red-700"
                    disabled={toggleActive.isPending}
                    onClick={() =>
                      toggleActive.mutate(employee.status !== "active")
                    }
                  >
                    {employee.status === "active" ? "Deactivate" : "Activate"}
                  </Button>
                  <Button asChild size="sm">
                    <Link to={`/employees/${employee.id}/edit`}>
                      <Pencil className="size-3.5" />
                      Edit profile
                    </Link>
                  </Button>
                </>
              ) : null}
            </div>
          </div>

          <dl className="mt-6 grid grid-cols-2 overflow-hidden rounded-xl bg-slate-50 ring-1 ring-slate-200/60 sm:grid-cols-5 sm:divide-x sm:divide-slate-200/80">
            <StatCell label="Designation" value={employee.designation} />
            <StatCell
              label="Department"
              value={visibleEmployeeDepartment(
                employee.department ||
                  departmentForEmployee({
                    designation: employee.designation,
                    employmentType: employee.employment_type,
                    isImmigrantWorker: employee.is_immigrant_worker,
                  }),
                session?.user.id,
                employee.auth_user_id,
              )}
            />
            <StatCell label="Shift" value={shiftHours} />
            <StatCell label="Weekly off" value={weeklyOff} />
            <StatCell
              label="Casual leave"
              value={
                leaveBalance.isLoading
                  ? "…"
                  : casualLeaveLabel
              }
            />
          </dl>
        </div>
      </article>

      <ProfileCard title="Login" subtitle="Sign-in for this employee">
        {employee.auth_user_id ? (
          <FieldGrid>
            <Field
              label="Status"
              value={
                profile.data.linkedProfile?.is_active === false
                  ? "Inactive"
                  : "Login linked"
              }
            />
            <Field
              label="Email"
              value={profile.data.linkedProfile?.email ?? employee.email}
            />
            <Field
              label="User role"
              value={
                profile.data.linkedProfile?.roles.length
                  ? profile.data.linkedProfile.roles.join(", ")
                  : null
              }
            />
          </FieldGrid>
        ) : employee.status !== "active" ? (
          <p className="text-sm text-slate-500">
            Inactive employees do not get a login.
          </p>
        ) : canProvisionLogin ? (
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <label className="grid gap-1.5 text-sm">
              <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Login email
              </span>
              <Input
                type="email"
                value={
                  loginEmail ||
                  loginEmailForEmployee({
                    email: employee.email,
                    employeeCode: employee.employee_code,
                  })
                }
                onChange={(event) => setLoginEmail(event.target.value)}
              />
            </label>
            <Button
              type="button"
              disabled={createLogin.isPending}
              onClick={() => createLogin.mutate()}
            >
              <KeyRound className="size-4" />
              {createLogin.isPending ? "Creating…" : "Create login"}
            </Button>
            <p className="text-xs text-slate-500 sm:col-span-2">
              Starter password is the first four letters of the name plus 123#
              ({starterPasswordFromName(employee.full_name)}). Role:{" "}
              {roleCodesForDesignation(employee.designation).join(" + ")}.
            </p>
          </div>
        ) : (
          <p className="text-sm text-slate-500">No login linked.</p>
        )}
      </ProfileCard>

      {/* Equal-height card grid */}
      <div className="grid items-stretch gap-5 lg:grid-cols-2">
        <ProfileCard title="Profile" subtitle="Contact and work details">
          <FieldGrid>
            <Field label="Phone" value={employee.phone} />
            <Field label="Email" value={employee.email} />
            <Field label="Designation" value={employee.designation} />
            <Field
              label="Department"
              value={visibleEmployeeDepartment(
                employee.department ||
                  departmentForEmployee({
                    designation: employee.designation,
                    employmentType: employee.employment_type,
                    isImmigrantWorker: employee.is_immigrant_worker,
                  }),
                session?.user.id,
                employee.auth_user_id,
              )}
            />
            <Field label="Employment type" value={employmentTypeLabel} />
            <Field label="Joined" value={formatDateLabel(employee.date_of_joining)} />
            <Field label="Shift" value={shiftHours} />
            <Field
              label="Casual leave balance"
              value={
                leaveBalance.isLoading
                  ? "…"
                  : casualLeaveLabel
              }
            />
            {/* Marked only from Edit profile; profile is read-only Yes / No. */}
            <Field
              label="Non-phone user"
              value={employee.is_non_phone_user ? "Yes" : "No"}
            />
            {showImmigrantLabel ? (
              <Field
                label="Immigrant worker"
                value={employee.is_immigrant_worker ? "Yes" : "No"}
              />
            ) : null}
          </FieldGrid>
        </ProfileCard>

        <ProfileCard title="Employment" subtitle="Personal and emergency info">
          <FieldGrid>
            <Field label="Date of birth" value={formatDateLabel(employee.date_of_birth)} />
            <Field label="Date of exit" value={formatDateLabel(employee.date_of_exit)} />
            <Field label="Gender" value={employee.gender} />
            <Field label="Work location" value={employee.work_location} />
            <Field
              label="Emergency contact"
              value={[employee.emergency_contact_name, employee.emergency_contact_phone]
                .filter(Boolean)
                .join(" · ")}
            />
            <Field label="Notes" value={employee.employment_notes} />
          </FieldGrid>
        </ProfileCard>

        <ProfileCard title="Shift & schedule" subtitle="Current working pattern">
          {shift ? (
            <div className="flex h-full flex-col gap-5">
              <FieldGrid>
                <Field label="Hours" value={shiftHours} />
                <Field label="Break" value={`${shift.break_minutes} min`} />
                <Field label="Net duration" value={netHours} />
                <Field label="Label" value={shift.shift_label} />
              </FieldGrid>
              <div className="mt-auto space-y-2 border-t border-slate-100 pt-4">
                <p className="text-xs font-medium text-slate-500">Working week</p>
                <div className="grid grid-cols-7 gap-1.5">
                  {WEEKDAY_LABELS.map((label, dow) => {
                    const on = shift.working_days?.includes(dow)
                    const off = shift.weekly_off === dow
                    return (
                      <span
                        key={label}
                        className={`rounded-md px-1 py-1.5 text-center text-[11px] font-medium ${
                          off
                            ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                            : on
                              ? "bg-[var(--color-navy)] text-white"
                              : "bg-slate-100 text-slate-400"
                        }`}
                      >
                        {label}
                      </span>
                    )
                  })}
                </div>
                <p className="text-xs text-slate-500">
                  {formatWorkingDays(shift.working_days)}
                  {weeklyOff ? ` · Off: ${weeklyOff}` : ""}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">No shift recorded.</p>
          )}
        </ProfileCard>

        <ProfileCard title="Address" subtitle="Residential / correspondence">
          {employee.address ? (
            <p className="text-sm leading-relaxed text-slate-800">{employee.address}</p>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/80 px-4 py-8 text-center">
              <p className="text-sm text-slate-500">No address added yet</p>
              {canManage ? (
                <Button asChild variant="outline" size="sm">
                  <Link to={`/employees/${employee.id}/edit`}>Add address</Link>
                </Button>
              ) : null}
            </div>
          )}
        </ProfileCard>
      </div>

      {/* Statutory — full width, permission gated */}
      {canReadStatutory ? (
        <ProfileCard
          title="Statutory & bank"
          subtitle="Restricted identity, bank details, and fixed salary package"
        >
          {statutory.isLoading ? (
            <LoadingBlock label="Loading statutory…" />
          ) : canManageStatutory ? (
            <div className="grid gap-6">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(
                  [
                    ["pan", "PAN"],
                    ["uan", "UAN"],
                    ["epf_member_id", "EPF member ID"],
                    ["esic_number", "ESIC number"],
                    ["bank_account_number", "Bank account"],
                    ["bank_ifsc", "IFSC"],
                    ["bank_name", "Bank name"],
                    ["salary_structure_ref", "Salary structure ref"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="grid gap-1 text-xs font-medium text-slate-600">
                    <span>{label}</span>
                    <Input
                      className="h-9"
                      value={String((editingStat as Record<string, unknown>)[key] ?? "")}
                      onChange={(e) =>
                        setStatForm({
                          ...editingStat,
                          [key]: e.target.value,
                        })
                      }
                    />
                  </label>
                ))}
              </div>

              {/* Fixed package only — commission / food / LOP / nets stay on payroll runs. */}
              <div className="rounded-xl bg-slate-50/80 p-4 ring-1 ring-slate-200/70">
                <h3 className="text-sm font-semibold text-navy">Fixed salary package</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Basic, DA, and HRA are the fixed earnings. PF and ESI are the static
                  deduction amounts. Month variables (sales commission, food allowance,
                  LOP) and salary totals are not stored here.
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  {(
                    [
                      ["basic_salary_ref", "Basic"],
                      ["da_ref", "DA"],
                      ["hra_ref", "HRA"],
                      ["pf_contribution_ref", "PF contribution"],
                      ["esi_contribution_ref", "ESI"],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="grid gap-1 text-xs font-medium text-slate-600"
                    >
                      <span>{label}</span>
                      <Input
                        className="h-9"
                        type="number"
                        min={0}
                        step="0.01"
                        value={editingStat[key] ?? ""}
                        onChange={(e) =>
                          setStatForm({
                            ...editingStat,
                            [key]: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5">
                {(
                  [
                    ["pf_applicable", "PF applicable"],
                    ["esi_applicable", "ESI applicable"],
                    ["pt_applicable", "PT applicable"],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="inline-flex items-center gap-2 text-sm text-slate-700"
                  >
                    <input
                      type="checkbox"
                      className="size-4 rounded border-slate-300"
                      checked={Boolean(editingStat[key])}
                      onChange={(e) =>
                        setStatForm({
                          ...editingStat,
                          [key]: e.target.checked,
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <p className="text-xs text-slate-500">
                  {dirtyStatutory
                    ? "Unsaved changes in Statutory & bank"
                    : "No unsaved statutory changes"}
                </p>
                <div className="flex gap-2">
                  {dirtyStatutory ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setStatForm(null)}
                    >
                      Discard
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    disabled={saveStatutory.isPending || !dirtyStatutory}
                    onClick={() => saveStatutory.mutate()}
                  >
                    {saveStatutory.isPending ? "Saving…" : "Save statutory"}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid gap-6">
              <FieldGrid>
                <Field label="PAN" value={statutory.data?.pan} />
                <Field label="UAN" value={statutory.data?.uan} />
                <Field label="EPF" value={statutory.data?.epf_member_id} />
                <Field label="ESIC" value={statutory.data?.esic_number} />
                <Field label="Bank account" value={statutory.data?.bank_account_number} />
                <Field label="IFSC" value={statutory.data?.bank_ifsc} />
                <Field label="Bank name" value={statutory.data?.bank_name} />
                <Field
                  label="Applicability"
                  value={[
                    statutory.data?.pf_applicable ? "PF" : null,
                    statutory.data?.esi_applicable ? "ESI" : null,
                    statutory.data?.pt_applicable ? "PT" : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                />
              </FieldGrid>
              <div>
                <h3 className="mb-3 text-sm font-semibold text-navy">Fixed salary package</h3>
                <FieldGrid>
                  <Field
                    label="Basic"
                    value={
                      statutory.data?.basic_salary_ref != null
                        ? formatInr(Number(statutory.data.basic_salary_ref))
                        : null
                    }
                  />
                  <Field
                    label="DA"
                    value={
                      statutory.data?.da_ref != null
                        ? formatInr(Number(statutory.data.da_ref))
                        : null
                    }
                  />
                  <Field
                    label="HRA"
                    value={
                      statutory.data?.hra_ref != null
                        ? formatInr(Number(statutory.data.hra_ref))
                        : null
                    }
                  />
                  <Field
                    label="PF contribution"
                    value={
                      statutory.data?.pf_contribution_ref != null
                        ? formatInr(Number(statutory.data.pf_contribution_ref))
                        : null
                    }
                  />
                  <Field
                    label="ESI"
                    value={
                      statutory.data?.esi_contribution_ref != null
                        ? formatInr(Number(statutory.data.esi_contribution_ref))
                        : null
                    }
                  />
                </FieldGrid>
              </div>
            </div>
          )}
        </ProfileCard>
      ) : null}
    </section>
  )
}
