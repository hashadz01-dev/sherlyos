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
        tone === "sidebar" && "bg-amber-400 text-[#0e1c33]",
        tone === "onDark" && "bg-amber-400 text-[#0e1c33]",
        tone === "tab" && "bg-brand text-white",
        className,
      )}
      aria-hidden="true"
    >
      {label}
    </span>
  )
}
