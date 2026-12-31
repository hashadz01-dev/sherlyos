import { useMemo, useState } from "react"
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "react-router"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { OwnerAttentionCard } from "@/features/dashboard/owner/OwnerAttentionCard"
import { OwnerGodownTab } from "@/features/dashboard/owner/OwnerGodownTab"
import { OwnerGodownTanks } from "@/features/dashboard/owner/OwnerGodownTanks"
import { OwnerHeader } from "@/features/dashboard/owner/OwnerHeader"
import { OwnerKpiStrip } from "@/features/dashboard/owner/OwnerKpiStrip"
import { OwnerMoneyChart } from "@/features/dashboard/owner/OwnerMoneyChart"
import { OwnerMoneyTab } from "@/features/dashboard/owner/OwnerMoneyTab"
import { OwnerOrderSteps } from "@/features/dashboard/owner/OwnerOrderSteps"
import { OwnerRecordsTab } from "@/features/dashboard/owner/OwnerRecordsTab"
import { OwnerSectionError } from "@/features/dashboard/owner/OwnerBarList"
import { OwnerStaffTab } from "@/features/dashboard/owner/OwnerStaffTab"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  formatOwnerCount,
  formatOwnerMoney,
  getOwnerOverview,
  getOwnerOverviewDetail,
  ownerOverviewDetailKey,
  ownerOverviewKey,
  ownerPeriod,
  parseOwnerPeriod,
  parseOwnerTab,
  recordsTabComplete,
  type OwnerGodownDetail,
  type OwnerMoneyDetail,
  type OwnerOverview,
  type OwnerPeriodId,
  type OwnerRecordsDetail,
  type OwnerStaffDetail,
  type OwnerTabId,
} from "@/lib/reports/owner-overview"

const TABS: { id: OwnerTabId; label: string }[] = [
  { id: "money", label: "Money" },
  { id: "godown", label: "Godown" },
  { id: "staff", label: "Staff" },
  { id: "records", label: "Missing records" },
]

/** Owner Overview. One request for the first screen, then the open tab only. */
export function OwnerOverviewPage() {
  useDocumentTitle("Overview", "Money, orders, godowns, and staff for the selected days.")
  const access = useAccess()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [showNumbers, setShowNumbers] = useState(false)
  const periodId = parseOwnerPeriod(params.get("period"))
  const period = ownerPeriod(periodId)
  const requestedTab = parseOwnerTab(params.get("tab"))

  const overview = useQuery({
    queryKey: ownerOverviewKey(period.from, period.to),
    queryFn: () => getOwnerOverview(period.from, period.to, access.can),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    retry: false,
  })

  const detail = useQuery({
    queryKey: ownerOverviewDetailKey(requestedTab, period.from, period.to),
    queryFn: () => getOwnerOverviewDetail(requestedTab, period.from, period.to, access.can),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    enabled: overview.isSuccess,
    retry: false,
  })

  const recordsDetail =
    requestedTab === "records" && detail.data?.tab === "records"
      ? (detail.data as OwnerRecordsDetail)
      : null

  const tabs = useMemo(() => {
    const data = overview.data
    if (!data) return TABS
    return TABS.filter((tab) => {
      if (tab.id === "money") {
        return data.money.visible || data.delivery.visible || data.spent.visible
      }
      if (tab.id === "godown") return data.stock.visible || access.can("damage.read")
      if (tab.id === "staff") return data.staff.visible || access.can("payroll.access")
      if (tab.id === "records" && recordsDetail && recordsTabComplete(recordsDetail)) return false
      return true
    })
  }, [access, overview.data, recordsDetail])

  const tab = tabs.some((item) => item.id === requestedTab) ? requestedTab : (tabs[0]?.id ?? "money")

  function setPeriod(next: OwnerPeriodId) {
    const copy = new URLSearchParams(params)
    copy.set("period", next)
    setParams(copy, { replace: true })
  }

  function setTab(next: OwnerTabId) {
    const copy = new URLSearchParams(params)
    copy.set("tab", next)
    if (!copy.get("period")) copy.set("period", periodId)
    setParams(copy, { replace: true })
  }

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ownerOverviewKey(period.from, period.to) })
    void queryClient.invalidateQueries({
      queryKey: ownerOverviewDetailKey(tab, period.from, period.to),
    })
  }

  const data = overview.data
  const sentence = data ? leadSentence(data) : "Reading the latest figures."

  return (
    <section className={`pb-2 ${overview.isFetching && data ? "opacity-70" : ""}`}>
      <OwnerHeader
        sentence={sentence}
        period={periodId}
        showNumbers={showNumbers}
        refreshedAt={overview.dataUpdatedAt}
        refreshing={overview.isFetching || detail.isFetching}
        onPeriod={setPeriod}
        onShowNumbers={() => setShowNumbers((value) => !value)}
        onRefresh={refresh}
      />

      {overview.isLoading ? <LoadingBlock label="Loading overview" /> : null}

      {overview.isError ? (
        <OwnerSectionError
          message={overview.error instanceof Error ? overview.error.message : "Overview could not load."}
          onRetry={() => void overview.refetch()}
        />
      ) : null}

      {data ? (
        <>
          <OwnerKpiStrip data={data} period={period} can={access.can} />
          <div className="mb-3 grid gap-3 xl:grid-cols-12">
            <div className="order-2 xl:order-1 xl:col-span-8">
              {data.money.visible && data.money.chart ? (
                <OwnerMoneyChart
                  points={data.money.chart}
                  saysSevenDays={Boolean(data.money.chart_says_seven_days)}
                  showNumbers={showNumbers}
                />
              ) : data.money.visible ? (
                <section className="flex min-h-[18rem] items-center rounded-2xl bg-white p-4 text-[13px] text-[#51607a] ring-1 ring-slate-200/80">
                  Collected cash could not be read, so the running total is not available.
                </section>
              ) : (
                <section className="flex min-h-[18rem] items-center rounded-2xl bg-white p-4 text-[13px] text-[#51607a] ring-1 ring-slate-200/80">
                  Money from deliveries is not available.
                </section>
              )}
            </div>
            <div className="order-1 xl:order-2 xl:col-span-4">
              <OwnerAttentionCard items={data.attention ?? []} can={access.can} />
            </div>
          </div>
          <div className="mb-3 grid items-start gap-3 xl:grid-cols-2">
            <OwnerOrderSteps data={data} period={period} can={access.can} />
            <OwnerGodownTanks
              godowns={data.stock.godowns ?? []}
              visible={data.stock.visible}
              can={access.can}
            />
          </div>
        </>
      ) : null}

      <div className="mt-4 flex gap-1 overflow-x-auto border-b border-[#e3e8f1]" role="tablist" aria-label="Details">
        {tabs.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`owner-tab-${item.id}`}
            aria-controls={`owner-panel-${item.id}`}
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
              document.getElementById(`owner-tab-${next.id}`)?.focus()
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`owner-panel-${tab}`}
        aria-labelledby={`owner-tab-${tab}`}
        className={`mt-3 ${detail.isFetching && detail.data ? "opacity-70" : ""}`}
      >
        {detail.isLoading ? <div className="min-h-40 rounded-2xl bg-white ring-1 ring-slate-200/80" /> : null}
        {detail.isError ? (
          <OwnerSectionError
            message={detail.error instanceof Error ? detail.error.message : "This tab could not load."}
            onRetry={() => void detail.refetch()}
          />
        ) : null}
        {detail.data?.tab === "money" && tab === "money" ? (
          <OwnerMoneyTab detail={detail.data as OwnerMoneyDetail} period={period} />
        ) : null}
        {detail.data?.tab === "godown" && tab === "godown" ? (
          <OwnerGodownTab detail={detail.data as OwnerGodownDetail} showNumbers={showNumbers} />
        ) : null}
        {detail.data?.tab === "staff" && tab === "staff" ? (
          <OwnerStaffTab detail={detail.data as OwnerStaffDetail} showNumbers={showNumbers} />
        ) : null}
        {detail.data?.tab === "records" && tab === "records" ? (
          <OwnerRecordsTab detail={detail.data as OwnerRecordsDetail} can={access.can} />
        ) : null}
      </div>
    </section>
  )
}

function leadSentence(data: OwnerOverview) {
  const parts: string[] = []
  if (data.money.visible && data.money.yet_to_collect != null) {
    parts.push(`${formatOwnerMoney(data.money.yet_to_collect)} is still with shops`)
  }
  if (data.orders.visible && data.orders.steps) {
    const waiting = data.orders.steps.to_pack
    parts.push(
      `${formatOwnerCount(waiting)} ${waiting === 1 ? "order is" : "orders are"} waiting to be packed`,
    )
  }
  if (data.staff.visible && !data.staff.before_shift) {
    parts.push(
      `${formatOwnerCount(data.staff.present ?? 0)} of ${formatOwnerCount(data.staff.staff ?? 0)} staff are in today`,
    )
  }
  if (parts.length === 0) return "Figures for this login are limited to the sections you can open."
  if (parts.length === 1) return `${parts[0]}.`
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}.`
}
