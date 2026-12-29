import { useEffect, useId, useRef, useState } from "react"
import { Link, useNavigate } from "react-router"
import { ChevronsLeft, ChevronsRight, LogOut, Search } from "lucide-react"
import { cn } from "cn"
import { brandLogoSrc } from "@/components/layout/BrandMark"
import { SidebarNav, SidebarSearchButton } from "@/components/layout/SidebarNav"
import { SidebarProfileLink } from "@/components/layout/SidebarProfileLink"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useAuth } from "@/hooks/use-auth"
import { useUiStore } from "@/stores/ui-store"

/**
 * Blue shell in the Sherly's logo colors: brand and search stay put,
 * the menu scrolls, and sign-out stays pinned to the bottom.
 * `sheet` is the phone drawer and always shows the full menu.
 */
export function AppSidebar({
  variant = "docked",
  onNavigate,
}: {
  variant?: "docked" | "sheet"
  onNavigate?: () => void
}) {
  const navigate = useNavigate()
  const { signOut } = useAuth()
  const collapsed = useUiStore((state) => state.sidebarCollapsed)
  const setSidebarCollapsed = useUiStore((state) => state.setSidebarCollapsed)
  const expanded = variant === "sheet" || !collapsed
  const searchId = useId()
  const searchRef = useRef<HTMLInputElement>(null)
  const focusSearch = useRef(false)
  const [query, setQuery] = useState("")
  const [signingOut, setSigningOut] = useState(false)

  useEffect(() => {
    if (!expanded || !focusSearch.current) return
    focusSearch.current = false
    searchRef.current?.focus()
  }, [expanded])

  function expandForSearch() {
    focusSearch.current = true
    setSidebarCollapsed(false)
  }

  async function handleSignOut() {
    setSigningOut(true)
    try {
      await signOut()
      onNavigate?.()
      await navigate("/login")
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <aside
      className={cn(
        "sidebar-shell h-full min-h-0 flex-col overflow-hidden text-white",
        variant === "docked" &&
          "hidden transition-[width] duration-200 ease-out motion-reduce:transition-none md:flex print:hidden",
        variant === "docked" && (expanded ? "w-[17.25rem]" : "w-[4.75rem]"),
        variant === "sheet" && "flex min-h-0 w-full flex-1",
      )}
    >
      <div
        className={cn(
          "shrink-0",
          expanded ? "px-4 pt-5 pb-3" : "flex flex-col items-center gap-2 px-2 pt-4 pb-2",
          variant === "sheet" && "pr-12",
        )}
      >
        <div className={cn("flex items-center gap-2.5", !expanded && "flex-col")}>
          <Link
            to="/"
            onClick={onNavigate}
            aria-label="SherlysOS home"
            className="shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <span className="flex h-10 w-12 items-center justify-center rounded-xl bg-white px-1 shadow-sm">
              <img
                src={brandLogoSrc}
                alt=""
                width={48}
                height={24}
                decoding="async"
                className="h-6 w-full object-contain"
              />
            </span>
          </Link>
          {expanded ? (
            <>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold leading-tight tracking-tight">
                  SherlysOS
                </p>
                <p className="mt-0.5 text-[10px] font-semibold tracking-[0.16em] text-white/70 uppercase">
                  Operations
                </p>
              </div>
              {variant === "docked" ? (
                <button
                  type="button"
                  aria-label="Collapse sidebar"
                  onClick={() => setSidebarCollapsed(true)}
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
                >
                  <ChevronsLeft className="size-4" aria-hidden="true" />
                </button>
              ) : null}
            </>
          ) : (
            <SidebarSearchButton onClick={expandForSearch} />
          )}
        </div>

        {expanded ? (
          <label className="relative mt-4 block">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-white/55"
              aria-hidden="true"
            />
            <input
              ref={searchRef}
              id={searchId}
              name="menu-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search menu..."
              aria-label="Search menu"
              className="h-10 w-full rounded-xl border border-white/10 bg-white/10 pr-3 pl-9 text-sm text-white outline-none placeholder:text-white/45 focus:border-white/25 focus:bg-white/15"
            />
          </label>
        ) : null}
      </div>

      <SidebarNav
        query={expanded ? query : ""}
        collapsed={!expanded}
        onNavigate={onNavigate}
        onExpand={() => setSidebarCollapsed(false)}
      />

      <div
        className={cn(
          "flex shrink-0 flex-col gap-1 border-t border-white/10 py-3",
          expanded ? "px-3" : "items-center px-2",
        )}
      >
        <SidebarProfileLink expanded={expanded} onNavigate={onNavigate} />
        {!expanded ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Expand sidebar"
                onClick={() => setSidebarCollapsed(false)}
                className="flex size-10 items-center justify-center rounded-xl text-white/75 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
              >
                <ChevronsRight className="size-4" aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">Expand sidebar</TooltipContent>
          </Tooltip>
        ) : null}
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          className={cn(
            "flex items-center gap-3 rounded-xl text-sm font-medium text-white/85 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80 disabled:opacity-60",
            expanded ? "w-full px-3 py-2.5" : "size-10 justify-center",
          )}
        >
          <LogOut className="size-[18px] shrink-0" aria-hidden="true" />
          {expanded ? (signingOut ? "Signing out…" : "Sign out") : null}
          {!expanded ? <span className="sr-only">Sign out</span> : null}
        </button>
      </div>
    </aside>
  )
}
