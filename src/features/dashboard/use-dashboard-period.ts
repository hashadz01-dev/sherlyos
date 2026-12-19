/**
 * Period UI state for historical dashboard counts.
 * Snapshot KPIs ignore these dates. The selected window only drives
 * get_operations_dashboard_period.
 */

import { useState } from "react"
import {
  periodWindowForPreset,
  todayUtc,
  type PeriodPresetId,
  type PeriodWindow,
} from "@/features/dashboard/period-window"

export type PeriodPreset = PeriodPresetId

export type DashboardPeriod = {
  preset: PeriodPreset
  fromDate: string
  toDate: string
}

/** Default historical window is the last 7 UTC days, including today. */
export function useDashboardPeriod() {
  const [preset, setPresetState] = useState<Exclude<PeriodPreset, "custom">>("7d")
  const window = periodWindowForPreset(preset, todayUtc())
  const period: DashboardPeriod = {
    preset,
    fromDate: window.fromDate,
    toDate: window.toDate,
  }

  return {
    period,
    window,
    setPreset: (next: PeriodPreset) => {
      if (next === "custom") return
      setPresetState(next)
    },
  }
}

export function periodLabel(period: DashboardPeriod) {
  if (period.preset === "today") return "Today (UTC)"
  if (period.preset === "7d") return "Last 7 days (UTC)"
  if (period.preset === "30d") return "Last 30 days (UTC)"
  return `${period.fromDate} → ${period.toDate} (UTC)`
}

export type { PeriodWindow }
