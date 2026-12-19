import { describe, expect, it } from "vitest"
import {
  loginEmailForEmployee,
  roleCodeForDesignation,
  roleCodesForDesignation,
  starterPasswordFromName,
} from "@/lib/employees/login"

describe("starterPasswordFromName", () => {
  it("uses the first four letters of the name", () => {
    expect(starterPasswordFromName("Jeffin Pappachan")).toBe("jeff123#")
    expect(starterPasswordFromName("Liju. V. L.")).toBe("liju123#")
    expect(starterPasswordFromName("Jithin (N J JACOB)")).toBe("jith123#")
    expect(starterPasswordFromName("Jos sylesh")).toBe("joss123#")
  })
})

describe("loginEmailForEmployee", () => {
  it("keeps a stored email and otherwise uses the employee code", () => {
    expect(
      loginEmailForEmployee({
        email: "jeffinpappachan110@gmail.com",
        employeeCode: "EMP-0046",
      }),
    ).toBe("jeffinpappachan110@gmail.com")
    expect(
      loginEmailForEmployee({ email: null, employeeCode: "EMP-0001" }),
    ).toBe("emp-0001@sherlysgroup.com")
  })
})

describe("roleCodeForDesignation", () => {
  it("maps directory titles onto existing Auth roles", () => {
    expect(roleCodeForDesignation("Sales Executive")).toBe("salesperson")
    expect(roleCodeForDesignation("Store Keeper")).toBe("store_keeper")
    expect(roleCodeForDesignation("Godown Manager")).toBe("store_keeper")
    expect(roleCodeForDesignation("Driver")).toBe("driver")
    expect(roleCodeForDesignation("Accounts Assistant")).toBe("accounts")
    expect(roleCodeForDesignation("Assist. Manager")).toBe("office_manager")
    expect(roleCodeForDesignation("Helper")).toBe("helper")
    expect(roleCodeForDesignation("Office staff")).toBe("office_staff")
    expect(roleCodeForDesignation("Owner")).toBeNull()
    expect(roleCodesForDesignation("Driver")).toEqual(["driver"])
    expect(roleCodesForDesignation("Store Keeper")).toEqual(["store_keeper"])
    expect(roleCodesForDesignation("Helper")).toEqual(["helper"])
  })
})
