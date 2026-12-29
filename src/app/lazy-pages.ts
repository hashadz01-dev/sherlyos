import { lazy as reactLazy, type ComponentType } from "react"
import {
  isStaleChunkError,
  reloadOnceForStaleChunk,
} from "@/lib/routing/stale-chunk"

/**
 * Route-level splits so the login shell does not download every operations module.
 * If Netlify still has a previous hashed file cached, reload once instead of
 * leaving the React Router overlay on a missing chunk.
 */
// Match React.lazy: pages may declare their own props. ComponentType<unknown>
// rejects an optional prop such as NotFoundPage's signedOut.
function lazy<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
) {
  return reactLazy(() =>
    factory().catch((error: unknown) => {
      if (isStaleChunkError(error) && reloadOnceForStaleChunk()) {
        return new Promise<{ default: T }>(() => {})
      }
      throw error
    }),
  )
}

export const DashboardPage = lazy(() =>
  import("@/pages/dashboard/DashboardPage").then((m) => ({
    default: m.DashboardPage,
  })),
)
export const NotFoundPage = lazy(() =>
  import("@/pages/errors/NotFoundPage").then((m) => ({
    default: m.NotFoundPage,
  })),
)
export const HelpManualPage = lazy(() =>
  import("@/features/help/HelpManualPage").then((m) => ({
    default: m.HelpManualPage,
  })),
)
export const HelpDeskPage = lazy(() =>
  import("@/features/helpdesk/HelpDeskPage").then((m) => ({
    default: m.HelpDeskPage,
  })),
)
export const OrdersPage = lazy(() =>
  import("@/features/orders/OrdersPage").then((m) => ({
    default: m.OrdersPage,
  })),
)
export const CollectionsPage = lazy(() =>
  import("@/features/collections/CollectionsPage").then((m) => ({
    default: m.CollectionsPage,
  })),
)
export const CollectionShopPage = lazy(() =>
  import("@/features/collections/CollectionShopPage").then((m) => ({
    default: m.CollectionShopPage,
  })),
)
export const OrderVerificationPage = lazy(() =>
  import("@/features/orders/OrdersPage").then((m) => ({
    default: m.OrderVerificationPage,
  })),
)
export const NewOrderPage = lazy(() =>
  import("@/features/orders/OrderEditorPage").then((m) => ({
    default: m.NewOrderPage,
  })),
)
export const EditOrderPage = lazy(() =>
  import("@/features/orders/OrderEditorPage").then((m) => ({
    default: m.EditOrderPage,
  })),
)
export const OrderDetailPage = lazy(() =>
  import("@/features/orders/OrderDetailPage").then((m) => ({
    default: m.OrderDetailPage,
  })),
)
export const OrderVerificationDetailPage = lazy(() =>
  import("@/features/orders/OrderDetailPage").then((m) => ({
    default: m.OrderVerificationDetailPage,
  })),
)
export const PickingPage = lazy(() =>
  import("@/features/picking/PickingPage").then((m) => ({
    default: m.PickingPage,
  })),
)
export const PickingExceptionsPage = lazy(() =>
  import("@/features/picking/PickingExceptionsPage").then((m) => ({
    default: m.PickingExceptionsPage,
  })),
)
export const PickingAllocatePage = lazy(() =>
  import("@/features/picking/PickingAllocatePage").then((m) => ({
    default: m.PickingAllocatePage,
  })),
)
export const PickingDetailPage = lazy(() =>
  import("@/features/picking/PickingDetailPage").then((m) => ({
    default: m.PickingDetailPage,
  })),
)
export const DispatchPage = lazy(() =>
  import("@/features/dispatch/DispatchPage").then((m) => ({
    default: m.DispatchPage,
  })),
)
export const DispatchPreparePage = lazy(() =>
  import("@/features/dispatch/DispatchPreparePage").then((m) => ({
    default: m.DispatchPreparePage,
  })),
)
export const DispatchDetailPage = lazy(() =>
  import("@/features/dispatch/DispatchDetailPage").then((m) => ({
    default: m.DispatchDetailPage,
  })),
)
export const DeliveryRunsPage = lazy(() =>
  import("@/features/dispatch/DeliveryRunsPage").then((m) => ({
    default: m.DeliveryRunsPage,
  })),
)
export const DeliverySchedulePage = lazy(() =>
  import("@/features/delivery-schedule/DeliverySchedulePage").then((m) => ({
    default: m.DeliverySchedulePage,
  })),
)
export const DeliveryRunDetailPage = lazy(() =>
  import("@/features/delivery-schedule/DeliveryRunDetailPage").then((m) => ({
    default: m.DeliveryRunDetailPage,
  })),
)
export const DeliveriesPage = lazy(() =>
  import("@/features/delivery-notes/DeliveriesPage").then((m) => ({
    default: m.DeliveriesPage,
  })),
)
export const NewDeliveryNotePage = lazy(() =>
  import("@/features/delivery-notes/NewDeliveryNotePage").then((m) => ({
    default: m.NewDeliveryNotePage,
  })),
)
export const DeliveryNotePrintPage = lazy(() =>
  import("@/features/delivery-notes/DeliveryNotePrintPage").then((m) => ({
    default: m.DeliveryNotePrintPage,
  })),
)
export const DeliveryDaySheetPage = lazy(() =>
  import("@/features/delivery-notes/DeliveryDaySheetPage").then((m) => ({
    default: m.DeliveryDaySheetPage,
  })),
)
export const InvoiceDaySheetPage = lazy(() =>
  import("@/features/invoices/InvoiceDaySheetPage").then((m) => ({
    default: m.InvoiceDaySheetPage,
  })),
)
export const DeliveryNoteDetailPage = lazy(() =>
  import("@/features/delivery-notes/DeliveryNoteDetailPage").then((m) => ({
    default: m.DeliveryNoteDetailPage,
  })),
)
export const DamagePage = lazy(() =>
  import("@/features/damage/DamagePage").then((m) => ({
    default: m.DamagePage,
  })),
)
export const DamageReportsPage = lazy(() =>
  import("@/features/damage/DamageReportsPage").then((m) => ({
    default: m.DamageReportsPage,
  })),
)
export const DamageQuarantinePage = lazy(() =>
  import("@/features/damage/DamageQuarantinePage").then((m) => ({
    default: m.DamageQuarantinePage,
  })),
)
export const DamageVerificationPage = lazy(() =>
  import("@/features/damage/DamageVerificationPage").then((m) => ({
    default: m.DamageVerificationPage,
  })),
)
export const DamageExceptionalApprovalsPage = lazy(() =>
  import("@/features/damage/DamageExceptionalApprovalsPage").then((m) => ({
    default: m.DamageExceptionalApprovalsPage,
  })),
)
export const DamageReportDetailPage = lazy(() =>
  import("@/features/damage/DamageReportDetailPage").then((m) => ({
    default: m.DamageReportDetailPage,
  })),
)
export const NewDamageReportPage = lazy(() =>
  import("@/features/damage/DamageReportEditorPage").then((m) => ({
    default: m.NewDamageReportPage,
  })),
)
export const EditDamageReportPage = lazy(() =>
  import("@/features/damage/DamageReportEditorPage").then((m) => ({
    default: m.EditDamageReportPage,
  })),
)
export const ReceivingPage = lazy(() =>
  import("@/features/receiving/ReceivingPage").then((m) => ({
    default: m.ReceivingPage,
  })),
)
export const ReceiptEditorPage = lazy(() =>
  import("@/features/receiving/ReceiptEditorPage").then((m) => ({
    default: m.ReceiptEditorPage,
  })),
)
export const ReceiptDetailPage = lazy(() =>
  import("@/features/receiving/ReceiptDetailPage").then((m) => ({
    default: m.ReceiptDetailPage,
  })),
)
export const StockVerificationPage = lazy(() =>
  import("@/features/stock-verification/StockVerificationPage").then((m) => ({
    default: m.StockVerificationPage,
  })),
)
export const StartVerificationPage = lazy(() =>
  import("@/features/stock-verification/StartVerificationPage").then((m) => ({
    default: m.StartVerificationPage,
  })),
)
export const VerificationDetailPage = lazy(() =>
  import("@/features/stock-verification/VerificationDetailPage").then((m) => ({
    default: m.VerificationDetailPage,
  })),
)
export const LotReconciliationPage = lazy(() =>
  import("@/features/stock-lot-reconciliation/LotReconciliationPage").then(
    (m) => ({
      default: m.LotReconciliationPage,
    }),
  ),
)
export const NewLotReconciliationPage = lazy(() =>
  import("@/features/stock-lot-reconciliation/NewLotReconciliationPage").then(
    (m) => ({
      default: m.NewLotReconciliationPage,
    }),
  ),
)
export const LotReconciliationDetailPage = lazy(() =>
  import("@/features/stock-lot-reconciliation/LotReconciliationDetailPage").then(
    (m) => ({
      default: m.LotReconciliationDetailPage,
    }),
  ),
)
export const AdjustmentsPage = lazy(() =>
  import("@/features/stock-adjustments/AdjustmentsPage").then((m) => ({
    default: m.AdjustmentsPage,
  })),
)
export const NewAdjustmentPage = lazy(() =>
  import("@/features/stock-adjustments/NewAdjustmentPage").then((m) => ({
    default: m.NewAdjustmentPage,
  })),
)
export const AdjustmentDetailPage = lazy(() =>
  import("@/features/stock-adjustments/AdjustmentDetailPage").then((m) => ({
    default: m.AdjustmentDetailPage,
  })),
)
export const RefillPage = lazy(() =>
  import("@/features/refill/RefillPage").then((m) => ({
    default: m.RefillPage,
  })),
)
export const NewRefillRequestPage = lazy(() =>
  import("@/features/refill/RefillEditorPage").then((m) => ({
    default: m.NewRefillRequestPage,
  })),
)
export const EditRefillRequestPage = lazy(() =>
  import("@/features/refill/RefillEditorPage").then((m) => ({
    default: m.EditRefillRequestPage,
  })),
)
export const RefillDetailPage = lazy(() =>
  import("@/features/refill/RefillDetailPage").then((m) => ({
    default: m.RefillDetailPage,
  })),
)
export const InventoryPage = lazy(() =>
  import("@/features/inventory/InventoryPage").then((m) => ({
    default: m.InventoryPage,
  })),
)
export const OpeningStockPage = lazy(() =>
  import("@/features/inventory/OpeningStockPage").then((m) => ({
    default: m.OpeningStockPage,
  })),
)
export const TransfersPage = lazy(() =>
  import("@/features/inventory/TransfersPage").then((m) => ({
    default: m.TransfersPage,
  })),
)
export const HistoryPage = lazy(() =>
  import("@/features/inventory/HistoryPage").then((m) => ({
    default: m.HistoryPage,
  })),
)
export const LotStockPage = lazy(() =>
  import("@/features/inventory/LotStockPage").then((m) => ({
    default: m.LotStockPage,
  })),
)
export const MastersPage = lazy(() =>
  import("@/features/masters/MastersPage").then((m) => ({
    default: m.MastersPage,
  })),
)
export const ProductsPage = lazy(() =>
  import("@/features/masters/products/ProductsPage").then((m) => ({
    default: m.ProductsPage,
  })),
)
export const CategoriesPage = lazy(() =>
  import("@/features/masters/categories/CategoriesPage").then((m) => ({
    default: m.CategoriesPage,
  })),
)
export const SuppliersPage = lazy(() =>
  import("@/features/masters/suppliers/SuppliersPage").then((m) => ({
    default: m.SuppliersPage,
  })),
)
export const ShopsPage = lazy(() =>
  import("@/features/masters/shops/ShopsPage").then((m) => ({
    default: m.ShopsPage,
  })),
)
export const RoutesPage = lazy(() =>
  import("@/features/masters/routes/RoutesPage").then((m) => ({
    default: m.RoutesPage,
  })),
)
export const ShopDetailPage = lazy(() =>
  import("@/features/masters/shops/ShopDetailPage").then((m) => ({
    default: m.ShopDetailPage,
  })),
)
export const LocationsPage = lazy(() =>
  import("@/features/masters/locations/LocationsPage").then((m) => ({
    default: m.LocationsPage,
  })),
)
export const VehiclesPage = lazy(() =>
  import("@/features/masters/vehicles/VehiclesPage").then((m) => ({
    default: m.VehiclesPage,
  })),
)
export const PricesPage = lazy(() =>
  import("@/features/masters/prices/PricesPage").then((m) => ({
    default: m.PricesPage,
  })),
)
export const InvoicesPage = lazy(() =>
  import("@/features/invoices/InvoicesPage").then((m) => ({
    default: m.InvoicesPage,
  })),
)
export const InvoiceNoteDetailPage = lazy(() =>
  import("@/features/invoices/InvoiceNoteDetailPage").then((m) => ({
    default: m.InvoiceNoteDetailPage,
  })),
)
export const InvoiceNotePreviewPage = lazy(() =>
  import("@/features/invoices/InvoiceNotePreviewPage").then((m) => ({
    default: m.InvoiceNotePreviewPage,
  })),
)
export const CreditAdjustmentsPage = lazy(() =>
  import("@/features/invoices/CreditAdjustmentsPage").then((m) => ({
    default: m.CreditAdjustmentsPage,
  })),
)
export const CreditAdjustmentPreviewPage = lazy(() =>
  import("@/features/invoices/CreditAdjustmentPreviewPage").then((m) => ({
    default: m.CreditAdjustmentPreviewPage,
  })),
)
export const DebitNotesPage = lazy(() =>
  import("@/features/invoices/DebitNotesPage").then((m) => ({
    default: m.DebitNotesPage,
  })),
)
export const DebitNoteDetailPage = lazy(() =>
  import("@/features/invoices/DebitNoteDetailPage").then((m) => ({
    default: m.DebitNoteDetailPage,
  })),
)
export const ReportsPage = lazy(() =>
  import("@/features/reports/ReportsPage").then((m) => ({
    default: m.ReportsPage,
  })),
)
export const InventoryReportPage = lazy(() =>
  import("@/features/reports/InventoryReportPage").then((m) => ({
    default: m.InventoryReportPage,
  })),
)
export const LotStockReportPage = lazy(() =>
  import("@/features/reports/LotStockReportPage").then((m) => ({
    default: m.LotStockReportPage,
  })),
)
export const MovementReportPage = lazy(() =>
  import("@/features/reports/MovementReportPage").then((m) => ({
    default: m.MovementReportPage,
  })),
)
export const OrderPickingReportPage = lazy(() =>
  import("@/features/reports/OrderPickingReportPage").then((m) => ({
    default: m.OrderPickingReportPage,
  })),
)
export const DispatchReportPage = lazy(() =>
  import("@/features/reports/DispatchReportPage").then((m) => ({
    default: m.DispatchReportPage,
  })),
)
export const ExceptionsReportPage = lazy(() =>
  import("@/features/reports/ExceptionsReportPage").then((m) => ({
    default: m.ExceptionsReportPage,
  })),
)
export const RefillReportPage = lazy(() =>
  import("@/features/reports/RefillReportPage").then((m) => ({
    default: m.RefillReportPage,
  })),
)
export const SalesIntelligencePage = lazy(() =>
  import("@/features/sales-intelligence/SalesIntelligencePage").then((m) => ({
    default: m.SalesIntelligencePage,
  })),
)
export const SalesCommissionPage = lazy(() =>
  import("@/features/sales-commission/SalesCommissionPage").then((m) => ({
    default: m.SalesCommissionPage,
  })),
)
export const SalespersonReportPage = lazy(() =>
  import("@/features/sales-intelligence/SalespersonReportPage").then((m) => ({
    default: m.SalespersonReportPage,
  })),
)
export const SalesSkuReportPage = lazy(() =>
  import("@/features/sales-intelligence/SkuReportPage").then((m) => ({
    default: m.SkuReportPage,
  })),
)
export const SalesRouteReportPage = lazy(() =>
  import("@/features/sales-intelligence/RouteReportPage").then((m) => ({
    default: m.RouteReportPage,
  })),
)
export const SalesShopReportPage = lazy(() =>
  import("@/features/sales-intelligence/ShopReportPage").then((m) => ({
    default: m.ShopReportPage,
  })),
)
export const SalesShopSkuReportPage = lazy(() =>
  import("@/features/sales-intelligence/ShopSkuReportPage").then((m) => ({
    default: m.ShopSkuReportPage,
  })),
)
export const SettingsPage = lazy(() =>
  import("@/features/administration/SettingsPage").then((m) => ({
    default: m.SettingsPage,
  })),
)
export const EmployeesPage = lazy(() =>
  import("@/features/administration/employees/EmployeesPage").then((m) => ({
    default: m.EmployeesPage,
  })),
)
export const NewEmployeePage = lazy(() =>
  import("@/features/administration/employees/EmployeeFormPage").then((m) => ({
    default: m.NewEmployeePage,
  })),
)
export const EditEmployeePage = lazy(() =>
  import("@/features/administration/employees/EmployeeFormPage").then((m) => ({
    default: m.EditEmployeePage,
  })),
)
export const EmployeeProfilePage = lazy(() =>
  import("@/features/administration/employees/EmployeeProfilePage").then((m) => ({
    default: m.EmployeeProfilePage,
  })),
)
export const GodownsPage = lazy(() =>
  import("@/features/administration/godowns/GodownsPage").then((m) => ({
    default: m.GodownsPage,
  })),
)
export const GodownZonesPage = lazy(() =>
  import("@/features/administration/godowns/GodownZonesPage").then((m) => ({
    default: m.GodownZonesPage,
  })),
)
export const ZoneCratesPage = lazy(() =>
  import("@/features/administration/godowns/ZoneCratesPage").then((m) => ({
    default: m.ZoneCratesPage,
  })),
)
export const CrateCapacityPage = lazy(() =>
  import("@/features/administration/godowns/CrateCapacityPage").then((m) => ({
    default: m.CrateCapacityPage,
  })),
)
export const PlannedZonePreviewPage = lazy(() =>
  import("@/features/administration/godowns/PlannedZonePreviewPage").then((m) => ({
    default: m.PlannedZonePreviewPage,
  })),
)
export const PlannedCratePreviewPage = lazy(() =>
  import("@/features/administration/godowns/PlannedCratePreviewPage").then((m) => ({
    default: m.PlannedCratePreviewPage,
  })),
)
export const UsersRolesPage = lazy(() =>
  import("@/features/administration/users/UsersRolesPage").then((m) => ({
    default: m.UsersRolesPage,
  })),
)
export const AuditPage = lazy(() =>
  import("@/features/administration/audit/AuditPage").then((m) => ({
    default: m.AuditPage,
  })),
)
export const StatutoryConfigPage = lazy(() =>
  import("@/features/administration/statutory/StatutoryConfigPage").then((m) => ({
    default: m.StatutoryConfigPage,
  })),
)
export const PurchasingOverviewPage = lazy(() =>
  import("@/features/purchasing/PurchasingOverviewPage").then((m) => ({
    default: m.PurchasingOverviewPage,
  })),
)
export const TicketsPage = lazy(() =>
  import("@/features/purchasing/TicketsPage").then((m) => ({
    default: m.TicketsPage,
  })),
)
export const NewTicketPage = lazy(() =>
  import("@/features/purchasing/TicketEditorPage").then((m) => ({
    default: m.NewTicketPage,
  })),
)
export const EditTicketPage = lazy(() =>
  import("@/features/purchasing/TicketEditorPage").then((m) => ({
    default: m.EditTicketPage,
  })),
)
export const TicketDetailPage = lazy(() =>
  import("@/features/purchasing/TicketDetailPage").then((m) => ({
    default: m.TicketDetailPage,
  })),
)
export const PurchasingApprovalsPage = lazy(() =>
  import("@/features/purchasing/ApprovalsPage").then((m) => ({
    default: m.ApprovalsPage,
  })),
)
export const PettyCashPage = lazy(() =>
  import("@/features/purchasing/PettyCashPage").then((m) => ({
    default: m.PettyCashPage,
  })),
)
export const RecurringCostsPage = lazy(() =>
  import("@/features/purchasing/RecurringCostsPage").then((m) => ({
    default: m.RecurringCostsPage,
  })),
)
export const EmailInboxPage = lazy(() =>
  import("@/features/emails/EmailInboxPage").then((m) => ({
    default: m.EmailInboxPage,
  })),
)
export const EmailDetailPage = lazy(() =>
  import("@/features/emails/EmailDetailPage").then((m) => ({
    default: m.EmailDetailPage,
  })),
)
export const PoQueuePage = lazy(() =>
  import("@/features/po-intake/PoQueuePage").then((m) => ({
    default: m.PoQueuePage,
  })),
)
export const PoReviewPage = lazy(() =>
  import("@/features/po-intake/PoReviewPage").then((m) => ({
    default: m.PoReviewPage,
  })),
)
export const PayrollHomePage = lazy(() =>
  import("@/features/payroll/PayrollHomePage").then((m) => ({
    default: m.PayrollHomePage,
  })),
)
export const PayrollApprovalPage = lazy(() =>
  import("@/features/payroll/PayrollApprovalPage").then((m) => ({
    default: m.PayrollApprovalPage,
  })),
)
export const PayrollRunsPage = lazy(() =>
  import("@/features/payroll/PayrollRunsPage").then((m) => ({
    default: m.PayrollRunsPage,
  })),
)
export const PayrollRunDetailPage = lazy(() =>
  import("@/features/payroll/PayrollRunDetailPage").then((m) => ({
    default: m.PayrollRunDetailPage,
  })),
)
export const PayrollEmployeesPage = lazy(() =>
  import("@/features/payroll/PayrollEmployeesPage").then((m) => ({
    default: m.PayrollEmployeesPage,
  })),
)
export const PayrollEmployeePayPage = lazy(() =>
  import("@/features/payroll/PayrollEmployeePayPage").then((m) => ({
    default: m.PayrollEmployeePayPage,
  })),
)
export const PayrollQueriesPage = lazy(() =>
  import("@/features/payroll/PayrollQueriesPage").then((m) => ({
    default: m.PayrollQueriesPage,
  })),
)
export const CommissionBattaPage = lazy(() =>
  import("@/features/commission-batta/CommissionBattaPage").then((m) => ({
    default: m.CommissionBattaPage,
  })),
)
export const CommissionBattaConfigPage = lazy(() =>
  import("@/features/commission-batta/CommissionBattaConfigPage").then((m) => ({
    default: m.CommissionBattaConfigPage,
  })),
)
export const PayrollAuditPage = lazy(() =>
  import("@/features/payroll/PayrollAuditPage").then((m) => ({
    default: m.PayrollAuditPage,
  })),
)
// ALM: punch-based attendance screens
export const AlmHubPage = lazy(() =>
  import("@/features/alm/AlmHubPage").then((m) => ({
    default: m.AlmHubPage,
  })),
)
export const PunchAttendancePage = lazy(() =>
  import("@/features/alm/PunchAttendancePage").then((m) => ({
    default: m.PunchAttendancePage,
  })),
)
export const DailyRegisterPage = lazy(() =>
  import("@/features/alm/DailyRegisterPage").then((m) => ({
    default: m.DailyRegisterPage,
  })),
)
export const ApplyLeavePage = lazy(() =>
  import("@/features/alm/LeaveApplicationsPage").then((m) => ({
    default: m.LeaveApplicationsPage,
  })),
)
export const LeaveApprovalsPage = lazy(() =>
  import("@/features/alm/LeaveApprovalsPage").then((m) => ({
    default: m.LeaveApprovalsPage,
  })),
)
export const LeaveAuditPage = lazy(() =>
  import("@/features/alm/LeaveAuditPage").then((m) => ({
    default: m.LeaveAuditPage,
  })),
)
export const HolidayCalendarPage = lazy(() =>
  import("@/features/alm/HolidayCalendarPage").then((m) => ({
    default: m.HolidayCalendarPage,
  })),
)
export const StaffCalendarPage = lazy(() =>
  import("@/features/alm/StaffCalendarPage").then((m) => ({
    default: m.StaffCalendarPage,
  })),
)
export const AlmDashPage = lazy(() =>
  import("@/features/alm/AlmDashPage").then((m) => ({
    default: m.AlmDashPage,
  })),
)
export const DeliveryAttendanceReviewPage = lazy(() =>
  import("@/features/alm/DeliveryAttendanceReviewPage").then((m) => ({
    default: m.DeliveryAttendanceReviewPage,
  })),
)
export const MyProfilePage = lazy(() =>
  import("@/features/alm/MyProfilePage").then((m) => ({
    default: m.MyProfilePage,
  })),
)
export const AttendanceCorrectionsPage = lazy(() =>
  import("@/features/alm/AttendanceCorrectionsPage").then((m) => ({
    default: m.AttendanceCorrectionsPage,
  })),
)
export const AlmAttendanceConfigPage = lazy(() =>
  import("@/features/alm/AlmAttendanceConfigPage").then((m) => ({
    default: m.AlmAttendanceConfigPage,
  })),
)
