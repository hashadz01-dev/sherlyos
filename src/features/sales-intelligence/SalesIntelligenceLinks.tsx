import { NavLink } from "react-router"
import { cn } from "cn"
import { useAccess } from "@/lib/access/use-access"
import { canAny } from "@/lib/reports/access"
import { salesIntelligencePermissions } from "@/lib/sales-intelligence/access"

const links = [
  { to: "/sales-intelligence", label: "All reports", end: true },
  { to: "/sales-intelligence/salesperson", label: "Salesperson" },
  { to: "/sales-intelligence/sku", label: "Best-selling SKUs" },
  { to: "/sales-intelligence/routes", label: "Routes / areas" },
  { to: "/sales-intelligence/shops", label: "Shop-wise" },
  { to: "/sales-intelligence/shop-sku", label: "Shop × SKU" },
]

/** Sub-nav shared by the Sales Intelligence hub and detail reports. */
export function SalesIntelligenceLinks() {
  const access = useAccess()
  if (access.loading || !canAny(access, salesIntelligencePermissions)) {
    return null
  }

  return (
    <nav aria-label="Sales Intelligence" className="mb-6 flex flex-wrap gap-2">
      {links.map((link) => (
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
