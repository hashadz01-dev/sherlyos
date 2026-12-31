import { OWNER_SERIES, formatOwnerCount, formatOwnerMoney } from "@/lib/reports/owner-overview"

type BarRow = {
  name: string
  value: number
  color?: string
}

/** Horizontal bars for a ranked list. Empty periods use the shared empty sentence. */
export function OwnerBarList({
  rows,
  format,
  emptyLabel,
  unit,
  wrapName = false,
}: {
  rows: BarRow[]
  format: "money" | "count"
  emptyLabel: string
  unit?: string
  /** Best selling names wrap to two lines. Other lists stay on one line. */
  wrapName?: boolean
}) {
  if (rows.length === 0) {
    return <p className="rounded-xl bg-[#f4f7fc] px-3 py-4 text-[13px] text-[#51607a]">{emptyLabel}</p>
  }
  const max = Math.max(...rows.map((row) => row.value), 1)
  return (
    <ul className="grid gap-1">
      {rows.map((row) => {
        const label = format === "money" ? formatOwnerMoney(row.value) : formatOwnerCount(row.value)
        const tip = wrapName ? row.name : `${row.name}: ${label}${unit ? ` ${unit}` : ""}`
        return (
          <li
            key={row.name}
            tabIndex={0}
            title={tip}
            className="grid grid-cols-[7.5rem_minmax(0,1fr)_4.5rem] items-center gap-2 rounded-lg py-1 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[#2f6fe0]"
          >
            <span className={`${wrapName ? "line-clamp-2 leading-snug" : "truncate"} text-[#0f1b33]`}>{row.name}</span>
            <span className="h-4 overflow-hidden rounded-r bg-[#edf2fa]">
              <span
                className="block h-4 rounded-r"
                style={{
                  width: `${(row.value / max) * 100}%`,
                  background: row.color ?? OWNER_SERIES[0],
                }}
              />
            </span>
            <strong className="text-right font-semibold tabular-nums">{label}</strong>
          </li>
        )
      })}
    </ul>
  )
}

export function OwnerSectionError({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <div className="rounded-xl bg-red-50 px-3 py-3 text-[13px] text-red-900">
      <p role="alert">{message}</p>
      <button type="button" className="mt-2 font-medium underline" onClick={onRetry}>
        Retry
      </button>
    </div>
  )
}
