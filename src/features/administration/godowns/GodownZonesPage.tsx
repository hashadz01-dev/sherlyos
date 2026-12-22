import { Link, useParams } from "react-router"
import { MapPinned } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { GodownFloorMap } from "@/features/administration/godowns/components/floor-map/GodownFloorMap"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import { floorPlanForGodown } from "@/lib/warehouse/floor-plan"
import { buildZoneBoard } from "@/lib/warehouse/model"
import { godownZonesPath, matchLocation } from "@/lib/warehouse/paths"
import {
  WarehouseBackLink,
  WarehouseBreadcrumbs,
} from "@/features/administration/godowns/components/WarehouseChrome"
import { ReadableAddress } from "@/features/administration/godowns/ReadableAddress"
import { useWarehouseSnapshot } from "@/features/administration/godowns/use-warehouse"

export function GodownZonesPage() {
  useDocumentTitle("Godown zones")
  const { godownId = "" } = useParams()
  const warehouse = useWarehouseSnapshot()
  const godowns = warehouse.ready?.godowns ?? []
  const godown = matchLocation(godowns, godownId)
  const zonesHere = godown
    ? (warehouse.ready?.zones ?? []).filter((zone) => zone.branch_id === godown.id)
    : []
  const board = warehouse.ready ? buildZoneBoard(warehouse.ready, godown?.id ?? "") : null
  const canonical = godown ? godownZonesPath(godown, godowns) : null
  const stockBlocked = Boolean(warehouse.balances.error || warehouse.lots.error)
  const stockReady = warehouse.balances.isSuccess && warehouse.lots.isSuccess
  const plan = godown ? floorPlanForGodown(godown.code) : undefined
  const showMap = Boolean(plan && board?.godown && warehouse.ready)

  return (
    <section className="max-w-full overflow-x-hidden">
      <ReadableAddress to={canonical} />
      <WarehouseBreadcrumbs
        items={[
          { label: "Godowns", to: "/godowns" },
          {
            label: board?.godown
              ? formatGodownLabel({
                  code: board.godown.code,
                  name: board.godown.name,
                })
              : "Godown",
          },
        ]}
      />
      <PageHeader
        title={
          board?.godown
            ? formatGodownLabel({
                code: board.godown.code,
                name: board.godown.name,
              })
            : "Godown zones"
        }
        description="Floor plan drawn to scale. Select a crate to see its stock."
        action={<WarehouseBackLink to="/godowns" label="Back to godowns" />}
      />
      {warehouse.structureLoading || warehouse.balances.isLoading ? (
        <LoadingBlock label="Loading zones" />
      ) : null}
      {warehouse.structureError ? (
        <p role="alert" className="text-sm text-destructive">
          {warehouse.structureError instanceof Error
            ? warehouse.structureError.message
            : "Zones could not be loaded."}
        </p>
      ) : null}
      {board && !board.godown ? (
        <EmptyState
          icon={MapPinned}
          title="Godown not found"
          description="This godown is not visible to the current account."
        />
      ) : null}
      {board?.godown ? (
        <div className="mb-4 flex flex-wrap gap-2">
          <StatusBadge tone={board.godown.classification === "Reserve" ? "info" : "neutral"}>
            {board.godown.classification}
          </StatusBadge>
          <StatusBadge tone={board.godown.is_active ? "success" : "neutral"}>
            {board.godown.is_active ? "Active" : "Inactive"}
          </StatusBadge>
          <span className="text-sm text-muted-foreground">
            {formatGodownLabel({
              code: board.godown.code,
              name: board.godown.name,
            })}
          </span>
        </div>
      ) : null}
      {showMap && plan && godown && board && warehouse.ready ? (
        <GodownFloorMap
          plan={plan}
          snapshot={warehouse.ready}
          godown={godown}
          godowns={godowns}
          zonesHere={zonesHere}
          stockReady={stockReady}
          stockBlocked={stockBlocked}
        />
      ) : null}
      <Link to="/godowns" className="mt-6 inline-block text-sm font-medium">
        Back to godowns
      </Link>
    </section>
  )
}
