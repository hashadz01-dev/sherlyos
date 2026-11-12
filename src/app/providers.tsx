import { useState, type ReactNode } from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { InstallPromptBanner } from "@/components/pwa/InstallPromptBanner"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AuthProvider } from "@/lib/auth/AuthProvider"
import { QueryCacheIsolation } from "@/lib/query/QueryCacheIsolation"
import { createScopedQueryClient } from "@/lib/query/session-scope"

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => createScopedQueryClient())

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <QueryCacheIsolation />
          {children}
          {/* Custom install snackbar when the browser is ready to install the PWA. */}
          <InstallPromptBanner />
          <Toaster />
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
}
