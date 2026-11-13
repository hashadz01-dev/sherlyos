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
    <header className="mb-4 flex min-w-0 max-w-full flex-col gap-3 sm:mb-6 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 max-w-full">
        <h1 className="text-xl font-semibold tracking-tight break-words text-foreground sm:text-2xl md:text-[1.9rem] md:leading-tight">
          {title}
        </h1>
        {description ? (
          <p className="mt-1.5 max-w-4xl text-sm leading-6 break-words text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="min-w-0 max-w-full sm:shrink-0">{action}</div> : null}
    </header>
  )
}
