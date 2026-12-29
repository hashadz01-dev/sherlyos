/**
 * Accounts channel for Driver and Helper delivery selfies.
 * A date filter lists that IST day, with pending verification kept at the top.
 * Verify writes the punch. Reject sends the selfie back so the person can record again.
 */
import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ClipboardCheck } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  deliveryAttendanceKeys,
  listDeliveryAttendanceReviews,
  rejectDeliveryAttendance,
  signedDeliveryAttendanceUrl,
  verifyDeliveryAttendance,
  type DeliveryAttendanceReviewRow,
} from "@/lib/attendance/delivery-attendance"
import { deliveryAttendanceStatusLabel } from "@/lib/attendance/delivery-review"
import { attendanceKeys } from "@/lib/attendance/api"
import { formatIstTime, istDateKey } from "@/lib/attendance/rules"
import { myProfileKeys } from "@/lib/alm/sidebar-profile"
import { notify } from "@/lib/utilities/notify"

export function DeliveryAttendanceReviewPage() {
  useDocumentTitle("Attendance verification")
  const queryClient = useQueryClient()
  const [workDate, setWorkDate] = useState(istDateKey())
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [note, setNote] = useState("")

  const reviews = useQuery({
    queryKey: deliveryAttendanceKeys.reviews(workDate),
    queryFn: () => listDeliveryAttendanceReviews(workDate),
    enabled: Boolean(workDate),
  })

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: deliveryAttendanceKeys.reviews(workDate) }),
      queryClient.invalidateQueries({ queryKey: deliveryAttendanceKeys.pendingCount }),
      queryClient.invalidateQueries({ queryKey: deliveryAttendanceKeys.context }),
      queryClient.invalidateQueries({ queryKey: attendanceKeys.all }),
      queryClient.invalidateQueries({ queryKey: myProfileKeys.all }),
    ])
  }

  const verify = useMutation({
    mutationFn: verifyDeliveryAttendance,
    onSuccess: async () => {
      notify.success("Delivery attendance verified.")
      await refresh()
    },
    onError: (error) => {
      notify.error(error instanceof Error ? error.message : "Could not verify this attendance.")
    },
  })

  const reject = useMutation({
    mutationFn: ({ markId, reviewNote }: { markId: string; reviewNote: string }) =>
      rejectDeliveryAttendance(markId, reviewNote),
    onSuccess: async () => {
      notify.success("Delivery attendance sent back.")
      setRejectingId(null)
      setNote("")
      await refresh()
    },
    onError: (error) => {
      notify.error(error instanceof Error ? error.message : "Could not reject this attendance.")
    },
  })

  const rows = reviews.data ?? []
  const pendingCount = rows.filter((row) => row.status === "pending").length

  return (
    <section className="space-y-4">
      <PageHeader
        title="Attendance verification"
        description="Driver and Helper selfies wait here. Attendance is recorded only after Accounts verifies the photo."
      />

      <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-card p-4 ring-1 ring-border">
        <label className="grid gap-1.5 text-sm font-medium">
          <span className="leading-none">Date</span>
          <input
            aria-label="Attendance date"
            type="date"
            value={workDate}
            onChange={(event) => setWorkDate(event.target.value)}
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
          />
        </label>
        <p className="pb-2 text-sm text-muted-foreground">
          {pendingCount} pending on this date
        </p>
      </div>

      {reviews.isLoading ? <LoadingBlock label="Loading delivery attendance…" /> : null}
      {reviews.isError ? (
        <p className="text-sm text-destructive">
          {reviews.error instanceof Error
            ? reviews.error.message
            : "Delivery attendance could not be loaded."}
        </p>
      ) : null}

      {!reviews.isLoading && rows.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="No delivery attendance on this date"
          description="Selfies sent by Driver and Helper appear here for Accounts to verify."
        />
      ) : null}

      <div className="grid gap-3">
        {rows.map((row) => (
          <ReviewCard
            key={row.id}
            row={row}
            busy={verify.isPending || reject.isPending}
            rejecting={rejectingId === row.id}
            note={note}
            onNote={setNote}
            onVerify={() => verify.mutate(row.id)}
            onStartReject={() => {
              setRejectingId(row.id)
              setNote("")
            }}
            onCancelReject={() => {
              setRejectingId(null)
              setNote("")
            }}
            onReject={() => reject.mutate({ markId: row.id, reviewNote: note })}
          />
        ))}
      </div>
    </section>
  )
}

function ReviewCard({
  row,
  busy,
  rejecting,
  note,
  onNote,
  onVerify,
  onStartReject,
  onCancelReject,
  onReject,
}: {
  row: DeliveryAttendanceReviewRow
  busy: boolean
  rejecting: boolean
  note: string
  onNote: (value: string) => void
  onVerify: () => void
  onStartReject: () => void
  onCancelReject: () => void
  onReject: () => void
}) {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void signedDeliveryAttendanceUrl(row.photo_path).then((next) => {
      if (!cancelled) setUrl(next)
    })
    return () => {
      cancelled = true
    }
  }, [row.photo_path])

  const tone =
    row.status === "verified" ? "success" : row.status === "rejected" ? "danger" : "warning"

  return (
    <article className="grid gap-4 rounded-2xl bg-card p-4 ring-1 ring-border md:grid-cols-[220px_1fr]">
      {url ? (
        <img
          src={url}
          alt={`${row.full_name} ${row.kind} selfie`}
          className="h-44 w-full rounded-xl object-cover"
        />
      ) : (
        <div className="flex h-44 items-center justify-center rounded-xl bg-slate-50 text-xs text-muted-foreground">
          Loading selfie
        </div>
      )}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-navy">
            {row.full_name} · {row.employee_code}
          </h3>
          <StatusBadge tone={tone}>{deliveryAttendanceStatusLabel(row.status)}</StatusBadge>
        </div>
        <p className="text-sm text-muted-foreground">
          {row.designation} · {row.kind === "out" ? "Out" : "In"} · {formatIstTime(row.captured_at)}
        </p>
        <p className="text-xs text-muted-foreground">
          {row.place_label || "Location recorded"} · {row.latitude.toFixed(5)}, {row.longitude.toFixed(5)}
        </p>
        {row.review_note ? (
          <p className="text-xs text-muted-foreground">Note: {row.review_note}</p>
        ) : null}
        {row.status === "pending" ? (
          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="button" disabled={busy} onClick={onVerify}>
              Verify
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={onStartReject}>
              Reject
            </Button>
          </div>
        ) : null}
        {rejecting ? (
          <div className="grid gap-2 pt-1">
            <input
              aria-label="Rejection note"
              value={note}
              onChange={(event) => onNote(event.target.value)}
              placeholder="Optional note"
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={onReject}>
                Send back
              </Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={onCancelReject}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </article>
  )
}
