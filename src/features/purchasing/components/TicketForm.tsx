import { useState } from "react"
import { Button } from "@/components/ui/button"
import { useUnsavedWorkGuard } from "@/hooks/use-unsaved-work-guard"
import type { TicketFormContext } from "@/lib/purchasing/api"
import { emptyTicketItem } from "@/lib/purchasing/draft"
import {
  itemsTotalMinor,
  minorToDecimal,
  parseAmount,
  parseQuantity,
} from "@/lib/purchasing/money"
import {
  ticketPriorities,
  ticketPriorityLabels,
  validateTicketDraft,
  type TicketDraft,
  type TicketDraftErrors,
  type TicketDraftItem,
  type TicketPriority,
  type TicketScope,
} from "@/lib/purchasing/rules"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import { inputClass, textareaClass } from "@/features/purchasing/components/styles"

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <span role="alert" className="text-xs font-normal text-destructive">
      {message}
    </span>
  )
}

/**
 * Create or edit a ticket draft. Two actions: save the draft, or save and send it for review.
 * Validation here mirrors the database. The database still decides.
 */
export function TicketForm({
  context,
  initial,
  pending,
  error,
  onSave,
}: {
  context: TicketFormContext
  initial: TicketDraft
  pending: boolean
  error: string | null
  onSave: (draft: TicketDraft, submitAfterSave: boolean) => void
}) {
  const [draft, setDraft] = useState<TicketDraft>(initial)
  const [errors, setErrors] = useState<TicketDraftErrors>({})
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  useUnsavedWorkGuard("purchasing-ticket-form", dirty)

  function patch(next: Partial<TicketDraft>) {
    setDraft((current) => ({ ...current, ...next }))
  }

  function patchItem(index: number, next: Partial<TicketDraftItem>) {
    setDraft((current) => ({
      ...current,
      items: current.items.map((item, i) => (i === index ? { ...item, ...next } : item)),
    }))
  }

  // When every item has a cost, the items set the estimate. The server does the same.
  const itemsTotal = draft.isFinancial ? itemsTotalMinor(draft.items) : null

  // A category already on the ticket stays selectable even after Admin turned it off.
  const categories = context.categories.filter(
    (category) => category.is_active || category.id === draft.categoryId,
  )

  function submit(submitAfterSave: boolean) {
    const found = validateTicketDraft(draft, submitAfterSave, {
      amount: parseAmount,
      quantity: parseQuantity,
    })
    setErrors(found)
    if (Object.keys(found).length > 0) return
    onSave(draft, submitAfterSave)
  }

  return (
    <form
      className="grid max-w-4xl gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        submit(false)
      }}
    >
      <label className="grid gap-1 text-sm font-medium">
        Title
        <input
          className={inputClass}
          value={draft.title}
          maxLength={160}
          onChange={(event) => patch({ title: event.target.value })}
          aria-label="Title"
        />
        <FieldError message={errors.title} />
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Category
          <select
            className={inputClass}
            value={draft.categoryId}
            onChange={(event) => patch({ categoryId: event.target.value })}
            aria-label="Category"
          >
            <option value="">Select a category</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
                {category.is_active ? "" : " (inactive)"}
              </option>
            ))}
          </select>
          <FieldError message={errors.categoryId} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Subcategory (optional)
          <input
            className={inputClass}
            value={draft.subcategory}
            maxLength={80}
            onChange={(event) => patch({ subcategory: event.target.value })}
            aria-label="Subcategory"
          />
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Needed for
          <select
            className={inputClass}
            value={draft.scopeKind}
            onChange={(event) => {
              const scopeKind = event.target.value as TicketScope | ""
              patch({
                scopeKind,
                // The godown only applies to a godown ticket.
                branchId:
                  scopeKind === "godown"
                    ? context.godowns.length === 1
                      ? context.godowns[0].id
                      : draft.branchId
                    : "",
              })
            }}
            aria-label="Needed for"
          >
            <option value="">Select where</option>
            {context.godowns.length > 0 ? <option value="godown">A godown</option> : null}
            {context.can_office ? <option value="office">The office</option> : null}
          </select>
          <FieldError message={errors.scopeKind} />
        </label>
        {draft.scopeKind === "godown" ? (
          <label className="grid gap-1 text-sm font-medium">
            Godown
            <select
              className={inputClass}
              value={draft.branchId}
              onChange={(event) => patch({ branchId: event.target.value })}
              aria-label="Godown"
            >
              <option value="">Select a godown</option>
              {context.godowns.map((godown) => (
                <option key={godown.id} value={godown.id}>
                  {formatGodownLabel({ code: godown.code, name: godown.name })}
                </option>
              ))}
            </select>
            <FieldError message={errors.branchId} />
          </label>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <label className="grid gap-1 text-sm font-medium">
          Priority
          <select
            className={inputClass}
            value={draft.priority}
            onChange={(event) => patch({ priority: event.target.value as TicketPriority })}
            aria-label="Priority"
          >
            {ticketPriorities.map((priority) => (
              <option key={priority} value={priority}>
                {ticketPriorityLabels[priority]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Required by (optional)
          <input
            type="date"
            className={inputClass}
            value={draft.requiredBy}
            onChange={(event) => patch({ requiredBy: event.target.value })}
            aria-label="Required by"
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Suggested vendor or payee (optional)
          <input
            className={inputClass}
            value={draft.suggestedPayee}
            maxLength={160}
            onChange={(event) => patch({ suggestedPayee: event.target.value })}
            aria-label="Suggested vendor or payee"
          />
        </label>
      </div>

      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={draft.isFinancial}
          onChange={(event) =>
            patch({
              isFinancial: event.target.checked,
              // A non-financial ticket carries no money, so clear what was typed.
              estimatedAmount: event.target.checked ? draft.estimatedAmount : "",
              items: event.target.checked
                ? draft.items
                : draft.items.map((item) => ({ ...item, estimatedUnitCost: "" })),
            })
          }
        />
        This request involves spending money
      </label>

      {draft.isFinancial ? (
        <label className="grid gap-1 text-sm font-medium sm:max-w-xs">
          Estimated expenditure (INR)
          <input
            className={inputClass}
            inputMode="decimal"
            value={itemsTotal !== null ? minorToDecimal(itemsTotal) : draft.estimatedAmount}
            disabled={itemsTotal !== null}
            onChange={(event) => patch({ estimatedAmount: event.target.value })}
            aria-label="Estimated expenditure"
          />
          {itemsTotal !== null ? (
            <span className="text-xs font-normal text-muted-foreground">
              Calculated from the item costs below.
            </span>
          ) : null}
          <FieldError message={errors.estimatedAmount} />
        </label>
      ) : null}

      <label className="grid gap-1 text-sm font-medium">
        What is needed
        <textarea
          className={textareaClass}
          value={draft.description}
          maxLength={4000}
          onChange={(event) => patch({ description: event.target.value })}
          aria-label="Description"
        />
        <FieldError message={errors.description} />
      </label>

      <label className="grid gap-1 text-sm font-medium">
        Why it is needed
        <textarea
          className={textareaClass}
          value={draft.justification}
          maxLength={2000}
          onChange={(event) => patch({ justification: event.target.value })}
          aria-label="Justification"
        />
        <FieldError message={errors.justification} />
      </label>

      <fieldset className="grid gap-3">
        <legend className="text-sm font-medium">Items (optional)</legend>
        {draft.items.map((item, index) => (
          <div
            key={index}
            className="grid gap-2 rounded-xl p-3 ring-1 ring-border sm:grid-cols-[1fr_6rem_6rem_8rem_auto]"
          >
            <label className="grid gap-1 text-sm">
              Item
              <input
                className={inputClass}
                value={item.description}
                maxLength={300}
                onChange={(event) => patchItem(index, { description: event.target.value })}
                aria-label={`Item ${index + 1} description`}
              />
              <FieldError message={errors[`items.${index}.description`]} />
            </label>
            <label className="grid gap-1 text-sm">
              Quantity
              <input
                className={inputClass}
                inputMode="decimal"
                value={item.quantity}
                onChange={(event) => patchItem(index, { quantity: event.target.value })}
                aria-label={`Item ${index + 1} quantity`}
              />
              <FieldError message={errors[`items.${index}.quantity`]} />
            </label>
            <label className="grid gap-1 text-sm">
              Unit
              <input
                className={inputClass}
                value={item.unit}
                maxLength={24}
                onChange={(event) => patchItem(index, { unit: event.target.value })}
                aria-label={`Item ${index + 1} unit`}
              />
              <FieldError message={errors[`items.${index}.unit`]} />
            </label>
            {draft.isFinancial ? (
              <label className="grid gap-1 text-sm">
                Unit cost (INR)
                <input
                  className={inputClass}
                  inputMode="decimal"
                  value={item.estimatedUnitCost}
                  onChange={(event) => patchItem(index, { estimatedUnitCost: event.target.value })}
                  aria-label={`Item ${index + 1} unit cost`}
                />
                <FieldError message={errors[`items.${index}.estimatedUnitCost`]} />
              </label>
            ) : (
              <span />
            )}
            <div className="flex items-end">
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setDraft((current) => ({
                    ...current,
                    items: current.items.filter((_, i) => i !== index),
                  }))
                }
              >
                Remove
              </Button>
            </div>
          </div>
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={draft.items.length >= 50}
            onClick={() => patch({ items: [...draft.items, emptyTicketItem()] })}
          >
            Add item
          </Button>
        </div>
      </fieldset>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Saving…" : "Save draft"}
        </Button>
        <Button type="button" disabled={pending} onClick={() => submit(true)}>
          Save and submit for review
        </Button>
      </div>
    </form>
  )
}
