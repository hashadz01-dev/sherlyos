import { useState } from "react"
import { Link } from "react-router"
import { ownerLinkAllowed } from "@/features/dashboard/owner/owner-links"
import type { OwnerAttentionItem } from "@/lib/reports/owner-overview"

/** Navy queue. Shows five rows, then See all. Zero counts are already omitted. */
export function OwnerAttentionCard({
  items,
  can,
}: {
  items: OwnerAttentionItem[]
  can: (permission: string) => boolean
}) {
  const [open, setOpen] = useState(false)
  const visible = open ? items : items.slice(0, 5)

  return (
    <section className="flex h-full min-h-[18rem] flex-col rounded-2xl bg-[#0b2f63] px-4 py-4 text-white">
      <h2 className="text-base font-semibold">Needs your attention</h2>
      {items.length === 0 ? (
        <p className="mt-3 text-[13px] text-[#c4d6f2]">Nothing is waiting.</p>
      ) : (
        <ul className="mt-2">
          {visible.map((item) => {
            const allowed = ownerLinkAllowed(item.href, can)
            const row = (
              <span className="grid grid-cols-[2rem_minmax(0,1fr)_0.75rem] items-center gap-3 py-2">
                <b className="text-right text-[21px] leading-none">{item.count}</b>
                <span className="text-[14.5px] leading-snug">
                  {item.label}
                  <small className="mt-0.5 block text-[13px] text-[#c4d6f2]">{item.detail}</small>
                </span>
                <span aria-hidden="true" className="text-[#c4d6f2]">
                  ›
                </span>
              </span>
            )
            return (
              <li key={item.key} className="border-t border-white/15 first:border-t-0">
                {allowed ? (
                  <Link to={item.href} className="block rounded-lg hover:bg-white/5">
                    {row}
                  </Link>
                ) : (
                  <div>{row}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {items.length > 5 ? (
        <button
          type="button"
          className="mt-auto pt-2 text-left text-[13px] font-medium text-[#c4d6f2] underline"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Show fewer" : "See all"}
        </button>
      ) : null}
    </section>
  )
}
