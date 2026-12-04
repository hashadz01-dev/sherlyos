/**
 * Compose window for the Email inbox: To, Cc, Subject, message and attachments.
 * Sends through the gmail-inbox Edge Function, so the mail leaves from the company Gmail mailbox
 * and is kept in its Sent folder. The parent remounts this component (via `key`) for every new draft.
 *
 * With `restock` set (a supplier chosen in Restock), Subject and Message are not typed. The left side
 * asks for the template's fields and the right side shows the finished email; that rendered mail is
 * what gets sent. Without it, this is the plain free-text window.
 */
import { useRef, useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { Paperclip, X } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RestockFieldsForm, RestockMailPreview } from "@/features/emails/RestockMailPanels"
import { sendGmailMessage } from "@/lib/emails/api"
import {
  isDraftDirty,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  validateDraft,
  type ComposeDraft,
} from "@/lib/emails/compose"
import { fileToBase64, formatFileSize } from "@/lib/emails/format"
import {
  missingFields,
  renderRestockMail,
  renderRestockPreview,
  type RestockContext,
  type TemplateValues,
} from "@/lib/emails/restock-templates"
import { notify } from "@/lib/utilities/notify"

type ComposeMailDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Window heading, e.g. "New message" or "Message to AVT". */
  title: string
  /** Starting values. To is only prefilled when the caller actually has an address. */
  initialDraft: ComposeDraft
  /** When set, the message comes from this supplier template instead of being typed. */
  restock?: RestockContext
}

export function ComposeMailDialog({
  open,
  onOpenChange,
  title,
  initialDraft,
  restock,
}: ComposeMailDialogProps) {
  const [draft, setDraft] = useState<ComposeDraft>(initialDraft)
  // What the user typed into the template's fields (restock only).
  const [values, setValues] = useState<TemplateValues>({})
  const [files, setFiles] = useState<File[]>([])
  const [showCc, setShowCc] = useState(Boolean(initialDraft.cc))
  const [error, setError] = useState<string | null>(null)
  // Shown in the footer instead of the browser's confirm popup when a typed draft is about to be closed.
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  // The mail as it will leave: the template filled in for restock, otherwise exactly what was typed.
  const outgoing: ComposeDraft = restock
    ? { ...draft, ...renderRestockMail(restock, values) }
    : draft
  // The untouched starting mail, to tell whether anything was changed. Fixed at first render.
  const [baseline] = useState<ComposeDraft>(() =>
    restock ? { ...initialDraft, ...renderRestockMail(restock, {}) } : initialDraft,
  )

  const send = useMutation({
    mutationFn: async () => {
      // Files are encoded only now, so a draft that is never sent never reads them.
      const attachments = await Promise.all(
        files.map(async (file) => ({
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          data: await fileToBase64(file),
        })),
      )
      return sendGmailMessage({ ...outgoing, attachments })
    },
    onSuccess: () => {
      notify.success("Email sent")
      onOpenChange(false)
    },
    onError: (caught: Error) => setError(caught.message || "The email could not be sent."),
  })

  function patch(partial: Partial<ComposeDraft>) {
    setError(null)
    setDraft((current) => ({ ...current, ...partial }))
  }

  /** Record one template field; a stale "fill in" error goes away as soon as the user types. */
  function patchValue(key: string, value: string) {
    setError(null)
    setValues((current) => ({ ...current, [key]: value }))
  }

  /** Add chosen files, refusing any that would break the count or size limits. */
  function addFiles(chosen: FileList | null) {
    if (!chosen) return
    const next = [...files, ...Array.from(chosen)]
    const total = next.reduce((sum, file) => sum + file.size, 0)
    if (next.length > MAX_ATTACHMENTS) {
      setError(`Attach at most ${MAX_ATTACHMENTS} files.`)
      return
    }
    if (total > MAX_ATTACHMENT_BYTES) {
      setError(
        `Attachments are too large. Keep the total under ${Math.floor(MAX_ATTACHMENT_BYTES / 1_000_000)} MB.`,
      )
      return
    }
    setError(null)
    setFiles(next)
  }

  function submit() {
    // A template mail never goes out with "__" still in it.
    if (restock) {
      const missing = missingFields(restock.template, values)
      if (missing.length > 0) {
        setError(`Fill in ${missing.map((field) => field.label).join(", ")} before sending.`)
        return
      }
    }
    const problem = validateDraft(outgoing, files)
    if (problem) {
      setError(problem)
      return
    }
    setError(null)
    send.mutate()
  }

  /**
   * Closing with typed content asks first, so a stray click outside the window does not lose the mail.
   * The question is asked inside the window (footer), not with the browser's popup.
   */
  function handleOpenChange(next: boolean) {
    if (!next) {
      // A send in flight cannot be cancelled, so the window stays until Gmail answers.
      if (send.isPending) return
      if (isDraftDirty(baseline, outgoing, files.length)) {
        setConfirmDiscard(true)
        return
      }
    }
    onOpenChange(next)
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)

  // To and Cc: the same in both modes.
  const recipientFields = (
    <>
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="compose-to" className="text-sm font-medium">
            To
          </Label>
          {showCc ? null : (
            <button
              type="button"
              className="text-xs text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => setShowCc(true)}
            >
              Add Cc
            </button>
          )}
        </div>
        <Input
          id="compose-to"
          type="text"
          autoComplete="off"
          value={draft.to}
          placeholder="name@example.com — separate several with commas"
          disabled={send.isPending}
          onChange={(event) => patch({ to: event.target.value })}
        />
      </div>

      {showCc ? (
        <div className="grid gap-1.5">
          <Label htmlFor="compose-cc" className="text-sm font-medium">
            Cc
          </Label>
          <Input
            id="compose-cc"
            type="text"
            autoComplete="off"
            value={draft.cc}
            disabled={send.isPending}
            onChange={(event) => patch({ cc: event.target.value })}
          />
        </div>
      ) : null}
    </>
  )

  // Attach button and the list of chosen files: the same in both modes.
  const attachments = (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            addFiles(event.target.files)
            // Cleared so choosing the same file again after removing it still fires onChange.
            event.target.value = ""
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={send.isPending}
          onClick={() => fileInput.current?.click()}
        >
          <Paperclip aria-hidden="true" />
          Attach files
        </Button>
        <span className="text-xs text-muted-foreground">
          Up to {MAX_ATTACHMENTS} files, {Math.floor(MAX_ATTACHMENT_BYTES / 1_000_000)} MB in total
          {files.length > 0 ? ` · ${formatFileSize(totalBytes)} attached` : ""}
        </span>
      </div>
      {files.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {files.map((file, index) => (
            <li
              key={`${file.name}-${index}`}
              className="flex max-w-full items-center gap-2 rounded-lg border border-border bg-muted/40 py-1 pr-1 pl-2.5 text-sm"
            >
              <span className="break-all">{file.name}</span>
              <span className="whitespace-nowrap text-xs text-muted-foreground">
                {formatFileSize(file.size)}
              </span>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                disabled={send.isPending}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => setFiles((current) => current.filter((_, at) => at !== index))}
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )

  const errorMessage = error ? (
    <p role="alert" className="text-sm break-words text-destructive">
      {error}
    </p>
  ) : null

  // Computed only for restock; the free-text window has no template to preview.
  const preview = restock ? renderRestockPreview(restock, values) : null

  return (
    <AppModal
      open={open}
      onOpenChange={handleOpenChange}
      title={title}
      description="Sent from the company Gmail mailbox. A copy stays in its Sent folder."
      // sm:max-w-* is needed: the base dialog sets sm:max-w-sm, which a plain max-w-* cannot override.
      // Restock is wider because it holds the fields and the preview side by side.
      contentClassName={`max-h-[92vh] overflow-y-auto ${restock ? "sm:max-w-5xl" : "sm:max-w-4xl"}`}
      footer={
        confirmDiscard ? (
          <>
            <p role="alert" className="text-sm font-medium text-foreground sm:mr-auto sm:self-center">
              Discard this message? What you typed will be lost.
            </p>
            <Button type="button" variant="outline" onClick={() => setConfirmDiscard(false)}>
              Keep editing
            </Button>
            <Button type="button" variant="destructive" onClick={() => onOpenChange(false)}>
              Discard
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={send.isPending}
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="button" disabled={send.isPending} onClick={submit}>
              {send.isPending ? "Sending…" : "Send"}
            </Button>
          </>
        )
      }
    >
      {restock && preview ? (
        // Fields on the left, finished email on the right; they stack on narrow screens.
        <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="grid content-start gap-4">
            {recipientFields}
            <RestockFieldsForm
              template={restock.template}
              values={values}
              onChange={patchValue}
              disabled={send.isPending}
            />
            {attachments}
            {errorMessage}
          </div>
          <RestockMailPreview to={draft.to} subject={preview.subject} body={preview.body} />
        </div>
      ) : (
        <div className="grid gap-4">
          {recipientFields}

          <div className="grid gap-1.5">
            <Label htmlFor="compose-subject" className="text-sm font-medium">
              Subject
            </Label>
            <Input
              id="compose-subject"
              type="text"
              maxLength={300}
              value={draft.subject}
              disabled={send.isPending}
              onChange={(event) => patch({ subject: event.target.value })}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="compose-body" className="text-sm font-medium">
              Message
            </Label>
            <textarea
              id="compose-body"
              className="min-h-80 w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              value={draft.text}
              maxLength={100_000}
              disabled={send.isPending}
              onChange={(event) => patch({ text: event.target.value })}
            />
          </div>

          {attachments}
          {errorMessage}
        </div>
      )}
    </AppModal>
  )
}
