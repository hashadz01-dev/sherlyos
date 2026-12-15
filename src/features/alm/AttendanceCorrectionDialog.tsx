/**
 * Edit In/Out for one daily-register row. Saves through attendance_correct_employee_day
 * so the corrections ledger and punch summaries stay in sync.
 */
import { useEffect, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { Button } from "@/components/ui/button"
import {
  attendanceKeys,
  correctEmployeeAttendanceDay,
  type DailyPunchRow,
} from "@/lib/attendance/api"
import { formatIstTime } from "@/lib/attendance/rules"
import { notify } from "@/lib/utilities/notify"

/** HH:MM for an <input type="time"> from an ISO timestamptz (IST wall clock). */
function isoToTimeInput(iso: string | null | undefined): string {
  if (!iso) return ""
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso))
  const hour = parts.find((part) => part.type === "hour")?.value ?? "00"
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00"
  return `${hour}:${minute}`
}

type AttendanceCorrectionDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  workDate: string
  employeeId: string
  employeeCode: string
  employeeName: string
  punch: DailyPunchRow | null
}

export function AttendanceCorrectionDialog({
  open,
  onOpenChange,
  workDate,
  employeeId,
  employeeCode,
  employeeName,
  punch,
}: AttendanceCorrectionDialogProps) {
  const queryClient = useQueryClient()
  const [inTime, setInTime] = useState("")
  const [outTime, setOutTime] = useState("")
  const [reason, setReason] = useState("")

  useEffect(() => {
    if (!open) return
    setInTime(isoToTimeInput(punch?.first_punch_at))
    // Only prefill Out when the day already has a second punch.
    setOutTime(
      punch && punch.punch_count > 1 ? isoToTimeInput(punch.last_punch_at) : "",
    )
    setReason("")
  }, [open, punch])

  const save = useMutation({
    mutationFn: () =>
      correctEmployeeAttendanceDay({
        employeeId,
        workDate,
        inTime,
        outTime: outTime.trim() || null,
        reason: reason.trim(),
      }),
    onSuccess: async () => {
      notify.success("Attendance corrected")
      onOpenChange(false)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: attendanceKeys.daily(workDate) }),
        queryClient.invalidateQueries({ queryKey: attendanceKeys.corrections(workDate) }),
        queryClient.invalidateQueries({ queryKey: attendanceKeys.corrections("all") }),
        queryClient.invalidateQueries({ queryKey: attendanceKeys.all }),
      ])
    },
    onError: (error: Error) => notify.error(error.message),
  })

  return (
    <AppModal
      open={open}
      onOpenChange={onOpenChange}
      title="Edit attendance"
      description={`${employeeCode} · ${employeeName} · ${workDate}`}
      contentClassName="sm:max-w-md"
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={save.isPending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={save.isPending || !inTime.trim() || reason.trim().length < 3}
            onClick={() => {
              if (!inTime.trim()) {
                notify.error("In time is required")
                return
              }
              if (reason.trim().length < 3) {
                notify.error("Enter a short reason for the correction")
                return
              }
              save.mutate()
            }}
          >
            {save.isPending ? "Saving…" : "Save correction"}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 py-1">
        <p className="text-sm text-muted-foreground">
          Current: In {formatIstTime(punch?.first_punch_at)}
          {punch && punch.punch_count > 1
            ? ` · Out ${formatIstTime(punch.last_punch_at)}`
            : " · Out —"}
        </p>
        <label className="grid gap-1.5 text-sm font-medium">
          <span>In (IST)</span>
          <input
            type="time"
            required
            value={inTime}
            onChange={(event) => setInTime(event.target.value)}
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          <span>Out (IST, optional)</span>
          <input
            type="time"
            value={outTime}
            onChange={(event) => setOutTime(event.target.value)}
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          <span>Reason</span>
          <input
            required
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="e.g. Missed punch-out — confirmed with supervisor"
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          />
        </label>
      </div>
    </AppModal>
  )
}
