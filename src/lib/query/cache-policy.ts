/**
 * Shared TanStack Query freshness for catalogs that change only when masters
 * are edited. Operational lists keep the client default (short staleTime).
 */
export const CATALOG_STALE_MS = 5 * 60_000
export const CATALOG_GC_MS = 30 * 60_000

export const catalogQuery = {
  staleTime: CATALOG_STALE_MS,
  gcTime: CATALOG_GC_MS,
} as const

/** Access, holidays, and shifts change less often than punches or orders. */
export const referenceQuery = {
  staleTime: 60_000,
  gcTime: CATALOG_GC_MS,
} as const
