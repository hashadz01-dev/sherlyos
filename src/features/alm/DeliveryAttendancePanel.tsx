/**
 * Delivery attendance on ALM Dash.
 * A Driver or Helper records In and Out with a front-camera selfie and a geo stamp.
 * Pending and rejected photos stay visible; verified selfies leave the Dash strip.
 */
import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { VerificationGeoCamera } from "@/features/stock-verification/VerificationGeoCamera"
import {
  deliveryAttendanceKeys,
  getDeliveryAttendanceContext,
  listDeliveryAttendance,
  recordDeliveryAttendance,
  signedDeliveryAttendanceUrl,
  type DeliveryAttendanceKind,
  type DeliveryAttendanceMark,
} from "@/lib/attendance/delivery-attendance"
import { attendanceKeys } from "@/lib/attendance/api"
import { formatIstTime } from "@/lib/attendance/rules"
import {
  dashDeliveryAttendanceMarks,
  deliveryAttendanceStatusLabel,
} from "@/lib/attendance/delivery-review"
import { myProfileKeys } from "@/lib/alm/sidebar-profile"
import { lookupPodPlaceLabel, readPodGeoTag } from "@/features/dispatch/pod-geo-stamp"
import { notify } from "@/lib/utilities/notify"
import { StatusBadge } from "@/components/shared/StatusBadge"

export function DeliveryAttendancePanel({
  employeeId,
  workDate,
}: {
  employeeId: string
  workDate: string
}) {
  const queryClient = useQueryClient()
  const [kind, setKind] = useState<DeliveryAttendanceKind | null>(null)
  const [saving, setSaving] = useState(false)

  const context = useQuery({
    queryKey: deliveryAttendanceKeys.context,
    queryFn: getDeliveryAttendanceContext,
  })
  const dayMarks = useQuery({
    queryKey: deliveryAttendanceKeys.day(employeeId, workDate),
    queryFn: () => listDeliveryAttendance(employeeId, workDate),
    enabled: Boolean(employeeId && workDate),
  })

  const marks = dayMarks.data ?? []
  // Rejected selfies can be taken again. Pending and verified still count as sent.
  const openMarks = marks.filter((mark) => mark.status !== "rejected")
  const hasIn = openMarks.some((mark) => mark.kind === "in")
  const hasOut = openMarks.some((mark) => mark.kind === "out")
  // Verified selfies already became punches, so they leave the Dash photo strip.
  const visibleMarks = dashDeliveryAttendanceMarks(marks)
  // Recording is only for the signed-in Driver/Helper, and only on today's IST date.
  const recordingToday =
    context.data?.employee_id === employeeId && context.data?.work_date === workDate

  const save = useMutation({
    mutationFn: recordDeliveryAttendance,
    onSuccess: async () => {
      notify.success("Sent to Accounts for verification.")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: deliveryAttendanceKeys.context }),
        queryClient.invalidateQueries({ queryKey: deliveryAttendanceKeys.day(employeeId, workDate) }),
        queryClient.invalidateQueries({ queryKey: myProfileKeys.all }),
        queryClient.invalidateQueries({ queryKey: attendanceKeys.all }),
      ])
    },
  })

  async function onCapture(file: File) {
    if (!kind || !context.data?.employee_id) return
    setSaving(true)
    try {
      const geo = await readPodGeoTag()
      const place = await lookupPodPlaceLabel(geo.latitude, geo.longitude)
      await save.mutateAsync({
        employeeId: context.data.employee_id,
        kind,
        file,
        latitude: geo.latitude,
        longitude: geo.longitude,
        accuracyM: geo.accuracyM,
        placeLabel: place?.title ?? null,
      })
      setKind(null)
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Delivery attendance could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  if (
    !recordingToday &&
    visibleMarks.length === 0 &&
    !dayMarks.isLoading &&
    !context.isLoading &&
    !context.isError &&
    !dayMarks.isError
  ) {
    return null
  }

  return (
    <section className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
      <h3 className="text-sm font-semibold text-navy">Delivery attendance</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Driver and Helper record In and Out with a selfie. Accounts verifies the photo before it counts as attendance.
      </p>
      {context.isError || dayMarks.isError ? (
        <p className="mt-2 text-xs text-destructive">Delivery attendance could not be loaded.</p>
      ) : null}

      {recordingToday ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            type="button"
            disabled={hasIn || saving || context.isLoading}
            onClick={() => setKind("in")}
          >
            {hasIn ? "In sent" : "Record In selfie"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!hasIn || hasOut || saving || context.isLoading}
            onClick={() => setKind("out")}
          >
            {hasOut ? "Out sent" : "Record Out selfie"}
          </Button>
        </div>
      ) : null}

      {visibleMarks.length > 0 ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {visibleMarks.map((mark) => (
            <MarkCard key={mark.id} mark={mark} />
          ))}
        </div>
      ) : null}

      <VerificationGeoCamera
        open={kind !== null}
        disabled={saving}
        facingMode="user"
        title={kind === "out" ? "Delivery attendance Out" : "Delivery attendance In"}
        hint="Take a selfie. Location, date, and time are stamped on the photo."
        videoAriaLabel="Delivery attendance selfie camera"
        previewAlt="Delivery attendance selfie"
        fileNamePrefix="delivery-attendance"
        stampHeading="SherlysOS Delivery attendance"
        placeFallback="Delivery attendance"
        cameraDeniedMessage="Allow camera access to take the attendance selfie."
        onCapture={(file) => {
          void onCapture(file)
        }}
        onClose={() => {
          if (!saving) setKind(null)
        }}
      />
    </section>
  )
}

function MarkCard({ mark }: { mark: DeliveryAttendanceMark }) {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void signedDeliveryAttendanceUrl(mark.photo_path).then((next) => {
      if (!cancelled) setUrl(next)
    })
    return () => {
      cancelled = true
    }
  }, [mark.photo_path])

  return (
    <figure className="overflow-hidden rounded-xl ring-1 ring-border">
      {url ? (
        <img src={url} alt={`Delivery attendance ${mark.kind} selfie`} className="h-40 w-full object-cover" />
      ) : (
        <div className="flex h-40 items-center justify-center bg-slate-50 text-xs text-muted-foreground">
          Loading selfie
        </div>
      )}
      <figcaption className="space-y-0.5 px-3 py-2 text-xs text-muted-foreground">
        <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
          <span>
            {mark.kind === "out" ? "Out" : "In"} · {formatIstTime(mark.captured_at)}
          </span>
          <StatusBadge
            tone={
              mark.status === "verified" ? "success" : mark.status === "rejected" ? "danger" : "warning"
            }
          >
            {deliveryAttendanceStatusLabel(mark.status)}
          </StatusBadge>
        </p>
        <p>
          {mark.place_label || "Location recorded"} · {mark.latitude.toFixed(5)}, {mark.longitude.toFixed(5)}
        </p>
        {mark.review_note ? <p>Note: {mark.review_note}</p> : null}
      </figcaption>
    </figure>
  )
}
