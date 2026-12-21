/**
 * ALM attendance mercy rule reads and Admin updates.
 */

import { callRpc } from "@/lib/masters/api"
import {
  DEFAULT_ATTENDANCE_MERCY_RULES,
  type AttendanceMercyRules,
} from "@/lib/attendance/mercy-rules"

export const attendanceRuleKeys = {
  all: ["attendance", "rules"] as const,
}

function asRules(value: unknown): AttendanceMercyRules {
  const row = (value ?? {}) as Partial<AttendanceMercyRules>
  return {
    mercy_minutes: Number(row.mercy_minutes ?? DEFAULT_ATTENDANCE_MERCY_RULES.mercy_minutes),
    monthly_mercy_count: Number(
      row.monthly_mercy_count ?? DEFAULT_ATTENDANCE_MERCY_RULES.monthly_mercy_count,
    ),
    half_lop_extra_minutes: Number(
      row.half_lop_extra_minutes ?? DEFAULT_ATTENDANCE_MERCY_RULES.half_lop_extra_minutes,
    ),
  }
}

/** Company punch mercy and LOP windows. */
export async function getAttendanceRules(): Promise<AttendanceMercyRules> {
  const data = await callRpc<AttendanceMercyRules>("alm_get_attendance_rules", {})
  return asRules(data)
}

/** Save the company punch mercy and LOP windows (attendance.manage). */
export async function updateAttendanceRules(
  rules: AttendanceMercyRules,
): Promise<AttendanceMercyRules> {
  const data = await callRpc<AttendanceMercyRules>("alm_update_attendance_rules", {
    p_mercy_minutes: rules.mercy_minutes,
    p_monthly_mercy_count: rules.monthly_mercy_count,
    p_half_lop_extra_minutes: rules.half_lop_extra_minutes,
  })
  return asRules(data)
}
