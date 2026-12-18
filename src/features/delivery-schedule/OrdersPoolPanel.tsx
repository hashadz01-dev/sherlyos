/**
 * Verified orders not yet turned into delivery notes — filter by salesperson, suggest day from route.
 */
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { EmptyState } from "@/components/shared/EmptyState"
import { Button } from "@/components/ui/button"
import {
  planOrderPackSummary,
  type PlanOrderAvailability,
} from "@/lib/delivery-notes/plan-availability"
import type { BeakerPendingOrder } from "@/lib/delivery-schedule/rules"
import {
  earliestDeliveryDay,
  formatDay,
  nextWeekdayOnOrAfter,
  weekdayKeyIndex,
} from "@/lib/delivery-schedule/rules"
export function OrdersPoolPanel({
  orders,
  canIssue,
  onCreateSelected,
  creating,
  packByOrderId,
}: {
  orders: BeakerPendingOrder[]
  canIssue: boolean
  onCreateSelected: (orderIds: string[]) => void
  creating: boolean
  packByOrderId?: Record<string, PlanOrderAvailability>
}) {
  const [salesperson, setSalesperson] = useState("all")
  const [selected, setSelected] = useState<Record<string, boolean>>({})

  const people = useMemo(() => {
    const names = new Set<string>()
    for (const order of orders) {
      const name = order.salesperson_name?.trim()
      if (name) names.add(name)
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [orders])

  const filtered = useMemo(() => {
    if (salesperson === "all") return orders
    return orders.filter((order) => (order.salesperson_name ?? "").trim() === salesperson)
  }, [orders, salesperson])

  const selectedIds = filtered.filter((order) => selected[order.id]).map((order) => order.id)
  const from = earliestDeliveryDay()

  function toggleAll(checked: boolean) {
    const next = { ...selected }
    for (const order of filtered) next[order.id] = checked
    setSelected(next)
  }

  if (orders.length === 0) {
    return (
      <EmptyState
        title="Orders pool is clear"
        description="Verified orders without a delivery note appear here until Create & send puts them on a route day."
      />
    )
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="grid gap-1 text-sm font-medium text-[#0a3f78]">
          Salesperson
          <select
            className="h-10 min-w-[12rem] rounded-md border border-input bg-white px-2.5 text-sm font-normal"
            value={salesperson}
            onChange={(event) => setSalesperson(event.target.value)}
          >
            <option value="all">All salespeople</option>
            {people.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {canIssue ? (
          <Button
            type="button"
            disabled={creating || selectedIds.length === 0}
            onClick={() => onCreateSelected(selectedIds)}
          >
            {creating
              ? "Creating…"
              : `Create & send selected (${selectedIds.length})`}
          </Button>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-md border border-[#c5d9ec] bg-white">
        <div className="brand-board-scroll overflow-x-auto">
          <table className="w-full min-w-[56rem] border-collapse text-left text-sm">
            <thead className="bg-[#eef6fc] text-xs font-semibold tracking-wide text-[#5a7f9f] uppercase">
              <tr className="border-b border-[#c5d9ec]">
                <th className="px-3 py-2.5">
                  <input
                    type="checkbox"
                    aria-label="Select all visible orders"
                    checked={
                      filtered.length > 0 && filtered.every((order) => selected[order.id])
                    }
                    onChange={(event) => toggleAll(event.target.checked)}
                  />
                </th>
                <th className="px-3 py-2.5 font-semibold">Order</th>
                <th className="px-3 py-2.5 font-semibold">Shop</th>
                <th className="px-3 py-2.5 font-semibold">Route</th>
                <th className="px-3 py-2.5 font-semibold">Salesperson</th>
                <th className="px-3 py-2.5 font-semibold">Suggested day</th>
                <th className="px-3 py-2.5 font-semibold">Verified</th>
                <th className="px-3 py-2.5 font-semibold">Packing</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((order) => {
                const weekdayIndex = weekdayKeyIndex(order.route_weekday)
                const suggested =
                  weekdayIndex == null ? null : nextWeekdayOnOrAfter(from, weekdayIndex)
                return (
                  <tr key={order.id} className="border-b border-[#e4f0f9]">
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${order.order_number}`}
                        checked={Boolean(selected[order.id])}
                        onChange={(event) =>
                          setSelected((prev) => ({
                            ...prev,
                            [order.id]: event.target.checked,
                          }))
                        }
                      />
                    </td>
                    <td className="px-3 py-2.5 font-medium">
                      <Link
                        to={`/orders/${order.id}`}
                        className="text-[#0a3f78] underline-offset-2 hover:underline"
                      >
                        {order.order_number}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">{order.shop_name ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      {order.route_name ?? "—"}
                      {order.route_weekday ? (
                        <span className="ml-1 text-xs text-[#5a7f9f]">
                          ({order.route_weekday})
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5">{order.salesperson_name ?? "—"}</td>
                    <td className="px-3 py-2.5 tabular-nums">
                      {suggested
                        ? formatDay(suggested)
                        : order.route_weekday
                          ? order.route_weekday
                          : "No route day"}
                    </td>
                    <td className="px-3 py-2.5 text-[#5a7f9f]">
                      {order.verified_at
                        ? new Date(order.verified_at).toLocaleString("en-IN", {
                            timeZone: "Asia/Kolkata",
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      {(() => {
                        const pack = packByOrderId?.[order.id]
                        const block = pack ? planOrderPackSummary(pack) : null
                        if (!pack) return <span className="text-[#5a7f9f]">Checking…</span>
                        if (block) {
                          return (
                            <span role="alert" className="text-destructive">
                              {block}
                            </span>
                          )
                        }
                        return <span className="text-[#0a3f78]">Ready to pack</span>
                      })()}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
