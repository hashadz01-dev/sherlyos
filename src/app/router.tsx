import {
  createBrowserRouter,
  Navigate,
  useParams,
  type RouteObject,
} from "react-router"
import { AppShell } from "@/app/layouts/AppShell"
import {
  AdjustmentDetailPage,
  AdjustmentsPage,
  AuditPage,
  GodownsPage,
  GodownZonesPage,
  ZoneCratesPage,
  CrateCapacityPage,
  PlannedZonePreviewPage,
  PlannedCratePreviewPage,
  CategoriesPage,
  DamagePage,
  DamageQuarantinePage,
  DamageReportDetailPage,
  DamageReportsPage,
  DamageExceptionalApprovalsPage,
  DamageVerificationPage,
  EditDamageReportPage,
  NewDamageReportPage,
  DeliveriesPage,
  DeliveryRunDetailPage,
  DeliverySchedulePage,
  DeliveryNoteDetailPage,
  DeliveryNotePrintPage,
  DeliveryDaySheetPage,
  InvoiceDaySheetPage,
  DeliveryRunsPage,
  DispatchDetailPage,
  DispatchPage,
  DispatchPreparePage,
  DispatchReportPage,
  DashboardPage,
  EditOrderPage,
  EmployeesPage,
  EmployeeProfilePage,
  EditEmployeePage,
  NewEmployeePage,
  ExceptionsReportPage,
  HelpDeskPage,
  HelpManualPage,
  HistoryPage,
  InventoryPage,
  InventoryReportPage,
  InvoiceNoteDetailPage,
  InvoiceNotePreviewPage,
  InvoicesPage,
  CreditAdjustmentsPage,
  CreditAdjustmentPreviewPage,
  DebitNotesPage,
  DebitNoteDetailPage,
  EmailDetailPage,
  EmailInboxPage,
  PoQueuePage,
  PoReviewPage,
  LocationsPage,
  LotReconciliationDetailPage,
  LotReconciliationPage,
  LotStockPage,
  LotStockReportPage,
  MastersPage,
  MovementReportPage,
  NewAdjustmentPage,
  NewDeliveryNotePage,
  NewLotReconciliationPage,
  NewOrderPage,
  NotFoundPage,
  OpeningStockPage,
  OrderDetailPage,
  OrderPickingReportPage,
  OrdersPage,
  CollectionsPage,
  CollectionShopPage,
  OrderVerificationDetailPage,
  OrderVerificationPage,
  PickingAllocatePage,
  PickingDetailPage,
  PickingExceptionsPage,
  PickingPage,
  PricesPage,
  ProductsPage,
  ReceiptDetailPage,
  ReceiptEditorPage,
  ReceivingPage,
  EditRefillRequestPage,
  NewRefillRequestPage,
  RefillDetailPage,
  RefillPage,
  RefillReportPage,
  ReportsPage,
  SalesIntelligencePage,
  SalesCommissionPage,
  SalespersonReportPage,
  SalesRouteReportPage,
  SalesShopReportPage,
  SalesShopSkuReportPage,
  SalesSkuReportPage,
  SettingsPage,
  RoutesPage,
  ShopDetailPage,
  ShopsPage,
  StatutoryConfigPage,
  StartVerificationPage,
  StockVerificationPage,
  SuppliersPage,
  TransfersPage,
  UsersRolesPage,
  VehiclesPage,
  VerificationDetailPage,
  PurchasingOverviewPage,
  TicketsPage,
  NewTicketPage,
  EditTicketPage,
  TicketDetailPage,
  PurchasingApprovalsPage,
  PettyCashPage,
  RecurringCostsPage,
  PayrollHomePage,
  PayrollApprovalPage,
  PayrollRunsPage,
  PayrollRunDetailPage,
  PayrollEmployeesPage,
  PayrollEmployeePayPage,
  PayrollQueriesPage,
  PayrollAuditPage,
  CommissionBattaPage,
  CommissionBattaConfigPage,
  AlmHubPage,
  PunchAttendancePage,
  DailyRegisterPage,
  ApplyLeavePage,
  LeaveApprovalsPage,
  LeaveAuditPage,
  HolidayCalendarPage,
  StaffCalendarPage,
  AlmDashPage,
  DeliveryAttendanceReviewPage,
  AttendanceCorrectionsPage,
  AlmAttendanceConfigPage,
  MyProfilePage,
} from "@/app/lazy-pages"
import { ATTENDANCE_READ, ATTENDANCE_VERIFY } from "@/lib/attendance/rules"
import {
  LEAVE_APPLY,
  LEAVE_APPROVE,
  LEAVE_READ,
} from "@/lib/leave/rules"
import { RequireAnyPermission } from "@/lib/access/RequireAnyPermission"
import { RequirePermission } from "@/lib/access/RequirePermission"
import {
  creditAdjustmentNavPermissions,
  debitNoteNavPermissions,
  invoiceNavPermissions,
  priceNavPermissions,
} from "@/lib/invoices/rules"
import { statutoryNavPermissions } from "@/lib/statutory/rules"
import {
  refillCreatePermissions,
  refillNavPermissions,
} from "@/lib/refill/rules"
import {
  damageCreatePermissions,
  damageExceptionalQueuePermissions,
  damageNavPermissions,
  damageQuarantinePermissions,
  damageVerificationPermissions,
} from "@/lib/damage/rules"
import { collectionNavPermissions } from "@/lib/collections/rules"
import { reportsReadPermission } from "@/lib/reports/access"
import { salesIntelligencePermissions } from "@/lib/sales-intelligence/access"
import { salesCommissionPermissions } from "@/lib/sales-commission/access"
import { emailInboxNavPermissions } from "@/lib/emails/rules"
import { poIntakeNavPermissions } from "@/lib/po-intake/rules"
import {
  pettyCashNavPermissions,
  purchasingApprovalPermissions,
  purchasingNavPermissions,
  purchasingPermissions,
  recurringNavPermissions,
} from "@/lib/purchasing/rules"
import {
  payrollNavPermissions,
  payrollPermissions,
} from "@/lib/payroll/rules"
import { commissionBattaPermissions } from "@/lib/commission-batta/rules"
import { RequireAuth } from "@/lib/auth/RequireAuth"
import { LoginPage } from "@/pages/auth/LoginPage"
import { RouteErrorPage } from "@/pages/errors/RouteErrorPage"
import { PrivacyPage } from "@/pages/legal/PrivacyPage"
import { TermsPage } from "@/pages/legal/TermsPage"

export const appRouteObjects: RouteObject[] = [
  {
    path: "/login",
    element: <LoginPage />,
    errorElement: <RouteErrorPage />,
  },
  ...(import.meta.env.DEV
    ? [
        {
          path: "/dev/login-figures",
          lazy: async () => {
            const page = await import("@/pages/dev/LoginFiguresPage")
            return { Component: page.default }
          },
          errorElement: <RouteErrorPage />,
        } satisfies RouteObject,
      ]
    : []),
  {
    path: "/terms",
    element: <TermsPage />,
    errorElement: <RouteErrorPage />,
  },
  {
    path: "/privacy",
    element: <PrivacyPage />,
    errorElement: <RouteErrorPage />,
  },
  {
    element: <RequireAuth />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        element: <AppShell />,
        children: [
          { index: true, element: <DashboardPage /> },
          {
            path: "orders",
            element: (
              <RequireAnyPermission
                permissions={[
                  "orders.capture",
                  "orders.verify",
                  "operations.monitor",
                ]}
              >
                <OrdersPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "orders/verification",
            element: (
              <RequirePermission permission="orders.verify">
                <OrderVerificationPage />
              </RequirePermission>
            ),
          },
          {
            path: "orders/verification/:orderId",
            element: (
              <RequirePermission permission="orders.verify">
                <OrderVerificationDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: "orders/new",
            element: (
              <RequirePermission permission="orders.capture">
                <NewOrderPage />
              </RequirePermission>
            ),
          },
          {
            path: "orders/:orderId/edit",
            element: (
              <RequirePermission permission="orders.capture">
                <EditOrderPage />
              </RequirePermission>
            ),
          },
          {
            path: "collections",
            element: (
              <RequireAnyPermission permissions={[...collectionNavPermissions]}>
                <CollectionsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "collections/:shopId",
            element: (
              <RequireAnyPermission permissions={[...collectionNavPermissions]}>
                <CollectionShopPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "orders/:orderId",
            element: (
              <RequireAnyPermission
                permissions={[
                  "orders.capture",
                  "orders.verify",
                  "operations.monitor",
                ]}
              >
                <OrderDetailPage />
              </RequireAnyPermission>
            ),
          },

          {
            // Not in sidebar; warehouse roles only (Office Manager uses Delivery plan).
            path: "picking",
            element: (
              <RequireAnyPermission
                permissions={[
                  "picking.allocate",
                  "picking.manage",
                  "picking.execute",
                ]}
              >
                <PickingPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "picking/exceptions",
            element: (
              <RequireAnyPermission
                permissions={[
                  "picking.manage",
                  "picking.allocate",
                ]}
              >
                <PickingExceptionsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "picking/allocate/:orderId",
            element: (
              <RequirePermission permission="picking.allocate">
                <PickingAllocatePage />
              </RequirePermission>
            ),
          },
          {
            path: "picking/:requestId",
            element: (
              <RequireAnyPermission
                permissions={[
                  "picking.allocate",
                  "picking.manage",
                  "picking.execute",
                ]}
              >
                <PickingDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "dispatch",
            element: (
              <RequireAnyPermission
                permissions={[
                  "dispatch.view",
                  "dispatch.confirm",
                  "deliveries.assign",
                  "operations.monitor",
                ]}
              >
                <DispatchPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "dispatch/prepare/:orderId",
            element: (
              <RequireAnyPermission
                permissions={[
                  "dispatch.view",
                  "dispatch.confirm",
                  "deliveries.assign",
                  "operations.monitor",
                ]}
              >
                <DispatchPreparePage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "dispatch/:dispatchId",
            element: (
              <RequireAnyPermission
                permissions={[
                  "dispatch.view",
                  "dispatch.confirm",
                  "deliveries.execute",
                  "deliveries.assign",
                  "deliveries.return_view",
                  "operations.monitor",
                ]}
              >
                <DispatchDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "delivery-runs",
            element: (
              <RequireAnyPermission
                permissions={[
                  "deliveries.execute",
                  "deliveries.assign",
                  "deliveries.return_view",
                  "dispatch.view",
                  "operations.monitor",
                ]}
              >
                <DeliveryRunsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "invoices/day",
            element: (
              <RequireAnyPermission permissions={[...invoiceNavPermissions]}>
                <InvoiceDaySheetPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "invoices",
            element: (
              <RequireAnyPermission permissions={[...invoiceNavPermissions]}>
                <InvoicesPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "invoices/:noteId",
            element: (
              <RequireAnyPermission permissions={[...invoiceNavPermissions]}>
                <InvoiceNoteDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "invoices/:noteId/preview",
            element: (
              <RequireAnyPermission permissions={[...invoiceNavPermissions]}>
                <InvoiceNotePreviewPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "credit-adjustments",
            element: (
              <RequireAnyPermission
                permissions={[...creditAdjustmentNavPermissions]}
              >
                <CreditAdjustmentsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "credit-adjustments/:adjustmentId",
            element: (
              <RequireAnyPermission
                permissions={[...creditAdjustmentNavPermissions]}
              >
                <CreditAdjustmentPreviewPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "debit-notes",
            element: (
              <RequireAnyPermission permissions={[...debitNoteNavPermissions]}>
                <DebitNotesPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "debit-notes/:debitNoteId",
            element: (
              <RequireAnyPermission permissions={[...debitNoteNavPermissions]}>
                <DebitNoteDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "deliveries",
            element: (
              <RequireAnyPermission
                permissions={[
                  "delivery_notes.issue",
                  "delivery_notes.schedule",
                  "delivery_runs.receive",
                  "operations.monitor",
                ]}
              >
                <DeliveriesPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "deliveries/day",
            element: (
              <RequireAnyPermission
                permissions={[
                  "delivery_notes.issue",
                  "delivery_notes.schedule",
                  "delivery_runs.receive",
                  "operations.monitor",
                ]}
              >
                <DeliveryDaySheetPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "deliveries/new",
            element: (
              <RequirePermission permission="delivery_notes.issue">
                <NewDeliveryNotePage />
              </RequirePermission>
            ),
          },
          {
            path: "deliveries/:noteId/print",
            element: (
              <RequireAnyPermission
                permissions={[
                  "delivery_notes.issue",
                  "delivery_notes.schedule",
                  "delivery_runs.receive",
                  "operations.monitor",
                ]}
              >
                <DeliveryNotePrintPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "deliveries/:noteId",
            element: (
              <RequireAnyPermission
                permissions={[
                  "delivery_notes.issue",
                  "delivery_notes.schedule",
                  "delivery_runs.receive",
                  "operations.monitor",
                ]}
              >
                <DeliveryNoteDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            // Office Manager issues notes and plans deliveries; the Store Keeper receives run sheets.
            path: "delivery-plan",
            element: (
              <RequireAnyPermission
                permissions={[
                  "delivery_notes.issue",
                  "delivery_notes.schedule",
                  "delivery_runs.manage",
                  "delivery_runs.receive",
                  "operations.monitor",
                ]}
              >
                <DeliverySchedulePage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "delivery-plan/runs/:runId",
            element: (
              <RequireAnyPermission
                permissions={[
                  "delivery_notes.issue",
                  "delivery_notes.schedule",
                  "delivery_runs.manage",
                  "delivery_runs.receive",
                  "operations.monitor",
                ]}
              >
                <DeliveryRunDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "damage",
            element: (
              <RequireAnyPermission permissions={[...damageNavPermissions]}>
                <DamagePage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "damage/reports",
            element: (
              <RequireAnyPermission permissions={[...damageNavPermissions]}>
                <DamageReportsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "damage/quarantine",
            element: (
              <RequireAnyPermission
                permissions={[...damageQuarantinePermissions]}
              >
                <DamageQuarantinePage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "damage/verification",
            element: (
              <RequireAnyPermission
                permissions={[...damageVerificationPermissions]}
              >
                <DamageVerificationPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "damage/exceptional",
            element: (
              <RequireAnyPermission
                permissions={[...damageExceptionalQueuePermissions]}
              >
                <DamageExceptionalApprovalsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "damage/new",
            element: (
              <RequireAnyPermission permissions={[...damageCreatePermissions]}>
                <NewDamageReportPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "damage/:reportId/edit",
            element: (
              <RequireAnyPermission permissions={[...damageCreatePermissions]}>
                <EditDamageReportPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "damage/:reportId",
            element: (
              <RequireAnyPermission permissions={[...damageNavPermissions]}>
                <DamageReportDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "receiving",
            element: (
              <RequireAnyPermission
                permissions={[
                  "receiving.execute",
                  "receiving.verify",
                  "operations.monitor",
                ]}
              >
                <ReceivingPage />
              </RequireAnyPermission>
            ),
          },
          // Legacy inbox URLs open the verification section inside Receiving.
          {
            path: "receiving/box",
            element: <Navigate to="/receiving?panel=verification" replace />,
          },
          {
            path: "receiving/verification",
            element: <Navigate to="/receiving?panel=verification" replace />,
          },
          {
            path: "receiving/verification/:receiptId",
            element: <LegacyReceiptVerificationRedirect />,
          },
          {
            path: "receiving/new",
            element: (
              <RequirePermission permission="receiving.execute">
                <ReceiptEditorPage />
              </RequirePermission>
            ),
          },
          {
            path: "receiving/:receiptId",
            element: (
              <RequireAnyPermission
                permissions={[
                  "receiving.execute",
                  "receiving.verify",
                  "operations.monitor",
                ]}
              >
                <ReceiptDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "stock-verification",
            element: (
              <RequireAnyPermission
                permissions={[
                  "stock.verify",
                  "stock.count_assist",
                  "operations.monitor",
                ]}
              >
                <StockVerificationPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "stock-verification/new",
            element: (
              <RequireAnyPermission
                permissions={["stock.verify", "stock.count.start"]}
              >
                <StartVerificationPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "stock-verification/:verificationId",
            element: (
              <RequireAnyPermission
                permissions={[
                  "stock.verify",
                  "stock.count_assist",
                  "operations.monitor",
                ]}
              >
                <VerificationDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "stock-lot-reconciliation",
            element: (
              <RequireAnyPermission
                permissions={[
                  "stock.lots.physical_reconcile",
                  "stock.lots.legacy.reconcile",
                  "operations.monitor",
                ]}
              >
                <LotReconciliationPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "stock-lot-reconciliation/new",
            element: (
              <RequirePermission permission="stock.lots.legacy.reconcile">
                <NewLotReconciliationPage />
              </RequirePermission>
            ),
          },
          {
            path: "stock-lot-reconciliation/:sessionId",
            element: (
              <RequireAnyPermission
                permissions={[
                  "stock.lots.physical_reconcile",
                  "stock.lots.legacy.reconcile",
                  "operations.monitor",
                ]}
              >
                <LotReconciliationDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "stock-adjustments",
            element: (
              <RequireAnyPermission
                permissions={[
                  "stock.adjustment.request",
                  "stock.adjustment.post",
                  "stock.adjustment.approve_exceptional",
                  "operations.monitor",
                  "stock.read",
                ]}
              >
                <AdjustmentsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "stock-adjustments/new",
            element: (
              <RequirePermission permission="stock.adjustment.request">
                <NewAdjustmentPage />
              </RequirePermission>
            ),
          },
          {
            path: "stock-adjustments/:requestId",
            element: (
              <RequireAnyPermission
                permissions={[
                  "stock.adjustment.request",
                  "stock.adjustment.post",
                  "stock.adjustment.approve_exceptional",
                  "operations.monitor",
                  "stock.read",
                ]}
              >
                <AdjustmentDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "refill",
            element: (
              <RequireAnyPermission permissions={[...refillNavPermissions]}>
                <RefillPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "refill/new",
            element: (
              <RequireAnyPermission permissions={[...refillCreatePermissions]}>
                <NewRefillRequestPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "refill/:requestId/edit",
            element: (
              <RequireAnyPermission permissions={[...refillCreatePermissions]}>
                <EditRefillRequestPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "refill/:requestId",
            element: (
              <RequireAnyPermission permissions={[...refillNavPermissions]}>
                <RefillDetailPage />
              </RequireAnyPermission>
            ),
          },
          // Purchasing & Cost. Each route repeats the permission the database checks again.
          {
            path: "purchasing",
            element: (
              <RequireAnyPermission permissions={[...purchasingNavPermissions]}>
                <PurchasingOverviewPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "purchasing/tickets",
            element: (
              <RequireAnyPermission permissions={[...purchasingNavPermissions]}>
                <TicketsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "purchasing/tickets/new",
            element: (
              <RequirePermission permission={purchasingPermissions.ticketCreate}>
                <NewTicketPage />
              </RequirePermission>
            ),
          },
          {
            path: "purchasing/tickets/:ticketId/edit",
            element: (
              <RequirePermission permission={purchasingPermissions.ticketCreate}>
                <EditTicketPage />
              </RequirePermission>
            ),
          },
          {
            path: "purchasing/tickets/:ticketId",
            element: (
              <RequireAnyPermission permissions={[...purchasingNavPermissions]}>
                <TicketDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "purchasing/approvals",
            element: (
              <RequireAnyPermission permissions={[...purchasingApprovalPermissions]}>
                <PurchasingApprovalsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "purchasing/petty-cash",
            element: (
              <RequireAnyPermission permissions={[...pettyCashNavPermissions]}>
                <PettyCashPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "purchasing/recurring",
            element: (
              <RequireAnyPermission permissions={[...recurringNavPermissions]}>
                <RecurringCostsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "payroll",
            element: (
              <RequireAnyPermission permissions={[...payrollNavPermissions]}>
                <PayrollHomePage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "payroll/approval",
            element: (
              <RequireAnyPermission permissions={[...payrollNavPermissions]}>
                <PayrollApprovalPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "payroll/runs",
            element: (
              <RequireAnyPermission permissions={[...payrollNavPermissions]}>
                <PayrollRunsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "payroll/runs/:runId",
            element: (
              <RequireAnyPermission permissions={[...payrollNavPermissions]}>
                <PayrollRunDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "payroll/employees",
            element: (
              <RequireAnyPermission permissions={[...payrollNavPermissions]}>
                <PayrollEmployeesPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "payroll/employees/:employeeId",
            element: (
              <RequireAnyPermission permissions={[...payrollNavPermissions]}>
                <PayrollEmployeePayPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "payroll/queries",
            element: (
              <RequireAnyPermission permissions={[...payrollNavPermissions]}>
                <PayrollQueriesPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "payroll/audit",
            element: (
              <RequirePermission permission={payrollPermissions.audit}>
                <PayrollAuditPage />
              </RequirePermission>
            ),
          },
          {
            path: "commission-batta",
            element: (
              <RequireAnyPermission permissions={[...commissionBattaPermissions]}>
                <CommissionBattaPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "commission-batta/config",
            element: (
              <RequireAnyPermission permissions={[...commissionBattaPermissions]}>
                <CommissionBattaConfigPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "inventory",
            element: (
              <RequirePermission permission="stock.read">
                <InventoryPage />
              </RequirePermission>
            ),
          },
          {
            path: "inventory/opening",
            element: (
              <RequirePermission permission="stock.opening.post">
                <OpeningStockPage />
              </RequirePermission>
            ),
          },
          {
            path: "inventory/transfers",
            element: (
              <RequirePermission permission="stock.transfer.post">
                <TransfersPage />
              </RequirePermission>
            ),
          },
          {
            path: "inventory/history",
            element: (
              <RequirePermission permission="stock.read">
                <HistoryPage />
              </RequirePermission>
            ),
          },
          {
            path: "inventory/lots",
            element: (
              <RequirePermission permission="stock.read">
                <LotStockPage />
              </RequirePermission>
            ),
          },
          {
            path: "masters",
            element: (
              <RequireAnyPermission
                permissions={[
                  "products.read",
                  "suppliers.read",
                  "shops.read",
                  "locations.read",
                  "vehicles.view",
                  ...priceNavPermissions,
                ]}
              >
                <MastersPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "masters/products",
            element: (
              <RequirePermission permission="products.read">
                <ProductsPage />
              </RequirePermission>
            ),
          },
          {
            path: "masters/categories",
            element: (
              <RequirePermission permission="products.read">
                <CategoriesPage />
              </RequirePermission>
            ),
          },
          {
            path: "masters/suppliers",
            element: (
              <RequirePermission permission="suppliers.read">
                <SuppliersPage />
              </RequirePermission>
            ),
          },
          {
            path: "masters/shops",
            element: (
              <RequirePermission permission="shops.read">
                <ShopsPage />
              </RequirePermission>
            ),
          },
          {
            path: "masters/routes",
            element: (
              <RequirePermission permission="shops.read">
                <RoutesPage />
              </RequirePermission>
            ),
          },
          {
            path: "masters/shops/:shopId",
            element: (
              <RequirePermission permission="shops.read">
                <ShopDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: "masters/locations",
            element: (
              <RequirePermission permission="locations.read">
                <LocationsPage />
              </RequirePermission>
            ),
          },
          {
            path: "masters/prices",
            element: (
              <RequireAnyPermission permissions={[...priceNavPermissions]}>
                <PricesPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "masters/vehicles",
            element: (
              <RequirePermission permission="vehicles.view">
                <VehiclesPage />
              </RequirePermission>
            ),
          },
          {
            path: "reports",
            element: (
              <RequirePermission permission={reportsReadPermission}>
                <ReportsPage />
              </RequirePermission>
            ),
          },
          {
            path: "reports/inventory",
            element: (
              <RequirePermission permission={reportsReadPermission}>
                <InventoryReportPage />
              </RequirePermission>
            ),
          },
          {
            path: "reports/lots",
            element: (
              <RequirePermission permission={reportsReadPermission}>
                <LotStockReportPage />
              </RequirePermission>
            ),
          },
          {
            path: "reports/movements",
            element: (
              <RequirePermission permission={reportsReadPermission}>
                <MovementReportPage />
              </RequirePermission>
            ),
          },
          {
            path: "reports/orders-picking",
            element: (
              <RequirePermission permission={reportsReadPermission}>
                <OrderPickingReportPage />
              </RequirePermission>
            ),
          },
          {
            path: "reports/dispatch",
            element: (
              <RequirePermission permission={reportsReadPermission}>
                <DispatchReportPage />
              </RequirePermission>
            ),
          },
          {
            path: "reports/exceptions",
            element: (
              <RequirePermission permission={reportsReadPermission}>
                <ExceptionsReportPage />
              </RequirePermission>
            ),
          },
          {
            path: "reports/refill",
            element: (
              <RequirePermission permission={reportsReadPermission}>
                <RefillReportPage />
              </RequirePermission>
            ),
          },
          {
            path: "sales-intelligence",
            element: (
              <RequireAnyPermission permissions={[...salesIntelligencePermissions]}>
                <SalesIntelligencePage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "sales-commission",
            element: (
              <RequireAnyPermission permissions={[...salesCommissionPermissions]}>
                <SalesCommissionPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "sales-intelligence/salesperson",
            element: (
              <RequireAnyPermission permissions={[...salesIntelligencePermissions]}>
                <SalespersonReportPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "sales-intelligence/sku",
            element: (
              <RequireAnyPermission permissions={[...salesIntelligencePermissions]}>
                <SalesSkuReportPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "sales-intelligence/routes",
            element: (
              <RequireAnyPermission permissions={[...salesIntelligencePermissions]}>
                <SalesRouteReportPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "sales-intelligence/shops",
            element: (
              <RequireAnyPermission permissions={[...salesIntelligencePermissions]}>
                <SalesShopReportPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "sales-intelligence/shop-sku",
            element: (
              <RequireAnyPermission permissions={[...salesIntelligencePermissions]}>
                <SalesShopSkuReportPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "emails",
            element: (
              <RequireAnyPermission permissions={[...emailInboxNavPermissions]}>
                <EmailInboxPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "emails/:emailId",
            element: (
              <RequireAnyPermission permissions={[...emailInboxNavPermissions]}>
                <EmailDetailPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "po-intake",
            element: (
              <RequireAnyPermission permissions={[...poIntakeNavPermissions]}>
                <PoQueuePage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "po-intake/:documentId",
            element: (
              <RequireAnyPermission permissions={[...poIntakeNavPermissions]}>
                <PoReviewPage />
              </RequireAnyPermission>
            ),
          },
          { path: "settings", element: <SettingsPage /> },
          { path: "help", element: <HelpDeskPage /> },
          { path: "guide", element: <HelpManualPage /> },
          { path: "guide/:topicId", element: <HelpManualPage /> },
          {
            path: "statutory",
            element: (
              <RequireAnyPermission permissions={[...statutoryNavPermissions]}>
                <StatutoryConfigPage />
              </RequireAnyPermission>
            ),
          },
          // ALM: punch-based attendance; every screen needs attendance.read, and the sync and mapping need attendance.manage inside
          {
            path: "alm",
            element: (
              <RequirePermission permission={ATTENDANCE_READ}>
                <AlmHubPage />
              </RequirePermission>
            ),
          },
          {
            path: "alm/punch-attendance",
            element: (
              <RequirePermission permission={ATTENDANCE_READ}>
                <PunchAttendancePage />
              </RequirePermission>
            ),
          },
          {
            path: "alm/daily-register",
            element: (
              <RequirePermission permission={ATTENDANCE_READ}>
                <DailyRegisterPage />
              </RequirePermission>
            ),
          },
          {
            path: "alm/profile",
            element: (
              <RequireAnyPermission
                permissions={[LEAVE_READ, LEAVE_APPLY, LEAVE_APPROVE, ATTENDANCE_READ]}
              >
                <MyProfilePage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "alm/leave",
            element: (
              <RequireAnyPermission permissions={[LEAVE_APPLY, LEAVE_APPROVE]}>
                <ApplyLeavePage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "alm/leave-approvals",
            element: (
              // Redirect only. Rani reviews field leave by employee identity, not leave.approve.
              <RequireAnyPermission permissions={[LEAVE_APPLY, LEAVE_APPROVE]}>
                <LeaveApprovalsPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "alm/leave-audit",
            element: (
              // Same ALM/leave audience as Overview and Leave & Applications.
              <RequireAnyPermission
                permissions={[ATTENDANCE_READ, LEAVE_APPLY, LEAVE_APPROVE, LEAVE_READ]}
              >
                <LeaveAuditPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "alm/holidays",
            element: (
              <RequirePermission permission={LEAVE_READ}>
                <HolidayCalendarPage />
              </RequirePermission>
            ),
          },
          {
            path: "alm/staff-calendar",
            element: (
              <RequirePermission permission={ATTENDANCE_READ}>
                <StaffCalendarPage />
              </RequirePermission>
            ),
          },
          {
            path: "alm/attendance-verification",
            element: (
              <RequirePermission permission={ATTENDANCE_VERIFY}>
                <DeliveryAttendanceReviewPage />
              </RequirePermission>
            ),
          },
          {
            path: "alm/dash",
            element: (
              <RequireAnyPermission
                permissions={[ATTENDANCE_READ, LEAVE_READ, LEAVE_APPLY, LEAVE_APPROVE]}
              >
                <AlmDashPage />
              </RequireAnyPermission>
            ),
          },
          {
            path: "alm/corrections",
            element: (
              <RequirePermission permission={ATTENDANCE_READ}>
                <AttendanceCorrectionsPage />
              </RequirePermission>
            ),
          },
          {
            path: "alm/config",
            element: (
              <RequirePermission permission={ATTENDANCE_READ}>
                <AlmAttendanceConfigPage />
              </RequirePermission>
            ),
          },
          {
            path: "employees",
            element: (
              <RequirePermission permission="employees.read">
                <EmployeesPage />
              </RequirePermission>
            ),
          },
          {
            path: "employees/new",
            element: (
              <RequirePermission permission="employees.read">
                <NewEmployeePage />
              </RequirePermission>
            ),
          },
          {
            path: "employees/:employeeId",
            element: (
              <RequirePermission permission="employees.read">
                <EmployeeProfilePage />
              </RequirePermission>
            ),
          },
          {
            path: "employees/:employeeId/edit",
            element: (
              <RequirePermission permission="employees.read">
                <EditEmployeePage />
              </RequirePermission>
            ),
          },
          {
            path: "godowns",
            element: (
              <RequirePermission permission="employees.manage">
                <GodownsPage />
              </RequirePermission>
            ),
          },
          {
            path: "godowns/:godownId/zones",
            element: (
              <RequirePermission permission="employees.manage">
                <GodownZonesPage />
              </RequirePermission>
            ),
          },
          {
            path: "godowns/:godownId/zones/planned/:zoneKey",
            element: (
              <RequirePermission permission="employees.manage">
                <PlannedZonePreviewPage />
              </RequirePermission>
            ),
          },
          {
            path: "godowns/:godownId/zones/planned/:zoneKey/crates/:slot",
            element: (
              <RequirePermission permission="employees.manage">
                <PlannedCratePreviewPage />
              </RequirePermission>
            ),
          },
          {
            path: "godowns/:godownId/zones/:zoneId/crates/preview/:slot",
            element: (
              <RequirePermission permission="employees.manage">
                <PlannedCratePreviewPage />
              </RequirePermission>
            ),
          },
          {
            path: "godowns/:godownId/zones/:zoneId/crates",
            element: (
              <RequirePermission permission="employees.manage">
                <ZoneCratesPage />
              </RequirePermission>
            ),
          },
          {
            path: "godowns/:godownId/zones/:zoneId/crates/:crateId",
            element: (
              <RequirePermission permission="employees.manage">
                <CrateCapacityPage />
              </RequirePermission>
            ),
          },
          {
            path: "branches",
            element: <Navigate to="/godowns" replace />,
          },
          {
            path: "users-roles",
            element: (
              <RequirePermission permission="employees.manage">
                <UsersRolesPage />
              </RequirePermission>
            ),
          },
          {
            path: "audit",
            element: (
              <RequirePermission permission="audit.read">
                <AuditPage />
              </RequirePermission>
            ),
          },
          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ],
  },
]

/** Old GM verification detail URLs land on the shared receipt page. */
function LegacyReceiptVerificationRedirect() {
  const { receiptId = "" } = useParams()
  return <Navigate to={`/receiving/${receiptId}`} replace />
}

export const router = createBrowserRouter(appRouteObjects)
