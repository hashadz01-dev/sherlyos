import { Link } from "react-router"
import { ownerLinkAllowed } from "@/features/dashboard/owner/owner-links"
import { OWNER_SERIES, formatOwnerCount, type OwnerGodown } from "@/lib/reports/owner-overview"
import { formatGodownLabel } from "@/lib/warehouse/labels"

/** Seven planned-capacity tanks. Not sellable is shown when the parts do not add up. */
export function OwnerGodownTanks({
  godowns,
  visible,
  can,
}: {
  godowns: OwnerGodown[]
  visible: boolean
  can: (permission: string) => boolean
}) {
  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-[#0f1b33]">How full each godown is</h2>
        <div className="flex gap-3 text-[13px] text-[#51607a]">
          <Legend color={OWNER_SERIES[0]} label="Free" />
          <Legend color={OWNER_SERIES[1]} label="Reserved" />
          <Legend color={OWNER_SERIES[2]} label="On hold" />
        </div>
      </div>
      {!visible ? (
        <p className="text-[13px] text-[#51607a]">Godown stock is not available.</p>
      ) : (
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-7">
          {godowns.map((godown) => {
            const fullLabel = formatGodownLabel({ code: godown.code, name: godown.name })
            const reservedSite = /\(Reserved\)\s*$/i.test(fullLabel)
            const label = fullLabel.replace(/\s*\(Reserved\)\s*$/i, "")
            const capacity = godown.planned_capacity || 1200
            const fill = godown.on_hand === 0 ? "Empty" : `${Math.round((godown.on_hand / capacity) * 100)}% full`
            const free = godown.free ?? 0
            const tip = `${fullLabel}: ${formatOwnerCount(free)} free, ${formatOwnerCount(godown.reserved)} reserved, ${formatOwnerCount(godown.on_hold)} on hold`
            const body = (
              <>
                <div className="mb-1 flex h-24 flex-col justify-end overflow-hidden rounded-xl bg-[#edf2fa]">
                  {godown.on_hold > 0 ? (
                    <i
                      className="block"
                      style={{
                        height: `max(3px, ${(godown.on_hold / capacity) * 100}%)`,
                        background: OWNER_SERIES[2],
                      }}
                    />
                  ) : null}
                  {godown.reserved > 0 ? (
                    <i
                      className="block"
                      style={{
                        height: `max(3px, ${(godown.reserved / capacity) * 100}%)`,
                        background: OWNER_SERIES[1],
                      }}
                    />
                  ) : null}
                  {free > 0 ? (
                    <i
                      className="block"
                      style={{
                        height: `max(3px, ${(free / capacity) * 100}%)`,
                        background: OWNER_SERIES[0],
                      }}
                    />
                  ) : null}
                </div>
                <span className="block min-h-[1.25rem] text-[13px] text-[#51607a]">{label}</span>
                <b className="block text-[17px] text-[#0f1b33]">{formatOwnerCount(godown.on_hand)}</b>
                <span className="block min-h-[1rem] text-[11px] leading-4 text-[#51607a]">
                  {reservedSite ? "Reserved" : ""}
                </span>
                <span className="block text-[13px] text-[#51607a]">{fill}</span>
                {godown.not_sellable != null && godown.not_sellable !== 0 ? (
                  <span className="block text-[13px] text-[#51607a]">
                    {formatOwnerCount(godown.not_sellable)} not sellable
                  </span>
                ) : null}
              </>
            )
            return (
              <li key={godown.branch_id} tabIndex={0} title={tip} className="text-center outline-none focus-visible:ring-2 focus-visible:ring-[#2f6fe0]">
                {ownerLinkAllowed("/inventory", can) ? <Link to="/inventory">{body}</Link> : body}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span>
      <i className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  )
}
