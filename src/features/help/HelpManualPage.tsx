import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { Link, Navigate, useParams } from "react-router"
import { BookOpen, ChevronLeft, ChevronRight, Printer, Search } from "lucide-react"
import { brandLogoSrc } from "@/components/layout/BrandMark"
import { Button } from "@/components/ui/button"
import { HELP_MANUAL_SUBTITLE, HELP_MANUAL_TITLE, HELP_MANUAL_VERSION, helpSections, helpTopics } from "@/features/help/content"
import { adjacentHelpTopics, helpTopicById, searchHelpTopics } from "@/features/help/search"
import type { HelpBlock, HelpTopic } from "@/features/help/types"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { scrollNearestIn } from "@/lib/dom/scroll-nearest"
import { cn } from "cn"

/**
 * In-app help manual at /guide. Table of contents stays beside the article,
 * matching a printed operations handbook staff can search and step through.
 */
export function HelpManualPage() {
  const { topicId } = useParams()
  const topic = helpTopicById(topicId)
  const [query, setQuery] = useState("")
  // Phones get the chapter first; the long contents list opens on demand.
  const [contentsOpen, setContentsOpen] = useState(false)
  const matches = useMemo(() => searchHelpTopics(query), [query])
  const matchIds = useMemo(() => new Set(matches.map((item) => item.id)), [matches])
  const current = topic ?? helpTopics[0]
  const contentsRef = useRef<HTMLElement>(null)
  const activeChapterRef = useRef<HTMLAnchorElement>(null)

  useDocumentTitle(
    topic ? topic.title : "Help manual",
    "SherlysOS godown help manual for orders, damage, receiving, and daily stock verification.",
  )

  // Chapter changes keep this page mounted. Start the article at the top, and
  // only nudge the contents list when the current chapter is off screen.
  useLayoutEffect(() => {
    if (topicId && !topic) return
    const main = document.querySelector<HTMLElement>(".app-shell main")
    if (main) main.scrollTop = 0
    const contents = contentsRef.current
    const active = activeChapterRef.current
    if (contents && active) scrollNearestIn(contents, active)
  }, [current.id, topic, topicId])

  if (topicId && !topic) {
    return <Navigate to="/guide" replace />
  }

  const { previous, next } = adjacentHelpTopics(current.id)

  return (
    <section className="min-w-0">
      <div className="mb-4 flex min-w-0 flex-col gap-3 sm:mb-6 sm:flex-row sm:items-end sm:justify-between print:hidden">
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-[0.16em] text-brand uppercase">Help manual</p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            {HELP_MANUAL_TITLE}
          </h1>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {HELP_MANUAL_SUBTITLE} · {HELP_MANUAL_VERSION}
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => window.print()}>
          <Printer data-icon="inline-start" />
          Print this chapter
        </Button>
      </div>

      <div className="mb-3 lg:hidden print:hidden">
        <Button
          type="button"
          variant="outline"
          className="w-full"
          aria-expanded={contentsOpen}
          onClick={() => setContentsOpen((open) => !open)}
        >
          {contentsOpen ? "Hide contents" : "Show contents"}
        </Button>
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-[17.5rem_minmax(0,1fr)]">
        <aside
          ref={contentsRef}
          className={cn(
            "min-w-0 rounded-2xl bg-card p-3 ring-1 ring-border print:hidden lg:sticky lg:top-4 lg:max-h-[calc(100svh-8rem)] lg:overflow-y-auto",
            contentsOpen ? "block" : "max-lg:hidden",
          )}
        >
          <label className="relative mb-3 block">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search the manual..."
              aria-label="Search the help manual"
              className="h-10 w-full rounded-xl border border-input bg-background pr-3 pl-9 text-sm outline-none focus-visible:border-ring"
            />
          </label>
          <nav aria-label="Help manual contents">
            <p className="mb-2 px-2 text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase">
              Table of contents
            </p>
            {helpSections.map((section) => {
              const visible = section.topics.filter((item) => matchIds.has(item.id))
              if (visible.length === 0) return null
              return (
                <div key={section.id} className="mb-3">
                  <p className="px-2 py-1 text-xs font-semibold text-foreground">{section.title}</p>
                  <ul className="grid gap-0.5">
                    {visible.map((item) => {
                      const active = item.id === current.id
                      return (
                        <li key={item.id}>
                          <Link
                            ref={active ? activeChapterRef : undefined}
                            to={`/guide/${item.id}`}
                            className={cn(
                              "block rounded-lg px-2 py-1.5 text-sm leading-5",
                              active
                                ? "bg-brand/10 font-medium text-brand"
                                : "text-muted-foreground hover:bg-muted hover:text-foreground",
                            )}
                            aria-current={active ? "page" : undefined}
                          >
                            {item.title}
                          </Link>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )
            })}
            {matches.length === 0 ? (
              <p className="px-2 text-sm text-muted-foreground">No chapters match that search.</p>
            ) : null}
          </nav>
        </aside>

        <article className="min-w-0 rounded-2xl bg-white px-4 py-6 ring-1 ring-slate-200/80 sm:px-8 sm:py-8 print:rounded-none print:px-0 print:py-0 print:ring-0">
          {current.id === "welcome" ? <HelpCover /> : null}
          <HelpArticle topic={current} />
          <nav
            aria-label="Chapter navigation"
            className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 print:hidden"
          >
            {previous ? (
              <Button asChild variant="outline">
                <Link to={`/guide/${previous.id}`}>
                  <ChevronLeft data-icon="inline-start" />
                  Previous
                </Link>
              </Button>
            ) : (
              <span />
            )}
            {next ? (
              <Button asChild variant="outline">
                <Link to={`/guide/${next.id}`}>
                  Next
                  <ChevronRight data-icon="inline-end" />
                </Link>
              </Button>
            ) : null}
          </nav>
        </article>
      </div>
    </section>
  )
}

/** Printed-manual cover, shown on the opening chapter. */
function HelpCover() {
  return (
    <header className="mb-8 border-b border-slate-200 pb-8 text-center">
      <img
        src={brandLogoSrc}
        alt="Sherlys"
        className="mx-auto h-12 w-auto object-contain"
      />
      <p className="mt-4 text-sm font-semibold tracking-[0.18em] text-brand uppercase">
        Sherlys Distributors and Agents
      </p>
      <h2 className="mt-3 text-2xl font-semibold tracking-tight text-navy sm:text-3xl">
        SherlysOS — Godown Help Manual
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">Help Manual Document</p>
      <p className="mt-1 text-sm font-medium text-foreground">{HELP_MANUAL_VERSION}</p>
    </header>
  )
}

function HelpArticle({ topic }: { topic: HelpTopic }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-semibold tracking-[0.14em] text-brand uppercase">{topic.section}</p>
      <h2 className="mt-2 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
        {topic.title}
      </h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{topic.summary}</p>
      <div className="mt-6 grid gap-4">
        {topic.blocks.map((block, index) => (
          <HelpBlockView key={`${topic.id}-${index}`} block={block} />
        ))}
      </div>
    </div>
  )
}

function HelpBlockView({ block }: { block: HelpBlock }) {
  if (block.type === "h") {
    return <h3 className="text-base font-semibold text-foreground">{block.text}</h3>
  }
  if (block.type === "p" || block.type === "note") {
    return <p className="text-sm leading-7 text-foreground">{block.text}</p>
  }
  if (block.type === "list") {
    return (
      <ul className="grid list-disc gap-1.5 pl-5 text-sm leading-6 text-foreground">
        {block.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    )
  }
  if (block.type === "steps") {
    return (
      <ol className="grid list-decimal gap-2 pl-5 text-sm leading-6 text-foreground">
        {block.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ol>
    )
  }
  if (block.type === "open") {
    return (
      <p>
        <Button asChild variant="outline" size="sm">
          <Link to={block.to}>
            <BookOpen data-icon="inline-start" />
            {block.label}
          </Link>
        </Button>
      </p>
    )
  }
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200">
            {block.headers.map((header) => (
              <th key={header} className="px-2 py-2 font-semibold text-foreground">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row) => (
            <tr key={row.join("|")} className="border-b border-slate-100 align-top">
              {row.map((cell) => (
                <td key={cell} className="px-2 py-2 leading-6 text-foreground">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
