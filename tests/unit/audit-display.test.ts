import { describe, expect, it } from "vitest"
import {
  auditRowMatches,
  formatAuditAction,
  formatAuditMetadata,
  formatAuditRecord,
  shortAuditId,
} from "@/features/administration/audit/audit-display"

describe("audit display", () => {
  it("turns stored action codes into readable labels", () => {
    expect(formatAuditAction("assign_user_role")).toBe("Assign user role")
    expect(formatAuditAction("employee.create")).toBe("Employee create")
  })

  it("shortens long record ids and keeps the table name", () => {
    expect(shortAuditId("7eb35fd1-a1f2-4e2a-af1c-8856c2f1929a")).toBe("7eb35fd1…")
    expect(formatAuditRecord("user_roles", "7eb35fd1-a1f2-4e2a-af1c-8856c2f1929a")).toBe(
      "user roles · 7eb35fd1…",
    )
  })

  it("lists metadata as labeled facts instead of a JSON dump", () => {
    expect(formatAuditMetadata({ role: "accounts", employee_code: "EMP-0065" })).toEqual([
      { key: "role", label: "role", value: "accounts", title: "accounts" },
      { key: "employee_code", label: "employee code", value: "EMP-0065", title: "EMP-0065" },
    ])
  })

  it("shortens UUID details and drops empty keys", () => {
    expect(
      formatAuditMetadata({
        amount: 1000,
        shop_id: "c2117a00-36ac-40f0-8c07-e38415cdb9ba",
        refill_request_id: null,
      }),
    ).toEqual([
      { key: "amount", label: "amount", value: "1000", title: undefined },
      {
        key: "shop_id",
        label: "shop id",
        value: "c2117a00…",
        title: "c2117a00-36ac-40f0-8c07-e38415cdb9ba",
      },
    ])
  })

  it("previews human facts before internal ids", () => {
    expect(
      formatAuditMetadata({
        product_id: "ba96d333-ebdc-4445-87bb-65915d8f5ebb",
        dual_write: true,
        reference_number: "TR-20261222-000101",
        quantity: 9,
      }).map((fact) => fact.key),
    ).toEqual(["reference_number", "quantity", "dual_write", "product_id"])
  })

  it("matches a filter against the readable action and metadata", () => {
    const row = {
      action: "assign_user_role",
      entity_table: "user_roles",
      entity_id: "abc",
      metadata: { role: "accounts" },
    }
    expect(auditRowMatches(row, "assign user")).toBe(true)
    expect(auditRowMatches(row, "accounts")).toBe(true)
    expect(auditRowMatches(row, "godown")).toBe(false)
  })
})
