/**
 * One place to fill in what the invoice note needs for GST: whether prices include
 * it, each product's HSN and rate, and each shop's state.
 */
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { useAccess } from "@/lib/access/use-access"
import {
  approveGstSetup,
  financialYearStart,
  getGstSetup,
  gstSetupKey,
  gstStates,
  readPastedGst,
  saveGstSetup,
  type GstSetup as GstSetupData,
  type GstSetupStatus,
} from "@/lib/statutory/gst-setup"
import { notify } from "@/lib/utilities/notify"

const input = "h-9 w-full rounded-lg border border-input px-2 text-sm"
const badge = {
  missing: ["danger", "Missing"],
  waiting: ["warning", "Waiting for Admin"],
  approved: ["success", "Approved"],
} as const

function Status({ status }: { status: GstSetupStatus }) {
  const [tone, label] = badge[status]
  return <StatusBadge tone={tone}>{label}</StatusBadge>
}

type ProductEdit = { hsn: string; rate: string }
type ShopEdit = { address: string; state: string; gstin: string }

export function GstSetup() {
  const { can } = useAccess()
  const canPrepare = can("statutory.config.prepare")
  const canApprove = can("statutory.config.verify")
  const queryClient = useQueryClient()
  const setup = useQuery({ queryKey: gstSetupKey, queryFn: getGstSetup })

  const [from, setFrom] = useState(() => financialYearStart())
  const [inclusive, setInclusive] = useState<boolean | null>(null)
  const [products, setProducts] = useState<Record<string, ProductEdit>>({})
  const [shops, setShops] = useState<Record<string, ShopEdit>>({})
  const [search, setSearch] = useState("")
  const [onlyMissing, setOnlyMissing] = useState(true)
  const [pasted, setPasted] = useState("")
  const [unmatched, setUnmatched] = useState<string[]>([])

  const saved = async (data: GstSetupData, message: string) => {
    queryClient.setQueryData(gstSetupKey, data)
    notify.success(message)
    // The lists below on this page and every open invoice note read these records.
    await queryClient.invalidateQueries({
      predicate: ({ queryKey: [key] }) =>
        key !== gstSetupKey[0] &&
        (String(key).startsWith("statutory-") || key === "invoice-note"),
    })
  }
  const save = useMutation({
    mutationFn: () =>
      saveGstSetup({
        effectiveFrom: from,
        pricesIncludeGst: inclusive,
        products: Object.entries(products).map(([product_id, edit]) => ({
          product_id,
          hsn: edit.hsn.trim(),
          gst_rate: edit.rate.trim(),
        })),
        shops: Object.entries(shops).map(([shop_id, edit]) => ({
          shop_id,
          address: edit.address,
          state_code: edit.state,
          gstin: edit.gstin,
        })),
      }),
    onSuccess: async (data) => {
      setProducts({})
      setShops({})
      setInclusive(null)
      await saved(
        data,
        canApprove
          ? "GST details saved and approved."
          : "GST details saved. Admin has to approve them.",
      )
    },
    onError: (error: Error) => notify.error(error.message),
  })
  const approve = useMutation({
    mutationFn: approveGstSetup,
    onSuccess: (data) => saved(data, "GST details approved."),
    onError: (error: Error) => notify.error(error.message),
  })

  if (setup.isLoading) return <LoadingBlock label="Loading GST setup" />
  if (setup.error || !setup.data) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {setup.error?.message ?? "Could not load GST setup."}
      </p>
    )
  }

  const data = setup.data
  const productEdit = (row: GstSetupData["products"][number]): ProductEdit =>
    products[row.id] ?? {
      hsn: row.hsn ?? "",
      rate: row.gst_rate == null ? "" : String(Number(row.gst_rate)),
    }
  const shopEdit = (row: GstSetupData["shops"][number]): ShopEdit =>
    shops[row.id] ?? {
      address: row.address ?? "",
      state: row.state_code ?? "",
      gstin: row.gstin ?? "",
    }
  const words = search.trim().toLowerCase()
  // A row being edited stays visible, so typing never makes it disappear.
  const shown = <Row extends { id: string; name: string; status: string }>(
    rows: Row[],
    edits: Record<string, unknown>,
  ) =>
    rows.filter(
      (row) =>
        row.id in edits ||
        ((!onlyMissing || row.status === "missing") &&
          row.name.toLowerCase().includes(words)),
    )
  const missing = (rows: { status: string }[]) =>
    rows.filter((row) => row.status === "missing").length
  const changes = Object.keys(products).length + Object.keys(shops).length
  const ready = data.business_code != null && data.seller_ready

  return (
    <section
      id="gst-setup"
      aria-label="GST setup"
      className="grid gap-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80"
    >
      <div>
        <h2 className="text-sm font-semibold">GST setup for invoice notes</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {missing(data.products)} of {data.products.length} products and{" "}
          {missing(data.shops)} of {data.shops.length} shops still need details.
          Copy the HSN codes and rates from Tally.
        </p>
      </div>
      {ready ? null : (
        <p role="alert" className="text-sm text-destructive">
          First save and approve the business code and seller identity below,
          with GSTIN and state code.
        </p>
      )}
      {canApprove && data.waiting > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">
            {data.waiting} {data.waiting === 1 ? "record is" : "records are"}{" "}
            waiting for your approval.
          </p>
          <Button
            type="button"
            onClick={() => approve.mutate()}
            disabled={approve.isPending}
          >
            Approve all
          </Button>
        </div>
      ) : null}

      <fieldset disabled={!canPrepare} className="grid gap-4">
        <div className="flex flex-wrap items-end gap-6">
          <div
            role="radiogroup"
            aria-label="Do your SherlysOS prices already include GST?"
            className="grid gap-2 text-sm"
          >
            <span className="flex items-center gap-2 font-medium">
              Do your SherlysOS prices already include GST?
              <Status status={data.pricing?.status ?? "missing"} />
            </span>
            <span className="flex gap-4">
              {[true, false].map((value) => (
                <label key={String(value)} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="gst-pricing"
                    checked={
                      (inclusive ??
                        (data.pricing
                          ? data.pricing.value === "inclusive"
                          : null)) === value
                    }
                    onChange={() => setInclusive(value)}
                  />
                  {value ? "Yes, included" : "No, GST is added on top"}
                </label>
              ))}
            </span>
          </div>
          <label className="grid gap-1 text-sm font-medium">
            Details apply from
            <input
              type="date"
              className={input}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
        </div>
        <p className="text-xs text-muted-foreground">
          When the government changes a rate, enter the day the new rate starts,
          so older invoices keep the old one.
        </p>

        <details>
          <summary className="cursor-pointer text-sm font-medium">
            Paste many products from Excel or Tally
          </summary>
          <div className="mt-2 grid gap-2">
            <p className="text-sm text-muted-foreground">
              Copy three columns: product name or code, HSN, GST %. One product
              per row.
            </p>
            <textarea
              aria-label="Pasted products"
              className="min-h-28 rounded-lg border border-input px-3 py-2 text-sm"
              value={pasted}
              onChange={(event) => setPasted(event.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              className="justify-self-start"
              disabled={pasted.trim() === ""}
              onClick={() => {
                const result = readPastedGst(pasted, data.products)
                setProducts((current) => ({
                  ...current,
                  ...Object.fromEntries(
                    result.matched.map(({ id, hsn, rate }) => [
                      id,
                      { hsn, rate },
                    ]),
                  ),
                }))
                setUnmatched(result.unmatched)
                setPasted("")
                notify.success(
                  `${result.matched.length} products filled in. Check them, then save.`,
                )
              }}
            >
              Fill in the table
            </Button>
            {unmatched.length > 0 ? (
              <div role="status" className="text-sm">
                <p className="font-medium">Not matched to a product:</p>
                <ul className="list-disc pl-5">
                  {unmatched.map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </details>

        <div className="flex flex-wrap items-center gap-4 text-sm">
          <input
            type="search"
            aria-label="Search products and shops"
            placeholder="Search products and shops"
            className={`${input} max-w-xs`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={onlyMissing}
              onChange={(event) => setOnlyMissing(event.target.checked)}
            />
            Show only missing details
          </label>
        </div>

        <div className="max-h-96 overflow-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="sticky top-0 bg-white">
              <tr>
                <th className="py-2 pr-3">Product</th>
                <th className="w-32 pr-3">HSN/SAC</th>
                <th className="w-24 pr-3">GST %</th>
                <th className="w-40">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown(data.products, products).map((row) => {
                const edit = productEdit(row)
                const change = (next: Partial<ProductEdit>) =>
                  setProducts((current) => ({
                    ...current,
                    [row.id]: { ...edit, ...next },
                  }))
                return (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="py-2 pr-3">
                      {row.name}
                      <span className="block text-xs text-muted-foreground">
                        {row.sku}
                      </span>
                    </td>
                    <td className="pr-3">
                      <input
                        aria-label={`HSN of ${row.name}`}
                        inputMode="numeric"
                        maxLength={8}
                        className={input}
                        value={edit.hsn}
                        onChange={(event) =>
                          change({ hsn: event.target.value })
                        }
                      />
                    </td>
                    <td className="pr-3">
                      <input
                        aria-label={`GST rate of ${row.name}`}
                        inputMode="decimal"
                        className={input}
                        value={edit.rate}
                        onChange={(event) =>
                          change({ rate: event.target.value })
                        }
                      />
                    </td>
                    <td>
                      <Status status={row.status} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <Button
          type="button"
          variant="outline"
          className="justify-self-start"
          disabled={missing(data.shops) === 0}
          onClick={() =>
            setShops((current) => ({
              ...Object.fromEntries(
                data.shops
                  .filter((row) => !row.state_code)
                  .map((row) => [row.id, { ...shopEdit(row), state: "32" }]),
              ),
              ...Object.fromEntries(
                Object.entries(current).map(([id, edit]) => [
                  id,
                  { ...edit, state: edit.state || "32" },
                ]),
              ),
            }))
          }
        >
          Set shops without a state to Kerala
        </Button>
        <div className="max-h-96 overflow-auto">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="sticky top-0 bg-white">
              <tr>
                <th className="py-2 pr-3">Shop</th>
                <th className="pr-3">Billing address</th>
                <th className="w-40 pr-3">State</th>
                <th className="w-44 pr-3">GSTIN, if registered</th>
                <th className="w-40">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown(data.shops, shops).map((row) => {
                const edit = shopEdit(row)
                const change = (next: Partial<ShopEdit>) =>
                  setShops((current) => ({
                    ...current,
                    [row.id]: { ...edit, ...next },
                  }))
                return (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="py-2 pr-3">{row.name}</td>
                    <td className="pr-3">
                      <input
                        aria-label={`Address of ${row.name}`}
                        className={input}
                        value={edit.address}
                        onChange={(event) =>
                          change({ address: event.target.value })
                        }
                      />
                    </td>
                    <td className="pr-3">
                      <select
                        aria-label={`State of ${row.name}`}
                        className={input}
                        value={edit.state}
                        onChange={(event) =>
                          change({ state: event.target.value })
                        }
                      >
                        <option value="">Choose</option>
                        {gstStates.map(([code, name]) => (
                          <option key={code} value={code}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="pr-3">
                      <input
                        aria-label={`GSTIN of ${row.name}`}
                        maxLength={15}
                        className={input}
                        value={edit.gstin}
                        onChange={(event) =>
                          change({ gstin: event.target.value.toUpperCase() })
                        }
                      />
                    </td>
                    <td>
                      <Status status={row.status} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <Button
          type="button"
          className="justify-self-start"
          disabled={
            !ready || save.isPending || (changes === 0 && inclusive === null)
          }
          onClick={() => save.mutate()}
        >
          {save.isPending
            ? "Saving"
            : canApprove
              ? "Save and approve"
              : "Save and send to Admin"}
        </Button>
      </fieldset>
    </section>
  )
}
