import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import {
  ClipboardCheck,
  Package,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { MetricCard } from "@/components/shared/MetricCard"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { DamageQueueCard } from "@/features/damage/components/DamageQueueCard"
import { DamageReadinessBanner } from "@/features/damage/components/DamageReadinessBanner"
import { useDamageAccess } from "@/features/damage/hooks/use-damage-access"
import { useStockLocations } from "@/features/inventory/location-options"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { getDamageDashboard } from "@/lib/damage/api"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import { useState } from "react"

export function DamagePage() {
  useDocumentTitle("Damage Management")
  const access = useDamageAccess()
  const locations = useStockLocations()
  const [godownId, setGodownId] = useState("all")
  const dashboard = useQuery({
    queryKey: ["damage-dashboard", godownId],
    queryFn: () => getDamageDashboard(godownId === "all" ? null : godownId),
    enabled: access.canOpenDamage,
  })

  const totals = dashboard.data?.totals
  const queues = dashboard.data?.queues

  return (
    <section className="min-w-0">
      <PageHeader
        title="Damage Management"
        description="Authorized damage reports, verification queues, and stock isolation status."
        action={
          <div className="flex flex-wrap gap-2">
            {access.canCreate ? (
              <Button asChild>
                <Link to="/damage/new">
                  {access.isShopReturnReporterOnly
                    ? "New shop return damage"
                    : "New report"}
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="outline">
              <Link to="/damage/reports">
                {access.isShopReturnReporterOnly
                  ? "My damage reports"
                  : access.isInboundVerifierOnly
                    ? "Damage reports"
                    : "All reports"}
              </Link>
            </Button>
            {access.canViewQuarantine ? (
              <Button asChild variant="outline">
                <Link to="/damage/quarantine">Quarantine inventory</Link>
              </Button>
            ) : null}
            {access.canViewVerification ? (
              <Button asChild variant="outline">
                <Link to="/damage/verification">Verification queue</Link>
              </Button>
            ) : null}
            {access.canViewExceptionalQueue ? (
              <Button asChild variant="outline">
                <Link to="/damage/exceptional">Exceptional approvals</Link>
              </Button>
            ) : null}
          </div>
        }
      />

      {dashboard.data ? (
        <div className="mb-4 max-w-xl">
          <DamageReadinessBanner
            stockHoldReady={dashboard.data.stock_hold_ready}
          />
        </div>
      ) : null}

      {dashboard.error ? (
        <p
          role="alert"
          className="mb-4 max-w-3xl rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-950 ring-1 ring-rose-200"
        >
          {dashboard.error.message}
        </p>
      ) : null}

      <div className="mb-4">
        <label className="grid max-w-sm gap-2 text-sm font-medium">
          Godown filter
          <select
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
            value={godownId}
            onChange={(event) => setGodownId(event.target.value)}
            aria-label="Godown filter"
          >
            <option value="all">All authorized godowns</option>
            {(locations.branches.data ?? []).map((branch) => (
              <option key={branch.id} value={branch.id}>
                {formatGodownLabel({ code: branch.code, name: branch.name })}
              </option>
            ))}
          </select>
        </label>
      </div>

      {dashboard.isLoading ? (
        <LoadingBlock label="Loading damage dashboard" />
      ) : null}

      {totals ? (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <MetricCard
            label="Damage reports"
            icon={TriangleAlert}
            hint="Authorized report count"
            value={totals.reports}
          />
          <MetricCard
            label="Pending verification"
            icon={ClipboardCheck}
            hint="Submitted reports awaiting review"
            value={totals.pending_verification}
          />
          <MetricCard
            label="Verified reports"
            icon={ClipboardCheck}
            hint="Report count in verified status (not carton quantity)"
            value={totals.verified}
          />
          <MetricCard
            label="Active hold cases"
            icon={Package}
            hint="Carton cases under logical hold or quarantine intake"
            value={totals.active_hold_cases}
          />
          <MetricCard
            label="Quarantined cases"
            icon={Package}
            hint="Carton cases on quarantine crates or quarantine intake holds"
            value={totals.quarantined_cases}
          />
          <MetricCard
            label="Pending exceptional"
            icon={ShieldAlert}
            hint="Exceptional disposition requests still open"
            value={totals.pending_exceptional}
            unavailable={
              !access.showExceptionalQueues && totals.pending_exceptional === 0
            }
          />
          <MetricCard
            label="Ordinary write-off cases"
            icon={Package}
            hint="Posted ordinary write-off cartons. Not current unavailable stock."
            value={totals.ordinary_writeoff_cases ?? 0}
          />
          <MetricCard
            label="Exceptional write-off cases"
            icon={ShieldAlert}
            hint="Posted exceptional destroy cartons. Not current unavailable stock."
            value={totals.exceptional_writeoff_cases ?? 0}
          />
          <MetricCard
            label="Returned to supplier"
            icon={Package}
            hint="Posted return-to-supplier cartons. Saleable stock was not restored."
            value={totals.returned_supplier_cases ?? 0}
          />
        </div>
      ) : null}

      {queues ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {access.canConfirmCustody ? (
            <DamageQueueCard
              title="Awaiting custody"
              description="Submitted shop returns waiting for the Store Keeper to confirm physical custody. Confirmation does not post stock."
              items={queues.awaiting_custody ?? []}
            />
          ) : null}
          <DamageQueueCard
            title="Recently submitted"
            description="Newest submitted reports you are allowed to see."
            items={queues.recent_submitted}
          />
          {access.showVerificationQueues ? (
            <DamageQueueCard
              title="Awaiting verification"
              description="Oldest submitted reports first."
              items={queues.awaiting_verification}
              href="/damage/verification"
            />
          ) : null}
          {access.showDispositionQueues ? (
            <DamageQueueCard
              title="Awaiting disposition"
              description="Verified reports that still have active or transferred holds. Open a report to post an ordinary write-off or request exceptional disposition."
              items={queues.awaiting_disposition}
              href="/damage/reports"
            />
          ) : null}
          {access.showExceptionalQueues ? (
            <DamageQueueCard
              title="Exceptional approvals"
              description="Open return-to-supplier or destroy requests."
              items={queues.exceptional_pending}
              href="/damage/exceptional"
            />
          ) : null}
          <DamageQueueCard
            title="Recently resolved"
            description="Verified, rejected, or cancelled reports without open holds."
            items={queues.recently_resolved}
          />
        </div>
      ) : null}
    </section>
  )
}
