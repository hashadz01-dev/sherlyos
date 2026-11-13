import { Label } from "@/components/ui/label"
import {
  damageScenarioDescriptions,
  formatClientDamageCategory,
  formatDamageScenario,
} from "@/features/damage/utils/labels"
import { damageScenarios, type DamageScenario } from "@/lib/damage/rules"

export function DamageScenarioPicker({
  value,
  allowed,
  disabled,
  onChange,
}: {
  value: DamageScenario | ""
  allowed: DamageScenario[]
  disabled?: boolean
  onChange: (scenario: DamageScenario) => void
}) {
  return (
    <fieldset className="grid min-w-0 max-w-full gap-3">
      <legend className="text-sm font-semibold">Scenario</legend>
      <div className="grid min-w-0 gap-2 md:grid-cols-2">
        {damageScenarios.map((scenario) => {
          const enabled = allowed.includes(scenario)
          return (
            <label
              key={scenario}
              className={`min-w-0 max-w-full overflow-hidden rounded-2xl p-3 ring-1 ${
                value === scenario ? "ring-foreground" : "ring-border"
              } ${enabled ? "bg-card" : "bg-muted/40 text-muted-foreground"}`}
            >
              <span className="flex min-w-0 items-start gap-2">
                <input
                  type="radio"
                  name="damage-scenario"
                  className="mt-1 shrink-0"
                  value={scenario}
                  checked={value === scenario}
                  disabled={disabled || !enabled}
                  onChange={() => onChange(scenario)}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium break-words">
                    {formatDamageScenario(scenario)}
                  </span>
                  <span className="mt-1 block text-xs font-medium break-words text-muted-foreground">
                    {formatClientDamageCategory(scenario)}
                  </span>
                  <span className="mt-1 block text-xs break-words text-muted-foreground">
                    {damageScenarioDescriptions[scenario]}
                  </span>
                  {!enabled ? (
                    <span className="mt-1 block text-xs">
                      Not permitted for this account.
                    </span>
                  ) : null}
                </span>
              </span>
            </label>
          )
        })}
      </div>
      <Label className="sr-only" htmlFor="damage-scenario">
        Damage scenario
      </Label>
    </fieldset>
  )
}
