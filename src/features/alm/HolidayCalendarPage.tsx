/**
 * ALM Holiday calendar — list and manage company holidays by year.
 * Create/edit/delete require leave.manage; everyone with leave.read can view.
 */
import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CalendarDays, Pencil, Trash2 } from "lucide-react"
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
  deleteHoliday,
  leaveKeys,
  listHolidays,
  upsertHoliday,
  type Holiday,
} from "@/lib/leave/api"
import { LEAVE_MANAGE, leaveIstYear } from "@/lib/leave/rules"
import { notify } from "@/lib/utilities/notify"

function formatHolidayRange(startsOn: string, endsOn: string): string {
  if (startsOn === endsOn) return startsOn
  return `${startsOn} → ${endsOn}`
}

export function HolidayCalendarPage() {
  useDocumentTitle("Holiday calendar")
  const access = useAccess()
  const canManage = access.can(LEAVE_MANAGE)
  const queryClient = useQueryClient()

  const currentYear = leaveIstYear()
  const yearOptions = useMemo(
    () => [currentYear - 1, currentYear, currentYear + 1, currentYear + 2],
    [currentYear],
  )
  const [year, setYear] = useState(currentYear)
  const [editing, setEditing] = useState<Holiday | null>(null)
  const [startsOn, setStartsOn] = useState("")
  const [endsOn, setEndsOn] = useState("")
  const [name, setName] = useState("")
  const [officeWorking, setOfficeWorking] = useState(false)
  const [notes, setNotes] = useState("")

  const holidays = useQuery({
    queryKey: leaveKeys.holidays(year),
    queryFn: () => listHolidays(year),
  })

  function resetForm() {
    setEditing(null)
    setStartsOn("")
    setEndsOn("")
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
    onSuccess: async () => {
      notify.success(editing ? "Holiday updated" : "Holiday added")
      resetForm()
      await queryClient.invalidateQueries({ queryKey: leaveKeys.all })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const remove = useMutation({
    mutationFn: (id: string) => deleteHoliday(id),
    onSuccess: async () => {
      notify.success("Holiday removed")
      await queryClient.invalidateQueries({ queryKey: leaveKeys.all })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Holiday calendar"
        description="Mark and monitor company holidays by year. Sundays stay weekly offs on employee shifts."
      />

      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1.5 text-sm font-medium">
          <span>Year</span>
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
          {(holidays.data ?? []).length} holiday
          {(holidays.data ?? []).length === 1 ? "" : "s"} in {year}
        </p>
      </div>

      {canManage ? (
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
                  if (!endsOn) setEndsOn(event.target.value)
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
              {editing ? (
                <Button type="button" variant="outline" onClick={resetForm}>
                  Cancel edit
                </Button>
              ) : null}
            </div>
          </form>
        </div>
      ) : null}

      <div className="rounded-2xl bg-card ring-1 ring-border">
        {holidays.isLoading ? (
          <LoadingBlock />
        ) : holidays.isError ? (
          <EmptyState
            icon={CalendarDays}
            title="Holidays could not be loaded"
            description={holidays.error.message}
          />
        ) : (holidays.data ?? []).length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title={`No holidays in ${year}`}
            description={
              canManage
                ? "Add the first holiday for this year using the form above."
                : "Admin has not marked holidays for this year yet."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Dates</TableHead>
                  <TableHead>Notes</TableHead>
                  <TableHead>Office</TableHead>
                  {canManage ? <TableHead className="text-right">Actions</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {(holidays.data ?? []).map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell>{formatHolidayRange(row.starts_on, row.ends_on)}</TableCell>
                    <TableCell className="max-w-xs truncate text-muted-foreground">
                      {row.notes || "—"}
                    </TableCell>
                    <TableCell>
                      {row.office_working ? (
                        <StatusBadge tone="warning">Working</StatusBadge>
                      ) : (
                        <StatusBadge tone="info">Holiday</StatusBadge>
                      )}
                    </TableCell>
                    {canManage ? (
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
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
                            onClick={() => {
                              if (window.confirm(`Remove “${row.name}”?`)) {
                                remove.mutate(row.id)
                              }
                            }}
                          >
                            <Trash2 className="size-4 text-rose-600" />
                          </Button>
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </section>
  )
}
