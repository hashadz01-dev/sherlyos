/**
 * Side-by-side review of one extracted purchase order.
 * Accounts corrects shop, products, and cases, then creates a draft shop order.
 */
import { useEffect, useMemo, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { ProductSearchField } from "@/components/forms/ProductSearchField"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { loadOrderShops } from "@/lib/orders/api"
import {
  createOrderFromPo,
  getPoDocument,
  getPoFileUrl,
  rejectPoDocument,
  updatePoReview,
  type PoLine,
} from "@/lib/po-intake/api"
import { PO_INTAKE_REVIEW_PERMISSION, poStatusLabel, poStatusTone } from "@/lib/po-intake/rules"
import { notify } from "@/lib/utilities/notify"

type DraftLine = {
  id: string
  product_id: string
  casesText: string
  skip: boolean
}

function toDraft(lines: PoLine[]): DraftLine[] {
  return lines.map((line) => ({
    id: line.id,
    product_id: line.product_id ?? "",
    casesText: line.requested_cases != null ? String(line.requested_cases) : "",
    skip: Boolean(line.skip_reason),
  }))
}

export function PoReviewPage() {
  const { documentId = "" } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { can } = useAccess()
  const canReview = can(PO_INTAKE_REVIEW_PERMISSION)
  const canCreate = canReview && can("orders.capture")

  const detail = useQuery({
    queryKey: ["po-document", documentId],
    queryFn: () => getPoDocument(documentId),
    enabled: documentId !== "",
  })
  const shops = useQuery({ queryKey: ["order-shops"], queryFn: loadOrderShops })
  const file = useQuery({
    queryKey: ["po-file", detail.data?.document.storage_path],
    queryFn: () => getPoFileUrl(detail.data!.document.storage_path),
    enabled: Boolean(detail.data?.document.storage_path),
  })

  const doc = detail.data?.document
  useDocumentTitle(doc?.po_number ? `PO ${doc.po_number}` : "Purchase order")

  const [shopId, setShopId] = useState("")
  const [poNumber, setPoNumber] = useState("")
  const [poDate, setPoDate] = useState("")
  const [deliveryDate, setDeliveryDate] = useState("")
  const [expiryDate, setExpiryDate] = useState("")
  const [lines, setLines] = useState<DraftLine[]>([])

  useEffect(() => {
    if (!detail.data) return
    setShopId(detail.data.document.shop_id ?? "")
    setPoNumber(detail.data.document.po_number ?? "")
    setPoDate(detail.data.document.po_date ?? "")
    setDeliveryDate(detail.data.document.delivery_date ?? "")
    setExpiryDate(detail.data.document.expiry_date ?? "")
    setLines(toDraft(detail.data.lines))
  }, [detail.data])

  const save = useMutation({
    mutationFn: () =>
      updatePoReview({
        documentId,
        expectedVersion: doc!.version,
        shopId,
        poNumber,
        poDate,
        deliveryDate,
        expiryDate,
        lines: lines.map((line) => ({
          id: line.id,
          product_id: line.skip ? "" : line.product_id,
          requested_cases: line.casesText.trim() === "" ? null : Number(line.casesText),
          skip_reason: line.skip ? "not ours" : null,
        })),
      }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(["po-document", documentId], saved)
      await queryClient.invalidateQueries({ queryKey: ["po-queue"] })
      notify.success("Purchase order saved.")
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const convert = useMutation({
    mutationFn: async () => {
      const saved = await save.mutateAsync()
      return createOrderFromPo(documentId, saved.document.version)
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ["orders"] })
      await queryClient.invalidateQueries({ queryKey: ["po-queue"] })
      navigate(`/orders/${created.order.id}`)
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const reject = useMutation({
    mutationFn: () => rejectPoDocument(documentId, "Rejected by reviewer"),
    onSuccess: async (saved) => {
      queryClient.setQueryData(["po-document", documentId], saved)
      await queryClient.invalidateQueries({ queryKey: ["po-queue"] })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const blocking = useMemo(
    () => (detail.data?.flags ?? []).filter((flag) => flag.severity === "blocking"),
    [detail.data],
  )

  if (detail.isLoading) return <LoadingBlock label="Loading purchase order" />
  if (detail.error || !detail.data || !doc) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {detail.error?.message || "Purchase order was not found."}
      </p>
    )
  }

  const editable = canReview && doc.status !== "converted" && doc.status !== "rejected"

  return (
    <section className="min-w-0 space-y-4">
      <PageHeader
        title={doc.po_number ? `PO ${doc.po_number}` : doc.filename}
        description="Check the scraped purchase order against the file, then create a draft shop order."
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/emails?view=po">Back to queue</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to={`/emails/${doc.gmail_message_id}`}>Open email</Link>
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={poStatusTone(doc.status)}>{poStatusLabel(doc.status)}</StatusBadge>
        {doc.shop_match_method ? (
          <span className="text-sm text-muted-foreground">Shop match: {doc.shop_match_method}</span>
        ) : null}
        {doc.order_id ? (
          <Link to={`/orders/${doc.order_id}`} className="text-sm underline">
            Open draft order
          </Link>
        ) : null}
      </div>

      {doc.rejection_reason ? (
        <p className="text-sm text-destructive">{doc.rejection_reason}</p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-h-[28rem] overflow-hidden rounded-lg border border-border bg-muted/20">
          {file.data && doc.mime_type.startsWith("image/") ? (
            <img
              src={file.data}
              alt={doc.filename}
              width={960}
              height={720}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-contain"
            />
          ) : null}
          {file.data && doc.mime_type === "application/pdf" ? (
            <iframe title={doc.filename} src={file.data} className="h-[36rem] w-full" />
          ) : null}
          {file.error ? <p className="p-4 text-sm text-destructive">{file.error.message}</p> : null}
        </div>

        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-medium sm:col-span-2">
              Shop
              <select
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                value={shopId}
                disabled={!editable}
                onChange={(event) => setShopId(event.target.value)}
              >
                <option value="">Choose a shop</option>
                {(shops.data ?? [])
                  .filter((shop) => shop.is_active)
                  .map((shop) => (
                    <option key={shop.id} value={shop.id}>
                      {shop.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              PO number
              <Input value={poNumber} disabled={!editable} onChange={(event) => setPoNumber(event.target.value)} />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              PO date
              <Input value={poDate} disabled={!editable} onChange={(event) => setPoDate(event.target.value)} />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Delivery date
              <Input
                value={deliveryDate}
                disabled={!editable}
                onChange={(event) => setDeliveryDate(event.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Expiry date
              <Input
                value={expiryDate}
                disabled={!editable}
                onChange={(event) => setExpiryDate(event.target.value)}
              />
            </label>
          </div>

          {/* Purchase info read from the attachment, shown before the reviewer matches each line. */}
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="text-sm font-medium">Purchase info</p>
            <dl className="grid gap-1 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">Buyer</dt>
                <dd>{doc.buyer_name || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">GSTIN</dt>
                <dd>{doc.buyer_gstin || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Buyer email</dt>
                <dd>{doc.buyer_email || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Total</dt>
                <dd>{doc.grand_total != null ? `₹${doc.grand_total}` : "—"}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Ship to</dt>
                <dd>{doc.shipping_address || "—"}</dd>
              </div>
            </dl>
            {detail.data.lines.length > 0 ? (
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-2 font-medium">Item</th>
                    <th className="py-1 pr-2 font-medium">Qty</th>
                    <th className="py-1 pr-2 font-medium">Rate</th>
                    <th className="py-1 font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.lines.map((line) => (
                    <tr key={line.id} className="border-t border-border">
                      <td className="py-1 pr-2">{line.description}</td>
                      <td className="py-1 pr-2">
                        {line.quantity != null ? `${line.quantity} ${line.uom_raw ?? ""}`.trim() : "—"}
                      </td>
                      <td className="py-1 pr-2">{line.rate != null ? `₹${line.rate}` : "—"}</td>
                      <td className="py-1">{line.amount != null ? `₹${line.amount}` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-xs text-muted-foreground">No purchase lines were read from this file.</p>
            )}
          </div>

          {blocking.length > 0 ? (
            <ul className="space-y-1 rounded-md bg-muted/40 px-3 py-2 text-sm">
              {blocking.map((flag) => (
                <li key={flag.id}>{flag.message}</li>
              ))}
            </ul>
          ) : null}

          <div className="space-y-3">
            {detail.data.lines.map((line) => {
              const draft = lines.find((item) => item.id === line.id)
              if (!draft) return null
              return (
                <div key={line.id} className="space-y-2 rounded-lg border border-border p-3">
                  <p className="text-sm font-medium">
                    {line.line_no}. {line.description}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[line.buyer_item_code, line.ean, line.quantity != null ? `${line.quantity} ${line.uom_raw ?? ""}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {line.suggestions.length > 0 && !draft.product_id ? (
                    <p className="text-xs text-muted-foreground">
                      Suggested: {line.suggestions.map((item) => item.name).join(", ")}
                    </p>
                  ) : null}
                  <ProductSearchField
                    label={`Product for line ${line.line_no}`}
                    value={draft.product_id}
                    disabled={!editable || draft.skip}
                    onChange={(productId) =>
                      setLines((current) =>
                        current.map((item) => (item.id === line.id ? { ...item, product_id: productId } : item)),
                      )
                    }
                  />
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="grid gap-1 text-sm font-medium">
                      Cases
                      <Input
                        inputMode="numeric"
                        value={draft.casesText}
                        disabled={!editable || draft.skip}
                        onChange={(event) =>
                          setLines((current) =>
                            current.map((item) =>
                              item.id === line.id ? { ...item, casesText: event.target.value } : item,
                            ),
                          )
                        }
                      />
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={draft.skip}
                        disabled={!editable}
                        onChange={(event) =>
                          setLines((current) =>
                            current.map((item) =>
                              item.id === line.id ? { ...item, skip: event.target.checked } : item,
                            ),
                          )
                        }
                      />
                      Not ours
                    </label>
                  </div>
                </div>
              )
            })}
          </div>

          {editable ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={save.isPending} onClick={() => save.mutate()}>
                Save review
              </Button>
              {canCreate ? (
                <Button type="button" disabled={convert.isPending || save.isPending} onClick={() => convert.mutate()}>
                  Create draft order
                </Button>
              ) : null}
              <Button type="button" variant="outline" disabled={reject.isPending} onClick={() => reject.mutate()}>
                Reject
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
