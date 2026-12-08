/**
 * ALM hub: entry points to the attendance screens. It shows no counts yet, because live
 * figures are not part of the current phase; each tile says whether its screen is built.
 */
import type { LucideIcon } from "lucide-react"
import { CalendarClock, CalendarDays, Fingerprint, ScrollText } from "lucide-react"
import { Link } from "react-router"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { useDocumentTitle } from "@/hooks/use-document-title"

type HubTile = {
  to: string
  title: string
  description: string
  icon: LucideIcon
  live: boolean
}

const tiles: HubTile[] = [
  {
    to: "/alm/punch-attendance",
    title: "Punch attendance",
    description: "Sync punches from the eTimeTrack devices and map device users to employees.",
    icon: Fingerprint,
    live: true,
  },
  {
    to: "/alm/daily-register",
    title: "Daily register",
    description: "In and out punches for mapped employees on one IST day.",
    icon: CalendarDays,
    live: true,
  },
  {
    to: "/alm/leave",
    title: "Leave and LOP",
    description: "Leave balances and loss-of-pay days.",
    icon: CalendarClock,
    live: false,
  },
  {
    to: "/alm/corrections",
    title: "Attendance corrections",
    description: "Audit trail of manual attendance and punch-time changes.",
    icon: ScrollText,
    live: false,
  },
]

export function AlmHubPage() {
  useDocumentTitle("ALM")
  return (
    <section className="min-w-0">
      <PageHeader
        title="ALM"
        description="Attendance and leave management. Punch attendance is live; leave screens are not built yet."
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {tiles.map((tile) => {
          const Icon = tile.icon
          return (
            <Link
              key={tile.to}
              to={tile.to}
              className="flex flex-col gap-3 rounded-2xl bg-card p-5 ring-1 ring-border transition hover:ring-primary/40"
            >
              <div className="flex items-center justify-between gap-3">
                <Icon className="size-5 text-muted-foreground" aria-hidden="true" />
                <StatusBadge tone={tile.live ? "success" : "neutral"}>
                  {tile.live ? "Live" : "Not built yet"}
                </StatusBadge>
              </div>
              <div>
                <h2 className="text-base font-semibold">{tile.title}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{tile.description}</p>
              </div>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
