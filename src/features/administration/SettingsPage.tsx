import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { BookOpen, RefreshCcw, UserRound, type LucideIcon } from "lucide-react"
import { EmailLink } from "@/components/shared/ContactLinks"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { notify } from "@/lib/utilities/notify"
import { useAccess } from "@/lib/access/use-access"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import {
  formatAppUpdateStamp,
  formatAssignedRoles,
  readAppUpdatesCheckedAt,
  recordAppUpdatesCheckedAt,
} from "@/features/administration/settings"
import { checkForAppUpdates } from "@/lib/pwa/updates"
import { requestShowUpdateDialog } from "@/lib/pwa/unsaved-work"

function SettingsCard({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon
  title: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
          <Icon className="size-4" aria-hidden />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          <div className="mt-0.5 text-sm leading-5 text-muted-foreground">{children}</div>
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}

export function SettingsPage() {
  useDocumentTitle("Settings")
  const { session } = useAuth()
  const { roles, loading: rolesLoading } = useAccess()
  const [checkedAt, setCheckedAt] = useState<string | null>(() => readAppUpdatesCheckedAt())
  const userId = session?.user.id
  const profile = useQuery({
    queryKey: ["settings-profile", userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient()
      if (!supabase || !userId) return null
      const result = await supabase
        .from("profiles")
        .select("full_name, email")
        .eq("id", userId)
        .maybeSingle()
      if (result.error) {
        throw new Error(result.error.message)
      }
      return result.data
    },
  })

  // Prefer the profile display name; fall back to the signed-in email.
  const email = profile.data?.email ?? session?.user.email ?? null
  const displayName = profile.data?.full_name?.trim() || email || "Signed in"
  const roleLabel = rolesLoading ? "Loading role" : formatAssignedRoles(roles)

  const [checkingUpdates, setCheckingUpdates] = useState(false)

  async function handleCheckUpdates() {
    if (checkingUpdates) return
    setCheckingUpdates(true)
    setCheckedAt(recordAppUpdatesCheckedAt())
    try {
      // Probe the service worker; reopen the dialog when a waiting worker is ready.
      const result = await checkForAppUpdates()
      console.info("[pwa] settings update check", result)
      if (result === "available" || result === "installing") {
        requestShowUpdateDialog()
        notify.info(
          "A SherlysOS update is ready. Use Update Now when you can reload.",
        )
        return
      }
      if (result === "offline") {
        notify.info("You are offline. Connect to check for SherlysOS updates.")
        return
      }
      if (result === "unavailable") {
        notify.info("Update checks are unavailable in this browser session.")
        return
      }
      if (result === "check_failed") {
        notify.error(
          "Could not check for updates right now. Try again in a moment.",
        )
        return
      }
      notify.success("App updates checked. This workspace is up to date.")
    } finally {
      setCheckingUpdates(false)
    }
  }

  return (
    <section>
      <PageHeader
        title="Settings"
        description="Account details and app updates for this workspace."
      />
      <div className="grid max-w-md gap-3">
        <SettingsCard
          icon={RefreshCcw}
          title="App updates"
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={checkingUpdates}
              onClick={() => {
                void handleCheckUpdates()
              }}
            >
              <RefreshCcw data-icon="inline-start" />
              {checkingUpdates ? "Checking…" : "Check"}
            </Button>
          }
        >
          <p>{formatAppUpdateStamp(checkedAt)}</p>
        </SettingsCard>
        <SettingsCard
          icon={BookOpen}
          title="Help manual"
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/guide">Open</Link>
            </Button>
          }
        >
          <p>Step-by-step guides for orders, damage, receiving, and daily count.</p>
        </SettingsCard>
        <SettingsCard icon={UserRound} title="Profile">
          {profile.isError ? (
            <p role="alert">
              {profile.error instanceof Error
                ? profile.error.message
                : "Account details could not be loaded."}
            </p>
          ) : (
            <>
              <p>Name: {displayName}</p>
              {email ? (
                <p>
                  Email: <EmailLink value={email} />
                </p>
              ) : null}
              <p>Role: {roleLabel}</p>
            </>
          )}
        </SettingsCard>
      </div>
    </section>
  )
}
