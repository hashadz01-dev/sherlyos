/**
 * Read purchase-order text from a file without a paid model.
 * PDFs use the text layer. Spreadsheets and Word files are turned into lines.
 * Photos are left for the browser OCR step, because Edge Functions cannot run that reader reliably.
 */
import { extractText, getDocumentProxy } from "npm:unpdf"
import { unzipSync, strFromU8 } from "npm:fflate"
import * as XLSX from "npm:xlsx"

function decodeText(bytes: Uint8Array) {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes)
}

async function readPdf(bytes: Uint8Array) {
  const pdf = await getDocumentProxy(bytes)
  try {
    const extracted = await extractText(pdf, { mergePages: true })
    return extracted.text.trim()
  } finally {
    await pdf.loadingTask.destroy()
  }
}

function readSheet(bytes: Uint8Array) {
  const workbook = XLSX.read(bytes, { type: "array" })
  return workbook.SheetNames.map((name) => XLSX.utils.sheet_to_csv(workbook.Sheets[name] ?? {})).join("\n")
}

function readDocx(bytes: Uint8Array) {
  const files = unzipSync(bytes)
  const xml = files["word/document.xml"]
  if (!xml) return ""
  return strFromU8(xml)
    .replace(/<w:tab\b[^/]*\/>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim()
}

/** True when the browser must OCR the file. */
export function needsPhotoOcr(mimeType: string) {
  return mimeType.startsWith("image/")
}

/** Extract text from a PDF, spreadsheet, Word file, or plain document. */
export async function readPurchaseOrderDocument(mimeType: string, filename: string, bytes: Uint8Array) {
  const lower = filename.toLowerCase()
  if (mimeType === "application/pdf" || lower.endsWith(".pdf")) return readPdf(bytes)
  if (
    mimeType.includes("spreadsheet") ||
    mimeType.includes("excel") ||
    lower.endsWith(".xlsx") ||
    lower.endsWith(".xls") ||
    lower.endsWith(".csv")
  ) {
    return lower.endsWith(".csv") || mimeType === "text/csv" ? decodeText(bytes) : readSheet(bytes)
  }
  if (lower.endsWith(".docx") || mimeType.includes("wordprocessingml")) return readDocx(bytes)
  if (mimeType.startsWith("text/") || lower.endsWith(".txt")) return decodeText(bytes)
  return ""
}
