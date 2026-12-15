/**
 * Office Manager prior-day panel: verified orders whose shop route runs tomorrow,
 * grouped by salesperson. Create + send each note so it auto-buckets onto the
 * draft run sheet for the Godown Manager.
 */
import { useMemo, useRef, useState } from "react"
import { Link } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { Button } from "@/components/ui/button"
import {
  createAndSendDeliveryNote,
  deliveryNoteIdempotencyKey,
  listVerifiedOrdersWithoutDn,
} from "@/lib/delivery-notes/api"
import {
  filterOrdersForDeliveryDay,
  groupOrdersBySalesperson,
  tomorrowDeliveryDay,
  type PriorDayQueueOrder,
} from "@/lib/delivery-notes/prior-day"
import { deliveryScheduleKeys } from "@/lib/delivery-schedule/api"
import { formatDay, weekdayIndex } from "@/lib/delivery-schedule/rules"
import { formatOrderTimestamp } from "@/lib/orders/verification"
import { notify } from "@/lib/utilities/notify"

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const

function weekdayShort(iso: string) {
  return WEEKDAY_LABELS[weekdayIndex(iso)] ?? ""
}

export function TomorrowNotesPanel({ canIssue }: { canIssue: boolean }) {
  const queryClient = useQueryClient()
  const deliveryDay = tomorrowDeliveryDay()
  const [busyGroup, setBusyGroup] = useState<string | null>(null)
  const [lastError, setLastError] = useState<string | null>(null)
  // Stable idempotency keys per order across retries in this mount.
  const keysByOrder = useRef(new Map<string, string>())

  const queue = useQuery({
    queryKey: ["verified-orders-without-dn"],
    queryFn: listVerifiedOrdersWithoutDn,
    enabled: canIssue,
  })

  const tomorrowOrders = useMemo(() => {
    const rows = (queue.data ?? []) as PriorDayQueueOrder[]
    return filterOrdersForDeliveryDay(rows, deliveryDay)
  }, [queue.data, deliveryDay])

  const groups = useMemo(
    () => groupOrdersBySalesperson(tomorrowOrders),
    [tomorrowOrders],
  )

  function keyFor(orderId: string) {
    let key = keysByOrder.current.get(orderId)
    if (!key) {
      key = deliveryNoteIdempotencyKey("dn-prior")
      keysByOrder.current.set(orderId, key)
    }
    return key
  }

  async function refreshLists() {
    await queryClient.invalidateQueries({ queryKey: ["verified-orders-without-dn"] })
    await queryClient.invalidateQueries({ queryKey: ["delivery-notes"] })
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.schedule })
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.runsAll })
  }

  const createGroup = useMutation({
    mutationFn: async (groupKey: string) => {
      const group = groups.find((row) => row.key === groupKey)
      if (!group) throw new Error("Salesperson group not found.")
      setBusyGroup(groupKey)
      setLastError(null)
      const results: { orderNumber: string; ok: boolean; message?: string }[] = []
      for (const order of group.orders) {
        try {
          await createAndSendDeliveryNote(order.id, keyFor(order.id))
          results.push({ orderNumber: order.order_number, ok: true })
        } catch (error) {
          results.push({
            orderNumber: order.order_number,
            ok: false,
            message: error instanceof Error ? error.message : "Create failed.",
          })
        }
      }
      return { groupName: group.salespersonName, results }
    },
    onSuccess: async ({ groupName, results }) => {
      setBusyGroup(null)
      const ok = results.filter((row) => row.ok).length
      const fail = results.filter((row) => !row.ok)
      await refreshLists()
      if (fail.length === 0) {
        notify.success(
          `Created and sent ${ok} delivery ${ok === 1 ? "note" : "notes"} for ${groupName}.`,
        )
        return
      }
      const detail = fail.map((row) => `${row.orderNumber}: ${row.message}`).join(" · ")
      setLastError(detail)
      notify.error(
        `Created ${ok}, failed ${fail.length} for ${groupName}. ${fail[0]?.message ?? ""}`,
      )
    },
    onError: (error: Error) => {
      setBusyGroup(null)
      setLastError(error.message)
      notify.error(error.message)
    },
  })

  const createAll = useMutation({
    mutationFn: async () => {
      setLastError(null)
      const results: { orderNumber: string; ok: boolean; message?: string }[] = []
      for (const order of tomorrowOrders) {
        try {
          await createAndSendDeliveryNote(order.id, keyFor(order.id))
          results.push({ orderNumber: order.order_number, ok: true })
        } catch (error) {
          results.push({
            orderNumber: order.order_number,
            ok: false,
            message: error instanceof Error ? error.message : "Create failed.",
          })
        }
      }
      return results
    },
    onSuccess: async (results) => {
      const ok = results.filter((row) => row.ok).length
      const fail = results.filter((row) => !row.ok)
      await refreshLists()
      if (fail.length === 0) {
        notify.success(
          `Created and sent ${ok} delivery ${ok === 1 ? "note" : "notes"} for ${formatDay(deliveryDay)}.`,
        )
        return
      }
      setLastError(fail.map((row) => `${row.orderNumber}: ${row.message}`).join(" · "))
      notify.error(`Created ${ok}, failed ${fail.length}. ${fail[0]?.message ?? ""}`)
    },
    onError: (error: Error) => {
      setLastError(error.message)
      notify.error(error.message)
    },
  })

  if (!canIssue) return null

  const pending = createGroup.isPending || createAll.isPending

  return (
    <section aria-labelledby="tomorrow-notes-heading" className="grid gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 id="tomorrow-notes-heading" className="text-sm font-medium">
            Tomorrow&apos;s delivery notes
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Create and send notes today for shops on{" "}
            <span className="font-medium text-foreground">
              {weekdayShort(deliveryDay)} {formatDay(deliveryDay)}
            </span>{" "}
            routes (the day before delivery). One note per order, grouped by salesperson.
            Then send run sheets to the Godown Manager and assign vehicle and crew on Dispatch.
          </p>
        </div>
        {groups.length > 0 ? (
          <Button
            type="button"
            disabled={pending || tomorrowOrders.length === 0}
            onClick={() => createAll.mutate()}
            className="w-full shrink-0 sm:w-auto"
          >
            {createAll.isPending
              ? "Creating…"
              : `Create & send all (${tomorrowOrders.length})`}
          </Button>
        ) : null}
      </div>

      {queue.isLoading ? <LoadingBlock label="Loading verified orders" /> : null}
      {queue.error ? (
        <p role="alert" className="text-sm text-destructive">
          {queue.error.message}
        </p>
      ) : null}
      {lastError ? (
        <p role="alert" className="text-sm text-destructive">
          {lastError}
        </p>
      ) : null}

      {!queue.isLoading && !queue.error && groups.length === 0 ? (
        <EmptyState
          title="No verified orders for tomorrow's routes"
          description="After Accounts verifies stock, orders for shops on tomorrow's weekday routes appear here. Other verified orders stay on Delivery notes until their route day."
        />
      ) : null}

      {groups.length > 0 ? (
        <ul className="grid gap-4">
          {groups.map((group) => (
            <li
              key={group.key}
              className="grid gap-3 rounded-2xl bg-card p-4 ring-1 ring-border"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium">{group.salespersonName}</p>
                  <p className="text-sm text-muted-foreground">
                    {group.orders.length}{" "}
                    {group.orders.length === 1 ? "order" : "orders"} · distinct delivery
                    notes
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => createGroup.mutate(group.key)}
                  className="w-full sm:w-auto"
                >
                  {busyGroup === group.key
                    ? "Creating…"
                    : `Create & send (${group.orders.length})`}
                </Button>
              </div>
              <ul className="grid gap-2">
                {group.orders.map((order) => (
                  <li
                    key={order.id}
                    className="flex flex-col gap-1 rounded-xl bg-muted/40 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <Link
                        to={`/orders/verification/${order.id}`}
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {order.order_number}
                      </Link>
                      <p className="text-muted-foreground">
                        {order.shop_name ?? "Shop"}
                        {order.route_name ? ` · ${order.route_name}` : ""}
                        {order.route_weekday ? ` · ${order.route_weekday}` : ""}
                      </p>
                    </div>
                    <p className="shrink-0 text-muted-foreground">
                      Verified {formatOrderTimestamp(order.verified_at)}
                    </p>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
