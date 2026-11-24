import { useEffect, useMemo, useState } from "react"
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
import { clientDamageClassifications } from "@/features/damage/utils/labels"
import type { DamageScenario } from "@/lib/damage/rules"

const OTHER_REASON = "Other"
/** Ignore accidental keystrokes (e.g. "R", "f") — only promote real custom labels. */
const MIN_CUSTOM_REASON_LENGTH = 3

function isBuiltInReason(reason: string) {
  return (clientDamageClassifications as readonly string[]).includes(reason)
}

/** True when free-text is long enough to join the dropdown as its own option. */
function isPromotableCustomReason(reason: string) {
  const trimmed = reason.trim()
  return (
    trimmed.length >= MIN_CUSTOM_REASON_LENGTH &&
    trimmed !== OTHER_REASON &&
    !isBuiltInReason(trimmed)
  )
}

/** Drop single-keystroke junk so it cannot stick as the line reason. */
function isJunkReason(reason: string) {
  const trimmed = reason.trim()
  if (!trimmed || trimmed === OTHER_REASON) return false
  if (isBuiltInReason(trimmed)) return false
  return !isPromotableCustomReason(trimmed)
}

/** Built-in list plus session custom reasons (typed when Other is chosen). */
function reasonOptions(extra: string[]) {
  const seen = new Set<string>()
  const options: string[] = []
  for (const value of [...clientDamageClassifications, ...extra]) {
    const trimmed = value.trim()
    if (!trimmed || seen.has(trimmed)) continue
    // Keep Other last so custom labels sit with the fixed list.
    if (trimmed === OTHER_REASON) continue
    // Skip junk / single-keystroke extras so they never become select values.
    if (!isBuiltInReason(trimmed) && !isPromotableCustomReason(trimmed)) {
      continue
    }
    seen.add(trimmed)
    options.push(trimmed)
  }
  options.push(OTHER_REASON)
  return options
}

/** Select value when the line is not in Other-entry mode. */
function selectValueForReason(reason: string, options: string[]) {
  const trimmed = reason.trim()
  if (!trimmed || isJunkReason(trimmed)) return ""
  if (trimmed === OTHER_REASON) return OTHER_REASON
  if (isBuiltInReason(trimmed)) return trimmed
  // Picked a previously promoted custom label from the dropdown.
  if (options.includes(trimmed)) return trimmed
  return OTHER_REASON
}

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

function formatLotLabel(lot: DamageStorageLotOption) {
  const code = lot.manufacturer_lot_code?.trim() || lot.lot_id.slice(0, 8)
  const expiry = lot.expiry_date ? ` · exp ${lot.expiry_date}` : ""
  return `${code}${expiry} · avail ${lot.available_cases}`
}

export function DamageLineEditor({
  scenario,
  source,
  catalogs,
  lines,
  disabled,
  onChange,
  savedOwnByReceiptLine = {},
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
  claimingReports?: ClaimingDamageReport[]
}) {
  const inbound = scenario === "refill_supply" || scenario === "unloading"
  const reserved = scenario === "loading" || scenario === "transit"
  const storageLike = scenario === "storage" || scenario === "shop_return"
  const requireStorageLot =
    scenario === "storage" && catalogs.dual_write_enabled === true
  const sourceLines = source?.lines ?? []
  // Custom reasons typed under Other — stay in the dropdown for this form session.
  const [customReasons, setCustomReasons] = useState<string[]>([])
  // Specify-field text while Other is selected (full sentence; not committed mid-word).
  const [otherDraftByKey, setOtherDraftByKey] = useState<Record<string, string>>(
    {},
  )
  // true = keep Specify open; false = user picked a list option (including a custom one).
  const [otherModeByKey, setOtherModeByKey] = useState<
    Record<string, boolean>
  >({})
  // Promote free-text from lines that are not mid-edit in Specify (avoids one-word options).
  const reasonChoices = useMemo(() => {
    const fromLines = lines
      .filter((line) => otherModeByKey[line.key] !== true)
      .map((line) => line.damage_reason.trim())
      .filter((reason) => isPromotableCustomReason(reason))
    return reasonOptions([...customReasons, ...fromLines])
  }, [customReasons, lines, otherModeByKey])

  // Strip stuck junk like "R" / "f" from draft lines so the select stays clean.
  useEffect(() => {
    if (!lines.some((line) => isJunkReason(line.damage_reason))) return
    onChange(
      lines.map((line) =>
        isJunkReason(line.damage_reason)
          ? { ...line, damage_reason: "" }
          : line,
      ),
    )
  }, [lines, onChange])

  function rememberCustomReason(reason: string) {
    const trimmed = reason.trim()
    if (!isPromotableCustomReason(trimmed)) return
    if (customReasons.includes(trimmed)) return
    setCustomReasons((current) => [...current, trimmed])
  }

  function patch(index: number, partial: Partial<DraftLine>) {
    onChange(
      lines.map((line, current) =>
        current === index ? { ...line, ...partial } : line,
      ),
    )
  }

  function isInOtherMode(line: DraftLine) {
    const flagged = otherModeByKey[line.key]
    if (flagged === true) return true
    if (flagged === false) return false
    const trimmed = line.damage_reason.trim()
    if (!trimmed || isJunkReason(trimmed)) return false
    if (trimmed === OTHER_REASON) return true
    if (isBuiltInReason(trimmed)) return false
    // Existing free-text reason — open Specify so the full value stays editable.
    return true
  }

  function otherDraftFor(line: DraftLine) {
    if (Object.prototype.hasOwnProperty.call(otherDraftByKey, line.key)) {
      return otherDraftByKey[line.key] ?? ""
    }
    const trimmed = line.damage_reason.trim()
    if (!trimmed || trimmed === OTHER_REASON || isBuiltInReason(trimmed)) {
      return ""
    }
    return trimmed
  }

  /** Persist Specify text for save/validate without adding dropdown options yet. */
  function syncOtherReason(index: number, raw: string) {
    const trimmed = raw.trim()
    if (!trimmed || isJunkReason(trimmed)) {
      patch(index, { damage_reason: OTHER_REASON })
      return
    }
    patch(index, { damage_reason: trimmed })
  }

  /** After the full reason is typed, add it to the dropdown; keep Specify open. */
  function commitOtherReason(line: DraftLine, index: number, raw: string) {
    setOtherModeByKey((current) => ({ ...current, [line.key]: true }))
    setOtherDraftByKey((current) => ({ ...current, [line.key]: raw }))
    syncOtherReason(index, raw)
    rememberCustomReason(raw)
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
      : (sourceLine.remaining_cases ?? sourceLine.reserved_cases ?? 1)
    if (available < 1) return
    onChange([
      ...lines,
      {
        key: crypto.randomUUID(),
        product_id: sourceLine.product_id,
        product_sku: sourceLine.product_sku,
        product_name: sourceLine.product_name,
        quantity_cases: String(available),
        damage_reason: "",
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
                  damage_reason: "",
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
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2 pr-3">Product</th>
                <th className="py-2 pr-3">Crate</th>
                <th className="py-2 pr-3">Available</th>
                <th className="py-2 pr-3" />
              </tr>
            </thead>
            <tbody>
              {sourceLines.map((sourceLine) => (
                <tr
                  key={`${sourceLine.product_id}-${sourceLine.crate_id}-${sourceLine.receipt_line_id ?? ""}`}
                  className="border-b last:border-0"
                >
                  <td className="py-2 pr-3">
                    {sourceLine.product_sku} · {sourceLine.product_name}
                  </td>
                  <td className="py-2 pr-3">{sourceLine.crate_code ?? "—"}</td>
                  <td className="py-2 pr-3">
                    {inbound
                      ? availabilityFor(sourceLine).remaining
                      : (sourceLine.remaining_cases ??
                        sourceLine.reserved_cases ??
                        0)}{" "}
                    cases
                  </td>
                  <td className="py-2 pr-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={
                        disabled ||
                        (inbound && availabilityFor(sourceLine).remaining < 1) ||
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

      {inbound && sourceLines.length > 0
        ? sourceLines.map((sourceLine) => {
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
                  Receipt damaged: {available.damagedCases} cases
                </p>
                <p>
                  Already claimed/reserved: {available.claimedByOthers} cases
                </p>
                {available.ownQuantity > 0 ? (
                  <p>This draft: {available.ownQuantity} cases</p>
                ) : null}
                <p>Available to report: {available.remaining} cases</p>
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
          const inOtherMode = isInOtherMode(line)
          const reasonSelect = inOtherMode
            ? OTHER_REASON
            : selectValueForReason(line.damage_reason, reasonChoices)
          const otherDraft = otherDraftFor(line)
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
                          {formatLotLabel(lot)}
                        </option>
                      ))}
                    </select>
                  </Label>
                ) : null}
                {scenario === "storage" && line.crate_id && line.product_id ? (
                  <div className="grid gap-1 text-xs text-muted-foreground md:col-span-2">
                    <p>
                      Crate on hand:{" "}
                      {onHand(catalogs, line.crate_id, line.product_id)} cases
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
                        Lot physical {selectedLot.on_hand_cases} · reserved{" "}
                        {selectedLot.reserved_cases} · held{" "}
                        {selectedLot.held_cases} · available{" "}
                        {selectedLot.available_cases}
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
                value={line.quantity_cases}
                disabled={disabled}
                onChange={(event) =>
                  patch(index, { quantity_cases: event.target.value })
                }
              />
            </Label>
            {/* Stack reason + Other detail full-width — avoid side-by-side half columns. */}
            <div className="grid min-w-0 gap-3 md:col-span-2">
              <Label className="grid gap-2 text-sm font-medium">
                Damage reason
                <select
                  className="h-10 w-full min-w-0 max-w-full rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                  value={reasonSelect}
                  disabled={disabled}
                  aria-label="Damage reason"
                  onChange={(event) => {
                    const next = event.target.value
                    if (next === OTHER_REASON) {
                      const prior = line.damage_reason.trim()
                      const seed =
                        prior &&
                        prior !== OTHER_REASON &&
                        !isBuiltInReason(prior)
                          ? prior
                          : (otherDraftByKey[line.key] ?? "")
                      setOtherModeByKey((current) => ({
                        ...current,
                        [line.key]: true,
                      }))
                      setOtherDraftByKey((current) => ({
                        ...current,
                        [line.key]: seed,
                      }))
                      patch(index, {
                        damage_reason: seed || OTHER_REASON,
                      })
                      return
                    }
                    // List pick (built-in or earlier custom) — close Specify.
                    setOtherModeByKey((current) => ({
                      ...current,
                      [line.key]: false,
                    }))
                    setOtherDraftByKey((current) => {
                      const copy = { ...current }
                      delete copy[line.key]
                      return copy
                    })
                    patch(index, { damage_reason: next })
                  }}
                >
                  <option value="">Select reason</option>
                  {reasonChoices.map((classification) => (
                    <option key={classification} value={classification}>
                      {classification}
                    </option>
                  ))}
                </select>
              </Label>
              {inOtherMode ? (
                <Label className="grid gap-2 text-sm font-medium">
                  Specify other reason
                  <Input
                    maxLength={80}
                    required
                    disabled={disabled}
                    placeholder="Describe the damage reason"
                    aria-label="Specify other damage reason"
                    value={otherDraft}
                    onChange={(event) => {
                      const value = event.target.value
                      // Keep Specify open and do not promote mid-sentence into the dropdown.
                      setOtherModeByKey((current) => ({
                        ...current,
                        [line.key]: true,
                      }))
                      setOtherDraftByKey((current) => ({
                        ...current,
                        [line.key]: value,
                      }))
                      syncOtherReason(index, value)
                    }}
                    onBlur={(event) =>
                      commitOtherReason(line, index, event.target.value)
                    }
                  />
                </Label>
              ) : null}
            </div>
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
