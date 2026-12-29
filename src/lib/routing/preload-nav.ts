/**
 * Warm sidebar route chunks before the click lands.
 * Each path matches a navigationItems.to entry and the same import used in lazy-pages.
 * Vite dedupes these with the React.lazy factories, so a hover loads the chunk once.
 */

type Loader = () => Promise<unknown>

/** Sidebar destinations only. Detail URLs are not listed. */
const navLoaders: Record<string, Loader> = {
  "/": () => import("@/pages/dashboard/DashboardPage"),
  "/emails": () => import("@/features/emails/EmailInboxPage"),
  "/po-intake": () => import("@/features/po-intake/PoQueuePage"),
  "/orders": () => import("@/features/orders/OrdersPage"),
  "/orders/verification": () => import("@/features/orders/OrdersPage"),
  "/collections": () => import("@/features/collections/CollectionsPage"),
  "/dispatch": () => import("@/features/dispatch/DispatchPage"),
  "/delivery-runs": () => import("@/features/dispatch/DeliveryRunsPage"),
  "/invoices": () => import("@/features/invoices/InvoicesPage"),
  "/credit-adjustments": () => import("@/features/invoices/CreditAdjustmentsPage"),
  "/debit-notes": () => import("@/features/invoices/DebitNotesPage"),
  "/deliveries": () => import("@/features/delivery-notes/DeliveriesPage"),
  "/delivery-plan": () => import("@/features/delivery-schedule/DeliverySchedulePage"),
  "/damage": () => import("@/features/damage/DamagePage"),
  "/receiving": () => import("@/features/receiving/ReceivingPage"),
  "/stock-verification": () => import("@/features/stock-verification/StockVerificationPage"),
  "/stock-adjustments": () => import("@/features/stock-adjustments/AdjustmentsPage"),
  "/refill": () => import("@/features/refill/RefillPage"),
  "/purchasing": () => import("@/features/purchasing/PurchasingOverviewPage"),
  "/purchasing/tickets": () => import("@/features/purchasing/TicketsPage"),
  "/purchasing/approvals": () => import("@/features/purchasing/ApprovalsPage"),
  "/purchasing/petty-cash": () => import("@/features/purchasing/PettyCashPage"),
  "/inventory": () => import("@/features/inventory/InventoryPage"),
  "/inventory/lots": () => import("@/features/inventory/LotStockPage"),
  "/inventory/opening": () => import("@/features/inventory/OpeningStockPage"),
  "/inventory/transfers": () => import("@/features/inventory/TransfersPage"),
  "/inventory/history": () => import("@/features/inventory/HistoryPage"),
  "/masters": () => import("@/features/masters/MastersPage"),
  "/masters/products": () => import("@/features/masters/products/ProductsPage"),
  "/masters/categories": () => import("@/features/masters/categories/CategoriesPage"),
  "/masters/suppliers": () => import("@/features/masters/suppliers/SuppliersPage"),
  "/masters/shops": () => import("@/features/masters/shops/ShopsPage"),
  "/masters/routes": () => import("@/features/masters/routes/RoutesPage"),
  "/masters/locations": () => import("@/features/masters/locations/LocationsPage"),
  "/masters/prices": () => import("@/features/masters/prices/PricesPage"),
  "/masters/vehicles": () => import("@/features/masters/vehicles/VehiclesPage"),
  "/payroll": () => import("@/features/payroll/PayrollHomePage"),
  "/payroll/approval": () => import("@/features/payroll/PayrollApprovalPage"),
  "/payroll/runs": () => import("@/features/payroll/PayrollRunsPage"),
  "/payroll/employees": () => import("@/features/payroll/PayrollEmployeesPage"),
  "/payroll/queries": () => import("@/features/payroll/PayrollQueriesPage"),
  "/payroll/audit": () => import("@/features/payroll/PayrollAuditPage"),
  "/commission-batta": () => import("@/features/commission-batta/CommissionBattaPage"),
  "/commission-batta/config": () =>
    import("@/features/commission-batta/CommissionBattaConfigPage"),
  "/reports": () => import("@/features/reports/ReportsPage"),
  "/sales-intelligence": () => import("@/features/sales-intelligence/SalesIntelligencePage"),
  "/sales-commission": () => import("@/features/sales-commission/SalesCommissionPage"),
  "/settings": () => import("@/features/administration/SettingsPage"),
  "/guide": () => import("@/features/help/HelpManualPage"),
  "/help": () => import("@/features/helpdesk/HelpDeskPage"),
  "/statutory": () => import("@/features/administration/statutory/StatutoryConfigPage"),
  "/employees": () => import("@/features/administration/employees/EmployeesPage"),
  "/godowns": () => import("@/features/administration/godowns/GodownsPage"),
  "/audit": () => import("@/features/administration/audit/AuditPage"),
  "/users-roles": () => import("@/features/administration/users/UsersRolesPage"),
  "/alm": () => import("@/features/alm/AlmHubPage"),
  "/alm/punch-attendance": () => import("@/features/alm/PunchAttendancePage"),
  "/alm/daily-register": () => import("@/features/alm/DailyRegisterPage"),
  "/alm/profile": () => import("@/features/alm/MyProfilePage"),
  "/alm/leave": () => import("@/features/alm/LeaveApplicationsPage"),
  "/alm/leave-approvals": () => import("@/features/alm/LeaveApprovalsPage"),
  "/alm/leave-audit": () => import("@/features/alm/LeaveAuditPage"),
  "/alm/holidays": () => import("@/features/alm/HolidayCalendarPage"),
  "/alm/staff-calendar": () => import("@/features/alm/StaffCalendarPage"),
  "/alm/dash": () => import("@/features/alm/AlmDashPage"),
  "/alm/attendance-verification": () => import("@/features/alm/DeliveryAttendanceReviewPage"),
  "/alm/corrections": () => import("@/features/alm/AttendanceCorrectionsPage"),
  "/alm/config": () => import("@/features/alm/AlmAttendanceConfigPage"),
}

const warmed = new Set<string>()

/**
 * True when this sidebar path has a matching chunk loader.
 * Used by tests so a new nav item without a preload entry is caught.
 * @param to - navigationItems.to value
 * @returns Whether hover prefetch can warm this path
 */
export function hasNavPreload(to: string): boolean {
  return Object.prototype.hasOwnProperty.call(navLoaders, to)
}

/**
 * Starts loading the chunk for a sidebar path. Safe to call many times; only the
 * first call for each path hits the network.
 * @param to - navigationItems.to value
 */
export function preloadNavRoute(to: string): void {
  if (warmed.has(to)) return
  const loader = navLoaders[to]
  if (!loader) return
  warmed.add(to)
  void loader()
}

/**
 * Prefetch a list of sidebar paths during idle time so open-section clicks feel instant.
 * @param paths - Paths to warm, usually the items in the open sidebar group
 */
export function preloadNavRoutesIdle(paths: string[]): void {
  const pending = paths.filter((path) => !warmed.has(path) && navLoaders[path])
  if (pending.length === 0) return

  const run = () => {
    for (const path of pending) {
      preloadNavRoute(path)
    }
  }

  // Prefer idle so the current page paint is not competing for the main thread
  const idle = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
    }
  ).requestIdleCallback
  if (typeof idle === "function") {
    idle(run, { timeout: 1500 })
  } else {
    globalThis.setTimeout(run, 200)
  }
}
