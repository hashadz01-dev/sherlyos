import { zodResolver } from "@hookform/resolvers/zod"
import { Component, lazy, Suspense, type ReactNode } from "react"
import { useForm } from "react-hook-form"
import { Link, Navigate } from "react-router"
import { BrandMark } from "@/components/layout/BrandMark"
import { PasswordField } from "@/components/forms/PasswordField"
import { TextField } from "@/components/forms/TextField"
import { Button } from "@/components/ui/button"
import { LoadingScreen } from "@/components/shared/LoadingState"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { loginSchema, type LoginValues } from "@/lib/validations/login"

const LoginFlowStage = lazy(() =>
  import("@/pages/auth/LoginFlowStage").then((module) => ({
    default: module.LoginFlowStage,
  })),
)

/**
 * The film is decorative. If a figure fails to mount, keep the navy panel
 * and leave the sign-in form in place.
 */
class LoginStageBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) return null
    return this.props.children
  }
}

export function LoginPage() {
  const { configured, loading, session, signIn } = useAuth()
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  })

  useDocumentTitle("Sign in", "Sign in to the SherlysOS operations workspace.")

  if (loading) {
    return <LoadingScreen />
  }

  if (session) {
    return <Navigate to="/" replace />
  }

  async function onSubmit(values: LoginValues) {
    const result = await signIn(values.email, values.password)
    if (result.error) {
      setError("root", { message: result.error })
    }
  }

  return (
    <div className="grid min-h-svh bg-background min-[900px]:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
      <section className="relative hidden min-h-svh overflow-hidden bg-navy text-white min-[900px]:block">
        <p className="sr-only">
          Ten godown stations: order, verify, pack, dispatch, invoice note,
          deliver, stock in, daily count, damage, and accounts. A carton
          travels from a shop order through verification, packing, dispatch, a
          draft invoice note, and delivery. Behind the counter, inbound stock
          is counted, crates are checked daily, damage is verified before stock
          moves, and accounts reviews credit before posting.
        </p>
        {/* Film owns the full navy column now that the brand sits with sign-in. */}
        <div className="absolute inset-0">
          <LoginStageBoundary>
            <Suspense fallback={null}>
              <LoginFlowStage />
            </Suspense>
          </LoginStageBoundary>
        </div>
      </section>
      <section className="flex items-center justify-center px-6 py-10 sm:px-8">
        {/* One column so brand, copy, and form share the same left edge. */}
        <div className="grid w-full max-w-md gap-8">
          <div className="grid gap-5">
            <BrandMark size="lg" tone="dark" />
            <div className="grid gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
                Operations, kept in one workspace.
              </h1>
              <p className="text-base leading-7 text-muted-foreground">
                Orders, stock, deliveries, and verification for Sherlys
                distribution.
              </p>
            </div>
          </div>

          <div className="grid gap-6">
            <div className="grid gap-2">
              <h2 className="text-2xl font-semibold tracking-tight">Sign in</h2>
              <p className="text-sm leading-6 text-muted-foreground">
                Use the email and password issued for your SherlysOS account.
              </p>
            </div>
            {configured ? null : (
              <p
                role="status"
                className="rounded-xl bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900 ring-1 ring-amber-200"
              >
                Supabase is not configured. Add VITE_SUPABASE_URL and
                VITE_SUPABASE_PUBLISHABLE_KEY to .env.local, then restart the
                dev server. Sign-in will not create a session until then.
              </p>
            )}
            <form
              className="grid gap-4"
              onSubmit={(event) => void handleSubmit(onSubmit)(event)}
              noValidate
            >
              <TextField
                label="Email"
                type="email"
                autoComplete="email"
                error={errors.email?.message}
                {...register("email")}
              />
              <PasswordField
                label="Password"
                autoComplete="current-password"
                error={errors.password?.message}
                {...register("password")}
              />
              {errors.root?.message ? (
                <p role="alert" className="text-sm text-destructive">
                  {errors.root.message}
                </p>
              ) : null}
              <Button
                type="submit"
                size="lg"
                className="mt-1 h-10 w-full"
                disabled={isSubmitting}
              >
                {isSubmitting ? "Signing in" : "Sign in"}
              </Button>
            </form>
            <p className="text-sm text-muted-foreground">
              © {new Date().getFullYear()} Sherlys distributors & agents.{" "}
              <Link
                to="/terms"
                className="font-medium text-foreground underline"
              >
                Terms
              </Link>
              {" · "}
              <Link
                to="/privacy"
                className="font-medium text-foreground underline"
              >
                Privacy
              </Link>
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}
