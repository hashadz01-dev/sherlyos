import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { NavLink, useLocation } from "react-router"
import {
  Building2,
  ChevronRight,
  Fingerprint,
  HandCoins,
  Landmark,
  LayoutDashboard,
  Library,
  Package,
  Search,
  ChartColumn,
  CircleHelp,
  Wallet,
  type LucideIcon,
} from "lucide-react"
import { cn } from "cn"
import { navigationGroups, navigationItems } from "@/app/navigation"
import { CountBadge } from "@/components/shared/CountBadge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  canSeeNavigationItem,
  isNavigationPathActive,
} from "@/lib/access/navigation-visibility"
import { useAccess } from "@/lib/access/use-access"
import { scrollNearestIn } from "@/lib/dom/scroll-nearest"
import {
  groupNotificationCount,
  pendingAriaLabel,
} from "@/lib/notifications/nav-counts"
import { useNavNotificationCounts } from "@/lib/notifications/use-nav-notification-counts"
import { preloadNavRoute, preloadNavRoutesIdle } from "@/lib/routing/preload-nav"
import type { NavGroup } from "@/types/navigation"

/** One icon per section so the collapsed rail stays short enough to scan. */
const groupIcons: Record<NavGroup, LucideIcon> = {
  Operations: LayoutDashboard,
  ALM: Fingerprint,
  "Purchasing & Cost": Wallet,
  "Commission & Batta": HandCoins,
  Payroll: Landmark,
  Stock: Package,
  "Master data": Library,
  Reports: ChartColumn,
  Administration: Building2,
  Help: CircleHelp,
}

/**
 * Primary menu. Groups collapse like the reference shell: the current section
 * starts open, the rest stay closed, and only this region scrolls.
 */
export function SidebarNav({
  onNavigate,
  query = "",
  collapsed = false,
  onExpand,
}: {
  onNavigate?: () => void
  query?: string
  collapsed?: boolean
  /** Icon rail asks the shell to open the full sidebar. */
  onExpand?: () => void
}) {
  const { pathname } = useLocation()
  const { can, loading } = useAccess()
  const counts = useNavNotificationCounts()
  const navRef = useRef<HTMLElement>(null)
  const activeRef = useRef<HTMLAnchorElement>(null)
  const visible = navigationItems.filter((item) => {
    // Items flagged hideInSidebar keep their page but are not listed in the menu.
    if (item.hideInSidebar) return false
    if (loading) {
      return !item.permission && !item.anyPermissions
    }
    return canSeeNavigationItem(item, can)
  })

  const activeItem = visible.find((item) =>
    isNavigationPathActive(item.to, pathname, item.end),
  )
  const activeTo = activeItem?.to ?? null
  const activeGroup = activeItem?.group

  const [openGroups, setOpenGroups] = useState<Set<NavGroup>>(() =>
    new Set(activeGroup ? [activeGroup] : ["Operations"]),
  )
  // Access can hide the current item on the first paint. Open its section when the group becomes known,
  // and again when navigation moves to a different section. Closing a section stays closed until then.
  const [trackedGroup, setTrackedGroup] = useState(activeGroup)
  if (activeGroup !== trackedGroup) {
    setTrackedGroup(activeGroup)
    if (activeGroup) {
      setOpenGroups((current) => {
        if (current.has(activeGroup)) return current
        const next = new Set(current)
        next.add(activeGroup)
        return next
      })
    }
  }

  // Keep the current module on screen inside the menu only. Nested screens such as
  // /receiving/:id share one sidebar item, so a detail click must not move the menu.
  useLayoutEffect(() => {
    if (collapsed) return
    const nav = navRef.current
    const active = activeRef.current
    if (!nav || !active) return
    scrollNearestIn(nav, active)
  }, [activeTo, collapsed])

  // Stable string of open-section paths so this effect does not re-run every render
  const openPathKey = visible
    .filter((item) => openGroups.has(item.group))
    .map((item) => item.to)
    .join("|")

  // Warm chunks for every open section while the browser is idle, so the next click
  // does not wait on the first download of that module.
  useEffect(() => {
    if (collapsed || loading || !openPathKey) return
    preloadNavRoutesIdle(openPathKey.split("|"))
  }, [collapsed, loading, openPathKey])

  const needle = query.trim().toLowerCase()

  function toggleGroup(group: NavGroup) {
    setOpenGroups((current) => {
      const next = new Set(current)
      if (next.has(group)) next.delete(group)
      else next.add(group)
      return next
    })
  }

  if (collapsed) {
    return (
      <nav
        ref={navRef}
        aria-label="Primary"
        className="sidebar-scroll flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto overscroll-y-contain px-2 pt-1 pb-3"
      >
        {navigationGroups.map((group) => {
          const items = visible.filter((item) => item.group === group)
          if (items.length === 0) return null
          const Icon = groupIcons[group]
          const active = items.some((item) =>
            isNavigationPathActive(item.to, pathname, item.end),
          )
          const groupCount = groupNotificationCount(
            items.map((item) => item.to),
            counts.byPath,
          )
          return (
            <Tooltip key={group}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={pendingAriaLabel(group, groupCount) ?? group}
                  aria-current={active ? "true" : undefined}
                  onClick={() => {
                    setOpenGroups(new Set([group]))
                    onExpand?.()
                  }}
                  className={cn(
                    "relative flex size-10 shrink-0 items-center justify-center rounded-xl text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80",
                    active && "bg-white/15 text-white shadow-[inset_3px_0_0_var(--sidebar-accent-bar)]",
                  )}
                >
                  <Icon className="size-[18px]" aria-hidden="true" />
                  <CountBadge
                    count={groupCount}
                    tone="onDark"
                    className="absolute -top-0.5 -right-0.5"
                  />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                {pendingAriaLabel(group, groupCount) ?? group}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </nav>
    )
  }

  const sections = navigationGroups.flatMap((group) => {
    const items = visible.filter((item) => {
      if (item.group !== group) return false
      if (!needle) return true
      return (
        item.label.toLowerCase().includes(needle) ||
        group.toLowerCase().includes(needle)
      )
    })
    if (items.length === 0) return []
    const containsActive = visible.some(
      (item) =>
        item.group === group && isNavigationPathActive(item.to, pathname, item.end),
    )
    // Typing a search should reveal matches without changing which sections the user left open.
    const open = needle.length > 0 || openGroups.has(group)
    const groupCount = groupNotificationCount(
      items.map((item) => item.to),
      counts.byPath,
    )
    return [{ group, items, containsActive, open, groupCount }]
  })

  return (
    <nav
      ref={navRef}
      aria-label="Primary"
      className="sidebar-scroll min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-3 pt-1 pb-4"
    >
      {sections.length === 0 ? (
        <p className="px-3 py-8 text-center text-sm text-white/60">No menu matches</p>
      ) : (
        <div className="flex flex-col gap-1">
          {sections.map(({ group, items, containsActive, open, groupCount }) => (
            <section key={group}>
              <button
                type="button"
                aria-expanded={open}
                aria-label={pendingAriaLabel(group, groupCount)}
                onClick={() => toggleGroup(group)}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-[11px] font-semibold tracking-[0.14em] text-white/60 uppercase hover:text-white/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
              >
                <span>{group}</span>
                <span className="flex items-center gap-1.5 text-white/55">
                  {/* Closed sections still show the summed pending count. */}
                  {!open ? <CountBadge count={groupCount} tone="sidebar" /> : null}
                  {containsActive && !open ? (
                    <span className="size-1.5 rounded-full bg-[var(--sidebar-accent-bar)]" aria-hidden="true" />
                  ) : null}
                  <ChevronRight
                    className={cn(
                      "size-3.5 transition-transform duration-200 motion-reduce:transition-none",
                      open && "rotate-90",
                    )}
                    aria-hidden="true"
                  />
                </span>
              </button>
              <div
                className={cn(
                  "grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none",
                  open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
                )}
              >
                <div className="overflow-hidden" inert={open ? undefined : true}>
                  <div className="flex flex-col gap-0.5 pb-1">
                    {items.map((item) => {
                      const Icon = item.icon
                      const active = isNavigationPathActive(item.to, pathname, item.end)
                      const count = counts.byPath[item.to] ?? 0
                      return (
                        <div key={item.to} className="contents">
                          <NavLink
                            ref={active ? activeRef : undefined}
                            to={item.to}
                            end={item.end}
                            tabIndex={open ? undefined : -1}
                            // Hover / focus / press start the chunk download before navigation
                            onMouseEnter={() => preloadNavRoute(item.to)}
                            onFocus={() => preloadNavRoute(item.to)}
                            onPointerDown={() => preloadNavRoute(item.to)}
                            onClick={onNavigate}
                            title={item.label}
                            aria-label={pendingAriaLabel(item.label, count)}
                            aria-current={active ? "page" : undefined}
                            className={cn(
                              "relative flex items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] font-medium text-white/90 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80",
                              active &&
                                "bg-white/20 text-white shadow-[inset_3px_0_0_var(--sidebar-accent-bar)] hover:bg-white/20",
                            )}
                          >
                            <Icon className="size-[18px] shrink-0" aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate">{item.label}</span>
                            <CountBadge count={count} tone="sidebar" />
                          </NavLink>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            </section>
          ))}
        </div>
      )}
    </nav>
  )
}

export function SidebarSearchButton({ onClick }: { onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="Search menu"
          onClick={onClick}
          className="flex size-10 items-center justify-center rounded-xl bg-white/10 text-white/80 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
        >
          <Search className="size-[18px]" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">Search menu</TooltipContent>
    </Tooltip>
  )
}
