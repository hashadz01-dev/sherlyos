/** Screens the Accounts Overview may open, and the permission that guards each route. */

export function accountsLinkAllowed(
  href: string,
  can: (permission: string) => boolean,
): boolean {
  const path = href.split("?")[0] ?? href
  if (path === "/collections" || path.startsWith("/collections/")) {
    return can("collections.read") || can("collections.record")
  }
  if (path === "/orders/verification") return can("orders.verify")
  if (path === "/invoices" || path.startsWith("/invoices/")) {
    return can("invoices.review") || can("invoices.issue")
  }
  if (path === "/damage/verification") {
    return can("damage.inbound.verify") || can("damage.read")
  }
  if (path === "/receiving") {
    return can("receiving.verify") || can("receiving.execute")
  }
  if (path === "/emails") return can("po_intake.review") || can("emails.inbox.read")
  if (path === "/alm/attendance-verification") return can("attendance.verify")
  if (path === "/masters/prices") {
    return can("products.price.read") || can("products.price.manage")
  }
  if (path === "/purchasing/petty-cash") {
    return (
      can("purchasing.pettycash.request") ||
      can("purchasing.pettycash.manage") ||
      can("purchasing.pettycash.review")
    )
  }
  if (path === "/purchasing/recurring") {
    return can("purchasing.recurring.read") || can("purchasing.recurring.manage")
  }
  if (path === "/payroll") return can("payroll.access")
  if (path === "/commission-batta") {
    return can("commission_batta.read") || can("commission_batta.manage")
  }
  if (path === "/inventory") return can("stock.read")
  return false
}
