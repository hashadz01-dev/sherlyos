/**
 * Accounts types in the invoice Tally issued. The server compares the total with
 * this bill before the draft mark comes off.
 */
import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { invoiceKeys } from "@/lib/invoices/api"
import {
  recordTallyInvoiceReference,
  removeTallyInvoiceReference,
  tallyInvoiceKeys,
  type TallyInvoiceReference,
} from "@/lib/invoices/tally-invoice"
import { notify } from "@/lib/utilities/notify"

const inputClass =
  "h-10 rounded-lg border border-input px-3 text-sm font-normal"

export function TallyInvoicePanel({
  noteId,
  version,
  reference,
}: {
  noteId: string
  version: number
  reference: TallyInvoiceReference | null
}) {
  const queryClient = useQueryClient()
  const [number, setNumber] = useState("")
  const [date, setDate] = useState("")
  const [total, setTotal] = useState("")
  const [isEInvoice, setIsEInvoice] = useState(false)
  const [reason, setReason] = useState("")

  const refresh = async () => {
    // The sheet reads the Tally number from the note, so both queries must reload.
    await queryClient.invalidateQueries({
      queryKey: tallyInvoiceKeys.reference(noteId),
    })
    await queryClient.invalidateQueries({ queryKey: invoiceKeys.detail(noteId) })
  }

  const record = useMutation({
    mutationFn: () =>
      recordTallyInvoiceReference({
        noteId,
        expectedVersion: version,
        invoiceNumber: number,
        invoiceDate: date,
        invoiceTotal: Number(total),
        isEInvoice,
      }),
    onSuccess: async () => {
      notify.success("Tally invoice number saved on this bill.")
      await refresh()
    },
    onError: (error: Error) => notify.error(error.message),
  })
  const remove = useMutation({
    mutationFn: () => removeTallyInvoiceReference(noteId, reason),
    onSuccess: async () => {
      notify.success("Tally invoice number removed. The bill is a draft again.")
      setReason("")
      await refresh()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  return (
    <section
      aria-label="Tally invoice"
      className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 print:hidden"
    >
      <h2 className="text-sm font-semibold">Tally invoice</h2>
      {reference ? (
        <>
          <p className="mt-1 text-sm">
            {reference.invoice_number}
            {reference.is_e_invoice
              ? " · E-invoice. Give the shop the PDF from Tally; this bill stays a reference copy."
              : null}
          </p>
          <form
            className="mt-3 flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              remove.mutate()
            }}
          >
            <label className="grid gap-1 text-sm font-medium">
              Reason for removing
              <input
                className={inputClass}
                value={reason}
                maxLength={500}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <Button
              type="submit"
              variant="outline"
              disabled={remove.isPending || reason.trim() === ""}
            >
              Remove number
            </Button>
          </form>
        </>
      ) : (
        <form
          className="mt-3 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            record.mutate()
          }}
        >
          <label className="grid gap-1 text-sm font-medium">
            Invoice number in Tally
            <input
              className={inputClass}
              value={number}
              maxLength={16}
              required
              onChange={(event) => setNumber(event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Invoice date
            <input
              type="date"
              className={inputClass}
              value={date}
              required
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Total in Tally
            <input
              type="number"
              min="0.01"
              step="0.01"
              className={inputClass}
              value={total}
              required
              onChange={(event) => setTotal(event.target.value)}
            />
          </label>
          <label className="flex h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isEInvoice}
              onChange={(event) => setIsEInvoice(event.target.checked)}
            />
            Tally made an e-invoice (IRN)
          </label>
          <Button type="submit" disabled={record.isPending}>
            Save Tally invoice
          </Button>
        </form>
      )}
    </section>
  )
}
