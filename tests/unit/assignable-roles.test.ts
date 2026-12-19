import { describe, expect, it } from "vitest"
import { assignableRoleOptions } from "@/lib/access/assignable-roles"

describe("assignable role options", () => {
  it("hides Damage Verifier, Statutory verifier, Leave field approver, Godown Manager, and Employee from role pickers", () => {
    const options = assignableRoleOptions([
      { code: "accounts", name: "Accounts" },
      { code: "admin", name: "Admin" },
      { code: "damage_verifier", name: "Damage Verifier" },
      { code: "driver", name: "Driver" },
      { code: "employee", name: "Employee" },
      { code: "godown_manager", name: "Godown Manager" },
      { code: "helper", name: "Helper" },
      { code: "leave_field_approver", name: "Leave field approver" },
      { code: "salesperson", name: "Salesperson" },
      { code: "statutory_verifier", name: "Statutory verifier" },
      { code: "store_keeper", name: "Store Keeper" },
    ])

    expect(options.map((role) => role.name)).toEqual([
      "Accounts",
      "Admin",
      "Driver",
      "Helper",
      "Salesperson",
      "Store Keeper",
    ])
  })
})
