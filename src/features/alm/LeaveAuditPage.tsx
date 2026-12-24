/**
 * Leave audit — read-only history of leave sent for approval and who decided it.
 * Opened from ALM Overview. Filters stay on the client after the date window loads.
 */
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { ClipboardCheck } from "lucide-react"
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
import { ATTENDANCE_READ, istDateKey } from "@/lib/attendance/rules"
import {
  LEAVE_AUDIT_STATUSES,
  filterLeaveAuditRows,
  formatLeaveAuditRange,
  leaveAuditDepartments,
  leaveAuditMonthRange,
  leaveAuditPeople,
  leaveAuditRouteLabel,
  leaveAuditStatusLabel,
  leaveAuditStatusTone,
  type LeaveAuditStatusFilter,
} from "@/lib/leave/audit"
import { leaveKeys, listLeaveAudit } from "@/lib/leave/api"
import { cn } from "cn"

export function LeaveAuditPage() {
  useDocumentTitle("Leave audit", "Leave sent for approval and who decided it.")
  const access = useAccess()
  // Overview needs attendance.read; field reviewers return to Leave & Applications.
  const backTo = access.can(ATTENDANCE_READ) ? "/alm" : "/alm/leave"
  const backLabel = access.can(ATTENDANCE_READ)
    ? "Back to ALM Overview"
    : "Back to Leave & Applications"
  const month = leaveAuditMonthRange(istDateKey())
  const [fromDate, setFromDate] = useState(month.from)
  const [toDate, setToDate] = useState(month.to)
  const [search, setSearch] = useState("")
  const [department, setDepartment] = useState("all")
  const [employeeId, setEmployeeId] = useState("all")
  const [status, setStatus] = useState<LeaveAuditStatusFilter>("all")

  const audit = useQuery({
    queryKey: leaveKeys.audit(fromDate, toDate),
    queryFn: () => listLeaveAudit(fromDate, toDate),
    enabled: Boolean(fromDate && toDate && toDate >= fromDate),
  })

  const rows = audit.data ?? []
  const departments = useMemo(() => leaveAuditDepartments(rows), [rows])
  const people = useMemo(() => leaveAuditPeople(rows), [rows])
  const visible = useMemo(
    () =>
      filterLeaveAuditRows(rows, {
        search,
        department,
        employeeId,
        status,
      }),
    [rows, search, department, employeeId, status],
  )

  return (
    <section className="space-y-4">
      <PageHeader
        title="Leave audit"
        description="Read-only history of leave sent for approval, who it went to, and who approved or rejected it."
        action={
          <Button asChild variant="outline" size="sm">
            <Link to={backTo}>{backLabel}</Link>
          </Button>
        }
      />

      <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
        <FilterToolbar>
          <SearchField
            label="Search reason, name, or any text"
            value={search}
            onChange={setSearch}
          />
          <label className="grid gap-1.5 text-sm font-medium">
            <span className="leading-none">From</span>
            <input
              aria-label="From"
              type="date"
              value={fromDate}
              onChange={(event) => setFromDate(event.target.value)}
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            <span className="leading-none">To</span>
            <input
              aria-label="To"
              type="date"
              value={toDate}
              onChange={(event) => setToDate(event.target.value)}
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
            />
          </label>
          <FilterSelect label="Department" value={department} onChange={setDepartment}>
            <option value="all">All departments</option>
            {departments.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect label="Person" value={employeeId} onChange={setEmployeeId}>
            <option value="all">All staff</option>
            {people.map((person) => (
              <option key={person.id} value={person.id}>
                {person.label}
              </option>
            ))}
          </FilterSelect>
        </FilterToolbar>

        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Leave status">
          {LEAVE_AUDIT_STATUSES.map((chip) => (
            <button
              key={chip}
              type="button"
              role="tab"
              aria-selected={status === chip}
              onClick={() => setStatus(chip)}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 transition",
                status === chip
                  ? "bg-brand text-white ring-brand"
                  : "bg-white text-slate-700 ring-slate-200/80 hover:ring-brand/40",
              )}
            >
              {leaveAuditStatusLabel(chip)}
            </button>
          ))}
        </div>
      </div>

      {toDate < fromDate ? (
        <EmptyState
          title="Check the date range"
          description="To must be on or after From."
        />
      ) : null}

      {audit.isLoading ? <LoadingBlock label="Loading leave audit" /> : null}

      {audit.isError ? (
        <EmptyState
          title="Leave audit could not load"
          description={audit.error.message}
        />
      ) : null}

      {!audit.isLoading && !audit.isError && toDate >= fromDate ? (
        visible.length === 0 ? (
          <div className="rounded-2xl bg-card ring-1 ring-border">
            <EmptyState
              icon={ClipboardCheck}
              title="No leave in this view"
              description="Applications sent for approval in this date range appear here."
            />
          </div>
        ) : (
          <ul className="space-y-3">
            {visible.map((row) => (
              <li
                key={row.id}
                className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-semibold text-navy">
                      {row.employee_name} ({row.employee_code})
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {[row.department, row.designation].filter(Boolean).join(" · ")}
                      {row.days ? ` · ${row.days} day${row.days === 1 ? "" : "s"}` : ""}
                    </p>
                    <p className="mt-2 text-sm text-navy">
                      {formatLeaveAuditRange(row.from_date, row.to_date)}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {row.reason || "No reason given"}
                    </p>
                    <p className="mt-2 text-sm font-medium text-navy">
                      {leaveAuditRouteLabel(row)}
                    </p>
                    {row.review_note ? (
                      <p className="mt-1 text-sm text-muted-foreground">
                        Note: {row.review_note}
                      </p>
                    ) : null}
                  </div>
                  <StatusBadge tone={leaveAuditStatusTone(row.status)}>
                    {leaveAuditStatusLabel(row.status)}
                  </StatusBadge>
                </div>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  )
}
