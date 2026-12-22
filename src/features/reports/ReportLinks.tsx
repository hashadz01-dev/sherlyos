import { NavLink } from "react-router"
import { cn } from "cn"
import { useAccess } from "@/lib/access/use-access"
import { reportsReadPermission } from "@/lib/reports/access"

const links = [
  {
    to: "/reports",
    label: "All reports",
    end: true,
  },
  {
    to: "/reports/inventory",
    label: "Inventory",
  },
  {
    to: "/reports/lots",
    label: "Lots",
  },
  {
    to: "/reports/movements",
    label: "Movements",
  },
  {
    to: "/reports/orders-picking",
    label: "Orders & packing",
  },
  {
    to: "/reports/dispatch",
    label: "Dispatch & delivery",
  },
  {
    to: "/reports/exceptions",
    label: "Exceptions",
  },
  {
    to: "/reports/refill",
    label: "Refill",
  },
]

export function ReportLinks() {
  const access = useAccess()
  // Accounts and Admin hold reports.read; other roles never reach these links.
  const visible = links.filter(() => !access.loading && access.can(reportsReadPermission))

  return (
    <nav aria-label="Reports" className="mb-6 flex flex-wrap gap-2">
      {visible.map((link) => (
        <NavLink
          key={link.to}
          to={link.to}
          end={link.end}
          className={({ isActive }) =>
            cn(
              "rounded-full px-3 py-1.5 text-sm font-medium ring-1 ring-slate-200",
              isActive ? "bg-slate-900 text-white" : "bg-white text-slate-700",
            )
          }
        >
          {link.label}
        </NavLink>
      ))}
    </nav>
  )
}
