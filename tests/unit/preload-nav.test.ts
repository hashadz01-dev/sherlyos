import { describe, expect, it } from "vitest"
import { navigationItems } from "../../src/app/navigation"
import { hasNavPreload } from "../../src/lib/routing/preload-nav"

/**
 * Every sidebar destination should have a matching preload loader, otherwise
 * hover prefetch silently does nothing for that tab.
 */
describe("preload-nav coverage", () => {
  it("registers a loader for each navigationItems path", () => {
    const missing = navigationItems
      .map((item) => item.to)
      .filter((path) => !hasNavPreload(path))
    expect(missing).toEqual([])
  })
})
