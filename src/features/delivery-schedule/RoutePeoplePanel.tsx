/**
 * Route lists → delivery person.
 *
 * Every route list (Tom, Liji, Mahin Manoj, Arun…) is carried by one delivery person. This is the
 * name that fills in automatically when the Office Manager schedules a delivery note, so it is
 * set here once instead of on every order. Changes save as soon as a person is picked.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import {
  deliveryScheduleKeys,
  listDeliveryPersons,
  listRouteDeliveryPersons,
  setRouteListDeliveryPerson,
} from "@/lib/delivery-schedule/api"
import { notify } from "@/lib/utilities/notify"

export function RoutePeoplePanel({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient()
  const lists = useQuery({
    queryKey: deliveryScheduleKeys.routePeople,
    queryFn: listRouteDeliveryPersons,
  })
  const people = useQuery({
    queryKey: deliveryScheduleKeys.persons,
    queryFn: listDeliveryPersons,
    enabled: canEdit,
  })

  const save = useMutation({
    mutationFn: (input: { routeList: string; personId: string | null }) =>
      setRouteListDeliveryPerson(input.routeList, input.personId),
    onSuccess: async (rows) => {
      // The RPC returns the refreshed list, so the table updates without another round trip.
      queryClient.setQueryData(deliveryScheduleKeys.routePeople, rows)
      // Suggestions were built from the old mapping.
      await queryClient.invalidateQueries({ queryKey: ["delivery-schedule-suggestion"] })
      notify.success("Delivery person saved.")
    },
    onError: (error: Error) => notify.error(error.message),
  })

  if (lists.isLoading) return <LoadingBlock label="Loading route lists" />
  if (lists.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {lists.error.message}
      </p>
    )
  }
  if ((lists.data ?? []).length === 0) {
    return (
      <EmptyState
        title="No route lists yet"
        description="Add routes with a route list in Routes, then choose who delivers each list here."
      />
    )
  }

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        Set who carries each route list (Tom, Liji, Mahin Manoj, Arun). When the Office Manager sends a
        delivery note, that person and the shop's next route day fill in automatically and the
        note joins that day's draft run sheet. Waiting notes for this list are filled when you
        save. You can still change the person on any note.
      </p>
      {people.error ? (
        <p role="alert" className="text-sm text-destructive">
          {people.error.message}
        </p>
      ) : null}
      <ul className="grid gap-2">
        {(lists.data ?? []).map((list) => (
          <li
            key={list.route_list}
            className="flex flex-col gap-2 rounded-2xl bg-card p-4 ring-1 ring-border sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="font-medium">{list.route_list}</p>
              <p className="text-sm text-muted-foreground">
                {list.route_count} {list.route_count === 1 ? "route" : "routes"}
              </p>
            </div>
            {canEdit ? (
              <label className="grid gap-1 text-sm font-medium sm:w-64">
                <span className="leading-none">Delivery person for {list.route_list}</span>
                <select
                  aria-label={`Delivery person for ${list.route_list}`}
                  value={list.delivery_person_id ?? ""}
                  disabled={save.isPending || people.isLoading}
                  onChange={(event) =>
                    save.mutate({
                      routeList: list.route_list,
                      personId: event.target.value || null,
                    })
                  }
                  className="h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                >
                  <option value="">Not set</option>
                  {(people.data ?? []).map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.full_name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="text-sm">{list.delivery_person_name ?? "Not set"}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
