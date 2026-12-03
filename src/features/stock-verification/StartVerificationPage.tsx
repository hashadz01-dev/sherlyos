import { useMemo, useState } from "react"
import { Link, useNavigate } from "react-router"
import { useMutation, useQuery } from "@tanstack/react-query"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { notify } from "@/lib/utilities/notify"
import {
  listStockVerifications,
  listVerificationOptions,
  previewVerificationScope,
  startStockVerification,
  type VerificationPreview,
} from "@/lib/verification/api"
import {
  openVerificationForGodown,
  scopeSelectionReady,
  startVerificationIssues,
  verificationErrorMessage,
} from "@/lib/verification/rules"
import { formatGodownLabel } from "@/lib/warehouse/labels"

type CrateProduct = {
  sku: string
  productName: string
  expectedCases: number
}

type CrateOccupancy = {
  crateId: string
  crateCode: string
  crateName: string | null
  products: CrateProduct[]
  totalCases: number
}

type ZoneOccupancy = {
  zoneId: string
  zoneCode: string
  zoneName: string
  crates: CrateOccupancy[]
  totalCases: number
  productCount: number
}

/**
 * Build a zone → crate → product board for the daily full-godown preview.
 * Empty crates stay visible so Store Keepers see the whole layout before freeze.
 */
function buildGodownOccupancy(input: {
  zones: { id: string; code: string; name: string }[]
  crates: { id: string; zone_id: string; code: string; name: string | null }[]
  lines: VerificationPreview["lines"]
}): ZoneOccupancy[] {
  const productsByCrate = new Map<string, CrateProduct[]>()
  for (const line of input.lines) {
    const list = productsByCrate.get(line.crate_id) ?? []
    list.push({
      sku: line.sku,
      productName: line.product_name,
      expectedCases: line.expected_cases,
    })
    productsByCrate.set(line.crate_id, list)
  }

  return input.zones.map((zone) => {
    const crates = input.crates
      .filter((crate) => crate.zone_id === zone.id)
      .map((crate) => {
        const products = productsByCrate.get(crate.id) ?? []
        return {
          crateId: crate.id,
          crateCode: crate.code,
          crateName: crate.name,
          products,
          totalCases: products.reduce((sum, row) => sum + row.expectedCases, 0),
        }
      })
    const totalCases = crates.reduce((sum, crate) => sum + crate.totalCases, 0)
    const productIds = new Set(
      crates.flatMap((crate) => crate.products.map((product) => product.sku)),
    )
    return {
      zoneId: zone.id,
      zoneCode: zone.code,
      zoneName: zone.name,
      crates,
      totalCases,
      productCount: productIds.size,
    }
  })
}

export function StartVerificationPage() {
  useDocumentTitle("Start stock verification")
  const navigate = useNavigate()
  const [godownId, setGodownId] = useState("")
  const [businessDate, setBusinessDate] = useState(() => {
    const now = new Date()
    const month = String(now.getMonth() + 1).padStart(2, "0")
    const day = String(now.getDate()).padStart(2, "0")
    return `${now.getFullYear()}-${month}-${day}`
  })
  const options = useQuery({
    queryKey: ["verification-options"],
    queryFn: listVerificationOptions,
  })
  // Indicators carry open_verification_id so we can block start before the RPC fails.
  const verifications = useQuery({
    queryKey: ["stock-verifications"],
    queryFn: listStockVerifications,
  })

  const zones = useMemo(
    () => (options.data?.zones ?? []).filter((zone) => zone.branch_id === godownId),
    [options.data, godownId],
  )
  // Daily checkup always includes every crate in the selected godown.
  const crates = useMemo(
    () =>
      (options.data?.crates ?? []).filter((crate) =>
        zones.some((zone) => zone.id === crate.zone_id),
      ),
    [options.data, zones],
  )
  const zoneIds = useMemo(() => zones.map((zone) => zone.id), [zones])
  const crateIds = useMemo(() => crates.map((crate) => crate.id), [crates])

  const openVerificationId = openVerificationForGodown(
    verifications.data?.indicators ?? [],
    godownId,
  )
  const openVerification = (verifications.data?.verifications ?? []).find(
    (row) => row.id === openVerificationId,
  )
  const ready = scopeSelectionReady({
    zoneIds,
    crateIds,
    crates: options.data?.crates ?? [],
  })
  const preview = useQuery({
    queryKey: ["verification-preview", godownId, zoneIds, crateIds],
    enabled: Boolean(godownId) && ready && !openVerificationId,
    queryFn: () =>
      previewVerificationScope({
        target_godown: godownId,
        zone_ids: zoneIds,
        crate_ids: crateIds,
      }),
  })
  const occupancy = useMemo(
    () =>
      buildGodownOccupancy({
        zones,
        crates,
        lines: preview.data?.lines ?? [],
      }),
    [zones, crates, preview.data?.lines],
  )
  const start = useMutation({
    // Daily target is the full godown layout — no partial zone/crate ticking.
    mutationFn: () =>
      startStockVerification({
        target_godown: godownId,
        verification_date: businessDate,
        zone_ids: zoneIds,
        crate_ids: crateIds,
        planned_crate_count: crateIds.length,
        daily_scope_kind: "full",
      }),
    onSuccess: (id) => {
      notify.success("Verification started. Expected stock is frozen.")
      navigate(`/stock-verification/${id}`)
    },
  })
  const issues = startVerificationIssues({
    godownId,
    businessDate,
    zoneIds,
    crateIds,
  })
  const canStart = issues.length === 0 && ready && !openVerificationId && !start.isPending

  return (
    <section className="min-w-0">
      <PageHeader
        title="Start verification"
        description="Daily checkup covers every zone and crate in the selected godown. Review occupancy below, then freeze the ledger snapshot before counting."
        action={
          <Button variant="outline" className="w-full sm:w-auto" asChild>
            <Link to="/stock-verification">Back</Link>
          </Button>
        }
      />
      {options.isLoading ? <LoadingBlock label="Loading godowns" /> : null}
      {options.error ? (
        <p role="alert" className="text-sm break-words text-destructive">
          {options.error.message}
        </p>
      ) : null}
      {options.data ? (
        <form
          className="grid min-w-0 gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            if (issues.length > 0 || !ready || openVerificationId) return
            start.mutate()
          }}
        >
          <div className="grid min-w-0 gap-3 md:grid-cols-2">
            <label className="grid min-w-0 gap-2 text-sm font-medium">
              Godown
              <select
                aria-label="Godown"
                className="h-10 w-full min-w-0 max-w-full rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                value={godownId}
                onChange={(event) => setGodownId(event.target.value)}
              >
                <option value="">Select a godown</option>
                {options.data.godowns.map((godown) => (
                  <option key={godown.id} value={godown.id}>
                    {formatGodownLabel({ code: godown.code, name: godown.name })}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-2 text-sm font-medium">
              Business date
              <input
                type="date"
                aria-label="Business date"
                className="h-10 w-full min-w-0 max-w-full rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                value={businessDate}
                onChange={(event) => setBusinessDate(event.target.value)}
              />
            </label>
          </div>

          {godownId && !openVerificationId ? (
            <div className="grid min-w-0 gap-3">
              <div className="rounded-2xl bg-sky-50 px-4 py-3 text-sm leading-6 text-sky-950 ring-1 ring-sky-200">
                <p className="font-medium">Full godown scope</p>
                <p>
                  All {zones.length} {zones.length === 1 ? "zone" : "zones"} and {crates.length}{" "}
                  {crates.length === 1 ? "crate" : "crates"} will be included. No zone or crate
                  ticking is required for daily checkup. Quarantine crates are counted with the
                  godown. Freezing the snapshot does not post or move that stock.
                </p>
              </div>

              {preview.isLoading ? <LoadingBlock label="Loading godown occupancy" /> : null}
              {preview.error ? (
                <p role="alert" className="text-sm break-words text-destructive">
                  {preview.error.message}
                </p>
              ) : null}

              {preview.data ? (
                <div className="grid min-w-0 gap-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-slate-200">
                  <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 break-words">
                    <p>
                      <span className="text-muted-foreground">Crates</span> {preview.data.crate_count}
                    </p>
                    <p>
                      <span className="text-muted-foreground">Products with stock</span>{" "}
                      {preview.data.product_count}
                    </p>
                    <p>
                      <span className="text-muted-foreground">Expected cases</span>{" "}
                      {preview.data.expected_cases}
                    </p>
                  </div>
                </div>
              ) : null}

              {occupancy.length > 0 ? (
                <div className="grid min-w-0 gap-4">
                  <h2 className="text-sm font-medium">Godown layout before counting</h2>
                  {occupancy.map((zone) => (
                    <section
                      key={zone.zoneId}
                      className="grid min-w-0 gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200"
                    >
                      <header className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                        <h3 className="min-w-0 font-medium break-words">
                          Zone {zone.zoneCode}
                          {zone.zoneName ? ` · ${zone.zoneName}` : ""}
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          {zone.crates.length} crate{zone.crates.length === 1 ? "" : "s"} ·{" "}
                          {zone.totalCases} cases · {zone.productCount} SKU
                          {zone.productCount === 1 ? "" : "s"}
                        </p>
                      </header>
                      {zone.crates.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No crates in this zone.</p>
                      ) : (
                        <ul className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                          {zone.crates.map((crate) => (
                            <li
                              key={crate.crateId}
                              className="grid min-w-0 gap-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200"
                            >
                              <div className="flex min-w-0 items-start justify-between gap-2">
                                <p className="min-w-0 font-medium break-words">
                                  {crate.crateCode}
                                  {crate.crateName ? ` · ${crate.crateName}` : ""}
                                </p>
                                <span
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${
                                    crate.totalCases > 0
                                      ? "bg-emerald-100 text-emerald-900"
                                      : "bg-slate-200 text-slate-700"
                                  }`}
                                >
                                  {crate.totalCases > 0 ? `${crate.totalCases} cases` : "Empty"}
                                </span>
                              </div>
                              {crate.products.length === 0 ? (
                                <p className="text-xs text-muted-foreground">No stock in ledger.</p>
                              ) : (
                                <ul className="grid min-w-0 gap-1.5">
                                  {crate.products.map((product) => (
                                    <li
                                      key={`${crate.crateId}-${product.sku}`}
                                      className="min-w-0 break-words text-xs leading-5"
                                    >
                                      <span className="font-medium">{product.sku}</span>{" "}
                                      {product.productName}
                                      <span className="text-muted-foreground">
                                        {" "}
                                        · {product.expectedCases} cases
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {openVerificationId ? (
            <div
              role="status"
              className="grid gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950 ring-1 ring-amber-200"
            >
              <p className="break-words">
                An open verification already exists for this godown
                {openVerification
                  ? ` (${openVerification.verification_number}, ${openVerification.status})`
                  : ""}
                . Close it before starting another daily count.
              </p>
              <div>
                <Button asChild className="w-full sm:w-auto">
                  <Link to={`/stock-verification/${openVerificationId}`}>
                    Open existing verification
                  </Link>
                </Button>
              </div>
            </div>
          ) : null}

          {godownId && issues.length > 0 && !openVerificationId ? (
            <ul className="grid gap-1 text-sm text-destructive">
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          ) : null}

          {start.error && !openVerificationId ? (
            <p role="alert" className="text-sm break-words text-destructive">
              {verificationErrorMessage(start.error)}
            </p>
          ) : null}

          <Button type="submit" className="w-full sm:w-auto" disabled={!canStart}>
            {start.isPending ? "Starting" : "Start and freeze snapshot"}
          </Button>
        </form>
      ) : null}
    </section>
  )
}
