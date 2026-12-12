/**
 * Petty cash — expense-first ledger for Accounts (write) and Admin (view).
 * Balance comes from the ledger; top-ups credit the float when cash runs low.
 */
import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, Banknote, Plus, RefreshCw, Wallet } from "lucide-react"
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
  getPettyCashOverview,
  listPettyCashEntries,
  paymentModes,
  pettyCashKeys,
  recordPettyCashExpense,
  recordPettyCashTopUp,
  type PettyCashEntryFilters,
} from "@/lib/purchasing/petty-cash-api"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import { notify } from "@/lib/utilities/notify"

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

/** Target company float from the operations architecture (INR). */
const PETTY_CASH_FLOAT_TARGET = 25_000

/** Parse ledger amount text/number for threshold comparisons. */
function balanceNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0
  const parsed = Number(String(value).replace(/,/g, ""))
  return Number.isFinite(parsed) ? parsed : 0
}

function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

function istYearMonth(): { year: number; month: number } {
  const [year, month] = istToday().split("-").map(Number)
  return { year: year!, month: month! }
}

function kindTone(kind: string): "danger" | "success" | "info" {
  if (kind === "expense") return "danger"
  if (kind === "opening") return "info"
  return "success"
}

function kindLabel(kind: string) {
  if (kind === "expense") return "Expense"
  if (kind === "opening") return "Opening"
  return "Top-up"
}

type FormMode = "expense" | "top_up" | null

/**
 * Company petty cash workspace: KPIs, add expense / top-up, and month ledger.
 */
export function PettyCashPage() {
  useDocumentTitle("Petty Cash")
  const queryClient = useQueryClient()
  const initial = istYearMonth()

  const [year, setYear] = useState(initial.year)
  const [month, setMonth] = useState(initial.month)
  const [search, setSearch] = useState("")
  const [entryKind, setEntryKind] = useState("")
  const [categoryId, setCategoryId] = useState("")
  const [page, setPage] = useState(1)
  const [formMode, setFormMode] = useState<FormMode>(null)

  const filters: PettyCashEntryFilters = useMemo(
    () => ({
      year,
      month,
      entry_kind: entryKind,
      category_id: categoryId,
      search,
      page,
      page_size: 25,
    }),
    [year, month, entryKind, categoryId, search, page],
  )

  const overview = useQuery({
    queryKey: pettyCashKeys.overview(year, month),
    queryFn: () => getPettyCashOverview(year, month),
  })

  const entries = useQuery({
    queryKey: pettyCashKeys.entries(filters),
    queryFn: () => listPettyCashEntries(filters),
  })

  const canWrite = overview.data?.can_write === true
  const categories = overview.data?.categories ?? []
  const godowns = overview.data?.godowns ?? []
  const items = entries.data?.items ?? []
  const total = entries.data?.total ?? 0
  const pageSize = entries.data?.page_size ?? 25
  const pageCount = Math.max(1, Math.ceil(total / pageSize))

  async function refreshAll() {
    await queryClient.invalidateQueries({ queryKey: pettyCashKeys.all })
  }

  const years = [initial.year - 1, initial.year, initial.year + 1]

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Petty Cash"
        description="Record day-to-day expenses and credit top-ups when the float runs low. Balance is live from the ledger."
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void refreshAll()}
              disabled={overview.isFetching || entries.isFetching}
            >
              <RefreshCw className="size-4" />
              Refresh
            </Button>
            {canWrite ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setFormMode("top_up")}
                >
                  <Wallet className="size-4" />
                  Top-up
                </Button>
                <Button type="button" onClick={() => setFormMode("expense")}>
                  <Plus className="size-4" />
                  Add expense
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-card p-4 ring-1 ring-border">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Year</span>
          <select
            className={inputClass}
            value={year}
            onChange={(event) => {
              setYear(Number(event.target.value))
              setPage(1)
            }}
          >
            {years.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Month</span>
          <select
            className={inputClass}
            value={month}
            onChange={(event) => {
              setMonth(Number(event.target.value))
              setPage(1)
            }}
          >
            {MONTHS.map((label, index) => (
              <option key={label} value={index + 1}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <p className="max-w-xl text-sm text-muted-foreground">
          Float is not a spending cap. Top-up when cash is short; expenses post
          immediately to the ledger.
        </p>
      </div>

      {overview.isLoading ? (
        <LoadingBlock />
      ) : overview.isError ? (
        <EmptyState
          icon={Banknote}
          title="Petty cash could not be loaded"
          description={overview.error.message}
        />
      ) : overview.data ? (
        <div className="space-y-3">
          {balanceNumber(overview.data.balance) < PETTY_CASH_FLOAT_TARGET ? (
            <div
              role="status"
              className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
            >
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-amber-600"
                aria-hidden
              />
              <p>
                The petty cash amount has been decreased to{" "}
                <span className="font-semibold tabular-nums">
                  {formatRupees(amountText(overview.data.balance))}
                </span>
                . Target float is{" "}
                <span className="font-semibold tabular-nums">
                  {formatRupees(String(PETTY_CASH_FLOAT_TARGET.toFixed(2)))}
                </span>
                . Use Top-up to restore cash.
              </p>
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi
              label="Balance"
              value={formatRupees(amountText(overview.data.balance))}
              tone={
                balanceNumber(overview.data.balance) < PETTY_CASH_FLOAT_TARGET
                  ? "danger"
                  : "success"
              }
            />
            <Kpi
              label={`Spent · ${MONTHS[month - 1]}`}
              value={formatRupees(amountText(overview.data.spent_this_month))}
              tone="danger"
            />
            <Kpi
              label={`Topped up · ${MONTHS[month - 1]}`}
              value={formatRupees(amountText(overview.data.topped_up_this_month))}
              tone="info"
            />
            <Kpi
              label="Entries this month"
              value={String(overview.data.entries_this_month)}
              tone="neutral"
            />
          </div>
        </div>
      ) : null}

      {formMode ? (
        <EntryForm
          mode={formMode}
          categories={categories}
          godowns={godowns}
          onClose={() => setFormMode(null)}
          onSaved={async () => {
            setFormMode(null)
            setPage(1)
            await refreshAll()
          }}
        />
      ) : null}

      <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
        <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-navy">
              Ledger · {MONTHS[month - 1]} {year}
            </h2>
            <p className="text-sm text-muted-foreground">
              Debits are expenses. Credits are top-ups and opening float.
              {total > 0 ? ` Showing ${total} entr${total === 1 ? "y" : "ies"}.` : ""}
            </p>
          </div>
        </div>

        <div className="mb-3 flex flex-wrap gap-2">
          <input
            className={`${inputClass} min-w-[12rem] flex-1`}
            placeholder="Voucher, particulars…"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(1)
            }}
          />
          <select
            className={inputClass}
            value={entryKind}
            onChange={(event) => {
              setEntryKind(event.target.value)
              setPage(1)
            }}
            aria-label="Entry kind"
          >
            <option value="">All kinds</option>
            <option value="expense">Expenses</option>
            <option value="top_up">Top-ups</option>
            <option value="opening">Opening</option>
          </select>
          <select
            className={inputClass}
            value={categoryId}
            onChange={(event) => {
              setCategoryId(event.target.value)
              setPage(1)
            }}
            aria-label="Category"
          >
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </div>

        {entries.isLoading ? (
          <LoadingBlock />
        ) : entries.isError ? (
          <EmptyState
            icon={Banknote}
            title="Ledger could not be loaded"
            description={entries.error.message}
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={Banknote}
            title="No petty cash entries yet"
            description={
              canWrite
                ? "Add a top-up (or opening float) first, then record expenses against the balance."
                : "Accounts will record expenses and top-ups here. You can review the ledger once entries exist."
            }
          />
        ) : (
          <>
            <div className={tableShellClass}>
              <table className="w-full min-w-[64rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className={thClass}>Date</th>
                    <th className={thClass}>Voucher</th>
                    <th className={thClass}>Particulars</th>
                    <th className={thClass}>Category</th>
                    <th className={`${thClass} text-right`}>Debit</th>
                    <th className={`${thClass} text-right`}>Credit</th>
                    <th className={`${thClass} text-right`}>Balance</th>
                    <th className={thClass}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => (
                    <tr key={row.id} className="border-b border-border/70">
                      <td className="px-3 py-2.5 whitespace-nowrap">{row.entry_date}</td>
                      <td className="px-3 py-2.5 font-medium text-navy">
                        {row.entry_no}
                      </td>
                      <td className="px-3 py-2.5">
                        <div>{row.particulars}</div>
                        <div className="text-xs text-muted-foreground">
                          {[
                            row.cost_branch_name
                              ? formatGodownLabel({ name: row.cost_branch_name })
                              : null,
                            row.vehicle_label,
                            row.employee_label,
                            row.actor_name ? `by ${row.actor_name}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">
                        {row.category_name ?? "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right text-rose-700">
                        {row.debit != null
                          ? formatRupees(amountText(row.debit))
                          : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">
                        {row.credit != null
                          ? formatRupees(amountText(row.credit))
                          : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold">
                        {formatRupees(amountText(row.balance))}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge tone={kindTone(row.entry_kind)}>
                          {kindLabel(row.entry_kind)}
                        </StatusBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {pageCount > 1 ? (
              <div className="mt-3 flex items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">
                  Page {page} of {pageCount}
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((current) => Math.max(1, current - 1))}
                  >
                    Previous
                  </Button>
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
  tone,
}: {
  label: string
  value: string
  tone: "success" | "danger" | "info" | "neutral"
}) {
  const valueClass =
    tone === "success"
      ? "text-emerald-700"
      : tone === "danger"
        ? "text-rose-700"
        : tone === "info"
          ? "text-sky-700"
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

function EntryForm({
  mode,
  categories,
  godowns,
  onClose,
  onSaved,
}: {
  mode: "expense" | "top_up"
  categories: { id: string; name: string }[]
  godowns: { id: string; code: string; name: string }[]
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const isExpense = mode === "expense"
  const [entryDate, setEntryDate] = useState(istToday())
  const [amount, setAmount] = useState("")
  const [particulars, setParticulars] = useState(
    isExpense ? "" : "Petty cash top-up",
  )
  const [categoryId, setCategoryId] = useState("")
  const [paymentMode, setPaymentMode] = useState("cash")
  const [branchId, setBranchId] = useState("")
  const [vehicleLabel, setVehicleLabel] = useState("")
  const [employeeLabel, setEmployeeLabel] = useState("")
  const [voucherRef, setVoucherRef] = useState("")
  const [notes, setNotes] = useState("")
  const [asOpening, setAsOpening] = useState(false)

  const save = useMutation({
    mutationFn: async () => {
      if (isExpense) {
        return recordPettyCashExpense({
          entry_date: entryDate,
          category_id: categoryId,
          particulars,
          amount,
          payment_mode: paymentMode,
          cost_branch_id: branchId || undefined,
          vehicle_label: vehicleLabel || undefined,
          employee_label: employeeLabel || undefined,
          voucher_ref: voucherRef || undefined,
          notes: notes || undefined,
        })
      }
      return recordPettyCashTopUp({
        entry_date: entryDate,
        amount,
        payment_mode: paymentMode,
        entry_kind: asOpening ? "opening" : "top_up",
        particulars,
        voucher_ref: voucherRef || undefined,
        notes: notes || undefined,
      })
    },
    onSuccess: async (result) => {
      notify.success(
        `${isExpense ? "Expense" : asOpening ? "Opening float" : "Top-up"} ${result.entry_no} recorded · balance ${formatRupees(amountText(result.balance))}`,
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
            {isExpense ? "Add expense" : "Credit top-up"}
          </h2>
          <p className="text-sm text-muted-foreground">
            {isExpense
              ? "Posts immediately against the company petty cash float."
              : "Adds cash to the float when the balance is short."}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Cancel
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Date</span>
          <input
            type="date"
            className={inputClass}
            value={entryDate}
            onChange={(event) => setEntryDate(event.target.value)}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Amount (₹)</span>
          <input
            className={inputClass}
            inputMode="decimal"
            placeholder="1500.00"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Payment mode</span>
          <select
            className={inputClass}
            value={paymentMode}
            onChange={(event) => setPaymentMode(event.target.value)}
          >
            {paymentModes.map((modeOption) => (
              <option key={modeOption.value} value={modeOption.value}>
                {modeOption.label}
              </option>
            ))}
          </select>
        </label>

        {isExpense ? (
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Category</span>
            <select
              className={inputClass}
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
            >
              <option value="">Choose category</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="flex items-end gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={asOpening}
              onChange={(event) => {
                setAsOpening(event.target.checked)
                if (event.target.checked && !particulars.trim()) {
                  setParticulars("Opening float")
                }
              }}
            />
            <span>Record as opening float (once)</span>
          </label>
        )}

        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Particulars</span>
          <input
            className={inputClass}
            value={particulars}
            onChange={(event) => setParticulars(event.target.value)}
            placeholder={
              isExpense ? "Fuel for jeep · Ernakulam run" : "Top-up via cheque"
            }
          />
        </label>

        {isExpense ? (
          <>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Godown (optional)</span>
              <select
                className={inputClass}
                value={branchId}
                onChange={(event) => setBranchId(event.target.value)}
              >
                <option value="">— None —</option>
                {godowns.map((godown) => (
                  <option key={godown.id} value={godown.id}>
                    {formatGodownLabel(godown)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Vehicle (optional)</span>
              <input
                className={inputClass}
                value={vehicleLabel}
                onChange={(event) => setVehicleLabel(event.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Employee (optional)</span>
              <input
                className={inputClass}
                value={employeeLabel}
                onChange={(event) => setEmployeeLabel(event.target.value)}
              />
            </label>
          </>
        ) : null}

        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Voucher / ref (optional)</span>
          <input
            className={inputClass}
            value={voucherRef}
            onChange={(event) => setVoucherRef(event.target.value)}
          />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Notes (optional)</span>
          <input
            className={inputClass}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </label>
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending
            ? "Saving…"
            : isExpense
              ? "Save expense"
              : asOpening
                ? "Save opening"
                : "Save top-up"}
        </Button>
      </div>
    </div>
  )
}
