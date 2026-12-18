/**
 * Compact ALM sidebar card: linked employee name, today’s In/Out, leave balance.
 * Shown for every staff login that can open ALM leave/attendance — own data only.
 */
import { useMemo } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { Clock3, Palmtree } from "lucide-react"
import { StaffAvatar } from "@/features/alm/StaffAvatar"
import {
  dayOutPunchAt,
  dayStatus,
  DEFAULT_SHIFT_END,
  DEFAULT_SHIFT_START,
  formatIstTime,
} from "@/lib/attendance/rules"
import {
  getMySidebarProfile,
  sidebarProfileKeys,
} from "@/lib/alm/sidebar-profile"
import { formatLeaveBalance } from "@/lib/leave/rules"
import { cn } from "cn"

function StatRow({
  label,
  value,
  muted,
}: {
  label: string
  value: string
  muted?: boolean
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-[11px] leading-tight">
      <span className="text-white/55">{label}</span>
      <span
        className={cn(
          "truncate font-medium tabular-nums",
          muted ? "text-white/55" : "text-white",
        )}
      >
        {value}
      </span>
    </div>
  )
}

export function SidebarEmployeeProfile({
  onNavigate,
  className,
}: {
  onNavigate?: () => void
  className?: string
}) {
  const profile = useQuery({
    queryKey: sidebarProfileKeys.me,
    queryFn: getMySidebarProfile,
    // Refresh often enough that today’s punches feel live without hammering.
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  })

  const data = profile.data
  const employee = data?.employee ?? null
  const attendance = data?.attendance ?? null
  const leave = data?.leave ?? null
  const shift = data?.shift ?? null
  const workDate = data?.work_date ?? ""

  const shiftStart = shift?.start_time ?? DEFAULT_SHIFT_START
  const shiftEnd = shift?.end_time ?? DEFAULT_SHIFT_END

  const status = useMemo(() => {
    if (!employee) return null
    if (employee.punch_exempt) {
      return { label: "Leave only", needsAttention: false as const }
    }
    if (!attendance || !workDate) {
      return { label: "No punch yet", needsAttention: true as const }
    }
    return dayStatus({
      punchCount: attendance.punch_count,
      lastPunchAt: attendance.last_punch_at,
      workDate,
      shiftStart,
      shiftEnd,
    })
  }, [employee, attendance, workDate, shiftStart, shiftEnd])

  const inTime = attendance?.first_punch_at
    ? formatIstTime(attendance.first_punch_at)
    : "—"
  const outTime =
    attendance && workDate
      ? formatIstTime(
          dayOutPunchAt({
            punchCount: attendance.punch_count,
            lastPunchAt: attendance.last_punch_at,
            workDate,
            shiftStart,
            shiftEnd,
          }),
        )
      : "—"

  if (profile.isLoading) {
    return (
      <div
        className={cn(
          "mx-1 mb-1.5 animate-pulse rounded-xl border border-white/10 bg-white/5 px-3 py-3",
          className,
        )}
        aria-hidden="true"
      >
        <div className="flex items-center gap-2.5">
          <span className="size-9 rounded-full bg-white/15" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <span className="block h-3 w-24 rounded bg-white/15" />
            <span className="block h-2.5 w-16 rounded bg-white/10" />
          </div>
        </div>
      </div>
    )
  }

  if (profile.isError) {
    return (
      <div
        className={cn(
          "mx-1 mb-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-[11px] text-white/65",
          className,
        )}
      >
        Could not load your profile card.
      </div>
    )
  }

  // Unlinked logins still showcase the signed-in person; punch and leave wait for an HR link.
  if (!data?.linked || !employee) {
    const loginName = data?.login?.full_name?.trim() || "Signed-in user"
    const loginMeta = data?.login?.role_name || data?.login?.email || "Login profile"
    return (
      <div
        className={cn(
          "mx-1 mb-1.5 overflow-hidden rounded-xl border border-white/12 bg-white/8 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]",
          className,
        )}
      >
        <div className="flex items-center gap-2.5 px-3 pt-2.5 pb-2">
          <StaffAvatar
            name={loginName}
            className="size-9 bg-white/20 text-[11px] text-white ring-1 ring-white/25"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold leading-tight text-white">
              {loginName}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-white/55">{loginMeta}</p>
          </div>
        </div>
        <p className="border-t border-white/10 px-3 py-2 text-[10px] leading-snug text-white/55">
          Attendance and leave appear after Admin links this login to an HR employee.
        </p>
      </div>
    )
  }

  const leaveLabel = formatLeaveBalance(leave?.entitled)
  const metaBits = [employee.employee_code, employee.designation].filter(Boolean)

  return (
    <div
      className={cn(
        "mx-1 mb-1.5 overflow-hidden rounded-xl border border-white/12 bg-white/8 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]",
        className,
      )}
    >
      <Link
        to="/alm/leave"
        onClick={onNavigate}
        className="flex items-center gap-2.5 px-3 pt-2.5 pb-2 hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white/80"
        title="Open Leave & Applications"
      >
        <StaffAvatar
          name={employee.full_name}
          photoPath={employee.photo_path}
          className="size-9 bg-white/20 text-[11px] text-white ring-1 ring-white/25"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight text-white">
            {employee.full_name}
          </p>
          <p className="mt-0.5 truncate text-[10px] text-white/55">
            {metaBits.join(" · ")}
          </p>
        </div>
      </Link>

      <div className="space-y-1.5 border-t border-white/10 px-3 py-2.5">
        {employee.punch_exempt ? (
          <div className="flex items-center gap-1.5 text-[11px] text-white/70">
            <Palmtree className="size-3 shrink-0" aria-hidden="true" />
            <span>Leave only · no punch attendance</span>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[10px] font-semibold tracking-[0.1em] text-white/50 uppercase">
                <Clock3 className="size-3" aria-hidden="true" />
                Today
              </span>
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 text-[10px] font-medium",
                  status?.needsAttention
                    ? "bg-amber-400/20 text-amber-100"
                    : "bg-emerald-400/15 text-emerald-100",
                )}
              >
                {status?.label ?? "—"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <StatRow label="In" value={inTime} muted={inTime === "—"} />
              <StatRow label="Out" value={outTime} muted={outTime === "—"} />
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-1.5">
          <StatRow label="Leave" value={leaveLabel} />
          <StatRow
            label="Pending"
            value={String(leave?.pending_count ?? 0)}
            muted={(leave?.pending_count ?? 0) === 0}
          />
        </div>

        <StatRow
          label="Shift"
          value={`${shiftStart.slice(0, 5)}–${shiftEnd.slice(0, 5)}`}
          muted={!shift}
        />
      </div>
    </div>
  )
}
