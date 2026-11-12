import type { ReactNode } from "react"

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <header className="mb-6 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight break-words text-foreground md:text-[1.9rem] md:leading-tight">
          {title}
        </h1>
        {description ? (
          <p className="mt-1.5 max-w-4xl text-sm leading-6 break-words text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="min-w-0 max-w-full shrink-0">{action}</div> : null}
    </header>
  )
}
