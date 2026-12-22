/**
 * ALM Holiday calendar — monthly grid (Sundays + company holidays) and year list.
 * Create/edit/delete require leave.manage; leave.read can view.
 */
import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CalendarDays, ChevronLeft, ChevronRight, Pencil, Trash2 } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { findHolidayCoveringDate, isIstSunday } from "@/lib/attendance/overview"
import { istDateKey } from "@/lib/attendance/rules"
import {
  deleteHoliday,
  leaveKeys,
  listHolidays,
  upsertHoliday,
  type Holiday,
} from "@/lib/leave/api"
import {
  WEEKDAY_HEADERS,
  buildMonthGrid,
  formatHolidayDateRange,
  formatMonthHeading,
  parseDateKey,
  shiftMonth,
} from "@/lib/leave/calendar-grid"
import { LEAVE_MANAGE, leaveIstYear } from "@/lib/leave/rules"
import { notify } from "@/lib/utilities/notify"
import { cn } from "cn"

export function HolidayCalendarPage() {
  useDocumentTitle("Holiday calendar")
  const access = useAccess()
  const canManage = access.can(LEAVE_MANAGE)
  const queryClient = useQueryClient()

  const todayKey = istDateKey()
  const todayParts = parseDateKey(todayKey)
  const [year, setYear] = useState(todayParts.year)
  const [month, setMonth] = useState(todayParts.month)
  const [selectedDate, setSelectedDate] = useState(todayKey)

  const [editing, setEditing] = useState<Holiday | null>(null)
  const [startsOn, setStartsOn] = useState(todayKey)
  const [endsOn, setEndsOn] = useState(todayKey)
  const [name, setName] = useState("")
  const [officeWorking, setOfficeWorking] = useState(false)
  const [notes, setNotes] = useState("")
  const [formOpen, setFormOpen] = useState(false)
  /** Holiday waiting for the centered delete confirm; null when the dialog is closed. */
  const [deleteTarget, setDeleteTarget] = useState<Holiday | null>(null)

  const yearOptions = useMemo(
    () => [leaveIstYear() - 1, leaveIstYear(), leaveIstYear() + 1, leaveIstYear() + 2],
    [],
  )

  const holidays = useQuery({
    queryKey: leaveKeys.holidays(year),
    queryFn: () => listHolidays(year),
    staleTime: 5 * 60_000,
  })

  const grid = useMemo(() => buildMonthGrid(year, month), [year, month])
  const rows = holidays.data ?? []

  function resetForm(dateKey = selectedDate) {
    setEditing(null)
    setStartsOn(dateKey)
    setEndsOn(dateKey)
    setName("")
    setOfficeWorking(false)
    setNotes("")
  }

  function startEdit(row: Holiday) {
    setEditing(row)
    setStartsOn(row.starts_on)
    setEndsOn(row.ends_on)
    setName(row.name)
    setOfficeWorking(row.office_working)
    setNotes(row.notes ?? "")
    setFormOpen(true)
    setSelectedDate(row.starts_on)
    const parts = parseDateKey(row.starts_on)
    setYear(parts.year)
    setMonth(parts.month)
  }

  function openAddForDate(dateKey: string) {
    if (!canManage) return
    setSelectedDate(dateKey)
    resetForm(dateKey)
    setFormOpen(true)
  }

  function goMonth(delta: number) {
    const next = shiftMonth(year, month, delta)
    setYear(next.year)
    setMonth(next.month)
  }

  const save = useMutation({
    mutationFn: () =>
      upsertHoliday({
        id: editing?.id ?? null,
        startsOn,
        endsOn: endsOn || startsOn,
        name: name.trim(),
        officeWorking,
        notes: notes.trim() || null,
      }),
    onSuccess: async (row) => {
      notify.success(editing ? "Holiday updated" : "Holiday added")
      resetForm(row.starts_on)
      setFormOpen(false)
      setYear(row.year)
      await queryClient.invalidateQueries({ queryKey: leaveKeys.all })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const remove = useMutation({
    mutationFn: (id: string) => deleteHoliday(id),
    onSuccess: async () => {
      notify.success("Holiday removed")
      setDeleteTarget(null)
      setFormOpen(false)
      resetForm()
      await queryClient.invalidateQueries({ queryKey: leaveKeys.all })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const selectedHoliday = findHolidayCoveringDate(rows, selectedDate)

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Holiday calendar"
        description="Sundays are weekly offs. Click any day to see or mark a company holiday."
      />

      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1.5 text-sm font-medium">
          <span>Year list</span>
          <select
            aria-label="Holiday year"
            value={year}
            onChange={(event) => setYear(Number(event.target.value))}
            className="h-10 min-w-[8rem] rounded-lg border border-input bg-transparent px-2.5 text-sm"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <p className="pb-2 text-sm text-muted-foreground">
          {rows.length} holiday{rows.length === 1 ? "" : "s"} in {year}
        </p>
      </div>

      <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Previous month"
            onClick={() => goMonth(-1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <h2 className="text-base font-semibold text-navy sm:text-lg">
            {formatMonthHeading(year, month)}
          </h2>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Next month"
            onClick={() => goMonth(1)}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <p className="mb-4 text-sm text-muted-foreground">
          Sundays are holidays. Click any day to see what it is, add or change a holiday, or note
          an office-working (red-alert) day.
        </p>

        {holidays.isLoading ? (
          <LoadingBlock />
        ) : holidays.isError ? (
          <EmptyState
            icon={CalendarDays}
            title="Holidays could not be loaded"
            description={holidays.error.message}
          />
        ) : (
          <div className="overflow-x-auto">
            <div className="grid min-w-[36rem] grid-cols-7 gap-1.5">
              {WEEKDAY_HEADERS.map((label) => (
                <div
                  key={label}
                  className="px-1 pb-1 text-center text-[11px] font-semibold tracking-[0.12em] text-muted-foreground"
                >
                  {label}
                </div>
              ))}
              {grid.map((cell, index) => {
                if (!cell.dateKey) {
                  return <div key={`pad-${index}`} className="min-h-[4.5rem] rounded-lg" />
                }
                const holiday = findHolidayCoveringDate(rows, cell.dateKey)
                const sunday = isIstSunday(cell.dateKey)
                const selected = cell.dateKey === selectedDate
                const isToday = cell.dateKey === todayKey
                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    onClick={() => {
                      setSelectedDate(cell.dateKey!)
                      if (holiday) {
                        startEdit(holiday)
                      } else if (canManage) {
                        openAddForDate(cell.dateKey!)
                      }
                    }}
                    className={cn(
                      "flex min-h-[4.5rem] flex-col items-start rounded-lg border px-2 py-1.5 text-left transition",
                      sunday && !holiday && "border-sky-100 bg-sky-50/80",
                      holiday && "border-amber-200 bg-amber-50",
                      !sunday && !holiday && "border-border bg-white hover:bg-slate-50",
                      selected && "ring-2 ring-[#0e6fc4] ring-offset-1",
                      isToday && !selected && "border-[#0e6fc4]/50",
                    )}
                  >
                    <span className="text-sm font-semibold text-navy">{cell.dayOfMonth}</span>
                    {holiday ? (
                      <span className="mt-1 line-clamp-2 text-[10px] leading-tight text-amber-900/80">
                        {holiday.office_working
                          ? `${holiday.name} (working)`
                          : holiday.name}
                      </span>
                    ) : sunday ? (
                      <span className="mt-1 text-[10px] text-sky-800/70">Holiday</span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {selectedHoliday ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Selected {formatHolidayDateRange(selectedHoliday.starts_on, selectedHoliday.ends_on)}:{" "}
            <span className="font-medium text-foreground">{selectedHoliday.name}</span>
            {selectedHoliday.office_working ? " (office working)" : ""}
          </p>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            Selected {formatHolidayDateRange(selectedDate, selectedDate)}
            {isIstSunday(selectedDate) ? " — weekly off (Sunday)." : "."}
          </p>
        )}
      </div>

      {canManage && formOpen ? (
        <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
          <h2 className="text-sm font-semibold text-navy">
            {editing ? "Edit holiday" : "Add holiday"}
          </h2>
          <form
            className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!startsOn || !name.trim()) {
                notify.error("Start date and name are required")
                return
              }
              save.mutate()
            }}
          >
            <label className="grid gap-1.5 text-sm font-medium">
              <span>From</span>
              <input
                type="date"
                required
                value={startsOn}
                onChange={(event) => {
                  setStartsOn(event.target.value)
                  if (!endsOn || endsOn < event.target.value) setEndsOn(event.target.value)
                }}
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              <span>To</span>
              <input
                type="date"
                required
                value={endsOn}
                onChange={(event) => setEndsOn(event.target.value)}
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
              <span>Name</span>
              <input
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Independence Day"
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              />
            </label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input
                type="checkbox"
                checked={officeWorking}
                onChange={(event) => setOfficeWorking(event.target.checked)}
              />
              Office working (red-alert style day)
            </label>
            <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
              <span>Notes</span>
              <input
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              />
            </label>
            <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? "Saving…" : editing ? "Update holiday" : "Add holiday"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setFormOpen(false)
                  resetForm()
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      <div className="rounded-2xl bg-card ring-1 ring-border">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold text-navy">Holidays in {year}</h2>
          {canManage ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                resetForm(selectedDate)
                setFormOpen(true)
              }}
            >
              Add holiday
            </Button>
          ) : null}
        </div>
        {holidays.isLoading ? (
          <LoadingBlock />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title={`No holidays in ${year}`}
            description={
              canManage
                ? "Click a day on the calendar, or use Add holiday, to mark the first one."
                : "Admin has not marked holidays for this year yet."
            }
          />
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium text-navy">
                    {row.name}
                    {row.office_working ? (
                      <span className="ml-1.5 text-sm font-normal text-amber-800">
                        (Office Working)
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {formatHolidayDateRange(row.starts_on, row.ends_on)}
                  </p>
                  {row.notes ? (
                    <p className="mt-1 text-sm text-muted-foreground">{row.notes}</p>
                  ) : null}
                </div>
                {canManage ? (
                  <div className="flex shrink-0 gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Edit ${row.name}`}
                      onClick={() => startEdit(row)}
                    >
                      <Pencil className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Delete ${row.name}`}
                      disabled={remove.isPending}
                      onClick={() => setDeleteTarget(row)}
                    >
                      <Trash2 className="size-4 text-rose-600" />
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <AppModal
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          // Keep the dialog up while the delete RPC is in flight so a second click cannot race.
          if (!open && !remove.isPending) setDeleteTarget(null)
        }}
        title={deleteTarget ? `Remove “${deleteTarget.name}”?` : "Remove holiday?"}
        description="This holiday will be taken off the calendar."
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={remove.isPending}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending || !deleteTarget}
              onClick={() => {
                if (deleteTarget) remove.mutate(deleteTarget.id)
              }}
            >
              {remove.isPending ? "Removing…" : "Remove"}
            </Button>
          </>
        }
      />
    </section>
  )
}
