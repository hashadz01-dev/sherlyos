import { ReportSelect } from "@/features/reports/ReportControls"
import {
  partitionReportBranches,
  type ReportBranchOption,
} from "@/lib/branches/operational"
import { formatGodownLabel } from "@/lib/warehouse/labels"

/** Approved policy: reporting includes inactive godowns; operations do not. */
export function BranchFilterNote() {
  return (
    <p className="text-sm text-muted-foreground">
      Authorized totals for “All authorized godowns” include inactive godown stock.
      Use Inactive / Historical to name those sites. Inactive godowns cannot be
      selected for new operational transactions and are not reactivated here.
    </p>
  )
}

export function ReportBranchSelect({
  value,
  onChange,
  branches,
}: {
  value: string
  onChange: (value: string) => void
  branches: ReportBranchOption[]
}) {
  const { active, inactive } = partitionReportBranches(branches)
  return (
    <ReportSelect label="Godown" value={value} onChange={onChange}>
      <option value="">All authorized godowns</option>
      <optgroup label="Active operational godowns">
        {active.map((branch) => (
          <option key={branch.id} value={branch.id}>
            {formatGodownLabel({ code: branch.code, name: branch.name })}
          </option>
        ))}
      </optgroup>
      {inactive.length > 0 ? (
        <optgroup label="Inactive / Historical">
          {inactive.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {formatGodownLabel({ code: branch.code, name: branch.name })}{" "}
              (inactive)
            </option>
          ))}
        </optgroup>
      ) : null}
    </ReportSelect>
  )
}
