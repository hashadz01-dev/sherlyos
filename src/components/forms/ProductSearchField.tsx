import { useEffect, useId, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  getProduct,
  getProducts,
  productSearchLabel,
  searchProducts,
  type ProductSearchRow,
} from "@/lib/masters/product-search"

/**
 * Searchable product picker. Results come from search_products, not a 1,000-row dump.
 * Duplicate names stay distinct because options are keyed by id and labeled with SKU.
 * Pass supplierId to browse one company's full active catalog (up to the RPC cap).
 */
export function ProductSearchField({
  label,
  value,
  onChange,
  required = false,
  activeOnly = true,
  supplierId = null,
  disabled = false,
  /** When false, only aria-label is set — avoids a stacked duplicate under a fieldset legend. */
  showLabel = true,
  /** Extra classes on the combobox input (e.g. order-form cube borders). */
  inputClassName,
  error,
}: {
  label: string
  value: string
  onChange: (productId: string, product: ProductSearchRow | null) => void
  required?: boolean
  activeOnly?: boolean
  supplierId?: string | null
  disabled?: boolean
  showLabel?: boolean
  inputClassName?: string
  error?: string
}) {
  const listId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const [typed, setTyped] = useState("")
  const [debounced, setDebounced] = useState("")
  const [open, setOpen] = useState(false)
  // Company-scoped browse needs the full page; unscoped search stays small.
  const resultLimit = supplierId ? 200 : 50

  useEffect(() => {
    const handle = window.setTimeout(() => setDebounced(typed.trim()), 200)
    return () => window.clearTimeout(handle)
  }, [typed])

  // Close only on a real outside click. Scrollbar / option mousedown would
  // otherwise blur the input and collapse the list back to the empty label.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return
      setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    return () => document.removeEventListener("pointerdown", onPointerDown)
  }, [open])

  const queryClient = useQueryClient()
  const selected = useQuery({
    queryKey: ["product-by-id", value],
    queryFn: async () => {
      // Sibling pickers often mount together; reuse one IN query for every missing id.
      const cached = queryClient.getQueryData<ProductSearchRow>(["product-by-id", value])
      if (cached) return cached
      const pending = queryClient
        .getQueryCache()
        .findAll({ queryKey: ["product-by-id"] })
        .map((query) => String(query.queryKey[1] ?? ""))
        .filter(Boolean)
      const ids = [...new Set([value, ...pending])]
      const rows = await getProducts(ids)
      for (const row of rows) {
        queryClient.setQueryData(["product-by-id", row.id], row)
      }
      return rows.find((row) => row.id === value) ?? (await getProduct(value))
    },
    enabled: value !== "",
  })

  const matches = useQuery({
    queryKey: ["product-search", debounced, activeOnly, supplierId, resultLimit],
    queryFn: () =>
      searchProducts({
        query: debounced,
        activeOnly,
        supplierId,
        limit: resultLimit,
      }),
    enabled: open && !disabled,
  })

  const selectedLabel = selected.data ? productSearchLabel(selected.data) : ""
  const display = open ? typed : selectedLabel
  const rows = matches.data ?? []
  const placeholder = disabled
    ? "Select a company first"
    : supplierId
      ? "Type a SKU or name, or scroll the list"
      : "Type a SKU or name"

  return (
    // Dropdown is absolutely positioned so sibling Cases/Pieces cells do not stretch.
    <div ref={rootRef} className="relative grid gap-1">
      <label className="grid gap-1 text-sm">
        {showLabel ? label : null}
        <input
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          disabled={disabled}
          required={required && value === ""}
          className={
            inputClassName ??
            "h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          }
          value={display}
          placeholder={placeholder}
          onFocus={() => {
            if (disabled) return
            setTyped((current) => (open ? current : selectedLabel))
            setOpen(true)
          }}
          onChange={(event) => {
            setTyped(event.target.value)
            setOpen(true)
            if (value) onChange("", null)
          }}
        />
      </label>
      {open && !disabled ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-auto rounded-lg border border-input bg-card text-sm shadow-sm"
          onMouseDown={(event) => event.preventDefault()}
          onWheel={(event) => event.stopPropagation()}
        >
          {matches.isLoading ? (
            <li className="px-2.5 py-2 text-muted-foreground">Searching catalog…</li>
          ) : rows.length === 0 ? (
            <li className="px-2.5 py-2 text-muted-foreground">No matching products</li>
          ) : (
            rows.map((row) => (
              <li key={row.id} role="option" aria-selected={row.id === value}>
                <button
                  type="button"
                  className="w-full px-2.5 py-2 text-left hover:bg-muted"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onChange(row.id, row)
                    setTyped(productSearchLabel(row))
                    setOpen(false)
                  }}
                >
                  {productSearchLabel(row)}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
      {error ? (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  )
}
