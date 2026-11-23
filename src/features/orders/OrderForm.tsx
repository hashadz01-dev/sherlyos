import { useMemo, useState } from "react"
import { ProductSearchField } from "@/components/forms/ProductSearchField"
import { Button } from "@/components/ui/button"
import { OrderVoiceNoteField } from "@/features/orders/components/OrderVoiceNoteField"
import { useUnsavedWorkGuard } from "@/hooks/use-unsaved-work-guard"
import type {
  OrderCatalogProduct,
  OrderCatalogShop,
  OrderLineInput,
  OrderSource,
} from "@/lib/orders/api"
import {
  captureLineIsValid,
  parseUnitsPerCase,
  requestedCasesFromCapture,
} from "@/lib/orders/line-quantity"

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
  product_id: string
  /** Raw text so empty/backspace works; leading zeros are not forced. */
  casesText: string
  piecesText: string
  units_per_case: number | null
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
  if (lines.length === 0) {
    return [{ product_id: "", casesText: "1", piecesText: "", units_per_case: null }]
  }
  return lines.map((line) => ({
    product_id: line.product_id,
    casesText: String(line.requested_cases),
    piecesText: "",
    units_per_case: null,
  }))
}

export function OrderForm({
  shops,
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
  products: OrderCatalogProduct[]
  initial: OrderFormValues
  submitLabel: string
  pending: boolean
  error: string | null
  onSubmit: (values: OrderFormValues) => void
  simplified?: boolean
  existingVoiceNotePath?: string | null
}) {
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

  const activeShops = shops.filter((shop) => shop.is_active)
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
        Shop
        <select
          className="rounded-xl border bg-card px-3 py-2"
          value={shopId}
          onChange={(event) => {
            markDirty()
            setShopId(event.target.value)
          }}
          required
        >
          <option value="">Select a shop</option>
          {activeShops.map((shop) => (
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
          return (
            <div key={index} className="grid gap-2">
              <div className="grid items-start gap-2 sm:grid-cols-[1fr_auto_auto]">
                <ProductSearchField
                  label="Product"
                  value={line.product_id}
                  required
                  onChange={(productId, product) => {
                    markDirty()
                    setLines((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index
                          ? {
                              ...item,
                              product_id: productId,
                              units_per_case: parseUnitsPerCase(
                                product?.billed_units_per_case,
                              ),
                            }
                          : item,
                      ),
                    )
                  }}
                />
                <div className="flex items-start gap-3">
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
                  <div className="flex items-end pt-6">
                    <Button
                      type="button"
                      variant="outline"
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
            setLines((current) => [
              ...current,
              { product_id: "", casesText: "1", piecesText: "", units_per_case: null },
            ])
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
