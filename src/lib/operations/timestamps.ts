/**
 * Operational timeline stamps for godown → invoice → shop delivery.
 * Values come from existing DB columns set at each workflow step.
 */

export type OperationalStamp = {
  label: string
  at: string | null | undefined
}

/** Local wall-clock stamp for operations (Kochi shop / godown use). */
export function formatOperationalStamp(value: string | null | undefined) {
  if (!value) return "—"
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(value))
}

export function stampRows(stamps: OperationalStamp[]) {
  return stamps.map((row) => ({
    label: row.label,
    display: formatOperationalStamp(row.at),
    set: Boolean(row.at),
  }))
}
