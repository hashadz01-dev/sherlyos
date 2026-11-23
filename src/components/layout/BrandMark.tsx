import { Link } from "react-router"
import { cn } from "cn"

/**
 * Product name mark for shell and login. Wordmark image removed — text only.
 * Login uses stacked `lg` so title and subtitle share one left edge.
 */
const sizes = {
  compact: {
    layout: "row" as const,
    gap: "gap-2",
    title: "truncate text-sm sm:text-base",
    subtitle: "text-xs",
  },
  default: {
    layout: "row" as const,
    gap: "gap-3",
    title: "text-lg",
    subtitle: "text-xs",
  },
  lg: {
    layout: "stack" as const,
    gap: "gap-3",
    title: "text-3xl sm:text-4xl",
    subtitle: "text-sm sm:text-base",
  },
} as const

export function BrandMark({
  compact = false,
  size,
  tone = "light",
  onNavigate,
}: {
  compact?: boolean
  /** Prefer `size` for new call sites. `compact` maps to size compact. */
  size?: keyof typeof sizes
  tone?: "light" | "dark"
  /** Closes the mobile sheet after the brand is used as a home link. */
  onNavigate?: () => void
}) {
  const scale = sizes[size ?? (compact ? "compact" : "default")]
  const stacked = scale.layout === "stack"

  return (
    <Link
      to="/"
      onClick={onNavigate}
      className={cn(
        "flex min-w-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
        stacked ? "flex-col items-start" : "flex-row items-center",
        scale.gap,
        tone === "light" && "focus-visible:outline-white",
      )}
    >
      <div className="min-w-0">
        <p
          className={cn(
            "font-semibold tracking-tight",
            scale.title,
            tone === "light" ? "text-white" : "text-navy",
          )}
        >
          SherlysOS
        </p>
        {compact || size === "compact" ? null : (
          <p
            className={cn(
              scale.subtitle,
              tone === "light" ? "text-white/60" : "text-muted-foreground",
            )}
          >
            Operations workspace
          </p>
        )}
      </div>
    </Link>
  )
}
