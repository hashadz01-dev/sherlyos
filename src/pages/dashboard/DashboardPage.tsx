import { lazy, Suspense } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useSearchParams } from "react-router"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { ActivityTrends } from "@/features/dashboard/ActivityTrends"
import {
  AttentionQueue,
  buildAttentionItems,
} from "@/features/dashboard/AttentionQueue"
import { DashboardHeader } from "@/features/dashboard/DashboardHeader"
import { DashboardKpiGrid } from "@/features/dashboard/DashboardKpiGrid"
import { DashboardQuickActions } from "@/features/dashboard/DashboardQuickActions"
import { InventoryAvailability } from "@/features/dashboard/InventoryAvailability"
import { InventoryDistributionChart } from "@/features/dashboard/InventoryDistributionChart"
import { OperationsModuleGrid } from "@/features/dashboard/OperationsModuleGrid"
import { OrderPipeline } from "@/features/dashboard/OrderPipeline"
import { periodLabel, useDashboardPeriod } from "@/features/dashboard/use-dashboard-period"
import { useStockLocations } from "@/features/inventory/location-options"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { getDamageDashboard } from "@/lib/damage/api"
import {
  canAny,
  operationsReportPermissions,
  reportsReadPermission,
} from "@/lib/reports/access"
import {
  parseOverviewView,
  showAccountsOwnerSwitch,
} from "@/lib/reports/accounts-overview"
import {
  getOperationsDashboard,
  reportKeys,
  type OperationsDashboard,
} from "@/lib/reports/api"
const OwnerOverviewPage = lazy(() =>
  import("@/features/dashboard/owner/OwnerOverviewPage").then((module) => ({
    default: module.OwnerOverviewPage,
  })),
)
const AccountsOverviewPage = lazy(() =>
  import("@/features/dashboard/accounts/AccountsOverviewPage").then((module) => ({
    default: module.AccountsOverviewPage,
  })),
)

/**
 * Accounts (orders.verify) get the Accounts page.
 * Other reports readers get the owner Overview. Everyone else keeps the operations page.
 */
export function DashboardPage() {
  const access = useAccess()
  const [params, setParams] = useSearchParams()

  if (access.loading) return <LoadingBlock label="Loading overview" />

  const view = parseOverviewView(params.get("view"), access.can)
  const bothRoles = showAccountsOwnerSwitch(access.can)

  if (view === "accounts") {
    return (
      <Suspense fallback={<LoadingBlock label="Loading overview" />}>
        <AccountsOverviewPage
          showSwitch={bothRoles}
          onOwnerView={() => {
            const copy = new URLSearchParams(params)
            copy.set("view", "owner")
            setParams(copy, { replace: true })
          }}
        />
      </Suspense>
    )
  }

  if (!access.can(reportsReadPermission)) {
    return <OperationsDashboardPage />
  }

  return (
    <Suspense fallback={<LoadingBlock label="Loading overview" />}>
      {bothRoles ? (
        <div className="mb-3 flex justify-end">
          <div className="flex rounded-xl border border-[#e3e8f1] bg-white p-1" role="group" aria-label="Overview">
            <button
              type="button"
              className="min-h-10 rounded-lg px-3 text-sm font-medium text-[#0f1b33]"
              onClick={() => {
                const copy = new URLSearchParams(params)
                copy.set("view", "accounts")
                setParams(copy, { replace: true })
              }}
            >
              Accounts
            </button>
            <button
              type="button"
              aria-pressed="true"
              className="min-h-10 rounded-lg bg-[#2f6fe0] px-3 text-sm font-medium text-white"
            >
              Owner
            </button>
          </div>
        </div>
      ) : null}
      <OwnerOverviewPage />
    </Suspense>
  )
}

/**
 * Compact operations command centre.
 * KPI cards stay on the current snapshot. Historical activity uses the selected period.
 */
function OperationsDashboardPage() {
  useDocumentTitle(
    "Operations Dashboard",
    "Your warehouse operations at a glance.",
  )
  const access = useAccess()
  const { session } = useAuth()
  // Chart labels still need the authorized godown list; the overview itself is unfiltered.
  const branches = useStockLocations().branches.data ?? []
  const history = useDashboardPeriod()
  const queryClient = useQueryClient()

  const canReport = canAny(access, operationsReportPermissions)
  // Accounts reviews every submitted damage report without warehouse damage.read.
  const canDamage =
    access.can("damage.read") || access.can("damage.inbound.verify")

  const dashboard = useQuery({
    // Empty branch key matches report pages: unfiltered authorized snapshot.
    queryKey: reportKeys.dashboard(session?.user.id, ""),
    queryFn: () => getOperationsDashboard(null),
    enabled: canReport,
  })

  const damage = useQuery({
    queryKey: reportKeys.damageDashboard(session?.user.id, ""),
    queryFn: () => getDamageDashboard(null),
    enabled: canDamage,
  })

  function refresh() {
    void dashboard.refetch()
    if (canDamage) void damage.refetch()
    void queryClient.invalidateQueries({ queryKey: ["operations-dashboard-period"] })
  }

  return (
    <section className="pb-2">
      <DashboardHeader
        email={session?.user.email}
        roles={access.roles}
        dataUpdatedAt={dashboard.dataUpdatedAt}
        refreshing={dashboard.isFetching || damage.isFetching}
        onRefresh={refresh}
        showFilters={canReport || canDamage}
        cutoverOff={Boolean(
          dashboard.data && !dashboard.data.cutover.dual_write_enabled,
        )}
        periodPreset={history.period.preset}
        periodLabel={periodLabel(history.period)}
        onPeriodChange={history.setPreset}
      />

      {!canReport ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Signed in, but this account has no operational reporting permission.
        </p>
      ) : null}

      {canReport || canDamage ? <ActivityTrends window={history.window} /> : null}

      {canReport && dashboard.isLoading ? (
        <LoadingBlock label="Loading operations dashboard" />
      ) : null}

      {dashboard.error ? (
        <div className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-900 ring-1 ring-red-200">
          <p role="alert">{dashboard.error.message}</p>
          <button
            type="button"
            className="mt-2 font-medium underline"
            onClick={() => void dashboard.refetch()}
          >
            Retry
          </button>
        </div>
      ) : null}

      {dashboard.data ? (
        <DashboardBody
          data={dashboard.data}
          branches={branches}
          damage={damage.data ?? null}
          damageError={damage.error?.message ?? null}
          onRetryDamage={() => void damage.refetch()}
          can={access.can}
        />
      ) : null}

      <DashboardQuickActions can={access.can} />

      {access.can(reportsReadPermission) ? (
        <p className="mt-3 text-xs text-muted-foreground">
          <Link className="mr-3 underline" to="/reports/inventory">
            Inventory report
          </Link>
          <Link className="mr-3 underline" to="/reports/orders-picking">
            Orders and packing
          </Link>
          <Link className="underline" to="/reports/dispatch">
            Dispatch and delivery
          </Link>
        </p>
      ) : null}
    </section>
  )
}

function DashboardBody({
  data,
  branches,
  damage,
  damageError,
  onRetryDamage,
  can,
}: {
  data: OperationsDashboard
  branches: { id: string; name: string; code?: string; is_active: boolean }[]
  damage: import("@/lib/damage/api").DamageDashboard | null
  damageError: string | null
  onRetryDamage: () => void
  can: (permission: string) => boolean
}) {
  const attention = buildAttentionItems(data, damage)
  const stockRows = data.inventory.visible
    ? (data.inventory.stock_by_godown ?? [])
    : []

  return (
    <>
      <DashboardKpiGrid data={data} />

      {damageError ? (
        <div className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950 ring-1 ring-amber-200">
          <p role="alert">Damage queues could not load: {damageError}</p>
          <button
            type="button"
            className="mt-2 font-medium underline"
            onClick={onRetryDamage}
          >
            Retry damage
          </button>
        </div>
      ) : null}

      {data.inventory.visible ? (
        <div className="mb-4 grid gap-3 xl:grid-cols-12 xl:items-stretch">
          <div className="xl:col-span-4">
            <AttentionQueue items={attention} />
          </div>
          <div className="xl:col-span-5">
            <InventoryDistributionChart rows={stockRows} branches={branches} />
          </div>
          <div className="xl:col-span-3">
            <InventoryAvailability
              inventory={data.inventory}
              cutoverOff={!data.cutover.dual_write_enabled}
            />
          </div>
        </div>
      ) : (
        <div className="mb-4">
          <AttentionQueue items={attention} />
        </div>
      )}

      <OrderPipeline data={data} />

      <OperationsModuleGrid
        data={data}
        damage={damage}
        canAdjust={
          can("stock.adjustment.request") ||
          can("stock.adjustment.post") ||
          can("operations.monitor")
        }
        canTransfer={can("stock.transfer.post")}
      />
    </>
  )
}
