/**
 * Leave & Applications — single ALM module with tabs:
 * - Leave approvals (Admin / leave.approve only; placeholder until approval chain)
 * - Apply leave (linked HR profile, including Owner)
 */
import { useMemo, useState } from "react"
import { Link, Navigate, useSearchParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CalendarClock, ClipboardCheck, Link2Off } from "lucide-react"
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
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { sidebarProfileKeys } from "@/lib/alm/sidebar-profile"
import { istDateKey } from "@/lib/attendance/rules"
import {
  applyLeave,
  getLeaveBalance,
  getMyLeaveEmployeeId,
  leaveKeys,
  listMyLeaveApplications,
} from "@/lib/leave/api"
import {
  LEAVE_APPLY,
  LEAVE_APPROVE,
  formatLeaveBalance,
  leaveIstYear,
} from "@/lib/leave/rules"
import { cn } from "cn"
import { notify } from "@/lib/utilities/notify"

type LeaveTab = "approvals" | "apply"

export function LeaveApplicationsPage() {
  useDocumentTitle("Leave & Applications")
  const access = useAccess()
  const canApprove = access.can(LEAVE_APPROVE)
  const canApply = access.can(LEAVE_APPLY)
  const [params, setParams] = useSearchParams()

  const requested = params.get("tab") === "approvals" ? "approvals" : "apply"
  // Admin defaults to approvals; staff only ever sees apply
  const tab: LeaveTab = canApprove
    ? requested === "apply" && canApply
      ? "apply"
      : "approvals"
    : "apply"

  function setTab(next: LeaveTab) {
    const nextParams = new URLSearchParams(params)
    if (next === "approvals") nextParams.set("tab", "approvals")
    else nextParams.delete("tab")
    setParams(nextParams, { replace: true })
  }

  if (!canApprove && !canApply) {
    return (
      <section className="min-w-0">
        <PageHeader
          title="Leave & Applications"
          description="Review leave and apply for your own leave."
        />
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={ClipboardCheck}
            title="No leave access"
            description="You need leave.apply or leave.approve to use this module."
          />
        </div>
      </section>
    )
  }

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Leave & Applications"
        description="Review executive-routed leave and apply for your own leave."
      />

      {canApprove && canApply ? (
        <div
          role="tablist"
          aria-label="Leave views"
          className="flex gap-6 border-b border-border"
        >
          <TabButton
            active={tab === "approvals"}
            onClick={() => setTab("approvals")}
          >
            Leave approvals
          </TabButton>
          <TabButton active={tab === "apply"} onClick={() => setTab("apply")}>
            Apply leave
          </TabButton>
        </div>
      ) : null}

      {tab === "approvals" && canApprove ? <LeaveApprovalsPanel /> : null}
      {tab === "apply" && canApply ? <ApplyLeavePanel /> : null}
      {tab === "apply" && !canApply ? (
        <Navigate to="/alm/leave?tab=approvals" replace />
      ) : null}
    </section>
  )
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: string
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "-mb-px border-b-2 px-0.5 pb-2.5 text-sm font-medium transition",
        active
          ? "border-brand text-navy"
          : "border-transparent text-muted-foreground hover:text-navy",
      )}
    >
      {children}
    </button>
  )
}

/** Admin approvals tab — actions deferred until the approval chain is provided. */
function LeaveApprovalsPanel() {
  return (
    <div className="rounded-2xl bg-card ring-1 ring-border">
      <EmptyState
        icon={ClipboardCheck}
        title="Approval chain not configured yet"
        description="Leave applications are accepted as pending from Apply leave. Approve and reject actions will appear here once you provide the approval chain."
      />
    </div>
  )
}

/** Apply leave tab for the linked HR employee (including Owner). */
function ApplyLeavePanel() {
  const queryClient = useQueryClient()
  const year = leaveIstYear()

  const [fromDate, setFromDate] = useState(() => istDateKey())
  const [toDate, setToDate] = useState(() => istDateKey())
  const [reason, setReason] = useState("")

  const myEmployee = useQuery({
    queryKey: leaveKeys.myEmployeeId,
    queryFn: getMyLeaveEmployeeId,
  })

  const balance = useQuery({
    queryKey: leaveKeys.balance(myEmployee.data ?? null, year),
    queryFn: () => getLeaveBalance({ employeeId: myEmployee.data, year }),
    enabled: Boolean(myEmployee.data),
  })

  const applications = useQuery({
    queryKey: leaveKeys.myApplications,
    queryFn: listMyLeaveApplications,
    enabled: Boolean(myEmployee.data),
  })

  const submit = useMutation({
    mutationFn: () =>
      applyLeave({
        fromDate,
        toDate,
        reason: reason.trim(),
      }),
    onSuccess: async () => {
      notify.success("Leave application submitted")
      setReason("")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: leaveKeys.myApplications }),
        // Keep the ALM sidebar pending-count chip in sync after apply.
        queryClient.invalidateQueries({ queryKey: sidebarProfileKeys.me }),
      ])
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const balanceLabel = useMemo(
    () => formatLeaveBalance(balance.data?.entitled),
    [balance.data?.entitled],
  )

  if (myEmployee.isLoading) return <LoadingBlock />

  if (myEmployee.isError) {
    return (
      <div className="rounded-2xl bg-card ring-1 ring-border">
        <EmptyState
          icon={CalendarClock}
          title="Could not resolve your employee link"
          description={myEmployee.error.message}
        />
      </div>
    )
  }

  if (!myEmployee.data) {
    return (
      <div className="rounded-2xl bg-card ring-1 ring-border">
        <EmptyState
          icon={Link2Off}
          title="Login not linked to an employee"
          description="Ask Admin to open Users & Role, assign the job role, and link this login to an HR profile. Leave apply stays unavailable until that link exists."
        />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold tracking-[0.12em] text-muted-foreground uppercase">
              Casual leave balance
            </p>
            <p className="mt-1 text-3xl font-semibold tracking-tight text-navy">
              {balance.isLoading ? "…" : balanceLabel}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {year} entitlement · pending applications do not reduce this display yet
            </p>
          </div>
          <StatusBadge tone="info">Casual</StatusBadge>
        </div>
      </div>

      <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
        <h2 className="text-sm font-semibold text-navy">New application</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Applications are saved as pending until the approval chain is configured.
        </p>
        <form
          className="mt-4 grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (!reason.trim()) {
              notify.error("Reason is required")
              return
            }
            submit.mutate()
          }}
        >
          <label className="grid gap-1.5 text-sm font-medium">
            <span>From</span>
            <input
              type="date"
              required
              value={fromDate}
              onChange={(event) => {
                if (event.target.value) setFromDate(event.target.value)
              }}
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            <span>To</span>
            <input
              type="date"
              required
              value={toDate}
              onChange={(event) => {
                if (event.target.value) setToDate(event.target.value)
              }}
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
            <span>Reason</span>
            <textarea
              required
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Why you need leave"
              className="rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm"
            />
          </label>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={submit.isPending}>
              {submit.isPending ? "Submitting…" : "Submit leave"}
            </Button>
          </div>
        </form>
      </div>

      <div className="rounded-2xl bg-card ring-1 ring-border">
        <div className="border-b border-border px-4 py-3 sm:px-5">
          <h2 className="text-sm font-semibold text-navy">Your applications</h2>
        </div>
        {applications.isLoading ? (
          <LoadingBlock />
        ) : applications.isError ? (
          <EmptyState
            icon={CalendarClock}
            title="Applications could not be loaded"
            description={applications.error.message}
          />
        ) : (applications.data ?? []).length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title="No leave applications yet"
            description="Submitted requests appear here as pending until Admin reviews them."
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>From</TableHead>
                  <TableHead>To</TableHead>
                  <TableHead>Days</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(applications.data ?? []).map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{row.from_date}</TableCell>
                    <TableCell>{row.to_date}</TableCell>
                    <TableCell>{row.days}</TableCell>
                    <TableCell className="max-w-xs truncate">
                      {row.reason || "—"}
                    </TableCell>
                    <TableCell>
                      <StatusBadge tone="warning">{row.status}</StatusBadge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        Need the holiday list?{" "}
        <Link to="/alm/holidays" className="font-medium text-brand">
          Open Holiday calendar
        </Link>
      </p>
    </div>
  )
}
