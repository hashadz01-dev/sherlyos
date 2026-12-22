import { Link } from "react-router"
import { Button } from "@/components/ui/button"
import { StatusBadge } from "@/components/shared/StatusBadge"
import {
  CapacityProgress,
  Metric,
} from "@/features/administration/godowns/components/WarehouseChrome"
import type { FloorSelection } from "@/features/administration/godowns/components/floor-map/selection"
import {
  crateCapacityCases,
  formatCases,
} from "@/lib/warehouse/capacity"
import type {
  FloorCratePlace,
  FloorMapModel,
  FloorProductLine,
  FloorZoneView,
} from "@/lib/warehouse/floor-map"
import type { GodownRecord } from "@/lib/warehouse/model"
import { plannedZonePath } from "@/lib/warehouse/layout"
import {
  crateCapacityPath,
  locationSegment,
  zoneCratesPath,
} from "@/lib/warehouse/paths"
import type { WarehouseCrate, WarehouseZone } from "@/lib/warehouse/api"

function ProductLines({
  products,
  stockReady,
}: {
  products: FloorProductLine[]
  stockReady: boolean
}) {
  if (!stockReady) {
    return <p className="text-sm text-muted-foreground">Stock figures are unavailable</p>
  }
  if (products.length === 0) {
    return <p className="text-sm text-muted-foreground">No product lines in this place.</p>
  }
  return (
    <ul className="mt-2 space-y-1 text-sm">
      {products.map((line, index) => (
        <li key={`${line.productId}-${line.lotCode ?? index}`}>
          <span className="font-medium">{line.name}</span>
          <span className="text-muted-foreground"> · {line.sku} · {line.quantity}</span>
          {line.lotCode ? (
            <span className="block text-xs text-muted-foreground">Lot {line.lotCode}</span>
          ) : null}
          {line.expiryDate ? (
            <span className="block text-xs text-muted-foreground">Expiry {line.expiryDate}</span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

function CrateFacts({
  title,
  crate,
  metrics,
  products,
  quarantine,
  stockReady,
  openTo,
}: {
  title: string
  crate: WarehouseCrate
  metrics: FloorCratePlace["metrics"]
  products: FloorProductLine[]
  quarantine: boolean
  stockReady: boolean
  openTo: string | null
}) {
  const capacity = crateCapacityCases(crate)
  const onHand = metrics?.onHand ?? 0
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        <StatusBadge tone={quarantine ? "quarantine" : "neutral"}>
          {quarantine ? "Quarantine" : "Storage"}
        </StatusBadge>
      </div>
      {!crate.is_active ? (
        <p className="mt-1 text-sm text-muted-foreground">Inactive</p>
      ) : null}
      <div className="mt-3">
        <CapacityProgress
          ratio={stockReady ? (metrics?.occupancy ?? null) : null}
          over={stockReady && (metrics?.overCapacity ?? 0) > 0}
        />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2">
        <Metric
          label="On hand"
          value={stockReady ? formatCases(onHand) : "Stock figures are unavailable"}
        />
        <Metric
          label="Free"
          value={
            stockReady ? formatCases(metrics?.freePhysical ?? null) : "Stock figures are unavailable"
          }
        />
        <Metric
          label="Available to pick"
          value={
            stockReady
              ? formatCases(metrics?.availableToPick ?? null)
              : "Stock figures are unavailable"
          }
        />
        <Metric label="Capacity" value={formatCases(capacity)} />
      </dl>
      {stockReady && (metrics?.overCapacity ?? 0) > 0 ? (
        <p className="mt-2 text-sm text-[var(--status-warning)]">
          Over capacity by {metrics?.overCapacity} cases
        </p>
      ) : null}
      <ProductLines products={products} stockReady={stockReady} />
      {openTo ? (
        <Button asChild className="mt-4 w-full">
          <Link to={openTo}>Open crate</Link>
        </Button>
      ) : null}
    </>
  )
}

function findCrate(model: FloorMapModel, code: string) {
  for (const zone of model.zones) {
    const place = zone.places.find((row) => row.code === code)
    if (place) return { place, zone }
  }
  return null
}

export function LocationPanel({
  model,
  selection,
  stockReady,
  godown,
  godowns,
  zonesHere,
  crates,
}: {
  model: FloorMapModel
  selection: FloorSelection
  stockReady: boolean
  godown: GodownRecord
  godowns: GodownRecord[]
  zonesHere: WarehouseZone[]
  crates: WarehouseCrate[]
}) {
  const shell = "min-w-0 rounded-2xl bg-white p-4 ring-1 ring-slate-200"
  if (!selection) {
    return (
      <aside className={shell}>
        <p className="text-sm text-muted-foreground">
          Select a crate, zone or shelf to see what it holds.
        </p>
      </aside>
    )
  }

  if (selection.kind === "crate") {
    const found = findCrate(model, selection.code)
    if (!found || !found.place.setUp || !found.place.crate) {
      return (
        <aside className={shell}>
          <h2 className="text-base font-semibold">Crate {selection.code}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            This place is on the floor plan, but has no crate record yet, so stock can&apos;t be posted here.
          </p>
        </aside>
      )
    }
    const zone = found.zone.zone
    const cratesInZone = zone
      ? crates.filter((crate) => crate.zone_id === zone.id)
      : []
    const openTo =
      zone && found.place.crate
        ? crateCapacityPath(godown, godowns, zone, zonesHere, found.place.crate, cratesInZone)
        : null
    return (
      <aside className={shell}>
        <CrateFacts
          title={`Crate ${found.place.code}`}
          crate={found.place.crate}
          metrics={found.place.metrics}
          products={found.place.products}
          quarantine={found.place.quarantine}
          stockReady={stockReady}
          openTo={openTo}
        />
      </aside>
    )
  }

  if (selection.kind === "shelf") {
    const shelf = model.shelves.find((row) => row.code === selection.code)
    if (!shelf || !shelf.setUp || !shelf.crate) {
      return (
        <aside className={shell}>
          <h2 className="text-base font-semibold">Shelf {selection.code}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            This place is on the floor plan, but has no crate record yet, so stock can&apos;t be posted here.
          </p>
        </aside>
      )
    }
    const zone = model.rackZone
    const cratesInZone = zone
      ? crates.filter((crate) => crate.zone_id === zone.id)
      : []
    const openTo = zone
      ? crateCapacityPath(godown, godowns, zone, zonesHere, shelf.crate, cratesInZone)
      : null
    return (
      <aside className={shell}>
        <CrateFacts
          title={`Shelf ${shelf.code}`}
          crate={shelf.crate}
          metrics={shelf.metrics}
          products={shelf.products}
          quarantine={shelf.quarantine}
          stockReady={stockReady}
          openTo={openTo}
        />
      </aside>
    )
  }

  if (selection.kind === "rack") {
    const rackTo = model.rackZone
      ? zoneCratesPath(godown, godowns, model.rackZone, zonesHere)
      : plannedZonePath(locationSegment(godown, godowns), "R")
    return (
      <aside className={shell}>
        <h2 className="text-base font-semibold">Rack</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Select a shelf on the rack front view to see what it holds.
        </p>
        <Button asChild className="mt-4 w-full">
          <Link to={rackTo}>{model.rackZone ? "Open rack" : "Preview rack"}</Link>
        </Button>
      </aside>
    )
  }

  const zone = model.zones.find((row) => row.key === selection.key) as FloorZoneView | undefined
  if (!zone) {
    return (
      <aside className={shell}>
        <p className="text-sm text-muted-foreground">
          Select a crate, zone or shelf to see what it holds.
        </p>
      </aside>
    )
  }
  if (!zone.zone) {
    return (
      <aside className={shell}>
        <h2 className="text-base font-semibold">Zone {zone.key}</h2>
        <p className="mt-2 text-sm text-muted-foreground">Not set up</p>
        <Button asChild className="mt-4 w-full">
          <Link to={plannedZonePath(locationSegment(godown, godowns), zone.key)}>
            Preview layout
          </Link>
        </Button>
      </aside>
    )
  }
  return (
    <aside className={shell}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-base font-semibold">Zone {zone.key}</h2>
        <StatusBadge tone={zone.quarantine ? "quarantine" : "neutral"}>
          {zone.quarantine ? "Quarantine" : "Storage"}
        </StatusBadge>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2">
        <Metric
          label="On hand"
          value={
            stockReady
              ? formatCases(zone.metrics?.onHand ?? 0)
              : "Stock figures are unavailable"
          }
        />
        <Metric
          label="Crates set up"
          value={`${zone.placesSetUp} of ${zone.placeCount}`}
        />
      </dl>
      <ProductLines products={zone.products} stockReady={stockReady} />
      <Button asChild className="mt-4 w-full">
        <Link to={zoneCratesPath(godown, godowns, zone.zone, zonesHere)}>Open zone</Link>
      </Button>
    </aside>
  )
}
