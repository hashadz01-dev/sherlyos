import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { selectClassName } from "@/features/stock-verification/components/CountLine"
import { emptyDraft } from "@/features/stock-verification/components/quantity-draft"
import { QuantityEntry } from "@/features/stock-verification/components/QuantityEntry"
import { useUnsavedWorkGuard } from "@/hooks/use-unsaved-work-guard"
import { notify } from "@/lib/utilities/notify"
import {
  addVerificationFoundProduct,
  saveVerificationCount,
  type VerificationDetail,
} from "@/lib/verification/api"
import type { CountCrate } from "@/lib/verification/count-board"
import { verificationErrorMessage } from "@/lib/verification/rules"

/** A product standing in the open crate that the system does not list there. */
export function FoundProductForm({
  verificationId,
  crate,
  products,
  onSaved,
}: {
  verificationId: string
  crate: CountCrate
  products: VerificationDetail["products"]
  onSaved: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [productId, setProductId] = useState("")
  const [draft, setDraft] = useState(emptyDraft)
  const [error, setError] = useState<string | null>(null)
  useUnsavedWorkGuard(`verification-found-${crate.id}`, open && productId !== "")
  const listed = new Set(crate.lines.map((line) => line.product_id))
  const product = products.find((row) => row.id === productId)

  const add = useMutation({
    mutationFn: async (cases: number) => {
      setError(null)
      const lineId = await addVerificationFoundProduct({
        target_verification: verificationId,
        target_crate: crate.id,
        target_product: productId,
      })
      // New found lines start at version 1 and still need the physical count.
      await saveVerificationCount(lineId, cases, 1)
    },
    onSuccess: async () => {
      setOpen(false)
      setProductId("")
      setDraft(emptyDraft)
      notify.success("Product added to this crate.")
      await onSaved()
    },
    onError: async (caught) => {
      setError(verificationErrorMessage(caught))
      // The product can be on the crate even when its count failed to save.
      await onSaved()
    },
  })

  if (!open) {
    return (
      <Button type="button" variant="outline" className="h-11" onClick={() => setOpen(true)}>
        Add a product that is not listed here
      </Button>
    )
  }
  return (
    <section
      aria-label="Add a found product"
      className="grid min-w-0 gap-3 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200"
    >
      <label className="grid min-w-0 gap-1 font-medium">
        Product found in {crate.code}
        <select
          aria-label="Found product"
          className={`${selectClassName} bg-white font-normal`}
          value={productId}
          onChange={(event) => {
            setProductId(event.target.value)
            setDraft(emptyDraft)
            setError(null)
          }}
        >
          <option value="">Select a product</option>
          {products
            .filter((row) => !listed.has(row.id))
            .map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} ({row.sku})
              </option>
            ))}
        </select>
      </label>
      {product ? (
        <QuantityEntry
          key={product.id}
          productId={product.id}
          name={product.sku}
          draft={draft}
          onDraft={setDraft}
          systemCases={null}
          saveLabel="Add product"
          pending={add.isPending}
          onSave={(cases) => add.mutate(cases)}
        />
      ) : null}
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        className="w-fit"
        disabled={add.isPending}
        onClick={() => {
          setOpen(false)
          setProductId("")
          setDraft(emptyDraft)
          setError(null)
        }}
      >
        Cancel
      </Button>
    </section>
  )
}
