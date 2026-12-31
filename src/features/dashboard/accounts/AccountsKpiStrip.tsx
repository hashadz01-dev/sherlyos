import { Link } from "react-router"
import { accountsLinkAllowed } from "@/features/dashboard/accounts/accounts-links"
import { PETTY_CASH_FLOAT_TARGET } from "@/lib/purchasing/petty-cash-float"
import {
  accountsAmountChange,
  accountsCountPhrase,
  accountsDeliveredValueDisplay,
  formatAccountsMoney,
  pettyCashTargetLine,
  type AccountsOverview,
  type AccountsPeriod,
} from "@/lib/reports/accounts-overview"

type Figure = {
  label: string
  value: string
  line: string
  href?: string
}

/** One card split into the five Accounts figures. Yet to collect is full width on a phone. */
export function AccountsKpiStrip({
  data,
  period,
  can,
}: {
  data: AccountsOverview
  period: AccountsPeriod
  can: (permission: string) => boolean
}) {
  const money = data.money
  const delivered = money.visible
    ? accountsDeliveredValueDisplay({
        amount: money.delivered_value,
        missingPrice: money.deliveries_without_price,
        pricedDeliveries: money.priced_deliveries,
      })
    : { text: "Not available", reason: "Collection figures are not available." }

  const deliveredLine =
    delivered.reason ??
    (money.visible && money.delivered_value != null && money.delivered_value_previous != null
      ? accountsAmountChange(money.delivered_value, money.delivered_value_previous, period)
      : "No comparison")

  const collectedLine =
    money.visible && money.collected != null && money.collected_previous != null
      ? accountsAmountChange(money.collected, money.collected_previous, period)
      : "Collection figures are not available."

  const pettyBalance = data.petty.balance
  const pettyLine =
    !data.petty.visible || pettyBalance == null
      ? "Petty cash is not available."
      : pettyCashTargetLine(pettyBalance, PETTY_CASH_FLOAT_TARGET)

  const figures: Figure[] = [
    {
      label: "Yet to collect",
      value:
        money.visible && money.yet_to_collect != null
          ? formatAccountsMoney(money.yet_to_collect)
          : "Not available",
      line: money.visible
        ? `From ${accountsCountPhrase(money.shops_owing ?? 0, "shop", "shops")}, all time`
        : "Collection figures are not available.",
      href: "/collections",
    },
    {
      label: "Collected",
      value: money.visible && money.collected != null ? formatAccountsMoney(money.collected) : "Not available",
      line: collectedLine,
      href: "/collections",
    },
    {
      label: "Delivered value",
      value: delivered.text,
      line:
        money.visible && (money.deliveries_without_price ?? 0) > 0 && delivered.reason == null
          ? `${deliveredLine}. ${accountsCountPhrase(money.deliveries_without_price ?? 0, "delivery", "deliveries")} without a price.`
          : deliveredLine,
      href: "/collections",
    },
    {
      label: "Money spent",
      value: data.spent.visible && data.spent.amount != null ? formatAccountsMoney(data.spent.amount) : "Not available",
      line: data.spent.visible ? (data.spent.note ?? "Without staff pay") : "Spending is not available.",
      href: "/purchasing/petty-cash",
    },
    {
      label: "Petty cash in hand",
      value:
        data.petty.visible && pettyBalance != null ? formatAccountsMoney(pettyBalance) : "Not available",
      line: pettyLine,
      href: "/purchasing/petty-cash",
    },
  ]

  return (
    <section
      aria-label="Key figures"
      className="mb-3 grid grid-cols-2 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200/80 sm:grid-cols-3 lg:grid-cols-5"
    >
      {figures.map((figure, index) => {
        const body = (
          <>
            <span className="block text-[13.5px] text-[#51607a]">{figure.label}</span>
            <b className="mt-1 block text-[26px] leading-tight tracking-tight text-[#0f1b33]">{figure.value}</b>
            <p className="mt-1 text-[13px] leading-snug text-[#51607a]">{figure.line}</p>
          </>
        )
        // Complete class names only. Yet to collect spans two columns below 640px.
        const className = `min-h-[6.5rem] px-4 py-3 ${
          index === 0 ? "col-span-2 sm:col-span-1" : ""
        } ${index > 0 ? "border-t border-[#e3e8f1] lg:border-t-0" : ""} ${
          index > 0 ? "lg:border-l lg:border-[#e3e8f1]" : ""
        }`
        if (figure.href && accountsLinkAllowed(figure.href, can)) {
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
