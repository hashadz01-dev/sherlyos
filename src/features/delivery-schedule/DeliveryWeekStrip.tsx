/**
 * Compact Mon–Sun strip for one real calendar week. Clicking a day selects the delivery date.
 */
import { cn } from "cn"
import {
  calendarWeekContaining,
  formatDay,
  isSunday,
  weekdayIndex,
} from "@/lib/delivery-schedule/rules"

const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const

export type WeekStripDayStats = {
  date: string
  routeCount: number
  orderCount: number
  /** Dot: ok | warn | danger | muted */
  tone: "ok" | "warn" | "danger" | "muted"
}

export function DeliveryWeekStrip({
  selectedDate,
  onSelect,
  statsByDate,
}: {
  selectedDate: string
  onSelect: (iso: string) => void
  statsByDate: Record<string, WeekStripDayStats>
}) {
  const week = calendarWeekContaining(selectedDate)

  return (
    <div
      role="listbox"
      aria-label="Delivery week"
      className="grid grid-cols-7 gap-1.5 rounded-md border border-[#c5d9ec] bg-white p-2"
    >
      {week.map((date) => {
        const closed = isSunday(date)
        const selected = date === selectedDate
        const stats = statsByDate[date]
        const dayName = SHORT[weekdayIndex(date)]
        return (
          <button
            key={date}
            type="button"
            role="option"
            aria-selected={selected}
            disabled={closed}
            onClick={() => onSelect(date)}
            className={cn(
              "flex min-h-[4.5rem] flex-col items-start gap-1 rounded-md border px-2 py-2 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a3f78]/40",
              closed
                ? "cursor-not-allowed border-transparent bg-slate-50 text-slate-400"
                : selected
                  ? "border-[#0a3f78] bg-[#eef6fc] text-[#0a3f78]"
                  : "border-transparent bg-slate-50/80 text-[#163a5c] hover:border-[#9fc3e8] hover:bg-[#f5fafd]",
            )}
          >
            <span className="flex w-full items-center justify-between gap-1">
              <span className="text-xs font-semibold tracking-wide text-[#5a7f9f] uppercase">
                {dayName}
              </span>
              <StatusDot tone={closed ? "muted" : (stats?.tone ?? "muted")} />
            </span>
            <span className="font-medium tabular-nums">
              {formatDay(date).replace(/^\w+ /, "")}
            </span>
            {!closed ? (
              <span className="text-xs text-[#5a7f9f] tabular-nums">
                {stats?.routeCount ?? 0} rte · {stats?.orderCount ?? 0} ord
              </span>
            ) : (
              <span className="text-xs">Closed</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

function StatusDot({ tone }: { tone: WeekStripDayStats["tone"] }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 rounded-full",
        tone === "ok" && "bg-emerald-500",
        tone === "warn" && "bg-amber-500",
        tone === "danger" && "bg-red-500",
        tone === "muted" && "bg-slate-300",
      )}
    />
  )
}
