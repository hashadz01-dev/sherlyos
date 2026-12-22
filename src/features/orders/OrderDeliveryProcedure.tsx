import { StatusBadge } from "@/components/shared/StatusBadge"
import { formatIstDate } from "@/lib/datetime/ist"
import type {
  DeliveryProcedureStep,
  OrderDeliveryProgress,
} from "@/lib/orders/delivery-procedure"

const tone = {
  done: "success",
  current: "info",
  upcoming: "neutral",
  blocked: "danger",
} as const

const stateLabel = {
  done: "Done",
  current: "Now",
  upcoming: "Next",
  blocked: "Stopped",
} as const

/** Read-only delivery procedure. Warehouse actions stay on their own screens. */
export function OrderDeliveryProcedure({
  steps,
  progress,
}: {
  steps: DeliveryProcedureStep[]
  progress: OrderDeliveryProgress | null
}) {
  return (
    <div>
      <h2 className="mb-2 text-sm font-medium">Delivery procedure</h2>
      <ol className="grid gap-2">
        {steps.map((item, index) => (
          <li
            key={item.id}
            className="flex items-start justify-between gap-3 rounded-2xl bg-card px-4 py-3 text-sm ring-1 ring-border"
          >
            <div>
              <p className="font-medium">
                {index + 1}. {item.label}
              </p>
              <p className="text-muted-foreground">{item.detail}</p>
            </div>
            <StatusBadge tone={tone[item.state]}>{stateLabel[item.state]}</StatusBadge>
          </li>
        ))}
      </ol>
      {progress?.delivered_at ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Delivered on {formatIstDate(progress.delivered_at)}
          {progress.request_number ? ` · ${progress.request_number}` : ""}
        </p>
      ) : null}
    </div>
  )
}
