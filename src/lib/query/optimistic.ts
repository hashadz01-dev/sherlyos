import type { QueryClient, QueryKey } from "@tanstack/react-query"

type Identified = { id: string }

/**
 * Snapshot matching list queries, apply a local patch, and return a rollback.
 * Callers restore on error and always invalidate after settle.
 */
export async function optimisticPatchLists<T extends Identified>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  patch: (rows: T[]) => T[],
) {
  await queryClient.cancelQueries({ queryKey })
  const previous = queryClient.getQueriesData<T[]>({ queryKey })
  queryClient.setQueriesData<T[]>({ queryKey }, (current) =>
    current ? patch(current) : current,
  )
  return previous
}

export function rollbackPatchedLists<T>(
  queryClient: QueryClient,
  previous: Array<[QueryKey, T[] | undefined]> | undefined,
) {
  for (const [key, data] of previous ?? []) {
    queryClient.setQueryData(key, data)
  }
}
