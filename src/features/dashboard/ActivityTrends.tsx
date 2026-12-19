import { useQuery } from "@tanstack/react-query"
import { PeriodActivityPanel } from "@/features/dashboard/PeriodActivityPanel"
import { preparePeriodMetrics } from "@/features/dashboard/period-metrics"
import type { PeriodWindow } from "@/features/dashboard/period-window"
import { useAuth } from "@/hooks/use-auth"
import { getOperationsDashboardPeriod, reportKeys } from "@/lib/reports/api"

/**
 * Loads historical event counts for the selected UTC window.
 * Stock balances and open queues stay on the snapshot dashboard.
 */
export function ActivityTrends({ window }: { window: PeriodWindow }) {
  const { session } = useAuth()
  const period = useQuery({
    queryKey: reportKeys.dashboardPeriod(session?.user.id, window.windowFrom, window.windowTo),
    queryFn: () =>
      getOperationsDashboardPeriod({
        filter_branch: null,
        window_from: window.windowFrom,
        window_to: window.windowTo,
      }),
  })

  return (
    <PeriodActivityPanel
      metrics={period.data ? preparePeriodMetrics(period.data, window) : null}
      loading={period.isLoading}
      error={period.error instanceof Error ? period.error.message : null}
    />
  )
}
