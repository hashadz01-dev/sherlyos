/**
 * Recurring Costs — rent, utilities and other repeating bills.
 * Accounts and Admin add plans, record a payment against the current due date,
 * and pause or cancel a plan. Readers can list due dates without writing.
 */
import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CalendarClock, Plus, RefreshCw } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  inputClass,
  tableShellClass,
  thClass,
} from "@/features/purchasing/components/styles"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { formatRupees } from "@/lib/purchasing/money"
import {
  amountText,
  getRecurringCostsOverview,
  listRecurringCosts,
  recordRecurringPayment,
  recurringCostKeys,
  saveRecurringCost,
  setRecurringCostStatus,
  type RecurringBranch,
  type RecurringCategory,
  type RecurringCost,
  type RecurringCostFilters,
} from "@/lib/purchasing/recurring-api"
import {
  dueStateTone,
  formatDueState,
  formatRecurringCategory,
  formatRecurringFrequency,
  formatRecurringStatus,
  recurringDateError,
  recurringDueStates,
  recurringFrequencies,
  recurringPaymentModes,
  recurringStatuses,
  recurringStatusTone,
} from "@/lib/purchasing/recurring-rules"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import { notify } from "@/lib/utilities/notify"

type FormMode =
  | { kind: "add" }
  | { kind: "edit"; cost: RecurringCost }
  | { kind: "pay"; cost: RecurringCost }

/** Today as yyyy-mm-dd in Asia/Kolkata. */
function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

function formatDayLabel(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number)
  if (!year || !month || !day) return dateKey
  const date = new Date(Date.UTC(year, month - 1, day, 6, 30, 0))
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date)
}

export function RecurringCostsPage() {
  useDocumentTitle("Recurring Costs")
  const queryClient = useQueryClient()

  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("")
  const [dueState, setDueState] = useState("")
  const [categoryId, setCategoryId] = useState("")
  const [page, setPage] = useState(1)
  const [formMode, setFormMode] = useState<FormMode | null>(null)

  const filters: RecurringCostFilters = useMemo(
    () => ({
      search,
      status,
      due_state: dueState,
      category_id: categoryId,
      page,
      page_size: 25,
    }),
    [search, status, dueState, categoryId, page],
  )

  const overview = useQuery({
    queryKey: recurringCostKeys.overview(),
    queryFn: getRecurringCostsOverview,
  })

  const list = useQuery({
    queryKey: recurringCostKeys.list(filters),
    queryFn: () => listRecurringCosts(filters),
  })

  const canWrite = overview.data?.can_write === true
  const categories = overview.data?.categories ?? []
  const branches = overview.data?.branches ?? []
  const items = list.data?.items ?? []
  const total = list.data?.total ?? 0
  const pageSize = list.data?.page_size ?? 25
  const pageCount = Math.max(1, Math.ceil(total / pageSize))

  async function refreshAll() {
    await queryClient.invalidateQueries({ queryKey: recurringCostKeys.all })
  }

  const statusChange = useMutation({
    mutationFn: ({ id, next }: { id: string; next: string }) =>
      setRecurringCostStatus(id, next),
    onSuccess: async (result) => {
      notify.success(`${result.cost_no} is now ${formatRecurringStatus(result.status).toLowerCase()}.`)
      await refreshAll()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Recurring Costs"
        description="Add rent, utilities and other costs that repeat, then record each payment against the due date."
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void refreshAll()}
              disabled={overview.isFetching || list.isFetching}
            >
              <RefreshCw className="size-4" />
              Refresh
            </Button>
            {canWrite ? (
              <Button type="button" onClick={() => setFormMode({ kind: "add" })}>
                <Plus className="size-4" />
                Add
              </Button>
            ) : null}
          </div>
        }
      />

      {overview.isLoading ? (
        <LoadingBlock />
      ) : overview.isError ? (
        <EmptyState
          icon={CalendarClock}
          title="Recurring costs could not be loaded"
          description={overview.error.message}
        />
      ) : overview.data ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Kpi label="Active costs" value={String(overview.data.active_count)} />
          <Kpi
            label="Due or overdue"
            value={String(overview.data.due_count)}
            tone={overview.data.due_count > 0 ? "warning" : "neutral"}
          />
          <Kpi
            label="Overdue"
            value={String(overview.data.overdue_count)}
            tone={overview.data.overdue_count > 0 ? "danger" : "neutral"}
          />
        </div>
      ) : null}

      {formMode?.kind === "add" || formMode?.kind === "edit" ? (
        <CostForm
          cost={formMode.kind === "edit" ? formMode.cost : null}
          categories={categories}
          branches={branches}
          onClose={() => setFormMode(null)}
          onSaved={async () => {
            setFormMode(null)
            setPage(1)
            await refreshAll()
          }}
        />
      ) : null}

      {formMode?.kind === "pay" ? (
        <PaymentForm
          cost={formMode.cost}
          onClose={() => setFormMode(null)}
          onSaved={async () => {
            setFormMode(null)
            await refreshAll()
          }}
        />
      ) : null}

      <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-navy">Cost plans</h2>
          <p className="text-sm text-muted-foreground">
            Next due dates stay on the plan until a payment is recorded.
            {total > 0 ? ` Showing ${total} cost${total === 1 ? "" : "s"}.` : ""}
          </p>
        </div>

        <div className="mb-3 flex flex-wrap gap-2">
          <input
            className={`${inputClass} min-w-[12rem] flex-1`}
            placeholder="Name, payee, reference…"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(1)
            }}
            aria-label="Search recurring costs"
          />
          <select
            className={inputClass}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value)
              setPage(1)
            }}
            aria-label="Filter by status"
          >
            <option value="">All statuses</option>
            {recurringStatuses.map((value) => (
              <option key={value} value={value}>
                {formatRecurringStatus(value)}
              </option>
            ))}
          </select>
          <select
            className={inputClass}
            value={dueState}
            onChange={(event) => {
              setDueState(event.target.value)
              setPage(1)
            }}
            aria-label="Filter by due date"
          >
            <option value="">All due dates</option>
            {recurringDueStates
              .filter((value) => value !== "none")
              .map((value) => (
                <option key={value} value={value}>
                  {formatDueState(value)}
                </option>
              ))}
          </select>
          <select
            className={inputClass}
            value={categoryId}
            onChange={(event) => {
              setCategoryId(event.target.value)
              setPage(1)
            }}
            aria-label="Filter by category"
          >
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </div>

        {list.isLoading ? (
          <LoadingBlock />
        ) : list.isError ? (
          <EmptyState
            icon={CalendarClock}
            title="Cost plans could not be loaded"
            description={list.error.message}
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title="No recurring costs yet"
            description={
              canWrite
                ? "Use Add to record rent, utilities or any other cost that repeats."
                : "Accounts will add recurring costs here. You can review them once they exist."
            }
          />
        ) : (
          <>
            <div className={tableShellClass}>
              <table className="w-full min-w-[64rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className={thClass}>Ref</th>
                    <th className={thClass}>Cost</th>
                    <th className={thClass}>Category</th>
                    <th className={`${thClass} text-right`}>Amount</th>
                    <th className={thClass}>Frequency</th>
                    <th className={thClass}>Next due</th>
                    <th className={thClass}>Status</th>
                    {canWrite ? <th className={thClass}>Actions</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => (
                    <tr key={row.id} className="border-b border-border/70 align-top">
                      <td className="px-3 py-2.5 font-medium text-navy whitespace-nowrap">
                        {row.cost_no}
                      </td>
                      <td className="px-3 py-2.5">
                        <div>{row.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {[
                            row.payee,
                            row.branch_name
                              ? formatGodownLabel({
                                  code: row.branch_code,
                                  name: row.branch_name,
                                })
                              : "Company",
                            row.last_paid_on
                              ? `Last paid ${formatDayLabel(row.last_paid_on)}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">
                        {formatRecurringCategory(
                          row.category_name,
                          row.category_other,
                          row.category_code,
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatRupees(amountText(row.amount))}
                      </td>
                      <td className="px-3 py-2.5">
                        {formatRecurringFrequency(row.frequency, row.interval_months)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div>{formatDayLabel(row.next_due_date)}</div>
                        {row.status === "active" ? (
                          <StatusBadge tone={dueStateTone(row.due_state)}>
                            {formatDueState(row.due_state)}
                          </StatusBadge>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge tone={recurringStatusTone(row.status)}>
                          {formatRecurringStatus(row.status)}
                        </StatusBadge>
                      </td>
                      {canWrite ? (
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {row.status !== "cancelled" ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setFormMode({ kind: "edit", cost: row })}
                              >
                                Edit
                              </Button>
                            ) : null}
                            {row.status === "active" ? (
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => setFormMode({ kind: "pay", cost: row })}
                              >
                                Record payment
                              </Button>
                            ) : null}
                            {row.status === "active" ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={statusChange.isPending}
                                onClick={() =>
                                  statusChange.mutate({ id: row.id, next: "paused" })
                                }
                              >
                                Pause
                              </Button>
                            ) : null}
                            {row.status === "paused" ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={statusChange.isPending}
                                onClick={() =>
                                  statusChange.mutate({ id: row.id, next: "active" })
                                }
                              >
                                Resume
                              </Button>
                            ) : null}
                            {row.status !== "cancelled" ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={statusChange.isPending}
                                onClick={() =>
                                  statusChange.mutate({ id: row.id, next: "cancelled" })
                                }
                              >
                                Cancel
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pageCount > 1 ? (
              <div className="mt-3 flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  Previous
                </Button>
                <span className="text-sm text-muted-foreground">
                  Page {page} of {pageCount}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page >= pageCount}
                  onClick={() =>
                    setPage((current) => Math.min(pageCount, current + 1))
                  }
                >
                  Next
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}

function Kpi({
  label,
  value,
  tone = "neutral",
}: {
  label: string
  value: string
  tone?: "warning" | "danger" | "neutral"
}) {
  const valueClass =
    tone === "danger"
      ? "text-rose-700"
      : tone === "warning"
        ? "text-amber-700"
        : "text-navy"

  return (
    <div className="rounded-2xl bg-card p-4 ring-1 ring-border">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className={`mt-2 text-2xl font-semibold tabular-nums ${valueClass}`}>
        {value}
      </p>
    </div>
  )
}

function CostForm({
  cost,
  categories,
  branches,
  onClose,
  onSaved,
}: {
  cost: RecurringCost | null
  categories: RecurringCategory[]
  branches: RecurringBranch[]
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const today = istToday()
  const [name, setName] = useState(cost?.name ?? "")
  const [categoryId, setCategoryId] = useState(cost?.category_id ?? "")
  const [categoryOther, setCategoryOther] = useState(cost?.category_other ?? "")
  const [payee, setPayee] = useState(cost?.payee ?? "")
  const [amount, setAmount] = useState(cost ? String(cost.amount) : "")
  const [frequency, setFrequency] = useState(cost?.frequency ?? "monthly")
  const [intervalMonths, setIntervalMonths] = useState(
    cost?.frequency === "custom" ? String(cost.interval_months) : "2",
  )
  const [startDate, setStartDate] = useState(cost?.start_date ?? today)
  const [nextDue, setNextDue] = useState(cost?.next_due_date ?? today)
  const [endDate, setEndDate] = useState(cost?.end_date ?? "")
  const [branchId, setBranchId] = useState(cost?.branch_id ?? "")
  const [notes, setNotes] = useState(cost?.notes ?? "")
  // New plans keep next due on the start date until someone edits next due.
  const [nextDueFollowsStart, setNextDueFollowsStart] = useState(!cost)
  const dateError = recurringDateError({ startDate, nextDue, endDate })

  const selectedCategory = categories.find((category) => category.id === categoryId)
  const isOtherCategory = selectedCategory?.code === "other"

  const save = useMutation({
    mutationFn: async () => {
      if (isOtherCategory && categoryOther.trim().length < 2) {
        throw new Error("Describe the Other category.")
      }
      const invalidDates = recurringDateError({ startDate, nextDue, endDate })
      if (invalidDates) throw new Error(invalidDates)
      return saveRecurringCost({
        id: cost?.id,
        name,
        category_id: categoryId,
        category_other: isOtherCategory ? categoryOther.trim() : undefined,
        payee: payee || undefined,
        amount,
        frequency,
        interval_months: frequency === "custom" ? intervalMonths : undefined,
        start_date: startDate,
        next_due_date: nextDue,
        end_date: endDate || undefined,
        branch_id: branchId || undefined,
        notes: notes || undefined,
      })
    },
    onSuccess: async (result) => {
      notify.success(
        cost
          ? `${result.cost_no} updated.`
          : `${result.cost_no} added.`,
      )
      await onSaved()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  return (
    <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-navy">
            {cost ? `Edit ${cost.cost_no}` : "Add recurring cost"}
          </h2>
          <p className="text-sm text-muted-foreground">
            Start date is the first bill. Next due is the unpaid bill, and it
            moves forward by the frequency after a payment. End date is the last
            day a bill can fall due.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Cancel
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Name</span>
          <input
            className={inputClass}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Office rent"
            aria-label="Name"
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Amount (₹)</span>
          <input
            className={inputClass}
            inputMode="decimal"
            placeholder="25000.00"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            aria-label="Amount"
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Category</span>
          <select
            className={inputClass}
            value={categoryId}
            onChange={(event) => {
              const nextId = event.target.value
              setCategoryId(nextId)
              const next = categories.find((category) => category.id === nextId)
              if (next?.code !== "other") setCategoryOther("")
            }}
            aria-label="Category"
          >
            <option value="">Choose category</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        {isOtherCategory ? (
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Other category</span>
            <input
              className={inputClass}
              value={categoryOther}
              onChange={(event) => setCategoryOther(event.target.value)}
              placeholder="e.g. Security retainer"
              aria-label="Other category description"
            />
          </label>
        ) : null}
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Payee (optional)</span>
          <input
            className={inputClass}
            value={payee}
            onChange={(event) => setPayee(event.target.value)}
            placeholder="Landlord or vendor"
            aria-label="Payee"
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Frequency</span>
          <select
            className={inputClass}
            value={frequency}
            onChange={(event) => setFrequency(event.target.value)}
            aria-label="Frequency"
          >
            {recurringFrequencies.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {frequency === "custom" ? (
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Every (months)</span>
            <input
              className={inputClass}
              inputMode="numeric"
              value={intervalMonths}
              onChange={(event) => setIntervalMonths(event.target.value)}
              aria-label="Custom interval months"
            />
          </label>
        ) : null}
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Start date</span>
          <input
            type="date"
            lang="en-GB"
            className={inputClass}
            value={startDate}
            onChange={(event) => {
              const nextStart = event.target.value
              setStartDate(nextStart)
              if (nextDueFollowsStart || (nextStart && nextDue && nextDue < nextStart)) {
                setNextDue(nextStart)
              }
            }}
            aria-label="Start date"
          />
          <span className="block text-xs text-muted-foreground">
            {startDate ? formatDayLabel(startDate) : "First bill date"}
          </span>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Next due</span>
          <input
            type="date"
            lang="en-GB"
            className={inputClass}
            value={nextDue}
            min={startDate || undefined}
            max={endDate || undefined}
            onChange={(event) => {
              setNextDueFollowsStart(false)
              setNextDue(event.target.value)
            }}
            aria-label="Next due"
          />
          <span className="block text-xs text-muted-foreground">
            {nextDue ? formatDayLabel(nextDue) : "Unpaid bill date"}
          </span>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">End date (optional)</span>
          <input
            type="date"
            lang="en-GB"
            className={inputClass}
            value={endDate}
            min={startDate || undefined}
            onChange={(event) => setEndDate(event.target.value)}
            aria-label="End date"
          />
          <span className="block text-xs text-muted-foreground">
            {endDate ? formatDayLabel(endDate) : "Leave blank if the cost continues"}
          </span>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Godown (optional)</span>
          <select
            className={inputClass}
            value={branchId}
            onChange={(event) => setBranchId(event.target.value)}
            aria-label="Godown"
          >
            <option value="">Company</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {formatGodownLabel(branch)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Notes (optional)</span>
          <input
            className={inputClass}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            aria-label="Notes"
          />
        </label>
      </div>

      {dateError ? (
        <p className="mt-3 text-sm text-red-600" role="alert">
          {dateError}
        </p>
      ) : null}

      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={save.isPending || Boolean(dateError)}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Saving…" : cost ? "Save changes" : "Save cost"}
        </Button>
      </div>
    </div>
  )
}

function PaymentForm({
  cost,
  onClose,
  onSaved,
}: {
  cost: RecurringCost
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [paidOn, setPaidOn] = useState(istToday())
  const [amount, setAmount] = useState(String(cost.amount))
  const [paymentMode, setPaymentMode] = useState("bank_transfer")
  const [voucherRef, setVoucherRef] = useState("")
  const [notes, setNotes] = useState("")

  const save = useMutation({
    mutationFn: () =>
      recordRecurringPayment({
        id: cost.id,
        paid_on: paidOn,
        amount,
        payment_mode: paymentMode,
        voucher_ref: voucherRef || undefined,
        notes: notes || undefined,
      }),
    onSuccess: async (result) => {
      notify.success(
        result.status === "cancelled"
          ? `${result.cost_no} paid and closed after the end date.`
          : `${result.cost_no} paid · next due ${formatDayLabel(result.next_due_date)}`,
      )
      await onSaved()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  return (
    <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-navy">
            Record payment · {cost.cost_no}
          </h2>
          <p className="text-sm text-muted-foreground">
            Settles the due date {formatDayLabel(cost.next_due_date)} for {cost.name}.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Cancel
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Paid on</span>
          <input
            type="date"
            lang="en-GB"
            className={inputClass}
            value={paidOn}
            onChange={(event) => setPaidOn(event.target.value)}
            aria-label="Paid on"
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Amount (₹)</span>
          <input
            className={inputClass}
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            aria-label="Payment amount"
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Payment mode</span>
          <select
            className={inputClass}
            value={paymentMode}
            onChange={(event) => setPaymentMode(event.target.value)}
            aria-label="Payment mode"
          >
            {recurringPaymentModes.map((mode) => (
              <option key={mode.value} value={mode.value}>
                {mode.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Voucher / ref (optional)</span>
          <input
            className={inputClass}
            value={voucherRef}
            onChange={(event) => setVoucherRef(event.target.value)}
            aria-label="Voucher"
          />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Notes (optional)</span>
          <input
            className={inputClass}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            aria-label="Payment notes"
          />
        </label>
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save payment"}
        </Button>
      </div>
    </div>
  )
}
