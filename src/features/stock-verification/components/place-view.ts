import { caseText, varianceLabel, type CountCrate } from "@/lib/verification/count-board"

export type PlaceTone = "missing" | "empty" | "stock" | "attention" | "matched" | "different"

export type PlaceView = {
  tone: PlaceTone
  /** Short text printed inside the crate. */
  note: string | null
  /** Full sentence for screen readers. */
  label: string
}

/** One palette for the floor map, the crate tiles, the card drawing and the key. */
export const placeTones: Record<
  PlaceTone,
  { fill: string; stroke: string; text: string; solid: string }
> = {
  missing: { fill: "#f8fafc", stroke: "#cbd5e1", text: "#64748b", solid: "#e2e8f0" },
  empty: { fill: "#f8fafc", stroke: "#cbd5e1", text: "#64748b", solid: "#e2e8f0" },
  stock: { fill: "#dbeafe", stroke: "#2f6fe0", text: "#0e1c33", solid: "#2f6fe0" },
  attention: { fill: "#fef3c7", stroke: "#b45309", text: "#78350f", solid: "#f59e0b" },
  matched: { fill: "#d1fae5", stroke: "#047857", text: "#064e3b", solid: "#10b981" },
  different: { fill: "#fee2e2", stroke: "#b91c1c", text: "#7f1d1d", solid: "#ef4444" },
}

export const countLegend: { tone: PlaceTone; label: string }[] = [
  { tone: "stock", label: "To count" },
  { tone: "attention", label: "Recount, reason or review" },
  { tone: "matched", label: "Matched" },
  { tone: "different", label: "Different" },
  { tone: "empty", label: "Empty in the system" },
]

const attentionNotes = { recount: "Recount", reason: "Reason", review: "Review" } as const

/** Crate appearance while a count is open or after it is closed. */
export function countPlaceView(crate: CountCrate): PlaceView {
  const name = `Crate ${crate.code}`
  switch (crate.state) {
    case "empty":
      return { tone: "empty", note: null, label: `${name}, empty in the system` }
    case "count":
      return {
        tone: "stock",
        note: `${crate.systemCases} cs`,
        label: `${name}, to count, ${caseText(crate.systemCases)} in the system`,
      }
    case "recount":
    case "reason":
    case "review": {
      const note = attentionNotes[crate.state]
      return { tone: "attention", note, label: `${name}, needs a ${note.toLowerCase()}` }
    }
    case "matched":
      return { tone: "matched", note: "✓ OK", label: `${name}, counted, matched` }
    case "different": {
      const note = crate.variance === 0 ? "Mixed" : varianceLabel(crate.variance)
      return { tone: "different", note, label: `${name}, counted, ${note.toLowerCase()}` }
    }
  }
}

/** Crate appearance before a count starts: only where the stock is. */
export function stockPlaceView(code: string, cases: number): PlaceView {
  return cases > 0
    ? { tone: "stock", note: `${cases} cs`, label: `Crate ${code}, ${caseText(cases)}` }
    : { tone: "empty", note: null, label: `Crate ${code}, empty in the system` }
}
