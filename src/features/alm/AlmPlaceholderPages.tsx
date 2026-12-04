/**
 * ALM screens that need data the app does not have yet (leave, LOP, corrections workflow).
 * They stay empty on purpose: no sample rows, no counts, and no buttons that do nothing.
 */
import type { LucideIcon } from "lucide-react"
import { CalendarClock, ScrollText } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { PageHeader } from "@/components/shared/PageHeader"
import { useDocumentTitle } from "@/hooks/use-document-title"

/**
 * Shared shell for an ALM screen that is not built yet.
 * @param props - Titles, copy, and the empty-state icon
 * @returns Page with an empty state
 */
function AlmPlaceholderPage({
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

export function LeaveAndLopPage() {
  return (
    <AlmPlaceholderPage
      title="Leave and LOP"
      description="Leave balances and loss-of-pay days, worked out from punches and approved leave."
      emptyTitle="Leave and LOP are not available yet"
      emptyDescription="Leave types, balances and the loss-of-pay rules arrive in a later milestone."
      icon={CalendarClock}
    />
  )
}

export function AttendanceCorrectionsPage() {
  return (
    <AlmPlaceholderPage
      title="Attendance corrections"
      description="Audit trail of manual attendance and punch-time changes."
      emptyTitle="Corrections are not available yet"
      emptyDescription="The correction log is written when attendance changes are made through the app, which arrives in a later milestone."
      icon={ScrollText}
    />
  )
}
