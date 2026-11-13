/**
 * M8.3 HR employee card directory.
 * Role/godown assignment lives on Users & Role — not here.
 */
import { useMemo, useRef, useState } from "react"
import { Link, useNavigate } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { MoreHorizontal, Upload, UserPlus, Users } from "lucide-react"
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
import { useAccess } from "@/lib/access/use-access"
import {
  employeeKeys,
  importEmployeesBatch,
  listEmployeeDirectory,
  setHrEmployeeActive,
} from "@/lib/employees/api"
import {
  buildEmployeeImportPreview,
  parseEmployeeWorkbook,
  previewRowsToBatchPayload,
  type EmployeeImportPreview,
} from "@/lib/employees/import"
import {
  EMPLOYEE_MANAGE,
  employeeInitials,
} from "@/lib/employees/rules"
import { notify } from "@/lib/utilities/notify"

export function EmployeesPage() {
  useDocumentTitle("Employees")
  const access = useAccess()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const canManage = access.can(EMPLOYEE_MANAGE)
  const fileRef = useRef<HTMLInputElement>(null)

  const [search, setSearch] = useState("")
  const [designationFilter, setDesignationFilter] = useState("all")
  const [departmentFilter, setDepartmentFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState("all")
  const [menuId, setMenuId] = useState<string | null>(null)
  const [importPreview, setImportPreview] = useState<EmployeeImportPreview | null>(
    null,
  )
  const [importBusy, setImportBusy] = useState(false)

  const directory = useQuery({
    queryKey: employeeKeys.directory("all"),
    queryFn: listEmployeeDirectory,
  })

  const rows = directory.data ?? []

  const designations = useMemo(
    () =>
      [...new Set(rows.map((r) => r.designation).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [rows],
  )
  const departments = useMemo(
    () =>
      [...new Set(rows.map((r) => r.department).filter(Boolean) as string[])].sort(
        (a, b) => a.localeCompare(b),
      ),
    [rows],
  )
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((row) => {
      if (designationFilter !== "all" && row.designation !== designationFilter) {
        return false
      }
      if (departmentFilter !== "all" && row.department !== departmentFilter) {
        return false
      }
      if (statusFilter !== "all" && row.status !== statusFilter) return false
      if (!q) return true
      const hay = [
        row.full_name,
        row.employee_code,
        row.designation,
        row.department ?? "",
        row.email ?? "",
        row.phone ?? "",
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(q)
    })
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
        description="HR staff directory. Login accounts and role assignment stay under Users & Role."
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
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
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
                  </div>
                </div>
                <dl className="grid gap-1 text-xs text-muted-foreground">
                  <div className="flex justify-between gap-2">
                    <dt>Department</dt>
                    <dd className="truncate text-foreground">{row.department || "—"}</dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={row.status === "active" ? "success" : "neutral"}>
                    {row.status === "active" ? "Active" : "Inactive"}
                  </StatusBadge>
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
                    <div className="absolute right-0 z-10 mt-1 w-40 rounded-lg bg-white p-1 shadow-md ring-1 ring-slate-200">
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
                    </div>
                  ) : null}
                </div>
              ) : null}
            </article>
          )
        })}
      </div>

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
