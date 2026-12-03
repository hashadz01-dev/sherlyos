import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { saveCategory, type TicketCategory } from "@/lib/purchasing/api"
import { inputClass } from "@/features/purchasing/components/styles"

/**
 * Admin-only inline category management. Categories are added, renamed or turned off here
 * and never deleted, so old tickets keep their category. There is no separate Settings page.
 */
export function CategoryDialog({
  open,
  onOpenChange,
  categories,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  categories: TicketCategory[]
}) {
  const queryClient = useQueryClient()
  const [newName, setNewName] = useState("")
  // Rename edits are held per row until Save is pressed.
  const [renames, setRenames] = useState<Record<string, string>>({})

  const save = useMutation({
    retry: false,
    mutationFn: saveCategory,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["purchasing-form-context"] })
    },
  })

  return (
    <AppModal
      open={open}
      onOpenChange={onOpenChange}
      title="Ticket categories"
      description="Turn a category off to hide it from new tickets. Existing tickets keep it."
      contentClassName="max-h-[85vh] overflow-y-auto sm:max-w-xl"
    >
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (newName.trim().length < 2) return
          save.mutate(
            { categoryId: null, name: newName.trim(), isActive: true },
            { onSuccess: () => setNewName("") },
          )
        }}
      >
        <input
          className={inputClass}
          value={newName}
          maxLength={80}
          placeholder="New category name"
          onChange={(event) => setNewName(event.target.value)}
          aria-label="New category name"
        />
        <Button type="submit" disabled={save.isPending || newName.trim().length < 2}>
          Add
        </Button>
      </form>
      {save.error ? (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message}
        </p>
      ) : null}
      <ul className="grid gap-2">
        {categories.map((category) => {
          const name = renames[category.id] ?? category.name
          const changed = name.trim() !== category.name
          return (
            <li key={category.id} className="flex flex-wrap items-center gap-2">
              <input
                className={`${inputClass} min-w-0 flex-1`}
                value={name}
                maxLength={80}
                onChange={(event) =>
                  setRenames((current) => ({ ...current, [category.id]: event.target.value }))
                }
                aria-label={`Name of ${category.name}`}
              />
              {category.is_active ? null : <StatusBadge>Inactive</StatusBadge>}
              <Button
                type="button"
                variant="outline"
                disabled={save.isPending || !changed || name.trim().length < 2}
                onClick={() =>
                  save.mutate(
                    { categoryId: category.id, name: name.trim(), isActive: category.is_active },
                    {
                      onSuccess: () =>
                        setRenames((current) => {
                          const next = { ...current }
                          delete next[category.id]
                          return next
                        }),
                    },
                  )
                }
              >
                Save
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({
                    categoryId: category.id,
                    name: category.name,
                    isActive: !category.is_active,
                  })
                }
              >
                {category.is_active ? "Turn off" : "Turn on"}
              </Button>
            </li>
          )
        })}
      </ul>
    </AppModal>
  )
}
