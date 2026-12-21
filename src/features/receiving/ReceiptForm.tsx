import { useState, type FormEvent, type SelectHTMLAttributes } from "react"
import { useQuery } from "@tanstack/react-query"
import { TextField } from "@/components/forms/TextField"
import { Button } from "@/components/ui/button"
import { useUnsavedWorkGuard } from "@/hooks/use-unsaved-work-guard"
import { formatCases, formatRefillReceivingLabel } from "@/features/refill/utils/labels"
import { getStockRefillReceivingReconciliation } from "@/lib/refill/api"
import type { ReceivingOptions } from "@/lib/receiving/api"
import { acceptedCases, productsForReceivingSupplier } from "@/lib/receiving/rules"
import { receiptFormSchema, type ReceiptFormValues } from "@/lib/validations/receiving"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import {
  emptyReceiptLine,
  type ReceiptDraft,
  type ReceiptLineDraft,
} from "@/features/receiving/receipt-draft"

export type { ReceiptDraft, ReceiptLineDraft }

export function ReceiptForm({
  initial,
  options,
  pending,
  submitLabel,
  onSubmit,
}: {
  initial: ReceiptDraft
  options: ReceivingOptions
  pending: boolean
  submitLabel: string
  onSubmit: (values: ReceiptFormValues) => void
}) {
  const [draft, setDraftState] = useState(initial)
  const [errors, setErrors] = useState<string[]>([])
  const [dirty, setDirty] = useState(false)
  // Protect in-progress receiving drafts from PWA skipWaiting reloads.
  useUnsavedWorkGuard("receipt-form", dirty)
  // Any draft mutation marks unsaved work for the PWA update guard.
  const setDraft: typeof setDraftState = (updater) => {
    setDirty(true)
    setDraftState(updater)
  }
  const refillRequests = options.refill_requests ?? []
  const linked = Boolean(draft.refillRequestId)
  const reconciliation = useQuery({
    queryKey: ["refill-receiving", draft.refillRequestId],
    queryFn: () => getStockRefillReceivingReconciliation(draft.refillRequestId),
    enabled: draft.refillRequestId.length > 0,
  })
  const allowedProductIds = new Set(
    (reconciliation.data?.receiving.lines ?? []).map((line) => line.product_id),
  )
  // Keepers have stock.receive, not products.read, so this picker uses the
  // receiving-options RPC catalog rather than search_products.
  // Show only the selected supplier's SKUs; linked receipts also stay on the request.
  const products = productsForReceivingSupplier(
    options.products,
    draft.supplierId,
    linked ? allowedProductIds : undefined,
  )
  // Zones belong to a godown, so location pickers stay locked until that header is chosen.
  const godownSelected = Boolean(draft.godownId)
  const zones = options.zones.filter((zone) => zone.branch_id === draft.godownId)
  const zoneIds = new Set(zones.map((zone) => zone.id))
  const crates = options.crates.filter((crate) => zoneIds.has(crate.zone_id))

  function updateLine(key: string, patch: Partial<ReceiptLineDraft>) {
    setDraft((current) => ({
      ...current,
      lines: current.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    }))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const parsed = receiptFormSchema.safeParse(draft)
    if (!parsed.success) {
      setErrors(parsed.error.issues.map((issue) => issue.message))
      return
    }
    // A receipt is one supplier delivery, so every line must belong to that company.
    const supplierProductIds = new Set(
      productsForReceivingSupplier(options.products, parsed.data.supplierId).map(
        (product) => product.id,
      ),
    )
    if (parsed.data.lines.some((line) => !supplierProductIds.has(line.productId))) {
      setErrors(["Choose products from the selected supplier."])
      return
    }
    // Linked receipts may only credit SKUs that remain on the refill request.
    if (linked && allowedProductIds.size > 0) {
      const extra = parsed.data.lines.filter((line) => !allowedProductIds.has(line.productId))
      if (extra.length > 0) {
        setErrors(["Linked receiving can only use products from the approved refill request."])
        return
      }
    }
    setErrors([])
    onSubmit(parsed.data)
  }

  return (
    <form className="grid gap-4" onSubmit={submit}>
      {refillRequests.length > 0 ? (
        <SelectField
          label="Approved refill request (optional)"
          value={draft.refillRequestId}
          aria-label="Approved refill request"
          onChange={(event) => {
            const nextId = event.target.value
            const next = refillRequests.find((row) => row.id === nextId)
            setDraft((current) => ({
              ...current,
              refillRequestId: nextId,
              godownId: next?.destination_godown_id ?? current.godownId,
              supplierId: next?.supplier_id ?? current.supplierId,
              lines: nextId ? [emptyReceiptLine()] : current.lines,
            }))
            if (!nextId) return
            void getStockRefillReceivingReconciliation(nextId).then((recon) => {
              setDraft((current) => {
                if (current.refillRequestId !== nextId) return current
                const snapshot = recon.receiving
                return {
                  ...current,
                  godownId: recon.destination_godown_id,
                  supplierId: recon.supplier_id,
                  lines:
                    snapshot.lines.length > 0
                      ? snapshot.lines.map((line) => ({
                          ...emptyReceiptLine(),
                          productId: line.product_id,
                          documentCases: String(line.outstanding_cases),
                        }))
                      : [emptyReceiptLine()],
                }
              })
            })
          }}
        >
          <option value="">Unlinked receiving</option>
          {refillRequests.map((request) => (
            <option key={request.id} value={request.id}>
              {request.request_number} · {request.supplier_name} · {formatGodownLabel({ name: request.godown_name })}
            </option>
          ))}
        </SelectField>
      ) : null}
      {linked && reconciliation.data ? (
        <aside className="grid gap-2 rounded-2xl bg-slate-50 p-4 text-sm ring-1 ring-slate-200">
          <p className="font-medium">
            Remaining against {reconciliation.data.request_number}:{" "}
            {formatRefillReceivingLabel(reconciliation.data.receiving.summary.completion_label)}
          </p>
          <p className="text-muted-foreground">
            Outstanding is verified accepted against the request. Reserved includes
            drafts and unverified linked receipts. Damaged cases do not become accepted
            stock.
          </p>
          <ul className="grid gap-1">
            {reconciliation.data.receiving.lines.map((line) => (
              <li key={line.product_id}>
                {line.product_sku}: requested {formatCases(line.requested_cases)}, reserved{" "}
                {formatCases(line.reserved_cases ?? 0)}, verified{" "}
                {formatCases(line.accepted_cases)}, outstanding {formatCases(line.outstanding_cases)}
                {(line.draft_reserved_cases ?? 0) > 0
                  ? `, draft reserved ${formatCases(line.draft_reserved_cases)}`
                  : ""}
                {line.excess_cases > 0 ? `, excess ${formatCases(line.excess_cases)}` : ""}
              </li>
            ))}
          </ul>
        </aside>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <SelectField
          label="Godown"
          value={draft.godownId}
          disabled={linked}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              godownId: event.target.value,
              lines: current.lines.map((line) => ({ ...line, zoneId: "", crateId: "" })),
            }))
          }
        >
          <option value="">Choose a godown</option>
          {options.godowns.map((godown) => (
            <option key={godown.id} value={godown.id}>
              {formatGodownLabel({ code: godown.code, name: godown.name })}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Supplier"
          aria-label="Supplier"
          value={draft.supplierId}
          disabled={linked}
          onChange={(event) => {
            const supplierId = event.target.value
            const supplierProductIds = new Set(
              productsForReceivingSupplier(options.products, supplierId).map(
                (product) => product.id,
              ),
            )
            setDraft((current) => ({
              ...current,
              supplierId,
              // Drop lines that belonged to the previous supplier.
              lines: current.lines.map((line) =>
                supplierProductIds.has(line.productId)
                  ? line
                  : { ...line, productId: "", sellingPricePerPiece: "" },
              ),
            }))
          }}
        >
          <option value="">Choose a supplier</option>
          {options.suppliers.map((supplier) => (
            <option key={supplier.id} value={supplier.id}>
              {supplier.name}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Supplier document reference"
          value={draft.documentReference}
          onChange={(event) =>
            setDraft((current) => ({ ...current, documentReference: event.target.value }))
          }
        />
        <TextField
          label="Received date"
          type="date"
          value={draft.receivedDate}
          onChange={(event) =>
            setDraft((current) => ({ ...current, receivedDate: event.target.value }))
          }
        />
      </div>
      {/* Notes stay on the draft payload so editing a saved receipt does not clear them. */}
      <div className="grid gap-3">
        {draft.lines.map((line, index) => {
          const lineCrates = crates.filter((crate) => crate.zone_id === line.zoneId)
          const counted = Number(line.countedCases)
          const damaged = Number(line.damagedCases)
          const accepted =
            Number.isInteger(counted) && Number.isInteger(damaged) && damaged <= counted
              ? String(acceptedCases(counted, damaged))
              : "—"
          return (
            // Keep layout on an inner wrapper — fieldset + display:grid + legend
            // collapses row gaps in Chromium (Product vs Destination crate).
            <fieldset key={line.key} className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
              <legend className="float-left mb-3 w-full px-1 text-sm font-medium">
                Product {index + 1}
              </legend>
              <div className="grid clear-both gap-3">
                <div className="grid gap-4 md:grid-cols-2 md:items-start">
                  <SelectField
                    label="Product"
                    value={line.productId}
                    disabled={!draft.supplierId}
                    onChange={(event) => {
                      const productId = event.target.value
                      const product = products.find((row) => row.id === productId)
                      const catalogSell = formatPiecePriceInput(
                        product?.current_selling_price_per_piece,
                      )
                      updateLine(line.key, {
                        productId,
                        // Prefill the current default piece sell rate; keepers can still edit it.
                        sellingPricePerPiece: catalogSell || line.sellingPricePerPiece,
                      })
                    }}
                  >
                    <option value="">
                      {draft.supplierId ? "Choose a product" : "Choose a supplier first"}
                    </option>
                    {products.map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.name} ({product.sku})
                      </option>
                    ))}
                  </SelectField>
                  <SelectField
                    label="Zone"
                    value={line.zoneId}
                    disabled={!godownSelected}
                    onChange={(event) =>
                      updateLine(line.key, { zoneId: event.target.value, crateId: "" })
                    }
                  >
                    <option value="">
                      {godownSelected ? "Choose a zone" : "Choose a godown first"}
                    </option>
                    {zones.map((zone) => (
                      <option key={zone.id} value={zone.id}>
                        {zone.name}
                      </option>
                    ))}
                  </SelectField>
                  <SelectField
                    label="Destination crate"
                    value={line.crateId}
                    // Crates sit inside a zone, so this list opens only after zone is chosen.
                    disabled={!line.zoneId}
                    onChange={(event) => updateLine(line.key, { crateId: event.target.value })}
                  >
                    <option value="">
                      {line.zoneId
                        ? "Choose a crate"
                        : godownSelected
                          ? "Choose a zone first"
                          : "Choose a godown first"}
                    </option>
                    {lineCrates.map((crate) => (
                      <option key={crate.id} value={crate.id}>
                        {crate.code}
                      </option>
                    ))}
                  </SelectField>
                  <TextField
                    label="Document cases"
                    inputMode="numeric"
                    value={line.documentCases}
                    onChange={(event) => updateLine(line.key, { documentCases: event.target.value })}
                  />
                  <TextField
                    label="Counted cases"
                    inputMode="numeric"
                    value={line.countedCases}
                    onChange={(event) => updateLine(line.key, { countedCases: event.target.value })}
                  />
                  <TextField
                    label="Damaged cases"
                    inputMode="numeric"
                    value={line.damagedCases}
                    onChange={(event) => updateLine(line.key, { damagedCases: event.target.value })}
                  />
                  <TextField
                    label="Buying price per piece (INR)"
                    inputMode="decimal"
                    value={line.buyingPricePerPiece}
                    onChange={(event) =>
                      updateLine(line.key, { buyingPricePerPiece: event.target.value })
                    }
                  />
                  <TextField
                    label="Selling price per piece (INR)"
                    inputMode="decimal"
                    value={line.sellingPricePerPiece}
                    onChange={(event) =>
                      updateLine(line.key, { sellingPricePerPiece: event.target.value })
                    }
                  />
                  {(() => {
                    const product = products.find((row) => row.id === line.productId)
                    const pack = Number(product?.billed_units_per_case)
                    if (!product || !Number.isFinite(pack) || pack <= 0) return null
                    return (
                      <p className="text-xs font-normal text-muted-foreground md:col-span-2">
                        {pack} {product.billing_unit || "pieces"} per case. Buying and selling
                        prices are recorded per piece at receive time.
                      </p>
                    )
                  })()}
                  {/* Match SelectField/TextField label + control rhythm so the read-only cell aligns. */}
                  <div className="grid gap-2 text-sm font-medium leading-none">
                    Accepted cases
                    <span className="flex h-10 items-center rounded-lg bg-slate-50 px-2.5 font-medium">
                      {accepted}
                    </span>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      lines: current.lines.filter((entry) => entry.key !== line.key),
                    }))
                  }
                >
                  Remove product
                </Button>
              </div>
            </fieldset>
          )
        })}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            setDraft((current) => ({ ...current, lines: [...current.lines, emptyReceiptLine()] }))
          }
        >
          Add product
        </Button>
        <Button type="submit" disabled={pending}>
          {submitLabel}
        </Button>
      </div>
      {errors.length > 0 ? (
        <ul role="alert" className="grid gap-1 text-sm text-destructive">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      ) : null}
    </form>
  )
}

/** Catalog amounts may arrive with 4 decimals; receiving stores 2. */
function formatPiecePriceInput(value: number | string | null | undefined) {
  if (value == null || value === "") return ""
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount <= 0) return ""
  return amount.toFixed(2)
}

function SelectField({
  label,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  // leading-none matches TextField's Label so paired columns share input baselines.
  return (
    <label className="grid gap-2 text-sm font-medium leading-none">
      {label}
      <select
        className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal leading-normal"
        {...props}
      >
        {children}
      </select>
    </label>
  )
}
