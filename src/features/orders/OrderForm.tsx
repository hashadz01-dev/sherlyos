import { useEffect, useMemo, useState } from "react"
import { ProductSearchField } from "@/components/forms/ProductSearchField"
import { Button } from "@/components/ui/button"
import { OrderVoiceNoteField } from "@/features/orders/components/OrderVoiceNoteField"
import { useUnsavedWorkGuard } from "@/hooks/use-unsaved-work-guard"
import { getProducts } from "@/lib/masters/product-search"
import type {
  OrderCatalogProduct,
  OrderCatalogRoute,
  OrderCatalogShop,
  OrderLineInput,
  OrderProductCompany,
  OrderShopRouteMembership,
  OrderSource,
} from "@/lib/orders/api"
import {
  captureLineIsValid,
  parseUnitsPerCase,
  requestedCasesFromCapture,
} from "@/lib/orders/line-quantity"
import {
  UNASSIGNED_ROUTE_ID,
  resolveInitialRouteId,
  routeOptionLabel,
} from "@/lib/orders/route-filter"

export type OrderFormValues = {
  shopId: string
  source: OrderSource
  notes: string
  lines: OrderLineInput[]
  /** Fresh recording to upload after save; null means no new take. */
  voiceNoteBlob: Blob | null
  /** When editing, true if the taker removed the previously saved voice note. */
  clearVoiceNote: boolean
}

type DraftLine = {
  /** Supplier company that narrows the product list for this line. */
  supplierId: string
  product_id: string
  /** Raw text so empty/backspace works; leading zeros are not forced. */
  casesText: string
  piecesText: string
  units_per_case: number | null
}

function emptyDraftLine(): DraftLine {
  return {
    supplierId: "",
    product_id: "",
    casesText: "1",
    piecesText: "",
    units_per_case: null,
  }
}

const sources: { value: OrderSource; label: string }[] = [
  { value: "salesperson", label: "Salesperson" },
  { value: "accounts", label: "Accounts" },
  { value: "telecalling", label: "Telecalling" },
  { value: "enquiry", label: "Enquiry" },
]

/** Digits only; empty string stays empty so the field can be cleared. */
function sanitizeQtyText(raw: string) {
  if (raw === "") return ""
  if (!/^\d{0,7}$/.test(raw)) return null
  // Drop a single leading zero once more digits are typed (010 → 10).
  if (raw.length > 1 && raw.startsWith("0")) return raw.replace(/^0+/, "") || "0"
  return raw
}

function qtyFromText(text: string) {
  if (text.trim() === "") return 0
  const next = Number(text)
  return Number.isFinite(next) ? Math.max(0, Math.floor(next)) : 0
}

function toDraftLines(lines: OrderLineInput[]): DraftLine[] {
  if (lines.length === 0) return [emptyDraftLine()]
  return lines.map((line) => ({
    supplierId: "",
    product_id: line.product_id,
    casesText: String(line.requested_cases),
    piecesText: "",
    units_per_case: null,
  }))
}

export function OrderForm({
  shops,
  routes,
  memberships,
  companies,
  products,
  initial,
  submitLabel,
  pending,
  error,
  onSubmit,
  /** Capture-only UI: shop + products; source defaults for salesperson. */
  simplified = false,
  /** Existing private path when editing a draft/held order. */
  existingVoiceNotePath = null,
}: {
  shops: OrderCatalogShop[]
  routes: OrderCatalogRoute[]
  memberships: OrderShopRouteMembership[]
  companies: OrderProductCompany[]
  products: OrderCatalogProduct[]
  initial: OrderFormValues
  submitLabel: string
  pending: boolean
  error: string | null
  onSubmit: (values: OrderFormValues) => void
  simplified?: boolean
  existingVoiceNotePath?: string | null
}) {
  const [routeId, setRouteId] = useState(() =>
    resolveInitialRouteId(initial.shopId, routes, memberships),
  )
  const [shopId, setShopId] = useState(initial.shopId)
  const [source, setSource] = useState<OrderSource>(
    simplified ? "salesperson" : initial.source,
  )
  const [notes, setNotes] = useState(initial.notes)
  const [voiceNoteBlob, setVoiceNoteBlob] = useState<Blob | null>(null)
  const [clearVoiceNote, setClearVoiceNote] = useState(false)
  const [lines, setLines] = useState<DraftLine[]>(() => toDraftLines(initial.lines))
  const [dirty, setDirty] = useState(false)
  // Protect in-progress order capture from PWA skipWaiting reloads.
  useUnsavedWorkGuard("order-form", dirty)
  const markDirty = () => setDirty(true)

  // Edit/resume: resolve each line's company from the saved product id.
  useEffect(() => {
    let cancelled = false
    const needing = lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => line.product_id !== "" && line.supplierId === "")
    if (needing.length === 0) return

    void (async () => {
      const products = await getProducts(needing.map(({ line }) => line.product_id))
      const byId = new Map(products.map((product) => [product.id, product]))
      const updates = needing.map(({ line, index }) => {
        const product = byId.get(line.product_id)
        return {
          index,
          supplierId: product?.supplier_id ?? "",
          unitsPerCase: parseUnitsPerCase(product?.billed_units_per_case),
        }
      })
      if (cancelled) return
      setLines((current) =>
        current.map((item, itemIndex) => {
          const hit = updates.find((row) => row.index === itemIndex)
          if (!hit || item.supplierId !== "") return item
          return {
            ...item,
            supplierId: hit.supplierId,
            units_per_case: item.units_per_case ?? hit.unitsPerCase,
          }
        }),
      )
    })()

    return () => {
      cancelled = true
    }
    // Only hydrate from the initial product ids once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const activeShops = useMemo(
    () => shops.filter((shop) => shop.is_active),
    [shops],
  )
  const activeShopIds = useMemo(
    () => new Set(activeShops.map((shop) => shop.id)),
    [activeShops],
  )

  // Only offer routes that still have at least one shop the user can see.
  const selectableRoutes = useMemo(() => {
    const routeIdsWithShops = new Set(
      memberships
        .filter((row) => activeShopIds.has(row.shop_id))
        .map((row) => row.route_id),
    )
    return routes
      .filter((route) => route.is_active && routeIdsWithShops.has(route.id))
      .slice()
      .sort((left, right) => left.sort_order - right.sort_order)
  }, [activeShopIds, memberships, routes])

  const assignedShopIds = useMemo(
    () => new Set(memberships.map((row) => row.shop_id)),
    [memberships],
  )
  const hasUnassignedShops = activeShops.some((shop) => !assignedShopIds.has(shop.id))

  const shopsForRoute = useMemo(() => {
    if (!routeId) return []
    if (routeId === UNASSIGNED_ROUTE_ID) {
      return activeShops
        .filter((shop) => !assignedShopIds.has(shop.id))
        .slice()
        .sort((left, right) => left.name.localeCompare(right.name))
    }
    const byId = new Map(activeShops.map((shop) => [shop.id, shop]))
    return memberships
      .filter((row) => row.route_id === routeId)
      .slice()
      .sort((left, right) => left.visit_sequence - right.visit_sequence)
      .map((row) => byId.get(row.shop_id))
      .filter((shop): shop is OrderCatalogShop => shop != null)
  }, [activeShops, assignedShopIds, memberships, routeId])

  // Catalog prop is retained so existing loaders keep compiling; the picker
  // searches server-side and no longer maps this array.
  void products

  const resolvedLines = useMemo(() => {
    return lines.map((line) => {
      const cases = qtyFromText(line.casesText)
      const pieces = qtyFromText(line.piecesText)
      return {
        product_id: line.product_id,
        cases,
        pieces,
        requested_cases: requestedCasesFromCapture({
          cases,
          pieces,
          unitsPerCase: line.units_per_case,
        }),
        valid: captureLineIsValid({
          productId: line.product_id,
          cases,
          pieces,
          unitsPerCase: line.units_per_case,
        }),
      }
    })
  }, [lines])

  const valid =
    routeId !== "" &&
    shopId !== "" &&
    lines.length > 0 &&
    resolvedLines.every((line) => line.valid)

  return (
    <form
      className="grid max-w-3xl gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!valid) return
        onSubmit({
          shopId,
          source: simplified ? "salesperson" : source,
          notes,
          lines: resolvedLines.map((line) => ({
            product_id: line.product_id,
            requested_cases: line.requested_cases as number,
          })),
          voiceNoteBlob,
          clearVoiceNote,
        })
      }}
    >
      <label className="grid gap-1 text-sm">
        Route
        <select
          className="rounded-xl border bg-card px-3 py-2"
          value={routeId}
          onChange={(event) => {
            markDirty()
            const nextRouteId = event.target.value
            setRouteId(nextRouteId)
            // Changing route invalidates a shop that is not on the new list.
            setShopId("")
          }}
          required
        >
          <option value="">Select a route</option>
          {selectableRoutes.map((route) => (
            <option key={route.id} value={route.id}>
              {routeOptionLabel(route)}
            </option>
          ))}
          {hasUnassignedShops ? (
            <option value={UNASSIGNED_ROUTE_ID}>Unassigned route</option>
          ) : null}
        </select>
      </label>

      <label className="grid gap-1 text-sm">
        Shop
        <select
          className="rounded-xl border bg-card px-3 py-2"
          value={shopId}
          onChange={(event) => {
            markDirty()
            setShopId(event.target.value)
          }}
          required
          disabled={routeId === ""}
        >
          <option value="">
            {routeId === "" ? "Select a route first" : "Select a shop"}
          </option>
          {shopsForRoute.map((shop) => (
            <option key={shop.id} value={shop.id}>
              {shop.name}
            </option>
          ))}
        </select>
      </label>

      {!simplified ? (
        <label className="grid gap-1 text-sm">
          Source
          <select
            className="rounded-xl border bg-card px-3 py-2"
            value={source}
            onChange={(event) => {
              markDirty()
              setSource(event.target.value as OrderSource)
            }}
          >
            {sources.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <fieldset className="grid gap-3">
        <legend className="text-sm font-medium">Products</legend>
        {lines.map((line, index) => {
          const resolved = resolvedLines[index]
          const companyReady = line.supplierId !== ""
          return (
            <div key={index} className="grid gap-2 rounded-xl border border-border/70 p-3">
              <label className="grid gap-1 text-sm">
                Company
                <select
                  className="rounded-xl border bg-card px-3 py-2"
                  value={line.supplierId}
                  onChange={(event) => {
                    markDirty()
                    const nextSupplierId = event.target.value
                    setLines((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index
                          ? {
                              ...item,
                              supplierId: nextSupplierId,
                              // Company change drops a product that is no longer in scope.
                              product_id: "",
                              units_per_case: null,
                            }
                          : item,
                      ),
                    )
                  }}
                  required
                >
                  <option value="">Select a company</option>
                  {companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </select>
              </label>

              {/* One row of matching cubes: Product · Cases · Pieces · Remove */}
              <div className="grid items-end gap-2 sm:grid-cols-[1fr_auto]">
                <ProductSearchField
                  label="Product"
                  value={line.product_id}
                  supplierId={companyReady ? line.supplierId : null}
                  disabled={!companyReady}
                  required
                  inputClassName="h-10 w-full rounded-xl border border-slate-300 bg-card px-3 py-2 text-sm shadow-none outline-none focus-visible:border-slate-400"
                  onChange={(productId, product) => {
                    markDirty()
                    setLines((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index
                          ? {
                              ...item,
                              product_id: productId,
                              // Keep company in sync if search returns a supplier id.
                              supplierId: product?.supplier_id || item.supplierId,
                              units_per_case: parseUnitsPerCase(
                                product?.billed_units_per_case,
                              ),
                            }
                          : item,
                      ),
                    )
                  }}
                />
                <div className="flex items-end gap-3">
                  {/* Separate closed boxes — not a joined bar with a mid divider */}
                  <label className="grid w-[5.5rem] gap-1 text-sm">
                    Cases
                    <input
                      inputMode="numeric"
                      pattern="[0-9]*"
                      className="h-10 w-full rounded-xl border border-slate-300 bg-card px-3 py-2 shadow-none outline-none focus-visible:border-slate-400"
                      value={line.casesText}
                      placeholder="0"
                      onChange={(event) => {
                        const next = sanitizeQtyText(event.target.value)
                        if (next == null) return
                        markDirty()
                        setLines((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, casesText: next } : item,
                          ),
                        )
                      }}
                    />
                  </label>
                  <label className="grid w-[5.5rem] gap-1 text-sm">
                    Pieces
                    <input
                      inputMode="numeric"
                      pattern="[0-9]*"
                      className="h-10 w-full rounded-xl border border-slate-300 bg-card px-3 py-2 shadow-none outline-none focus-visible:border-slate-400"
                      value={line.piecesText}
                      placeholder="0"
                      onChange={(event) => {
                        const next = sanitizeQtyText(event.target.value)
                        if (next == null) return
                        markDirty()
                        setLines((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, piecesText: next } : item,
                          ),
                        )
                      }}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10"
                    disabled={lines.length === 1}
                    onClick={() => {
                      markDirty()
                      setLines((current) =>
                        current.filter((_, itemIndex) => itemIndex !== index),
                      )
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </div>
              {line.product_id &&
              ((resolved?.cases ?? 0) > 0 || (resolved?.pieces ?? 0) > 0) &&
              resolved?.requested_cases != null ? (
                <p className="text-xs text-muted-foreground">
                  Posts as {resolved.requested_cases} case
                  {resolved.requested_cases === 1 ? "" : "s"}
                  {line.units_per_case
                    ? ` (${line.units_per_case} pieces per case)`
                    : " (no pack size; pieces count as units)"}
                  .
                </p>
              ) : null}
            </div>
          )
        })}
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            markDirty()
            setLines((current) => [...current, emptyDraftLine()])
          }}
        >
          Add products
        </Button>
      </fieldset>

      <div className="grid gap-3">
        <label className="grid gap-1 text-sm">
          Notes <span className="font-normal text-muted-foreground">(optional)</span>
          <textarea
            className="min-h-24 rounded-xl border bg-card px-3 py-2"
            value={notes}
            onChange={(event) => {
              markDirty()
              setNotes(event.target.value)
            }}
            maxLength={500}
          />
        </label>
        <OrderVoiceNoteField
          existingPath={existingVoiceNotePath}
          disabled={pending}
          onBlobChange={(blob) => {
            markDirty()
            setVoiceNoteBlob(blob)
            if (blob) setClearVoiceNote(false)
          }}
          onClearExisting={() => {
            markDirty()
            setVoiceNoteBlob(null)
            setClearVoiceNote(true)
          }}
        />
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <Button type="submit" disabled={pending || !valid}>
        {submitLabel}
      </Button>
    </form>
  )
}
