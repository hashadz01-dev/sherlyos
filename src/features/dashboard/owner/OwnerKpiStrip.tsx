import { Link } from "react-router"
import {
  deliveredValueDisplay,
  formatOwnerCount,
  formatOwnerMoney,
  ownerAmountChange,
  type OwnerOverview,
  type OwnerPeriod,
} from "@/lib/reports/owner-overview"
import { ownerLinkAllowed } from "@/features/dashboard/owner/owner-links"

type Figure = {
  label: string
  value: string
  line: string
  href?: string
}

/** One card split into the six owner figures. */
export function OwnerKpiStrip({
  data,
  period,
  can,
}: {
  data: OwnerOverview
  period: OwnerPeriod
  can: (permission: string) => boolean
}) {
  const money = data.money
  const delivered = money.visible
    ? deliveredValueDisplay({
        amount: money.delivered_value,
        missingPrice: money.deliveries_without_price,
        pricedDeliveries: money.priced_deliveries,
      })
    : { text: "Not available", reason: "Collection figures are not available." }

  const deliveredLine =
    delivered.reason ??
    (money.visible && money.delivered_value != null && money.delivered_value_previous != null
      ? ownerAmountChange(money.delivered_value, money.delivered_value_previous, period)
      : "No comparison")

  const collectedLine =
    money.visible && money.collected != null && money.collected_previous != null
      ? ownerAmountChange(money.collected, money.collected_previous, period)
      : "Collection figures are not available."

  const freeLine = !data.stock.visible
    ? "Stock is not available."
    : data.stock.free_available && data.stock.free != null
      ? `${formatOwnerCount(data.stock.free)} free to sell`
      : "Free to sell is not available while lot tracking is off."

  const missingToday = data.staff.not_in_yet ?? data.staff.no_punch ?? 0
  const staffLine = data.staff.visible
    ? `${formatOwnerCount(data.staff.on_leave ?? 0)} on leave, ${formatOwnerCount(missingToday)} ${
        data.staff.not_in_yet != null ? "not in yet" : "no punch"
      }`
    : "Attendance is not available."

  const figures: Figure[] = [
    {
      label: "Delivered value",
      value: delivered.text,
      line:
        money.visible && (money.deliveries_without_price ?? 0) > 0 && delivered.reason == null
          ? `${deliveredLine}. ${money.deliveries_without_price} without a price.`
          : deliveredLine,
      href: "/collections",
    },
    {
      label: "Collected",
      value: money.visible && money.collected != null ? formatOwnerMoney(money.collected) : "Not available",
      line: collectedLine,
      href: "/collections",
    },
    {
      label: "Yet to collect",
      value:
        money.visible && money.yet_to_collect != null
          ? formatOwnerMoney(money.yet_to_collect)
          : "Not available",
      line: money.visible
        ? `From ${formatOwnerCount(money.shops_owing ?? 0)} shops, all time`
        : "Collection figures are not available.",
      href: "/collections",
    },
    {
      label: "Cases on hand",
      value: data.stock.visible && data.stock.on_hand != null ? formatOwnerCount(data.stock.on_hand) : "Not available",
      line: freeLine,
      href: "/inventory",
    },
    {
      label: "Staff in today",
      value: data.staff.visible
        ? `${formatOwnerCount(data.staff.present ?? 0)} of ${formatOwnerCount(data.staff.staff ?? 0)}`
        : "Not available",
      line: staffLine,
      href: "/alm",
    },
    {
      label: "Money spent",
      value: data.spent.visible && data.spent.amount != null ? formatOwnerMoney(data.spent.amount) : "Not available",
      line: data.spent.visible ? (data.spent.note ?? "Without staff pay") : "Spending is not available.",
      href: "/purchasing/petty-cash",
    },
  ]

  return (
    <section
      aria-label="Key figures"
      className="mb-3 grid grid-cols-2 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200/80 md:grid-cols-3 xl:grid-cols-6"
    >
      {figures.map((figure, index) => {
        const body = (
          <>
            <span className="block text-[13.5px] text-[#51607a]">{figure.label}</span>
            <b className="mt-1 block text-[26px] leading-tight tracking-tight text-[#0f1b33]">{figure.value}</b>
            <p className="mt-1 text-[13px] leading-snug text-[#51607a]">{figure.line}</p>
          </>
        )
        const className = `min-h-[6.5rem] px-4 py-3 ${index % 2 === 1 ? "border-l border-[#e3e8f1]" : ""} ${
          index >= 2 ? "border-t border-[#e3e8f1] md:border-t-0" : ""
        } ${index >= 3 ? "md:border-t md:border-[#e3e8f1] xl:border-t-0" : ""} ${
          index > 0 ? "xl:border-l xl:border-[#e3e8f1]" : ""
        }`
        if (figure.href && ownerLinkAllowed(figure.href, can)) {
          return (
            <Link key={figure.label} to={figure.href} className={`${className} hover:bg-[#f7faff]`}>
              {body}
            </Link>
          )
        }
        return (
          <div key={figure.label} className={className}>
            {body}
          </div>
        )
      })}
    </section>
  )
}
