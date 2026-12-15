/**
 * Delivery-plan beaker board: one section per route list (Tom, Liji, Mahin Manoj, Arun), weekday
 * columns like the Routes master, and a glass per geographic route that fills with scheduled orders.
 */
import { cn } from "cn"
import {
  beakerFillRatio,
  beakerOrderCount,
  formatDay,
  type RouteBeakerCell,
  type RouteBeakerListGroup,
} from "@/lib/delivery-schedule/rules"
import type { ScheduleRow } from "@/lib/delivery-schedule/api"

export function RouteListBeakerBoard({
  groups,
  selected,
  onSelect,
}: {
  groups: RouteBeakerListGroup<ScheduleRow>[]
  selected: RouteBeakerCell<ScheduleRow> | null
  onSelect: (beaker: RouteBeakerCell<ScheduleRow>) => void
}) {
  if (groups.length === 0) {
    return (
      <p className="px-1 py-6 text-center text-sm text-[#5a7f9f]">
        No sales routes are set up yet. Add routes under Master Data → Routes.
      </p>
    )
  }

  const peak = Math.max(
    0,
    ...groups.flatMap((group) =>
      group.days.flatMap((day) => day.beakers.map((beaker) => beakerOrderCount(beaker))),
    ),
  )

  return (
    <div className="space-y-8">
      {groups.map((group) => (
        <section
          key={group.routeList ?? "__none__"}
          aria-label={`${group.label} route-day beakers`}
        >
          <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-[#9fc3e8]/55 pb-2">
            <div>
              <h3 className="text-base font-semibold tracking-tight text-[#0a3f78]">
                {group.label}
              </h3>
              {group.deliveryPersonName ? (
                <p className="mt-0.5 text-xs text-[#5a7f9f]">
                  Delivery person {group.deliveryPersonName}
                </p>
              ) : (
                <p className="mt-0.5 text-xs text-[#5a7f9f]">
                  Map a delivery person on Route delivery people
                </p>
              )}
            </div>
            <p className="text-xs font-medium tracking-[0.08em] text-[#5a7f9f] uppercase">
              {group.routeCount} {group.routeCount === 1 ? "route" : "routes"} · {group.shopCount}{" "}
              {group.shopCount === 1 ? "shop" : "shops"} · {group.orderCount}{" "}
              {group.orderCount === 1 ? "order" : "orders"}
            </p>
          </header>

          <div className="brand-board-scroll overflow-x-auto pb-2">
            <div className="flex min-w-max items-start gap-3">
              {group.days.map((day) => (
                <div
                  key={`${group.routeList ?? "none"}-${day.weekdayKey}`}
                  className="w-[7.5rem] shrink-0 space-y-3 sm:w-32"
                >
                  <h4 className="px-1 text-[11px] font-semibold tracking-[0.14em] text-[#5a7f9f] uppercase">
                    {day.label}
                    {day.date && !day.closed ? (
                      <span className="mt-0.5 block text-[10px] font-normal tracking-normal normal-case text-[#7a9ab8]">
                        {formatDay(day.date).replace(/^\w+ /, "")}
                      </span>
                    ) : null}
                  </h4>
                  {day.beakers.map((beaker) => {
                    const count = beakerOrderCount(beaker)
                    const fill = beaker.closed ? 0 : beakerFillRatio(count, peak)
                    const isSelected =
                      selected?.routeId === beaker.routeId && selected?.date === beaker.date
                    return (
                      <RouteBeakerButton
                        key={beaker.routeId}
                        beaker={beaker}
                        count={count}
                        fill={fill}
                        selected={isSelected}
                        onSelect={onSelect}
                      />
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </section>
      ))}
    </div>
  )
}

function RouteBeakerButton({
  beaker,
  count,
  fill,
  selected,
  onSelect,
}: {
  beaker: RouteBeakerCell<ScheduleRow>
  count: number
  fill: number
  selected: boolean
  onSelect: (beaker: RouteBeakerCell<ScheduleRow>) => void
}) {
  return (
    <button
      type="button"
      disabled={beaker.closed}
      aria-pressed={selected}
      aria-label={
        beaker.closed
          ? `${beaker.routeName}: weekday unconfirmed`
          : `${beaker.routeName} ${beaker.label}${beaker.date ? ` ${formatDay(beaker.date)}` : ""}, ${count} ${
              count === 1 ? "order" : "orders"
            }`
      }
      onClick={() => onSelect(beaker)}
      className={cn(
        "group flex w-full flex-col items-center gap-1.5 rounded-xl px-1 py-2 text-left transition",
        beaker.closed
          ? "cursor-not-allowed opacity-55"
          : "hover:bg-[#eef6fc]/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a3f78]/35",
        selected && !beaker.closed ? "bg-[#eef6fc] ring-1 ring-[#9fc3e8]/80" : "",
      )}
    >
      <span
        className={cn(
          "text-lg font-semibold tabular-nums leading-none",
          beaker.closed && count === 0 ? "text-[#9bb4c9]" : "text-[#0a3f78]",
        )}
      >
        {count}
      </span>

      <BeakerGlass fill={fill} closed={beaker.closed} active={selected} />

      <span className="w-full px-0.5 text-center">
        <span className="block text-[11px] font-semibold leading-snug text-[#0a3f78]">
          {beaker.routeName}
        </span>
        <span className="mt-0.5 block text-[10px] text-[#5a7f9f]">
          {beaker.shopCount} {beaker.shopCount === 1 ? "shop" : "shops"}
        </span>
      </span>

      {/* Compact shop preview — mirrors the Routes master list inside the glass column. */}
      {!beaker.closed && beaker.shops.length > 0 ? (
        <ol className="brand-board-scroll mt-0.5 max-h-28 w-full space-y-0.5 overflow-y-auto border-t border-[#d7e8f6] pt-1.5 text-left text-[10px] leading-snug text-[#3d648c]">
          {beaker.shops.slice(0, 8).map((shop) => {
            const hasNote = beaker.rows.some((row) => row.shop_id === shop.id)
            const hasPending = beaker.pendingOrders.some((order) => order.shop_id === shop.id)
            const hasOrder = hasNote || hasPending
            return (
              <li
                key={shop.id}
                className={cn(
                  "flex gap-1 px-0.5",
                  hasOrder ? "font-medium text-[#0a3f78]" : "",
                )}
              >
                <span className="w-3 shrink-0 text-right tabular-nums text-[#7a9ab8]">
                  {shop.visitSequence}
                </span>
                <span className="min-w-0 truncate">{shop.name}</span>
              </li>
            )
          })}
          {beaker.shops.length > 8 ? (
            <li className="px-0.5 text-[#7a9ab8]">+{beaker.shops.length - 8} more</li>
          ) : null}
        </ol>
      ) : null}
    </button>
  )
}

/** Clear glass silhouette with a pour spout; liquid height tracks fill 0–1. */
function BeakerGlass({
  fill,
  closed,
  active,
}: {
  fill: number
  closed: boolean
  active: boolean
}) {
  const heightPct = Math.round(Math.max(0, Math.min(1, fill)) * 100)

  return (
    <span
      aria-hidden="true"
      className={cn("relative block h-[5.5rem] w-[2.85rem]", closed ? "opacity-70" : "")}
    >
      <span
        className={cn(
          "absolute top-[0.45rem] -left-1 h-2 w-2.5 rounded-tl-md border-t-2 border-l-2",
          active ? "border-[#0a3f78]" : "border-[#7aa3c7]",
        )}
      />
      <span
        className={cn(
          "absolute inset-x-0 top-1.5 bottom-0 overflow-hidden rounded-b-[1rem] border-2 border-t-[3px] bg-gradient-to-b from-white/40 to-[#f3f9fd]/90 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.65)]",
          active ? "border-[#0a3f78]" : "border-[#7aa3c7]",
        )}
      >
        <span
          className={cn(
            "absolute inset-x-0 bottom-0 transition-[height] duration-500 ease-out",
            closed
              ? "bg-transparent"
              : "bg-gradient-to-t from-[#2f6fad] via-[#4f8fc4] to-[#8ebfe3]/90",
          )}
          style={{ height: `${heightPct}%` }}
        />
        <span className="absolute top-2 bottom-2 left-[0.3rem] w-[0.18rem] rounded-full bg-white/55" />
      </span>
      <span
        className={cn(
          "absolute top-1 right-0 left-0 h-1.5 rounded-full border-2 bg-[#eef6fc]",
          active ? "border-[#0a3f78]" : "border-[#7aa3c7]",
        )}
      />
    </span>
  )
}

/** @deprecated Prefer RouteListBeakerBoard — kept name for older imports. */
export const RouteDayBeakers = RouteListBeakerBoard
