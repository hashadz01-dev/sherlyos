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
  prepareDispatch,
  previewDispatch,
} from "@/lib/dispatch/api"
import {
  cutoverBlocksDispatch,
  DISPATCH_ASSIGNEE_EMPTY_MESSAGE,
  isStaleDispatchVersion,
  vehicleTypeLabel,
} from "@/lib/dispatch/rules"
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
  const [assignee, setAssignee] = useState("")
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
    enabled: Boolean(data?.branch_id) && (canAssign || canManage),
  })
  const vehicles = useQuery({
    queryKey: dispatchKeys.vehicles(data?.branch_id ?? ""),
    queryFn: () => listAssignableVehicles(data!.branch_id),
    enabled: Boolean(data?.branch_id) && (canAssign || canManage),
  })

  const document = dispatchDoc.data
  const assignmentReady = Boolean(document?.assigned_to && document?.vehicle_id)
  const canConfirm =
    canManage &&
    data?.eligible === true &&
    !cutoverMessage &&
    document?.status === "preparing" &&
    !document.stock_consumed &&
    assignmentReady

  useEffect(() => {
    if (document?.assigned_to) setAssignee(document.assigned_to)
    if (document?.vehicle_id) setVehicle(document.vehicle_id)
  }, [document?.assigned_to, document?.vehicle_id])

  const prepare = useMutation({
    mutationFn: async () => {
      if (!data?.picking_request_id || data.picking_version == null) {
        throw new Error("Packing handoff is missing.")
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
      return assignDispatchDelivery({
        target_dispatch: document.id,
        assignee,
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
        description="Assign delivery personnel and vehicle first. Inventory is deducted only when Confirm dispatch succeeds."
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
              <dt className="text-slate-500">Packing</dt>
              <dd>{data.picking_request_number ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Delivery note</dt>
              <dd>{data.delivery_note_number ?? "None (paperwork is optional)"}</dd>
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
              <dt className="text-slate-500">Vehicle</dt>
              <dd>
                {document?.vehicle_name
                  ? `${document.vehicle_name} · ${document.vehicle_registration}`
                  : "Unassigned"}
              </dd>
            </div>
          </dl>
          <ReservationTable rows={data.reservations} />

          {document?.status === "preparing" && !document.stock_consumed && (canAssign || canManage) ? (
            <form
              className="flex flex-wrap items-end gap-2 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80"
              onSubmit={(event) => {
                event.preventDefault()
                if (!assignee || !vehicle) return
                assign.mutate()
              }}
            >
              <label className="grid gap-1 text-sm font-medium">
                Assign delivery personnel
                <select
                  className="h-10 min-w-64 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                  value={assignee}
                  onChange={(event) => setAssignee(event.target.value)}
                  aria-label="Delivery assignee"
                  disabled={assign.isPending}
                >
                  <option value="">Select employee</option>
                  {(assignees.data ?? []).map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.full_name}
                    </option>
                  ))}
                </select>
                {assignees.error ? (
                  <span className="text-xs font-normal text-destructive">
                    {assignees.error.message}
                  </span>
                ) : null}
                {!assignees.error && (assignees.data?.length ?? 0) === 0 ? (
                  <span className="text-xs font-normal text-muted-foreground">
                    {DISPATCH_ASSIGNEE_EMPTY_MESSAGE}
                  </span>
                ) : null}
              </label>
              <label className="grid gap-1 text-sm font-medium">
                Assign vehicle
                <span className="text-xs font-normal text-muted-foreground">
                  Shared fleet. Vehicles already on another delivery are marked in use.
                </span>
                <select
                  className="h-10 min-w-64 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                  value={vehicle}
                  onChange={(event) => setVehicle(event.target.value)}
                  aria-label="Delivery vehicle"
                  disabled={assign.isPending}
                >
                  <option value="">Select vehicle</option>
                  {(vehicles.data ?? []).map((row) => (
                    <option
                      key={row.id}
                      value={row.id}
                      disabled={row.in_use && row.id !== document.vehicle_id}
                    >
                      {row.display_name} · {row.registration_number}
                      {row.vehicle_type ? ` · ${vehicleTypeLabel[row.vehicle_type] ?? row.vehicle_type}` : ""}
                      {row.in_use && row.id !== document.vehicle_id ? " (in use)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                type="submit"
                variant="outline"
                disabled={
                  assign.isPending ||
                  assignee === "" ||
                  vehicle === "" ||
                  (assignees.data?.length ?? 0) === 0
                }
              >
                {assign.isPending ? "Assigning" : "Assign"}
              </Button>
            </form>
          ) : null}

          {document?.status === "preparing" && !assignmentReady ? (
            <p role="status" className="text-sm text-slate-600">
              Assign delivery personnel and a vehicle before confirming dispatch.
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
            {data.picking_request_id ? (
              <Button asChild variant="outline">
                <Link to={`/picking/${data.picking_request_id}`}>Open packing</Link>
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
    crate_code: string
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
                {row.zone_code} / {row.crate_code}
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
