import type { ReactNode } from "react"
import { OwnerBarList } from "@/features/dashboard/owner/OwnerBarList"
import { formatIst } from "@/lib/datetime/ist"
import {
  OWNER_OTHER,
  formatOwnerMoney,
  spendBars,
  type OwnerMoneyDetail,
  type OwnerPeriod,
} from "@/lib/reports/owner-overview"

const EMPTY = "No records in this period. Try a longer period."

/** Shops owing, sales by route, best sellers, and spending. */
export function OwnerMoneyTab({
  detail,
  period,
}: {
  detail: OwnerMoneyDetail
  period: OwnerPeriod
}) {
  const shopRows = [
    ...(detail.shops ?? []).map((row) => ({ name: row.name, value: row.amount })),
    ...((detail.shops_other ?? 0) > 0
      ? [{ name: "Other shops", value: detail.shops_other ?? 0, color: OWNER_OTHER }]
      : []),
  ]
  const spend = spendBars(detail.spend ?? [])
  const calculated = detail.commission_calculated_at
    ? `Last calculated ${formatIst(detail.commission_calculated_at).replace(" IST", "")}`
    : null

  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      <Card title="Shops that owe the most" note="Yet to collect, as of now">
        {!detail.shops_visible ? (
          <Unavailable reason="Collection figures are not available for this login." />
        ) : (
          <OwnerBarList rows={shopRows} format="money" emptyLabel="No shop has an amount to collect." />
        )}
      </Card>
      <Card title="Sales by route" note="Delivered value">
        {!detail.routes_visible ? (
          <Unavailable reason="Collection figures are not available for this login." />
        ) : (
          <OwnerBarList
            rows={(detail.routes ?? []).map((row) => ({ name: row.name, value: row.amount }))}
            format="money"
            emptyLabel={EMPTY}
          />
        )}
      </Card>
      <Card title="Best selling items" note="Cases delivered">
        {!detail.items_visible || !detail.items ? (
          <Unavailable reason="Delivery figures are not available for this login." />
        ) : (
          <OwnerBarList
            rows={[
              ...detail.items.top.map((row) => ({ name: row.name, value: row.cases })),
              ...(detail.items.other > 0
                ? [{ name: "Other items", value: detail.items.other, color: OWNER_OTHER }]
                : []),
            ]}
            format="count"
            unit="cases"
            wrapName
            emptyLabel={EMPTY}
          />
        )}
      </Card>
      <Card title="Where money went" note="Without staff pay">
        {!detail.spend_visible ? (
          <Unavailable reason="Spending is not available for this login." />
        ) : (
          <>
            <OwnerBarList
              rows={spend.map((row) => ({ name: row.name, value: row.amount }))}
              format="money"
              emptyLabel={period.days === 1 ? "No records in this period. Try a longer period." : EMPTY}
            />
            {detail.negative_commission != null && detail.negative_commission !== 0 ? (
              <p className="mt-2 text-[13px] text-[#51607a]">
                Negative commission {formatOwnerMoney(detail.negative_commission)} is not in these bars.
              </p>
            ) : null}
            {calculated ? <p className="mt-2 text-[13px] text-[#51607a]">{calculated}</p> : null}
          </>
        )}
      </Card>
    </div>
  )
}

function Card({
  title,
  note,
  children,
}: {
  title: string
  note: string
  children: ReactNode
}) {
  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <h3 className="text-base font-semibold text-[#0f1b33]">{title}</h3>
      <p className="mb-2 text-[13px] text-[#51607a]">{note}</p>
      {children}
    </section>
  )
}

function Unavailable({ reason }: { reason: string }) {
  return (
    <p className="text-[13px] text-[#51607a]">
      Not available. {reason}
    </p>
  )
}
