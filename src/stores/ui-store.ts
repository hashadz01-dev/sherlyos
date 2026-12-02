import { create } from "zustand"

/** Remember the icon rail across reloads. The menu itself is not stored. */
const SIDEBAR_COLLAPSED_KEY = "sherlysos.sidebar-collapsed"

function readSidebarCollapsed() {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1"
  } catch {
    return false
  }
}

function writeSidebarCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0")
  } catch {
    // Private mode can block storage. The in-memory toggle still works.
  }
}

type UiState = {
  mobileNavOpen: boolean
  setMobileNavOpen: (open: boolean) => void
  /** Narrow icon rail. The full menu is the default. */
  sidebarCollapsed: boolean
  setSidebarCollapsed: (collapsed: boolean) => void
}

export const useUiStore = create<UiState>((set) => ({
  mobileNavOpen: false,
  setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }),
  sidebarCollapsed: readSidebarCollapsed(),
  setSidebarCollapsed: (sidebarCollapsed) => {
    writeSidebarCollapsed(sidebarCollapsed)
    set({ sidebarCollapsed })
  },
}))
