/**
 * Help chapters share one mounted page so the contents list keeps its scroll.
 * Other routes still remount, which re-runs the enter animation.
 */
export function pageEnterKey(pathname: string) {
  if (pathname === "/guide" || pathname.startsWith("/guide/")) return "/guide"
  return pathname
}
