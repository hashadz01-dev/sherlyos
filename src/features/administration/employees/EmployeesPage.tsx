/**
 * M8.3 HR employee card directory.
 * Active employees can get a login from this directory. Role changes stay on Users & Role.
 */
import { useMemo, useRef, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { KeyRound, MoreHorizontal, Upload, UserPlus, Users } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  FilterSelect,
  FilterToolbar,
  SearchField,
} from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAuth } from "@/hooks/use-auth"
import { useAccess } from "@/lib/access/use-access"
import {
  employeeKeys,
  importEmployeesBatch,
  deleteHrEmployee,
  listEmployeeDirectory,
  provisionEmployeeLogins,
  setHrEmployeeActive,
} from "@/lib/employees/api"
import {
  buildEmployeeImportPreview,
  parseEmployeeWorkbook,
  previewRowsToBatchPayload,
  type EmployeeImportPreview,
} from "@/lib/employees/import"
import {
  EMPLOYEE_DEPARTMENTS,
  EMPLOYEE_MANAGE,
  canSeeImmigrantWorkerLabel,
  departmentForEmployee,
  employeeInitials,
  visibleEmployeeDepartment,
} from "@/lib/employees/rules"
import { notify } from "@/lib/utilities/notify"

export function EmployeesPage() {
  useDocumentTitle("Employees")
  const access = useAccess()
  const { session } = useAuth()
  const viewerUserId = session?.user.id ?? null
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const canManage = access.can(EMPLOYEE_MANAGE)
  const canProvisionLogin = canManage && access.can("roles.assign")
  const fileRef = useRef<HTMLInputElement>(null)

  const [searchParams] = useSearchParams()
  // ALM Active staff KPI links here with ?status=active
  const initialStatus = searchParams.get("status")
  const [search, setSearch] = useState("")
  const [designationFilter, setDesignationFilter] = useState("all")
  const [departmentFilter, setDepartmentFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState(
    initialStatus === "active" || initialStatus === "inactive" ? initialStatus : "all",
  )
  const [menuId, setMenuId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null)
  const [importPreview, setImportPreview] = useState<EmployeeImportPreview | null>(
    null,
  )
  const [importBusy, setImportBusy] = useState(false)
  const [loginBusy, setLoginBusy] = useState(false)

  const directory = useQuery({
    queryKey: employeeKeys.directory("all"),
    queryFn: listEmployeeDirectory,
    staleTime: 5 * 60_000,
  })

  const rows = directory.data ?? []

  const designations = useMemo(
    () =>
      [...new Set(rows.map((r) => r.designation).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [rows],
  )
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows
      .filter((row) => {
        if (designationFilter !== "all" && row.designation !== designationFilter) {
          return false
        }
        const department =
          row.department ||
          departmentForEmployee({
            designation: row.designation,
            employmentType: row.employment_type,
            isImmigrantWorker: row.is_immigrant_worker,
          })
        if (departmentFilter !== "all" && department !== departmentFilter) {
          return false
        }
        if (statusFilter !== "all" && row.status !== statusFilter) return false
        if (!q) return true
        const hay = [
          row.full_name,
          row.employee_code,
          row.designation,
          department,
          row.email ?? "",
          row.phone ?? "",
        ]
          .join(" ")
          .toLowerCase()
        return hay.includes(q)
      })
      // Keep EMP-0001, EMP-0002… order even after filters
      .slice()
      .sort((a, b) =>
        a.employee_code.localeCompare(b.employee_code, undefined, { numeric: true }),
      )
  }, [rows, search, designationFilter, departmentFilter, statusFilter])

  const toggleActive = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      setHrEmployeeActive(id, active),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: employeeKeys.all })
      notify.success("Employee status updated")
      setMenuId(null)
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const removeEmployee = useMutation({
    mutationFn: (id: string) => deleteHrEmployee(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: employeeKeys.all })
      notify.success("Employee deleted")
      setDeleteTarget(null)
      setMenuId(null)
    },
    onError: (error: Error) => notify.error(error.message),
  })

  async function onPickImportFile(file: File | null) {
    if (!file) return
    setImportBusy(true)
    try {
      const buffer = await file.arrayBuffer()
      const raw = parseEmployeeWorkbook(buffer, file.name)
      const preview = buildEmployeeImportPreview(
        file.name,
        raw,
        rows.map((r) => r.employee_code),
        rows.map((r) => r.full_name),
      )
      setImportPreview(preview)
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Could not read workbook")
    } finally {
      setImportBusy(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  async function confirmImport() {
    if (!importPreview) return
    const payload = previewRowsToBatchPayload(importPreview.rows)
    if (payload.length === 0) {
      notify.error("No valid rows to import")
      return
    }
    setImportBusy(true)
    try {
      const result = await importEmployeesBatch(payload)
      await queryClient.invalidateQueries({ queryKey: employeeKeys.all })
      notify.success(
        `Imported ${result.created_count} employee${result.created_count === 1 ? "" : "s"}`,
      )
      if (result.errors?.length) {
        notify.error(`${result.errors.length} row(s) failed during commit`)
      }
      setImportPreview(null)
    } catch (error) {
      notify.error(
        error instanceof Error
          ? error.message
          : "Import failed — confirm the HR migration is applied on this database",
      )
    } finally {
      setImportBusy(false)
    }
  }

  return (
    <section>
      <PageHeader
        title="Employees"
        description="HR staff directory. Active employees can be given a login here."
        action={
          canManage ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={importBusy}
                onClick={() => fileRef.current?.click()}
              >
                <Upload className="size-4" />
                Import
              </Button>
              {canProvisionLogin ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={loginBusy}
                  onClick={() => {
                    void (async () => {
                      setLoginBusy(true)
                      try {
                        const result = await provisionEmployeeLogins()
                        await queryClient.invalidateQueries({
                          queryKey: employeeKeys.all,
                        })
                        notify.success(
                          `Created ${result.createdCount} login${result.createdCount === 1 ? "" : "s"}.`,
                        )
                        if (result.failedCount > 0) {
                          notify.error(
                            `${result.failedCount} login${result.failedCount === 1 ? "" : "s"} could not be created.`,
                          )
                        }
                      } catch (error) {
                        notify.error(
                          error instanceof Error
                            ? error.message
                            : "Logins could not be created.",
                        )
                      } finally {
                        setLoginBusy(false)
                      }
                    })()
                  }}
                >
                  <KeyRound className="size-4" />
                  {loginBusy ? "Creating logins…" : "Create logins"}
                </Button>
              ) : null}
              <Button type="button" onClick={() => navigate("/employees/new")}>
                <UserPlus className="size-4" />
                Add employee
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(event) => onPickImportFile(event.target.files?.[0] ?? null)}
              />
            </div>
          ) : null
        }
      />

      <FilterToolbar>
        <SearchField label="Search employees" value={search} onChange={setSearch} />
        <FilterSelect
          label="Designation"
          value={designationFilter}
          onChange={setDesignationFilter}
        >
          <option value="all">All designations</option>
          {designations.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect
          label="Department"
          value={departmentFilter}
          onChange={setDepartmentFilter}
        >
          <option value="all">All departments</option>
          {EMPLOYEE_DEPARTMENTS.map((department) => (
            <option key={department} value={department}>
              {department}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect label="Status" value={statusFilter} onChange={setStatusFilter}>
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </FilterSelect>
      </FilterToolbar>

      {directory.isLoading ? <LoadingBlock label="Loading employees…" /> : null}
      {directory.error ? (
        <p className="text-sm text-[var(--status-danger)]">
          {(directory.error as Error).message}
        </p>
      ) : null}

      {!directory.isLoading && !directory.error && filtered.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No employees"
          description={
            rows.length === 0
              ? "No HR employee records yet. Add an employee or import a workbook after review."
              : "No employees match these filters."
          }
        />
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {filtered.map((row) => {
          return (
            <article
              key={row.id}
              className="relative rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 transition hover:ring-slate-300"
            >
              <Link
                to={`/employees/${row.id}`}
                className="grid gap-3 outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
              >
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden
                    className="flex size-11 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-semibold text-slate-700"
                  >
                    {employeeInitials(row.full_name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {row.full_name}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {row.employee_code} · {row.designation}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {visibleEmployeeDepartment(
                        row.department ||
                          departmentForEmployee({
                            designation: row.designation,
                            employmentType: row.employment_type,
                            isImmigrantWorker: row.is_immigrant_worker,
                          }),
                        viewerUserId,
                        row.auth_user_id,
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={row.status === "active" ? "success" : "neutral"}>
                    {row.status === "active" ? "Active" : "Inactive"}
                  </StatusBadge>
                  {/* Immigrant worker sits after Active; hidden on the employee's own card. */}
                  {row.is_immigrant_worker &&
                  canSeeImmigrantWorkerLabel(viewerUserId, row.auth_user_id) ? (
                    <StatusBadge tone="warning">Immigrant worker</StatusBadge>
                  ) : null}
                  {row.login_linked ? (
                    <StatusBadge tone="info">Login linked</StatusBadge>
                  ) : null}
                </div>
              </Link>

              {canManage ? (
                <div className="absolute right-2 top-2">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Employee actions"
                    onClick={(event) => {
                      event.preventDefault()
                      setMenuId((id) => (id === row.id ? null : row.id))
                    }}
                  >
                    <MoreHorizontal className="size-4" />
                  </Button>
                  {menuId === row.id ? (
                    <div className="absolute right-0 z-10 mt-1 w-44 rounded-lg bg-white p-1 shadow-md ring-1 ring-slate-200">
                      <button
                        type="button"
                        className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-50"
                        onClick={() => navigate(`/employees/${row.id}/edit`)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-50"
                        disabled={toggleActive.isPending}
                        onClick={() =>
                          toggleActive.mutate({
                            id: row.id,
                            active: row.status !== "active",
                          })
                        }
                      >
                        {row.status === "active" ? "Deactivate" : "Activate"}
                      </button>
                      {row.status !== "active" ? (
                        <button
                          type="button"
                          className="block w-full rounded-md px-2 py-1.5 text-left text-sm text-red-600 hover:bg-red-50"
                          onClick={() => {
                            setMenuId(null)
                            setDeleteTarget({ id: row.id, name: row.full_name })
                          }}
                        >
                          Delete
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </article>
          )
        })}
      </div>

      <AppModal
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !removeEmployee.isPending) setDeleteTarget(null)
        }}
        title={deleteTarget ? `Delete ${deleteTarget.name}?` : "Delete employee?"}
        description="This permanently removes the inactive employee profile."
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={removeEmployee.isPending}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={removeEmployee.isPending || !deleteTarget}
              onClick={() => {
                if (deleteTarget) removeEmployee.mutate(deleteTarget.id)
              }}
            >
              {removeEmployee.isPending ? "Deleting…" : "Delete"}
            </Button>
          </>
        }
      />

      <AppModal
        open={Boolean(importPreview)}
        onOpenChange={(open) => {
          if (!open && !importBusy) setImportPreview(null)
        }}
        title="Import preview"
        description={
          importPreview
            ? `${importPreview.fileName}: ${importPreview.createCount} create, ${importPreview.skipCount} skip, ${importPreview.needsReviewCount} review, ${importPreview.invalidCount} invalid. Commit only after review.`
            : undefined
        }
        contentClassName="max-w-4xl"
      >
        {importPreview ? (
          <div className="grid gap-4">
            <div className="max-h-80 overflow-auto rounded-xl ring-1 ring-slate-200">
              <table className="w-full min-w-[48rem] text-left text-xs">
                <thead className="sticky top-0 bg-slate-50">
                  <tr>
                    <th className="px-2 py-2 font-medium">Row</th>
                    <th className="px-2 py-2 font-medium">Name</th>
                    <th className="px-2 py-2 font-medium">Designation</th>
                    <th className="px-2 py-2 font-medium">Code</th>
                    <th className="px-2 py-2 font-medium">Action</th>
                    <th className="px-2 py-2 font-medium">Issues</th>
                  </tr>
                </thead>
                <tbody>
                  {importPreview.rows.map((row) => (
                    <tr key={row.rowNumber} className="border-t border-slate-100">
                      <td className="px-2 py-1.5">{row.rowNumber}</td>
                      <td className="px-2 py-1.5">{row.full_name || "—"}</td>
                      <td className="px-2 py-1.5">{row.designation || "—"}</td>
                      <td className="px-2 py-1.5 font-mono">
                        {row.proposed_employee_code || "—"}
                      </td>
                      <td className="px-2 py-1.5 capitalize">
                        {row.importAction.replace(/_/g, " ")}
                      </td>
                      <td className="px-2 py-1.5 text-[var(--status-danger)]">
                        {row.errors.join("; ") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={importBusy}
                onClick={() => setImportPreview(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={importBusy || importPreview.readyToImportCount === 0}
                onClick={() => void confirmImport()}
              >
                {importBusy
                  ? "Importing…"
                  : `Import ${importPreview.readyToImportCount} ready`}
              </Button>
            </div>
          </div>
        ) : null}
      </AppModal>
    </section>
  )
}
