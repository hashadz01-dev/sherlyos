/**
 * Shared shell for ALM screens that are not built yet (kept for future placeholders).
 * Attendance corrections now live in AttendanceCorrectionsPage.
 */
import type { LucideIcon } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { PageHeader } from "@/components/shared/PageHeader"
import { useDocumentTitle } from "@/hooks/use-document-title"

/**
 * Shared shell for an ALM screen that is not built yet.
 * @param props - Titles, copy, and the empty-state icon
 * @returns Page with an empty state
 */
export function AlmPlaceholderPage({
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
