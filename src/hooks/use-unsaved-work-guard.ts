import { useEffect } from "react"
import { registerUnsavedWork } from "@/lib/pwa/unsaved-work"

/**
 * Register/clear PWA unsaved-work protection while `dirty` is true.
 * Keep keys stable per editor instance (e.g. "order-form", "receipt-form").
 */
export function useUnsavedWorkGuard(key: string, dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return
    return registerUnsavedWork(key)
  }, [key, dirty])
}
