import { useEffect, useState } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { OperationalTimestamps } from "@/components/shared/OperationalTimestamps"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  acknowledgeDispatchDelivery,
  assignDispatchDelivery,
  cancelDispatch,
  confirmDispatch,
  dispatchKeys,
  getDispatchRequest,
  listAssignableVehicles,
  listDispatchAssignees,
  listShopRouteLabels,
  recordPartialDispatchDelivery,
  reportDispatchDeliveryException,
  startDispatchDelivery,
  uploadDispatchPodAsset,
  type AssignableVehicle,
  type DispatchDetail,
  type ShopRouteLabel,
} from "@/lib/dispatch/api"
import {
  AssigneeSlotsField,
  slotsFromDispatch,
} from "@/features/dispatch/AssigneeSlotsField"
import { DeliveryReturnPanel } from "@/features/dispatch/DeliveryReturnPanel"
import { DocSealPad } from "@/features/dispatch/DocSealPad"
import {
  StorePhotoCapture,
  type PodGeoTag,
} from "@/features/dispatch/StorePhotoCapture"
import { getOrderLoadWeight } from "@/lib/orders/api"
import {
  loadWeightLabel,
  vehicleOverweight,
  type LoadWeightSummary,
} from "@/lib/products/weight"
import {
  canAssignDeliveryBeforeConfirm,
  canStartDelivery,
  deliveryReturnStatusLabel,
  dispatchDetailBackLink,
  dispatchEventLabel,
  dispatchStatusLabel,
  dispatchStatusTone,
  isStaleDispatchVersion,
} from "@/lib/dispatch/rules"

function nextKey(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

export function DispatchDetailPage() {
  const { dispatchId = "" } = useParams()
  const queryClient = useQueryClient()
  const { can } = useAccess()
  const backLink = dispatchDetailBackLink({
    canConfirmDispatch: can("dispatch.confirm"),
    canExecuteDelivery: can("deliveries.execute"),
  })
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [ackOpen, setAckOpen] = useState(false)
  const [failOpen, setFailOpen] = useState(false)
  const [partialOpen, setPartialOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState("")
  const [recipientName, setRecipientName] = useState("")
  const [ackNotes, setAckNotes] = useState("")
  const [storePhoto, setStorePhoto] = useState<File | null>(null)
  const [signatureFile, setSignatureFile] = useState<File | null>(null)
  const [podGeo, setPodGeo] = useState<PodGeoTag | null>(null)
  const [failReason, setFailReason] = useState("")
  const [partialReason, setPartialReason] = useState("")
  const [partialQty, setPartialQty] = useState<Record<string, string>>({})
  const [assigneeSlots, setAssigneeSlots] = useState<string[]>([""])
  const [vehicle, setVehicle] = useState("")
  const [actionError, setActionError] = useState<string | null>(null)
  const selectedAssignees = assigneeSlots.filter((id) => id !== "")

  const detail = useQuery({
    queryKey: dispatchKeys.detail(dispatchId),
    queryFn: () => getDispatchRequest(dispatchId),
    enabled: dispatchId !== "",
  })
  const request = detail.data
  useDocumentTitle(request ? request.request_number : "Dispatch")

  // Prefill crew slots when opening a preparing dispatch that already has assignees.
  useEffect(() => {
    if (!request) return
    if (request.assigned_to || (request.active_assignees?.length ?? 0) > 0) {
      setAssigneeSlots(slotsFromDispatch(request))
    }
    if (request.vehicle_id) setVehicle(request.vehicle_id)
  }, [request?.id, request?.version, request?.assigned_to, request?.vehicle_id])

  const assignees = useQuery({
    queryKey: dispatchKeys.assignees(request?.branch_id ?? ""),
    queryFn: () => listDispatchAssignees(request?.branch_id ?? ""),
    enabled: Boolean(request?.branch_id) && can("deliveries.assign"),
  })
  const vehicles = useQuery({
    queryKey: dispatchKeys.vehicles(request?.branch_id ?? ""),
    queryFn: () => listAssignableVehicles(request?.branch_id ?? ""),
    enabled: Boolean(request?.branch_id) && can("deliveries.assign"),
  })
  const loadWeight = useQuery({
    queryKey: ["order-load-weight", request?.order_id ?? ""],
    queryFn: () => getOrderLoadWeight(request!.order_id),
    enabled: Boolean(request?.order_id) && can("deliveries.assign"),
  })
  const shopRoutes = useQuery({
    queryKey: dispatchKeys.shopRoutes(request?.shop_id ?? ""),
    queryFn: () => listShopRouteLabels(request!.shop_id),
    enabled: Boolean(request?.shop_id) && can("deliveries.assign"),
  })

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: dispatchKeys.detail(dispatchId) })
    await queryClient.invalidateQueries({ queryKey: ["dispatch-queue"] })
    await queryClient.invalidateQueries({ queryKey: dispatchKeys.assigned })
    await queryClient.invalidateQueries({
      queryKey: dispatchKeys.vehicles(request?.branch_id ?? ""),
    })
  }

  function onError(error: Error) {
    setActionError(
      isStaleDispatchVersion(error)
        ? "This dispatch changed. Refresh and try again."
        : error.message,
    )
  }

  async function onActionSuccess() {
    setActionError(null)
    await refresh()
  }

  const [confirmKey] = useState(() => nextKey("ds-cfm"))
  const confirm = useMutation({
    mutationFn: () =>
      confirmDispatch({
        target_dispatch: dispatchId,
        expected_version: request?.version ?? 1,
        idempotency_key: confirmKey,
      }),
    onSuccess: onActionSuccess,
    onError,
    onSettled: () => setConfirmOpen(false),
  })
  const cancel = useMutation({
    mutationFn: () =>
      cancelDispatch({
        target_dispatch: dispatchId,
        expected_version: request?.version ?? 1,
        cancel_reason: cancelReason,
        idempotency_key: nextKey("ds-can"),
      }),
    onSuccess: onActionSuccess,
    onError,
    onSettled: () => setCancelOpen(false),
  })
  const assign = useMutation({
    mutationFn: () => {
      if (selectedAssignees.length === 0) {
        throw new Error("Select at least one delivery person.")
      }
      return assignDispatchDelivery({
        target_dispatch: dispatchId,
        assignees: selectedAssignees,
        target_vehicle: vehicle,
        expected_version: request?.version ?? 1,
        idempotency_key: nextKey("ds-asg"),
      })
    },
    onSuccess: onActionSuccess,
    onError,
  })
  const start = useMutation({
    mutationFn: () =>
      startDispatchDelivery({
        target_dispatch: dispatchId,
        expected_version: request?.version ?? 1,
        idempotency_key: nextKey("ds-go"),
      }),
    onSuccess: onActionSuccess,
    onError,
  })
  const acknowledge = useMutation({
    mutationFn: async () => {
      if (!storePhoto || !signatureFile || !podGeo) {
        throw new Error("Store photo, geo tag, and shop-owner signature are required.")
      }
      // Upload both proofs before acknowledge so the RPC can require verified assets.
      const photoAssetId = await uploadDispatchPodAsset(dispatchId, "store_photo", storePhoto)
      const signatureAssetId = await uploadDispatchPodAsset(
        dispatchId,
        "signature",
        signatureFile,
      )
      return acknowledgeDispatchDelivery({
        target_dispatch: dispatchId,
        recipient_name: recipientName,
        acknowledgement_notes: ackNotes.trim() === "" ? null : ackNotes.trim(),
        proof_reference: null,
        expected_version: request?.version ?? 1,
        idempotency_key: nextKey("ds-pod"),
        pod_photo_asset: photoAssetId,
        pod_signature_asset: signatureAssetId,
        p_latitude: podGeo.latitude,
        p_longitude: podGeo.longitude,
        p_captured_at: podGeo.capturedAt,
        p_geo_accuracy_m: podGeo.accuracyM,
      })
    },
    onSuccess: onActionSuccess,
    onError,
    onSettled: () => {
      setAckOpen(false)
      setStorePhoto(null)
      setSignatureFile(null)
      setPodGeo(null)
    },
  })
  const fail = useMutation({
    mutationFn: () =>
      reportDispatchDeliveryException({
        target_dispatch: dispatchId,
        exception_reason: failReason,
        expected_version: request?.version ?? 1,
        idempotency_key: nextKey("ds-fail"),
      }),
    onSuccess: onActionSuccess,
    onError,
    onSettled: () => setFailOpen(false),
  })
  const partial = useMutation({
    mutationFn: () =>
      recordPartialDispatchDelivery({
        target_dispatch: dispatchId,
        exception_reason: partialReason,
        expected_version: request?.version ?? 1,
        idempotency_key: nextKey("ds-part"),
        delivered_lines: (request?.delivery_lines ?? []).map((line) => ({
          order_line_id: line.order_line_id,
          delivered_cases: Number(partialQty[line.order_line_id] ?? "0"),
        })),
      }),
    onSuccess: onActionSuccess,
    onError,
    onSettled: () => setPartialOpen(false),
  })

  const pending =
    confirm.isPending ||
    cancel.isPending ||
    assign.isPending ||
    start.isPending ||
    acknowledge.isPending ||
    fail.isPending ||
    partial.isPending

  return (
    <section className="min-w-0">
      <PageHeader
        title={request ? request.request_number : "Dispatch"}
        description="Office Manager assigns crew and vehicle; Godown Manager confirms handover. Stock consumes exactly once. Delivery acknowledgement does not change inventory."
        action={
          <Button asChild variant="outline">
            <Link to={backLink.to}>{backLink.label}</Link>
          </Button>
        }
      />
      {detail.isLoading ? <LoadingBlock label="Loading dispatch" /> : null}
      {detail.error ? (
        <p role="alert" className="text-sm text-destructive">
          {detail.error.message}
        </p>
      ) : null}
      {request ? (
        <DispatchBody
          request={request}
          canConfirm={can("dispatch.confirm")}
          canAssign={can("deliveries.assign")}
          canExecute={can("deliveries.execute")}
          canException={can("dispatch.exception") || can("deliveries.execute")}
          assignees={assignees.data ?? []}
          assigneesError={assignees.error?.message ?? null}
          vehicles={vehicles.data ?? []}
          loadWeight={loadWeight.data ?? null}
          shopRoutes={shopRoutes.data ?? []}
          assigneeSlots={assigneeSlots}
          vehicle={vehicle}
          setAssigneeSlots={setAssigneeSlots}
          setVehicle={setVehicle}
          actionError={actionError}
          pending={pending}
          onConfirm={() => setConfirmOpen(true)}
          onCancel={() => setCancelOpen(true)}
          onAssign={() => assign.mutate()}
          onStart={() => start.mutate()}
          onAck={() => {
            setActionError(null)
            setAckOpen(true)
          }}
          onFail={() => setFailOpen(true)}
          onPartial={() => {
            const seed: Record<string, string> = {}
            for (const line of request.delivery_lines ?? []) {
              seed[line.order_line_id] = String(line.delivered_cases ?? 0)
            }
            setPartialQty(seed)
            setPartialOpen(true)
          }}
        />
      ) : null}

      <AppModal
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm dispatch"
        description="This deducts the reserved carton cases from inventory exactly once."
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>
              Back
            </Button>
            <Button type="button" onClick={() => confirm.mutate()} disabled={confirm.isPending}>
              {confirm.isPending ? "Confirming" : `Dispatch ${request?.total_cases ?? 0} cases`}
            </Button>
          </>
        }
      />
      <AppModal
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel dispatch"
        description="Allowed only before stock is consumed. Packing stays ready for a new dispatch."
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
              Back
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => cancel.mutate()}
              disabled={cancel.isPending || cancelReason.trim() === ""}
            >
              {cancel.isPending ? "Cancelling" : "Cancel dispatch"}
            </Button>
          </>
        }
      >
        <label className="grid gap-1 text-sm font-medium">
          Reason
          <textarea
            className="min-h-20 rounded-lg border border-input px-3 py-2 text-sm font-normal"
            value={cancelReason}
            onChange={(event) => setCancelReason(event.target.value)}
            maxLength={500}
            aria-label="Cancellation reason"
          />
        </label>
      </AppModal>
      <AppModal
        open={ackOpen}
        onOpenChange={(open) => {
          setAckOpen(open)
          if (!open) {
            setStorePhoto(null)
            setSignatureFile(null)
            setPodGeo(null)
          }
        }}
        title="Record proof of delivery"
        description="Take one geo-tagged store photo, then collect the shop owner’s signature. Inventory is not changed."
        contentClassName="max-h-[90vh] overflow-y-auto sm:max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setAckOpen(false)}>
              Back
            </Button>
            <Button
              type="button"
              onClick={() => acknowledge.mutate()}
              disabled={
                acknowledge.isPending ||
                recipientName.trim() === "" ||
                !storePhoto ||
                !podGeo ||
                !signatureFile
              }
            >
              {acknowledge.isPending ? "Saving" : "Acknowledge delivery"}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <label className="grid gap-1 text-sm font-medium">
            Recipient name
            <input
              className="h-10 rounded-lg border border-input px-2.5 text-sm font-normal"
              value={recipientName}
              onChange={(event) => setRecipientName(event.target.value)}
              maxLength={120}
              aria-label="Recipient name"
            />
          </label>
          <StorePhotoCapture
            disabled={acknowledge.isPending}
            photo={storePhoto}
            geo={podGeo}
            onPhotoChange={(file) => {
              setStorePhoto(file)
              // Retake clears the signed seal until a new geo-tagged photo is ready.
              if (!file) {
                setSignatureFile(null)
                setPodGeo(null)
              }
            }}
            onGeoChange={setPodGeo}
          />
          <DocSealPad
            // Remount when the geo-tagged photo changes so Save state resets.
            key={podGeo ? podGeo.capturedAt : "awaiting-geo-photo"}
            // Signature only after the combined geo-tagged photo is ready.
            disabled={acknowledge.isPending || !storePhoto || !podGeo}
            onSignatureChange={setSignatureFile}
          />
          <label className="grid gap-1 text-sm font-medium">
            Notes (optional)
            <textarea
              className="min-h-20 rounded-lg border border-input px-3 py-2 text-sm font-normal"
              value={ackNotes}
              onChange={(event) => setAckNotes(event.target.value)}
              maxLength={500}
              aria-label="Acknowledgement notes"
            />
          </label>
        </div>
      </AppModal>
      <AppModal
        open={failOpen}
        onOpenChange={setFailOpen}
        title="Report failed delivery"
        description="Inventory stays deducted. Physical return needs a later receiving workflow."
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setFailOpen(false)}>
              Back
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => fail.mutate()}
              disabled={fail.isPending || failReason.trim() === ""}
            >
              {fail.isPending ? "Saving" : "Record exception"}
            </Button>
          </>
        }
      >
        <label className="grid gap-1 text-sm font-medium">
          Reason
          <textarea
            className="min-h-20 rounded-lg border border-input px-3 py-2 text-sm font-normal"
            value={failReason}
            onChange={(event) => setFailReason(event.target.value)}
            maxLength={500}
            aria-label="Failed delivery reason"
          />
        </label>
      </AppModal>
      <AppModal
        open={partialOpen}
        onOpenChange={setPartialOpen}
        title="Record partial delivery"
        description="Undelivered cases stay deducted. This does not create a credit note or restore stock."
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setPartialOpen(false)}>
              Back
            </Button>
            <Button
              type="button"
              onClick={() => partial.mutate()}
              disabled={partial.isPending || partialReason.trim() === ""}
            >
              {partial.isPending ? "Saving" : "Record partial delivery"}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          {(request?.delivery_lines ?? []).map((line) => (
            <label key={line.order_line_id} className="grid gap-1 text-sm font-medium">
              {line.sku} · delivered of {line.dispatched_cases} dispatched
              <input
                className="h-10 rounded-lg border border-input px-2.5 text-sm font-normal"
                inputMode="numeric"
                value={partialQty[line.order_line_id] ?? "0"}
                onChange={(event) =>
                  setPartialQty((current) => ({
                    ...current,
                    [line.order_line_id]: event.target.value,
                  }))
                }
                aria-label={`Delivered cases for ${line.sku}`}
              />
            </label>
          ))}
          <label className="grid gap-1 text-sm font-medium">
            Reason
            <textarea
              className="min-h-20 rounded-lg border border-input px-3 py-2 text-sm font-normal"
              value={partialReason}
              onChange={(event) => setPartialReason(event.target.value)}
              maxLength={500}
              aria-label="Partial delivery reason"
            />
          </label>
        </div>
      </AppModal>
    </section>
  )
}

function DispatchBody({
  request,
  canConfirm,
  canAssign,
  canExecute,
  canException,
  assignees,
  assigneesError,
  vehicles,
  loadWeight,
  shopRoutes,
  assigneeSlots,
  vehicle,
  setAssigneeSlots,
  setVehicle,
  actionError,
  pending,
  onConfirm,
  onCancel,
  onAssign,
  onStart,
  onAck,
  onFail,
  onPartial,
}: {
  request: DispatchDetail
  canConfirm: boolean
  canAssign: boolean
  canExecute: boolean
  canException: boolean
  assignees: { id: string; full_name: string }[]
  assigneesError: string | null
  vehicles: AssignableVehicle[]
  loadWeight: LoadWeightSummary | null
  shopRoutes: ShopRouteLabel[]
  assigneeSlots: string[]
  vehicle: string
  setAssigneeSlots: (value: string[]) => void
  setVehicle: (value: string) => void
  actionError: string | null
  pending: boolean
  onConfirm: () => void
  onCancel: () => void
  onAssign: () => void
  onStart: () => void
  onAck: () => void
  onFail: () => void
  onPartial: () => void
}) {
  const { can } = useAccess()
  // Same gate as /orders/:orderId — warehouse roles must not land on No Access.
  const canOpenOrder =
    can("orders.capture") || can("orders.verify") || can("operations.monitor")
  const deliveryReady = request.stock_consumed && ["dispatched", "in_transit"].includes(request.status)
  const canAssignNow =
    canAssign && canAssignDeliveryBeforeConfirm(request.status, request.stock_consumed)
  const assignmentReady = Boolean(request.assigned_to && request.vehicle_id)
  const canConfirmNow =
    canConfirm && request.status === "preparing" && !request.stock_consumed && assignmentReady
  const selectedAssignees = assigneeSlots.filter((id) => id !== "")
  const startReady = canExecute && canStartDelivery({
    status: request.status,
    assignedTo: request.assigned_to,
    vehicleId: request.vehicle_id ?? null,
  })
  const loadKg = loadWeight?.total_weight_kg ?? null
  const loadComplete = loadWeight?.complete === true
  const selectedVehicle = vehicles.find((row) => row.id === vehicle)
  const selectedOverweight = vehicleOverweight({
    loadKg,
    capacityKg: selectedVehicle?.capacity_kg,
    loadComplete,
  })

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge tone={dispatchStatusTone[request.status]}>
          {dispatchStatusLabel[request.status]}
        </StatusBadge>
        <span className="text-sm text-slate-600">
          Stock {request.stock_consumed ? "consumed" : "not consumed"}
        </span>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-slate-500">Order</dt>
          <dd>
            {canOpenOrder ? (
              <Link className="underline" to={`/orders/${request.order_id}`}>
                {request.order_number}
              </Link>
            ) : (
              request.order_number
            )}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Packing</dt>
          <dd>
            <Link className="underline" to={`/picking/${request.picking_request_id}`}>
              {request.picking_request_number}
            </Link>
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Delivery note</dt>
          <dd>
            {request.delivery_note_id ? (
              <Link className="underline" to={`/deliveries/${request.delivery_note_id}`}>
                {request.delivery_note_number} ({request.delivery_note_status})
              </Link>
            ) : (
              "None"
            )}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Shipment document</dt>
          <dd>
            {request.shipment_number
              ? `${request.shipment_number} · ${request.shipment_status ?? ""} · rev ${request.shipment_revision ?? 1}`
              : "Full shipment"}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Carton cases</dt>
          <dd>{request.total_cases}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-slate-500">Containment weight</dt>
          <dd className="break-words leading-snug">{loadWeightLabel(loadWeight)}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Godown dispatch time</dt>
          <dd>
            {request.dispatched_at
              ? new Date(request.dispatched_at).toLocaleString()
              : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Shop delivery time</dt>
          <dd>
            {request.delivered_at
              ? new Date(request.delivered_at).toLocaleString()
              : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Order fulfilment</dt>
          <dd>{request.fulfilment_status ?? "open"}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Assigned to</dt>
          <dd>{request.assigned_to_name ?? "Unassigned"}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Vehicle</dt>
          <dd>
            {request.vehicle_name
              ? `${request.vehicle_name} · ${request.vehicle_registration}`
              : "Unassigned"}
          </dd>
        </div>
        {canAssign ? (
          <div>
            <dt className="text-slate-500">Shop sales routes</dt>
            <dd>
              {shopRoutes.length > 0
                ? shopRoutes
                    .map((route) =>
                      route.weekday ? `${route.name} (${route.weekday})` : route.name,
                    )
                    .join(" · ")
                : "No sales route on this shop"}
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="text-slate-500">Recipient</dt>
          <dd>{request.recipient_name ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-slate-500">POD geo-tagged photo</dt>
          <dd>
            {request.pod_photo_path &&
            request.pod_latitude != null &&
            request.pod_longitude != null
              ? `Captured · ${Number(request.pod_latitude).toFixed(5)}, ${Number(request.pod_longitude).toFixed(5)}`
              : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Shop signature</dt>
          <dd>{request.pod_signature_path ? "Sealed" : "—"}</dd>
        </div>
        {request.delivery_outcome ? (
          <div>
            <dt className="text-slate-500">Delivery outcome</dt>
            <dd>{request.delivery_outcome}</dd>
          </div>
        ) : null}
        {request.physical_return_status || request.return_required ? (
          <div>
            <dt className="text-slate-500">Physical return</dt>
            <dd>
              {request.return_number ? `${request.return_number} · ` : ""}
              {deliveryReturnStatusLabel[request.return_status ?? ""] ??
                deliveryReturnStatusLabel[request.physical_return_status ?? ""] ??
                "Return required (stock not restored)"}
            </dd>
          </div>
        ) : null}
        {request.exception_reason ? (
          <div className="sm:col-span-2">
            <dt className="text-slate-500">Exception</dt>
            <dd>{request.exception_reason}</dd>
          </div>
        ) : null}
      </dl>

      <OperationalTimestamps
        title="Operational timestamps"
        stamps={[
          { label: "Dispatch prepared", at: request.created_at },
          { label: "Crew / vehicle assigned", at: request.assigned_at },
          { label: "Godown dispatch time", at: request.dispatched_at },
          { label: "In transit", at: request.in_transit_at },
          { label: "Shop delivery time", at: request.delivered_at },
          { label: "POD acknowledged", at: request.acknowledged_at },
          { label: "POD photo captured", at: request.pod_captured_at },
        ]}
      />

      {actionError ? (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      ) : null}

      {canConfirm &&
      request.status === "preparing" &&
      !request.stock_consumed &&
      !assignmentReady ? (
        <p role="status" className="text-sm text-slate-600">
          Waiting for Office Manager to assign delivery personnel and a vehicle before confirm.
        </p>
      ) : null}
      {canAssignNow && !canConfirm ? (
        <p role="status" className="text-sm text-slate-600">
          Assign delivery personnel and a vehicle. Godown Manager confirms handover after that.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {canConfirmNow ? (
          <Button type="button" onClick={onConfirm} disabled={pending}>
            Confirm dispatch
          </Button>
        ) : null}
        {canConfirm && request.status === "preparing" ? (
          <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
            Cancel before consumption
          </Button>
        ) : null}
        {startReady ? (
          <Button type="button" onClick={onStart} disabled={pending}>
            {pending ? "Updating" : "Start delivery"}
          </Button>
        ) : null}
        {canExecute && deliveryReady ? (
          <Button type="button" onClick={onAck} disabled={pending}>
            Record proof of delivery
          </Button>
        ) : null}
        {canException && deliveryReady ? (
          <Button type="button" variant="outline" onClick={onFail} disabled={pending}>
            Report failed delivery
          </Button>
        ) : null}
        {canException && deliveryReady ? (
          <Button type="button" variant="outline" onClick={onPartial} disabled={pending}>
            Record partial delivery
          </Button>
        ) : null}
      </div>

      {canAssignNow ? (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (selectedAssignees.length === 0 || vehicle === "") return
            onAssign()
          }}
        >
          {/* Two equal columns so personnel/vehicle labels and selects share one row. */}
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <AssigneeSlotsField
              slots={assigneeSlots}
              onChange={setAssigneeSlots}
              people={assignees}
              peopleError={assigneesError}
              disabled={pending}
            />
            <label className="grid gap-1 text-sm font-medium">
              Assign vehicle
              <select
                className="h-10 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                value={vehicle}
                onChange={(event) => setVehicle(event.target.value)}
                aria-label="Delivery vehicle"
              >
                <option value="">Select vehicle</option>
                {vehicles.map((row) => {
                  const overweight = vehicleOverweight({
                    loadKg,
                    capacityKg: row.capacity_kg,
                    loadComplete,
                  })
                  const busy = row.in_use && row.id !== request.vehicle_id
                  return (
                    <option key={row.id} value={row.id} disabled={busy || overweight}>
                      {row.display_name} · {row.registration_number}
                      {row.capacity_kg != null ? ` · ${row.capacity_kg} kg` : ""}
                      {busy ? " (in use)" : ""}
                      {overweight ? " (overweight)" : ""}
                    </option>
                  )
                })}
              </select>
              {/* Hint under the select so it does not push the control out of alignment. */}
              <span className="text-xs font-normal leading-snug text-muted-foreground">
                Load {loadWeightLabel(loadWeight)}. Prefer capacity that covers the load. In-use and
                overweight vehicles stay disabled.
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
                pending ||
                selectedAssignees.length === 0 ||
                vehicle === "" ||
                selectedOverweight
              }
            >
              Assign
            </Button>
          </div>
        </form>
      ) : null}

      {/* Warehouse hold detail only — hide once stock is consumed (delivery location). */}
      {!request.stock_consumed ? (
        <section>
          <h2 className="mb-2 text-base font-semibold">Reserved carton cases</h2>
          <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200/80">
            <table className="w-min min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Location</th>
                  <th className="px-4 py-3 font-medium">Lot</th>
                  <th className="px-4 py-3 font-medium">Cases</th>
                  <th className="px-4 py-3 font-medium">Hold</th>
                </tr>
              </thead>
              <tbody>
                {request.reservations.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-4 py-3">
                      {row.sku} · {row.product_name}
                    </td>
                    <td className="px-4 py-3">
                      {row.zone_code} / {row.crate_code}
                    </td>
                    <td className="px-4 py-3">
                      {row.manufacturer_lot_code ?? "—"}
                      {row.expiry_date ? ` · ${row.expiry_date}` : ""}
                    </td>
                    <td className="px-4 py-3">{row.reserved_cases}</td>
                    <td className="px-4 py-3">{row.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section>
        <h2 className="mb-2 text-base font-semibold">Delivery quantities</h2>
        {(request.delivery_lines ?? []).length === 0 ? (
          <p className="text-sm text-slate-600">No dispatched lines yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200/80">
            <table className="w-min min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Dispatched</th>
                  <th className="px-4 py-3 font-medium">Delivered</th>
                  <th className="px-4 py-3 font-medium">Undelivered</th>
                </tr>
              </thead>
              <tbody>
                {(request.delivery_lines ?? []).map((line) => (
                  <tr key={line.order_line_id} className="border-b border-slate-100 last:border-0">
                    <td className="px-4 py-3">
                      {line.sku} · {line.product_name}
                    </td>
                    <td className="px-4 py-3">{line.dispatched_cases}</td>
                    <td className="px-4 py-3">{line.delivered_cases ?? "—"}</td>
                    <td className="px-4 py-3">{line.undelivered_cases ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {request.return_required || request.return_id ? (
        <DeliveryReturnPanel dispatchId={request.id} />
      ) : null}

      <section>
        <h2 className="mb-2 text-base font-semibold">Delivery attempts</h2>
        {(request.attempts ?? []).length === 0 ? (
          <p className="text-sm text-slate-600">No delivery attempt recorded yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {(request.attempts ?? []).map((item) => (
              <li key={item.id} className="rounded-lg bg-slate-50 px-3 py-2">
                Attempt {item.attempt_number} · {item.outcome}
                {item.reason ? ` · ${item.reason}` : ""}
                {` · ${new Date(item.attempted_at).toLocaleString()}`}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold">Audit timeline</h2>
        <ol className="space-y-2 text-sm">
          {request.events.map((event) => (
            <li key={event.id} className="rounded-lg bg-slate-50 px-3 py-2">
              <strong>{dispatchEventLabel[event.event_type] ?? event.event_type}</strong>
              <span className="text-slate-500">
                {" "}
                · {new Date(event.created_at).toLocaleString()}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
