import {
  ArrowLeftRight,
  Building2,
  Car,
  ChartColumn,
  ChartNoAxesCombined,
  CircleHelp,
  ClipboardCheck,
  History,
  Layers,
  LayoutDashboard,
  Library,
  MapPinned,
  Package,
  PackageOpen,
  PackagePlus,
  Send,
  RefreshCw,
  ScrollText,
  Settings,
  ShoppingCart,
  Store,
  Tags,
  TriangleAlert,
  Truck,
  UserRound,
  Users,
  Receipt,
  Route as RouteIcon,
  Mail,
  FileInput,
  Wallet,
  Banknote,
  BadgeIndianRupee,
  CalendarClock,
  CalendarDays,
  Fingerprint,
  Ticket,
  Landmark,
} from "lucide-react"
import {
  creditAdjustmentNavPermissions,
  debitNoteNavPermissions,
  invoiceNavPermissions,
  priceNavPermissions,
} from "@/lib/invoices/rules"
import { statutoryNavPermissions } from "@/lib/statutory/rules"
import { damageNavPermissions } from "@/lib/damage/rules"
import { collectionNavPermissions } from "@/lib/collections/rules"
import { reportsReadPermission } from "@/lib/reports/access"
import { salesIntelligencePermissions } from "@/lib/sales-intelligence/access"
import { salesCommissionPermissions } from "@/lib/sales-commission/access"
import { emailInboxNavPermissions } from "@/lib/emails/rules"
import { poIntakeNavPermissions } from "@/lib/po-intake/rules"
import {
  PURCHASING_GROUP,
  pettyCashNavPermissions,
  purchasingApprovalPermissions,
  purchasingNavPermissions,
} from "@/lib/purchasing/rules"
import {
  PAYROLL_GROUP,
  payrollNavPermissions,
} from "@/lib/payroll/rules"
import {
  COMMISSION_BATTA_GROUP,
  commissionBattaPermissions,
} from "@/lib/commission-batta/rules"
import type { AppNavItem, NavGroup } from "@/types/navigation"

export const navigationItems: AppNavItem[] = [
  {
    to: "/",
    label: "Overview",
    title: "Operations Dashboard",
    description:
      "Your warehouse operations at a glance. Authoritative snapshot counts for inventory, orders, packing, dispatch, and exceptions.",
    group: "Operations",
    icon: LayoutDashboard,
    end: true,
  },
  // ALM: punch-based attendance. Leave approvals stay limited until that chain ships.
  {
    to: "/alm",
    label: "ALM overview",
    title: "ALM Overview",
    description:
      "Attendance and leave management. Attendance mapping and the daily register are live.",
    group: "ALM",
    icon: Fingerprint,
    end: true,
    permission: "attendance.read",
  },
  {
    to: "/alm/punch-attendance",
    label: "Attendance mapping",
    title: "Attendance mapping",
    description:
      "Sync punches from the eTimeTrack devices and map device user IDs to employees.",
    group: "ALM",
    icon: Fingerprint,
    permission: "attendance.read",
  },
  {
    to: "/alm/daily-register",
    label: "Daily register",
    title: "Daily register",
    description: "In and out punches for mapped employees on one IST day.",
    group: "ALM",
    icon: CalendarDays,
    permission: "attendance.read",
    // Covered by ALM Overview KPIs, recent punches, and Register actions — keep the route.
    hideInSidebar: true,
  },
  {
    to: "/alm/profile",
    label: "Profile",
    title: "Profile",
    description: "Your punch-in record, leave balance, and attendance calendar.",
    group: "ALM",
    icon: UserRound,
    anyPermissions: ["leave.read", "leave.apply", "leave.approve", "attendance.read"],
    // Opened from the profile shortcut at the bottom of the sidebar.
    hideInSidebar: true,
  },
  {
    to: "/alm/dash",
    label: "ALM Dash",
    title: "ALM Dash",
    description:
      "Per-employee attendance and leave dashboard with calendar, day punches, KPIs, and punch-in graphs.",
    group: "ALM",
    icon: CalendarDays,
    anyPermissions: ["attendance.read", "leave.read", "leave.apply", "leave.approve"],
  },
  {
    to: "/alm/attendance-verification",
    label: "Attendance verification",
    title: "Attendance verification",
    description:
      "Accounts verifies Driver and Helper delivery selfies before they count as attendance.",
    group: "ALM",
    icon: ClipboardCheck,
    permission: "attendance.verify",
  },
  {
    to: "/alm/leave",
    label: "Leave & Applications",
    title: "Leave & Applications",
    description: "Apply for leave and (Admin) review approvals in one module.",
    group: "ALM",
    icon: ClipboardCheck,
    anyPermissions: ["leave.apply", "leave.approve"],
  },
  {
    // Legacy URL kept for bookmarks; redirects into Leave & Applications.
    to: "/alm/leave-approvals",
    label: "Leave approvals",
    title: "Leave approvals",
    description: "Admin review of pending leave.",
    group: "ALM",
    icon: ClipboardCheck,
    // Same gate as /alm/leave. Field review is the EMP-0010 login, not a separate role.
    anyPermissions: ["leave.apply", "leave.approve"],
    hideInSidebar: true,
  },
  {
    // Opened from ALM Overview Actions. Hidden so ALM stays a short sidebar list.
    to: "/alm/leave-audit",
    label: "Leave audit",
    title: "Leave audit",
    description: "History of leave sent for approval and who decided it.",
    group: "ALM",
    icon: History,
    anyPermissions: ["attendance.read", "leave.apply", "leave.approve", "leave.read"],
    hideInSidebar: true,
  },
  {
    to: "/alm/staff-calendar",
    label: "Staff calendar",
    title: "Staff calendar",
    description: "Per-employee month view of punches, leave, offs, and holidays.",
    group: "ALM",
    icon: CalendarDays,
    permission: "attendance.read",
  },
  {
    to: "/alm/holidays",
    label: "Holiday calendar",
    title: "Holiday calendar",
    description: "Mark and monitor company holidays by year.",
    group: "ALM",
    icon: CalendarDays,
    permission: "leave.read",
  },
  {
    to: "/alm/corrections",
    label: "Attendance corrections",
    title: "Attendance corrections",
    description: "Audit trail of manual attendance and punch-time changes.",
    group: "ALM",
    icon: ScrollText,
    permission: "attendance.read",
  },
  {
    to: "/alm/config",
    label: "Attendance config",
    title: "Attendance config",
    description: "Mercy minutes, monthly mercy count, and half-LOP window.",
    group: "ALM",
    icon: Settings,
    permission: "attendance.read",
  },
  {
    to: "/emails",
    label: "Email inbox",
    title: "Email inbox",
    description:
      "Mail received at jeffin@hashadz.com, read live from Gmail, plus purchase orders extracted from attachments.",
    group: "Operations",
    icon: Mail,
    anyPermissions: [...emailInboxNavPermissions],
  },
  {
    // Queue UI lives under Email inbox (Show → Purchase orders). Keep the route for
    // review URLs and bookmarks; hide the duplicate Operations sidebar entry.
    to: "/po-intake",
    label: "Purchase orders",
    title: "Purchase orders",
    description:
      "Review purchase orders extracted from email attachments, then create a draft shop order.",
    group: "Operations",
    icon: FileInput,
    anyPermissions: [...poIntakeNavPermissions],
    hideInSidebar: true,
  },
  {
    to: "/orders",
    label: "Orders",
    title: "Orders",
    description:
      "Create, submit, and track shop orders through delivery. Approval happens in Order verification.",
    group: "Operations",
    icon: ShoppingCart,
    anyPermissions: ["orders.capture", "orders.verify", "operations.monitor"],
  },
  {
    to: "/orders/verification",
    label: "Order verification",
    title: "Order verification",
    description:
      "Accounts reviews submitted shop orders, then verifies or holds them. Inventory does not change here.",
    group: "Operations",
    icon: ClipboardCheck,
    permission: "orders.verify",
  },
  {
    to: "/collections",
    label: "Collection",
    title: "Collection",
    description:
      "Route shops, fully delivered order amounts, cash collected, and the outstanding shop tab.",
    group: "Operations",
    icon: Banknote,
    anyPermissions: [...collectionNavPermissions],
  },

  // Packing queue removed from navigation. Godown pick/allocate still lives at /picking/*
  // (linked from Delivery plan run sheets and order detail) — do not delete those routes.
  {
    to: "/dispatch",
    label: "Dispatch",
    title: "Dispatch",
    description:
      "Delivery plan crew and vehicle are used at dispatch; Store Keeper confirms handover so stock deducts once.",
    group: "Operations",
    icon: Send,
    anyPermissions: [
      "dispatch.view",
      "dispatch.confirm",
      "deliveries.assign",
      "operations.monitor",
    ],
  },
  {
    to: "/delivery-runs",
    label: "Delivery runs",
    title: "Delivery runs",
    description:
      "Assigned physical deliveries, proof of delivery, and failed-delivery exceptions.",
    group: "Operations",
    icon: Truck,
    anyPermissions: [
      "deliveries.execute",
      "deliveries.assign",
      "deliveries.return_view",
      "dispatch.view",
      "operations.monitor",
    ],
  },
  {
    to: "/invoices",
    label: "Invoice notes",
    title: "Invoice notes",
    description:
      "Prepare tax invoices from confirmed dispatch, send the driver copy, and print the bill. The invoice number comes from Tally.",
    group: "Operations",
    icon: Receipt,
    anyPermissions: [...invoiceNavPermissions],
  },
  {
    to: "/credit-adjustments",
    label: "Credit adjustments",
    title: "Credit adjustments",
    description:
      "Accounts previews of internal credit adjustments from verified customer returns. These are not GST credit notes.",
    group: "Operations",
    icon: Receipt,
    anyPermissions: [...creditAdjustmentNavPermissions],
  },
  {
    to: "/debit-notes",
    label: "Debit notes",
    title: "Debit notes",
    description:
      "Accounts debit notes for verified shop returns. Issue and give the copy to the shopkeeper.",
    group: "Operations",
    icon: Receipt,
    anyPermissions: [...debitNoteNavPermissions],
  },
  {
    to: "/deliveries",
    label: "Delivery notes",
    title: "Delivery notes",
    description:
      "Office Manager creates delivery notes from verified orders; sent notes feed prior-day run sheets for the Store Keeper.",
    group: "Operations",
    icon: ScrollText,
    anyPermissions: [
      "delivery_notes.issue",
      "delivery_notes.schedule",
      "delivery_runs.receive",
      "operations.monitor",
    ],
  },
  {
    // OM: prior-day DNs by route/salesperson + vehicle/crew on Dispatch; GM: receive run sheets and load.
    to: "/delivery-plan",
    label: "Delivery plan",
    title: "Delivery plan",
    description:
      "Allocate verified orders to route days, create notes, send them to the Store Keeper the day before delivery, and assign vehicle and crew.",
    group: "Operations",
    icon: CalendarClock,
    anyPermissions: [
      "delivery_notes.issue",
      "delivery_notes.schedule",
      "delivery_runs.manage",
      "delivery_runs.receive",
      "operations.monitor",
    ],
  },
  {
    to: "/damage",
    label: "Damage Management",
    title: "Damage Management",
    description:
      "Authorized damage reports, verification queues, and stock isolation status.",
    group: "Operations",
    icon: TriangleAlert,
    anyPermissions: [...damageNavPermissions],
  },
  {
    to: "/receiving",
    label: "Receiving",
    title: "Stock Receiving",
    description:
      "Record supplier deliveries and verify accepted carton cases before they enter inventory.",
    group: "Operations",
    icon: PackageOpen,
    anyPermissions: [
      "receiving.execute",
      "receiving.verify",
      "operations.monitor",
    ],
  },
  {
    to: "/stock-verification",
    label: "Daily count",
    title: "Daily Stock Verification",
    description:
      "Store Keeper counts selected crates against a frozen snapshot, then reviews and closes.",
    group: "Operations",
    icon: ClipboardCheck,
    anyPermissions: [
      "stock.verify",
      "stock.count_assist",
      "stock.count.start",
      "stock.count.submit",
      "operations.monitor",
    ],
  },
  {
    // Kept off the sidebar for now — daily count / lot reconciliation cover ops
    // counting. Routes stay for deep links from verification detail.
    to: "/stock-adjustments",
    label: "Adjustments",
    title: "Stock adjustments",
    description:
      "Request, approve, and post a reviewed stock discrepancy without editing the ledger.",
    group: "Operations",
    icon: ClipboardCheck,
    anyPermissions: [
      "stock.adjustment.request",
      "stock.adjustment.post",
      "stock.adjustment.approve_exceptional",
      "operations.monitor",
      "stock.read",
    ],
    hideInSidebar: true,
  },
  {
    // Off the sidebar for now — supplier replenishment UI stays reachable by URL
    // (/refill, /reports/refill) when you decide to reopen it.
    to: "/refill",
    label: "Refill",
    title: "Stock Refill",
    description:
      "Accounts prepares supplier replenishment requests. Admin approval is not a stock receipt.",
    group: "Operations",
    icon: RefreshCw,
    anyPermissions: ["refill.request", "refill.approve"],
    hideInSidebar: true,
  },
  // Purchasing & Cost: exactly five entries. Categories are an inline Admin action on Tickets,
  // so there is deliberately no Settings, Vendors, Budgets or Reports entry here.
  {
    to: "/purchasing",
    label: "Overview",
    title: "Purchasing & Cost",
    description:
      "Requests for goods and services, approvals and spending, kept traceable.",
    group: PURCHASING_GROUP,
    icon: Wallet,
    end: true,
    anyPermissions: [...purchasingNavPermissions],
  },
  {
    to: "/purchasing/tickets",
    label: "Procurement",
    title: "Procurement",
    description:
      "Accounts raises purchase requests. Admin approves them, then Accounts can buy what was approved.",
    group: PURCHASING_GROUP,
    icon: Ticket,
    anyPermissions: [...purchasingNavPermissions],
  },
  {
    to: "/purchasing/approvals",
    label: "Approvals",
    title: "Approvals",
    description: "Admin approve or reject submitted procurement requests.",
    group: PURCHASING_GROUP,
    icon: ClipboardCheck,
    anyPermissions: [...purchasingApprovalPermissions],
  },
  {
    to: "/purchasing/petty-cash",
    label: "Petty Cash",
    title: "Petty Cash",
    description: "Cash held for small day-to-day spending.",
    group: PURCHASING_GROUP,
    icon: Banknote,
    anyPermissions: [...pettyCashNavPermissions],
  },
  // Recurring Costs stays off the sidebar until the screen is ready to reopen.
  {
    to: "/inventory",
    label: "Inventory",
    title: "Inventory",
    description:
      "Whole carton cases by crate. Balances change only through posted transactions.",
    group: "Stock",
    icon: Package,
    permission: "stock.read",
    end: true,
  },
  {
    to: "/inventory/lots",
    label: "Lot stock",
    title: "Lot stock",
    description: "Lot-attributed carton cases by crate. This is not the lot stock report.",
    group: "Stock",
    icon: Layers,
    permission: "stock.read",
  },
  {
    to: "/inventory/opening",
    label: "Opening stock",
    title: "Opening stock",
    description: "Post a one-time opening quantity into an active crate.",
    group: "Stock",
    icon: PackagePlus,
    permission: "stock.opening.post",
  },
  {
    to: "/inventory/transfers",
    label: "Transfers",
    title: "Stock transfers",
    description: "Move carton cases between crates in the same godown.",
    group: "Stock",
    icon: ArrowLeftRight,
    permission: "stock.transfer.post",
  },
  {
    to: "/inventory/history",
    label: "History",
    title: "Stock history",
    description: "Read posted opening stock and crate transfers.",
    group: "Stock",
    icon: History,
    permission: "stock.read",
  },
  {
    to: "/masters/products",
    label: "Products",
    title: "Products",
    description: "Product names and SKUs. Quantities are not stored here.",
    group: "Master data",
    icon: Package,
    permission: "products.read",
  },
  {
    to: "/masters/categories",
    label: "Categories",
    title: "Categories",
    description: "Optional product groups. Categories are not hierarchical.",
    group: "Master data",
    icon: Tags,
    permission: "products.read",
  },
  {
    to: "/masters/suppliers",
    label: "Suppliers",
    title: "Suppliers",
    description: "Supplier companies. A product has at most one supplier.",
    group: "Master data",
    icon: Store,
    permission: "suppliers.read",
  },
  {
    to: "/masters/shops",
    label: "Shops",
    title: "Shops",
    description: "Customer shops you are allowed to see.",
    group: "Master data",
    icon: ShoppingCart,
    permission: "shops.read",
  },
  {
    to: "/masters/routes",
    label: "Routes",
    title: "Routes",
    description:
      "Sales-visit routes by route list (Tom, Liji, Mahin Manoj, Arun), with each route's shops in visit order.",
    group: "Master data",
    icon: RouteIcon,
    permission: "shops.read",
  },
  {
    to: "/masters/locations",
    label: "Locations",
    title: "Godown locations",
    description: "Browse godowns, zones, and crates for every site you can access.",
    group: "Master data",
    icon: MapPinned,
    permission: "locations.read",
  },
  {
    to: "/masters/prices",
    label: "Prices",
    title: "Selling prices",
    description: "INR selling prices by product, with optional shop-specific overrides. No GST.",
    group: "Master data",
    icon: Receipt,
    anyPermissions: [...priceNavPermissions],
  },
  {
    to: "/masters/vehicles",
    label: "Vehicles",
    title: "Vehicles",
    description: "Delivery vehicles for assignment. Inactive vehicles stay in history.",
    group: "Master data",
    icon: Car,
    permission: "vehicles.view",
  },
  {
    to: "/masters",
    label: "Masters",
    title: "Master data",
    description: "Products, suppliers, shops, godown locations, and vehicles.",
    group: "Master data",
    icon: Library,
    end: true,
    // The Master data section already lists each master, so the overview link is not shown.
    hideInSidebar: true,
    anyPermissions: [
      "products.read",
      "suppliers.read",
      "shops.read",
      "locations.read",
      "vehicles.view",
      ...priceNavPermissions,
    ],
  },
  {
    to: "/payroll",
    label: "Overview",
    title: "Payroll",
    description:
      "Owner oversight for pay packages and employee salary statements.",
    group: PAYROLL_GROUP,
    icon: Landmark,
    end: true,
    anyPermissions: [...payrollNavPermissions],
  },
  {
    to: "/payroll/approval",
    label: "Payroll approval",
    title: "Payroll approval",
    description:
      "Review payrolls sent for Admin approval.",
    group: PAYROLL_GROUP,
    icon: ClipboardCheck,
    anyPermissions: [...payrollNavPermissions],
  },
  {
    to: "/payroll/employees",
    label: "Pay packages",
    title: "Payroll employees",
    description: "Basic, DA, HRA, travel and food packages for active staff.",
    group: PAYROLL_GROUP,
    icon: Users,
    anyPermissions: [...payrollNavPermissions],
  },
  {
    to: "/commission-batta",
    label: "Commission & Batta",
    title: "Commission & Batta",
    description:
      "Monthly sales, collection, delivery and overtime, calculated from deliveries and punches.",
    group: COMMISSION_BATTA_GROUP,
    icon: BadgeIndianRupee,
    anyPermissions: [...commissionBattaPermissions],
  },
  {
    to: "/commission-batta/config",
    label: "Config",
    title: "Commission & Batta config",
    description: "Rates and shop rules used for monthly commission.",
    group: COMMISSION_BATTA_GROUP,
    icon: Settings,
    anyPermissions: [...commissionBattaPermissions],
  },
  {
    to: "/reports",
    label: "Reports",
    title: "Reports",
    description:
      "Read-only operational dashboards, inventory, movements, orders, dispatch, refill, and exceptions.",
    group: "Reports",
    icon: ChartColumn,
    permission: reportsReadPermission,
  },
  {
    to: "/sales-intelligence",
    label: "Sales Intelligence",
    title: "Sales Intelligence",
    description:
      "Delivered-case volume by salesperson, SKU, sales route, and shop. Separate from warehouse Reports.",
    group: "Administration",
    icon: ChartNoAxesCombined,
    anyPermissions: [...salesIntelligencePermissions],
  },
  {
    // Off the sidebar for now; /sales-commission stays for deep links.
    to: "/sales-commission",
    label: "Sales Commission",
    title: "Sales Commission",
    description:
      "INR invoice-value targets and commission rates. Progress counts only after successful delivery with a reviewed invoice.",
    group: "Reports",
    icon: ChartColumn,
    anyPermissions: [...salesCommissionPermissions],
    hideInSidebar: true,
  },
  {
    // Any signed-in godown user can open the full manual. No role filter.
    // The footer Help manual link is the entry point; keep the route for titles.
    to: "/guide",
    label: "Help manual",
    title: "Help manual",
    description:
      "Step-by-step user manuals for order to delivery, damage, receiving, and daily stock verification.",
    group: "Administration",
    icon: CircleHelp,
    hideInSidebar: true,
  },
  {
    // Every signed-in role can send a change or recommendation. Developer sees the inbox.
    to: "/help",
    label: "Help",
    title: "Help",
    description:
      "Send a change or recommendation to the developing team.",
    group: "Help",
    icon: CircleHelp,
  },
  {
    to: "/statutory",
    label: "Statutory",
    title: "Statutory configuration",
    description:
      "GST identity, HSN, and invoice policy drafts. Tax invoice issuance stays disabled.",
    group: "Administration",
    icon: Receipt,
    anyPermissions: [...statutoryNavPermissions],
  },
  {
    to: "/employees",
    label: "Employees",
    title: "Employees",
    description: "Profiles, roles, and godown assignments.",
    group: "Administration",
    icon: Users,
    permission: "employees.read",
  },
  {
    to: "/godowns",
    label: "Godowns",
    title: "Godowns",
    description:
      "Physical warehouses. Workflow branches from the blueprint are not listed here.",
    group: "Administration",
    icon: Building2,
    // Every signed-in role can open the warehouse map. Create and activate stay on branches.manage.
  },
  {
    to: "/audit",
    label: "Audit",
    title: "Audit history",
    description: "Security events recorded by privileged changes.",
    group: "Administration",
    icon: ScrollText,
    permission: "audit.read",
  },
  {
    to: "/users-roles",
    label: "Users & role",
    title: "Users & role",
    description:
      "People who can sign in, and the roles currently assigned to them.",
    group: "Administration",
    icon: UserRound,
    permission: "employees.manage",
  },
  {
    // Last sidebar entry so account settings stay at the bottom of Administration.
    to: "/settings",
    label: "Settings",
    title: "Settings",
    description: "Account details and app updates for this workspace.",
    group: "Administration",
    icon: Settings,
  },
]

export const navigationGroups: NavGroup[] = [
  "Operations",
  "ALM",
  PURCHASING_GROUP,
  PAYROLL_GROUP,
  COMMISSION_BATTA_GROUP,
  "Stock",
  "Master data",
  "Reports",
  "Administration",
  "Help",
]

/** Detail routes kept out of the sidebar but known to the shell. */
// /payroll/employees/:id and /payroll/runs/:id are covered by prefix matching.

/** Routes that exist but are not sidebar entries. */
const EXTRA_APP_PREFIXES = [
  "/branches",
  "/purchasing/recurring",
  // Payroll run / query / audit screens stay reachable by URL after the tabs were removed.
  "/payroll/runs",
  "/payroll/queries",
  "/payroll/audit",
]

const knownAppPrefixes = [
  ...new Set(
    navigationItems
      .map((item) => item.to)
      .filter((path) => path !== "/")
      .concat(EXTRA_APP_PREFIXES),
  ),
]

/**
 * True when the path is a real SherlysOS screen (including detail URLs under a nav prefix).
 * Unknown paths should show the 404 page instead of the sign-in redirect.
 */
export function isKnownAppPath(pathname: string) {
  if (pathname === "/") return true
  return knownAppPrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

export function findNavigationItem(pathname: string) {
  const matches = navigationItems.filter((item) => {
    if (item.to === "/") {
      return pathname === "/"
    }
    return pathname === item.to || pathname.startsWith(`${item.to}/`)
  })
  return matches.sort((left, right) => right.to.length - left.to.length)[0]
}
