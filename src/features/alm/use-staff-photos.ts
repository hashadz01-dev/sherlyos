import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { resolveEmployeePhotoUrls } from "@/lib/employees/api"

/** Sign every visible staff photo in one Storage request, then look up by path. */
export function useStaffPhotoMap(photoPaths: Array<string | null | undefined>) {
  const pathKey = photoPaths.filter((path): path is string => Boolean(path)).sort().join("|")
  const paths = useMemo(
    () => (pathKey ? [...new Set(pathKey.split("|"))] : []),
    [pathKey],
  )
  const photos = useQuery({
    queryKey: ["employee-photos", paths.join("|")],
    queryFn: () => resolveEmployeePhotoUrls(paths),
    enabled: paths.length > 0,
    staleTime: 50 * 60 * 1000,
  })
  return photos.data ?? new Map<string, string>()
}
