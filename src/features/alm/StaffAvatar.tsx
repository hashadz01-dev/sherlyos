/**
 * Circular staff avatar for ALM lists — photo when available, otherwise initials.
 */
import { useQuery } from "@tanstack/react-query"
import { resolveEmployeePhotoUrl } from "@/lib/employees/api"
import { cn } from "cn"

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase()
}

type StaffAvatarProps = {
  name: string
  photoPath?: string | null
  /** When the list already signed every path, skip the per-row Storage call. */
  photoUrl?: string | null
  active?: boolean
  className?: string
}

export function StaffAvatar({
  name,
  photoPath,
  photoUrl,
  active = false,
  className,
}: StaffAvatarProps) {
  const photo = useQuery({
    queryKey: ["employee-photo", photoPath ?? "none"],
    queryFn: () => resolveEmployeePhotoUrl(photoPath),
    enabled: Boolean(photoPath) && photoUrl === undefined,
    staleTime: 50 * 60 * 1000,
  })

  const url = photoUrl === undefined ? photo.data : photoUrl
  if (url) {
    return (
      <img
        src={url}
        alt=""
        width={40}
        height={40}
        loading="lazy"
        decoding="async"
        className={cn(
          "size-10 shrink-0 rounded-full object-cover ring-1 ring-black/5",
          active && "ring-2 ring-[#0e6fc4]",
          className,
        )}
      />
    )
  }

  return (
    <span
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
        active ? "bg-[#0e6fc4] text-white" : "bg-slate-200 text-slate-700",
        className,
      )}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  )
}
