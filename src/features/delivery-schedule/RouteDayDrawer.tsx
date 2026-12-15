/**
 * Right-side drawer for one route-day: shops, orders, vehicle/person, note timeline.
 */
import { Link } from "react-router"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import type { AssignableVehicle } from "@/lib/dispatch/api"
import { vehicleTypeLabel } from "@/lib/dispatch/rules"
import { formatDay } from "@/lib/delivery-schedule/rules"
import {
  PLAN_STATUS_LABEL,
  PLAN_STATUS_TONE,
  type RouteDayPlanRow,
} from "@/lib/delivery-schedule/plan-status"

export function RouteDayDrawer({
  row,
  vehicles,
  canManage,
  open,
  onOpenChange,
  onAssignVehicle,
}: {
  row: RouteDayPlanRow | null
  vehicles: AssignableVehicle[]
  canManage: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onAssignVehicle: (row: RouteDayPlanRow, vehicleId: string) => void
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 overflow-y-auto bg-white p-0 sm:max-w-lg"
      >
        {row ? (
          <div className="flex flex-col gap-5 p-5">
            <SheetHeader className="space-y-1 p-0">
              <SheetTitle className="text-lg text-[#0a3f78]">{row.routeName}</SheetTitle>
              <SheetDescription className="text-sm text-[#5a7f9f]">
                {formatDay(row.deliveryDate)}
                {row.routeList ? ` · ${row.routeList}` : ""} · {row.deliveryPersonName}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-wrap gap-2">
              <StatusBadge tone={PLAN_STATUS_TONE[row.noteStatus]}>
                {PLAN_STATUS_LABEL[row.noteStatus]}
              </StatusBadge>
              {row.godownStatus === "waiting" ? (
                <StatusBadge tone="neutral">Godown waiting</StatusBadge>
              ) : (
                <StatusBadge tone={PLAN_STATUS_TONE[row.godownStatus]}>
                  {PLAN_STATUS_LABEL[row.godownStatus]}
                </StatusBadge>
              )}
              {row.runId ? (
                <Button asChild size="sm" variant="outline">
                  <Link to={`/delivery-plan/runs/${row.runId}`}>
                    {row.runNumber ?? "Open run sheet"}
                  </Link>
                </Button>
              ) : null}
            </div>

            <section className="grid gap-2">
              <h3 className="text-sm font-medium text-[#0a3f78]">Vehicle &amp; crew</h3>
              <p className="text-sm text-[#5a7f9f]">
                Delivery person: <span className="text-[#163a5c]">{row.deliveryPersonName}</span>
              </p>
              {canManage ? (
                <label className="grid gap-1 text-sm font-medium text-[#0a3f78]">
                  Vehicle
                  <select
                    className="h-10 rounded-md border border-input bg-white px-2.5 text-sm font-normal"
                    value={row.vehicleId ?? ""}
                    onChange={(event) => onAssignVehicle(row, event.target.value)}
                    aria-label="Assign vehicle"
                  >
                    <option value="">Select vehicle</option>
                    {vehicles.map((vehicle) => (
                      <option key={vehicle.id} value={vehicle.id} disabled={vehicle.in_use}>
                        {vehicle.display_name} · {vehicle.registration_number}
                        {vehicle.capacity_kg != null ? ` · ${vehicle.capacity_kg} kg` : ""}
                        {vehicle.vehicle_type
                          ? ` · ${vehicleTypeLabel[vehicle.vehicle_type] ?? vehicle.vehicle_type}`
                          : ""}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="text-sm">{row.vehicleLabel ?? "No vehicle assigned"}</p>
              )}
            </section>

            <section className="grid gap-2">
              <h3 className="text-sm font-medium text-[#0a3f78]">
                Shops ({row.shopCount})
              </h3>
              <ol className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-[#d7e8f6] bg-[#f5fafd] p-3 text-sm">
                {row.shops.map((shop) => {
                  const hasNote = row.rows.some((note) => note.shop_id === shop.id)
                  const hasPending = row.pendingOrders.some(
                    (order) => order.shop_id === shop.id,
                  )
                  return (
                    <li key={shop.id} className="flex gap-2">
                      <span className="w-6 shrink-0 text-right tabular-nums text-[#7a9ab8]">
                        {shop.visitSequence}
                      </span>
                      <span className="min-w-0 flex-1">{shop.name}</span>
                      {hasNote ? (
                        <StatusBadge tone="info">Note</StatusBadge>
                      ) : hasPending ? (
                        <StatusBadge tone="warning">Order</StatusBadge>
                      ) : (
                        <span className="text-xs text-[#9bb4c9]">—</span>
                      )}
                    </li>
                  )
                })}
              </ol>
            </section>

            {row.pendingOrders.length > 0 ? (
              <section className="grid gap-2">
                <h3 className="text-sm font-medium text-[#0a3f78]">
                  Verified orders ({row.pendingOrders.length})
                </h3>
                <ul className="space-y-2">
                  {row.pendingOrders.map((order) => (
                    <li
                      key={order.id}
                      className="rounded-md border border-amber-200 bg-amber-50/80 px-3 py-2 text-sm"
                    >
                      <Link
                        to={`/orders/${order.id}`}
                        className="font-medium text-[#0a3f78] underline-offset-2 hover:underline"
                      >
                        {order.order_number}
                      </Link>
                      <p className="text-[#5a7f9f]">
                        {order.shop_name ?? "Shop"}
                        {order.salesperson_name ? ` · ${order.salesperson_name}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {row.rows.length > 0 ? (
              <section className="grid gap-2">
                <h3 className="text-sm font-medium text-[#0a3f78]">
                  Delivery notes ({row.rows.length})
                </h3>
                <ul className="space-y-2">
                  {row.rows.map((note) => (
                    <li
                      key={note.delivery_note_id}
                      className="rounded-md border border-[#d7e8f6] px-3 py-2 text-sm"
                    >
                      <Link
                        to={`/deliveries/${note.delivery_note_id}`}
                        className="font-medium text-[#0a3f78] underline-offset-2 hover:underline"
                      >
                        {note.delivery_note_number}
                      </Link>
                      <p className="text-[#5a7f9f]">
                        Order {note.order_number} · {note.shop_name} · {note.total_cases} cases
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="grid gap-2">
              <h3 className="text-sm font-medium text-[#0a3f78]">Status timeline</h3>
              <ol className="space-y-1.5 text-sm text-[#5a7f9f]">
                {(
                  [
                    "planned",
                    "note_created",
                    "sent_to_godown",
                    "vehicle_assigned",
                    "picking",
                    "loaded",
                    "dispatched",
                  ] as const
                ).map((step) => {
                  const reached =
                    pipelineRank(row.noteStatus) >= pipelineRank(step) ||
                    (row.godownStatus !== "waiting" &&
                      pipelineRank(row.godownStatus) >= pipelineRank(step))
                  return (
                    <li key={step} className="flex items-center gap-2">
                      <span
                        className={
                          reached
                            ? "size-2 rounded-full bg-[#0a3f78]"
                            : "size-2 rounded-full bg-slate-300"
                        }
                      />
                      {PLAN_STATUS_LABEL[step]}
                    </li>
                  )
                })}
              </ol>
            </section>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function pipelineRank(status: string) {
  const order = [
    "planned",
    "note_created",
    "sent_to_godown",
    "vehicle_assigned",
    "picking",
    "loaded",
    "dispatched",
  ]
  const index = order.indexOf(status)
  return index === -1 ? -1 : index
}
