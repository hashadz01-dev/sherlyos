import {
  ACCOUNTS_AGE_COLORS,
  accountsCountPhrase,
  formatAccountsMoney,
  type AccountsAgeGroup,
  type AccountsOverview,
} from "@/lib/reports/accounts-overview"

const GROUPS: {
  id: AccountsAgeGroup
  label: string
  amount: keyof AccountsOverview["ageing"]
  shops: keyof AccountsOverview["ageing"]
  color: string
}[] = [
  { id: "0-7", label: "0 to 7 days", amount: "days_0_7", shops: "shops_0_7", color: ACCOUNTS_AGE_COLORS[0] },
  { id: "8-15", label: "8 to 15 days", amount: "days_8_15", shops: "shops_8_15", color: ACCOUNTS_AGE_COLORS[1] },
  { id: "16-30", label: "16 to 30 days", amount: "days_16_30", shops: "shops_16_30", color: ACCOUNTS_AGE_COLORS[2] },
  { id: "over-30", label: "Over 30 days", amount: "days_over_30", shops: "shops_over_30", color: ACCOUNTS_AGE_COLORS[3] },
]

/** Days since delivery. Selecting a bar opens the Shops tab for that group. */
export function AccountsAgeingCard({
  data,
  onSelect,
}: {
  data: AccountsOverview
  onSelect: (group: AccountsAgeGroup) => void
}) {
  if (!data.ageing.visible) {
    return (
      <section className="flex min-h-[12rem] items-center rounded-2xl bg-white p-4 text-[13px] text-[#51607a] ring-1 ring-slate-200/80">
        How long shops have owed is not available.
      </section>
    )
  }

  const rows = [
    ...GROUPS.map((group) => ({
      ...group,
      value: Number(data.ageing[group.amount] ?? 0),
      shopCount: Number(data.ageing[group.shops] ?? 0),
    })),
  ]
  const noDate = Number(data.ageing.no_delivery_date ?? 0)
  if (noDate > 0) {
    rows.push({
      id: "no-date",
      label: "No delivery date",
      amount: "no_delivery_date",
      shops: "shops_no_date",
      color: "#0f4a96",
      value: noDate,
      shopCount: Number(data.ageing.shops_no_date ?? 0),
    })
  }
  const max = Math.max(...rows.map((row) => row.value), 0)

  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-[#0f1b33]">How long shops have owed</h2>
        <span className="text-[13px] text-[#51607a]">Days since delivery</span>
      </div>
      <div className="grid gap-1">
        {rows.map((row) => (
          <button
            key={row.id}
            type="button"
            title={`${row.label}: ${formatAccountsMoney(row.value)} from ${accountsCountPhrase(row.shopCount, "shop", "shops")}`}
            className="grid min-h-[34px] grid-cols-[96px_minmax(0,1fr)_72px] items-center gap-3 rounded-lg px-1 text-left text-[14px] hover:bg-[#f3f7fe]"
            onClick={() => onSelect(row.id)}
          >
            <span>{row.label}</span>
            <span className="h-[18px] overflow-hidden rounded-r">
              {row.value > 0 && max > 0 ? (
                // Width and colour come from the group totals, so they stay inline.
                <span
                  className="block h-[18px] rounded-r"
                  style={{ width: `${(row.value / max) * 100}%`, background: row.color }}
                />
              ) : null}
            </span>
            <strong className="text-right font-semibold tabular-nums">{formatAccountsMoney(row.value)}</strong>
          </button>
        ))}
      </div>
    </section>
  )
}
