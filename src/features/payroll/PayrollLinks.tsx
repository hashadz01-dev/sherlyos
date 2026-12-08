import { NavLink } from "react-router"
import { cn } from "cn"

const links = [
  { to: "/payroll", label: "Home", end: true },
  { to: "/payroll/runs", label: "Runs" },
  { to: "/payroll/employees", label: "Employees" },
  { to: "/payroll/queries", label: "Queries" },
  { to: "/payroll/audit", label: "Audit" },
] as const

/** Sub-nav shared by Payroll screens (KMCT Home / Runs / Queries pattern). */
export function PayrollLinks() {
  return (
    <nav
      aria-label="Payroll sections"
      className="flex flex-wrap gap-1 rounded-xl bg-slate-100/80 p-1"
    >
      {links.map((link) => (
        <NavLink
          key={link.to}
          to={link.to}
          end={"end" in link ? link.end : false}
          className={({ isActive }) =>
            cn(
              "rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 transition-colors",
              isActive && "bg-white text-navy shadow-sm",
            )
          }
        >
          {link.label}
        </NavLink>
      ))}
    </nav>
  )
}
