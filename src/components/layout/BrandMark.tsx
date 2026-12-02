import { Link } from "react-router"
import { cn } from "cn"

/** Cache-bust so browsers/PWA do not keep a prior failed or removed mark. */
export const brandLogoSrc = "/branding/sherlys-logo.png?v=5"

/**
 * Login uses stacked `lg` so the wordmark and product name share one left edge.
 * Shell sizes stay a compact horizontal pair.
 */
const sizes = {
  compact: {
    layout: "row" as const,
    gap: "gap-2",
    // Narrower mark so menu + logo + actions fit phone top bars.
    logo: "h-7 w-[4.75rem] sm:h-8 sm:w-[5.75rem]",
    title: "truncate text-sm sm:text-base",
    subtitle: "text-xs",
  },
  default: {
    layout: "row" as const,
    gap: "gap-3",
    logo: "h-10 w-[7.25rem]",
    title: "text-lg",
    subtitle: "text-xs",
  },
  lg: {
    layout: "stack" as const,
    gap: "gap-3",
    logo: "h-14 w-[11rem] sm:h-16 sm:w-[12.5rem]",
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
  /** Closes the mobile sheet after the logo is used as a home link. */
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
      {/* Always render — gating on preload hid the mark when cache/SW missed once. */}
      <img
        src={brandLogoSrc}
        alt="Sherly's"
        width={660}
        height={336}
        decoding="async"
        className={cn("shrink-0 object-contain object-left", scale.logo)}
      />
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
