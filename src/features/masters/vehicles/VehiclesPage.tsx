/**
 * Vehicle Master — shared delivery fleet with per-vehicle payload capacity.
 * Capacity is stored in kilograms on the vehicle row. Type never fills a default.
 */
import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useForm, useWatch } from "react-hook-form"
import { AppModal } from "@/components/shared/AppModal"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { TextField } from "@/components/forms/TextField"
import { Button } from "@/components/ui/button"
import { RecordCard } from "@/features/masters/products/ProductsPage"
import {
  ConfirmStatusDialog,
  FilterSelect,
  SearchField,
} from "@/features/masters/MasterControls"
import { matchesSearch, matchesStatus } from "@/lib/masters/filters"
import { vehicleTypeLabel } from "@/lib/dispatch/rules"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { callRpc, loadRows } from "@/lib/masters/api"
import { notify } from "@/lib/utilities/notify"
import {
  emptyToNull,
  vehicleSchema,
  vehicleTypes,
  type VehicleValues,
} from "@/lib/validations/masters"
import {
  capacityStatusLabel,
  formatPayloadKg,
  normalizeCapacityStatus,
} from "@/lib/vehicles/capacity"
import { deliveryScheduleKeys } from "@/lib/delivery-schedule/api"

type Vehicle = {
  id: string
  branch_id: string | null
  registration_number: string
  vehicle_type: string
  display_name: string
  capacity_cases: number | null
  capacity_kg: number | string | null
  capacity_status?: string | null
  capacity_verification_basis?: string | null
  notes: string | null
  is_active: boolean
  updated_at?: string | null
  updated_by_name?: string | null
  in_use?: boolean
}

type CapacityHistoryRow = {
  id: string
  previous_capacity_kg: number | string | null
  new_capacity_kg: number | string | null
  previous_status: string | null
  new_status: string | null
  verification_basis: string | null
  actor_name: string | null
  created_at: string
}

function asVehicleList(data: unknown): Vehicle[] {
  return Array.isArray(data) ? (data as Vehicle[]) : []
}

async function loadVehicleMaster(): Promise<Vehicle[]> {
  try {
    return asVehicleList(await callRpc<Vehicle[] | null>("list_vehicle_master", {}))
  } catch {
    // Cloud may still be on the pre-capacity-status schema until the owner applies the migration.
    return loadRows<Vehicle>(
      "vehicles",
      "id, branch_id, registration_number, vehicle_type, display_name, capacity_cases, capacity_kg, notes, is_active, updated_at",
      "display_name",
    )
  }
}

function formatUpdatedAt(value: string | null | undefined) {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

export function VehiclesPage() {
  useDocumentTitle("Vehicles")
  const { can } = useAccess()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [capacityFilter, setCapacityFilter] = useState("all")
  const [editing, setEditing] = useState<Vehicle | "new" | null>(null)
  // Existing vehicles open locked. List Edit or the dialog Edit button unlocks the form.
  const [startUnlocked, setStartUnlocked] = useState(false)
  const [statusTarget, setStatusTarget] = useState<Vehicle | null>(null)
  const canManage = can("vehicles.manage")

  function openVehicle(vehicle: Vehicle | "new", unlocked: boolean) {
    setStartUnlocked(unlocked)
    setEditing(vehicle)
  }

  const vehicles = useQuery({
    queryKey: ["vehicles"],
    queryFn: loadVehicleMaster,
  })

  const save = useMutation({
    mutationFn: async (values: VehicleValues) => {
      const notes = emptyToNull(values.notes)
      const capacity = emptyToNull(values.capacityCases)
      const capacityKg = emptyToNull(values.capacityKg)
      const status = capacityKg ? values.capacityStatus : null
      const basis =
        status === "verified" ? emptyToNull(values.verificationBasis) : null
      const args = {
        registration_number: values.registrationNumber,
        vehicle_type: values.vehicleType,
        display_name: values.displayName,
        capacity_cases: capacity ? Number(capacity) : null,
        capacity_kg: capacityKg ? Number(capacityKg) : null,
        operational_notes: notes,
        capacity_status: status,
        capacity_verification_basis: basis,
      }
      const liveArgs = {
        registration_number: values.registrationNumber,
        vehicle_type: values.vehicleType,
        display_name: values.displayName,
        capacity_cases: capacity ? Number(capacity) : null,
        capacity_kg: capacityKg ? Number(capacityKg) : null,
        operational_notes: notes,
      }
      try {
        if (editing === "new") {
          await callRpc("create_vehicle", {
            target_branch: null,
            ...args,
          })
          return
        }
        if (!editing) return
        await callRpc("update_vehicle", {
          target_vehicle: editing.id,
          ...args,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        // Retry the older signature only when the capacity_status RPC is missing.
        if (!/not available on the connected database yet/i.test(message)) {
          throw error
        }
        if (editing === "new") {
          await callRpc("create_vehicle", { target_branch: null, ...liveArgs })
          return
        }
        if (!editing) return
        await callRpc("update_vehicle", { target_vehicle: editing.id, ...liveArgs })
      }
    },
    onSuccess: async () => {
      setEditing(null)
      setStartUnlocked(false)
      notify.success("Vehicle saved")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["vehicles"] }),
        queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.vehicles }),
        queryClient.invalidateQueries({ queryKey: ["route-day-crew"] }),
        queryClient.invalidateQueries({ queryKey: ["assignable-vehicles"] }),
      ])
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const toggle = useMutation({
    mutationFn: (vehicle: Vehicle) =>
      callRpc("set_vehicle_active", {
        target_vehicle: vehicle.id,
        active: !vehicle.is_active,
      }),
    onSuccess: async () => {
      setStatusTarget(null)
      notify.success("Vehicle status updated")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["vehicles"] }),
        queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.vehicles }),
      ])
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const visible = (vehicles.data ?? []).filter((vehicle) => {
    const status = normalizeCapacityStatus(vehicle.capacity_status, vehicle.capacity_kg)
    const capacityMatch =
      capacityFilter === "all" ||
      (capacityFilter === "unconfigured" && status == null) ||
      status === capacityFilter
    return (
      matchesSearch(search, [
        vehicle.display_name,
        vehicle.registration_number,
        vehicleTypeLabel[vehicle.vehicle_type] ?? vehicle.vehicle_type,
      ]) &&
      matchesStatus(statusFilter, vehicle.is_active) &&
      capacityMatch
    )
  })

  return (
    <section>
      <PageHeader
        title="Vehicles"
        description="Shared delivery fleet. Payload capacities are planning figures until verified. Assign an available vehicle when a shop delivery starts. Deactivating a vehicle keeps historical deliveries readable and does not restore stock."
        action={
          canManage ? (
            <Button onClick={() => openVehicle("new", true)}>New vehicle</Button>
          ) : null
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <SearchField label="Search vehicles" value={search} onChange={setSearch} />
        <FilterSelect label="Status" value={statusFilter} onChange={setStatusFilter}>
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </FilterSelect>
        <FilterSelect
          label="Capacity status"
          value={capacityFilter}
          onChange={setCapacityFilter}
        >
          <option value="all">All capacities</option>
          <option value="provisional">Provisional</option>
          <option value="verified">Verified</option>
          <option value="unconfigured">Not configured</option>
        </FilterSelect>
      </div>
      <RecordCard
        loading={vehicles.isLoading}
        error={vehicles.error}
        empty={visible.length === 0}
        emptyTitle="No vehicles"
        emptyDescription="No vehicles match this view."
      >
        <ul className="divide-y divide-slate-200/80">
          {visible.map((vehicle) => {
            const status = normalizeCapacityStatus(
              vehicle.capacity_status,
              vehicle.capacity_kg,
            )
            return (
              <li
                key={vehicle.id}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <button type="button" className="text-left" onClick={() => openVehicle(vehicle, false)}>
                  <span className="block text-sm font-medium">{vehicle.display_name}</span>
                  <span className="text-xs text-muted-foreground">
                    {vehicle.registration_number}
                    {` · ${vehicleTypeLabel[vehicle.vehicle_type] ?? vehicle.vehicle_type}`}
                    {` · ${formatPayloadKg(vehicle.capacity_kg)}`}
                    {` · ${capacityStatusLabel(status)}`}
                    {vehicle.capacity_cases ? ` · ${vehicle.capacity_cases} cases` : ""}
                    {vehicle.in_use ? " · In use" : ""}
                  </span>
                </button>
                <span className="flex items-center gap-2">
                  <StatusBadge tone={vehicle.is_active ? "success" : "neutral"}>
                    {vehicle.is_active ? "Active" : "Inactive"}
                  </StatusBadge>
                  {canManage ? (
                    <>
                      <Button variant="outline" onClick={() => openVehicle(vehicle, true)}>
                        Edit
                      </Button>
                      <Button variant="outline" onClick={() => setStatusTarget(vehicle)}>
                        {vehicle.is_active ? "Deactivate" : "Activate"}
                      </Button>
                    </>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ul>
      </RecordCard>
      {editing ? (
        <VehicleDialog
          key={editing === "new" ? "new" : editing.id}
          vehicle={editing === "new" ? null : editing}
          canSave={canManage}
          startUnlocked={startUnlocked || editing === "new"}
          pending={save.isPending}
          onClose={() => {
            setEditing(null)
            setStartUnlocked(false)
          }}
          onSave={(values) => save.mutate(values)}
        />
      ) : null}
      <ConfirmStatusDialog
        open={Boolean(statusTarget)}
        name={statusTarget?.display_name ?? "vehicle"}
        active={Boolean(statusTarget?.is_active)}
        pending={toggle.isPending}
        onOpenChange={(open) => {
          if (!open) setStatusTarget(null)
        }}
        onConfirm={() => {
          if (statusTarget) toggle.mutate(statusTarget)
        }}
      />
    </section>
  )
}

function VehicleDialog({
  vehicle,
  canSave,
  startUnlocked,
  pending,
  onClose,
  onSave,
}: {
  vehicle: Vehicle | null
  canSave: boolean
  startUnlocked: boolean
  pending: boolean
  onClose: () => void
  onSave: (values: VehicleValues) => void
}) {
  // View mode shows saved details. Edit unlocks the form, including payload kg.
  const [unlocked, setUnlocked] = useState(startUnlocked)
  const showForm = canSave && unlocked
  const defaultType = (vehicle?.vehicle_type as VehicleValues["vehicleType"]) ?? "other"
  const currentStatus =
    normalizeCapacityStatus(vehicle?.capacity_status, vehicle?.capacity_kg) ?? "provisional"
  const form = useForm<VehicleValues>({
    resolver: zodResolver(vehicleSchema),
    defaultValues: {
      registrationNumber: vehicle?.registration_number ?? "",
      vehicleType: defaultType,
      displayName: vehicle?.display_name ?? "",
      capacityCases: vehicle?.capacity_cases ? String(vehicle.capacity_cases) : "",
      // New vehicles start unconfigured. Edits keep the saved payload.
      capacityKg: vehicle?.capacity_kg != null ? String(vehicle.capacity_kg) : "",
      capacityStatus: currentStatus,
      verificationBasis: vehicle?.capacity_verification_basis ?? "",
      notes: vehicle?.notes ?? "",
    },
  })

  const history = useQuery({
    queryKey: ["vehicle-capacity-history", vehicle?.id ?? "none"],
    queryFn: async () => {
      if (!vehicle) return [] as CapacityHistoryRow[]
      try {
        const rows = await callRpc<CapacityHistoryRow[] | null>(
          "list_vehicle_capacity_history",
          { target_vehicle: vehicle.id },
        )
        return Array.isArray(rows) ? rows : []
      } catch {
        return [] as CapacityHistoryRow[]
      }
    },
    enabled: Boolean(vehicle?.id),
  })

  const watchedStatus = useWatch({ control: form.control, name: "capacityStatus" })
  const watchedKg = useWatch({ control: form.control, name: "capacityKg" }) ?? ""

  return (
    <AppModal
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={vehicle ? vehicle.display_name : "New vehicle"}
      description="Payload values marked Provisional are planning estimates only. They are not manufacturer-certified or legally verified transportation limits."
      contentClassName="max-h-[min(90vh,44rem)] w-[min(94vw,36rem)] max-w-none overflow-x-hidden overflow-y-auto sm:max-w-none"
      headerAction={
        canSave && vehicle && !unlocked ? (
          <Button type="button" onClick={() => setUnlocked(true)}>
            Edit
          </Button>
        ) : null
      }
      footer={
        showForm ? (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="vehicle-form" disabled={pending}>
              Save Changes
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      {showForm ? (
        <form id="vehicle-form" className="grid gap-4" onSubmit={form.handleSubmit(onSave)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              label="Registration number"
              {...form.register("registrationNumber")}
              error={form.formState.errors.registrationNumber?.message}
            />
            <label className="grid gap-1 text-sm font-medium">
              Vehicle type
              <select
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                aria-label="Vehicle type"
                {...form.register("vehicleType")}
              >
                {vehicleTypes.map((type) => (
                  <option key={type} value={type}>
                    {vehicleTypeLabel[type]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <TextField
            label="Display name"
            {...form.register("displayName")}
            error={form.formState.errors.displayName?.message}
          />

          <fieldset className="grid gap-3 rounded-xl border border-slate-200 p-3">
            <legend className="px-1 text-sm font-semibold">Load capacity</legend>
            <TextField
              label="Maximum Payload Capacity (kg)"
              {...form.register("capacityKg")}
              error={form.formState.errors.capacityKg?.message}
            />
            <TextField
              label="Capacity in cases (optional)"
              {...form.register("capacityCases")}
              error={form.formState.errors.capacityCases?.message}
            />
            <label className="grid gap-1 text-sm font-medium">
              Capacity status
              <select
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                disabled={!watchedKg.trim()}
                aria-label="Capacity status"
                {...form.register("capacityStatus")}
              >
                <option value="provisional">Provisional — Planning Only</option>
                <option value="verified">Verified — Operational Use</option>
              </select>
            </label>
            {watchedStatus === "verified" ? (
              <TextField
                label="Verification basis"
                {...form.register("verificationBasis")}
                error={form.formState.errors.verificationBasis?.message}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                Provisional capacity is for delivery planning estimates. It does not authorize loading
                or transport.
              </p>
            )}
            {vehicle?.capacity_status === "verified" ? (
              <p className="text-xs text-amber-800">
                Saving a different payload or case capacity returns this vehicle to Provisional until
                verification is confirmed again.
              </p>
            ) : null}
          </fieldset>

          <fieldset className="grid gap-3 rounded-xl border border-slate-200 p-3">
            <legend className="px-1 text-sm font-semibold">Additional information</legend>
            <TextField
              label="Notes"
              {...form.register("notes")}
              error={form.formState.errors.notes?.message}
            />
            <p className="text-xs text-muted-foreground">
              Last updated by {vehicle?.updated_by_name?.trim() || "—"}
              {" · "}
              Last updated {formatUpdatedAt(vehicle?.updated_at)}
            </p>
          </fieldset>
        </form>
      ) : vehicle ? (
        <VehicleDetails vehicle={vehicle} history={history.data ?? []} />
      ) : null}
    </AppModal>
  )
}

function VehicleDetails({
  vehicle,
  history,
}: {
  vehicle: Vehicle
  history: CapacityHistoryRow[]
}) {
  const status = normalizeCapacityStatus(vehicle.capacity_status, vehicle.capacity_kg)
  return (
    <div className="grid gap-4">
      <dl className="grid gap-3 sm:grid-cols-2">
        <DetailItem label="Registration number" value={vehicle.registration_number} />
        <DetailItem
          label="Vehicle type"
          value={vehicleTypeLabel[vehicle.vehicle_type] ?? vehicle.vehicle_type}
        />
        <DetailItem label="Display name" value={vehicle.display_name} />
        <DetailItem label="Status" value={vehicle.is_active ? "Active" : "Inactive"} />
      </dl>
      <section className="grid gap-3 rounded-xl border border-slate-200 p-3">
        <h3 className="text-sm font-semibold">Load capacity</h3>
        <dl className="grid gap-3 sm:grid-cols-2">
          <DetailItem label="Maximum Payload Capacity" value={formatPayloadKg(vehicle.capacity_kg)} />
          <DetailItem
            label="Capacity in cases"
            value={vehicle.capacity_cases ? String(vehicle.capacity_cases) : "—"}
          />
          <DetailItem
            label="Capacity status"
            value={
              status === "verified"
                ? "Verified — Operational Use"
                : status === "provisional"
                  ? "Provisional — Planning Only"
                  : "Not configured"
            }
          />
          {status === "verified" ? (
            <DetailItem
              label="Verification basis"
              value={vehicle.capacity_verification_basis?.trim() || "—"}
            />
          ) : null}
        </dl>
        {status === "provisional" ? (
          <p className="text-xs text-muted-foreground">
            Provisional capacity is for delivery planning estimates. It does not authorize loading or
            transport.
          </p>
        ) : null}
      </section>
      <section className="grid gap-3 rounded-xl border border-slate-200 p-3">
        <h3 className="text-sm font-semibold">Additional information</h3>
        <DetailItem label="Notes" value={vehicle.notes?.trim() || "—"} />
        <p className="text-xs text-muted-foreground">
          Last updated by {vehicle.updated_by_name?.trim() || "—"}
          {" · "}
          Last updated {formatUpdatedAt(vehicle.updated_at)}
        </p>
      </section>
      {history.length > 0 ? (
        <div className="grid gap-2">
          <p className="text-sm font-medium">Capacity change history</p>
          <ul className="max-h-36 space-y-1 overflow-y-auto text-xs text-muted-foreground">
            {history.map((row) => (
              <li key={row.id}>
                {formatPayloadKg(row.previous_capacity_kg)} → {formatPayloadKg(row.new_capacity_kg)}
                {row.new_status ? ` · ${row.new_status}` : ""}
                {row.actor_name ? ` · ${row.actor_name}` : ""}
                {` · ${formatUpdatedAt(row.created_at)}`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="text-sm">{value}</dd>
    </div>
  )
}
