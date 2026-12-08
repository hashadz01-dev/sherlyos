/**
 * ALM punch attendance: device status, manual sync, and device-user to employee mapping.
 * The table shows one IST day at a time, so In is that day's first punch and Out is its last
 * punch (when there is more than one). Nothing is sample data.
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
  listDeviceUserDaily,
  mapDeviceUser,
  runAttendanceSync,
  type DeviceUserDaily,
} from "@/lib/attendance/api"
import {
  ATTENDANCE_MANAGE,
  DEEP_SYNC_DAYS,
  formatIstDateTime,
  formatIstTime,
  istDateKey,
} from "@/lib/attendance/rules"
import { employeeKeys, listEmployeeDirectory } from "@/lib/employees/api"
import { notify } from "@/lib/utilities/notify"

const pageDescription =
  "Pull punches from the eTimeTrack devices and map device user IDs to employees. In is the day's first punch and Out is its last. Only mapped punches appear in the daily register."

export function PunchAttendancePage() {
  useDocumentTitle("Punch attendance")
  const access = useAccess()
  const queryClient = useQueryClient()
  const canManage = access.can(ATTENDANCE_MANAGE)

  const [selectedSerial, setSelectedSerial] = useState<string | null>(null)
  // IST day shown in the table; defaults to today in IST
  const [workDate, setWorkDate] = useState(() => istDateKey())
  const [search, setSearch] = useState("")
  const [unmappedOnly, setUnmappedOnly] = useState(false)
  // Employee picked in a row but not saved yet, keyed by device user ID
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const devices = useQuery({
    queryKey: attendanceKeys.devices,
    queryFn: listAttendanceDevices,
  })
  const activeSerial = selectedSerial ?? devices.data?.[0]?.serial_number ?? null
  const device = devices.data?.find((row) => row.serial_number === activeSerial) ?? null

  const deviceUsers = useQuery({
    queryKey: attendanceKeys.deviceUsers(activeSerial ?? "", workDate),
    queryFn: () => listDeviceUserDaily(activeSerial!, workDate),
    enabled: Boolean(activeSerial),
  })

  // Same key as the Employees page, so the cached directory is reused
  const employees = useQuery({
    queryKey: employeeKeys.directory("all"),
    queryFn: listEmployeeDirectory,
  })

  // Employees sorted by code for the picker; the picker offers active employees only
  const employeeOptions = useMemo(
    () =>
      (employees.data ?? [])
        .slice()
        .sort((a, b) => a.employee_code.localeCompare(b.employee_code)),
    [employees.data],
  )
  const employeeById = useMemo(
    () => new Map((employees.data ?? []).map((row) => [row.id, row])),
    [employees.data],
  )

  // Stable reference so the filter memo below only recomputes when the data changes
  const rows = useMemo(() => deviceUsers.data ?? [], [deviceUsers.data])
  const unmappedCount = rows.filter((row) => !row.employee_id).length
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

  // Pulls punches now: the selected device on the cursor, or a deep sync of the last 60 days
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
      notify.success(`Mapped device user ${variables.deviceUserId}`)
      await queryClient.invalidateQueries({ queryKey: attendanceKeys.all })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  if (devices.isLoading) {
    return (
      <section className="min-w-0">
        <PageHeader title="Punch attendance" description={pageDescription} />
        <LoadingBlock />
      </section>
    )
  }

  if (devices.isError) {
    return (
      <section className="min-w-0">
        <PageHeader title="Punch attendance" description={pageDescription} />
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
        <PageHeader title="Punch attendance" description={pageDescription} />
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

  return (
    <section className="min-w-0">
      <PageHeader title="Punch attendance" description={pageDescription} />

      {/* Device tabs: one per eTimeTrack device */}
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
              Deep sync ({DEEP_SYNC_DAYS} days)
            </Button>
          </div>
        </div>
        {!canManage ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Sync and mapping need the attendance.manage permission.
          </p>
        ) : null}
      </div>

      {/* Day and filters */}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="grid gap-1.5 text-sm font-medium">
          <span className="leading-none">Work date</span>
          <input
            type="date"
            aria-label="Work date"
            value={workDate}
            onChange={(event) => {
              if (event.target.value) setWorkDate(event.target.value)
            }}
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          />
        </label>
        <input
          aria-label="Search device users"
          placeholder="Search device user or employee"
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
          Show unmapped only
        </label>
        <span className="h-10 content-center text-sm text-muted-foreground">
          {rows.length} device user IDs punched · {unmappedCount} unmapped
        </span>
      </div>

      {deviceUsers.isLoading ? (
        <LoadingBlock />
      ) : deviceUsers.isError ? (
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={RefreshCw}
            title="Punches could not be loaded"
            description={deviceUsers.error.message}
          />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={RefreshCw}
            title="No punches on this day"
            description="Pick another date, or run a sync to pull newer punches from this device."
          />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-card ring-1 ring-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Device user ID</TableHead>
                <TableHead>Punches</TableHead>
                <TableHead>In</TableHead>
                <TableHead>Out</TableHead>
                <TableHead>Employee</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRows.map((row) => (
                <MappingRow
                  key={`${row.device_serial}-${row.device_user_id}-${row.work_date}`}
                  row={row}
                  employeeOptions={employeeOptions}
                  draft={drafts[row.device_user_id]}
                  canManage={canManage}
                  saving={save.isPending && save.variables?.deviceUserId === row.device_user_id}
                  onDraftChange={(value) =>
                    setDrafts((current) => ({ ...current, [row.device_user_id]: value }))
                  }
                  onSave={(employeeId) =>
                    save.mutate({ deviceUserId: row.device_user_id, employeeId })
                  }
                  mappedLabel={
                    row.employee_id
                      ? formatEmployeeLabel(employeeById.get(row.employee_id))
                      : null
                  }
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  )
}

/**
 * One device user ID for the chosen day, with its employee picker. The picker saves only when
 * the value changed, and a mapped ID can't be cleared here, so a mapping is never dropped by accident.
 * @param props - Row data, employee options, draft value, and save callbacks
 * @returns Table row
 */
function MappingRow({
  row,
  employeeOptions,
  draft,
  canManage,
  saving,
  onDraftChange,
  onSave,
  mappedLabel,
}: {
  row: DeviceUserDaily
  employeeOptions: { id: string; employee_code: string; full_name: string; status: string }[]
  draft: string | undefined
  canManage: boolean
  saving: boolean
  onDraftChange: (value: string) => void
  onSave: (employeeId: string) => void
  mappedLabel: string | null
}) {
  const current = draft ?? row.employee_id ?? ""
  const changed = Boolean(draft) && draft !== (row.employee_id ?? "")
  // One punch means the day has an in punch and no out punch yet
  const hasOut = row.punch_count > 1

  return (
    <TableRow>
      <TableCell className="font-medium">{row.device_user_id}</TableCell>
      <TableCell>{row.punch_count}</TableCell>
      <TableCell>{formatIstTime(row.first_punch_at)}</TableCell>
      <TableCell>
        {hasOut ? (
          formatIstTime(row.last_punch_at)
        ) : (
          <span className="text-muted-foreground">No out punch</span>
        )}
      </TableCell>
      <TableCell>
        {row.employee_id ? (
          <span className="text-sm">{mappedLabel}</span>
        ) : (
          <select
            aria-label={`Employee for device user ${row.device_user_id}`}
            value={current}
            disabled={!canManage}
            onChange={(event) => onDraftChange(event.target.value)}
            className="h-9 w-full max-w-xs rounded-lg border border-input bg-transparent px-2 text-sm"
          >
            <option value="">Not mapped yet</option>
            {employeeOptions
              .filter((employee) => employee.status === "active")
              .map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.employee_code} · {employee.full_name}
                </option>
              ))}
          </select>
        )}
      </TableCell>
      <TableCell className="text-right">
        {row.employee_id ? (
          <StatusBadge tone="success">Mapped</StatusBadge>
        ) : (
          <Button
            type="button"
            size="sm"
            disabled={!canManage || !changed || saving}
            onClick={() => onSave(current)}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        )}
      </TableCell>
    </TableRow>
  )
}

/**
 * Label for a mapped employee: "EMP-0026 · Name". Falls back to a dash when the employee
 * isn't in the directory the user can read.
 * @param employee - Directory row, if loaded
 * @returns Display text
 */
function formatEmployeeLabel(
  employee: { employee_code: string; full_name: string } | undefined,
): string {
  return employee ? `${employee.employee_code} · ${employee.full_name}` : "—"
}
