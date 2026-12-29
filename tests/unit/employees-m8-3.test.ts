/**
 * M8.3 unit coverage: overnight shifts, code uniqueness, statutory stripping,
 * auth linkage uniqueness, designation normalize, import preview.
 */
import { describe, expect, it } from "vitest"
import employeesPage from "../../src/features/administration/employees/EmployeesPage.tsx?raw"
import employeeProfile from "../../src/features/administration/employees/EmployeeProfilePage.tsx?raw"
import deleteMigration from "../../supabase/migrations/20261219181000_delete_inactive_employee.sql?raw"
import deleteFix from "../../supabase/migrations/20261219182000_fix_delete_inactive_employee.sql?raw"
import {
  buildEmployeeImportPreview,
  previewRowsToBatchPayload,
  type EmployeeImportRawRow,
} from "@/lib/employees/import"
import {
  employeeInitials,
  isAuthUserLinkedElsewhere,
  isEmployeeCodeTaken,
  departmentForEmployee,
  isDeliveryAttendanceDesignation,
  normalizeDesignation,
  shiftDurationMinutes,
  stripStatutoryFromDirectoryRow,
  visibleEmployeeDepartment,
} from "@/lib/employees/rules"

describe("shiftDurationMinutes", () => {
  it("computes daytime span minus break", () => {
    expect(shiftDurationMinutes("09:00", "17:00", 60)).toEqual({
      minutes: 7 * 60,
      overnight: false,
    })
  })

  it("allows overnight when end is before start", () => {
    expect(shiftDurationMinutes("22:00", "06:00", 30)).toEqual({
      minutes: 8 * 60 - 30,
      overnight: true,
    })
  })

  it("never returns negative minutes", () => {
    expect(shiftDurationMinutes("09:00", "09:30", 120).minutes).toBe(0)
  })
})

describe("isEmployeeCodeTaken", () => {
  it("matches case-insensitively and skips the excepted code", () => {
    expect(isEmployeeCodeTaken("EMP-1", ["emp-1", "EMP-2"])).toBe(true)
    expect(isEmployeeCodeTaken("EMP-1", ["emp-1", "EMP-2"], "EMP-1")).toBe(false)
    expect(isEmployeeCodeTaken("  ", ["emp-1"])).toBe(false)
  })
})

describe("isAuthUserLinkedElsewhere", () => {
  const links = [
    { employeeId: "e1", authUserId: "u1" },
    { employeeId: "e2", authUserId: null },
  ]

  it("detects another employee owning the auth user", () => {
    expect(isAuthUserLinkedElsewhere("u1", links, "e2")).toBe(true)
    expect(isAuthUserLinkedElsewhere("u1", links, "e1")).toBe(false)
    expect(isAuthUserLinkedElsewhere(null, links)).toBe(false)
  })
})

describe("stripStatutoryFromDirectoryRow", () => {
  it("removes PAN/bank fields from a directory DTO", () => {
    const safe = stripStatutoryFromDirectoryRow({
      id: "1",
      full_name: "Ada",
      pan: "ABCDE1234F",
      uan: "100",
      epf_member_id: "epf",
      esic_number: "esi",
      bank_account_number: "123",
      bank_ifsc: "IFSC",
      bank_name: "Bank",
      designation: "Helper",
    })
    expect(safe).toEqual({
      id: "1",
      full_name: "Ada",
      designation: "Helper",
    })
    expect("pan" in safe).toBe(false)
  })
})

describe("departmentForEmployee", () => {
  it("puts immigrant staff in Un-registered (Immigrant)", () => {
    expect(
      departmentForEmployee({
        designation: "Helper",
        employmentType: "temporary",
        isImmigrantWorker: true,
      }),
    ).toBe("Un-registered (Immigrant)")
  })

  it("puts temporary native staff in Un-registered (Native)", () => {
    expect(
      departmentForEmployee({
        designation: "Helper",
        employmentType: "temporary",
        isImmigrantWorker: false,
      }),
    ).toBe("Un-registered (Native)")
  })

  it("maps permanent sales, godown, and office titles", () => {
    expect(departmentForEmployee({ designation: "Sales Executive" })).toBe("Sales")
    expect(departmentForEmployee({ designation: "Store Keeper" })).toBe("Godown")
    expect(departmentForEmployee({ designation: "Helper" })).toBe("Godown")
    expect(departmentForEmployee({ designation: "Driver" })).toBe("Godown")
    expect(departmentForEmployee({ designation: "Accounts Assistant" })).toBe("Office")
  })

  it("hides the Immigrant department label on the employee's own login", () => {
    expect(
      visibleEmployeeDepartment("Un-registered (Immigrant)", "user-1", "user-1"),
    ).toBe("Un-registered")
    expect(
      visibleEmployeeDepartment("Un-registered (Immigrant)", "admin-1", "user-1"),
    ).toBe("Un-registered (Immigrant)")
  })
})

describe("normalizeDesignation", () => {
  it("maps aliases and keeps source label", () => {
    expect(normalizeDesignation("store keeper")).toEqual({
      designation: "Store Keeper",
      designationSource: "store keeper",
    })
  })

  it("preserves unmapped workbook labels exactly", () => {
    expect(normalizeDesignation("Office staff")).toEqual({
      designation: "Office staff",
      designationSource: null,
    })
    expect(normalizeDesignation("Assist. Manager")).toEqual({
      designation: "Assist. Manager",
      designationSource: null,
    })
  })
})

describe("isDeliveryAttendanceDesignation", () => {
  it("matches Driver and Helper only", () => {
    expect(isDeliveryAttendanceDesignation("Driver")).toBe(true)
    expect(isDeliveryAttendanceDesignation("helper")).toBe(true)
    expect(isDeliveryAttendanceDesignation("Sales Executive")).toBe(false)
  })
})

describe("employeeInitials", () => {
  it("uses first and last name letters", () => {
    expect(employeeInitials("Ada Lovelace")).toBe("AL")
    expect(employeeInitials("Cher")).toBe("CH")
  })
})

describe("import preview", () => {
  const raw: EmployeeImportRawRow[] = [
    {
      rowNumber: 2,
      employee_code: "E1",
      full_name: "One",
      designation_raw: "Helper",
      employment_type: "",
      phone: "",
      email: "",
    },
    {
      rowNumber: 3,
      employee_code: "E1",
      full_name: "Two",
      designation_raw: "",
      employment_type: "",
      phone: "",
      email: "",
    },
  ]

  it("flags duplicate codes and missing designation", () => {
    const preview = buildEmployeeImportPreview("staff.xlsx", raw, ["EXISTING"], [])
    expect(preview.rows[0]?.errors).toEqual([])
    expect(preview.rows[0]?.importAction).toBe("create")
    expect(preview.rows[1]?.duplicateCode).toBe(true)
    expect(preview.rows[1]?.errors.some((e) => /designation/i.test(e))).toBe(true)
    expect(preview.rows[1]?.importAction).toBe("invalid")
    expect(preview.createCount).toBe(1)
    expect(preview.readyToImportCount).toBe(1)
  })

  it("builds batch payload from create rows only with proposed codes", () => {
    const preview = buildEmployeeImportPreview("staff.xlsx", raw)
    expect(previewRowsToBatchPayload(preview.rows)).toEqual([
      {
        employee_code: "E1",
        full_name: "One",
        designation: "Helper",
        designation_source: null,
        employment_type: undefined,
        phone: undefined,
        email: undefined,
      },
    ])
  })

  it("proposes EMP-#### when workbook code is blank", () => {
    const blankCode: EmployeeImportRawRow[] = [
      {
        rowNumber: 2,
        employee_code: "",
        full_name: "Ada",
        designation_raw: "Helper",
        employment_type: "",
        phone: "",
        email: "",
      },
    ]
    const preview = buildEmployeeImportPreview("staff.xlsx", blankCode, ["EMP-0003"])
    expect(preview.rows[0]?.proposed_employee_code).toBe("EMP-0004")
    expect(preview.rows[0]?.importAction).toBe("create")
  })
})

describe("inactive employee delete", () => {
  it("offers Delete only for inactive profiles", () => {
    expect(deleteMigration).toContain("status <> 'inactive'")
    expect(deleteFix).not.toContain("delete from public.attendance_daily_summary")
    expect(deleteFix).not.toContain("delete from public.attendance_device_user_daily")
    expect(employeesPage).toContain("Delete")
    expect(employeesPage).toContain('row.status !== "active"')
    expect(employeesPage).not.toContain("Import")
    expect(employeeProfile).toContain("Delete")
    expect(employeeProfile).toContain('employee.status !== "active"')
  })
})
