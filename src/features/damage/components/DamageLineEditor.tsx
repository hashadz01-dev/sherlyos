import { useEffect, useState } from "react"
import { Link } from "react-router"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  inboundQuantityMessage,
  parseCartonQuantity,
  type DraftLine,
} from "@/features/damage/utils/draft"
import { inboundReceiptAvailability } from "@/features/damage/utils/quantities"
import type {
  DamageSourceCatalogs,
  DamageSourceItem,
  DamageStorageLotOption,
} from "@/lib/damage/api"
import {
  formatCasesAndPieces,
  impliedDamageReason,
} from "@/features/damage/utils/labels"
import type { DamageScenario } from "@/lib/damage/rules"

/** Damaged-product source rows stay at ten so a long receipt can be paged. */
const SOURCE_LINE_PAGE_SIZE = 10

export type ClaimingDamageReport = {
  id: string
  report_number: string
  status: string
}

function onHand(
  catalogs: DamageSourceCatalogs,
  crateId: string,
  productId: string,
) {
  return (
    catalogs.balances?.find(
      (row) => row.crate_id === crateId && row.product_id === productId,
    )?.on_hand_cases ?? 0
  )
}

/** Eligible lots for the selected storage crate + product (dual-write catalogs). */
function lotsForGrain(
  catalogs: DamageSourceCatalogs,
  crateId: string,
  productId: string,
): DamageStorageLotOption[] {
  if (!crateId || !productId) return []
  return (catalogs.lots ?? []).filter(
    (lot) => lot.crate_id === crateId && lot.product_id === productId,
  )
}

function formatLotLabel(lot: DamageStorageLotOption, availableLabel: string) {
  const code = lot.manufacturer_lot_code?.trim() || lot.lot_id.slice(0, 8)
  const expiry = lot.expiry_date ? ` · exp ${lot.expiry_date}` : ""
  return `${code}${expiry} · avail ${availableLabel}`
}

export function DamageLineEditor({
  scenario,
  source,
  catalogs,
  lines,
  disabled,
  onChange,
  savedOwnByReceiptLine = {},
  savedOwnByTransitGrain = {},
  claimingReports = [],
}: {
  scenario: DamageScenario
  source: DamageSourceItem | null
  catalogs: DamageSourceCatalogs
  lines: DraftLine[]
  disabled?: boolean
  onChange: (lines: DraftLine[]) => void
  /** Saved quantity on this draft, keyed by receipt line. */
  savedOwnByReceiptLine?: Record<string, number>
  /** Saved quantity on this draft, keyed by product/crate/lot. */
  savedOwnByTransitGrain?: Record<string, number>
  claimingReports?: ClaimingDamageReport[]
}) {
  const inbound = scenario === "refill_supply" || scenario === "unloading"
  const reserved = scenario === "loading" || scenario === "transit"
  const storageLike = scenario === "storage" || scenario === "shop_return"
  // Report notes carry the narrative. The stored line reason comes from the scenario.
  const scenarioReason = impliedDamageReason(scenario)
  const requireStorageLot =
    scenario === "storage" && catalogs.dual_write_enabled === true
  const sourceLines = source?.lines ?? []
  // Damage quantities are whole cases. Each product row still shows the loose piece count.
  function quantityLabel(cases: number, pieces = 0) {
    return formatCasesAndPieces(cases, pieces)
  }
  /** Transit remaining includes this draft's saved cases so an edit does not hide its own quantity. */
  function transitRemaining(
    sourceLine: NonNullable<DamageSourceItem["lines"]>[number],
  ) {
    const listed = sourceLine.remaining_cases ?? sourceLine.reserved_cases ?? 0
    if (scenario !== "transit") return listed
    const grain = `${sourceLine.product_id}:${sourceLine.crate_id ?? ""}:${sourceLine.lot_id ?? ""}`
    const own = savedOwnByTransitGrain[grain] ?? 0
    const reserved = sourceLine.reserved_cases ?? listed + own
    return Math.min(reserved, listed + own)
  }
  const [sourceLinePage, setSourceLinePage] = useState(1)

  // Keep every line on the scenario reason so save still has a stored value.
  useEffect(() => {
    if (!scenarioReason) return
    if (!lines.some((line) => line.damage_reason !== scenarioReason)) return
    onChange(
      lines.map((line) =>
        line.damage_reason === scenarioReason
          ? line
          : { ...line, damage_reason: scenarioReason },
      ),
    )
  }, [lines, onChange, scenarioReason])

  function patch(index: number, partial: Partial<DraftLine>) {
    onChange(
      lines.map((line, current) =>
        current === index ? { ...line, ...partial } : line,
      ),
    )
  }

  function availabilityFor(
    sourceLine: NonNullable<DamageSourceItem["lines"]>[number],
  ) {
    const receiptLineId = sourceLine.receipt_line_id ?? ""
    return inboundReceiptAvailability({
      damagedCases: sourceLine.damaged_cases ?? 0,
      alreadyReported: sourceLine.already_reported ?? 0,
      ownQuantity: savedOwnByReceiptLine[receiptLineId] ?? 0,
    })
  }

  function addFromSourceLine(
    sourceLine: NonNullable<DamageSourceItem["lines"]>[number],
  ) {
    const receiptLineId = sourceLine.receipt_line_id ?? ""
    if (
      receiptLineId &&
      lines.some((line) => line.receipt_line_id === receiptLineId)
    ) {
      return
    }
    const available = inbound
      ? availabilityFor(sourceLine).remaining
      : transitRemaining(sourceLine)
    if (available < 1) return
    onChange([
      ...lines,
      {
        key: crypto.randomUUID(),
        product_id: sourceLine.product_id,
        product_sku: sourceLine.product_sku,
        product_name: sourceLine.product_name,
        quantity_cases: String(available),
        damage_reason: scenarioReason,
        crate_id: sourceLine.crate_id ?? "",
        crate_code: sourceLine.crate_code ?? "",
        lot_id: sourceLine.lot_id ?? "",
        notes: "",
        receipt_line_id: receiptLineId,
      },
    ])
  }

  const shopReturnProducts = catalogs.products ?? []
  // Shop return can only name products already billed on a reviewed invoice.
  const shopReturnHasSoldProducts =
    scenario !== "shop_return" || shopReturnProducts.length > 0
  const sourceLineTotal = sourceLines.length
  const sourceLinePages = Math.max(
    1,
    Math.ceil(sourceLineTotal / SOURCE_LINE_PAGE_SIZE),
  )
  const sourceLinePageSafe = Math.min(sourceLinePage, sourceLinePages)
  const pagedSourceLines = sourceLines.slice(
    (sourceLinePageSafe - 1) * SOURCE_LINE_PAGE_SIZE,
    sourceLinePageSafe * SOURCE_LINE_PAGE_SIZE,
  )

  // A new source starts the product table on the first page.
  useEffect(() => {
    setSourceLinePage(1)
  }, [source?.id])

  useEffect(() => {
    if (sourceLinePage > sourceLinePages) setSourceLinePage(sourceLinePages)
  }, [sourceLinePage, sourceLinePages])

  return (
    <section className="grid min-w-0 max-w-full gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">Damaged products</h2>
        {storageLike ? (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || !shopReturnHasSoldProducts}
            onClick={() =>
              onChange([
                ...lines,
                {
                  key: crypto.randomUUID(),
                  product_id: "",
                  product_sku: "",
                  product_name: "",
                  quantity_cases: "1",
                  damage_reason: scenarioReason,
                  crate_id: "",
                  crate_code: "",
                  lot_id: "",
                  notes: "",
                  receipt_line_id: "",
                },
              ])
            }
          >
            Add product
          </Button>
        ) : null}
      </div>

      {scenario === "shop_return" && !shopReturnHasSoldProducts ? (
        <p className="text-sm text-muted-foreground">
          No products from reviewed invoices for this shop. Complete invoice
          review for sales to this shop before filing a return.
        </p>
      ) : null}

      {inbound || reserved ? (
        <div className="overflow-x-auto rounded-2xl bg-card ring-1 ring-border">
          <table
            aria-label="Damaged product sources"
            className="w-full min-w-[32rem] text-left text-sm"
          >
            <thead className="border-b border-border text-xs tracking-wide text-muted-foreground uppercase">
              <tr>
                <th className="w-full px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">Crate</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">Available</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">Add</th>
              </tr>
            </thead>
            <tbody>
              {pagedSourceLines.map((sourceLine) => (
                <tr
                  key={`${sourceLine.product_id}-${sourceLine.crate_id}-${sourceLine.receipt_line_id ?? ""}`}
                  className="border-b border-border/70 last:border-0"
                >
                  <td className="px-4 py-3">
                    {sourceLine.product_sku} · {sourceLine.product_name}
                  </td>
                  <td className="px-4 py-3">{sourceLine.crate_code ?? "—"}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {quantityLabel(
                      inbound
                        ? availabilityFor(sourceLine).remaining
                        : transitRemaining(sourceLine),
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={
                        disabled ||
                        (inbound && availabilityFor(sourceLine).remaining < 1) ||
                        (reserved && transitRemaining(sourceLine) < 1) ||
                        lines.some(
                          (line) =>
                            line.product_id === sourceLine.product_id &&
                            (line.crate_id || "") === (sourceLine.crate_id ?? "") &&
                            (line.lot_id || "") === (sourceLine.lot_id ?? ""),
                        ) ||
                        Boolean(
                          sourceLine.receipt_line_id &&
                            lines.some(
                              (line) =>
                                line.receipt_line_id ===
                                sourceLine.receipt_line_id,
                            ),
                        )
                      }
                      onClick={() => addFromSourceLine(sourceLine)}
                    >
                      Add
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {(inbound || reserved) && sourceLineTotal > 0 ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {sourceLineTotal.toLocaleString()} product
            {sourceLineTotal === 1 ? "" : "s"}. Page {sourceLinePageSafe} of{" "}
            {sourceLinePages}. {SOURCE_LINE_PAGE_SIZE} per page.
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              aria-label="Previous products"
              disabled={sourceLinePageSafe <= 1 || disabled}
              onClick={() =>
                setSourceLinePage((current) => Math.max(1, current - 1))
              }
            >
              Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-label="Next products"
              disabled={sourceLinePageSafe >= sourceLinePages || disabled}
              onClick={() => setSourceLinePage((current) => current + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}

      {inbound && pagedSourceLines.length > 0
        ? pagedSourceLines.map((sourceLine) => {
            const available = availabilityFor(sourceLine)
            const qtyError = inboundQuantityMessage(
              parseCartonQuantity(
                lines.find(
                  (line) => line.receipt_line_id === sourceLine.receipt_line_id,
                )?.quantity_cases ?? "0",
              ) ?? 0,
              {
                damagedCases: available.damagedCases,
                remaining: available.remaining,
                claimingNumbers: claimingReports.map((row) => row.report_number),
              },
            )
            return (
              <div
                key={sourceLine.receipt_line_id ?? sourceLine.product_id}
                className="grid gap-1 rounded-xl bg-muted/40 px-3 py-2 text-sm"
              >
                <p>
                  Receipt damaged:{" "}
                  {quantityLabel(available.damagedCases)}
                </p>
                <p>
                  Already claimed/reserved:{" "}
                  {quantityLabel(available.claimedByOthers)}
                </p>
                {available.ownQuantity > 0 ? (
                  <p>
                    This draft:{" "}
                    {quantityLabel(available.ownQuantity)}
                  </p>
                ) : null}
                <p>
                  Available to report:{" "}
                  {quantityLabel(available.remaining)}
                </p>
                {claimingReports.length > 0 ? (
                  <p>
                    These damaged cases are already linked to damage report{" "}
                    {claimingReports.map((row, index) => (
                      <span key={row.id}>
                        {index > 0 ? ", " : null}
                        <Link
                          className="underline-offset-4 hover:underline"
                          to={`/damage/${row.id}/edit`}
                        >
                          {row.report_number}
                        </Link>
                      </span>
                    ))}
                    .
                  </p>
                ) : null}
                {qtyError ? (
                  <p role="alert" className="text-destructive">
                    {qtyError}
                  </p>
                ) : null}
              </div>
            )
          })
        : null}

      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">No damaged products yet.</p>
      ) : null}

      <ul className="grid gap-3">
        {lines.map((line, index) => {
          const eligibleLots = lotsForGrain(
            catalogs,
            line.crate_id,
            line.product_id,
          )
          const selectedLot = eligibleLots.find(
            (lot) => lot.lot_id === line.lot_id,
          )
          return (
          <li
            key={line.key}
            className="grid min-w-0 max-w-full gap-3 overflow-hidden rounded-2xl bg-card p-3 ring-1 ring-border md:grid-cols-2"
          >
            {storageLike ? (
              <>
                <Label
                  className={`grid gap-2 text-sm font-medium${
                    scenario === "shop_return" ? " md:col-span-2" : ""
                  }`}
                >
                  Product
                  <select
                    className="h-10 w-full min-w-0 max-w-full rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                    value={line.product_id}
                    disabled={disabled}
                    onChange={(event) => {
                      const product = catalogs.products?.find(
                        (row) => row.id === event.target.value,
                      )
                      // Product change invalidates lot selection for this grain.
                      patch(index, {
                        product_id: event.target.value,
                        product_sku: product?.sku ?? "",
                        product_name: product?.name ?? "",
                        lot_id: "",
                        // Shop return has no crate UI; keep lines crate-free.
                        ...(scenario === "shop_return"
                          ? { crate_id: "", crate_code: "" }
                          : {}),
                      })
                    }}
                  >
                    <option value="">Select product</option>
                    {(scenario === "shop_return"
                      ? shopReturnProducts
                      : (catalogs.products ?? [])
                    ).map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.sku} · {product.name}
                      </option>
                    ))}
                  </select>
                </Label>
                {/* Crate is storage-only; shop return does not locate damage in a crate. */}
                {scenario === "storage" ? (
                  <Label className="grid gap-2 text-sm font-medium">
                    Crate
                    <select
                      className="h-10 w-full min-w-0 max-w-full rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                      value={line.crate_id}
                      disabled={disabled}
                      onChange={(event) => {
                        const crate = catalogs.crates?.find(
                          (row) => row.id === event.target.value,
                        )
                        // Crate change invalidates lot selection for this grain.
                        patch(index, {
                          crate_id: event.target.value,
                          crate_code: crate?.code ?? "",
                          lot_id: "",
                        })
                      }}
                    >
                      <option value="">Select crate</option>
                      {(catalogs.crates ?? []).map((crate) => (
                        <option key={crate.id} value={crate.id}>
                          {crate.code}
                          {crate.zone_code ? ` · ${crate.zone_code}` : ""}
                        </option>
                      ))}
                    </select>
                  </Label>
                ) : null}
                {scenario === "storage" && requireStorageLot ? (
                  <Label className="grid gap-2 text-sm font-medium md:col-span-2">
                    Stock lot
                    <select
                      aria-label="Stock lot"
                      className="h-10 w-full min-w-0 max-w-full rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                      value={line.lot_id}
                      disabled={
                        disabled || !line.product_id || !line.crate_id
                      }
                      onChange={(event) =>
                        patch(index, { lot_id: event.target.value })
                      }
                    >
                      <option value="">
                        {!line.product_id || !line.crate_id
                          ? "Select product and crate first"
                          : eligibleLots.length === 0
                            ? "No eligible lots at this crate"
                            : "Select damaged lot"}
                      </option>
                      {eligibleLots.map((lot) => (
                        <option key={lot.lot_id} value={lot.lot_id}>
                          {formatLotLabel(
                            lot,
                            quantityLabel(lot.available_cases),
                          )}
                        </option>
                      ))}
                    </select>
                  </Label>
                ) : null}
                {scenario === "storage" && line.crate_id && line.product_id ? (
                  <div className="grid gap-1 text-xs text-muted-foreground md:col-span-2">
                    <p>
                      Crate on hand:{" "}
                      {quantityLabel(
                        onHand(catalogs, line.crate_id, line.product_id),
                      )}
                    </p>
                    {requireStorageLot && !line.product_id ? null : null}
                    {requireStorageLot &&
                    line.product_id &&
                    line.crate_id &&
                    eligibleLots.length === 0 ? (
                      <p role="status">
                        No lot balances with available cases for this product in
                        this crate. Reserved or held stock cannot be damaged
                        through storage isolation.
                      </p>
                    ) : null}
                    {selectedLot ? (
                      <p role="status">
                        Lot physical{" "}
                        {quantityLabel(selectedLot.on_hand_cases)}{" "}
                        · reserved{" "}
                        {quantityLabel(selectedLot.reserved_cases)}{" "}
                        · held{" "}
                        {quantityLabel(selectedLot.held_cases)}{" "}
                        · available{" "}
                        {quantityLabel(selectedLot.available_cases)}
                        {selectedLot.expiry_date
                          ? ` · expiry ${selectedLot.expiry_date}`
                          : ""}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-sm md:col-span-2">
                {line.product_sku} · {line.product_name}
                {line.crate_code ? ` · ${line.crate_code}` : ""}
              </p>
            )}
            <Label className="grid gap-2 text-sm font-medium md:col-span-2">
              Quantity (cases)
              <Input
                inputMode="numeric"
                aria-label="Quantity (cases)"
                value={line.quantity_cases}
                disabled={disabled}
                onChange={(event) =>
                  patch(index, { quantity_cases: event.target.value })
                }
              />
            </Label>
            <p className="text-xs text-muted-foreground md:col-span-2">
              {quantityLabel(parseCartonQuantity(line.quantity_cases) ?? 0)}
            </p>
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={() =>
                  onChange(lines.filter((row) => row.key !== line.key))
                }
              >
                Remove
              </Button>
            </div>
          </li>
          )
        })}
      </ul>
    </section>
  )
}
