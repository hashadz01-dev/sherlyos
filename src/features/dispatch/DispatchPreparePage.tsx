import { useEffect, useRef, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  assignDispatchDelivery,
  confirmDispatch,
  dispatchKeys,
  getDispatchRequest,
  listAssignableVehicles,
  listDispatchAssignees,
  listShopRouteLabels,
  prepareDispatch,
  previewDispatch,
} from "@/lib/dispatch/api"
import {
  AssigneeSlotsField,
  slotsFromDispatch,
} from "@/features/dispatch/AssigneeSlotsField"
import {
  cutoverBlocksDispatch,
  isStaleDispatchVersion,
  vehicleTypeLabel,
} from "@/lib/dispatch/rules"
import { getOrderLoadWeight } from "@/lib/orders/api"
import { formatStorageLocationCode } from "@/lib/warehouse/labels"
import { loadWeightLabel, vehicleOverweight } from "@/lib/products/weight"
import { notify } from "@/lib/utilities/notify"

function nextKey(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

export function DispatchPreparePage() {
  const { orderId = "" } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { can } = useAccess()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [assigneeSlots, setAssigneeSlots] = useState<string[]>([""])
  const [vehicle, setVehicle] = useState("")
  const [prepareKey] = useState(() => nextKey("ds-prep"))
  const [confirmKey] = useState(() => nextKey("ds-cfm"))
  const autoPrepareStarted = useRef(false)

  const preview = useQuery({
    queryKey: dispatchKeys.preview(orderId),
    queryFn: () => previewDispatch(orderId),
    enabled: orderId !== "",
  })
  const data = preview.data
  useDocumentTitle(data ? `Dispatch ${data.order_number}` : "Dispatch")

  const cutoverMessage = data ? cutoverBlocksDispatch(data.cutover) : null
  // Store Keeper: prepare + confirm handover. Office Manager: assign crew/vehicle.
  const canManage = can("dispatch.confirm")
  const canAssign = can("deliveries.assign")
  const canPrepare =
    canManage &&
    data?.eligible === true &&
    !cutoverMessage &&
    !data.dispatch_id &&
    data.picking_request_id != null &&
    data.picking_version != null

  const dispatchDoc = useQuery({
    queryKey: dispatchKeys.detail(data?.dispatch_id ?? ""),
    queryFn: () => getDispatchRequest(data!.dispatch_id!),
    enabled: Boolean(data?.dispatch_id),
  })

  const assignees = useQuery({
    queryKey: dispatchKeys.assignees(data?.branch_id ?? ""),
    queryFn: () => listDispatchAssignees(data!.branch_id),
    enabled: Boolean(data?.branch_id) && canAssign,
  })
  const vehicles = useQuery({
    queryKey: dispatchKeys.vehicles(data?.branch_id ?? ""),
    queryFn: () => listAssignableVehicles(data!.branch_id),
    enabled: Boolean(data?.branch_id) && canAssign,
  })
  const loadWeight = useQuery({
    queryKey: ["order-load-weight", orderId],
    queryFn: () => getOrderLoadWeight(orderId),
    // Store Keeper opens prepare without deliveries.assign; still show the load.
    enabled: orderId !== "",
  })
  const shopRoutes = useQuery({
    queryKey: dispatchKeys.shopRoutes(data?.shop_id ?? ""),
    queryFn: () => listShopRouteLabels(data!.shop_id),
    enabled: Boolean(data?.shop_id) && canAssign,
  })

  const document = dispatchDoc.data
  const loadKg = loadWeight.data?.total_weight_kg ?? null
  const loadComplete = loadWeight.data?.complete === true
  const selectedVehicle = (vehicles.data ?? []).find((row) => row.id === vehicle)
  const selectedOverweight = vehicleOverweight({
    loadKg,
    capacityKg: selectedVehicle?.capacity_kg,
    loadComplete,
  })
  const selectedAssignees = assigneeSlots.filter((id) => id !== "")
  const assignmentReady = Boolean(document?.assigned_to && document?.vehicle_id)
  const canConfirm =
    canManage &&
    data?.eligible === true &&
    !cutoverMessage &&
    document?.status === "preparing" &&
    !document.stock_consumed &&
    assignmentReady

  useEffect(() => {
    if (!document) return
    // Rehydrate after server assign (version bump), not on every unrelated refetch.
    if (document.assigned_to || (document.active_assignees?.length ?? 0) > 0) {
      setAssigneeSlots(slotsFromDispatch(document))
    }
    if (document.vehicle_id) setVehicle(document.vehicle_id)
  }, [document?.id, document?.version, document?.assigned_to, document?.vehicle_id])

  const prepare = useMutation({
    mutationFn: async () => {
      if (!data?.picking_request_id || data.picking_version == null) {
        throw new Error("The delivery note is not ready for dispatch.")
      }
      return prepareDispatch({
        target_order: orderId,
        expected_picking_version: data.picking_version,
        idempotency_key: prepareKey,
      })
    },
    onSuccess: async () => {
      setActionError(null)
      await queryClient.invalidateQueries({ queryKey: dispatchKeys.preview(orderId) })
    },
    onError: (error: Error) => {
      setActionError(
        isStaleDispatchVersion(error)
          ? "This dispatch changed. Refresh and try again."
          : error.message,
      )
    },
  })

  // Create the preparing document so person + vehicle can be assigned first.
  useEffect(() => {
    if (!canPrepare || autoPrepareStarted.current) return
    autoPrepareStarted.current = true
    prepare.mutate()
    // prepare.mutate is stable enough for a one-shot prepare; guard with ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPrepare])

  const assign = useMutation({
    mutationFn: async () => {
      if (!document) throw new Error("Prepare the dispatch first.")
      if (selectedAssignees.length === 0) {
        throw new Error("Select at least one delivery person.")
      }
      return assignDispatchDelivery({
        target_dispatch: document.id,
        assignees: selectedAssignees,
        expected_version: document.version,
        idempotency_key: nextKey("ds-asn"),
        target_vehicle: vehicle,
      })
    },
    onSuccess: async () => {
      notify.success("Delivery personnel and vehicle assigned.")
      setActionError(null)
      await queryClient.invalidateQueries({ queryKey: dispatchKeys.detail(document?.id ?? "") })
      await queryClient.invalidateQueries({ queryKey: dispatchKeys.preview(orderId) })
    },
    onError: (error: Error) => {
      setActionError(
        isStaleDispatchVersion(error)
          ? "This dispatch changed. Refresh and try again."
          : error.message,
      )
    },
  })

  const confirm = useMutation({
    mutationFn: async () => {
      if (!document) throw new Error("Prepare and assign delivery first.")
      return confirmDispatch({
        target_dispatch: document.id,
        expected_version: document.version,
        idempotency_key: confirmKey,
      })
    },
    onSuccess: (confirmed) => {
      navigate(`/dispatch/${confirmed.id}`, { replace: true })
    },
    onError: (error: Error) => {
      setActionError(
        isStaleDispatchVersion(error)
          ? "This dispatch changed. Refresh and try again."
          : error.message,
      )
      setConfirmOpen(false)
    },
  })

  return (
    <section className="min-w-0">
      <PageHeader
        title={data ? `Dispatch ${data.order_number}` : "Dispatch"}
        description="Dispatch uses the driver, helpers, and vehicle already assigned on the delivery plan. Store Keeper confirms handover — inventory deducts only then."
        action={
          <Button asChild variant="outline">
            <Link to="/dispatch">Back</Link>
          </Button>
        }
      />
      {preview.isLoading || (canPrepare && !data?.dispatch_id && prepare.isPending) ? (
        <LoadingBlock label="Preparing dispatch" />
      ) : null}
      {preview.error ? (
        <p role="alert" className="text-sm text-destructive">
          {preview.error.message}
        </p>
      ) : null}
      {data ? (
        <div className="grid gap-4">
          {cutoverMessage ? (
            <p role="alert" className="text-sm text-destructive">
              {cutoverMessage}
            </p>
          ) : null}
          {data.blockers.filter((blocker) => blocker !== cutoverMessage).length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-destructive">
              {data.blockers
                .filter((blocker) => blocker !== cutoverMessage)
                .map((blocker, index) => (
                  <li key={`${index}-${blocker}`}>{blocker}</li>
                ))}
            </ul>
          ) : null}
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-slate-500">Delivery note</dt>
              <dd>{data.delivery_note_number ?? "None"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Shipment document</dt>
              <dd>
                {data.shipment_number
                  ? `${data.shipment_number} · ${data.shipment_status ?? "draft"} · rev ${data.shipment_revision ?? 1}`
                  : "Full shipment (no short-shipment document)"}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Carton cases to dispatch</dt>
              <dd>{data.total_cases}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Stock consumed</dt>
              <dd>{data.stock_consumed ? "Yes" : "No"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Assigned to</dt>
              <dd>{document?.assigned_to_name ?? "Unassigned"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Helpers</dt>
              <dd>
                {(document?.helpers ?? []).length > 0
                  ? (document?.helpers ?? []).map((helper) => helper.full_name).join(", ")
                  : "None"}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Vehicle</dt>
              <dd>
                {document?.vehicle_name
                  ? `${document.vehicle_name} · ${document.vehicle_registration}`
                  : "Unassigned"}
              </dd>
            </div>
            {canAssign ? (
              <div>
                <dt className="text-slate-500">Shop sales routes</dt>
                <dd>
                  {(shopRoutes.data ?? []).length > 0
                    ? (shopRoutes.data ?? [])
                        .map((route) =>
                          route.weekday
                            ? `${route.name} (${route.weekday})`
                            : route.name,
                        )
                        .join(" · ")
                    : "No sales route on this shop"}
                </dd>
              </div>
            ) : null}
          </dl>
          <ReservationTable rows={data.reservations} />

          {document?.status === "preparing" && !document.stock_consumed && canAssign ? (
            <form
              className="grid gap-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80"
              onSubmit={(event) => {
                event.preventDefault()
                if (selectedAssignees.length === 0 || !vehicle) return
                assign.mutate()
              }}
            >
              {/* Two equal columns so personnel/vehicle labels and selects share one row. */}
              <div className="grid items-start gap-4 sm:grid-cols-2">
                <AssigneeSlotsField
                  slots={assigneeSlots}
                  onChange={setAssigneeSlots}
                  people={assignees.data ?? []}
                  peopleError={assignees.error?.message ?? null}
                  disabled={assign.isPending}
                />
                <label className="grid gap-1 text-sm font-medium">
                  Assign vehicle
                  <select
                    className="h-10 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                    value={vehicle}
                    onChange={(event) => setVehicle(event.target.value)}
                    aria-label="Delivery vehicle"
                    disabled={assign.isPending}
                  >
                    <option value="">Select vehicle</option>
                    {(vehicles.data ?? []).map((row) => {
                      const overweight = vehicleOverweight({
                        loadKg,
                        capacityKg: row.capacity_kg,
                        loadComplete,
                      })
                      const busy = row.in_use && row.id !== document.vehicle_id
                      return (
                        <option key={row.id} value={row.id} disabled={busy || overweight}>
                          {row.display_name} · {row.registration_number}
                          {row.vehicle_type
                            ? ` · ${vehicleTypeLabel[row.vehicle_type] ?? row.vehicle_type}`
                            : ""}
                          {row.capacity_kg != null ? ` · ${row.capacity_kg} kg` : ""}
                          {row.capacity_cases != null ? ` · ${row.capacity_cases} cases` : ""}
                          {busy ? " (in use)" : ""}
                          {overweight ? " (overweight)" : ""}
                        </option>
                      )
                    })}
                  </select>
                  {/* Hint under the select so it does not push the control out of alignment. */}
                  <span className="text-xs font-normal leading-snug text-muted-foreground">
                    Load {loadWeightLabel(loadWeight.data)}. Prefer a vehicle whose kg capacity
                    covers the load. Vehicles already on another delivery are marked in use.
                  </span>
                </label>
              </div>
              {selectedOverweight ? (
                <p role="alert" className="text-sm text-destructive">
                  Selected vehicle capacity is below the order load weight.
                </p>
              ) : null}
              <div>
                <Button
                  type="submit"
                  variant="outline"
                  disabled={
                    assign.isPending ||
                    selectedAssignees.length === 0 ||
                    vehicle === "" ||
                    selectedOverweight ||
                    (assignees.data?.length ?? 0) === 0
                  }
                >
                  {assign.isPending ? "Assigning" : "Assign"}
                </Button>
              </div>
            </form>
          ) : null}

          {document?.status === "preparing" && !assignmentReady && canManage && !canAssign ? (
            <p role="status" className="text-sm text-slate-600">
              Waiting for the delivery plan to have a driver and vehicle before you can confirm
              dispatch.
            </p>
          ) : null}
          {document?.status === "preparing" && !assignmentReady && canAssign ? (
            <p role="status" className="text-sm text-slate-600">
              Assign delivery personnel and a vehicle. Store Keeper confirms handover after that.
            </p>
          ) : null}
          {document?.status === "preparing" && assignmentReady && canAssign && !canManage ? (
            <p role="status" className="text-sm text-emerald-700">
              Assignment saved. Store Keeper can confirm dispatch handover.
            </p>
          ) : null}

          {actionError ? (
            <p role="alert" className="text-sm text-destructive">
              {actionError}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {canConfirm ? (
              <Button type="button" onClick={() => setConfirmOpen(true)}>
                Confirm dispatch
              </Button>
            ) : null}
            {data.delivery_note_id ? (
              <Button asChild variant="outline">
                <Link to={`/deliveries/${data.delivery_note_id}`}>Open delivery note</Link>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <AppModal
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm dispatch"
        description="This deducts the approved shipped carton cases from inventory exactly once. Retrying a timeout is safe."
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => confirm.mutate()}
              disabled={confirm.isPending || !assignmentReady}
            >
              {confirm.isPending ? "Confirming" : `Dispatch ${data?.total_cases ?? 0} cases`}
            </Button>
          </>
        }
      />
    </section>
  )
}

function ReservationTable({
  rows,
}: {
  rows: {
    id: string
    sku: string
    product_name: string
    zone_code: string
    zone_name?: string | null
    crate_code: string
    crate_name?: string | null
    godown_code?: string | null
    godown_name?: string | null
    manufacturer_lot_code: string | null
    expiry_date: string | null
    reserved_cases: number
    picked_cases: number
  }[]
}) {
  if (rows.length === 0) {
    return <p className="text-sm text-slate-600">No reserved carton cases.</p>
  }
  return (
    <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200/80">
      <table className="w-min min-w-full text-left text-sm">
        <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-3 font-medium">Product</th>
            <th className="px-4 py-3 font-medium">Location</th>
            <th className="px-4 py-3 font-medium">Lot</th>
            <th className="px-4 py-3 font-medium">Reserved</th>
            <th className="px-4 py-3 font-medium">Picked</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-slate-100 last:border-0">
              <td className="px-4 py-3">
                {row.sku} · {row.product_name}
              </td>
              <td className="px-4 py-3">
                {formatStorageLocationCode(row)}
              </td>
              <td className="px-4 py-3">
                {row.manufacturer_lot_code ?? "—"}
                {row.expiry_date ? ` · ${row.expiry_date}` : ""}
              </td>
              <td className="px-4 py-3">{row.reserved_cases}</td>
              <td className="px-4 py-3">{row.picked_cases}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
