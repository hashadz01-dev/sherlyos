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
  acknowledgeDriverCopy,
  assignDispatchDelivery,
  cancelDispatch,
  confirmDispatch,
  confirmStockOnboarded,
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
import { invoiceNavPermissions } from "@/lib/invoices/rules"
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
  driverHandoverStep,
  driverHandoverStepLabel,
  dispatchDetailBackLink,
  dispatchEventLabel,
  dispatchStatusLabel,
  dispatchStatusTone,
  isStaleDispatchVersion,
  partialDeliveryQuantityError,
} from "@/lib/dispatch/rules"
import { formatStorageLocationCode } from "@/lib/warehouse/labels"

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
  const [storePhoto, setStorePhoto] = useState<File | null>(null)
  const [signatureFile, setSignatureFile] = useState<File | null>(null)
  const [podGeo, setPodGeo] = useState<PodGeoTag | null>(null)
  const [failReason, setFailReason] = useState("")
  const [partialReason, setPartialReason] = useState("")
  const [partialQty, setPartialQty] = useState<Record<string, string>>({})
  const [partialError, setPartialError] = useState<string | null>(null)
  // Bumped when quantities change after signing, so the owner signs the final figures.
  const [partialSealRevision, setPartialSealRevision] = useState(0)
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
    // Any role that can open this dispatch needs the kilograms, not only assigners.
    enabled: Boolean(request?.order_id),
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
  const acknowledgeCopy = useMutation({
    mutationFn: () =>
      acknowledgeDriverCopy({
        target_dispatch: dispatchId,
        expected_version: request?.version ?? 1,
        idempotency_key: nextKey("ds-ack-copy"),
      }),
    onSuccess: onActionSuccess,
    onError,
  })
  const onboard = useMutation({
    mutationFn: () =>
      confirmStockOnboarded({
        target_dispatch: dispatchId,
        expected_version: request?.version ?? 1,
        idempotency_key: nextKey("ds-onboard"),
      }),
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
  /** Drop captured proof so it never carries over between delivery forms. */
  function resetPod() {
    setStorePhoto(null)
    setSignatureFile(null)
    setPodGeo(null)
  }

  /**
   * Upload both proofs before the outcome RPC so it can require verified assets.
   * Shared by full and partial delivery.
   */
  async function uploadPod() {
    if (!storePhoto || !signatureFile || !podGeo) {
      throw new Error("Store photo, geo tag, and shop-owner signature are required.")
    }
    const photoAssetId = await uploadDispatchPodAsset(dispatchId, "store_photo", storePhoto)
    const signatureAssetId = await uploadDispatchPodAsset(
      dispatchId,
      "signature",
      signatureFile,
    )
    return {
      recipient_name: recipientName,
      pod_photo_asset: photoAssetId,
      pod_signature_asset: signatureAssetId,
      p_latitude: podGeo.latitude,
      p_longitude: podGeo.longitude,
      p_captured_at: podGeo.capturedAt,
      p_geo_accuracy_m: podGeo.accuracyM,
    }
  }

  const podReady = recipientName.trim() !== "" && Boolean(storePhoto && podGeo && signatureFile)

  const acknowledge = useMutation({
    mutationFn: async () =>
      acknowledgeDispatchDelivery({
        target_dispatch: dispatchId,
        // Notes are no longer collected; the RPC still expects the argument.
        acknowledgement_notes: null,
        proof_reference: null,
        expected_version: request?.version ?? 1,
        idempotency_key: nextKey("ds-pod"),
        ...(await uploadPod()),
      }),
    onSuccess: onActionSuccess,
    onError,
    onSettled: () => {
      setAckOpen(false)
      resetPod()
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
  const partialQtyError = partialDeliveryQuantityError(request?.delivery_lines ?? [], partialQty)

  function closePartial() {
    setPartialOpen(false)
    setPartialError(null)
    resetPod()
  }

  const partial = useMutation({
    mutationFn: async () => {
      setPartialError(null)
      if (partialQtyError) throw new Error(partialQtyError)
      return recordPartialDispatchDelivery({
        target_dispatch: dispatchId,
        exception_reason: partialReason,
        expected_version: request?.version ?? 1,
        idempotency_key: nextKey("ds-part"),
        delivered_lines: (request?.delivery_lines ?? []).map((line) => ({
          order_line_id: line.order_line_id,
          delivered_cases: Number(partialQty[line.order_line_id] ?? "0"),
        })),
        ...(await uploadPod()),
      })
    },
    onSuccess: async () => {
      closePartial()
      await onActionSuccess()
    },
    // Keep the form open on failure so the captured proof survives a retry.
    onError: (error: Error) => {
      setPartialError(
        isStaleDispatchVersion(error)
          ? "This dispatch changed. Refresh and try again."
          : error.message,
      )
    },
  })

  /** Recipient, geo-tagged photo, and signature inputs used by both delivery forms. */
  function podFields(busy: boolean, sealRevision = 0) {
    return (
      <>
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
          disabled={busy}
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
          onGeoChange={(geo) => {
            // A new geo stamp remounts the pad, so drop any earlier signature with it.
            if (geo?.capturedAt !== podGeo?.capturedAt) setSignatureFile(null)
            setPodGeo(geo)
          }}
        />
        <DocSealPad
          // Remount when the geo-tagged photo changes so Save state resets.
          key={`${podGeo ? podGeo.capturedAt : "awaiting-geo-photo"}-${sealRevision}`}
          // Signature only after the combined geo-tagged photo is ready.
          disabled={busy || !storePhoto || !podGeo}
          onSignatureChange={setSignatureFile}
        />
      </>
    )
  }

  const pending =
    confirm.isPending ||
    cancel.isPending ||
    assign.isPending ||
    acknowledgeCopy.isPending ||
    onboard.isPending ||
    start.isPending ||
    acknowledge.isPending ||
    fail.isPending ||
    partial.isPending

  return (
    <section className="min-w-0">
      <PageHeader
        title={request ? request.request_number : "Dispatch"}
        description="Crew and vehicle come from the delivery plan. Store Keeper confirms handover. Stock consumes exactly once. Delivery acknowledgement does not change inventory."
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
          loadWeightLoading={loadWeight.isLoading}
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
          onAcknowledgeCopy={() => acknowledgeCopy.mutate()}
          onOnboard={() => onboard.mutate()}
          onStart={() => start.mutate()}
          onAck={() => {
            setActionError(null)
            resetPod()
            setAckOpen(true)
          }}
          onFail={() => setFailOpen(true)}
          onPartial={() => {
            const seed: Record<string, string> = {}
            for (const line of request.delivery_lines ?? []) {
              seed[line.order_line_id] = String(line.delivered_cases ?? 0)
            }
            setPartialQty(seed)
            setActionError(null)
            setPartialError(null)
            resetPod()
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
        description="Allowed only before stock is consumed. The delivery note stays ready for a new dispatch."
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
          if (!open) resetPod()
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
              disabled={acknowledge.isPending || !podReady}
            >
              {acknowledge.isPending ? "Saving" : "Acknowledge delivery"}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          {podFields(acknowledge.isPending)}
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
        onOpenChange={(open) => {
          if (open) setPartialOpen(true)
          else if (!partial.isPending) closePartial()
        }}
        title="Record partial delivery"
        description="Enter the delivered cases, take one geo-tagged store photo, then collect the shop owner’s signature. Undelivered cases stay deducted. This does not create a credit note or restore stock."
        contentClassName="max-h-[90vh] overflow-y-auto sm:max-w-lg"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={closePartial}
              disabled={partial.isPending}
            >
              Back
            </Button>
            <Button
              type="button"
              onClick={() => partial.mutate()}
              disabled={
                partial.isPending ||
                partialReason.trim() === "" ||
                partialQtyError !== null ||
                !podReady
              }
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
                disabled={partial.isPending}
                onChange={(event) => {
                  const value = event.target.value
                  setPartialQty((current) => ({
                    ...current,
                    [line.order_line_id]: value,
                  }))
                  // The signature covers these quantities; changing them needs a fresh one.
                  if (signatureFile) {
                    setSignatureFile(null)
                    setPartialSealRevision((revision) => revision + 1)
                  }
                }}
                aria-label={`Delivered cases for ${line.sku}`}
              />
            </label>
          ))}
          {partialQtyError ? (
            <p className="text-xs text-slate-600" aria-live="polite">
              {partialQtyError}
            </p>
          ) : null}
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
          <div className="grid gap-4 border-t border-slate-200 pt-4">
            {podFields(partial.isPending, partialSealRevision)}
          </div>
          {partialError ? (
            <p role="alert" className="text-sm text-destructive">
              {partialError}
            </p>
          ) : null}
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
  loadWeightLoading,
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
  onAcknowledgeCopy,
  onOnboard,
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
  loadWeightLoading: boolean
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
  onAcknowledgeCopy: () => void
  onOnboard: () => void
  onStart: () => void
  onAck: () => void
  onFail: () => void
  onPartial: () => void
}) {
  const { can } = useAccess()
  // Same gate as /orders/:orderId — warehouse roles must not land on No Access.
  const canOpenOrder =
    can("orders.capture") || can("orders.verify") || can("operations.monitor")
  const canOpenInvoice = invoiceNavPermissions.some((permission) => can(permission))
  const canPrepareInvoice = can("invoice_notes.prepare")
  // Proof stays on the existing photo/signature path, after Start delivery.
  const deliveryReady = request.stock_consumed && request.status === "in_transit"
  const handoverStep = driverHandoverStep({
    status: request.status,
    driverCopySentAt: request.driver_copy_sent_at,
    driverCopyAcknowledgedAt: request.driver_copy_acknowledged_at,
    stockOnboardedAt: request.stock_onboarded_at,
  })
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
    driverCopyAcknowledgedAt: request.driver_copy_acknowledged_at,
    stockOnboardedAt: request.stock_onboarded_at,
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
          <dt className="text-slate-500">Invoice note</dt>
          <dd>
            {request.invoice_note_id && canOpenInvoice ? (
              <Link className="underline" to={`/invoices/${request.invoice_note_id}`}>
                {request.invoice_note_number ?? "Open invoice note"}
                {request.invoice_note_status ? ` (${request.invoice_note_status})` : ""}
              </Link>
            ) : request.invoice_note_id ? (
              request.invoice_note_number ?? "Prepared"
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
          <dd className="break-words leading-snug">
            {loadWeightLoading ? "Loading…" : loadWeightLabel(loadWeight)}
          </dd>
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
          <dt className="text-slate-500">Helpers</dt>
          <dd>
            {(request.helpers ?? []).length > 0
              ? (request.helpers ?? []).map((helper) => helper.full_name).join(", ")
              : "None"}
          </dd>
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
          { label: "Invoice copy sent to driver", at: request.driver_copy_sent_at ?? null },
          { label: "Driver acknowledged invoice copy", at: request.driver_copy_acknowledged_at ?? null },
          { label: "Stock onboarded into the vehicle", at: request.stock_onboarded_at ?? null },
          { label: "In transit", at: request.in_transit_at },
          { label: "Shop delivery time", at: request.delivered_at },
          { label: "POD acknowledged", at: request.acknowledged_at },
          { label: "POD photo captured", at: request.pod_captured_at },
        ]}
      />

      {request.driver_copy ? (
        <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
          <h2 className="text-base font-semibold">Driver invoice copy</h2>
          <p className="mt-1 text-sm text-slate-600">
            {request.driver_copy.note_number} · {request.driver_copy.shop_name ?? "Shop"}
            {request.driver_copy.shop_address ? ` · ${request.driver_copy.shop_address}` : ""}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Cases only. Prices and GST stay off this copy. This is not a tax invoice.
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-min min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Product</th>
                  <th className="px-3 py-2 font-medium">Cases</th>
                  <th className="px-3 py-2 font-medium">Billing units</th>
                </tr>
              </thead>
              <tbody>
                {request.driver_copy.lines.map((line) => (
                  <tr key={`${line.product_sku}-${line.product_name}`} className="border-b border-slate-100 last:border-0">
                    <td className="px-3 py-2">
                      {line.product_sku} · {line.product_name}
                    </td>
                    <td className="px-3 py-2">{line.shipped_cases}</td>
                    <td className="px-3 py-2">
                      {String(line.billed_quantity)} {line.billing_unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {canExecute && handoverStep === "waiting_send" ? (
        <p role="status" className="text-sm text-slate-600">
          Waiting for the Store Keeper to send the invoice copy. Delivery stays blocked until you acknowledge it and confirm stock onboarded.
        </p>
      ) : null}
      {canPrepareInvoice && request.status === "dispatched" && !request.invoice_note_id ? (
        <p role="status" className="text-sm text-slate-600">
          Prepare the invoice note, then send the driver copy. The driver cannot start until that copy is acknowledged and stock is onboarded.
        </p>
      ) : null}
      {canPrepareInvoice &&
      request.status === "dispatched" &&
      request.invoice_note_id &&
      !request.driver_copy_sent_at ? (
        <p role="status" className="text-sm text-slate-600">
          Open the invoice note and send the driver copy before the driver starts delivery.
        </p>
      ) : null}
      {driverHandoverStepLabel(handoverStep) && request.status === "dispatched" ? (
        <p role="status" className="text-sm text-slate-600">
          Next step: {driverHandoverStepLabel(handoverStep)}.
        </p>
      ) : null}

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
          Waiting for the delivery plan to have a driver and vehicle before confirm.
        </p>
      ) : null}
      {canAssignNow && !canConfirm ? (
        <p role="status" className="text-sm text-slate-600">
          Assign delivery personnel and a vehicle. Store Keeper confirms handover after that.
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
        {canExecute && handoverStep === "acknowledge" ? (
          <Button type="button" onClick={onAcknowledgeCopy} disabled={pending}>
            {pending ? "Updating" : "Acknowledge invoice copy"}
          </Button>
        ) : null}
        {canExecute && handoverStep === "onboard" ? (
          <Button type="button" onClick={onOnboard} disabled={pending}>
            {pending ? "Updating" : "Stock onboarded into the vehicle"}
          </Button>
        ) : null}
        {startReady ? (
          <Button type="button" onClick={onStart} disabled={pending}>
            {pending ? "Updating" : "Start delivery"}
          </Button>
        ) : null}
        {canPrepareInvoice && request.stock_consumed && !request.invoice_note_id ? (
          <Button asChild variant="outline">
            <Link to="/invoices">Prepare invoice note</Link>
          </Button>
        ) : null}
        {canOpenInvoice &&
        request.invoice_note_id &&
        request.status === "dispatched" &&
        !request.driver_copy_sent_at ? (
          <Button asChild>
            <Link to={`/invoices/${request.invoice_note_id}`}>Send to driver</Link>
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
                      {formatStorageLocationCode(row)}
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
