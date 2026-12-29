import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "cn"
import { AppModal } from "@/components/shared/AppModal"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { matchesSearch } from "@/lib/masters/filters"

/**
 * List-filter row. Search and selects share one baseline so an unlabeled
 * search box is not sitting higher than Status / Godown.
 */
export function FilterToolbar({ children }: { children: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-end gap-3">{children}</div>
}

/** Stable form name from the visible label. Chrome flags controls that have neither id nor name. */
function fieldName(label: string) {
  return label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "field"
}

function FilterField({
  label,
  htmlFor,
  className,
  children,
}: {
  label: string
  htmlFor: string
  className?: string
  children: ReactNode
}) {
  return (
    <label htmlFor={htmlFor} className={cn("grid gap-1.5 text-sm font-medium", className)}>
      <span className="leading-none">{label}</span>
      {children}
    </label>
  )
}

export function SearchField({
  value,
  onChange,
  label,
}: {
  value: string
  onChange: (value: string) => void
  label: string
}) {
  const id = useId()
  return (
    <FilterField label={label} htmlFor={id} className="min-w-[16rem] max-w-xl flex-[1_1_16rem]">
      <Input
        id={id}
        name={fieldName(label)}
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10"
      />
    </FilterField>
  )
}

export function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <FilterField label={label} htmlFor={id} className="w-full min-w-[12rem] sm:w-56 sm:flex-none">
      <select
        id={id}
        name={fieldName(label)}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
      >
        {children}
      </select>
    </FilterField>
  )
}

/**
 * Shop-scale lists are too long for a native select. The trigger stays a
 * filter button; opening it reveals a search box so any shop can be found.
 */
export function FilterSearchSelect({
  label,
  value,
  onChange,
  options,
  allValue = "all",
  allLabel,
  searchLabel,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { id: string; name: string }[]
  allValue?: string
  allLabel: string
  searchLabel: string
}) {
  const listId = useId()
  const searchId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const selectedLabel =
    value === allValue
      ? allLabel
      : (options.find((option) => option.id === value)?.name ?? allLabel)
  const visible = useMemo(
    () => options.filter((option) => matchesSearch(query, [option.name])),
    [options, query],
  )

  useEffect(() => {
    if (!open) return
    searchRef.current?.focus()
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  function choose(next: string) {
    onChange(next)
    setQuery("")
    setOpen(false)
  }

  return (
    <div
      ref={rootRef}
      className="relative grid w-full min-w-[12rem] gap-1.5 text-sm font-medium sm:w-56 sm:flex-none"
    >
      <span className="leading-none">{label}</span>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        className="flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-2.5 text-left text-sm font-normal"
        onClick={() => {
          setOpen((current) => !current)
          setQuery("")
        }}
      >
        <span className="truncate">{selectedLabel}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open ? (
        <div className="absolute top-full right-0 left-0 z-30 mt-1 rounded-lg border border-input bg-card p-2 shadow-sm">
          <Input
            ref={searchRef}
            id={searchId}
            name={fieldName(searchLabel)}
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
            className="mb-2 h-9"
          />
          <ul id={listId} role="listbox" aria-label={label} className="max-h-60 overflow-auto">
            {matchesSearch(query, [allLabel]) ? (
              <li role="option" aria-selected={value === allValue}>
                <button
                  type="button"
                  className="w-full rounded-md px-2 py-1.5 text-left text-sm font-normal break-words hover:bg-muted"
                  onClick={() => choose(allValue)}
                >
                  {allLabel}
                </button>
              </li>
            ) : null}
            {visible.length === 0 ? (
              <li className="px-2 py-1.5 text-sm font-normal text-muted-foreground">
                No matching shops
              </li>
            ) : (
              visible.map((option) => (
                <li key={option.id} role="option" aria-selected={option.id === value}>
                  <button
                    type="button"
                    className="w-full rounded-md px-2 py-1.5 text-left text-sm font-normal break-words hover:bg-muted"
                    onClick={() => choose(option.id)}
                  >
                    {option.name}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

export function ConfirmStatusDialog({
  open,
  name,
  active,
  pending,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  name: string
  active: boolean
  pending: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  return (
    <AppModal
      open={open}
      onOpenChange={onOpenChange}
      title={active ? `Deactivate ${name}?` : `Activate ${name}?`}
      description={
        active
          ? "The record stays in history and can be activated again. This does not delete it."
          : "The record becomes available for new operational use."
      }
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={onConfirm} disabled={pending}>
            {active ? "Deactivate" : "Activate"}
          </Button>
        </>
      }
    />
  )
}

/** Permanent remove for master rows that still have no operational history. */
export function ConfirmDeleteDialog({
  open,
  name,
  pending,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  name: string
  pending: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  return (
    <AppModal
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete ${name}?`}
      description="This permanently removes the shop. Shops with orders, deliveries, invoices, or other history cannot be deleted — deactivate those instead."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm} disabled={pending}>
            Delete
          </Button>
        </>
      }
    />
  )
}