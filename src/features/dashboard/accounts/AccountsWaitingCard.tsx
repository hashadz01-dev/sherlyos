import { useState } from "react"
import { Link } from "react-router"
import { accountsLinkAllowed } from "@/features/dashboard/accounts/accounts-links"
import {
  ACCOUNTS_WAIT_AMBER,
  waitLabel,
  type AccountsAttentionItem,
} from "@/lib/reports/accounts-overview"

/** Navy queue. Oldest first. Five rows, then See all. The two longest waits over 3 days use amber. */
export function AccountsWaitingCard({
  items,
  can,
}: {
  items: AccountsAttentionItem[]
  can: (permission: string) => boolean
}) {
  const [open, setOpen] = useState(false)
  const visible = open ? items : items.slice(0, 5)

  return (
    <section className="flex h-full min-h-[18rem] flex-col rounded-2xl bg-[#0b2f63] px-4 py-4 text-white">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Waiting for you</h2>
        <span className="text-[13px] text-[#c4d6f2]">Oldest first</span>
      </div>
      {items.length === 0 ? (
        <p className="mt-3 text-[13px] text-[#c4d6f2]">Nothing is waiting.</p>
      ) : (
        <ul className="mt-2">
          {visible.map((item, index) => {
            const allowed = accountsLinkAllowed(item.href, can)
            const amber = index < 2 && item.age_days > 3
            const row = (
              <span className="grid grid-cols-[30px_minmax(0,1fr)_auto] items-center gap-3 py-2">
                <b
                  className="text-right text-[21px] leading-none"
                  style={amber ? { color: ACCOUNTS_WAIT_AMBER } : undefined}
                >
                  {item.count}
                </b>
                <span className="text-[14.5px] leading-snug">
                  {item.label}
                  <small className="mt-0.5 block text-[13px] text-[#c4d6f2]">{item.detail}</small>
                </span>
                <span
                  className="text-[13px]"
                  style={{ color: amber ? ACCOUNTS_WAIT_AMBER : "#c4d6f2" }}
                >
                  {waitLabel(item.age_days)}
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
