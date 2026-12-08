/**
 * Payroll exception query queue (missing bank, LOP without note, etc.).
 */
import { useState } from "react"
import { Link } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { PayrollLinks } from "@/features/payroll/PayrollLinks"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  listPayrollQueries,
  payrollKeys,
  setPayrollQueryStatus,
} from "@/lib/payroll/api"
import {
  payrollPermissions,
  payrollQueryStatuses,
  type PayrollQueryStatus,
} from "@/lib/payroll/rules"
import { notify } from "@/lib/utilities/notify"
import { cn } from "cn"

export function PayrollQueriesPage() {
  useDocumentTitle("Payroll queries", "Exception flags on payroll lines.")
  const access = useAccess()
  const canReview = access.can(payrollPermissions.review)
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<PayrollQueryStatus | "all">("open")

  const queries = useQuery({
    queryKey: payrollKeys.queries(status),
    queryFn: () => listPayrollQueries(status),
  })

  const update = useMutation({
    mutationFn: ({
      id,
      next,
    }: {
      id: string
      next: PayrollQueryStatus
    }) => setPayrollQueryStatus(id, next),
    onSuccess: async () => {
      notify.success("Query updated.")
      await queryClient.invalidateQueries({ queryKey: ["payroll", "queries"] })
      await queryClient.invalidateQueries({ queryKey: payrollKeys.home })
    },
    onError: (error) => {
      notify.error(error instanceof Error ? error.message : "Update failed.")
    },
  })

  return (
    <section className="space-y-4">
      <div className="space-y-3">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand uppercase">
          Payroll
        </p>
        <PageHeader
          title="Queries"
          description="Flags raised during compute — missing bank, LOP without note, and similar."
          action={<PayrollLinks />}
        />
      </div>

      <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100/80 p-1">
        {(["all", ...payrollQueryStatuses] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setStatus(value)}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm font-medium capitalize text-slate-600",
              status === value && "bg-white text-navy shadow-sm",
            )}
          >
            {value}
          </button>
        ))}
      </div>

      {queries.isLoading ? <LoadingBlock label="Loading queries" /> : null}

      {!queries.isLoading && (queries.data?.length ?? 0) === 0 ? (
        <EmptyState
          title={status === "open" ? "No open queries" : "No queries"}
          description="Compute a run to raise exception flags when needed."
        />
      ) : null}

      <ul className="space-y-2">
        {(queries.data ?? []).map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200/80"
          >
            <div>
              <p className="font-medium text-navy">{row.reason_code}</p>
              <p className="text-sm text-slate-500">{row.detail ?? "—"}</p>
              <Link
                to={`/payroll/runs/${row.run_id}`}
                className="text-sm text-brand"
              >
                Open run
              </Link>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge
                tone={
                  row.status === "open"
                    ? "warning"
                    : row.status === "closed"
                      ? "success"
                      : "info"
                }
              >
                {row.status}
              </StatusBadge>
              {canReview && row.status === "open" ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    update.mutate({ id: row.id, next: "acknowledged" })
                  }
                >
                  Acknowledge
                </Button>
              ) : null}
              {canReview && row.status !== "closed" ? (
                <Button
                  size="sm"
                  onClick={() => update.mutate({ id: row.id, next: "closed" })}
                >
                  Close
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
