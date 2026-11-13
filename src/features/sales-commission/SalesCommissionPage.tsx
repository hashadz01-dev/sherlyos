/**
 * Sales Commission hub — salesperson sees own plans; admin lists all salespeople
 * and opens a detail window for target, rates, and attainment.
 * Credits accrue only after POD delivery + reviewed invoice (server-side).
 */
import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  loadSalespeople,
  type SalespersonOption,
} from "@/features/masters/shops/shop-form"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { formatInr } from "@/lib/invoices/rules"
import { canAny } from "@/lib/reports/access"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import {
  SALES_COMMISSION_MANAGE,
  salesCommissionPermissions,
} from "@/lib/sales-commission/access"
import {
  listSalesCommissionPlans,
  salesCommissionKeys,
  upsertSalesCommissionPlan,
  type SalesCommissionProgressPayload,
} from "@/lib/sales-commission/api"
import { notify } from "@/lib/utilities/notify"

function formatDate(value: string) {
  return value.slice(0, 10)
}

type PlanFormState = {
  planId: string | null
  salespersonId: string
  periodStart: string
  periodEnd: string
  targetAmount: string
  baseRatePct: string
  revisedRatePct: string
  status: "active" | "closed"
}

function emptyForm(salespersonId = ""): PlanFormState {
  return {
    planId: null,
    salespersonId,
    periodStart: "",
    periodEnd: "",
    targetAmount: "",
    baseRatePct: "10",
    revisedRatePct: "15",
    status: "active",
  }
}

function activePlanFor(
  plans: SalesCommissionProgressPayload[],
  salespersonId: string,
) {
  const forPerson = plans.filter(
    (row) => row.plan.salesperson_id === salespersonId,
  )
  return (
    forPerson.find((row) => row.plan.status === "active") ?? forPerson[0] ?? null
  )
}

function AttainmentBar({ pct }: { pct: number }) {
  const width = Math.min(Math.max(pct, 0), 100)
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Attainment</span>
        <span>{pct}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100">
        <div
          className="h-full rounded-full bg-brand transition-[width]"
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  )
}

function ProgressDashboard({
  payload,
}: {
  payload: SalesCommissionProgressPayload
}) {
  const { plan, progress, ledger } = payload
  return (
    <div className="grid min-w-0 max-w-full gap-4">
      <dl className="grid min-w-0 gap-3 text-sm sm:grid-cols-2">
        <div className="min-w-0 rounded-xl bg-slate-50 p-3">
          <dt className="text-muted-foreground">Sales target</dt>
          <dd className="mt-1 text-lg font-semibold break-words">
            {formatInr(plan.target_amount)}
          </dd>
        </div>
        <div className="min-w-0 rounded-xl bg-slate-50 p-3">
          <dt className="text-muted-foreground">Current attained</dt>
          <dd className="mt-1 text-lg font-semibold break-words">
            {formatInr(progress.delivered_invoice_sum)}
          </dd>
        </div>
        <div className="min-w-0 rounded-xl bg-slate-50 p-3">
          <dt className="text-muted-foreground">Commission rate</dt>
          <dd className="mt-1 text-lg font-semibold">{plan.base_rate_pct}%</dd>
        </div>
        <div className="min-w-0 rounded-xl bg-slate-50 p-3">
          <dt className="text-muted-foreground">Revised commission</dt>
          <dd className="mt-1 text-lg font-semibold">{plan.revised_rate_pct}%</dd>
        </div>
        <div className="min-w-0 rounded-xl bg-slate-50 p-3 sm:col-span-2">
          <dt className="text-muted-foreground">Commission earned</dt>
          <dd className="mt-1 text-lg font-semibold break-words">
            {formatInr(progress.commission_earned)}
          </dd>
          <p className="mt-1 text-xs text-muted-foreground">
            Rate in force: {progress.rate_in_force_pct}%
            {progress.target_attained
              ? " (revised — target attained)"
              : " (base)"}
          </p>
        </div>
      </dl>

      <AttainmentBar pct={progress.pct_to_target} />

      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>
          Period {formatDate(plan.period_start)} → {formatDate(plan.period_end)}
        </span>
        <StatusBadge tone={plan.status === "active" ? "success" : "neutral"}>
          {plan.status}
        </StatusBadge>
      </div>

      {ledger.length > 0 ? (
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-[28rem] text-left text-sm">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-2 font-medium">Delivered</th>
                <th className="py-2 pr-2 font-medium">Invoice</th>
                <th className="py-2 pr-2 font-medium">Rate</th>
                <th className="py-2 font-medium">Commission</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((row) => (
                <tr key={row.id} className="border-b border-border/60">
                  <td className="py-2 pr-2 whitespace-nowrap">
                    {row.delivered_at.slice(0, 10)}
                  </td>
                  <td className="py-2 pr-2 break-words">
                    {formatInr(row.invoice_amount)}
                  </td>
                  <td className="py-2 pr-2">{row.rate_pct_applied}%</td>
                  <td className="py-2 break-words">
                    {formatInr(row.commission_amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          No delivered + reviewed invoices credited in this period yet.
        </p>
      )}
    </div>
  )
}

function PlanFormFields({
  form,
  setForm,
  salespeople,
  lockSalesperson,
}: {
  form: PlanFormState
  setForm: (updater: (current: PlanFormState) => PlanFormState) => void
  salespeople: SalespersonOption[]
  lockSalesperson?: boolean
}) {
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <Label className="grid gap-1.5 text-sm">
        Salesperson
        <select
          className="h-10 w-full min-w-0 max-w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"
          value={form.salespersonId}
          required
          disabled={lockSalesperson || Boolean(form.planId)}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              salespersonId: event.target.value,
            }))
          }
        >
          <option value="">Select salesperson</option>
          {salespeople.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </select>
      </Label>
      <Label className="grid gap-1.5 text-sm">
        Status
        <select
          className="h-10 w-full min-w-0 max-w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"
          value={form.status}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              status: event.target.value as "active" | "closed",
            }))
          }
        >
          <option value="active">Active</option>
          <option value="closed">Closed</option>
        </select>
      </Label>
      <Label className="grid gap-1.5 text-sm">
        Period start
        <Input
          type="date"
          required
          value={form.periodStart}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              periodStart: event.target.value,
            }))
          }
        />
      </Label>
      <Label className="grid gap-1.5 text-sm">
        Period end
        <Input
          type="date"
          required
          value={form.periodEnd}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              periodEnd: event.target.value,
            }))
          }
        />
      </Label>
      <Label className="grid gap-1.5 text-sm">
        Target (INR invoice value)
        <Input
          inputMode="decimal"
          required
          value={form.targetAmount}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              targetAmount: event.target.value,
            }))
          }
        />
      </Label>
      <Label className="grid gap-1.5 text-sm">
        Commission rate %
        <Input
          inputMode="decimal"
          required
          value={form.baseRatePct}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              baseRatePct: event.target.value,
            }))
          }
        />
      </Label>
      <Label className="grid gap-1.5 text-sm sm:col-span-2">
        Revised commission % (after target attained)
        <Input
          inputMode="decimal"
          required
          value={form.revisedRatePct}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              revisedRatePct: event.target.value,
            }))
          }
        />
      </Label>
    </div>
  )
}

export function SalesCommissionPage() {
  useDocumentTitle("Sales Commission")
  const access = useAccess()
  const queryClient = useQueryClient()
  const allowed = canAny(access, salesCommissionPermissions)
  const canManage = access.can(SALES_COMMISSION_MANAGE)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<PlanFormState>(emptyForm())
  const [formError, setFormError] = useState<string | null>(null)

  const plans = useQuery({
    queryKey: salesCommissionKeys.list(null, null),
    queryFn: () => listSalesCommissionPlans(),
    enabled: allowed && !access.loading,
  })

  const salespeople = useQuery({
    queryKey: ["salesperson-options", "commission"],
    queryFn: loadSalespeople,
    enabled: canManage,
  })

  const planRows = useMemo(() => plans.data ?? [], [plans.data])
  const people = useMemo(() => {
    const rows = [...(salespeople.data ?? [])]
    rows.sort((a, b) => a.name.localeCompare(b.name))
    return rows
  }, [salespeople.data])

  const selectedPerson = people.find((row) => row.id === selectedId) ?? null
  const selectedPayload = selectedId
    ? activePlanFor(planRows, selectedId)
    : null

  const save = useMutation({
    mutationFn: () =>
      upsertSalesCommissionPlan({
        salespersonId: form.salespersonId,
        periodStart: form.periodStart,
        periodEnd: form.periodEnd,
        targetAmount: Number(form.targetAmount),
        baseRatePct: Number(form.baseRatePct),
        revisedRatePct: Number(form.revisedRatePct),
        planId: form.planId,
        status: form.status,
      }),
    onSuccess: async () => {
      notify.success(form.planId ? "Plan updated." : "Plan created.")
      setFormOpen(false)
      setFormError(null)
      await queryClient.invalidateQueries({ queryKey: salesCommissionKeys.all })
    },
    onError: (caught) => {
      setFormError(toUserRpcMessage(caught))
    },
  })

  function openCreate(forSalespersonId?: string) {
    setForm(emptyForm(forSalespersonId ?? selectedId ?? ""))
    setFormError(null)
    setFormOpen(true)
  }

  function openEdit(payload: SalesCommissionProgressPayload) {
    setForm({
      planId: payload.plan.id,
      salespersonId: payload.plan.salesperson_id,
      periodStart: formatDate(payload.plan.period_start),
      periodEnd: formatDate(payload.plan.period_end),
      targetAmount: String(payload.plan.target_amount),
      baseRatePct: String(payload.plan.base_rate_pct),
      revisedRatePct: String(payload.plan.revised_rate_pct),
      status: payload.plan.status,
    })
    setFormError(null)
    setFormOpen(true)
  }

  // Salesperson self-service: own plan cards (no roster).
  if (!canManage) {
    return (
      <section className="grid min-w-0 max-w-full gap-5">
        <PageHeader
          title="Sales Commission"
          description="Your commission target and progress. Counted from delivered orders with reviewed invoice value (INR)."
        />
        {!access.loading && !allowed ? (
          <p role="alert" className="text-sm text-destructive">
            You do not have permission to view Sales Commission.
          </p>
        ) : null}
        {plans.isLoading ? (
          <LoadingBlock label="Loading commission plans" />
        ) : null}
        {plans.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {toUserRpcMessage(plans.error)}
          </p>
        ) : null}
        {!plans.isLoading && planRows.length === 0 && allowed ? (
          <EmptyState
            title="No commission plans"
            description="An administrator has not assigned a commission plan for you yet."
          />
        ) : null}
        <div className="grid min-w-0 gap-4">
          {planRows.map((payload) => (
            <article
              key={payload.plan.id}
              className="grid min-w-0 gap-3 rounded-2xl bg-card p-4 ring-1 ring-border"
            >
              <ProgressDashboard payload={payload} />
            </article>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Showing plans for your account only.
        </p>
      </section>
    )
  }

  return (
    <section className="grid min-w-0 max-w-full gap-5">
      <PageHeader
        title="Sales Commission"
        description="Open a salesperson to view target, commission rates, and attainment. Credits accrue only after successful delivery when the invoice note is reviewed."
        action={
          <Button type="button" onClick={() => openCreate()}>
            New plan
          </Button>
        }
      />

      {!access.loading && !allowed ? (
        <p role="alert" className="text-sm text-destructive">
          You do not have permission to view Sales Commission.
        </p>
      ) : null}

      {salespeople.isLoading || plans.isLoading ? (
        <LoadingBlock label="Loading salespeople" />
      ) : null}
      {salespeople.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {toUserRpcMessage(salespeople.error)}
        </p>
      ) : null}
      {plans.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {toUserRpcMessage(plans.error)}
        </p>
      ) : null}

      {!salespeople.isLoading && people.length === 0 ? (
        <EmptyState
          title="No salespeople"
          description="Active users with the salesperson role appear here."
        />
      ) : null}

      {people.length > 0 ? (
        <div className="overflow-hidden rounded-2xl bg-card ring-1 ring-border">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold">Salespeople</h2>
            <p className="text-xs text-muted-foreground">
              Click a salesperson to open their commission dashboard.
            </p>
          </div>
          <ul className="divide-y divide-border">
            {people.map((person) => {
              const payload = activePlanFor(planRows, person.id)
              return (
                <li key={person.id}>
                  <button
                    type="button"
                    className="flex w-full min-w-0 items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"
                    onClick={() => setSelectedId(person.id)}
                  >
                    <div className="min-w-0">
                      <p className="font-medium break-words text-foreground">
                        {person.name}
                      </p>
                      {payload ? (
                        <p className="mt-0.5 text-sm break-words text-muted-foreground">
                          Target {formatInr(payload.plan.target_amount)} ·{" "}
                          {payload.progress.pct_to_target}% attained ·{" "}
                          {payload.plan.base_rate_pct}% /{" "}
                          {payload.plan.revised_rate_pct}%
                        </p>
                      ) : (
                        <p className="mt-0.5 text-sm text-muted-foreground">
                          No commission plan yet
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 text-sm font-medium text-brand">
                      Open
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      <AppModal
        open={Boolean(selectedId)}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null)
        }}
        title={selectedPerson?.name ?? "Salesperson"}
        description="Sales target, commission rates, and current attainment for this salesperson."
        contentClassName="max-h-[85vh] max-w-2xl overflow-y-auto"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSelectedId(null)}
            >
              Close
            </Button>
            {selectedPayload ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => openEdit(selectedPayload)}
              >
                Edit plan
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => openCreate(selectedId ?? undefined)}
              >
                Create plan
              </Button>
            )}
          </>
        }
      >
        {selectedPayload ? (
          <ProgressDashboard payload={selectedPayload} />
        ) : (
          <EmptyState
            title="No plan yet"
            description="Create a plan with a calendar period, INR target, and base/revised rates for this salesperson."
          />
        )}
      </AppModal>

      <AppModal
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open)
          if (!open) setFormError(null)
        }}
        title={form.planId ? "Edit commission plan" : "New commission plan"}
        description="Rate edits apply to future accruals only. The delivery that crosses the target stays at the base rate."
        contentClassName="max-h-[85vh] max-w-xl overflow-y-auto"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => setFormOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate()}
            >
              {save.isPending ? "Saving…" : "Save plan"}
            </Button>
          </>
        }
      >
        <PlanFormFields
          form={form}
          setForm={setForm}
          salespeople={people}
          lockSalesperson={Boolean(form.salespersonId && selectedId)}
        />
        {formError ? (
          <p role="alert" className="mt-3 text-sm break-words text-destructive">
            {formError}
          </p>
        ) : null}
      </AppModal>
    </section>
  )
}
