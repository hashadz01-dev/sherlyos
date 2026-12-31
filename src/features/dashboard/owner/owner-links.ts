/** Screens the Overview may open, and the permission that guards each route. */

export function ownerLinkAllowed(
  href: string,
  can: (permission: string) => boolean,
): boolean {
  const path = href.split("?")[0] ?? href
  if (path === "/collections") return can("collections.read") || can("collections.record")
  if (path === "/inventory" || path === "/inventory/lots") return can("stock.read")
  if (path === "/orders") {
    return can("orders.capture") || can("orders.verify") || can("operations.monitor")
  }
  if (path === "/orders/verification") return can("orders.verify")
  if (path === "/dispatch") {
    return (
      can("dispatch.view") ||
      can("dispatch.confirm") ||
      can("deliveries.assign") ||
      can("operations.monitor")
    )
  }
  if (path === "/delivery-runs") {
    return (
      can("deliveries.execute") ||
      can("deliveries.assign") ||
      can("deliveries.return_view") ||
      can("dispatch.view") ||
      can("operations.monitor")
    )
  }
  if (path === "/picking/exceptions") return can("picking.manage") || can("picking.allocate")
  if (path === "/damage" || path === "/damage/verification") {
    return can("damage.read") || can("damage.inbound.verify") || can("operations.monitor")
  }
  if (path === "/receiving") {
    return can("receiving.execute") || can("receiving.verify") || can("operations.monitor")
  }
  if (path === "/purchasing/petty-cash") {
    return (
      can("purchasing.pettycash.request") ||
      can("purchasing.pettycash.manage") ||
      can("purchasing.pettycash.review")
    )
  }
  if (path === "/purchasing/approvals") return can("purchasing.approve")
  if (path === "/commission-batta") {
    return can("commission_batta.read") || can("commission_batta.manage")
  }
  if (path === "/payroll") return can("payroll.access")
  if (path === "/alm") return can("attendance.read")
  if (path === "/alm/leave") return can("leave.apply") || can("leave.approve")
  if (path === "/alm/attendance-verification") return can("attendance.verify")
  if (path === "/masters/products") return can("products.read")
  if (path === "/masters/prices") {
    return can("products.price.read") || can("products.price.manage")
  }
  if (path === "/stock-verification") {
    return can("stock.verify") || can("stock.count_assist") || can("operations.monitor")
  }
  return false
}
