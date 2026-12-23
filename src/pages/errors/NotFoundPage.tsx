import { FileQuestion } from "lucide-react"
import { Link, useLocation } from "react-router"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"

/**
 * Unknown addresses land here. Signed-out visitors see this page on its own,
 * because the workspace shell is only mounted after sign-in.
 */
export function NotFoundPage({ signedOut = false }: { signedOut?: boolean }) {
  const { pathname } = useLocation()
  useDocumentTitle("Page not found", "That address is not part of SherlysOS.")

  const card = (
    <section className="w-full max-w-xl rounded-2xl bg-white px-6 py-10 text-center ring-1 ring-slate-200/80 sm:px-10 sm:py-12">
      <span className="mx-auto flex size-12 items-center justify-center rounded-lg bg-brand/10 text-brand ring-1 ring-brand/15">
        <FileQuestion className="size-5" aria-hidden="true" />
      </span>
      <p className="mt-5 text-sm font-semibold tracking-[0.14em] text-brand">404</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">Page not found</h1>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
        That address is not part of SherlysOS. Use a page that exists, or sign in if this screen is private.
      </p>
      <p className="mt-4 break-all rounded-lg bg-slate-50 px-3 py-2 text-sm font-medium text-foreground">
        {pathname}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button asChild>
          <Link to={signedOut ? "/login" : "/"}>
            {signedOut ? "Sign in" : "Back to overview"}
          </Link>
        </Button>
        {signedOut ? null : (
          <Button variant="outline" asChild>
            <Link to="/settings">Settings</Link>
          </Button>
        )}
      </div>
    </section>
  )

  if (signedOut) {
    return (
      <main className="flex min-h-svh items-center justify-center bg-background px-4 py-10">
        {card}
      </main>
    )
  }

  return (
    <div className="flex min-h-[min(36rem,calc(100svh-12rem))] items-center justify-center py-4">
      {card}
    </div>
  )
}
