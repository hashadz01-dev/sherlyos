import { useMemo, useState } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { TextField } from "@/components/forms/TextField"
import { Button } from "@/components/ui/button"
import { ReceiptForm } from "@/features/receiving/ReceiptForm"
import { ReceiptReceivingProofPanel } from "@/features/receiving/ReceiptReceivingProofPanel"
import type { ReceiptDraft } from "@/features/receiving/receipt-draft"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { getStockLotCutoverState } from "@/lib/inventory/api"
import {
  cancelStockReceipt,
  classifyUnclassifiedProductForReceiving,
  getStockReceipt,
  holdStockReceipt,
  listReceivingOptions,
  releaseStockReceipt,
  setStockReceiptLineLotAttributions,
  submitStockReceipt,
  updateStockReceipt,
  verifyStockReceipt,
  type ReceiptLine,
  type StockReceipt,
} from "@/lib/receiving/api"
import {
  canEditReceiptLotAttributions,
  canEditReceiptReceivingProofs,
  receiptActions,
  receiptHasRequiredReceivingProof,
  receiptLineNeedsExpiryClassification,
  receiptTotals,
  receivingErrorMessage,
  type ReceiptStatus,
} from "@/lib/receiving/rules"
import { formatInr } from "@/lib/invoices/rules"
import { formatCasesAndPieces } from "@/lib/masters/pack-quantity"
import { notify } from "@/lib/utilities/notify"
import type { ReceiptFormValues } from "@/lib/validations/receiving"
import { formatGodownLabel } from "@/lib/warehouse/labels"

const statusTone: Record<ReceiptStatus, StatusTone> = {
  draft: "neutral",
  submitted: "info",
  held: "warning",
  posted: "success",
  cancelled: "danger",
}

function ReceiptRecordPage() {
  const { receiptId = "" } = useParams()
  const receipt = useQuery({
    queryKey: ["stock-receipt", receiptId],
    queryFn: () => getStockReceipt(receiptId),
    enabled: receiptId.length > 0,
  })
  useDocumentTitle(receipt.data?.receipt_number ?? "Receipt")

  return (
    <section>
      {receipt.isLoading ? <LoadingBlock label="Loading receipt" /> : null}
      {receipt.error ? (
        <p role="alert" className="text-sm text-destructive">
          {receipt.error.message}
        </p>
      ) : null}
      {receipt.data ? <ReceiptDetail receipt={receipt.data} /> : null}
    </section>
  )
}

function ReceiptDetail({ receipt }: { receipt: StockReceipt }) {
  const { session } = useAuth()
  const { can } = useAccess()
  const queryClient = useQueryClient()
  const actions = receiptActions({
    status: receipt.status,
    isCreator: session?.user.id === receipt.created_by,
    canExecute: can("receiving.execute"),
    canVerify: can("receiving.verify"),
  })
  const options = useQuery({
    queryKey: ["receiving-options"],
    queryFn: listReceivingOptions,
    enabled: actions.canEdit,
  })
  const cutover = useQuery({
    queryKey: ["stock-lot-cutover"],
    queryFn: getStockLotCutoverState,
  })
  const dualWriteEnabled = cutover.data?.dual_write_enabled ?? false
  const [holdOpen, setHoldOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [verifyOpen, setVerifyOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const totals = receiptTotals(
    receipt.lines.map((line) => ({
      documentCases: line.document_cases,
      countedCases: line.counted_cases,
      damagedCases: line.damaged_cases,
    })),
  )
  const isCreator = session?.user.id === receipt.created_by
  const canEditAttributions = canEditReceiptLotAttributions({
    dualWrite: dualWriteEnabled,
    status: receipt.status,
    isCreator,
    canExecute: can("receiving.execute"),
  })
  // Store Keeper attaches proof on the draft. Accounts reviews it and does not add data.
  const canEditReceivingProofs =
    canEditReceiptReceivingProofs(receipt.status) &&
    can("receiving.execute") &&
    isCreator
  const attributionsReady = useMemo(() => {
    if (!dualWriteEnabled) return true
    return receipt.lines.every((line) => {
      if (line.accepted_cases === 0) return (line.lot_attributions ?? []).length === 0
      if (receiptLineNeedsExpiryClassification(line.expiry_policy, line.accepted_cases)) {
        return false
      }
      const attributed = (line.lot_attributions ?? []).reduce(
        (sum, row) => sum + row.carton_quantity,
        0,
      )
      return attributed === line.accepted_cases
    })
  }, [dualWriteEnabled, receipt.lines])
  const receivingProofReady = receiptHasRequiredReceivingProof(
    receipt.receiving_proofs,
  )
  // Keep verify closed until the cutover flag is known. Otherwise a loading
  // false would briefly enable Verify and post before lot checks apply.
  const lotsReadyForPosting =
    !cutover.isLoading && (!dualWriteEnabled || attributionsReady)

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["stock-receipt", receipt.id] })
    await queryClient.invalidateQueries({ queryKey: ["stock-receipts"] })
    await queryClient.invalidateQueries({ queryKey: ["stock-balances"] })
    await queryClient.invalidateQueries({ queryKey: ["stock-transactions"] })
  }

  const update = useMutation({
    mutationFn: (values: ReceiptFormValues) =>
      updateStockReceipt({
        target_receipt: receipt.id,
        target_godown: values.godownId,
        target_supplier: values.supplierId,
        supplier_document: values.documentReference,
        received_on: values.receivedDate,
        receipt_notes: values.notes || null,
        line_items: values.lines.map((line) => ({
          product_id: line.productId,
          destination_crate_id: line.crateId,
          document_cases: Number(line.documentCases),
          counted_cases: Number(line.countedCases),
          damaged_cases: Number(line.damagedCases),
          buying_price_per_piece: Number(line.buyingPricePerPiece),
          selling_price_per_piece: Number(line.sellingPricePerPiece),
        })),
        target_refill_request: values.refillRequestId || null,
      }),
    onSuccess: async () => {
      notify.success("Draft updated")
      await refresh()
    },
    onError: (error: Error) => notify.error(error.message),
  })
  const submit = useMutation({
    mutationFn: () => submitStockReceipt(receipt.id),
    onSuccess: async () => {
      notify.success("Receipt submitted for verification")
      await refresh()
    },
    onError: (error: Error) => notify.error(error.message),
  })
  const hold = useMutation({
    mutationFn: () => holdStockReceipt(receipt.id, reason),
    onSuccess: async () => {
      setHoldOpen(false)
      setReason("")
      notify.success("Receipt rejected")
      await refresh()
    },
    onError: (error: Error) => notify.error(error.message),
  })
  const release = useMutation({
    mutationFn: () => releaseStockReceipt(receipt.id),
    onSuccess: async () => {
      notify.success("Receipt returned for correction")
      await refresh()
    },
    onError: (error: Error) => notify.error(error.message),
  })
  const cancel = useMutation({
    mutationFn: () => cancelStockReceipt(receipt.id, reason),
    onSuccess: async () => {
      setCancelOpen(false)
      setReason("")
      notify.success("Receipt cancelled")
      await refresh()
    },
    onError: (error: Error) => notify.error(error.message),
  })
  const verify = useMutation({
    mutationFn: () => verifyStockReceipt(receipt.id, idempotencyKey),
    onSuccess: async (posted) => {
      setVerifyOpen(false)
      const references = posted.transactions.map((row) => row.reference_number).join(", ")
      notify.success(
        references
          ? `${posted.receipt_number} posted as ${references}`
          : `${posted.receipt_number} verified with no stock movement`,
      )
      await refresh()
    },
    onError: (error: Error) => notify.error(receivingErrorMessage(error)),
  })
  const initial: ReceiptDraft = {
    godownId: receipt.godown_id,
    supplierId: receipt.supplier_id,
    refillRequestId: receipt.refill_request_id ?? "",
    documentReference: receipt.document_reference,
    receivedDate: receipt.received_date,
    notes: receipt.notes ?? "",
    lines: receipt.lines.map((line) => ({
      key: line.id,
      productId: line.product_id,
      zoneId: line.zone_id,
      crateId: line.destination_crate_id,
      documentCases: String(line.document_cases),
      countedCases: String(line.counted_cases),
      damagedCases: String(line.damaged_cases),
      // Legacy lines may be null until the draft is saved again with piece prices.
      buyingPricePerPiece:
        line.buying_price_per_piece == null || line.buying_price_per_piece === ""
          ? ""
          : String(line.buying_price_per_piece),
      sellingPricePerPiece:
        line.selling_price_per_piece == null || line.selling_price_per_piece === ""
          ? ""
          : String(line.selling_price_per_piece),
    })),
  }

  return (
    <>
      <PageHeader
        title={receipt.receipt_number}
        description={`${receipt.supplier_name} · ${formatGodownLabel({ name: receipt.godown_name, code: receipt.godown_code })} · ${receipt.document_reference}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link to="/receiving">Back to receiving</Link>
            </Button>
            <StatusBadge tone={statusTone[receipt.status]}>{receipt.status}</StatusBadge>
          </div>
        }
      />
      <dl className="mb-6 grid gap-3 text-sm md:grid-cols-3">
        <Fact label="Received date" value={receipt.received_date} />
        <Fact label="Created by" value={receipt.creator_name ?? "Unknown"} />
        <Fact label="Verification" value={receipt.verified_at ? "Verified" : "Not verified"} />
        {receipt.refill_request_id ? (
          <div>
            <dt className="text-muted-foreground">Refill request</dt>
            <dd className="font-medium">
              {can("refill.request") || can("refill.approve") ? (
                <Link
                  className="underline-offset-4 hover:underline"
                  to={`/refill/${receipt.refill_request_id}`}
                >
                  {receipt.refill_request_number ?? "Linked refill"}
                </Link>
              ) : (
                <span>
                  {receipt.refill_request_number ?? "Linked refill"}
                  <span className="ml-1 text-muted-foreground">
                    (open refill from an Accounts or Admin session)
                  </span>
                </span>
              )}
            </dd>
          </div>
        ) : null}
      </dl>
      {receipt.hold_reason ? (
        <p className="mb-4 text-sm">Reject reason: {receipt.hold_reason}</p>
      ) : null}
      {receipt.status === "submitted" && !actions.canVerify ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Accounts verifies this receipt before accepted cases enter stock.
        </p>
      ) : null}
      {receipt.cancellation_reason ? (
        <p className="mb-4 text-sm">Cancellation reason: {receipt.cancellation_reason}</p>
      ) : null}
      {/* Accounts needs Verify and post in view without scrolling past lots and proofs. */}
      <div className="mb-6 flex flex-wrap gap-2">
        {actions.canSubmit ? (
          <Button
            disabled={
              submit.isPending ||
              !receivingProofReady ||
              (dualWriteEnabled && !attributionsReady)
            }
            onClick={() => submit.mutate()}
          >
            Submit for verification
          </Button>
        ) : null}
        {actions.canHold ? (
          <Button variant="outline" onClick={() => setHoldOpen(true)}>
            Reject
          </Button>
        ) : null}
        {actions.canRelease ? (
          <Button variant="outline" disabled={release.isPending} onClick={() => release.mutate()}>
            Return for correction
          </Button>
        ) : null}
        {actions.canVerify ? (
          <Button
            onClick={() => setVerifyOpen(true)}
            disabled={!receivingProofReady || !lotsReadyForPosting}
          >
            Verify and post
          </Button>
        ) : null}
        {actions.canCancelOwn || actions.canCancelAsManager ? (
          <Button variant="destructive" onClick={() => setCancelOpen(true)}>
            Cancel receipt
          </Button>
        ) : null}
      </div>
      {(actions.canSubmit || actions.canVerify) && !receivingProofReady ? (
        <p role="status" className="mb-4 text-sm text-destructive">
          Receiving proof is required before you can{" "}
          {actions.canSubmit ? "submit" : "verify"} this receipt.
        </p>
      ) : null}
      {actions.canSubmit &&
      receivingProofReady &&
      dualWriteEnabled &&
      !attributionsReady ? (
        <p role="status" className="mb-4 text-sm text-destructive">
          Save lot cases for every accepted line, including expiry dates where
          required, before you can submit this receipt.
        </p>
      ) : null}
      {actions.canVerify && dualWriteEnabled && !attributionsReady ? (
        <p role="status" className="mb-4 text-sm text-destructive">
          This receipt is missing Store Keeper lot cases. Reject it so the Store
          Keeper can complete the lots and submit again.
        </p>
      ) : null}
      {actions.canEdit && options.isLoading ? <LoadingBlock label="Loading receipt editor" /> : null}
      {actions.canEdit && options.error ? (
        <p role="alert" className="text-sm text-destructive">
          {options.error.message}
        </p>
      ) : null}
      {actions.canEdit && options.data ? (
        <ReceiptForm
          key={receipt.updated_at}
          initial={initial}
          options={options.data}
          pending={update.isPending}
          submitLabel="Save draft"
          onSubmit={(values) => update.mutate(values)}
        />
      ) : (
        <ReceiptLines receipt={receipt} />
      )}
      {dualWriteEnabled ? (
        <ReceiptLotAttributionPanel
          receipt={receipt}
          canEdit={canEditAttributions}
          onSaved={refresh}
        />
      ) : null}
      <ReceiptReceivingProofPanel
        receipt={receipt}
        canEdit={canEditReceivingProofs}
        onChanged={refresh}
      />
      {receipt.transactions.length > 0 ? (
        <section className="mt-8">
          <h2 className="mb-3 text-sm font-semibold">Stock transactions</h2>
          <ul className="grid gap-2 text-sm">
            {receipt.transactions.map((row) => (
              <li key={row.id}>
                {row.reference_number} · {row.quantity} accepted cases
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <AppModal
        open={holdOpen}
        onOpenChange={setHoldOpen}
        title="Reject receipt"
        description="Reject this receipt so the Store Keeper can correct the lots, proof, or counts and submit it again."
        footer={
          <>
            <Button variant="outline" onClick={() => setHoldOpen(false)}>
              Close
            </Button>
            <Button disabled={hold.isPending || reason.trim().length === 0} onClick={() => hold.mutate()}>
              Reject receipt
            </Button>
          </>
        }
      >
        <TextField label="Reject reason" value={reason} onChange={(event) => setReason(event.target.value)} />
      </AppModal>
      <AppModal
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel receipt"
        description="A cancelled receipt cannot be reopened, and its supplier document cannot be used again."
        footer={
          <>
            <Button variant="outline" onClick={() => setCancelOpen(false)}>
              Close
            </Button>
            <Button
              variant="destructive"
              disabled={cancel.isPending || reason.trim().length === 0}
              onClick={() => cancel.mutate()}
            >
              Cancel receipt
            </Button>
          </>
        }
      >
        <TextField
          label="Cancellation reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </AppModal>
      <AppModal
        open={verifyOpen}
        onOpenChange={setVerifyOpen}
        title="Verify receipt"
        description="Verifying this receipt will permanently post the accepted carton cases to inventory. This action cannot be undone."
        footer={
          <>
            <Button variant="outline" onClick={() => setVerifyOpen(false)}>
              Close
            </Button>
            <Button
              disabled={verify.isPending || !lotsReadyForPosting}
              onClick={() => verify.mutate()}
            >
              Verify and post
            </Button>
          </>
        }
      >
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <Fact label="Document cases" value={String(totals.documentCases)} />
          <Fact label="Counted cases" value={String(totals.countedCases)} />
          <Fact label="Damaged cases" value={String(totals.damagedCases)} />
          <Fact label="Accepted cases" value={String(totals.acceptedCases)} />
        </dl>
        {dualWriteEnabled && !attributionsReady ? (
          <p role="alert" className="mt-3 text-sm text-destructive">
            Complete lot attributions for every accepted line before verify.
          </p>
        ) : null}
      </AppModal>
    </>
  )
}

type AttributionDraft = {
  cartonQuantity: string
  manufacturerLotCode: string
  manufacturedOn: string
  expiryDate: string
}

function emptyAttribution(): AttributionDraft {
  return {
    cartonQuantity: "",
    manufacturerLotCode: "",
    manufacturedOn: "",
    expiryDate: "",
  }
}

function ReceiptLotAttributionPanel({
  receipt,
  canEdit,
  onSaved,
}: {
  receipt: StockReceipt
  canEdit: boolean
  onSaved: () => Promise<void>
}) {
  return (
    <section className="mt-8 grid gap-4">
      <h2 className="text-sm font-semibold">Lot attributions</h2>
      <p className="text-sm text-muted-foreground">
        Store Keeper saves accepted cases against one or more lots before submit.
        Accounts reviews these lots and does not edit them. Expiry-controlled
        products need an expiry date.
      </p>
      {receipt.lines.map((line) => (
        <LineAttributionEditor
          key={line.id}
          line={line}
          canEdit={canEdit}
          onSaved={onSaved}
        />
      ))}
    </section>
  )
}

function LineAttributionEditor({
  line,
  canEdit,
  onSaved,
}: {
  line: ReceiptLine
  canEdit: boolean
  onSaved: () => Promise<void>
}) {
  const existing = (line.lot_attributions ?? []).map((row) => ({
    cartonQuantity: String(row.carton_quantity),
    manufacturerLotCode: row.manufacturer_lot_code ?? "",
    manufacturedOn: row.manufactured_on ?? "",
    expiryDate: row.expiry_date ?? "",
  }))
  const [rows, setRows] = useState<AttributionDraft[]>(
    existing.length > 0 ? existing : line.accepted_cases > 0 ? [emptyAttribution()] : [],
  )
  const needsClassification = receiptLineNeedsExpiryClassification(
    line.expiry_policy,
    line.accepted_cases,
  )
  const save = useMutation({
    mutationFn: () =>
      setStockReceiptLineLotAttributions(
        line.id,
        rows
          .filter((row) => Number(row.cartonQuantity) > 0)
          .map((row) => ({
            carton_quantity: Number(row.cartonQuantity),
            manufacturer_lot_code: row.manufacturerLotCode.trim() || null,
            manufactured_on: row.manufacturedOn.trim() || null,
            expiry_date: row.expiryDate.trim() || null,
          })),
      ),
    onSuccess: async () => {
      notify.success(`Lot attributions saved for ${line.product_sku}`)
      await onSaved()
    },
    onError: (error: Error) => notify.error(receivingErrorMessage(error)),
  })
  const classify = useMutation({
    mutationFn: (policy: "expiry_controlled" | "non_expiring") =>
      classifyUnclassifiedProductForReceiving(line.product_id, policy),
    onSuccess: async (_product, policy) => {
      notify.success(
        policy === "expiry_controlled"
          ? `${line.product_sku} classified as expiry-controlled`
          : `${line.product_sku} classified as non-expiring`,
      )
      await onSaved()
    },
    onError: (error: Error) => notify.error(receivingErrorMessage(error)),
  })
  const attributed = rows.reduce((sum, row) => sum + (Number(row.cartonQuantity) || 0), 0)

  return (
    <article className="grid gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
      <div className="text-sm">
        <p className="font-medium">
          {line.product_name} ({line.product_sku})
        </p>
        <p className="text-muted-foreground">
          Accepted {line.accepted_cases} · Policy {line.expiry_policy ?? "unclassified"} · Attributed{" "}
          {attributed}
        </p>
      </div>
      {line.accepted_cases === 0 ? (
        <p className="text-sm text-muted-foreground">Zero-accepted lines cannot carry lots.</p>
      ) : (
        <>
          {needsClassification ? (
            <div className="grid gap-2">
              <p role="alert" className="text-sm text-destructive">
                This product has no expiry policy. Classify it before lots can be saved.
              </p>
              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={classify.isPending}
                    onClick={() => classify.mutate("expiry_controlled")}
                  >
                    Expiry-controlled
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={classify.isPending}
                    onClick={() => classify.mutate("non_expiring")}
                  >
                    Does not expire
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
          {rows.map((row, index) => (
            <div key={index} className="grid gap-2 md:grid-cols-4">
              <TextField
                label="Quantity (Cases)"
                inputMode="numeric"
                value={row.cartonQuantity}
                disabled={!canEdit}
                onChange={(event) => {
                  const next = [...rows]
                  next[index] = { ...row, cartonQuantity: event.target.value }
                  setRows(next)
                }}
              />
              <TextField
                label="Manufacturer lot"
                value={row.manufacturerLotCode}
                disabled={!canEdit}
                onChange={(event) => {
                  const next = [...rows]
                  next[index] = { ...row, manufacturerLotCode: event.target.value }
                  setRows(next)
                }}
              />
              <TextField
                label="Manufactured on"
                type="date"
                value={row.manufacturedOn}
                disabled={!canEdit}
                onChange={(event) => {
                  const next = [...rows]
                  next[index] = { ...row, manufacturedOn: event.target.value }
                  setRows(next)
                }}
              />
              <TextField
                label="Expiry date"
                type="date"
                value={row.expiryDate}
                disabled={!canEdit || line.expiry_policy === "non_expiring"}
                onChange={(event) => {
                  const next = [...rows]
                  next[index] = { ...row, expiryDate: event.target.value }
                  setRows(next)
                }}
              />
            </div>
          ))}
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setRows([...rows, emptyAttribution()])}>
                Add lot
              </Button>
              {rows.length > 1 ? (
                <Button type="button" variant="outline" onClick={() => setRows(rows.slice(0, -1))}>
                  Remove last
                </Button>
              ) : null}
              <Button
                type="button"
                disabled={save.isPending || needsClassification}
                onClick={() => save.mutate()}
              >
                Save attributions
              </Button>
            </div>
          ) : null}
        </>
      )}
    </article>
  )
}

function ReceiptLines({ receipt }: { receipt: StockReceipt }) {
  return (
    <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
      <table className="w-full min-w-[48rem] text-left text-sm">
        <thead className="text-xs tracking-wide text-muted-foreground uppercase">
          <tr>
            <th className="px-4 py-3 font-medium">Product</th>
            <th className="px-4 py-3 font-medium">Location</th>
            <th className="px-4 py-3 text-right font-medium">Document</th>
            <th className="px-4 py-3 text-right font-medium">Counted</th>
            <th className="px-4 py-3 text-right font-medium">Damaged</th>
            <th className="px-4 py-3 text-right font-medium">Accepted</th>
            <th className="px-4 py-3 text-right font-medium">Buy / piece</th>
            <th className="px-4 py-3 text-right font-medium">Sell / piece</th>
          </tr>
        </thead>
        <tbody>
          {receipt.lines.map((line) => (
            <tr key={line.id} className="border-t border-slate-100">
              <td className="px-4 py-3">
                {line.product_name}
                <span className="ml-2 text-muted-foreground">{line.product_sku}</span>
              </td>
              <td className="px-4 py-3">
                {line.zone_code} / {line.crate_code}
              </td>
              <td className="px-4 py-3 text-right">
                {formatCasesAndPieces(line.document_cases)}
              </td>
              <td className="px-4 py-3 text-right">
                {formatCasesAndPieces(line.counted_cases)}
              </td>
              <td className="px-4 py-3 text-right">
                {formatCasesAndPieces(line.damaged_cases)}
              </td>
              <td className="px-4 py-3 text-right">
                {formatCasesAndPieces(line.accepted_cases)}
              </td>
              <td className="px-4 py-3 text-right">
                {line.buying_price_per_piece == null || line.buying_price_per_piece === ""
                  ? "—"
                  : formatInr(line.buying_price_per_piece)}
              </td>
              <td className="px-4 py-3 text-right">
                {line.selling_price_per_piece == null || line.selling_price_per_piece === ""
                  ? line.price_per_case == null || line.price_per_case === ""
                    ? "—"
                    : `${formatInr(line.price_per_case)} / case`
                  : formatInr(line.selling_price_per_piece)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ReceiptDetailPage() {
  return <ReceiptRecordPage />
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  )
}
