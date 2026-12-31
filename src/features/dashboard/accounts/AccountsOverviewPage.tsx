import { useMemo, useState } from "react"
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "react-router"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { AccountsAgeingCard } from "@/features/dashboard/accounts/AccountsAgeingCard"
import { AccountsBillSteps } from "@/features/dashboard/accounts/AccountsBillSteps"
import { AccountsBillsTab } from "@/features/dashboard/accounts/AccountsBillsTab"
import { AccountsHeader } from "@/features/dashboard/accounts/AccountsHeader"
import { AccountsKpiStrip } from "@/features/dashboard/accounts/AccountsKpiStrip"
import { AccountsMoneyChart } from "@/features/dashboard/accounts/AccountsMoneyChart"
import { AccountsPayTab } from "@/features/dashboard/accounts/AccountsPayTab"
import { AccountsSectionError } from "@/features/dashboard/accounts/AccountsSectionError"
import { AccountsShopsTab } from "@/features/dashboard/accounts/AccountsShopsTab"
import { AccountsSpendingTab } from "@/features/dashboard/accounts/AccountsSpendingTab"
import { AccountsStockTab } from "@/features/dashboard/accounts/AccountsStockTab"
import { AccountsWaitingCard } from "@/features/dashboard/accounts/AccountsWaitingCard"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  accountsOverviewDetailKey,
  accountsOverviewKey,
  accountsPeriod,
  formatAccountsCount,
  formatAccountsMoney,
  getAccountsOverview,
  getAccountsOverviewDetail,
  parseAccountsAge,
  parseAccountsPeriod,
  parseAccountsTab,
  type AccountsAgeGroup,
  type AccountsBillsDetail,
  type AccountsOverview,
  type AccountsPayDetail,
  type AccountsPeriodId,
  type AccountsShopsDetail,
  type AccountsSpendingDetail,
  type AccountsStockDetail,
  type AccountsTabId,
} from "@/lib/reports/accounts-overview"

const TABS: { id: AccountsTabId; label: string }[] = [
  { id: "shops", label: "Shops" },
  { id: "bills", label: "Bills" },
  { id: "spending", label: "Spending" },
  { id: "pay", label: "Pay" },
  { id: "stock", label: "Stock" },
]

/** Accounts Overview. One request for the first screen, then the open tab only. */
export function AccountsOverviewPage({
  showSwitch = false,
  onOwnerView,
}: {
  showSwitch?: boolean
  onOwnerView?: () => void
}) {
  useDocumentTitle("Accounts", "What is waiting, what money came in, and what is still owed.")
  const access = useAccess()
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [showNumbers, setShowNumbers] = useState(false)
  const periodId = parseAccountsPeriod(params.get("period"))
  const period = accountsPeriod(periodId)
  const requestedTab = parseAccountsTab(params.get("tab"))
  const ageGroup = parseAccountsAge(params.get("age"))
  const userId = session?.user.id

  const overview = useQuery({
    queryKey: accountsOverviewKey(userId, period.from, period.to),
    queryFn: () => getAccountsOverview(period.from, period.to, access.can),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    retry: false,
  })

  const detail = useQuery({
    queryKey: accountsOverviewDetailKey(userId, requestedTab, period.from, period.to),
    queryFn: () => getAccountsOverviewDetail(requestedTab, period.from, period.to, access.can),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    enabled: overview.isSuccess,
    retry: false,
  })

  const tabs = useMemo(() => {
    const data = overview.data
    if (!data) return TABS
    return TABS.filter((tab) => {
      if (tab.id === "shops") return data.money.visible
      if (tab.id === "bills") return data.bills.visible
      if (tab.id === "spending") return data.spent.visible || data.petty.visible
      if (tab.id === "pay") return access.can("payroll.access") || access.can("commission_batta.read") || access.can("commission_batta.manage")
      if (tab.id === "stock") return access.can("stock.read")
      return true
    })
  }, [access, overview.data])

  const tab = tabs.some((item) => item.id === requestedTab) ? requestedTab : (tabs[0]?.id ?? "shops")

  function setPeriod(next: AccountsPeriodId) {
    const copy = new URLSearchParams(params)
    copy.set("period", next)
    setParams(copy, { replace: true })
  }

  function setTab(next: AccountsTabId) {
    const copy = new URLSearchParams(params)
    copy.set("tab", next)
    if (!copy.get("period")) copy.set("period", periodId)
    setParams(copy, { replace: true })
  }

  function setAge(next: AccountsAgeGroup | null) {
    const copy = new URLSearchParams(params)
    copy.set("tab", "shops")
    if (next) copy.set("age", next)
    else copy.delete("age")
    if (!copy.get("period")) copy.set("period", periodId)
    setParams(copy, { replace: true })
  }

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: accountsOverviewKey(userId, period.from, period.to) })
    void queryClient.invalidateQueries({
      queryKey: accountsOverviewDetailKey(userId, tab, period.from, period.to),
    })
  }

  const data = overview.data
  const sentence = data ? leadSentence(data) : "Reading the latest figures."

  return (
    <section className={`pb-16 md:pb-2 ${overview.isFetching && data ? "opacity-70" : ""}`}>
      <AccountsHeader
        sentence={sentence}
        period={periodId}
        showNumbers={showNumbers}
        refreshedAt={overview.dataUpdatedAt}
        refreshing={overview.isFetching || detail.isFetching}
        showSwitch={showSwitch}
        view="accounts"
        onPeriod={setPeriod}
        onShowNumbers={() => setShowNumbers((value) => !value)}
        onRefresh={refresh}
        onView={(view) => {
          if (view === "owner") onOwnerView?.()
        }}
      />

      {overview.isLoading ? <LoadingBlock label="Loading accounts" /> : null}

      {overview.isError ? (
        <AccountsSectionError
          message={overview.error instanceof Error ? overview.error.message : "Accounts could not load."}
          onRetry={() => void overview.refetch()}
        />
      ) : null}

      {data ? (
        <>
          <AccountsKpiStrip data={data} period={period} can={access.can} />
          <div className="mb-3 grid items-stretch gap-3 xl:grid-cols-12">
            <div className="order-1 xl:order-1 xl:col-span-4">
              <AccountsWaitingCard items={data.attention ?? []} can={access.can} />
            </div>
            <div className="order-2 xl:order-2 xl:col-span-8">
              {data.money.visible && data.money.chart ? (
                <AccountsMoneyChart
                  points={data.money.chart}
                  saysSevenDays={Boolean(data.money.chart_says_seven_days)}
                  showNumbers={showNumbers}
                />
              ) : (
                <section className="flex min-h-[18rem] items-center rounded-2xl bg-white p-4 text-[13px] text-[#51607a] ring-1 ring-slate-200/80">
                  Money collected is not available.
                </section>
              )}
            </div>
          </div>
          <div className="mb-3 grid items-start gap-3 xl:grid-cols-2">
            <AccountsBillSteps data={data} />
            <AccountsAgeingCard data={data} onSelect={setAge} />
          </div>
        </>
      ) : null}

      <div className="mt-4 flex gap-1 overflow-x-auto border-b border-[#e3e8f1]" role="tablist" aria-label="Details">
        {tabs.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`accounts-tab-${item.id}`}
            aria-controls={`accounts-panel-${item.id}`}
            aria-selected={tab === item.id}
            tabIndex={tab === item.id ? 0 : -1}
            className={`min-h-11 flex-1 px-3 text-[15px] sm:flex-none ${
              tab === item.id
                ? "border-b-[3px] border-[#2f6fe0] font-semibold text-[#0f1b33]"
                : "border-b-[3px] border-transparent font-medium text-[#51607a]"
            }`}
            onClick={() => setTab(item.id)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return
              event.preventDefault()
              const delta = event.key === "ArrowRight" ? 1 : -1
              const next = tabs[(index + delta + tabs.length) % tabs.length]
              if (!next) return
              setTab(next.id)
              document.getElementById(`accounts-tab-${next.id}`)?.focus()
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`accounts-panel-${tab}`}
        aria-labelledby={`accounts-tab-${tab}`}
        className={`mt-3 ${detail.isFetching && detail.data ? "opacity-70" : ""}`}
      >
        {detail.isLoading ? <div className="min-h-40 rounded-2xl bg-white ring-1 ring-slate-200/80" /> : null}
        {detail.isError ? (
          <AccountsSectionError
            message={detail.error instanceof Error ? detail.error.message : "This tab could not load."}
            onRetry={() => void detail.refetch()}
          />
        ) : null}
        {detail.data?.tab === "shops" && tab === "shops" ? (
          <AccountsShopsTab
            detail={detail.data as AccountsShopsDetail}
            group={ageGroup}
            onClear={() => setAge(null)}
          />
        ) : null}
        {detail.data?.tab === "bills" && tab === "bills" ? (
          <AccountsBillsTab detail={detail.data as AccountsBillsDetail} />
        ) : null}
        {detail.data?.tab === "spending" && tab === "spending" ? (
          <AccountsSpendingTab detail={detail.data as AccountsSpendingDetail} />
        ) : null}
        {detail.data?.tab === "pay" && tab === "pay" ? (
          <AccountsPayTab detail={detail.data as AccountsPayDetail} />
        ) : null}
        {detail.data?.tab === "stock" && tab === "stock" ? (
          <AccountsStockTab detail={detail.data as AccountsStockDetail} />
        ) : null}
      </div>
    </section>
  )
}

function leadSentence(data: AccountsOverview) {
  const parts: string[] = []
  if (data.money.visible && data.money.yet_to_collect != null) {
    parts.push(`${formatAccountsMoney(data.money.yet_to_collect)} is still with shops`)
  }
  if (data.bills.visible && data.bills.unfinished != null) {
    const count = data.bills.unfinished
    parts.push(`${formatAccountsCount(count)} ${count === 1 ? "bill is" : "bills are"} not finished`)
  }
  if ((data.waiting_count ?? 0) > 0) {
    parts.push(
      `${formatAccountsCount(data.waiting_count)} ${
        data.waiting_count === 1 ? "item is" : "items are"
      } waiting for you`,
    )
  }
  if (parts.length === 0) return "Figures for this login are limited to the sections you can open."
  if (parts.length === 1) return `${parts[0]}.`
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}.`
}
