import { useRef, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import {
  getAttachmentUrl,
  uploadTicketAttachment,
  type TicketAttachment,
} from "@/lib/purchasing/api"
import { validateAttachmentFile } from "@/lib/purchasing/rules"
import { inputClass } from "@/features/purchasing/components/styles"

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Files on a ticket: quotations, photos, bills. They live in a private bucket and open through
 * a short-lived link. Only the requester can add files, and only while the ticket is open.
 */
export function TicketAttachments({
  ticketId,
  attachments,
  canAttach,
}: {
  ticketId: string
  attachments: TicketAttachment[]
  canAttach: boolean
}) {
  const queryClient = useQueryClient()
  const fileInput = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [label, setLabel] = useState("")
  const [fileError, setFileError] = useState<string | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)

  const upload = useMutation({
    retry: false,
    mutationFn: uploadTicketAttachment,
    onSuccess: async () => {
      setFile(null)
      setLabel("")
      if (fileInput.current) fileInput.current.value = ""
      await queryClient.invalidateQueries({ queryKey: ["purchasing-ticket", ticketId] })
    },
  })

  async function openFile(path: string) {
    setOpenError(null)
    try {
      window.open(await getAttachmentUrl(path), "_blank", "noopener,noreferrer")
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : "The file could not be opened.")
    }
  }

  return (
    <section aria-label="Files" className="grid gap-3">
      <h2 className="text-base font-semibold">Files</h2>
      {attachments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No files attached.</p>
      ) : (
        <ul className="grid gap-2">
          {attachments.map((attachment) => (
            <li
              key={attachment.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-sm ring-1 ring-border"
            >
              <span className="min-w-0 break-words">
                <span className="font-medium">{attachment.label ?? attachment.file_name}</span>
                <span className="block text-xs text-muted-foreground">
                  {attachment.file_name} · {formatSize(attachment.size_bytes)} ·{" "}
                  {attachment.uploader_name ?? "Unknown"}
                </span>
              </span>
              <Button type="button" variant="outline" onClick={() => void openFile(attachment.storage_path)}>
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}
      {openError ? (
        <p role="alert" className="text-sm text-destructive">
          {openError}
        </p>
      ) : null}

      {canAttach ? (
        <form
          className="grid gap-2 sm:max-w-xl"
          onSubmit={(event) => {
            event.preventDefault()
            if (!file) return
            upload.mutate({ ticketId, file, label })
          }}
        >
          <label className="grid gap-1 text-sm font-medium">
            Add a file (PDF, JPEG, PNG or WebP, up to 10 MB)
            <input
              ref={fileInput}
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              className={inputClass}
              onChange={(event) => {
                const chosen = event.target.files?.[0] ?? null
                const problem = chosen ? validateAttachmentFile(chosen) : null
                setFileError(problem)
                setFile(problem ? null : chosen)
              }}
              aria-label="File"
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Label (optional)
            <input
              className={inputClass}
              value={label}
              maxLength={80}
              onChange={(event) => setLabel(event.target.value)}
              aria-label="File label"
            />
          </label>
          {fileError ? (
            <p role="alert" className="text-sm text-destructive">
              {fileError}
            </p>
          ) : null}
          {upload.error ? (
            <p role="alert" className="text-sm text-destructive">
              {upload.error.message}
            </p>
          ) : null}
          <div>
            <Button type="submit" variant="outline" disabled={!file || upload.isPending}>
              {upload.isPending ? "Uploading…" : "Upload file"}
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  )
}
