import { Link } from "react-router"
import { Wallet } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { purchasingPermissions } from "@/lib/purchasing/rules"

/**
 * Purchasing & Cost landing page. It deliberately shows no totals: spending figures need
 * approved tickets and recorded expenses, which arrive in later milestones. An unavailable
 * figure is never shown as zero.
 */
export function PurchasingOverviewPage() {
  useDocumentTitle("Purchasing & Cost")
  const { can } = useAccess()

  return (
    <section className="min-w-0">
      <PageHeader
        title="Purchasing & Cost"
        description="Raise requests for goods and services, get them approved, and keep every rupee traceable."
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link to="/purchasing/tickets">Open tickets</Link>
            </Button>
            {can(purchasingPermissions.ticketCreate) ? (
              <Button asChild>
                <Link to="/purchasing/tickets/new">New ticket</Link>
              </Button>
            ) : null}
          </div>
        }
      />
      <div className="rounded-2xl bg-card ring-1 ring-border">
        <EmptyState
          icon={Wallet}
          title="No spending figures yet"
          description="Totals for approved spend, expenses and payments will appear here once approvals and expense recording are available. Tickets can be raised now."
        />
      </div>
    </section>
  )
}
