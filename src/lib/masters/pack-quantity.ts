/**
 * Stock is counted in carton cases. Loose units stay a separate piece count
 * and stay visible even when the leftover piece count is 0.
 */
export function formatCases(value: number | null | undefined) {
  const amount = Number(value ?? 0)
  if (!Number.isFinite(amount)) return "0 cases"
  return `${amount} ${amount === 1 ? "case" : "cases"}`
}

export function formatCasesAndPieces(
  cases: number | null | undefined,
  pieces: number | null | undefined = 0,
) {
  const caseAmount = Number(cases ?? 0)
  const pieceAmount = Number(pieces ?? 0)
  const safeCases = Number.isFinite(caseAmount) ? caseAmount : 0
  const safePieces = Number.isFinite(pieceAmount) ? pieceAmount : 0
  const pieceText = `${safePieces} ${safePieces === 1 ? "piece" : "pieces"}`
  // Product rows always name both units so a missing loose count still reads as 0 pieces.
  return `${formatCases(safeCases)} and ${pieceText}`
}

/** Godown and zone totals mix products, so those rows stay in cases. */
export function formatProductQuantity(
  cases: number | null | undefined,
  productId: string | null | undefined,
  pieces: number | null | undefined = 0,
) {
  if (!productId) return formatCases(cases)
  return formatCasesAndPieces(cases, pieces)
}
