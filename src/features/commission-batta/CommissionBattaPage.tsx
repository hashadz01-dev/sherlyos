/**
 * Commission month view.
 * Staff picker on the left. Head totals open a centered record popup.
 * The audit table keeps only the amount for each head.
 */
import { useEffect, useMemo, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { Search, Users } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { StaffAvatar } from "@/features/alm/StaffAvatar"
import { useStaffPhotoMap } from "@/features/alm/use-staff-photos"
import { inputClass, tableShellClass, thClass } from "@/features/purchasing/components/styles"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  commissionBattaKeys,
  getCommissionMonth,
  listCommissionEmployees,
  type CommissionEntry,
} from "@/lib/commission-batta/api"
import { formatCommissionEntryType, formatCommissionMonth, istYearMonth } from "@/lib/commission-batta/rules"
import { formatInr } from "@/lib/invoices/rules"
import { matchesSearch } from "@/lib/masters/filters"
import { cn } from "cn"

/** Popup records stay ten at a time. */
const POPUP_PAGE_SIZE = 10

export function CommissionBattaPage() {
  useDocumentTitle("Commission & Batta")
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const empParam = searchParams.get("emp")
  const activeTab = searchParams.get("tab") === "batta" ? "batta" : "commission"
  const [yearMonth, setYearMonth] = useState(istYearMonth)
  const [search, setSearch] = useState("")
  const [popupHead, setPopupHead] = useState<DetailHead | null>(null)
  const [popupPage, setPopupPage] = useState(1)
  const [battaPage, setBattaPage] = useState(1)

  const month = useQuery({
    queryKey: commissionBattaKeys.month(yearMonth),
    queryFn: () => getCommissionMonth(yearMonth),
  })
  const employees = useQuery({
    queryKey: commissionBattaKeys.employees(),
    queryFn: listCommissionEmployees,
  })

  const staff = useMemo(
    () =>
      [...(employees.data ?? [])].sort((left, right) =>
        left.full_name.localeCompare(right.full_name),
      ),
    [employees.data],
  )
  const filteredStaff = useMemo(
    () =>
      staff.filter((row) =>
        matchesSearch(search, [row.full_name, row.employee_code, row.designation]),
      ),
    [staff, search],
  )
  const staffPhotos = useStaffPhotoMap(filteredStaff.map((row) => row.photo_path))
  const selectedId = useMemo(() => {
    if (empParam && staff.some((row) => row.id === empParam)) return empParam
    return filteredStaff[0]?.id ?? staff[0]?.id ?? null
  }, [empParam, staff, filteredStaff])
  const selectedEmployee = staff.find((row) => row.id === selectedId) ?? null

  useEffect(() => {
    if (!selectedId) return
    if (empParam === selectedId) return
    setSearchParams({ emp: selectedId, tab: activeTab }, { replace: true })
  }, [selectedId, empParam, activeTab, setSearchParams])

  const totals = month.data?.totals
  const payableTotal = useMemo(() => {
    if (!totals) return 0
    return totals.sales + totals.collection + totals.delivery + totals.overtime
  }, [totals])

  const selectedTotals = month.data?.employees.find((row) => row.employee_id === selectedId)
  const selectedPayable = selectedTotals?.payable ?? 0
  const popupEntries = (month.data?.entries ?? []).filter((entry) => {
    if (!popupHead || entry.employee_id !== selectedId || entry.entry_type === "batta") return false
    if (popupHead === "payable") return entry.entry_type !== "negative"
    return entry.entry_type === popupHead
  })
  const popupPageCount = Math.max(1, Math.ceil(popupEntries.length / POPUP_PAGE_SIZE))
  const currentPopupPage = Math.min(popupPage, popupPageCount)
  const pagedPopupEntries = popupEntries.slice(
    (currentPopupPage - 1) * POPUP_PAGE_SIZE,
    currentPopupPage * POPUP_PAGE_SIZE,
  )
  const auditRows = selectedEmployee
    ? auditSummary(selectedTotals, selectedPayable)
    : []
  const battaEntries = (month.data?.entries ?? []).filter(
    (entry) => entry.employee_id === selectedId && entry.entry_type === "batta",
  )
  const battaPageCount = Math.max(1, Math.ceil(battaEntries.length / POPUP_PAGE_SIZE))
  const currentBattaPage = Math.min(battaPage, battaPageCount)
  const pagedBattaEntries = battaEntries.slice(
    (currentBattaPage - 1) * POPUP_PAGE_SIZE,
    currentBattaPage * POPUP_PAGE_SIZE,
  )

  useEffect(() => {
    setPopupPage(1)
    setBattaPage(1)
  }, [selectedId, yearMonth, popupHead, activeTab])

  useEffect(() => {
    if (popupPage > popupPageCount) setPopupPage(popupPageCount)
  }, [popupPage, popupPageCount])

  function selectEmployee(id: string) {
    setPopupHead(null)
    setSearchParams({ emp: id, tab: activeTab })
  }

  function selectTab(tab: "commission" | "batta") {
    setPopupHead(null)
    const next = new URLSearchParams(searchParams)
    next.set("tab", tab)
    if (selectedId) next.set("emp", selectedId)
    setSearchParams(next, { replace: true })
  }

  function openHead(head: DetailHead) {
    setPopupHead(head)
  }

  function openRecord(entry: CommissionEntry) {
    if (!entry.link_path) return
    setPopupHead(null)
    navigate(entry.link_path)
  }

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Commission & Batta"
        description={
          activeTab === "batta"
            ? "Pick an employee to see their route batta for the month."
            : "Pick an employee to see their sales, collection, delivery and overtime for the month."
        }
        action={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" asChild>
              <Link to="/commission-batta/config">Config</Link>
            </Button>
            <Button type="button" variant="outline" asChild>
              <Link to="/sales-commission">Sales plans</Link>
            </Button>
          </div>
        }
      />

      <nav
        className="flex max-w-full flex-wrap gap-1 border-b border-slate-200"
        aria-label="Commission and batta"
      >
        {(["commission", "batta"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            className={cn(
              "shrink-0 px-3 py-2 text-sm font-medium whitespace-nowrap",
              activeTab === tab
                ? "border-b-2 border-slate-900 text-slate-900"
                : "text-muted-foreground",
            )}
            aria-current={activeTab === tab ? "page" : undefined}
            onClick={() => selectTab(tab)}
          >
            {tab === "commission" ? "Commission" : "Batta"}
          </button>
        ))}
      </nav>

      <div className="flex flex-wrap items-end gap-2 rounded-2xl bg-card p-4 ring-1 ring-border">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Month</span>
          <input
            type="month"
            className={inputClass}
            value={yearMonth}
            onChange={(event) => setYearMonth(event.target.value)}
            aria-label="Month"
          />
        </label>
      </div>

      {month.isLoading ? (
        <LoadingBlock />
      ) : month.isError ? (
        <EmptyState title="Commission could not be loaded" description={month.error.message} />
      ) : activeTab === "batta" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Kpi label="Batta" value={totals?.batta ?? 0} />
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <Kpi label="Sales" value={totals?.sales ?? 0} />
            <Kpi label="Collection" value={totals?.collection ?? 0} />
            <Kpi label="Delivery" value={totals?.delivery ?? 0} />
            <Kpi label="Overtime" value={totals?.overtime ?? 0} />
            <Kpi label="Negative" value={totals?.negative_sales ?? 0} />
            <Kpi label="Payable" value={payableTotal} />
          </div>
          {(totals?.negative_sales ?? 0) < 0 ? (
            <p className="text-sm text-amber-800">
              Cancelled commission still open: {formatInr(totals?.negative_sales)}.
              Later commission clears it until it reaches zero. It is not deducted from salary,
              and payroll commission starts only after that balance is cleared.
            </p>
          ) : null}
        </>
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <aside
          aria-label="Staff list"
          className="flex h-[min(24rem,55vh)] w-full shrink-0 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border lg:sticky lg:top-4 lg:h-[calc(100vh-7.5rem)] lg:w-[22rem]"
        >
          <div className="shrink-0 border-b border-border p-3">
            <p className="mb-2 text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
              Staff
            </p>
            <label className="relative block">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search staff"
                placeholder="Search staff"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-10 w-full rounded-lg border border-input bg-transparent pr-3 pl-9 text-sm"
              />
            </label>
          </div>
          {employees.isLoading ? (
            <LoadingBlock />
          ) : employees.isError ? (
            <EmptyState
              icon={Users}
              title="Staff list could not be loaded"
              description={employees.error.message}
            />
          ) : filteredStaff.length === 0 ? (
            <EmptyState icon={Users} title="No staff match" description="Try another search." />
          ) : (
            <ul className="panel-scroll min-h-0 flex-1 divide-y divide-border overflow-y-auto overscroll-y-contain">
              {filteredStaff.map((row) => {
                const active = row.id === selectedId
                const rowTotal = month.data?.employees.find((item) => item.employee_id === row.id)
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => selectEmployee(row.id)}
                      className={cn(
                        "flex w-full items-center gap-3 px-3 py-2.5 text-left transition",
                        active ? "bg-[#eef6fc]" : "hover:bg-slate-50",
                      )}
                    >
                      <StaffAvatar
                        name={row.full_name}
                        photoPath={row.photo_path}
                        photoUrl={row.photo_path ? (staffPhotos.get(row.photo_path) ?? null) : null}
                        active={active}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-navy">
                          {row.full_name}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {row.employee_code} · {row.designation}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {formatInr(
                          activeTab === "batta" ? (rowTotal?.batta ?? 0) : (rowTotal?.payable ?? 0),
                        )}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col space-y-4 rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5 lg:min-h-[calc(100vh-7.5rem)]">
          {!selectedEmployee ? (
            <EmptyState
              icon={Users}
              title="Pick a staff member"
              description={
                activeTab === "batta"
                  ? "Choose someone from the list to open their batta."
                  : "Choose someone from the list to open their commission."
              }
            />
          ) : activeTab === "batta" ? (
            <>
              <div>
                <h2 className="text-lg font-semibold text-navy">{selectedEmployee.full_name}</h2>
                <p className="text-sm text-muted-foreground">
                  {selectedEmployee.employee_code} · {selectedEmployee.designation} · {formatCommissionMonth(yearMonth)}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Kpi label="Batta" value={selectedTotals?.batta ?? 0} />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-navy">Batta</h3>
                <p className="text-sm text-muted-foreground">
                  Route batta for {selectedEmployee.full_name} in {formatCommissionMonth(yearMonth)}.
                </p>
                <div className={`${tableShellClass} mt-3`}>
                  <table className="w-full min-w-[28rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border">
                        <th className={thClass}>Date</th>
                        <th className={thClass}>Shop</th>
                        <th className={thClass}>Detail</th>
                        <th className={`${thClass} text-right`}>Amount</th>
                        <th className={`${thClass} text-right`}>Payable</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedBattaEntries.length === 0 ? (
                        <tr>
                          <td className="px-4 py-6 text-muted-foreground" colSpan={5}>
                            No batta for this employee this month.
                          </td>
                        </tr>
                      ) : (
                        pagedBattaEntries.map((entry) => (
                          <tr
                            key={entry.id}
                            className={cn(
                              "border-b border-border/70",
                              entry.link_path && "cursor-pointer hover:bg-slate-50",
                            )}
                            onClick={() => openRecord(entry)}
                          >
                            <td className="px-4 py-2.5">{entry.occurred_on ?? "—"}</td>
                            <td className="px-4 py-2.5">{entry.party_name ?? "—"}</td>
                            <td className="px-4 py-2.5">{entry.detail ?? "Batta"}</td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{formatInr(entry.amount)}</td>
                            <td className="px-4 py-2.5 text-right tabular-nums">
                              {formatInr(entry.payable_amount)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {battaEntries.length > 0 ? (
                  <p className="mt-2 text-sm text-muted-foreground">
                    Showing {pagedBattaEntries.length} of {battaEntries.length} records.
                  </p>
                ) : null}
                {battaPageCount > 1 ? (
                  <div className="mt-3 flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={currentBattaPage <= 1}
                      onClick={() => setBattaPage(currentBattaPage - 1)}
                    >
                      Previous
                    </Button>
                    <span className="text-sm text-muted-foreground">
                      Page {currentBattaPage} of {battaPageCount}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={currentBattaPage >= battaPageCount}
                      onClick={() => setBattaPage(currentBattaPage + 1)}
                    >
                      Next
                    </Button>
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <div>
                <h2 className="text-lg font-semibold text-navy">{selectedEmployee.full_name}</h2>
                <p className="text-sm text-muted-foreground">
                  {selectedEmployee.employee_code} · {selectedEmployee.designation} · {formatCommissionMonth(yearMonth)}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Kpi label="Sales" value={selectedTotals?.sales ?? 0} onClick={() => openHead("sales")} />
                <Kpi label="Collection" value={selectedTotals?.collection ?? 0} onClick={() => openHead("collection")} />
                <Kpi label="Delivery" value={selectedTotals?.delivery ?? 0} onClick={() => openHead("delivery")} />
                <Kpi label="Overtime" value={selectedTotals?.overtime ?? 0} onClick={() => openHead("overtime")} />
                <Kpi label="Negative" value={selectedTotals?.negative ?? 0} onClick={() => openHead("negative")} />
                <Kpi label="Payable" value={selectedPayable} onClick={() => openHead("payable")} />
              </div>

              <div className="min-w-0">
                <h3 className="text-base font-semibold text-navy">Audit</h3>
                <p className="text-sm text-muted-foreground">
                  Amounts for {selectedEmployee.full_name} in {formatCommissionMonth(yearMonth)}.
                </p>
                <div className={`${tableShellClass} mt-3`}>
                  <table className="w-full min-w-[20rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border">
                        <th className={thClass}>Head</th>
                        <th className={`${thClass} text-right`}>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {month.isLoading ? (
                        <tr>
                          <td className="px-4 py-6 text-muted-foreground" colSpan={2}>
                            Loading audit amounts…
                          </td>
                        </tr>
                      ) : (
                        auditRows.map((row) => (
                          <tr key={row.head} className="border-b border-border/70">
                            <td className="px-4 py-2.5">
                              <button
                                type="button"
                                className="font-medium text-navy hover:underline"
                                onClick={() => openHead(row.head)}
                              >
                                {row.label}
                              </button>
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{formatInr(row.amount)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <AppModal
        open={popupHead !== null}
        onOpenChange={(open) => {
          if (!open) setPopupHead(null)
        }}
        title={popupHead ? popupTitle(popupHead) : "Commission"}
        description={
          popupHead && selectedEmployee
            ? popupCopy(popupHead, selectedEmployee.full_name, formatCommissionMonth(yearMonth))
            : undefined
        }
        contentClassName="max-h-[80vh] overflow-y-auto sm:max-w-3xl"
      >
        {popupHead === "payable" ? (
          <PayableBreakdown totals={selectedTotals} payable={selectedPayable} onOpen={openHead} />
        ) : popupHead ? (
          <HeadRecords
            head={popupHead}
            entries={pagedPopupEntries}
            totalCount={popupEntries.length}
            page={currentPopupPage}
            pageCount={popupPageCount}
            onPage={setPopupPage}
            onOpen={openRecord}
          />
        ) : null}
      </AppModal>
    </section>
  )
}

type DetailHead = "sales" | "collection" | "delivery" | "overtime" | "negative" | "payable"

function auditSummary(
  totals: { sales: number; collection: number; delivery: number; overtime: number; negative: number } | undefined,
  payable: number,
) {
  return [
    { head: "sales" as const, label: "Sales", amount: totals?.sales ?? 0 },
    { head: "collection" as const, label: "Collection", amount: totals?.collection ?? 0 },
    { head: "delivery" as const, label: "Delivery", amount: totals?.delivery ?? 0 },
    { head: "overtime" as const, label: "Overtime", amount: totals?.overtime ?? 0 },
    { head: "negative" as const, label: "Negative", amount: totals?.negative ?? 0 },
    { head: "payable" as const, label: "Payable", amount: payable },
  ]
}

function popupTitle(head: DetailHead) {
  if (head === "sales") return "Sales"
  if (head === "collection") return "Collection"
  if (head === "delivery") return "Delivery"
  if (head === "overtime") return "Overtime"
  if (head === "negative") return "Negative"
  return "Payable"
}

function popupCopy(head: DetailHead, name: string, yearMonth: string) {
  if (head === "sales") return `Sales records for ${name} in ${yearMonth}. Open a row to see the order.`
  if (head === "collection") return `Collection records for ${name} in ${yearMonth}. Open a row to see the shop.`
  if (head === "delivery") return `Delivered orders for ${name} in ${yearMonth}. Open a row to see the delivery.`
  if (head === "overtime") return `Overtime for ${name} in ${yearMonth}.`
  if (head === "negative") {
    return `Returned or cancelled orders for ${name}. Later commission clears this until it reaches zero.`
  }
  return `Payable total for ${name} in ${yearMonth}.`
}

function PayableBreakdown({
  totals,
  payable,
  onOpen,
}: {
  totals: { sales: number; collection: number; delivery: number; overtime: number } | undefined
  payable: number
  onOpen: (head: DetailHead) => void
}) {
  const rows = [
    { head: "sales" as const, label: "Sales", amount: totals?.sales ?? 0 },
    { head: "collection" as const, label: "Collection", amount: totals?.collection ?? 0 },
    { head: "delivery" as const, label: "Delivery", amount: totals?.delivery ?? 0 },
    { head: "overtime" as const, label: "Overtime", amount: totals?.overtime ?? 0 },
  ]
  return (
    <div className={tableShellClass}>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className={thClass}>Head</th>
            <th className={`${thClass} text-right`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.head} className="border-b border-border/70">
              <td className="px-4 py-2.5">
                <button type="button" className="font-medium text-navy hover:underline" onClick={() => onOpen(row.head)}>
                  {row.label}
                </button>
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums">{formatInr(row.amount)}</td>
            </tr>
          ))}
          <tr>
            <td className="px-4 py-2.5 font-semibold">Payable</td>
            <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatInr(payable)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function HeadRecords({
  head,
  entries,
  totalCount,
  page,
  pageCount,
  onPage,
  onOpen,
}: {
  head: Exclude<DetailHead, "payable">
  entries: CommissionEntry[]
  totalCount: number
  page: number
  pageCount: number
  onPage: (page: number) => void
  onOpen: (entry: CommissionEntry) => void
}) {
  const columns = popupColumns(head)
  return (
    <div>
      <div className={tableShellClass}>
        <table className="w-full min-w-[28rem] text-left text-sm">
          <thead>
            <tr className="border-b border-border">
              {columns.map((column) => (
                <th
                  key={column}
                  className={column === "Amount" || column === "Payable" || column === "Hours" || column === "Sale" || column === "Collected" || column === "Invoice" || column === "Returned"
                    ? `${thClass} text-right`
                    : thClass}
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.length === 0 ? (
              <tr>
                <td className="px-4 py-6 text-muted-foreground" colSpan={columns.length}>
                  No records for this employee this month.
                </td>
              </tr>
            ) : (
              entries.map((entry) => {
                const cells = popupCells(head, entry)
                const clickable = Boolean(entry.link_path)
                return (
                  <tr
                    key={entry.id}
                    className={cn("border-b border-border/70", clickable && "cursor-pointer hover:bg-slate-50")}
                    onClick={() => onOpen(entry)}
                  >
                    {cells.map((cell, index) => (
                      <td
                        key={`${entry.id}-${index}`}
                        className={cell.align === "right" ? "px-4 py-2.5 text-right tabular-nums" : "px-4 py-2.5"}
                      >
                        {cell.value}
                      </td>
                    ))}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
      {totalCount > 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Showing {entries.length} of {totalCount} records.
        </p>
      ) : null}
      {pageCount > 1 ? (
        <div className="mt-3 flex items-center justify-end gap-2">
          <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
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
            onClick={() => onPage(page + 1)}
          >
            Next
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function popupColumns(head: Exclude<DetailHead, "payable">) {
  if (head === "overtime") return ["Date", "Time", "Hours", "Amount"]
  if (head === "sales") return ["Date", "Shop", "Sale", "Amount", "Payable"]
  if (head === "collection") return ["Date", "Shop", "Collected", "Amount", "Payable"]
  if (head === "delivery") return ["Date", "Shop", "Invoice", "Amount", "Payable"]
  return ["Date", "Shop", "Returned", "Amount", "Detail"]
}

function popupCells(head: Exclude<DetailHead, "payable">, entry: CommissionEntry) {
  if (head === "overtime") {
    return [
      { value: entry.occurred_on ?? "—" },
      { value: entry.occurred_at ?? "—" },
      { value: entry.source_amount == null ? "—" : String(entry.source_amount), align: "right" as const },
      { value: formatInr(entry.amount), align: "right" as const },
    ]
  }
  if (head === "negative") {
    return [
      { value: entry.occurred_on ?? "—" },
      { value: entry.party_name ?? "—" },
      { value: entry.source_amount == null ? "—" : formatInr(entry.source_amount), align: "right" as const },
      { value: formatInr(entry.amount), align: "right" as const },
      { value: negativeDetail(entry) },
    ]
  }
  return [
    { value: entry.occurred_on ?? "—" },
    { value: entry.party_name ?? "—" },
    { value: entry.source_amount == null ? "—" : formatInr(entry.source_amount), align: "right" as const },
    { value: formatInr(entry.amount), align: "right" as const },
    { value: formatInr(entry.payable_amount), align: "right" as const },
  ]
}

/** Name the return, or the later sale that cleared it. */
function negativeDetail(entry: CommissionEntry) {
  if (entry.source_kind === "sales_clearing") return "Cleared by later commission"
  if (entry.source_kind === "negative_opening") return "Still to clear"
  if (entry.source_kind === "sales_clawback") return "Returned or cancelled order"
  return entry.detail ?? formatCommissionEntryType(entry.entry_type)
}

function Kpi({
  label,
  value,
  onClick,
}: {
  label: string
  value: number
  onClick?: () => void
}) {
  const body = (
    <>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-2 text-xl font-semibold tabular-nums text-navy">{formatInr(value)}</p>
    </>
  )
  if (!onClick) {
    return <div className="rounded-2xl bg-card p-4 ring-1 ring-border">{body}</div>
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-2xl bg-card p-4 text-left ring-1 ring-border transition hover:bg-slate-50"
    >
      {body}
    </button>
  )
}
