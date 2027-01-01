import { Link } from "react-router"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { MiniFloorMap } from "@/features/stock-verification/components/CountFloorMap"
import type { PlaceTone, PlaceView } from "@/features/stock-verification/components/place-view"
import { caseText } from "@/lib/verification/count-board"
import { MILK_GODOWN_PLAN } from "@/lib/warehouse/floor-plan"

export type GodownCardModel = {
  id: string
  name: string
  /** Place codes that hold stock. Null while stock figures are loading or not allowed. */
  stock: { cases: number; places: string[]; crates: number } | null
  state: "none" | "open" | "done"
  status: { tone: StatusTone; text: string }
  /** Progress or result of the count, in one line. */
  note: string | null
  difference: string | null
  verificationId: string | null
}

const stateTone: Record<GodownCardModel["state"], PlaceTone> = {
  none: "stock",
  open: "attention",
  done: "matched",
}

/** One godown to pick: its floor, its stock and where the day's count stands. */
export function GodownCard({
  card,
  startHref,
}: {
  card: GodownCardModel
  /** Null when this person cannot start a count. */
  startHref: string | null
}) {
  const places = new Map<string, PlaceView>(
    (card.stock?.places ?? []).map((code) => [
      code,
      { tone: stateTone[card.state], note: null, label: code },
    ]),
  )
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-slate-200">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-base font-semibold">{card.name}</h3>
        <span className="shrink-0">
          <StatusBadge tone={card.status.tone}>{card.status.text}</StatusBadge>
        </span>
      </div>
      <MiniFloorMap plan={MILK_GODOWN_PLAN} places={places} />
      <div className="grid flex-1 content-start gap-0.5">
        {card.stock ? (
          <p>
            {card.stock.cases === 0
              ? "No stock in the system"
              : `${caseText(card.stock.cases)} in ${card.stock.crates} ${card.stock.crates === 1 ? "crate" : "crates"}`}
          </p>
        ) : null}
        {card.note ? <p className="text-muted-foreground">{card.note}</p> : null}
        {card.difference ? (
          <p className="font-medium text-[var(--status-danger)]">{card.difference}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {card.verificationId ? (
          <Button
            asChild
            variant={card.state === "open" ? "default" : "outline"}
            className="h-11 flex-1"
          >
            <Link
              to={`/stock-verification/${card.verificationId}`}
              aria-label={`${card.state === "open" ? "Continue" : "View"} count in ${card.name}`}
            >
              {card.state === "open" ? "Continue count" : "View count"}
            </Link>
          </Button>
        ) : null}
        {startHref && card.state !== "open" ? (
          <Button
            asChild
            variant={card.state === "done" ? "ghost" : "default"}
            className={card.state === "done" ? "h-11" : "h-11 flex-1"}
          >
            <Link
              to={startHref}
              aria-label={`${card.state === "done" ? "Count again" : "Start count"} in ${card.name}`}
            >
              {card.state === "done" ? "Count again" : "Start count"}
            </Link>
          </Button>
        ) : null}
      </div>
    </li>
  )
}
