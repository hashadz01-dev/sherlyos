/**
 * Staff login helpers. Auth still lives in Supabase; these rules only decide
 * the starter email, password, and role for an active HR employee.
 */

/** Company domain already used by the Admin sign-in. */
export const EMPLOYEE_LOGIN_EMAIL_DOMAIN = "sherlysgroup.com"

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Designation → Auth role. Employee is not a login role.
 * Owner stays on the linked Admin login, which already covers leave apply.
 * Helper and Office staff are leave-only job roles named after the designation.
 */
const DESIGNATION_ROLE: Record<string, string> = {
  "sales executive": "salesperson",
  salesperson: "salesperson",
  "store keeper": "store_keeper",
  storekeeper: "store_keeper",
  driver: "driver",
  // Former godown-manager title now signs in as Store Keeper.
  "godown manager": "store_keeper",
  "senior accountant": "accounts",
  accountant: "accounts",
  "accounts assistant": "accounts",
  accounts: "accounts",
  "assist. manager": "office_manager",
  "assistant manager": "office_manager",
  "office manager": "office_manager",
  helper: "helper",
  "office staff": "office_staff",
}

export function roleCodeForDesignation(designation: string | null | undefined): string | null {
  const key = (designation ?? "").trim().toLowerCase().replace(/\s+/g, " ")
  return DESIGNATION_ROLE[key] ?? null
}

/**
 * Starter password: first four letters of the name, then 123#.
 * Punctuation and spaces are ignored, so "Jeffin Pappachan" → jeff123#.
 */
export function starterPasswordFromName(fullName: string): string {
  const letters = fullName.replace(/[^A-Za-z]/g, "").toLowerCase()
  const prefix = (letters + "staff").slice(0, 4)
  return `${prefix}123#`
}

export function isLoginEmail(value: string | null | undefined): boolean {
  return EMAIL_SHAPE.test((value ?? "").trim())
}

/**
 * Prefer the email saved on the employee. If none is stored, use the employee
 * code so every active person still has a unique sign-in address.
 */
export function loginEmailForEmployee(input: {
  email?: string | null
  employeeCode: string
}): string {
  const stored = (input.email ?? "").trim().toLowerCase()
  if (isLoginEmail(stored)) return stored
  const code = input.employeeCode.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")
  return `${code}@${EMPLOYEE_LOGIN_EMAIL_DOMAIN}`
}

/** One Auth role per designation. Leave apply lives on that role. */
export function roleCodesForDesignation(designation: string | null | undefined): string[] {
  const code = roleCodeForDesignation(designation)
  return code ? [code] : []
}
