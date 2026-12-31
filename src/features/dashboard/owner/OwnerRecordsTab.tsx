import { Link } from "react-router"
import { ownerLinkAllowed } from "@/features/dashboard/owner/owner-links"
import { formatOwnerCount, type OwnerRecordsDetail } from "@/lib/reports/owner-overview"

/** Hide a gap once it is complete. */
export function OwnerRecordsTab({
  detail,
  can,
}: {
  detail: OwnerRecordsDetail
  can: (permission: string) => boolean
}) {
  const expiryOpen = detail.expiry_rules.with_rule < detail.expiry_rules.total
  const pricesOpen =
    detail.prices_visible &&
    detail.prices != null &&
    detail.prices.with_price < detail.prices.total
  const countsOpen = detail.counts.counted < detail.counts.godowns

  return (
    <section className="grid gap-6 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 md:grid-cols-3">
      {expiryOpen ? (
        <Gap
          title="Expiry rules"
          done={detail.expiry_rules.with_rule}
          total={detail.expiry_rules.total}
          unit="items have a rule"
          note="Items with no expiry rule cannot show in expiry risk."
          href="/masters/products"
          can={can}
        />
      ) : null}
      {pricesOpen && detail.prices ? (
        <Gap
          title="Selling prices"
          done={detail.prices.with_price}
          total={detail.prices.total}
          unit="items have a price"
          note="An item without a price leaves its delivery out of delivered value."
          href="/masters/prices"
          can={can}
        />
      ) : null}
      {countsOpen ? (
        <Gap
          title="Daily stock counts"
          done={detail.counts.counted}
          total={detail.counts.godowns}
          unit="godowns counted today"
          note="Counting every godown each day confirms the stock on this page."
          href="/stock-verification"
          can={can}
        />
      ) : null}
      {!expiryOpen && !pricesOpen && !countsOpen ? (
        <p className="text-[13px] text-[#51607a]">These records are complete.</p>
      ) : null}
    </section>
  )
}

function Gap({
  title,
  done,
  total,
  unit,
  note,
  href,
  can,
}: {
  title: string
  done: number
  total: number
  unit: string
  note: string
  href: string
  can: (permission: string) => boolean
}) {
  const width = total > 0 ? Math.round((done / total) * 100) : 0
  const body = (
    <>
      <h3 className="text-base font-semibold text-[#0f1b33]">{title}</h3>
      <div className="my-2 h-2 rounded bg-[#dfe9fb]">
        <div className="h-2 rounded bg-[#2f6fe0]" style={{ width: `${width}%` }} />
      </div>
      <p className="text-[13.5px] text-[#51607a]">
        <b className="text-[#0f1b33]">
          {formatOwnerCount(done)} of {formatOwnerCount(total)}
        </b>{" "}
        {unit}. {note}
      </p>
    </>
  )
  if (ownerLinkAllowed(href, can)) {
    return <Link to={href}>{body}</Link>
  }
  return <div>{body}</div>
}
