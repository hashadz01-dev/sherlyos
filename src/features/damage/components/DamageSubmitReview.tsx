import {
  formatCasesAndPieces,
  formatDamageScenario,
} from "@/features/damage/utils/labels"
import type { DraftLine } from "@/features/damage/utils/draft"
import { parseCartonQuantity, totalDraftCases } from "@/features/damage/utils/draft"
import type { SubmitBlocker } from "@/features/damage/utils/submit"
import type { DamageScenario } from "@/lib/damage/rules"

export function DamageSubmitReview({
  scenario,
  sourceLabel,
  lines,
  notes,
  evidenceCount,
  blockers,
}: {
  scenario: DamageScenario | ""
  sourceLabel: string
  lines: DraftLine[]
  notes: string
  evidenceCount: number
  blockers: SubmitBlocker[]
}) {
  return (
    <section className="grid min-w-0 max-w-full gap-3 overflow-hidden rounded-2xl bg-card p-3 ring-1 ring-border sm:p-4">
      <h2 className="text-sm font-semibold">Review before submit</h2>
      <dl className="grid min-w-0 gap-2 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-muted-foreground">Scenario</dt>
          <dd className="break-words">
            {scenario ? formatDamageScenario(scenario) : "—"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">Source</dt>
          <dd className="break-words">{sourceLabel || "—"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">Lines</dt>
          <dd>{lines.length}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">Total cases and pieces</dt>
          <dd className="break-words">
            {formatCasesAndPieces(totalDraftCases(lines))}
          </dd>
        </div>
        <div className="min-w-0 sm:col-span-2">
          <dt className="text-muted-foreground">Finalized evidence</dt>
          <dd>{evidenceCount}</dd>
        </div>
      </dl>
      {notes ? <p className="text-sm break-words">{notes}</p> : null}
      <ul className="grid min-w-0 gap-1 text-sm">
        {lines.map((line) => (
          <li key={line.key} className="min-w-0 break-words">
            {line.product_sku || "Product"}
            {line.crate_code ? ` · ${line.crate_code}` : ""}
            {line.lot_id ? ` · lot ${line.lot_id.slice(0, 8)}` : ""} ·{" "}
            {formatCasesAndPieces(parseCartonQuantity(line.quantity_cases) ?? 0)}
            {line.damage_reason ? ` · ${line.damage_reason}` : ""}
          </li>
        ))}
      </ul>
      {blockers.length > 0 ? (
        <ul className="grid min-w-0 gap-1 text-sm text-destructive" role="list">
          {blockers.map((blocker) => (
            <li
              key={`${blocker.code}-${blocker.message}`}
              className="min-w-0 break-words"
            >
              {blocker.message}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm break-words text-muted-foreground">
          Ready to submit through the trusted damage report RPC.
        </p>
      )}
    </section>
  )
}
