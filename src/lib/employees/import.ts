/**
 * Client-side Excel/CSV preview for HR employee import.
 * Never auto-commits — operator must confirm after reviewing proposed codes.
 */

import * as XLSX from "xlsx"
import { normalizeDesignation } from "@/lib/employees/rules"

export type EmployeeImportRawRow = {
  rowNumber: number
  employee_code: string
  full_name: string
  designation_raw: string
  department: string
  employment_type: string
  phone: string
  email: string
}

/** Operator-facing decision for each preview row (never auto-imported). */
export type EmployeeImportAction =
  | "create"
  | "skip_existing"
  | "needs_review"
  | "invalid"

export type EmployeeImportPreviewRow = EmployeeImportRawRow & {
  designation: string
  designation_source: string | null
  /** Stable code that will be sent on commit (workbook or proposed EMP-####). */
  proposed_employee_code: string
  errors: string[]
  duplicateCode: boolean
  duplicateName: boolean
  importAction: EmployeeImportAction
}

export type EmployeeImportPreview = {
  fileName: string
  rows: EmployeeImportPreviewRow[]
  validCount: number
  errorCount: number
  duplicateCount: number
  createCount: number
  skipCount: number
  needsReviewCount: number
  invalidCount: number
  readyToImportCount: number
}

const HEADER_ALIASES: Record<string, keyof Omit<EmployeeImportRawRow, "rowNumber">> = {
  employee_code: "employee_code",
  employeecode: "employee_code",
  code: "employee_code",
  emp_code: "employee_code",
  full_name: "full_name",
  fullname: "full_name",
  name: "full_name",
  employee_name: "full_name",
  designation: "designation_raw",
  role: "designation_raw",
  job_title: "designation_raw",
  department: "department",
  dept: "department",
  employment_type: "employment_type",
  type: "employment_type",
  phone: "phone",
  mobile: "phone",
  email: "email",
}

function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
}

function cellText(value: unknown): string {
  if (value == null) return ""
  return String(value).trim()
}

/**
 * Infer designation column when the sheet only labels NAME (common payroll exports:
 * serial | NAME | unlabeled designation).
 */
function inferDesignationColumn(
  matrix: unknown[][],
  columnMap: Map<number, keyof Omit<EmployeeImportRawRow, "rowNumber">>,
): number | null {
  const mappedFields = new Set(columnMap.values())
  if (mappedFields.has("designation_raw")) return null
  if (!mappedFields.has("full_name")) return null

  const header = matrix[0] ?? []
  const nameCol = [...columnMap.entries()].find(([, field]) => field === "full_name")?.[0]
  if (nameCol == null) return null

  for (let col = 0; col < header.length; col += 1) {
    if (columnMap.has(col)) continue
    // Prefer the first unlabeled column after the name that has text in data rows.
    if (col <= nameCol) continue
    let filled = 0
    for (let r = 1; r < matrix.length; r += 1) {
      if (cellText((matrix[r] ?? [])[col]) !== "") filled += 1
    }
    if (filled > 0) return col
  }
  return null
}

/** Parse first sheet of .xlsx / .xls / .csv into raw row objects. */
export function parseEmployeeWorkbook(
  buffer: ArrayBuffer,
  fileName: string,
): EmployeeImportRawRow[] {
  const workbook = XLSX.read(new Uint8Array(buffer), { type: "array" })
  const sheetName = workbook.SheetNames[0]
  if (!sheetName) return []
  const sheet = workbook.Sheets[sheetName]
  if (!sheet) return []

  const matrix = XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, {
    header: 1,
    defval: "",
    raw: false,
  }) as unknown as unknown[][]

  if (matrix.length === 0) return []

  const headerRow = matrix[0] ?? []
  const columnMap = new Map<number, keyof Omit<EmployeeImportRawRow, "rowNumber">>()
  headerRow.forEach((cell, index) => {
    const alias = HEADER_ALIASES[normalizeHeader(cell)]
    if (alias) columnMap.set(index, alias)
  })

  const inferredDesignationCol = inferDesignationColumn(matrix, columnMap)
  if (inferredDesignationCol != null) {
    columnMap.set(inferredDesignationCol, "designation_raw")
  }

  const rows: EmployeeImportRawRow[] = []
  for (let i = 1; i < matrix.length; i += 1) {
    const line = matrix[i] ?? []
    const empty = line.every((cell) => cellText(cell) === "")
    if (empty) continue

    const raw: EmployeeImportRawRow = {
      rowNumber: i + 1,
      employee_code: "",
      full_name: "",
      designation_raw: "",
      department: "",
      employment_type: "",
      phone: "",
      email: "",
    }
    columnMap.forEach((field, index) => {
      raw[field] = cellText(line[index])
    })
    // Fallback: if headers missing entirely, treat A=name B=designation C=code
    if (columnMap.size === 0) {
      raw.full_name = cellText(line[0])
      raw.designation_raw = cellText(line[1])
      raw.employee_code = cellText(line[2])
    }
    rows.push(raw)
  }

  void fileName
  return rows
}

/** Next EMP-#### after the highest existing EMP-n code (case-insensitive). */
export function nextEmployeeCodeSequence(
  existingCodes: Iterable<string>,
  startAt = 1,
): number {
  let max = startAt - 1
  for (const raw of existingCodes) {
    const match = /^emp-(\d+)$/i.exec(raw.trim())
    if (!match) continue
    max = Math.max(max, Number(match[1]))
  }
  return max + 1
}

export function formatEmployeeCode(sequence: number): string {
  return `EMP-${String(sequence).padStart(4, "0")}`
}

/**
 * Build a preview with designation mapping, proposed EMP codes, validation,
 * and Create / Skip / Needs review / Invalid actions.
 */
export function buildEmployeeImportPreview(
  fileName: string,
  rawRows: EmployeeImportRawRow[],
  existingCodes: Iterable<string> = [],
  existingNames: Iterable<string> = [],
): EmployeeImportPreview {
  const codeSeen = new Map<string, number>()
  const nameSeen = new Map<string, number>()
  const existingCodeSet = new Set(
    [...existingCodes].map((c) => c.trim().toLowerCase()).filter(Boolean),
  )
  const existingNameSet = new Set(
    [...existingNames].map((n) => n.trim().toLowerCase()).filter(Boolean),
  )

  let nextSeq = nextEmployeeCodeSequence(existingCodes)

  const rows: EmployeeImportPreviewRow[] = rawRows.map((raw) => {
    const { designation, designationSource } = normalizeDesignation(raw.designation_raw)
    const errors: string[] = []
    if (!raw.full_name.trim()) errors.push("Name is required")
    if (!designation) errors.push("Designation is required")

    const workbookCode = raw.employee_code.trim()
    let proposed = workbookCode
    if (!proposed) {
      // Propose EMP-#### only when the workbook left code blank.
      proposed = formatEmployeeCode(nextSeq)
      nextSeq += 1
    }

    const codeKey = proposed.toLowerCase()
    const nameKey = raw.full_name.trim().toLowerCase()
    let duplicateCode = false
    let duplicateName = false
    let matchesExisting = false

    if (codeKey) {
      if (existingCodeSet.has(codeKey)) {
        duplicateCode = true
        matchesExisting = true
        errors.push("Employee code already exists in directory")
      } else if (codeSeen.has(codeKey)) {
        duplicateCode = true
        errors.push("Duplicate employee code in file")
      }
      codeSeen.set(codeKey, raw.rowNumber)
    }
    if (nameKey) {
      if (existingNameSet.has(nameKey)) {
        duplicateName = true
        matchesExisting = true
        errors.push("Name already exists in directory")
      } else if (nameSeen.has(nameKey)) {
        duplicateName = true
        errors.push("Duplicate name in file")
      }
      nameSeen.set(nameKey, raw.rowNumber)
    }

    let importAction: EmployeeImportAction = "create"
    if (!raw.full_name.trim() || !designation) {
      importAction = "invalid"
    } else if (matchesExisting) {
      importAction = "skip_existing"
    } else if (duplicateCode || duplicateName) {
      importAction = "needs_review"
    } else if (errors.length > 0) {
      importAction = "invalid"
    }

    return {
      ...raw,
      employee_code: workbookCode,
      proposed_employee_code: proposed,
      designation,
      designation_source: designationSource,
      errors,
      duplicateCode,
      duplicateName,
      importAction,
    }
  })

  const createCount = rows.filter((r) => r.importAction === "create").length
  const skipCount = rows.filter((r) => r.importAction === "skip_existing").length
  const needsReviewCount = rows.filter((r) => r.importAction === "needs_review").length
  const invalidCount = rows.filter((r) => r.importAction === "invalid").length
  const errorCount = rows.filter((r) => r.errors.length > 0).length
  const duplicateCount = rows.filter((r) => r.duplicateCode || r.duplicateName).length

  return {
    fileName,
    rows,
    validCount: createCount,
    errorCount,
    duplicateCount,
    createCount,
    skipCount,
    needsReviewCount,
    invalidCount,
    readyToImportCount: createCount,
  }
}

/** Payload shape accepted by import_employees_batch (Create rows only). */
export function previewRowsToBatchPayload(rows: EmployeeImportPreviewRow[]) {
  return rows
    .filter((row) => row.importAction === "create")
    .map((row) => ({
      employee_code: row.proposed_employee_code,
      full_name: row.full_name,
      designation: row.designation,
      designation_source: row.designation_source,
      // Absent workbook fields stay unset; RPC defaults employment_type to permanent.
      department: row.department || undefined,
      employment_type: row.employment_type || undefined,
      phone: row.phone || undefined,
      email: row.email || undefined,
    }))
}
