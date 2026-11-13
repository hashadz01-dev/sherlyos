import { Link } from "react-router"
import { PageHeader } from "@/components/shared/PageHeader"
import { SalesIntelligenceLinks } from "@/features/sales-intelligence/SalesIntelligenceLinks"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { canAny } from "@/lib/reports/access"
import { salesIntelligencePermissions } from "@/lib/sales-intelligence/access"

const cards = [
  {
    to: "/sales-intelligence/salesperson",
    title: "Salesperson performance",
    description:
      "Delivered cases, shops served, and SKUs by order creator after proof of delivery.",
  },
  {
    to: "/sales-intelligence/sku",
    title: "Best-selling products",
    description: "SKU ranking by delivered carton cases across authorized godowns.",
  },
  {
    to: "/sales-intelligence/routes",
    title: "Route / area report",
    description:
      "Volume by primary sales-visit route. Shops without a route appear as unassigned.",
  },
  {
    to: "/sales-intelligence/shops",
    title: "Shop-wise report",
    description: "Delivered volume per shop with route and order counts. Links to shop detail.",
  },
  {
    to: "/sales-intelligence/shop-sku",
    title: "Best-selling SKU by shop",
    description: "Top products inside each shop — delivered cases after POD.",
  },
]

/**
 * Sales Intelligence hub — commercial volume, separate from warehouse Reports.
 * Metric is delivered cases from dispatch outcome lines, not invoice amounts.
 */
export function SalesIntelligencePage() {
  useDocumentTitle("Sales Intelligence")
  const access = useAccess()
  const allowed = canAny(access, salesIntelligencePermissions)

  return (
    <section>
      <PageHeader
        title="Sales Intelligence"
        description="Read-only sales volume by salesperson, SKU, route, and shop. Figures are delivered carton cases after proof of delivery — not invoice amounts or ordered demand."
      />
      <SalesIntelligenceLinks />
      {!access.loading && !allowed ? (
        <p role="alert" className="text-sm text-destructive">
          You do not have permission to view Sales Intelligence.
        </p>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        {cards.map((card) => (
          <Link
            key={card.to}
            to={card.to}
            className="rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/80 hover:ring-slate-300"
          >
            <h2 className="text-base font-semibold">{card.title}</h2>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{card.description}</p>
          </Link>
        ))}
      </div>
    </section>
  )
}
