import { RefreshCw } from "lucide-react"
import { formatOwnerClock, type OwnerPeriodId } from "@/lib/reports/owner-overview"

const PERIODS: { id: OwnerPeriodId; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7", label: "7 days" },
  { id: "30", label: "30 days" },
]

/** Title, one sentence from the figures, period, Show numbers, Refresh, IST time. */
export function OwnerHeader({
  sentence,
  period,
  showNumbers,
  refreshedAt,
  refreshing,
  onPeriod,
  onShowNumbers,
  onRefresh,
}: {
  sentence: string
  period: OwnerPeriodId
  showNumbers: boolean
  refreshedAt: number
  refreshing: boolean
  onPeriod: (period: OwnerPeriodId) => void
  onShowNumbers: () => void
  onRefresh: () => void
}) {
  return (
    <header className="mb-3 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[25px] font-bold tracking-tight text-[#0f1b33]">Overview</h1>
        <p className="mt-1 max-w-[66ch] text-[14.5px] text-[#51607a]">{sentence}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-xl border border-[#e3e8f1] bg-white p-1" role="group" aria-label="Period">
          {PERIODS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={period === item.id}
              className={`min-h-10 rounded-lg px-3 text-sm font-medium ${
                period === item.id ? "bg-[#2f6fe0] text-white" : "text-[#0f1b33]"
              }`}
              onClick={() => onPeriod(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={showNumbers}
          className={`min-h-11 rounded-xl border px-3 text-sm font-medium ${
            showNumbers
              ? "border-[#2f6fe0] bg-[#dfe9fb] text-[#0f1b33]"
              : "border-[#e3e8f1] bg-white text-[#0f1b33]"
          }`}
          onClick={onShowNumbers}
        >
          Show numbers
        </button>
        <button
          type="button"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#e3e8f1] bg-white px-3 text-sm font-medium"
          onClick={onRefresh}
        >
          <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
          Refresh
        </button>
        <p className="text-[13px] text-[#51607a]">
          Refreshed {refreshedAt > 0 ? formatOwnerClock(refreshedAt) : "—"}
        </p>
      </div>
    </header>
  )
}
