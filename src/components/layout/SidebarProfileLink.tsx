/**
 * Bottom-of-sidebar profile shortcut. Shows the signed-in person's photo or
 * initials and opens /alm/profile.
 */
import { NavLink, useLocation } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { UserRound } from "lucide-react"
import { cn } from "cn"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { findNavigationItem } from "@/app/navigation"
import { canSeeNavigationItem } from "@/lib/access/navigation-visibility"
import { useAccess } from "@/lib/access/use-access"
import { useAuth } from "@/hooks/use-auth"
import {
  getMySidebarProfile,
  sidebarProfileKeys,
} from "@/lib/alm/sidebar-profile"
import { employeeInitials } from "@/lib/employees/rules"
import { resolveEmployeePhotoUrl } from "@/lib/employees/api"

export function SidebarProfileLink({
  expanded,
  onNavigate,
}: {
  expanded: boolean
  onNavigate?: () => void
}) {
  const { pathname } = useLocation()
  const { session } = useAuth()
  const { can, loading } = useAccess()
  const profileItem = findNavigationItem("/alm/profile")
  const canOpenProfile = Boolean(
    profileItem && !loading && canSeeNavigationItem(profileItem, can),
  )
  // Sidebar card RPC allows leave.read or attendance.read. Other profile roles still get the link.
  const canLoadCard = can("leave.read") || can("attendance.read")

  const profile = useQuery({
    queryKey: sidebarProfileKeys.me,
    queryFn: getMySidebarProfile,
    enabled: canOpenProfile && canLoadCard,
    staleTime: 60_000,
  })

  const photoPath = profile.data?.employee?.photo_path ?? null
  const photo = useQuery({
    queryKey: ["employee-photo", photoPath ?? "none"],
    queryFn: () => resolveEmployeePhotoUrl(photoPath),
    enabled: Boolean(photoPath),
    staleTime: 50 * 60 * 1000,
  })

  if (!canOpenProfile) return null

  const displayName =
    profile.data?.employee?.full_name ||
    profile.data?.login?.full_name ||
    session?.user.email ||
    "Profile"
  const active = pathname === "/alm/profile" || pathname.startsWith("/alm/profile/")
  const initials = employeeInitials(displayName)

  const avatar = photo.data ? (
    <img
      src={photo.data}
      alt=""
      width={36}
      height={36}
      decoding="async"
      className="size-9 shrink-0 rounded-full object-cover ring-2 ring-white/30"
    />
  ) : (
    <span
      aria-hidden="true"
      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-xs font-semibold text-white ring-2 ring-white/20"
    >
      {initials || <UserRound className="size-4" />}
    </span>
  )

  const link = (
    <NavLink
      to="/alm/profile"
      onClick={onNavigate}
      aria-label="Profile"
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 rounded-xl text-sm font-medium text-white/90 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80",
        expanded ? "w-full px-2 py-2" : "size-10 justify-center",
        active && "bg-white/20 text-white",
      )}
    >
      {avatar}
      {expanded ? (
        <span className="min-w-0 flex-1">
          <span className="block truncate">{displayName}</span>
          <span className="block text-[11px] font-medium text-white/60">Profile</span>
        </span>
      ) : null}
    </NavLink>
  )

  if (expanded) return link

  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">Profile</TooltipContent>
    </Tooltip>
  )
}
