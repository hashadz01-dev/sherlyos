/**
 * Read a purchase-order photo in the browser with Tesseract.
 * This runs on the user's machine. It does not call a billed vision API.
 * tesseract.js is CommonJS, so the browser build only has a default export.
 */

const ORIENTATIONS = [0, 270, 90, 180] as const

/** Score OCR text so a sideways WhatsApp photo loses to the upright page. */
function scoreText(text: string) {
  const lower = text.toLowerCase()
  let score = 0
  for (const word of ["purchase", "order", "total", "gstin", "delivery", "quantity", "number"]) {
    if (lower.includes(word)) score += 40
  }
  const words = text.match(/[A-Za-z]{4,}/g)?.length ?? 0
  const letters = text.match(/[A-Za-z]/g)?.length ?? 0
  return score + words * 3 + Math.min(letters, 900) / 30
}

/** Draw the photo upright and large enough for the small print on a PO table. */
function drawPhoto(bitmap: ImageBitmap, degrees: number) {
  const swap = degrees % 180 !== 0
  const scale = Math.max(bitmap.width, bitmap.height) < 1800 ? 2 : 1
  const canvas = document.createElement("canvas")
  canvas.width = Math.round((swap ? bitmap.height : bitmap.width) * scale)
  canvas.height = Math.round((swap ? bitmap.width : bitmap.height) * scale)
  const context = canvas.getContext("2d")
  if (!context) return canvas
  context.fillStyle = "#fff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.translate(canvas.width / 2, canvas.height / 2)
  context.rotate((degrees * Math.PI) / 180)
  context.scale(scale, scale)
  context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
  return canvas
}

/** OCR one JPEG, PNG, or WebP and return the recognized text. */
export async function readPurchaseOrderImage(image: Blob) {
  // Load OCR only when a photo is read, so the inbox itself still opens.
  const Tesseract = (await import("tesseract.js")).default
  const worker = await Tesseract.createWorker("eng")
  const bitmap = await createImageBitmap(image)
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK,
      preserve_interword_spaces: "1",
      user_defined_dpi: "200",
    })
    let best = ""
    let bestScore = -1
    for (const degrees of ORIENTATIONS) {
      const canvas = drawPhoto(bitmap, degrees)
      const result = await worker.recognize(canvas)
      const text = result.data.text.trim()
      const score = scoreText(text)
      if (score > bestScore) {
        best = text
        bestScore = score
      }
      // An upright purchase order already names the order. Further turns are wasted work.
      if (score >= 180 && /\bpurchase\b/i.test(text) && /\border\b/i.test(text)) break
    }
    return best
  } finally {
    bitmap.close()
    await worker.terminate()
  }
}
