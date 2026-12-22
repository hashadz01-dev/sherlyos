import type { FloorShelfView } from "@/lib/warehouse/floor-map"
import { crateCapacityCases } from "@/lib/warehouse/capacity"

export function RackElevation({
  shelves,
  bays,
  levels,
  stockReady,
  highlighted,
  selectedCode,
  onSelect,
}: {
  shelves: FloorShelfView[]
  bays: string[]
  levels: number
  stockReady: boolean
  highlighted: boolean
  selectedCode: string | null
  onSelect: (code: string) => void
}) {
  const levelOrder = Array.from({ length: levels }, (_, index) => levels - index)
  return (
    <section
      className={`rounded-2xl bg-white p-4 ring-1 ${
        highlighted ? "ring-[var(--color-brand)]" : "ring-slate-200"
      }`}
    >
      <h2 className="mb-3 text-sm font-semibold">Rack, front view</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[28rem] border-collapse text-center text-sm">
          <tbody>
            {levelOrder.map((level) => (
              <tr key={level}>
                <th scope="row" className="pr-2 text-left text-xs font-medium text-muted-foreground">
                  Level {level}
                </th>
                {bays.map((bay) => {
                  const shelf = shelves.find((row) => row.bay === bay && row.level === level)
                  if (!shelf) return <td key={bay} />
                  const capacity = shelf.crate ? crateCapacityCases(shelf.crate) : null
                  const onHand = shelf.metrics?.onHand
                  const detail = !shelf.setUp
                    ? "Not set up"
                    : !stockReady
                      ? "Stock unavailable"
                      : `${onHand}/${capacity}`
                  return (
                    <td key={bay} className="p-1">
                      <button
                        type="button"
                        onClick={() => onSelect(shelf.code)}
                        aria-pressed={selectedCode === shelf.code}
                        aria-label={
                          !shelf.setUp
                            ? `Shelf ${shelf.code}, not set up`
                            : !stockReady
                              ? `Shelf ${shelf.code}, stock figures are unavailable`
                              : `Shelf ${shelf.code}, ${onHand} of ${capacity} cases`
                        }
                        className={`w-full rounded-md border px-2 py-2 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-navy)] ${
                          selectedCode === shelf.code
                            ? "border-[var(--color-brand)] bg-[var(--status-info-bg)]"
                            : shelf.quarantine
                              ? "border-[var(--status-quarantine)] bg-[var(--status-quarantine-bg)]"
                              : "border-slate-200 bg-slate-50"
                        }`}
                      >
                        <span className="block font-medium">{shelf.code}</span>
                        <span className="text-muted-foreground">{detail}</span>
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td />
              {bays.map((bay) => (
                <th key={bay} scope="col" className="pt-1 text-xs font-medium text-muted-foreground">
                  Bay {bay}
                </th>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}
