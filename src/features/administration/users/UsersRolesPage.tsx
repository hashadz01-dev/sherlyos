import { useMemo, useState, type FormEvent } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Plus, UserRound } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { EmailLink, PhoneLink } from "@/components/shared/ContactLinks"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { assignableRoleOptions } from "@/lib/access/assignable-roles"
import { useAccess } from "@/lib/access/use-access"
import { useAuth } from "@/hooks/use-auth"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import { emailInitial } from "@/lib/utilities/email-initial"
import { notify } from "@/lib/utilities/notify"

type RoleRef = { code: string; name: string }

type Person = {
  id: string
  full_name: string
  email: string | null
  phone_number: string | null
  is_active: boolean
  roles: RoleRef[]
}

type RoleOption = { code: string; name: string }

type Draft = {
  fullName: string
  email: string
  phone: string
  roleCode: string
  password: string
  passwordConfirm: string
}

const emptyDraft: Draft = {
  fullName: "",
  email: "",
  phone: "",
  roleCode: "",
  password: "",
  passwordConfirm: "",
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? (value[0] ?? null) : value
}

function draftFromPerson(person: Person): Draft {
  return {
    fullName: person.full_name,
    email: person.email ?? "",
    phone: person.phone_number ?? "",
    roleCode: assignableRoleOptions(person.roles)[0]?.code ?? "",
    password: "",
    passwordConfirm: "",
  }
}

async function loadPeople(): Promise<{
  people: Person[]
  roles: RoleOption[]
}> {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) {
    throw new Error("Supabase is not configured.")
  }

  const [profiles, memberships, roles] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("profiles")
        .select("id, full_name, email, phone_number, is_active")
        .order("full_name")
        .order("id")
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("user_roles")
        .select("user_id, roles(code, name)")
        .order("user_id")
        .order("id")
        .range(from, to),
    ),
    supabase.from("roles").select("code, name").order("name"),
  ])
  if (roles.error) throw new Error(roles.error.message)

  const rolesByUser = new Map<string, RoleRef[]>()
  for (const row of memberships) {
    const role = one(
      (row as { roles: RoleRef | RoleRef[] | null }).roles,
    )
    if (!role?.code || !role.name) continue
    const list = rolesByUser.get(row.user_id) ?? []
    list.push({ code: role.code, name: role.name })
    rolesByUser.set(row.user_id, list)
  }

  return {
    people: profiles.map((profile) => ({
      id: profile.id,
      full_name: profile.full_name,
      email: profile.email,
      phone_number: profile.phone_number,
      is_active: profile.is_active,
      roles: rolesByUser.get(profile.id) ?? [],
    })),
    roles: (roles.data ?? []) as RoleOption[],
  }
}

async function readFunctionError(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "context" in error) {
    const context = (error as { context?: { json?: () => Promise<unknown> } })
      .context
    if (context && typeof context.json === "function") {
      try {
        const body = (await context.json()) as { error?: unknown }
        if (typeof body.error === "string" && body.error.length > 0) {
          return body.error
        }
      } catch {
        return fallback
      }
    }
  }
  return fallback
}

export function UsersRolesPage() {
  useDocumentTitle("Users & role")
  const { session } = useAuth()
  const access = useAccess()
  const signedInId = session?.user.id
  const queryClient = useQueryClient()
  const canManage =
    access.can("employees.manage") && access.can("roles.assign")
  const [search, setSearch] = useState("")
  const [role, setRole] = useState("all")
  const [createOpen, setCreateOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pinned, setPinned] = useState<Person | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const directory = useQuery({ queryKey: ["users-roles"], queryFn: loadPeople })

  const assignedRoles = useMemo(() => {
    const names = new Set<string>()
    for (const person of directory.data?.people ?? []) {
      for (const assigned of assignableRoleOptions(person.roles)) names.add(assigned.name)
    }
    return [...names].sort((left, right) => left.localeCompare(right))
  }, [directory.data?.people])

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (directory.data?.people ?? [])
      .filter((person) => {
        const roleNames = assignableRoleOptions(person.roles).map((item) => item.name)
        const matchesRole = role === "all" || roleNames.includes(role)
        const haystack = [
          person.full_name,
          person.email ?? "",
          person.phone_number ?? "",
          ...roleNames,
        ]
          .join(" ")
          .toLowerCase()
        return matchesRole && (term.length === 0 || haystack.includes(term))
      })
      .sort((left, right) => {
        if (signedInId && left.id === signedInId) return -1
        if (signedInId && right.id === signedInId) return 1
        return left.full_name.localeCompare(right.full_name)
      })
  }, [directory.data?.people, role, search, signedInId])

  const createUser = useMutation({
    mutationFn: async (next: Draft) => {
      const supabase = getSupabaseBrowserClient()
      if (!supabase) throw new Error("Supabase is not configured.")
      const result = await supabase.functions.invoke("create-employee", {
        body: next,
      })
      if (result.error) {
        throw new Error(
          await readFunctionError(result.error, "The user could not be created."),
        )
      }
      const payload = result.data as { error?: string } | null
      if (payload?.error) throw new Error(payload.error)
    },
    onSuccess: async () => {
      notify.success("User added.")
      setCreateOpen(false)
      setDraft(emptyDraft)
      await queryClient.invalidateQueries({ queryKey: ["users-roles"] })
      await queryClient.invalidateQueries({ queryKey: ["access"] })
    },
    onError: (error) => {
      notify.error(
        error instanceof Error
          ? error.message
          : "The user could not be created.",
      )
    },
  })

  const updateUser = useMutation({
    mutationFn: async (next: Draft & { userId: string }) => {
      const supabase = getSupabaseBrowserClient()
      if (!supabase) throw new Error("Supabase is not configured.")
      const result = await supabase.functions.invoke("update-employee", {
        body: next,
      })
      if (result.error) {
        throw new Error(
          await readFunctionError(result.error, "The user could not be updated."),
        )
      }
      const payload = result.data as { error?: string } | null
      if (payload?.error) throw new Error(payload.error)
    },
    onSuccess: async (_data, variables) => {
      notify.success("User updated.")
      setEditOpen(false)
      const roleName =
        directory.data?.roles.find((item) => item.code === variables.roleCode)
          ?.name ?? variables.roleCode
      // Keep the open detail card in sync without waiting for refetch.
      setPinned({
        id: variables.userId,
        full_name: variables.fullName,
        email: variables.email,
        phone_number: variables.phone,
        is_active: pinned?.is_active ?? true,
        roles: [{ code: variables.roleCode, name: roleName }],
      })
      await queryClient.invalidateQueries({ queryKey: ["users-roles"] })
      await queryClient.invalidateQueries({ queryKey: ["access"] })
      await queryClient.invalidateQueries({ queryKey: ["salesperson-options"] })
    },
    onError: (error) => {
      notify.error(
        error instanceof Error
          ? error.message
          : "The user could not be updated.",
      )
    },
  })

  const deleteUser = useMutation({
    mutationFn: async (userId: string) => {
      const supabase = getSupabaseBrowserClient()
      if (!supabase) throw new Error("Supabase is not configured.")
      const result = await supabase.functions.invoke("delete-employee", {
        body: { userId },
      })
      if (result.error) {
        throw new Error(
          await readFunctionError(result.error, "The user could not be deleted."),
        )
      }
      const payload = result.data as { error?: string } | null
      if (payload?.error) throw new Error(payload.error)
    },
    onSuccess: async () => {
      notify.success("User deleted.")
      setDeleteOpen(false)
      setSelectedId(null)
      setPinned(null)
      await queryClient.invalidateQueries({ queryKey: ["users-roles"] })
      await queryClient.invalidateQueries({ queryKey: ["access"] })
    },
    onError: (error) => {
      notify.error(
        error instanceof Error
          ? error.message
          : "The user could not be deleted.",
      )
    },
  })

  function updateDraft(field: keyof Draft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }))
  }

  function submitCreate(event: FormEvent) {
    event.preventDefault()
    if (draft.password !== draft.passwordConfirm) {
      notify.error("Password and re-typed password do not match.")
      return
    }
    createUser.mutate(draft)
  }

  function submitEdit(event: FormEvent) {
    event.preventDefault()
    if (!pinned) return
    if (draft.password !== draft.passwordConfirm) {
      notify.error("Password and re-typed password do not match.")
      return
    }
    updateUser.mutate({ ...draft, userId: pinned.id })
  }

  const busy =
    createUser.isPending || updateUser.isPending || deleteUser.isPending
  const viewingSelf = Boolean(pinned && signedInId === pinned.id)

  return (
    <section>
      <PageHeader
        title="Users & role"
        description="People who can sign in to SherlysOS."
        action={
          canManage ? (
            <Button
              onClick={() => {
                setDraft(emptyDraft)
                setCreateOpen(true)
              }}
            >
              <Plus />
              New
            </Button>
          ) : null
        }
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search name or role"
          aria-label="Search users"
        />
        <select
          aria-label="Filter by role"
          className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          value={role}
          onChange={(event) => setRole(event.target.value)}
        >
          <option value="all">All roles</option>
          {assignedRoles.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="rounded-2xl bg-white ring-1 ring-slate-200/80">
        {directory.isLoading ? (
          <LoadingBlock label="Loading users" />
        ) : directory.isError ? (
          <EmptyState
            icon={UserRound}
            title="Users could not be loaded"
            description={
              directory.error instanceof Error
                ? directory.error.message
                : "Try again."
            }
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={UserRound}
            title="No users to show"
            description="Add a person with New, or clear the search."
          />
        ) : (
          <ul className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {visible.map((person) => {
              const label = person.full_name.trim() || "Unnamed user"
              return (
                <li key={person.id}>
                  <button
                    type="button"
                    className="w-full rounded-2xl bg-slate-50 p-4 text-left ring-1 ring-slate-200/80 hover:bg-white"
                    onClick={() => {
                      setPinned(person)
                      setSelectedId(person.id)
                    }}
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex size-10 items-center justify-center rounded-full bg-brand/10 text-sm font-semibold text-brand">
                        {emailInitial(label)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{label}</p>
                        {signedInId === person.id ? (
                          <p className="text-xs text-muted-foreground">Signed in</p>
                        ) : null}
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <StatusBadge
                        tone={person.is_active ? "success" : "neutral"}
                      >
                        {person.is_active ? "Active" : "Inactive"}
                      </StatusBadge>
                      {assignableRoleOptions(person.roles).length === 0 ? (
                        <StatusBadge>No role</StatusBadge>
                      ) : (
                        assignableRoleOptions(person.roles).map((assigned) => (
                          <StatusBadge key={assigned.code} tone="info">
                            {assigned.name}
                          </StatusBadge>
                        ))
                      )}
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <AppModal
        open={createOpen}
        onOpenChange={(next) => {
          if (!createUser.isPending) setCreateOpen(next)
        }}
        title="New user"
        description="The person can sign in with this email and password."
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={createUser.isPending}
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="create-user"
              disabled={createUser.isPending}
            >
              {createUser.isPending ? "Adding…" : "Add user"}
            </Button>
          </>
        }
      >
        <form
          id="create-user"
          className="flex flex-col gap-3"
          onSubmit={submitCreate}
        >
          <Label className="flex flex-col items-stretch gap-1.5">
            Name
            <Input
              required
              maxLength={160}
              value={draft.fullName}
              onChange={(event) => updateDraft("fullName", event.target.value)}
              autoComplete="name"
            />
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            Email
            <Input
              required
              type="email"
              value={draft.email}
              onChange={(event) => updateDraft("email", event.target.value)}
              autoComplete="off"
            />
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            Phone number
            <Input
              required
              type="tel"
              value={draft.phone}
              onChange={(event) => updateDraft("phone", event.target.value)}
              autoComplete="tel"
              placeholder="+91 …"
            />
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            User role
            <select
              required
              aria-label="User role"
              className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              value={draft.roleCode}
              onChange={(event) => updateDraft("roleCode", event.target.value)}
            >
              <option value="">Select a role</option>
              {assignableRoleOptions(directory.data?.roles ?? []).map(
                (option) => (
                  <option key={option.code} value={option.code}>
                    {option.name}
                  </option>
                ),
              )}
            </select>
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            Password
            <Input
              required
              type="password"
              minLength={8}
              maxLength={72}
              value={draft.password}
              onChange={(event) => updateDraft("password", event.target.value)}
              autoComplete="new-password"
            />
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            Re-type password
            <Input
              required
              type="password"
              minLength={8}
              maxLength={72}
              value={draft.passwordConfirm}
              onChange={(event) =>
                updateDraft("passwordConfirm", event.target.value)
              }
              autoComplete="new-password"
            />
          </Label>
        </form>
      </AppModal>

      <AppModal
        open={selectedId !== null && !editOpen && !deleteOpen}
        onOpenChange={(next) => {
          if (!next && !busy) setSelectedId(null)
        }}
        title={pinned?.full_name.trim() || "User"}
        description="Details for this person."
        footer={
          canManage && pinned && !viewingSelf ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setDraft(draftFromPerson(pinned))
                  setEditOpen(true)
                }}
              >
                Edit
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() => setDeleteOpen(true)}
              >
                Delete
              </Button>
            </>
          ) : viewingSelf ? (
            <p className="w-full text-sm text-muted-foreground">
              You cannot edit or delete your own signed-in account here.
            </p>
          ) : null
        }
      >
        {pinned ? (
          <dl className="grid gap-3 text-sm">
            <div>
              <dt className="text-muted-foreground">Name</dt>
              <dd className="mt-0.5 font-medium">
                {pinned.full_name.trim() || "Unnamed user"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Email</dt>
              <dd className="mt-0.5 font-medium">
                <EmailLink value={pinned.email} />
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Phone number</dt>
              <dd className="mt-0.5 font-medium">
                <PhoneLink value={pinned.phone_number} empty="Not recorded" />
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">User role</dt>
              <dd className="mt-0.5 font-medium">
                {pinned.roles.map((item) => item.name).join(", ") || "No role"}
              </dd>
            </div>
          </dl>
        ) : null}
      </AppModal>

      <AppModal
        open={editOpen}
        onOpenChange={(next) => {
          if (!updateUser.isPending) setEditOpen(next)
        }}
        title="Edit user"
        description="Update sign-in details and the assigned role."
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={updateUser.isPending}
              onClick={() => setEditOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="edit-user"
              disabled={updateUser.isPending}
            >
              {updateUser.isPending ? "Saving…" : "Save changes"}
            </Button>
          </>
        }
      >
        <form
          id="edit-user"
          className="flex flex-col gap-3"
          onSubmit={submitEdit}
        >
          <Label className="flex flex-col items-stretch gap-1.5">
            Name
            <Input
              required
              maxLength={160}
              value={draft.fullName}
              onChange={(event) => updateDraft("fullName", event.target.value)}
              autoComplete="name"
            />
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            Email
            <Input
              required
              type="email"
              value={draft.email}
              onChange={(event) => updateDraft("email", event.target.value)}
              autoComplete="off"
            />
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            Phone number
            <Input
              required
              type="tel"
              value={draft.phone}
              onChange={(event) => updateDraft("phone", event.target.value)}
              autoComplete="tel"
            />
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            User role
            <select
              required
              aria-label="User role"
              className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              value={draft.roleCode}
              onChange={(event) => updateDraft("roleCode", event.target.value)}
            >
              <option value="">Select a role</option>
              {assignableRoleOptions(directory.data?.roles ?? []).map(
                (option) => (
                  <option key={option.code} value={option.code}>
                    {option.name}
                  </option>
                ),
              )}
            </select>
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            New password (optional)
            <Input
              type="password"
              minLength={8}
              maxLength={72}
              value={draft.password}
              onChange={(event) => updateDraft("password", event.target.value)}
              autoComplete="new-password"
              placeholder="Leave blank to keep current password"
            />
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            Re-type new password
            <Input
              type="password"
              minLength={draft.password ? 8 : undefined}
              maxLength={72}
              value={draft.passwordConfirm}
              onChange={(event) =>
                updateDraft("passwordConfirm", event.target.value)
              }
              autoComplete="new-password"
            />
          </Label>
        </form>
      </AppModal>

      <AppModal
        open={deleteOpen}
        onOpenChange={(next) => {
          if (!deleteUser.isPending) setDeleteOpen(next)
        }}
        title="Delete user"
        description="Permanently removes this sign-in account from Users & role."
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={deleteUser.isPending}
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteUser.isPending || !pinned}
              onClick={() => {
                if (pinned) deleteUser.mutate(pinned.id)
              }}
            >
              {deleteUser.isPending ? "Deleting…" : "Delete permanently"}
            </Button>
          </>
        }
      >
        {pinned ? (
          <p className="text-sm text-slate-700">
            Delete <span className="font-medium">{pinned.full_name.trim()}</span>
            {pinned.email ? ` (${pinned.email})` : ""}? This cannot be undone.
            Users with operational history may need to be deactivated from
            Employees instead.
          </p>
        ) : null}
      </AppModal>
    </section>
  )
}
