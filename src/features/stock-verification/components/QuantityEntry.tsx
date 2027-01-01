import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { QuantityDraft } from "@/features/stock-verification/components/quantity-draft"
import { getProduct } from "@/lib/masters/product-search"
import { parseUnitsPerCase } from "@/lib/orders/line-quantity"
import { caseText } from "@/lib/verification/count-board"
import { parsePhysicalCount } from "@/lib/verification/rules"

/** Pack size for a selected SKU. Verification still posts whole carton cases. */
function useProductPack(productId: string) {
  const product = useQuery({
    queryKey: ["product-by-id", productId],
    queryFn: () => getProduct(productId),
    enabled: productId !== "",
  })
  return {
    unitsPerCase: parseUnitsPerCase(product.data?.billed_units_per_case),
    billingUnit: product.data?.billing_unit || "pieces",
    loading: product.isLoading,
  }
}

/**
 * Cases, pieces and save. A saved count cannot be edited afterwards, so a figure
 * that differs from the system is read back once before it is stored.
 */
export function QuantityEntry({
  productId,
  name,
  draft,
  onDraft,
  systemCases,
  saveLabel,
  pending,
  autoFocus = false,
  onSave,
}: {
  productId: string
  /** Names the inputs for screen readers, usually the SKU. */
  name: string
  draft: QuantityDraft
  onDraft: (draft: QuantityDraft) => void
  /** Leave null when there is no system figure to compare with. */
  systemCases: number | null
  saveLabel: string
  pending: boolean
  autoFocus?: boolean
  onSave: (cases: number) => void
}) {
  const pack = useProductPack(productId)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<number | null>(null)

  function change(next: QuantityDraft) {
    setConfirming(null)
    setError(null)
    onDraft(next)
  }

  return (
    <form
      className="grid min-w-0 gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (pending || pack.loading) return
        const parsed = parsePhysicalCount({
          casesText: draft.cases,
          piecesText: draft.pieces,
          unitsPerCase: pack.unitsPerCase,
        })
        if (!parsed.ok) {
          setError(parsed.message)
          return
        }
        if (systemCases !== null && parsed.cases !== systemCases && confirming !== parsed.cases) {
          setConfirming(parsed.cases)
          return
        }
        setConfirming(null)
        onSave(parsed.cases)
      }}
    >
      <div className="flex min-w-0 items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 font-medium">
          Cases
          <Input
            aria-label={`Count ${name}`}
            inputMode="numeric"
            autoComplete="off"
            autoFocus={autoFocus}
            className="h-11 text-base font-semibold md:text-base"
            value={draft.cases}
            onChange={(event) => change({ ...draft, cases: event.target.value })}
          />
        </label>
        {pack.unitsPerCase ? (
          <label className="grid min-w-0 flex-1 gap-1 font-medium">
            Pieces
            <Input
              aria-label={`Pieces ${name}`}
              inputMode="numeric"
              autoComplete="off"
              className="h-11 text-base md:text-base"
              value={draft.pieces}
              onChange={(event) => change({ ...draft, pieces: event.target.value })}
            />
          </label>
        ) : null}
        {confirming === null ? (
          <Button type="submit" className="h-11 shrink-0" disabled={pending || pack.loading}>
            {pending ? "Saving" : saveLabel}
          </Button>
        ) : null}
      </div>
      {pack.unitsPerCase ? (
        <p className="text-xs text-muted-foreground">
          {pack.unitsPerCase} {pack.billingUnit} per case. Pieces must fill whole cases.
        </p>
      ) : null}
      {confirming !== null ? (
        <div
          role="alert"
          className="grid gap-2 rounded-xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-300"
        >
          <p>
            You entered <strong>{caseText(confirming)}</strong>. The system has{" "}
            <strong>{caseText(systemCases ?? 0)}</strong>.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className="h-10" disabled={pending}>
              Save {confirming}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10"
              onClick={() => setConfirming(null)}
            >
              Change it
            </Button>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}
