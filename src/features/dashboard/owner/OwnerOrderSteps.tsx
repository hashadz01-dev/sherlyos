import { Link } from "react-router"
import { ownerLinkAllowed } from "@/features/dashboard/owner/owner-links"
import {
  deliveredPeriodLabel,
  formatOwnerCount,
  type OwnerOverview,
  type OwnerPeriod,
} from "@/lib/reports/owner-overview"

const STEPS = [
  { key: "to_verify", label: "To verify", href: "/orders/verification" },
  { key: "to_pack", label: "To pack", href: "/orders" },
  { key: "packing", label: "Packing", href: "/orders" },
  { key: "ready", label: "Ready", href: "/dispatch" },
  { key: "loading", label: "Loading", href: "/dispatch" },
  { key: "on_the_road", label: "On the road", href: "/delivery-runs" },
] as const

/** Six open-order steps, then delivery and vehicle results. */
export function OwnerOrderSteps({
  data,
  period,
  can,
}: {
  data: OwnerOverview
  period: OwnerPeriod
  can: (permission: string) => boolean
}) {
  const steps = data.orders.steps
  const open = steps?.open ?? 0

  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-[#0f1b33]">Open orders by step</h2>
        <p className="text-[13px] text-[#51607a]">
          {data.orders.visible ? `${formatOwnerCount(open)} open, each counted once` : "Not available"}
        </p>
      </div>
      {!data.orders.visible || !steps ? (
        <p className="mt-3 text-[13px] text-[#51607a]">Order steps are not available.</p>
      ) : (
        <ol className="mt-3 grid grid-cols-3 gap-y-3 sm:grid-cols-6">
          {STEPS.map((step, index) => {
            const count = steps[step.key]
            const zero = count === 0
            const circle = (
              <>
                <b
                  className={`mx-auto grid size-12 place-items-center rounded-full text-lg ${
                    zero
                      ? "bg-white text-[#51607a] shadow-[inset_0_0_0_3px_#dfe9fb]"
                      : "bg-[#2f6fe0] text-white"
                  }`}
                >
                  {count}
                </b>
                <span className="mt-1 block text-center text-[13px] text-[#51607a]">{step.label}</span>
              </>
            )
            return (
              <li key={step.key} className="relative px-1">
                {index > 0 ? (
                  // Line runs from the previous circle edge to this circle edge, behind the number.
                  <span
                    aria-hidden="true"
                    className="absolute top-6 right-[calc(50%+1.5rem)] z-0 hidden h-[3px] w-[calc(100%-3rem)] bg-[#dfe9fb] sm:block"
                  />
                ) : null}
                {ownerLinkAllowed(step.href, can) ? (
                  <Link to={step.href} className="relative z-10 block" title={`${step.label}: ${count} orders`}>
                    {circle}
                  </Link>
                ) : (
                  <div className="relative z-10" title={`${step.label}: ${count} orders`}>
                    {circle}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
      <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[#e3e8f1] pt-3 sm:grid-cols-4">
        <Stat
          value={
            data.delivery.visible && data.delivery.delivered_count != null
              ? formatOwnerCount(data.delivery.delivered_count)
              : "Not available"
          }
          label={deliveredPeriodLabel(period)}
        />
        <Stat
          value={
            !data.delivery.visible
              ? "Not available"
              : data.delivery.full_rate == null
                ? "Not available"
                : `${Math.round(data.delivery.full_rate * 100)}%`
          }
          label="delivered in full"
          reason={
            data.delivery.visible && data.delivery.full_rate == null
              ? (data.delivery.full_rate_reason ?? "No delivery outcome in this period.")
              : null
          }
        />
        <Stat
          value={
            !data.delivery.visible
              ? "Not available"
              : data.delivery.avg_days == null
                ? "No records"
                : `${data.delivery.avg_days} days`
          }
          label="order to delivery"
        />
        <Stat
          value={
            data.vehicles.visible
              ? `${formatOwnerCount(data.vehicles.out ?? 0)} of ${formatOwnerCount(data.vehicles.active ?? 0)}`
              : "Not available"
          }
          label="vehicles out"
        />
      </div>
    </section>
  )
}

function Stat({ value, label, reason }: { value: string; label: string; reason?: string | null }) {
  return (
    <div>
      <b className="block text-lg text-[#0f1b33]">{value}</b>
      <span className="text-[13px] text-[#51607a]">{label}</span>
      {reason ? <span className="mt-0.5 block text-[12px] text-[#51607a]">{reason}</span> : null}
    </div>
  )
}
