import qrcode from "qrcode-generator"

/**
 * Dark modules of a QR code, as [column, row] cells on a size × size grid.
 * Low error correction keeps the long bank QR coarse enough to scan off paper.
 */
export function invoiceQrCells(text: string) {
  const qr = qrcode(0, "L")
  qr.addData(text, "Byte")
  qr.make()
  const size = qr.getModuleCount()
  const cells: [number, number][] = []
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (qr.isDark(row, column)) cells.push([column, row])
    }
  }
  return { size, cells }
}
