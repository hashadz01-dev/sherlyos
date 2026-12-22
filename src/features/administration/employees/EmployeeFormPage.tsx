/**
 * Add / edit HR employee (non-statutory fields + initial shift).
 * Layout mirrors the employee profile page (centered cards).
 * Creating a record never creates an Auth login.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Link, useBlocker, useNavigate, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, ImagePlus, Trash2 } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useUnsavedWorkGuard } from "@/hooks/use-unsaved-work-guard"
import { useAccess } from "@/lib/access/use-access"
import {
  createEmployeeRecord,
  employeeKeys,
  getEmployeeProfile,
  listEmployeeDirectory,
  removeEmployeePhoto,
  resolveEmployeePhotoUrl,
  setEmployeeImmigrantWorker,
  setEmployeeNonPhoneUser,
  updateEmployeeRecord,
  uploadEmployeePhoto,
  upsertEmployeeShift,
} from "@/lib/employees/api"
import {
  EMPLOYEE_DEPARTMENTS,
  EMPLOYEE_MANAGE,
  SUGGESTED_DESIGNATIONS,
  WEEKDAY_LABELS,
  departmentForEmployee,
  employmentTypes,
  isEmployeeCodeTaken,
  normalizeDesignation,
  shiftDurationMinutes,
  employeeInitials,
} from "@/lib/employees/rules"
import { notify } from "@/lib/utilities/notify"

type FormState = {
  employee_code: string
  full_name: string
  designation: string
  department: string
  employment_type: string
  phone: string
  email: string
  address: string
  emergency_contact_name: string
  emergency_contact_phone: string
  branch_id: string
  work_location: string
  date_of_joining: string
  date_of_exit: string
  date_of_birth: string
  gender: string
  employment_notes: string
  is_non_phone_user: boolean
  is_immigrant_worker: boolean
  shift_label: string
  shift_start: string
  shift_end: string
  break_minutes: string
  working_days: number[]
  weekly_off: string
}

const emptyForm: FormState = {
  employee_code: "",
  full_name: "",
  designation: "",
  department: "Office",
  employment_type: "permanent",
  phone: "",
  email: "",
  address: "",
  emergency_contact_name: "",
  emergency_contact_phone: "",
  branch_id: "",
  work_location: "",
  date_of_joining: "",
  date_of_exit: "",
  date_of_birth: "",
  gender: "",
  employment_notes: "",
  is_non_phone_user: false,
  is_immigrant_worker: false,
  shift_label: "Standard",
  shift_start: "08:30",
  shift_end: "17:30",
  break_minutes: "60",
  working_days: [1, 2, 3, 4, 5, 6],
  weekly_off: "0",
}

const selectClass =
  "h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-slate-300"

function Field({
  label,
  children,
  className = "",
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={`grid gap-1.5 ${className}`}>
      <span className="text-xs font-medium text-slate-500">{label}</span>
      {children}
    </label>
  )
}

/** Profile-matching section card. */
function FormCard({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children: ReactNode
}) {
  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70 sm:p-6">
      <header className="mb-5 space-y-1 border-b border-slate-100 pb-4">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {subtitle ? <p className="text-xs text-slate-500">{subtitle}</p> : null}
      </header>
      {children}
    </section>
  )
}

export function EmployeeFormPage({ mode }: { mode: "create" | "edit" }) {
  const { employeeId } = useParams<{ employeeId: string }>()
  const isEdit = mode === "edit"
  useDocumentTitle(isEdit ? "Edit employee" : "Add employee")
  const access = useAccess()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const canManage = access.can(EMPLOYEE_MANAGE)

  const [form, setForm] = useState<FormState>(emptyForm)
  const [dirty, setDirty] = useState(false)
  // Local photo draft — uploaded on save (or immediately after create).
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [existingPhotoPath, setExistingPhotoPath] = useState<string | null>(null)
  const [removePhoto, setRemovePhoto] = useState(false)
  const photoInputRef = useRef<HTMLInputElement>(null)
  useUnsavedWorkGuard(isEdit ? `employee-edit-${employeeId}` : "employee-new", dirty)

  // Confirm before in-app leave (Back, Cancel, sidebar) while the form is dirty.
  const leaveBlocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  )
  const leaveConfirmOpen = leaveBlocker.state === "blocked"

  // Tab close / refresh — browser native prompt when dirty.
  useEffect(() => {
    if (!dirty) return
    const onLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", onLeave)
    return () => window.removeEventListener("beforeunload", onLeave)
  }, [dirty])

  const profile = useQuery({
    queryKey: employeeKeys.detail(employeeId ?? ""),
    queryFn: () => getEmployeeProfile(employeeId!),
    enabled: isEdit && Boolean(employeeId),
  })

  const directory = useQuery({
    queryKey: employeeKeys.directory("codes"),
    queryFn: listEmployeeDirectory,
    enabled: canManage,
  })

  useEffect(() => {
    if (!profile.data) return
    const e = profile.data.employee
    const s = profile.data.shift
    setForm({
      employee_code: e.employee_code,
      full_name: e.full_name,
      designation: e.designation,
      department:
        e.department ||
        departmentForEmployee({
          designation: e.designation,
          employmentType: e.employment_type,
          isImmigrantWorker: e.is_immigrant_worker,
        }),
      employment_type: e.employment_type || "permanent",
      phone: e.phone ?? "",
      email: e.email ?? "",
      address: e.address ?? "",
      emergency_contact_name: e.emergency_contact_name ?? "",
      emergency_contact_phone: e.emergency_contact_phone ?? "",
      branch_id: e.branch_id ?? "",
      work_location: e.work_location ?? "",
      date_of_joining: e.date_of_joining ?? "",
      date_of_exit: e.date_of_exit ?? "",
      date_of_birth: e.date_of_birth ?? "",
      gender: e.gender ?? "",
      employment_notes: e.employment_notes ?? "",
      is_non_phone_user: Boolean(e.is_non_phone_user),
      is_immigrant_worker: Boolean(e.is_immigrant_worker),
      shift_label: s?.shift_label ?? "Standard",
      shift_start: (s?.start_time ?? "08:30").slice(0, 5),
      shift_end: (s?.end_time ?? "17:30").slice(0, 5),
      break_minutes: String(s?.break_minutes ?? 60),
      working_days: s?.working_days ?? [1, 2, 3, 4, 5, 6],
      weekly_off: s?.weekly_off == null ? "" : String(s.weekly_off),
    })
    setExistingPhotoPath(e.photo_path)
    setPhotoFile(null)
    setRemovePhoto(false)
    setDirty(false)
    let cancelled = false
    void resolveEmployeePhotoUrl(e.photo_path).then((url) => {
      if (!cancelled) setPhotoPreview(url)
    })
    return () => {
      cancelled = true
    }
  }, [profile.data])

  useEffect(() => {
    if (!photoFile) return
    const url = URL.createObjectURL(photoFile)
    setPhotoPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [photoFile])

  function onPickPhoto(file: File | null) {
    if (!file) return
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      notify.error("Use a JPEG, PNG, or WebP image")
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      notify.error("Photo must be 5 MB or smaller")
      return
    }
    setPhotoFile(file)
    setRemovePhoto(false)
    setDirty(true)
  }

  function onClearPhoto() {
    setPhotoFile(null)
    if (existingPhotoPath) {
      setRemovePhoto(true)
      setPhotoPreview(null)
      setDirty(true)
    } else {
      setPhotoPreview(null)
    }
  }

  const shiftMeta = useMemo(
    () =>
      shiftDurationMinutes(
        form.shift_start,
        form.shift_end,
        Number(form.break_minutes) || 0,
      ),
    [form.shift_start, form.shift_end, form.break_minutes],
  )

  function patch<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => {
      const next = { ...prev, [key]: value }
      // Keep department aligned with immigrant / temporary / designation unless it is being edited.
      if (key === "designation" || key === "employment_type" || key === "is_immigrant_worker") {
        next.department = departmentForEmployee({
          designation: next.designation,
          employmentType: next.employment_type,
          isImmigrantWorker: next.is_immigrant_worker,
        })
      }
      return next
    })
    setDirty(true)
  }

  const save = useMutation({
    mutationFn: async () => {
      const name = form.full_name.trim()
      const { designation, designationSource } = normalizeDesignation(form.designation)
      const code = form.employee_code.trim()
      if (!name) throw new Error("Full name is required")
      if (!designation) throw new Error("Designation is required")
      if (!code) throw new Error("Employee code is required")

      const taken = isEmployeeCodeTaken(
        code,
        (directory.data ?? []).map((r) => r.employee_code),
        isEdit ? profile.data?.employee.employee_code : null,
      )
      if (taken) throw new Error("Employee code is already in use")

      if (isEdit && employeeId) {
        await updateEmployeeRecord({
          employee_id: employeeId,
          employee_code: code,
          full_name: name,
          designation,
          department: form.department,
          employment_type: form.employment_type,
          phone: form.phone || null,
          email: form.email || null,
          address: form.address || null,
          emergency_contact_name: form.emergency_contact_name || null,
          emergency_contact_phone: form.emergency_contact_phone || null,
          // Godown is not edited here; keep the stored assignment.
          branch_id: form.branch_id || null,
          work_location: form.work_location || null,
          date_of_joining: form.date_of_joining || null,
          date_of_exit: form.date_of_exit || null,
          date_of_birth: form.date_of_birth || null,
          gender: form.gender || null,
          employment_notes: form.employment_notes || null,
        })
        await upsertEmployeeShift({
          employee_id: employeeId,
          shift_label: form.shift_label || "Standard",
          start_time: form.shift_start,
          end_time: form.shift_end,
          break_minutes: Number(form.break_minutes) || 0,
          working_days: form.working_days,
          weekly_off: form.weekly_off === "" ? null : Number(form.weekly_off),
        })
        if (photoFile) {
          await uploadEmployeePhoto(employeeId, photoFile, existingPhotoPath)
        } else if (removePhoto) {
          await removeEmployeePhoto(employeeId, existingPhotoPath)
        }
        await setEmployeeNonPhoneUser(employeeId, form.is_non_phone_user)
        await setEmployeeImmigrantWorker(employeeId, form.is_immigrant_worker)
        return employeeId
      }

      const createdId = await createEmployeeRecord({
        employee_code: code,
        full_name: name,
        designation,
        designation_source: designationSource,
        department: form.department,
        employment_type: form.employment_type,
        phone: form.phone || null,
        email: form.email || null,
        address: form.address || null,
        emergency_contact_name: form.emergency_contact_name || null,
        emergency_contact_phone: form.emergency_contact_phone || null,
        branch_id: form.branch_id || null,
        work_location: form.work_location || null,
        date_of_joining: form.date_of_joining || null,
        date_of_birth: form.date_of_birth || null,
        gender: form.gender || null,
        employment_notes: form.employment_notes || null,
        shift_label: form.shift_label || "Standard",
        shift_start: form.shift_start,
        shift_end: form.shift_end,
        break_minutes: Number(form.break_minutes) || 0,
        working_days: form.working_days,
        weekly_off: form.weekly_off === "" ? null : Number(form.weekly_off),
      })
      if (photoFile) {
        await uploadEmployeePhoto(createdId, photoFile, null)
      }
      if (form.is_non_phone_user) {
        await setEmployeeNonPhoneUser(createdId, true)
      }
      if (form.is_immigrant_worker) {
        await setEmployeeImmigrantWorker(createdId, true)
      }
      return createdId
    },
    onSuccess: async (id) => {
      setDirty(false)
      await queryClient.invalidateQueries({ queryKey: employeeKeys.all })
      notify.success(isEdit ? "Employee updated" : "Employee created")
      navigate(`/employees/${id}`)
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const cancelTo =
    isEdit && employeeId ? `/employees/${employeeId}` : "/employees"
  const displayName = form.full_name.trim() || profile.data?.employee.full_name || "Employee"

  if (!canManage) {
    return (
      <section className="mx-auto max-w-3xl">
        <p className="text-sm text-slate-600">
          You need employees.manage to change HR records.
        </p>
        <Button asChild variant="outline" className="mt-4">
          <Link to="/employees">Back</Link>
        </Button>
      </section>
    )
  }

  if (isEdit && profile.isLoading) {
    return <LoadingBlock label="Loading employee…" />
  }

  if (isEdit && !profile.data) {
    return (
      <section className="mx-auto max-w-3xl">
        <p className="text-sm text-slate-600">Employee not found.</p>
        <Button asChild variant="outline" className="mt-4">
          <Link to="/employees">Back</Link>
        </Button>
      </section>
    )
  }

  return (
    <section className="mx-auto max-w-4xl space-y-5">
      <nav className="flex flex-wrap items-center gap-1.5 text-sm text-slate-500">
        <Link to="/employees" className="hover:text-slate-800">
          Employees
        </Link>
        {isEdit && employeeId ? (
          <>
            <span aria-hidden>/</span>
            <Link
              to={`/employees/${employeeId}`}
              className="hover:text-slate-800"
            >
              {displayName}
            </Link>
          </>
        ) : null}
        <span aria-hidden>/</span>
        <span className="font-medium text-slate-800">
          {isEdit ? "Edit" : "Add"}
        </span>
      </nav>

      {/* Header card — same visual language as profile hero (without banner overlap) */}
      <article className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
        <div
          className="h-16 bg-gradient-to-r from-[var(--color-navy)] via-[var(--color-brand)] to-sky-400"
          aria-hidden
        />
        <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex min-w-0 items-center gap-4">
            {/* Square photo tile — Add / Change photo is part of the cube */}
            <div className="shrink-0">
              <button
                type="button"
                className="group relative flex size-28 flex-col items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-b from-slate-50 to-slate-100 text-slate-700 shadow-sm ring-1 ring-slate-200/80 transition hover:from-slate-100 hover:to-slate-200 hover:ring-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand)]"
                aria-label={photoPreview ? "Change photo" : "Add photo"}
                onClick={() => photoInputRef.current?.click()}
              >
                {photoPreview ? (
                  <>
                    <img
                      src={photoPreview}
                      alt=""
                      width={112}
                      height={112}
                      decoding="async"
                      className="absolute inset-0 size-full object-cover"
                    />
                    <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-slate-950/55 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
                      <ImagePlus className="size-6 text-white" aria-hidden />
                      <span className="text-xs font-semibold text-white">
                        Change photo
                      </span>
                    </span>
                  </>
                ) : (
                  <span className="flex flex-col items-center gap-2 px-3 text-center">
                    <span className="flex size-11 items-center justify-center rounded-xl bg-white text-[var(--color-brand)] shadow-sm ring-1 ring-slate-200/80">
                      <ImagePlus className="size-5" aria-hidden />
                    </span>
                    <span className="text-xs font-semibold tracking-tight text-slate-700">
                      Add photo
                    </span>
                    <span className="text-[10px] font-medium leading-tight text-slate-400">
                      {employeeInitials(displayName)}
                    </span>
                  </span>
                )}
              </button>
              <input
                ref={photoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(event) =>
                  onPickPhoto(event.target.files?.[0] ?? null)
                }
              />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-semibold tracking-tight text-slate-900">
                {isEdit ? "Edit profile" : "Add employee"}
              </h1>
              <p className="mt-0.5 truncate text-sm text-slate-500">
                {isEdit
                  ? `${form.employee_code || "—"} · ${form.designation || "No designation"}`
                  : "HR profile only — this does not create a login"}
              </p>
              {photoPreview || existingPhotoPath ? (
                <button
                  type="button"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-red-600"
                  onClick={onClearPhoto}
                >
                  <Trash2 className="size-3" />
                  Remove photo
                </button>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to={cancelTo}>
                <ArrowLeft className="size-4" />
                Back
              </Link>
            </Button>
            <Button
              type="submit"
              size="sm"
              form="employee-form"
              disabled={save.isPending}
            >
              {save.isPending
                ? "Saving…"
                : isEdit
                  ? "Save changes"
                  : "Create employee"}
            </Button>
          </div>
        </div>
      </article>

      <form
        id="employee-form"
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate()
        }}
      >
        <FormCard title="Identity" subtitle="Code, name and role">
          <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            <Field label="Employee code">
              <Input
                value={form.employee_code}
                onChange={(e) => patch("employee_code", e.target.value)}
                required
              />
            </Field>
            <Field label="Full name">
              <Input
                value={form.full_name}
                onChange={(e) => patch("full_name", e.target.value)}
                required
              />
            </Field>
            <Field label="Designation">
              <Input
                list="employee-designation-suggestions"
                value={form.designation}
                onChange={(e) => patch("designation", e.target.value)}
                required
                placeholder="e.g. Owner, Helper, Driver"
              />
              {/* Owner is leave-only (no punch); other titles are operational staff */}
              <datalist id="employee-designation-suggestions">
                {SUGGESTED_DESIGNATIONS.map((label) => (
                  <option key={label} value={label} />
                ))}
              </datalist>
            </Field>
            <Field label="Employment type">
              <select
                className={selectClass}
                value={form.employment_type}
                onChange={(e) => patch("employment_type", e.target.value)}
              >
                {employmentTypes.map((t) => (
                  <option key={t} value={t}>
                    {t.charAt(0).toUpperCase() + t.slice(1)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Department">
              <select
                className={selectClass}
                value={form.department}
                onChange={(e) => patch("department", e.target.value)}
              >
                {EMPLOYEE_DEPARTMENTS.map((department) => (
                  <option key={department} value={department}>
                    {department}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </FormCard>

        <FormCard title="Contact" subtitle="Phone, email and emergency details">
          <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            <Field label="Phone">
              <Input
                value={form.phone}
                onChange={(e) => patch("phone", e.target.value)}
              />
            </Field>
            <Field label="Email">
              <Input
                type="email"
                value={form.email}
                onChange={(e) => patch("email", e.target.value)}
              />
            </Field>
            <Field label="Address" className="sm:col-span-2">
              <Input
                value={form.address}
                onChange={(e) => patch("address", e.target.value)}
              />
            </Field>
            <Field label="Work location">
              <Input
                value={form.work_location}
                onChange={(e) => patch("work_location", e.target.value)}
              />
            </Field>
            <Field label="Emergency contact">
              <Input
                value={form.emergency_contact_name}
                onChange={(e) => patch("emergency_contact_name", e.target.value)}
              />
            </Field>
            <Field label="Emergency phone">
              <Input
                value={form.emergency_contact_phone}
                onChange={(e) => patch("emergency_contact_phone", e.target.value)}
              />
            </Field>
          </div>
          {/* Category ticks sit under the contact fields so the two-column grid stays aligned. */}
          <div className="mt-5 grid gap-x-8 gap-y-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
            <label className="flex min-h-10 items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                className="size-4 rounded border-slate-300"
                checked={form.is_non_phone_user}
                onChange={(e) => patch("is_non_phone_user", e.target.checked)}
              />
              Non-phone user
            </label>
            <label className="flex min-h-10 items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                className="size-4 rounded border-slate-300"
                checked={form.is_immigrant_worker}
                onChange={(e) => patch("is_immigrant_worker", e.target.checked)}
              />
              Immigrant worker
            </label>
          </div>
        </FormCard>

        <FormCard title="Employment" subtitle="Dates, gender and notes">
          <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            <Field label="Date of joining">
              <Input
                type="date"
                value={form.date_of_joining}
                onChange={(e) => patch("date_of_joining", e.target.value)}
              />
            </Field>
            {isEdit ? (
              <Field label="Date of exit">
                <Input
                  type="date"
                  value={form.date_of_exit}
                  onChange={(e) => patch("date_of_exit", e.target.value)}
                />
              </Field>
            ) : (
              <div className="hidden sm:block" aria-hidden />
            )}
            <Field label="Date of birth">
              <Input
                type="date"
                value={form.date_of_birth}
                onChange={(e) => patch("date_of_birth", e.target.value)}
              />
            </Field>
            <Field label="Gender">
              <select
                className={selectClass}
                value={form.gender}
                onChange={(e) => patch("gender", e.target.value)}
              >
                <option value="">Undisclosed</option>
                <option value="female">Female</option>
                <option value="male">Male</option>
                <option value="other">Other</option>
                <option value="undisclosed">Prefer not to say</option>
              </select>
            </Field>
            <Field label="Notes" className="sm:col-span-2">
              <textarea
                className="min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
                value={form.employment_notes}
                onChange={(e) => patch("employment_notes", e.target.value)}
              />
            </Field>
          </div>
        </FormCard>

        <FormCard title="Shift & schedule" subtitle="Hours, break and working week">
          <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            <Field label="Shift label">
              <Input
                value={form.shift_label}
                onChange={(e) => patch("shift_label", e.target.value)}
              />
            </Field>
            <Field label="Break (minutes)">
              <Input
                type="number"
                min={0}
                value={form.break_minutes}
                onChange={(e) => patch("break_minutes", e.target.value)}
              />
            </Field>
            <Field label="Start">
              <Input
                type="time"
                value={form.shift_start}
                onChange={(e) => patch("shift_start", e.target.value)}
              />
            </Field>
            <Field label="End">
              <Input
                type="time"
                value={form.shift_end}
                onChange={(e) => patch("shift_end", e.target.value)}
              />
            </Field>
            <p className="text-xs text-slate-500 sm:col-span-2">
              Working span {shiftMeta.minutes} min
              {shiftMeta.overnight ? " (overnight)" : ""}. End before start is
              allowed for overnight shifts.
            </p>
            <div className="space-y-2 sm:col-span-2">
              <p className="text-xs font-medium text-slate-500">Working days</p>
              <div className="grid grid-cols-7 gap-1.5">
                {WEEKDAY_LABELS.map((label, day) => {
                  const on = form.working_days.includes(day)
                  return (
                    <button
                      key={label}
                      type="button"
                      className={`rounded-md px-1 py-2 text-center text-[11px] font-medium transition ${
                        on
                          ? "bg-[var(--color-navy)] text-white"
                          : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                      }`}
                      onClick={() => {
                        const next = on
                          ? form.working_days.filter((d) => d !== day)
                          : [...form.working_days, day].sort((a, b) => a - b)
                        patch("working_days", next)
                      }}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
            <Field label="Weekly off">
              <select
                className={selectClass}
                value={form.weekly_off}
                onChange={(e) => patch("weekly_off", e.target.value)}
              >
                <option value="">None</option>
                {WEEKDAY_LABELS.map((label, day) => (
                  <option key={label} value={String(day)}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </FormCard>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-5 py-4 shadow-sm ring-1 ring-slate-200/70">
          <p className="text-xs text-slate-500">
            {dirty ? "You have unsaved changes" : "No unsaved changes"}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" type="button">
              <Link to={cancelTo}>Cancel</Link>
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending
                ? "Saving…"
                : isEdit
                  ? "Save changes"
                  : "Create employee"}
            </Button>
          </div>
        </div>
      </form>

      <AppModal
        open={leaveConfirmOpen}
        onOpenChange={(open) => {
          if (!open && leaveBlocker.state === "blocked") {
            leaveBlocker.reset()
          }
        }}
        title="Leave without saving?"
        description="You have unsaved changes on this employee profile. If you leave now, those changes will be lost."
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (leaveBlocker.state === "blocked") leaveBlocker.reset()
              }}
            >
              Keep editing
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (leaveBlocker.state === "blocked") leaveBlocker.proceed()
              }}
            >
              Leave without saving
            </Button>
          </>
        }
      />
    </section>
  )
}

export function NewEmployeePage() {
  return <EmployeeFormPage mode="create" />
}

export function EditEmployeePage() {
  return <EmployeeFormPage mode="edit" />
}
