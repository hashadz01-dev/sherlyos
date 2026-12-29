/**
 * M8.3 HR employee card directory.
 * Active employees can get a login from this directory. Role changes stay on Users & Role.
 */
import { useMemo, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { KeyRound, MoreHorizontal, UserPlus, Users } from "lucide-react"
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
  deleteHrEmployee,
  listEmployeeDirectory,
  provisionEmployeeLogins,
  setHrEmployeeActive,
} from "@/lib/employees/api"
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

  return (
    <section>
      <PageHeader
        title="Employees"
        description="HR staff directory. Active employees can be given a login here."
        action={
          canManage ? (
            <div className="flex flex-wrap gap-2">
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
              ? "No HR employee records yet. Add an employee to get started."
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
    </section>
  )
}
