import { Link } from "react-router"
import { EmailLink } from "@/components/shared/ContactLinks"
import { useAuth } from "@/hooks/use-auth"

/**
 * Workspace footer. Links stay inside the app so they cannot point at removed screens.
 * The year is read at render time so it does not go stale.
 */
export function AppFooter() {
  const { session } = useAuth()
  const email = session?.user.email
  const year = new Date().getFullYear()

  return (
    <footer className="mt-10 min-w-0 max-w-full border-t border-slate-200/80 pt-4 text-sm text-muted-foreground print:hidden">
      <nav
        aria-label="Footer"
        className="flex min-w-0 max-w-full flex-wrap gap-x-4 gap-y-2 break-words"
      >
        <Link to="/" className="font-medium text-foreground hover:underline">
          Overview
        </Link>
        <Link to="/settings" className="font-medium text-foreground hover:underline">
          Settings
        </Link>
        <Link to="/guide" className="font-medium text-foreground hover:underline">
          Help manual
        </Link>
        <Link to="/terms" className="font-medium text-foreground hover:underline">
          Terms
        </Link>
        <Link to="/privacy" className="font-medium text-foreground hover:underline">
          Privacy
        </Link>
        {email ? (
          <span className="min-w-0 max-w-full break-all">
            <EmailLink value={email} />
          </span>
        ) : null}
      </nav>
      <p className="mt-3 break-words">© {year} Sherlys distributors & agents.</p>
    </footer>
  )
}
