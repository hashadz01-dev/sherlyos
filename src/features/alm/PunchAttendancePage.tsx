/**
 * ALM attendance mapping: sync eTimeTrack devices and link each device user ID to a
 * CRM employee. The roster covers the deep-sync lookback window so the screen is not
 * tied to a single work date.
 */
import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  attendanceKeys,
  listAttendanceDevices,
  listDeviceUserMappings,
  listDeviceUserRoster,
  mapDeviceUser,
  runAttendanceSync,
  type DeviceUserRosterRow,
} from "@/lib/attendance/api"
import {
  ATTENDANCE_DATA_FROM_IST,
  ATTENDANCE_MANAGE,
  DEEP_SYNC_DAYS,
  formatIstDateTime,
} from "@/lib/attendance/rules"
import { employeeKeys, listEmployeeDirectory } from "@/lib/employees/api"
import { isAttendanceExemptDesignation } from "@/lib/employees/rules"
import { notify } from "@/lib/utilities/notify"

const pageDescription =
  `Link each punch-in device user ID to an employee for the selected device. Sync pulls punches from eTimeTrack from ${ATTENDANCE_DATA_FROM_IST} IST onward only; older device history is not stored.`

export function PunchAttendancePage() {
  useDocumentTitle("Attendance mapping")
  const access = useAccess()
  const queryClient = useQueryClient()
  const canManage = access.can(ATTENDANCE_MANAGE)

  const [selectedSerial, setSelectedSerial] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [unmappedOnly, setUnmappedOnly] = useState(false)
  // Draft employee picks keyed by device user ID (row edits + add form)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [addCode, setAddCode] = useState("")
  const [addEmployeeId, setAddEmployeeId] = useState("")

  const devices = useQuery({
    queryKey: attendanceKeys.devices,
    queryFn: listAttendanceDevices,
  })
  const activeSerial = selectedSerial ?? devices.data?.[0]?.serial_number ?? null
  const device = devices.data?.find((row) => row.serial_number === activeSerial) ?? null

  const roster = useQuery({
    queryKey: attendanceKeys.deviceUserRoster(activeSerial ?? "", DEEP_SYNC_DAYS),
    queryFn: () => listDeviceUserRoster(activeSerial!, DEEP_SYNC_DAYS),
    enabled: Boolean(activeSerial),
  })
  // Global mappings — uniqueness is per employee across every device, not one roster.
  const mappings = useQuery({
    queryKey: attendanceKeys.mappings,
    queryFn: listDeviceUserMappings,
  })

  // Same key as the Employees page, so the cached directory is reused
  const employees = useQuery({
    queryKey: employeeKeys.directory("all"),
    queryFn: listEmployeeDirectory,
    staleTime: 5 * 60_000,
  })

  // Owner / leave-only profiles stay out of punch mapping (Jeffin admin test user).
  const employeeOptions = useMemo(
    () =>
      (employees.data ?? [])
        .filter((row) => !isAttendanceExemptDesignation(row.designation))
        .slice()
        .sort((a, b) => a.employee_code.localeCompare(b.employee_code)),
    [employees.data],
  )
  const employeeById = useMemo(
    () => new Map((employees.data ?? []).map((row) => [row.id, row])),
    [employees.data],
  )

  const rows = useMemo(() => roster.data ?? [], [roster.data])
  const mappedCount = rows.filter((row) => row.employee_id).length
  const unmappedCount = rows.length - mappedCount

  // Employees already linked anywhere cannot be chosen again (except this row's current link).
  const mappedEmployeeIds = useMemo(() => {
    const taken = new Set<string>()
    for (const row of mappings.data ?? []) {
      if (row.employee_id) taken.add(row.employee_id)
    }
    return taken
  }, [mappings.data])

  const visibleRows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return rows.filter((row) => {
      if (unmappedOnly && row.employee_id) return false
      if (!needle) return true
      const mapped = row.employee_id ? employeeById.get(row.employee_id) : undefined
      return [row.device_user_id, mapped?.full_name ?? "", mapped?.employee_code ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle)
    })
  }, [rows, search, unmappedOnly, employeeById])

  const sync = useMutation({
    mutationFn: (lookbackDays?: number) =>
      runAttendanceSync({ serialNumber: activeSerial ?? undefined, lookbackDays }),
    onSuccess: async (result) => {
      const outcome = result.results[0]
      if (!outcome) {
        notify.info("Nothing to sync")
      } else if (outcome.error) {
        notify.error(`Sync failed: ${outcome.error}`)
      } else {
        notify.success(
          `Synced ${outcome.fetched ?? 0} punches, ${outcome.inserted ?? 0} new`,
        )
      }
      await queryClient.invalidateQueries({ queryKey: attendanceKeys.all })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const save = useMutation({
    mutationFn: ({ deviceUserId, employeeId }: { deviceUserId: string; employeeId: string }) =>
      mapDeviceUser(deviceUserId, employeeId),
    onSuccess: async (_data, variables) => {
      setDrafts((current) => {
        const next = { ...current }
        delete next[variables.deviceUserId]
        return next
      })
      if (variables.deviceUserId === addCode.trim()) {
        setAddCode("")
        setAddEmployeeId("")
      }
      notify.success(`Mapped device user ${variables.deviceUserId}`)
      await queryClient.invalidateQueries({ queryKey: attendanceKeys.all })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  if (devices.isLoading) {
    return (
      <section className="min-w-0">
        <PageHeader title="Attendance mapping" description={pageDescription} />
        <LoadingBlock />
      </section>
    )
  }

  if (devices.isError) {
    return (
      <section className="min-w-0">
        <PageHeader title="Attendance mapping" description={pageDescription} />
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={RefreshCw}
            title="Devices could not be loaded"
            description={devices.error.message}
          />
        </div>
      </section>
    )
  }

  if (!device) {
    return (
      <section className="min-w-0">
        <PageHeader title="Attendance mapping" description={pageDescription} />
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={RefreshCw}
            title="No attendance devices"
            description="Add an active eTimeTrack device to start syncing punches."
          />
        </div>
      </section>
    )
  }

  const deviceLabel = device.location ?? device.device_name

  return (
    <section className="min-w-0">
      <PageHeader title="Attendance mapping" description={pageDescription} />

      {/* Device tabs: physical punch-in devices only (GODOWN / OFFICE). */}
      <div className="mb-4 flex flex-wrap gap-2">
        {(devices.data ?? []).map((row) => (
          <Button
            key={row.serial_number}
            type="button"
            variant={row.serial_number === activeSerial ? "default" : "outline"}
            aria-pressed={row.serial_number === activeSerial}
            onClick={() => setSelectedSerial(row.serial_number)}
          >
            {row.device_name}
          </Button>
        ))}
      </div>

      {/* Device status and manual sync */}
      <div className="mb-6 rounded-2xl bg-card p-4 ring-1 ring-border">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium">
              {device.device_name}
              <span className="ml-2 font-normal text-muted-foreground">
                {device.serial_number}
                {device.location ? ` · ${device.location}` : ""}
              </span>
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Last synced {formatIstDateTime(device.last_synced_at)} (IST)
            </p>
            {device.last_sync_error ? (
              <div className="mt-2">
                <StatusBadge tone="danger">Last sync failed</StatusBadge>
                <p className="mt-1 text-sm break-words text-muted-foreground">
                  {device.last_sync_error}
                </p>
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={!canManage || sync.isPending}
              onClick={() => sync.mutate(undefined)}
            >
              <RefreshCw data-icon="inline-start" />
              {sync.isPending ? "Syncing…" : "Sync now"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!canManage || sync.isPending}
              onClick={() => sync.mutate(DEEP_SYNC_DAYS)}
            >
              Deep sync (from {ATTENDANCE_DATA_FROM_IST})
            </Button>
          </div>
        </div>
        {!canManage ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Sync and mapping need the attendance.manage permission.
          </p>
        ) : null}
      </div>

      {/* Punch-in mapping card */}
      <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight">Punch-in mapping</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Link each device code to an onboarded employee for {deviceLabel}. Dropdowns show
              active employees not already mapped to another device user ID.
            </p>
          </div>
          <p className="shrink-0 text-sm text-muted-foreground">
            {rows.length} device users · {mappedCount} mapped · {unmappedCount} unmapped · last{" "}
            {DEEP_SYNC_DAYS} days
          </p>
        </div>

        {/* Manual add / update when a code is known before it appears in the roster */}
        <div className="mb-4 grid gap-3 rounded-xl bg-muted/40 p-3 sm:grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto]">
          <label className="grid gap-1.5 text-sm font-medium">
            <span>Device code</span>
            <input
              aria-label="Device user ID to map"
              value={addCode}
              disabled={!canManage}
              onChange={(event) => setAddCode(event.target.value)}
              placeholder="e.g. 10079"
              className="h-10 rounded-lg border border-input bg-background px-2.5 text-sm"
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            <span>Employee</span>
            <select
              aria-label="Employee for new mapping"
              value={addEmployeeId}
              disabled={!canManage}
              onChange={(event) => setAddEmployeeId(event.target.value)}
              className="h-10 rounded-lg border border-input bg-background px-2.5 text-sm"
            >
              <option value="">— Not mapped yet —</option>
              {employeeOptions
                .filter(
                  (employee) =>
                    employee.status === "active" && !mappedEmployeeIds.has(employee.id),
                )
                .map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.employee_code} · {employee.full_name}
                    {employee.designation ? ` · ${employee.designation}` : ""}
                  </option>
                ))}
            </select>
          </label>
          <div className="flex items-end">
            <Button
              type="button"
              className="w-full sm:w-auto"
              disabled={
                !canManage ||
                !addCode.trim() ||
                !addEmployeeId ||
                save.isPending
              }
              onClick={() =>
                save.mutate({
                  deviceUserId: addCode.trim(),
                  employeeId: addEmployeeId,
                })
              }
            >
              {save.isPending && save.variables?.deviceUserId === addCode.trim()
                ? "Saving…"
                : "Add / update"}
            </Button>
          </div>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-3">
          <input
            aria-label="Search device users"
            placeholder="Search device code or employee"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-10 w-full max-w-sm rounded-lg border border-input bg-transparent px-3 text-sm"
          />
          <label className="flex h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={unmappedOnly}
              onChange={(event) => setUnmappedOnly(event.target.checked)}
            />
            Show unmapped device users only
          </label>
        </div>

        {roster.isLoading ? (
          <LoadingBlock />
        ) : roster.isError ? (
          <EmptyState
            icon={RefreshCw}
            title="Device users could not be loaded"
            description={roster.error.message}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={RefreshCw}
            title="No device users in the last 60 days"
            description="Run a sync (or deep sync) on this device to pull punch-in codes, then map them to employees."
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16">Sl.</TableHead>
                  <TableHead>Code</TableHead>
                  <TableHead>Last punch</TableHead>
                  <TableHead>Employee</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleRows.map((row, index) => (
                  <MappingRow
                    key={`${row.device_serial}-${row.device_user_id}`}
                    index={index + 1}
                    row={row}
                    employeeOptions={employeeOptions}
                    mappedEmployeeIds={mappedEmployeeIds}
                    draft={drafts[row.device_user_id]}
                    canManage={canManage}
                    saving={
                      save.isPending && save.variables?.deviceUserId === row.device_user_id
                    }
                    onDraftChange={(value) =>
                      setDrafts((current) => ({
                        ...current,
                        [row.device_user_id]: value,
                      }))
                    }
                    onSave={(employeeId) =>
                      save.mutate({ deviceUserId: row.device_user_id, employeeId })
                    }
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </section>
  )
}

/**
 * One device user ID with an employee picker. Remapping is allowed; clearing a mapping
 * is not offered here so a link is never dropped by accident.
 */
function MappingRow({
  index,
  row,
  employeeOptions,
  mappedEmployeeIds,
  draft,
  canManage,
  saving,
  onDraftChange,
  onSave,
}: {
  index: number
  row: DeviceUserRosterRow
  employeeOptions: {
    id: string
    employee_code: string
    full_name: string
    designation: string
    status: string
  }[]
  mappedEmployeeIds: Set<string>
  draft: string | undefined
  canManage: boolean
  saving: boolean
  onDraftChange: (value: string) => void
  onSave: (employeeId: string) => void
}) {
  const current = draft ?? row.employee_id ?? ""
  const changed = Boolean(current) && current !== (row.employee_id ?? "")

  const options = employeeOptions.filter((employee) => {
    if (employee.status !== "active") return false
    // Keep the current link visible; hide employees claimed by other device codes
    if (employee.id === row.employee_id) return true
    return !mappedEmployeeIds.has(employee.id)
  })

  return (
    <TableRow>
      <TableCell className="text-muted-foreground">{index}</TableCell>
      <TableCell className="font-medium">{row.device_user_id}</TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {formatIstDateTime(row.last_punch_at)}
      </TableCell>
      <TableCell>
        <select
          aria-label={`Employee for device user ${row.device_user_id}`}
          value={current}
          disabled={!canManage}
          onChange={(event) => onDraftChange(event.target.value)}
          className="h-9 w-full min-w-[14rem] max-w-md rounded-lg border border-input bg-transparent px-2 text-sm"
        >
          <option value="">— Not mapped yet —</option>
          {options.map((employee) => (
            <option key={employee.id} value={employee.id}>
              {employee.employee_code} · {employee.full_name}
              {employee.designation ? ` · ${employee.designation}` : ""}
            </option>
          ))}
        </select>
      </TableCell>
      <TableCell className="text-right">
        {row.employee_id && !changed ? (
          <StatusBadge tone="success">Mapped</StatusBadge>
        ) : (
          <Button
            type="button"
            size="sm"
            disabled={!canManage || !changed || saving}
            onClick={() => onSave(current)}
          >
            {saving ? "Saving…" : row.employee_id ? "Update" : "Save"}
          </Button>
        )}
      </TableCell>
    </TableRow>
  )
}
