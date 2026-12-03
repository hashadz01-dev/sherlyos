/**
 * Restock view of the Email inbox: every active supplier as a tile.
 * Choosing one opens the restock compose window: that supplier's email already in To, the template's
 * fields on the left and the filled email on the right (see ComposeMailDialog / restock-templates).
 * A supplier with no email on file still opens the window, with To left empty.
 */
import { useQuery } from "@tanstack/react-query"
import { Mail } from "lucide-react"
import { useAccess } from "@/lib/access/use-access"
import type { RestockSupplier } from "@/lib/emails/compose"
import { loadRows } from "@/lib/masters/api"

export function RestockSuppliers({
  onCompose,
  search = "",
}: {
  onCompose: (supplier: RestockSupplier) => void
  /** Text from the page's search box; narrows the tiles by supplier name or email. */
  search?: string
}) {
  const { can } = useAccess()
  const allowed = can("suppliers.read")

  // Its own query key: other screens cache "suppliers" with different columns.
  const suppliers = useQuery({
    queryKey: ["email-restock-suppliers"],
    enabled: allowed,
    queryFn: () =>
      loadRows<RestockSupplier>("suppliers", "id, name, email, is_active", "name"),
    staleTime: 60_000,
  })

  if (!allowed) {
    return (
      <p className="rounded-lg border border-dashed border-border px-6 py-12 text-center text-sm text-muted-foreground">
        This account cannot read suppliers. Use Compose to write to an address you type in.
      </p>
    )
  }
  if (suppliers.isLoading) {
    return <p className="text-sm text-muted-foreground">Loading suppliers…</p>
  }
  if (suppliers.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {suppliers.error.message || "Could not load suppliers."}
      </p>
    )
  }

  // Inactive suppliers are kept out: restock mail goes to suppliers still being bought from.
  const active = (suppliers.data ?? []).filter((supplier) => supplier.is_active)
  if (active.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-6 py-12 text-center text-sm text-muted-foreground">
        No active suppliers. Add suppliers under Master data.
      </p>
    )
  }

  // Case-insensitive match on name or email, so "avt" or "orders@" both find a supplier.
  const needle = search.trim().toLowerCase()
  const shown = needle
    ? active.filter(
        (supplier) =>
          supplier.name.toLowerCase().includes(needle) ||
          (supplier.email ?? "").toLowerCase().includes(needle),
      )
    : active
  if (shown.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-6 py-12 text-center text-sm text-muted-foreground">
        No supplier matches this search.
      </p>
    )
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Choose a supplier to write a restock email from a template. Their email address is filled in when one is saved.
      </p>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {shown.map((supplier) => (
          <li key={supplier.id}>
            <button
              type="button"
              onClick={() => onCompose(supplier)}
              className="flex h-full w-full flex-col items-start gap-1 rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:border-ring hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <span className="font-medium break-words text-foreground">{supplier.name}</span>
              <span className="flex items-center gap-1.5 text-xs break-all text-muted-foreground">
                <Mail className="size-3.5 shrink-0" aria-hidden="true" />
                {supplier.email?.trim() || "No email on file"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
