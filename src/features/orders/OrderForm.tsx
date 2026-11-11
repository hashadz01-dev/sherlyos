import { useMemo, useState } from "react"
import { ProductSearchField } from "@/components/forms/ProductSearchField"
import { Button } from "@/components/ui/button"
import { activeOperationalBranches } from "@/lib/branches/operational"
import type {
  OrderCatalogBranch,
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
import { formatGodownLabel } from "@/lib/warehouse/labels"

export type OrderFormValues = {
  shopId: string
  branchId: string
  source: OrderSource
  sourceReference: string
  notes: string
  lines: OrderLineInput[]
}

type DraftLine = {
  product_id: string
  cases: number
  pieces: number
  units_per_case: number | null
}

const sources: { value: OrderSource; label: string }[] = [
  { value: "salesperson", label: "Salesperson" },
  { value: "accounts", label: "Accounts" },
  { value: "telecalling", label: "Telecalling" },
  { value: "enquiry", label: "Enquiry" },
]

function toDraftLines(lines: OrderLineInput[]): DraftLine[] {
  if (lines.length === 0) {
    return [{ product_id: "", cases: 1, pieces: 0, units_per_case: null }]
  }
  return lines.map((line) => ({
    product_id: line.product_id,
    cases: line.requested_cases,
    pieces: 0,
    units_per_case: null,
  }))
}

export function OrderForm({
  shops,
  branches,
  products,
  initial,
  submitLabel,
  pending,
  error,
  onSubmit,
  /** Salesperson capture: shop + lines only; godown/source are filled automatically. */
  simplified = false,
}: {
  shops: OrderCatalogShop[]
  branches: OrderCatalogBranch[]
  products: OrderCatalogProduct[]
  initial: OrderFormValues
  submitLabel: string
  pending: boolean
  error: string | null
  onSubmit: (values: OrderFormValues) => void
  simplified?: boolean
}) {
  const activeBranches = activeOperationalBranches(branches)
  const defaultBranchId =
    initial.branchId || (activeBranches[0] ? activeBranches[0].id : "")

  const [shopId, setShopId] = useState(initial.shopId)
  const [branchId, setBranchId] = useState(defaultBranchId)
  const [source, setSource] = useState<OrderSource>(
    simplified ? "salesperson" : initial.source,
  )
  const [sourceReference, setSourceReference] = useState(
    simplified ? "" : initial.sourceReference,
  )
  const [notes, setNotes] = useState(initial.notes)
  const [lines, setLines] = useState<DraftLine[]>(() => toDraftLines(initial.lines))

  const activeShops = shops.filter((shop) => shop.is_active)
  // Catalog prop is retained so existing loaders keep compiling; the picker
  // searches server-side and no longer maps this array.
  void products

  const resolvedLines = useMemo(() => {
    return lines.map((line) => ({
      product_id: line.product_id,
      requested_cases: requestedCasesFromCapture({
        cases: line.cases,
        pieces: line.pieces,
        unitsPerCase: line.units_per_case,
      }),
      valid: captureLineIsValid({
        productId: line.product_id,
        cases: line.cases,
        pieces: line.pieces,
        unitsPerCase: line.units_per_case,
      }),
      piecesNeedPack: line.pieces > 0 && line.units_per_case == null,
    }))
  }, [lines])

  const effectiveBranchId = simplified ? defaultBranchId || branchId : branchId
  const valid =
    shopId !== "" &&
    effectiveBranchId !== "" &&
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
          branchId: effectiveBranchId,
          source: simplified ? "salesperson" : source,
          sourceReference: simplified ? "" : sourceReference,
          notes,
          lines: resolvedLines.map((line) => ({
            product_id: line.product_id,
            requested_cases: line.requested_cases as number,
          })),
        })
      }}
    >
      <label className="grid gap-1 text-sm">
        Shop
        <select
          className="rounded-xl border bg-card px-3 py-2"
          value={shopId}
          onChange={(event) => setShopId(event.target.value)}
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
          Fulfilling godown
          <select
            className="rounded-xl border bg-card px-3 py-2"
            value={branchId}
            onChange={(event) => setBranchId(event.target.value)}
            required
          >
            <option value="">Select a godown</option>
            {activeBranches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {formatGodownLabel({ code: branch.code, name: branch.name })}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {!simplified ? (
        <label className="grid gap-1 text-sm">
          Source
          <select
            className="rounded-xl border bg-card px-3 py-2"
            value={source}
            onChange={(event) => setSource(event.target.value as OrderSource)}
          >
            {sources.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {!simplified ? (
        <label className="grid gap-1 text-sm">
          Source reference
          <input
            className="rounded-xl border bg-card px-3 py-2"
            value={sourceReference}
            onChange={(event) => setSourceReference(event.target.value)}
            maxLength={80}
          />
        </label>
      ) : null}

      <fieldset className="grid gap-3">
        <legend className="text-sm font-medium">Lines</legend>
        {lines.map((line, index) => {
          const resolved = resolvedLines[index]
          return (
            <div key={index} className="grid gap-2">
              <div className="grid items-start gap-2 sm:grid-cols-[1fr_6rem_6rem_auto]">
                <ProductSearchField
                  label="Product"
                  value={line.product_id}
                  required
                  onChange={(productId, product) => {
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
                <label className="grid gap-1 text-sm">
                  Cases
                  <input
                    type="number"
                    min={0}
                    max={1000000}
                    className="h-10 rounded-xl border bg-card px-3 py-2"
                    value={line.cases}
                    onChange={(event) => {
                      const next = Number(event.target.value)
                      setLines((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? {
                                ...item,
                                cases: Number.isFinite(next) ? Math.max(0, next) : 0,
                              }
                            : item,
                        ),
                      )
                    }}
                  />
                </label>
                <label className="grid gap-1 text-sm">
                  Pieces
                  <input
                    type="number"
                    min={0}
                    max={1000000}
                    className="h-10 rounded-xl border bg-card px-3 py-2"
                    value={line.pieces}
                    onChange={(event) => {
                      const next = Number(event.target.value)
                      setLines((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? {
                                ...item,
                                pieces: Number.isFinite(next) ? Math.max(0, next) : 0,
                              }
                            : item,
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
                    onClick={() =>
                      setLines((current) =>
                        current.filter((_, itemIndex) => itemIndex !== index),
                      )
                    }
                  >
                    Remove
                  </Button>
                </div>
              </div>
              {resolved?.piecesNeedPack ? (
                <p className="text-xs text-destructive">
                  This product has no pack size, so pieces cannot be converted.
                  Enter whole cases only.
                </p>
              ) : null}
              {line.product_id &&
              line.units_per_case != null &&
              (line.cases > 0 || line.pieces > 0) &&
              resolved?.requested_cases != null ? (
                <p className="text-xs text-muted-foreground">
                  Posts as {resolved.requested_cases} case
                  {resolved.requested_cases === 1 ? "" : "s"}
                  {line.units_per_case
                    ? ` (${line.units_per_case} pieces per case)`
                    : ""}
                  .
                </p>
              ) : null}
            </div>
          )
        })}
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            setLines((current) => [
              ...current,
              { product_id: "", cases: 1, pieces: 0, units_per_case: null },
            ])
          }
        >
          Add line
        </Button>
      </fieldset>

      <label className="grid gap-1 text-sm">
        Notes <span className="font-normal text-muted-foreground">(optional)</span>
        <textarea
          className="min-h-24 rounded-xl border bg-card px-3 py-2"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          maxLength={500}
        />
      </label>

      {simplified && !defaultBranchId ? (
        <p role="alert" className="text-sm text-destructive">
          No active godown is available to fulfill this order. Ask an
          administrator to activate a godown.
        </p>
      ) : null}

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
