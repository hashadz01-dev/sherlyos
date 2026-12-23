import { cn } from "cn"
import { formatNavCount } from "@/lib/notifications/nav-counts"

export type CountBadgeTone = "sidebar" | "tab" | "onDark"

/**
 * Rounded pending-count pill. Hidden when the queue is empty so idle
 * modules stay quiet.
 */
export function CountBadge({
  count,
  tone = "tab",
  className,
}: {
  count: number
  tone?: CountBadgeTone
  className?: string
}) {
  if (count <= 0) return null
  const label = formatNavCount(count)
  return (
    <span
      className={cn(
        "inline-flex h-[1.125rem] min-w-[1.125rem] shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none tabular-nums",
        // Sidebar uses the same sky accent as the active menu bar, so the pill sits in the blue shell.
        tone === "sidebar" && "bg-[var(--sidebar-accent-bar,#9ad8ff)] text-[#04326c]",
        tone === "onDark" && "bg-white text-[#0a5cb0]",
        tone === "tab" && "bg-brand text-white",
        className,
      )}
      aria-hidden="true"
    >
      {label}
    </span>
  )
}
