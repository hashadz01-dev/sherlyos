/**
 * Schedule one delivery note: pick the delivery day and the delivery person.
 *
 * Both are pre-filled from the shop's route: the day is the route's next delivery weekday and the
 * person is the one who carries that route list. The Office Manager can change either. A shop on
 * several routes shows each one with its next day; the earliest is chosen first.
 *
 * Which values come from the route and which were typed over is tracked as "overrides", so the
 * form follows the suggestion until the user decides otherwise, with no effect-driven state sync.
 */
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  deliveryScheduleKeys,
  getDeliveryScheduleSuggestion,
  listDeliveryPersons,
  scheduleDeliveryNote,
  scheduleIdempotencyKey,
  type ScheduleRow,
} from "@/lib/delivery-schedule/api"
import {
  businessToday,
  deliveryDayProblem,
  earliestDeliveryDay,
  formatDay,
  sendDayFor,
} from "@/lib/delivery-schedule/rules"
import { notify } from "@/lib/utilities/notify"

/** Renders nothing until a row is chosen; a fresh form (and key) is mounted for every note. */
export function ScheduleNoteDialog({
  row,
  onClose,
}: {
  row: ScheduleRow | null
  onClose: () => void
}) {
  if (!row) return null
  return <ScheduleForm key={row.delivery_note_id} row={row} onClose={onClose} />
}

function ScheduleForm({ row, onClose }: { row: ScheduleRow; onClose: () => void }) {
  const queryClient = useQueryClient()
  // One key per open dialog: a double click replays instead of scheduling twice.
  const [idempotencyKey] = useState(() => scheduleIdempotencyKey("dn-schedule"))
  const [dateOverride, setDateOverride] = useState<string | null>(null)
  const [personOverride, setPersonOverride] = useState<string | null>(null)
  // undefined = follow the suggestion; "" = no route (date chosen by hand).
  const [routeOverride, setRouteOverride] = useState<string | undefined>(undefined)

  const suggestion = useQuery({
    queryKey: deliveryScheduleKeys.suggestion(row.delivery_note_id),
    queryFn: () => getDeliveryScheduleSuggestion(row.delivery_note_id),
  })
  const persons = useQuery({
    queryKey: deliveryScheduleKeys.persons,
    queryFn: listDeliveryPersons,
  })

  const routes = suggestion.data?.routes ?? []
  const routeId =
    routeOverride ?? row.delivery_route_id ?? suggestion.data?.suggested?.route_id ?? ""
  const route = routes.find((candidate) => candidate.route_id === routeId) ?? null

  const date = dateOverride ?? row.delivery_date ?? route?.next_date ?? ""
  const personId = personOverride ?? row.delivery_person_id ?? route?.delivery_person_id ?? ""

  const dateProblem = deliveryDayProblem(date)
  const personProblem = personId ? null : "Choose the delivery person."
  const blocked = dateProblem !== null || personProblem !== null
  const sendDay = dateProblem === null ? sendDayFor(date) : null
  const sendDayPassed = sendDay !== null && sendDay < businessToday()

  /**
   * Choosing a route re-applies that route's day and person, replacing earlier hand edits.
   * Where the route has no day or no mapped person the current value is kept, so a reschedule
   * never falls back to the previously stored date by accident.
   */
  function chooseRoute(nextRouteId: string) {
    setRouteOverride(nextRouteId)
    const chosen = routes.find((candidate) => candidate.route_id === nextRouteId)
    setDateOverride(chosen?.next_date ?? date)
    setPersonOverride(chosen?.delivery_person_id ?? personId)
  }

  const schedule = useMutation({
    mutationFn: () =>
      scheduleDeliveryNote({
        noteId: row.delivery_note_id,
        expectedVersion: row.version,
        deliveryOn: date,
        deliveryPerson: personId,
        deliveryRoute: routeId || null,
        idempotencyKey,
      }),
    onSuccess: async () => {
      notify.success(`Scheduled for ${formatDay(date)}.`)
      await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.schedule })
      await queryClient.invalidateQueries({ queryKey: ["delivery-notes"] })
      await queryClient.invalidateQueries({ queryKey: ["delivery-note", row.delivery_note_id] })
      onClose()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const rescheduling = row.delivery_date !== null

  return (
    <AppModal
      open
      onOpenChange={(open) => {
        if (!open && !schedule.isPending) onClose()
      }}
      title={rescheduling ? "Change delivery date" : "Set delivery date"}
      description={`${row.shop_name} · ${row.delivery_note_number} · ${row.total_cases} cases`}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={schedule.isPending}>
            Cancel
          </Button>
          <Button onClick={() => schedule.mutate()} disabled={blocked || schedule.isPending}>
            {rescheduling ? "Save change" : "Schedule delivery"}
          </Button>
        </>
      }
    >
      {suggestion.isLoading ? <LoadingBlock label="Loading the shop's routes" /> : null}
      {suggestion.error ? (
        <p role="alert" className="text-sm text-destructive">
          {suggestion.error.message}
        </p>
      ) : null}

      {suggestion.data ? (
        <div className="grid gap-4">
          {suggestion.data.reason ? (
            <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              {suggestion.data.reason}
            </p>
          ) : null}

          <label className="grid gap-1.5 text-sm font-medium">
            <span>Route</span>
            <select
              aria-label="Route"
              value={routeId}
              onChange={(event) => chooseRoute(event.target.value)}
              className="h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
            >
              <option value="">No route — choose the date by hand</option>
              {routes.map((candidate) => (
                <option key={candidate.route_id} value={candidate.route_id}>
                  {candidate.route_name}
                  {candidate.next_date ? ` — ${formatDay(candidate.next_date)}` : ""}
                </option>
              ))}
            </select>
          </label>

          <label className="grid gap-1.5 text-sm font-medium">
            <span>Delivery date</span>
            <Input
              type="date"
              aria-label="Delivery date"
              value={date}
              min={earliestDeliveryDay()}
              onChange={(event) => setDateOverride(event.target.value)}
              aria-invalid={dateProblem !== null && date !== ""}
              className="h-10"
            />
            {date && dateProblem ? (
              <span role="alert" className="text-sm font-normal text-destructive">
                {dateProblem}
              </span>
            ) : null}
          </label>

          <label className="grid gap-1.5 text-sm font-medium">
            <span>Delivery person</span>
            <select
              aria-label="Delivery person"
              value={personId}
              onChange={(event) => setPersonOverride(event.target.value)}
              disabled={persons.isLoading}
              className="h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
            >
              <option value="">Choose delivery person</option>
              {(persons.data ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.full_name}
                </option>
              ))}
            </select>
            {route?.delivery_person_id && personId === route.delivery_person_id ? (
              <span className="text-sm font-normal text-muted-foreground">
                Filled in from route list {route.route_list ?? route.route_name}.
              </span>
            ) : null}
            {route?.delivery_person_id && personId && personId !== route.delivery_person_id ? (
              <span className="text-sm font-normal text-muted-foreground">
                Different from the route's usual person ({route.delivery_person_name}).
              </span>
            ) : null}
            {persons.error ? (
              <span role="alert" className="text-sm font-normal text-destructive">
                {persons.error.message}
              </span>
            ) : null}
          </label>

          {sendDay ? (
            <p className="text-sm text-muted-foreground">
              {sendDayPassed
                ? `The usual send day (${formatDay(sendDay)}) has passed. Send the run sheet today.`
                : `The run sheet goes to the Godown Manager on ${formatDay(sendDay)}.`}
            </p>
          ) : null}
        </div>
      ) : null}
    </AppModal>
  )
}
