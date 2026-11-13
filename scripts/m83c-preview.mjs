/**
 * One-shot M8.3C preview builder — reads the owner workbook and writes JSON.
 * Does not touch Supabase.
 */
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"

const require = createRequire(import.meta.url)
const XLSX = require("xlsx")

// Load compiled-equivalent TS modules via Vite-less dynamic import of source
// through tsx is preferred; when run under node we reimplement with same rules.
const DESIGNATION_ALIASES = {
  helper: "Helper",
  "store keeper": "Store Keeper",
  storekeeper: "Store Keeper",
  "godown manager": "Godown Manager",
  driver: "Driver",
  salesperson: "Salesperson",
  "sales person": "Salesperson",
  packing: "Packing",
  packer: "Packing",
  admin: "Admin",
  accounts: "Accounts",
}

function normalizeDesignation(raw) {
  const source = String(raw ?? "").trim()
  if (!source) return { designation: "", designationSource: null }
  const key = source.toLowerCase().replace(/\s+/g, " ")
  const mapped = DESIGNATION_ALIASES[key]
  if (mapped) {
    return {
      designation: mapped,
      designationSource: source === mapped ? null : source,
    }
  }
  return { designation: source, designationSource: null }
}

function cellText(value) {
  if (value == null) return ""
  return String(value).trim()
}

function normalizeHeader(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
}

const HEADER_ALIASES = {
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

function parseWorkbook(filePath) {
  const buf = fs.readFileSync(filePath)
  const workbook = XLSX.read(buf, { type: "buffer" })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  const matrix = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
    raw: false,
  })
  const headerRow = matrix[0] ?? []
  const columnMap = new Map()
  headerRow.forEach((cell, index) => {
    const alias = HEADER_ALIASES[normalizeHeader(cell)]
    if (alias) columnMap.set(index, alias)
  })

  const mappedFields = new Set(columnMap.values())
  if (!mappedFields.has("designation_raw") && mappedFields.has("full_name")) {
    const nameCol = [...columnMap.entries()].find(([, f]) => f === "full_name")?.[0]
    for (let col = 0; col < headerRow.length; col += 1) {
      if (columnMap.has(col) || col <= nameCol) continue
      let filled = 0
      for (let r = 1; r < matrix.length; r += 1) {
        if (cellText((matrix[r] ?? [])[col]) !== "") filled += 1
      }
      if (filled > 0) {
        columnMap.set(col, "designation_raw")
        break
      }
    }
  }

  const rows = []
  for (let i = 1; i < matrix.length; i += 1) {
    const line = matrix[i] ?? []
    if (line.every((c) => cellText(c) === "")) continue
    const raw = {
      rowNumber: i + 1,
      employee_code: "",
      full_name: "",
      designation_raw: "",
      department: "",
      employment_type: "",
      phone: "",
      email: "",
    }
    for (const [index, field] of columnMap.entries()) {
      raw[field] = cellText(line[index])
    }
    rows.push(raw)
  }
  return rows
}

function formatEmployeeCode(seq) {
  return `EMP-${String(seq).padStart(4, "0")}`
}

function buildPreview(fileName, rawRows) {
  const codeSeen = new Map()
  const nameSeen = new Map()
  let nextSeq = 1
  const rows = rawRows.map((raw) => {
    const { designation, designationSource } = normalizeDesignation(raw.designation_raw)
    const errors = []
    if (!raw.full_name.trim()) errors.push("Name is required")
    if (!designation) errors.push("Designation is required")
    let proposed = raw.employee_code.trim()
    if (!proposed) {
      proposed = formatEmployeeCode(nextSeq)
      nextSeq += 1
    }
    const codeKey = proposed.toLowerCase()
    const nameKey = raw.full_name.trim().toLowerCase()
    let duplicateCode = false
    let duplicateName = false
    if (codeKey) {
      if (codeSeen.has(codeKey)) {
        duplicateCode = true
        errors.push("Duplicate employee code in file")
      }
      codeSeen.set(codeKey, raw.rowNumber)
    }
    if (nameKey) {
      if (nameSeen.has(nameKey)) {
        duplicateName = true
        errors.push("Duplicate name in file")
      }
      nameSeen.set(nameKey, raw.rowNumber)
    }
    let importAction = "create"
    if (!raw.full_name.trim() || !designation) importAction = "invalid"
    else if (duplicateCode || duplicateName) importAction = "needs_review"
    else if (errors.length) importAction = "invalid"
    return {
      sourceRow: raw.rowNumber,
      name: raw.full_name,
      designationRaw: raw.designation_raw,
      designation,
      designationSource,
      proposedCode: proposed,
      action: importAction,
      errors,
      duplicateName,
      duplicateCode,
    }
  })
  return {
    fileName,
    rows,
    createCount: rows.filter((r) => r.action === "create").length,
    skipCount: rows.filter((r) => r.action === "skip_existing").length,
    needsReviewCount: rows.filter((r) => r.action === "needs_review").length,
    invalidCount: rows.filter((r) => r.action === "invalid").length,
  }
}

const filePath = process.argv[2] || "C:/Users/Hash/Downloads/Employee list (1).xlsx"
const raw = parseWorkbook(filePath)
const preview = buildPreview(path.basename(filePath), raw)
const hist = {}
for (const r of preview.rows) {
  hist[r.designation] = (hist[r.designation] || 0) + 1
}
const out = {
  sourcePath: filePath,
  sourceSha256: "B4AE58252761327A064EC1672627C1D67A5DC38AE549139DDC4809E5FE2BD3C8",
  rawCount: raw.length,
  ...preview,
  readyToImportCount: preview.createCount,
  designationHistogram: Object.fromEntries(
    Object.entries(hist).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  ),
}
const outPath = path.resolve("docs/_m83c-preview-cache.json")
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(out, null, 2))
console.log(
  JSON.stringify(
    {
      rawCount: out.rawCount,
      createCount: out.createCount,
      skipCount: out.skipCount,
      needsReviewCount: out.needsReviewCount,
      invalidCount: out.invalidCount,
      designationHistogram: out.designationHistogram,
    },
    null,
    2,
  ),
)
void pathToFileURL
