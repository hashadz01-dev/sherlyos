/**
 * ALM attendance config — mercy minutes, monthly mercy count, and the extra
 * window that becomes half LOP before a delay turns into full LOP.
 */
import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Clock3 } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  attendanceRuleKeys,
  getAttendanceRules,
  updateAttendanceRules,
} from "@/lib/attendance/mercy-api"
import { DEFAULT_ATTENDANCE_MERCY_RULES } from "@/lib/attendance/mercy-rules"
import { ATTENDANCE_MANAGE } from "@/lib/attendance/rules"
import { notify } from "@/lib/utilities/notify"

export function AlmAttendanceConfigPage() {
  useDocumentTitle("Attendance config")
  const access = useAccess()
  const canManage = access.can(ATTENDANCE_MANAGE)
  const queryClient = useQueryClient()
  const rulesQuery = useQuery({
    queryKey: attendanceRuleKeys.all,
    queryFn: getAttendanceRules,
  })

  const [mercyMinutes, setMercyMinutes] = useState(String(DEFAULT_ATTENDANCE_MERCY_RULES.mercy_minutes))
  const [monthlyMercyCount, setMonthlyMercyCount] = useState(
    String(DEFAULT_ATTENDANCE_MERCY_RULES.monthly_mercy_count),
  )
  const [halfLopExtra, setHalfLopExtra] = useState(
    String(DEFAULT_ATTENDANCE_MERCY_RULES.half_lop_extra_minutes),
  )

  useEffect(() => {
    if (!rulesQuery.data) return
    setMercyMinutes(String(rulesQuery.data.mercy_minutes))
    setMonthlyMercyCount(String(rulesQuery.data.monthly_mercy_count))
    setHalfLopExtra(String(rulesQuery.data.half_lop_extra_minutes))
  }, [rulesQuery.data])

  const save = useMutation({
    mutationFn: () =>
      updateAttendanceRules({
        mercy_minutes: Number(mercyMinutes),
        monthly_mercy_count: Number(monthlyMercyCount),
        half_lop_extra_minutes: Number(halfLopExtra),
      }),
    onSuccess: async () => {
      notify.success("Attendance rules saved")
      await queryClient.invalidateQueries({ queryKey: attendanceRuleKeys.all })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  return (
    <section className="min-w-0">
      <PageHeader
        title="Attendance config"
        description="Set the punch mercy window, how many mercies each employee gets in a month, and how long after mercy a delay stays half LOP."
      />

      {rulesQuery.isLoading ? (
        <LoadingBlock />
      ) : rulesQuery.isError ? (
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={Clock3}
            title="Attendance rules could not be loaded"
            description={rulesQuery.error.message}
          />
        </div>
      ) : (
        <form
          className="max-w-xl space-y-4 rounded-2xl bg-white p-5 ring-1 ring-slate-200/80"
          onSubmit={(event) => {
            event.preventDefault()
            if (canManage) save.mutate()
          }}
        >
          <label className="grid gap-1.5 text-sm font-medium">
            Mercy period (minutes)
            <Input
              type="number"
              min={0}
              max={180}
              aria-label="Mercy period minutes"
              value={mercyMinutes}
              disabled={!canManage}
              onChange={(event) => setMercyMinutes(event.target.value)}
            />
            <span className="text-xs font-normal text-muted-foreground">
              Late punch-in or early punch-out inside this window can use a monthly mercy.
            </span>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Monthly mercies
            <Input
              type="number"
              min={0}
              max={31}
              aria-label="Monthly mercy count"
              value={monthlyMercyCount}
              disabled={!canManage}
              onChange={(event) => setMonthlyMercyCount(event.target.value)}
            />
            <span className="text-xs font-normal text-muted-foreground">
              Shared across punch-in and punch-out. A day with both delays uses two mercies.
            </span>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Half LOP after mercy (minutes)
            <Input
              type="number"
              min={0}
              max={180}
              aria-label="Half LOP extra minutes"
              value={halfLopExtra}
              disabled={!canManage}
              onChange={(event) => setHalfLopExtra(event.target.value)}
            />
            <span className="text-xs font-normal text-muted-foreground">
              After the mercy window, a delay inside this extra time is half LOP. Longer delays are full LOP.
            </span>
          </label>
          <p className="text-sm text-slate-600">
            No morning punch-in is full LOP. No evening punch-out is half LOP.
          </p>
          {canManage ? (
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save rules"}
            </Button>
          ) : null}
        </form>
      )}
    </section>
  )
}
