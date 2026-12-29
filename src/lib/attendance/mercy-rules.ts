/**
 * Monthly punch mercy and LOP classification.
 * A delay inside the mercy window uses one of the shared monthly mercies
 * (late punch-in or early punch-out). After those mercies are gone, the same
 * short delay is half LOP. Longer delays use the configured half-LOP extra
 * window, then full LOP. Missing morning punch-in is full LOP; missing
 * evening punch-out is half LOP.
 */

import {
  DEFAULT_SHIFT_END,
  DEFAULT_SHIFT_START,
  isValidShiftOutPunch,
  shiftEndUtcMs,
  shiftStartUtcMs,
} from "@/lib/attendance/rules"

export type AttendanceMercyRules = {
  mercy_minutes: number
  monthly_mercy_count: number
  half_lop_extra_minutes: number
}

export const DEFAULT_ATTENDANCE_MERCY_RULES: AttendanceMercyRules = {
  mercy_minutes: 15,
  monthly_mercy_count: 2,
  half_lop_extra_minutes: 15,
}

export type PunchDayTimes = {
  first_punch_at: string
  last_punch_at: string
  punch_count: number
}

type DelayBand = "ok" | "mercy" | "half_lop" | "lop"

function delayMs(laterMs: number, earlierMs: number): number {
  if (Number.isNaN(laterMs) || Number.isNaN(earlierMs)) return 0
  return Math.max(0, laterMs - earlierMs)
}

/**
 * Rank one late-in or early-out delay against the configured windows.
 * Mercy uses are consumed only while the monthly allowance remains.
 */
export function classifyDelayBand(
  delayMilliseconds: number,
  rules: AttendanceMercyRules,
  merciesLeft: number,
): { band: DelayBand; merciesLeft: number } {
  if (delayMilliseconds <= 0) return { band: "ok", merciesLeft }

  const mercyMs = rules.mercy_minutes * 60 * 1000
  const halfLimitMs = (rules.mercy_minutes + rules.half_lop_extra_minutes) * 60 * 1000

  if (delayMilliseconds <= mercyMs) {
    if (merciesLeft > 0) return { band: "mercy", merciesLeft: merciesLeft - 1 }
    return { band: "half_lop", merciesLeft }
  }
  if (delayMilliseconds <= halfLimitMs) return { band: "half_lop", merciesLeft }
  return { band: "lop", merciesLeft }
}

function worseBand(left: DelayBand, right: DelayBand): DelayBand {
  const rank = { ok: 0, mercy: 1, half_lop: 2, lop: 3 }
  return rank[left] >= rank[right] ? left : right
}

export type DayPunchOutcome = {
  band: DelayBand
  merciesLeft: number
}

/**
 * Classify one punched day. Missing out after the shift ends is half LOP.
 * Two half-LOP sides on the same day become a full LOP.
 */
export function classifyPunchDay(input: {
  workDate: string
  todayKey: string
  punch: PunchDayTimes
  shiftStart?: string | null
  shiftEnd?: string | null
  /** Driver and Helper Out selfies close the day without an early-leave penalty. */
  allowEarlyOut?: boolean
  rules: AttendanceMercyRules
  merciesLeft: number
  now?: Date
}): DayPunchOutcome {
  const startMs = shiftStartUtcMs(input.workDate, input.shiftStart ?? DEFAULT_SHIFT_START)
  const endMs = shiftEndUtcMs(
    input.workDate,
    input.shiftStart ?? DEFAULT_SHIFT_START,
    input.shiftEnd ?? DEFAULT_SHIFT_END,
  )
  const firstMs = Date.parse(input.punch.first_punch_at)
  let merciesLeft = input.merciesLeft
  const inResult = classifyDelayBand(delayMs(firstMs, startMs), input.rules, merciesLeft)
  merciesLeft = inResult.merciesLeft

  const hasValidOut = isValidShiftOutPunch({
    punchCount: input.punch.punch_count,
    lastPunchAt: input.punch.last_punch_at,
    firstPunchAt: input.punch.first_punch_at,
    allowEarlyOut: input.allowEarlyOut,
    workDate: input.workDate,
    shiftStart: input.shiftStart,
    shiftEnd: input.shiftEnd,
  })
  const shiftEnded = (input.now ?? new Date()).getTime() >= endMs
  const dayClosed = input.workDate < input.todayKey || shiftEnded

  let outBand: DelayBand = "ok"
  if (!hasValidOut) {
    // Evening absence after the day can still be judged.
    if (dayClosed) outBand = "half_lop"
  } else if (!input.allowEarlyOut) {
    const lastMs = Date.parse(input.punch.last_punch_at)
    const outResult = classifyDelayBand(delayMs(endMs, lastMs), input.rules, merciesLeft)
    merciesLeft = outResult.merciesLeft
    outBand = outResult.band
  }

  let band = worseBand(inResult.band, outBand)
  // Two half days on one date add up to a full LOP.
  if (inResult.band === "half_lop" && outBand === "half_lop") band = "lop"
  return { band, merciesLeft }
}
