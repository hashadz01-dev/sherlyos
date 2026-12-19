/**
 * Vehicle Master — shared delivery fleet with per-vehicle payload capacity.
 * Capacity is stored in kilograms on the vehicle row. Type never fills a default.
 */
import { useState, type ComponentType } from "react"
import {
  BadgeCheck,
  CircleDashed,
  Pencil,
  Plus,
  Power,
  Search,
  Truck,
  TriangleAlert,
} from "lucide-react"
import { cn } from "cn"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useForm, useWatch } from "react-hook-form"
import { AppModal } from "@/components/shared/AppModal"
import { PageHeader } from "@/components/shared/PageHeader"
import { TextField } from "@/components/forms/TextField"
import { Button } from "@/components/ui/button"
import { RecordCard } from "@/features/masters/products/ProductsPage"
import { ConfirmStatusDialog } from "@/features/masters/MasterControls"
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
  asCapacityKg,
  type CapacityStatus,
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
    return asVehicleList(
      await callRpc<Vehicle[] | null>("list_vehicle_master", {}),
    )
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
  const [deleteTarget, setDeleteTarget] = useState<Vehicle | null>(null)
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
        await callRpc("update_vehicle", {
          target_vehicle: editing.id,
          ...liveArgs,
        })
      }
    },
    onSuccess: async () => {
      setEditing(null)
      setStartUnlocked(false)
      notify.success("Vehicle saved")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["vehicles"] }),
        queryClient.invalidateQueries({
          queryKey: deliveryScheduleKeys.vehicles,
        }),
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
        queryClient.invalidateQueries({
          queryKey: deliveryScheduleKeys.vehicles,
        }),
      ])
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const remove = useMutation({
    mutationFn: (vehicle: Vehicle) =>
      callRpc("delete_vehicle", { target_vehicle: vehicle.id }),
    onSuccess: async () => {
      setDeleteTarget(null)
      setEditing(null)
      setStartUnlocked(false)
      notify.success("Vehicle deleted")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["vehicles"] }),
        queryClient.invalidateQueries({
          queryKey: deliveryScheduleKeys.vehicles,
        }),
        queryClient.invalidateQueries({ queryKey: ["route-day-crew"] }),
        queryClient.invalidateQueries({ queryKey: ["assignable-vehicles"] }),
      ])
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const allVehicles = vehicles.data ?? []
  const visible = allVehicles.filter((vehicle) => {
    const status = normalizeCapacityStatus(
      vehicle.capacity_status,
      vehicle.capacity_kg,
    )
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
  const filtersActive =
    search.trim() !== "" || statusFilter !== "all" || capacityFilter !== "all"

  return (
    <section>
      <PageHeader
        title="Vehicles"
        description="Shared delivery fleet. Assign an available vehicle when a shop delivery starts. Provisional payloads are planning figures until verified."
        action={
          canManage ? (
            <Button size="lg" onClick={() => openVehicle("new", true)}>
              <Plus data-icon="inline-start" />
              New vehicle
            </Button>
          ) : null
        }
      />

      {allVehicles.length > 0 ? <FleetSummary vehicles={allVehicles} /> : null}

      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl bg-white p-2 ring-1 ring-slate-200/80">
        <label className="relative min-w-[14rem] flex-1">
          <span className="sr-only">Search vehicles</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label="Search vehicles"
            placeholder="Search name, registration or type"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-9 w-full rounded-lg border border-transparent bg-slate-50 pr-3 pl-9 text-sm outline-none focus:border-slate-300 focus:bg-white"
          />
        </label>
        <SegmentedControl
          label="Status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "all", label: "All", count: allVehicles.length },
            {
              value: "active",
              label: "Active",
              count: allVehicles.filter((v) => v.is_active).length,
            },
            {
              value: "inactive",
              label: "Inactive",
              count: allVehicles.filter((v) => !v.is_active).length,
            },
          ]}
        />
        <select
          aria-label="Capacity status"
          value={capacityFilter}
          onChange={(event) => setCapacityFilter(event.target.value)}
          className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
        >
          <option value="all">Any capacity</option>
          <option value="verified">Verified capacity</option>
          <option value="provisional">Provisional capacity</option>
          <option value="unconfigured">Capacity not set</option>
        </select>
      </div>

      {filtersActive && allVehicles.length > 0 ? (
        <p className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
          Showing {visible.length} of {allVehicles.length} vehicles
          <button
            type="button"
            className="font-medium text-primary hover:underline"
            onClick={() => {
              setSearch("")
              setStatusFilter("all")
              setCapacityFilter("all")
            }}
          >
            Clear filters
          </button>
        </p>
      ) : null}

      {vehicles.isLoading || vehicles.error || visible.length === 0 ? (
        <RecordCard
          loading={vehicles.isLoading}
          error={vehicles.error}
          empty={visible.length === 0}
          emptyTitle="No vehicles"
          emptyDescription="No vehicles match this view."
        >
          {null}
        </RecordCard>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {visible.map((vehicle) => (
            <li key={vehicle.id}>
              <VehicleCard
                vehicle={vehicle}
                canManage={canManage}
                onOpen={() => openVehicle(vehicle, false)}
                onEdit={() => openVehicle(vehicle, true)}
                onToggle={() => setStatusTarget(vehicle)}
              />
            </li>
          ))}
        </ul>
      )}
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
          onDelete={
            editing !== "new" && canManage
              ? () => setDeleteTarget(editing)
              : undefined
          }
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
      <AppModal
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={`Delete ${deleteTarget?.display_name ?? "vehicle"}?`}
        description="This permanently removes the vehicle. Vehicles used on deliveries or a delivery plan cannot be deleted."
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                if (deleteTarget) remove.mutate(deleteTarget)
              }}
            >
              Delete
            </Button>
          </>
        }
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
  onDelete,
}: {
  vehicle: Vehicle | null
  canSave: boolean
  startUnlocked: boolean
  pending: boolean
  onClose: () => void
  onSave: (values: VehicleValues) => void
  onDelete?: () => void
}) {
  // View mode shows saved details. Edit unlocks the form, including payload kg.
  const [unlocked, setUnlocked] = useState(startUnlocked)
  const showForm = canSave && unlocked
  const defaultType =
    (vehicle?.vehicle_type as VehicleValues["vehicleType"]) ?? "other"
  const currentStatus =
    normalizeCapacityStatus(vehicle?.capacity_status, vehicle?.capacity_kg) ??
    "provisional"
  const form = useForm<VehicleValues>({
    resolver: zodResolver(vehicleSchema),
    defaultValues: {
      registrationNumber: vehicle?.registration_number ?? "",
      vehicleType: defaultType,
      displayName: vehicle?.display_name ?? "",
      capacityCases: vehicle?.capacity_cases
        ? String(vehicle.capacity_cases)
        : "",
      // New vehicles start unconfigured. Edits keep the saved payload.
      capacityKg:
        vehicle?.capacity_kg != null ? String(vehicle.capacity_kg) : "",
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

  const watchedStatus = useWatch({
    control: form.control,
    name: "capacityStatus",
  })
  const watchedKg =
    useWatch({ control: form.control, name: "capacityKg" }) ?? ""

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
            {vehicle && onDelete ? (
              <Button type="button" variant="destructive" onClick={onDelete}>
                Delete vehicle
              </Button>
            ) : null}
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
        <form
          id="vehicle-form"
          className="grid gap-4"
          onSubmit={form.handleSubmit(onSave)}
        >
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
            <legend className="px-1 text-sm font-semibold">
              Load capacity
            </legend>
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
                Provisional capacity is for delivery planning estimates. It does
                not authorize loading or transport.
              </p>
            )}
            {vehicle?.capacity_status === "verified" ? (
              <p className="text-xs text-amber-800">
                Saving a different payload or case capacity returns this vehicle
                to Provisional until verification is confirmed again.
              </p>
            ) : null}
          </fieldset>

          <fieldset className="grid gap-3 rounded-xl border border-slate-200 p-3">
            <legend className="px-1 text-sm font-semibold">
              Additional information
            </legend>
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
  const status = normalizeCapacityStatus(
    vehicle.capacity_status,
    vehicle.capacity_kg,
  )
  return (
    <div className="grid gap-4">
      <dl className="grid gap-3 sm:grid-cols-2">
        <DetailItem
          label="Registration number"
          value={vehicle.registration_number}
        />
        <DetailItem
          label="Vehicle type"
          value={vehicleTypeLabel[vehicle.vehicle_type] ?? vehicle.vehicle_type}
        />
        <DetailItem label="Display name" value={vehicle.display_name} />
        <DetailItem
          label="Status"
          value={vehicle.is_active ? "Active" : "Inactive"}
        />
      </dl>
      <section className="grid gap-3 rounded-xl border border-slate-200 p-3">
        <h3 className="text-sm font-semibold">Load capacity</h3>
        <dl className="grid gap-3 sm:grid-cols-2">
          <DetailItem
            label="Maximum Payload Capacity"
            value={formatPayloadKg(vehicle.capacity_kg)}
          />
          <DetailItem
            label="Capacity in cases"
            value={
              vehicle.capacity_cases ? String(vehicle.capacity_cases) : "—"
            }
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
            Provisional capacity is for delivery planning estimates. It does not
            authorize loading or transport.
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
                {formatPayloadKg(row.previous_capacity_kg)} →{" "}
                {formatPayloadKg(row.new_capacity_kg)}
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

type Availability = "available" | "in_use" | "inactive"

function availabilityOf(vehicle: Vehicle): Availability {
  if (!vehicle.is_active) return "inactive"
  return vehicle.in_use ? "in_use" : "available"
}

const availabilityStyle: Record<
  Availability,
  { label: string; dot: string; pill: string; icon: string }
> = {
  available: {
    label: "Available",
    dot: "bg-emerald-500",
    pill: "bg-[var(--status-success-bg)] text-[var(--status-success)]",
    icon: "bg-emerald-50 text-emerald-700",
  },
  in_use: {
    label: "On delivery",
    dot: "bg-blue-500",
    pill: "bg-[var(--status-info-bg)] text-[var(--status-info)]",
    icon: "bg-blue-50 text-blue-700",
  },
  inactive: {
    label: "Inactive",
    dot: "bg-slate-400",
    pill: "bg-slate-100 text-slate-600",
    icon: "bg-slate-100 text-slate-500",
  },
}

function AvailabilityPill({ vehicle }: { vehicle: Vehicle }) {
  const style = availabilityStyle[availabilityOf(vehicle)]
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        style.pill,
      )}
    >
      <span className={cn("size-1.5 rounded-full", style.dot)} />
      {style.label}
    </span>
  )
}

function CapacityPill({ status }: { status: CapacityStatus | null }) {
  if (status === "verified") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--status-success)]">
        <BadgeCheck className="size-3.5" />
        Verified
      </span>
    )
  }
  if (status === "provisional") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--status-warning)]">
        <CircleDashed className="size-3.5" />
        Provisional
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--status-danger)]">
      <TriangleAlert className="size-3.5" />
      Not set
    </span>
  )
}

/** Indian goods-carrier plates are yellow with black text, so the chip reads as a plate at a glance. */
function RegistrationPlate({ value }: { value: string }) {
  return (
    <span className="inline-flex w-fit items-center self-start rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-xs font-semibold tracking-wide text-slate-900">
      {value}
    </span>
  )
}

function FleetSummary({ vehicles }: { vehicles: Vehicle[] }) {
  const active = vehicles.filter((v) => v.is_active)
  const onDelivery = active.filter((v) => v.in_use).length
  const totalKg = active.reduce(
    (sum, v) => sum + (asCapacityKg(v.capacity_kg) ?? 0),
    0,
  )
  const statuses = active.map((v) =>
    normalizeCapacityStatus(v.capacity_status, v.capacity_kg),
  )
  const verified = statuses.filter((s) => s === "verified").length
  const provisional = statuses.filter((s) => s === "provisional").length
  const unset = statuses.filter((s) => s == null).length

  const tiles: Array<{ label: string; value: string; hint: string }> = [
    {
      label: "Active fleet",
      value: String(active.length),
      hint:
        vehicles.length > active.length
          ? `${vehicles.length - active.length} inactive`
          : "All vehicles active",
    },
    {
      label: "Available now",
      value: String(active.length - onDelivery),
      hint: `${onDelivery} on delivery`,
    },
    {
      label: "Fleet payload",
      value: `${totalKg.toLocaleString("en-IN")} kg`,
      hint: "Active vehicles with capacity set",
    },
    {
      label: "Capacity verified",
      value: `${verified} / ${active.length}`,
      hint:
        [
          provisional ? `${provisional} provisional` : null,
          unset ? `${unset} not set` : null,
        ]
          .filter(Boolean)
          .join(" · ") || "Every payload verified",
    },
  ]

  return (
    <dl className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map((tile) => (
        <div
          key={tile.label}
          className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-200/80"
        >
          <dt className="text-xs font-medium text-muted-foreground">
            {tile.label}
          </dt>
          <dd className="mt-1 text-xl font-semibold tracking-tight text-foreground tabular-nums">
            {tile.value}
          </dd>
          <dd className="mt-0.5 truncate text-xs text-muted-foreground">
            {tile.hint}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function SegmentedControl({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: Array<{
    value: string
    label: string
    count?: number
    icon?: ComponentType<{ className?: string }>
  }>
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-lg bg-slate-100 p-0.5"
    >
      {options.map((option) => {
        const selected = option.value === value
        const Icon = option.icon
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors",
              selected
                ? "bg-white text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon ? <Icon className="size-4" /> : null}
            {option.label}
            {option.count != null ? (
              <span className="text-xs text-muted-foreground tabular-nums">
                {option.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

function VehicleCard({
  vehicle,
  canManage,
  onOpen,
  onEdit,
  onToggle,
}: {
  vehicle: Vehicle
  canManage: boolean
  onOpen: () => void
  onEdit: () => void
  onToggle: () => void
}) {
  const status = normalizeCapacityStatus(
    vehicle.capacity_status,
    vehicle.capacity_kg,
  )
  const kg = asCapacityKg(vehicle.capacity_kg)
  const style = availabilityStyle[availabilityOf(vehicle)]
  return (
    <article
      className={cn(
        "group flex h-full flex-col rounded-2xl bg-white ring-1 ring-slate-200/80 transition-shadow hover:shadow-md hover:ring-slate-300",
        !vehicle.is_active && "bg-slate-50/70",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex flex-1 flex-col gap-3 rounded-t-2xl p-4 text-left focus-visible:outline-2 focus-visible:outline-primary"
      >
        <div className="flex items-start gap-3">
          <span
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-xl",
              style.icon,
            )}
            aria-hidden
          >
            <Truck className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block truncate text-[0.95rem] font-semibold text-foreground",
                !vehicle.is_active && "text-slate-500",
              )}
            >
              {vehicle.display_name}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {vehicleTypeLabel[vehicle.vehicle_type] ?? vehicle.vehicle_type}
            </span>
          </span>
          <AvailabilityPill vehicle={vehicle} />
        </div>
        <RegistrationPlate value={vehicle.registration_number} />
        <div className="mt-auto grid grid-cols-2 gap-3 border-t border-slate-100 pt-3">
          <div>
            <p className="text-[0.7rem] font-medium tracking-wide text-muted-foreground uppercase">
              Payload
            </p>
            <p className="text-base font-semibold text-foreground tabular-nums">
              {kg != null ? `${kg.toLocaleString("en-IN")} kg` : "—"}
            </p>
            <CapacityPill status={status} />
          </div>
          <div>
            <p className="text-[0.7rem] font-medium tracking-wide text-muted-foreground uppercase">
              Cases
            </p>
            <p className="text-base font-semibold text-foreground tabular-nums">
              {vehicle.capacity_cases ?? "—"}
            </p>
          </div>
        </div>
      </button>
      {canManage ? (
        <div className="flex items-center justify-end gap-1 border-t border-slate-100 px-2 py-1.5">
          <Button variant="ghost" size="sm" onClick={onEdit}>
            <Pencil data-icon="inline-start" />
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={
              vehicle.is_active ? "text-[var(--status-danger)]" : undefined
            }
            onClick={onToggle}
          >
            <Power data-icon="inline-start" />
            {vehicle.is_active ? "Deactivate" : "Activate"}
          </Button>
        </div>
      ) : null}
    </article>
  )
}
