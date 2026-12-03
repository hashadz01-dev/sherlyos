import type { LucideIcon } from "lucide-react"
import { Banknote, CalendarClock, ClipboardCheck } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { PageHeader } from "@/components/shared/PageHeader"
import { useDocumentTitle } from "@/hooks/use-document-title"

/**
 * Screens that exist in the menu but are not built yet. They stay empty on purpose:
 * no sample rows, no counts, and no actions that would do nothing.
 */
function PlaceholderPage({
  title,
  description,
  emptyTitle,
  emptyDescription,
  icon,
}: {
  title: string
  description: string
  emptyTitle: string
  emptyDescription: string
  icon: LucideIcon
}) {
  useDocumentTitle(title)
  return (
    <section className="min-w-0">
      <PageHeader title={title} description={description} />
      <div className="rounded-2xl bg-card ring-1 ring-border">
        <EmptyState icon={icon} title={emptyTitle} description={emptyDescription} />
      </div>
    </section>
  )
}

export function ApprovalsPage() {
  return (
    <PlaceholderPage
      title="Approvals"
      description="Admin decisions on submitted requests."
      emptyTitle="Approvals are not available yet"
      emptyDescription="Submitted tickets wait for Admin review. The approval queue arrives in the next milestone."
      icon={ClipboardCheck}
    />
  )
}

export function PettyCashPage() {
  return (
    <PlaceholderPage
      title="Petty Cash"
      description="Cash held for small day-to-day spending."
      emptyTitle="Petty cash is not available yet"
      emptyDescription="Cash accounts, top-ups and reconciliation arrive in a later milestone."
      icon={Banknote}
    />
  )
}

export function RecurringCostsPage() {
  return (
    <PlaceholderPage
      title="Recurring Costs"
      description="Rent, utilities and other costs that repeat."
      emptyTitle="Recurring costs are not available yet"
      emptyDescription="Recurring cost plans and their due dates arrive in a later milestone."
      icon={CalendarClock}
    />
  )
}
