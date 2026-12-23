/**
 * Centered Edit profile modal for the signed-in employee.
 * Only self-service fields are editable; designation, department, shift, and leave stay HR-controlled.
 */
import { useEffect, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  myProfileKeys,
  sidebarProfileKeys,
  updateMyProfile,
  type SidebarProfileEmployee,
} from "@/lib/alm/sidebar-profile"
import { notify } from "@/lib/utilities/notify"

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-slate-300"

type ProfileEditForm = {
  full_name: string
  phone: string
  email: string
  date_of_birth: string
  gender: string
  emergency_contact_name: string
  emergency_contact_phone: string
  address: string
}

function emptyEditForm(): ProfileEditForm {
  return {
    full_name: "",
    phone: "",
    email: "",
    date_of_birth: "",
    gender: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
    address: "",
  }
}

function formFromEmployee(
  employee: SidebarProfileEmployee,
  loginEmail: string | null | undefined,
): ProfileEditForm {
  return {
    full_name: employee.full_name ?? "",
    phone: employee.phone ?? "",
    email: employee.email ?? loginEmail ?? "",
    date_of_birth: employee.date_of_birth ?? "",
    gender: employee.gender ?? "",
    emergency_contact_name: employee.emergency_contact_name ?? "",
    emergency_contact_phone: employee.emergency_contact_phone ?? "",
    address: employee.address ?? "",
  }
}

export function ProfileEditDialog({
  open,
  employee,
  loginEmail,
  onOpenChange,
}: {
  open: boolean
  employee: SidebarProfileEmployee | null
  loginEmail: string | null | undefined
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState<ProfileEditForm>(emptyEditForm)

  // Reload the saved values each time the modal opens so Cancel discards drafts.
  useEffect(() => {
    if (!open || !employee) return
    setForm(formFromEmployee(employee, loginEmail))
  }, [open, employee, loginEmail])

  function patchForm<K extends keyof ProfileEditForm>(key: K, value: ProfileEditForm[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const saveProfile = useMutation({
    mutationFn: () =>
      updateMyProfile({
        full_name: form.full_name.trim(),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        date_of_birth: form.date_of_birth || null,
        gender: form.gender || null,
        emergency_contact_name: form.emergency_contact_name.trim() || null,
        emergency_contact_phone: form.emergency_contact_phone.trim() || null,
        address: form.address.trim() || null,
      }),
    onSuccess: async () => {
      notify.success("Profile updated")
      onOpenChange(false)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: myProfileKeys.all }),
        queryClient.invalidateQueries({ queryKey: sidebarProfileKeys.all }),
      ])
    },
    onError: (error: Error) => notify.error(error.message),
  })

  function closeIfIdle(nextOpen: boolean) {
    if (!nextOpen && saveProfile.isPending) return
    onOpenChange(nextOpen)
  }

  return (
    <Dialog open={open} onOpenChange={closeIfIdle}>
      <DialogContent className="flex max-h-[min(90vh,42rem)] flex-col gap-0 overflow-hidden bg-white p-0 text-slate-950 sm:max-w-lg">
        <DialogHeader className="shrink-0 border-b border-slate-100 px-4 py-4 pr-12">
          <DialogTitle>Edit profile</DialogTitle>
          <DialogDescription className="text-slate-600">
            Update your name, contact, and personal details. Designation, shift, and leave stay with HR.
          </DialogDescription>
        </DialogHeader>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          if (!form.full_name.trim()) {
            notify.error("Name is required")
            return
          }
          saveProfile.mutate()
        }}
      >
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto px-4 py-4 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1.5 sm:col-span-2">
          <span className="text-xs font-medium leading-4 text-slate-500">Full name</span>
          <Input
            aria-label="Full name"
            value={form.full_name}
            onChange={(event) => patchForm("full_name", event.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1.5">
          <span className="text-xs font-medium leading-4 text-slate-500">Phone</span>
          <Input
            aria-label="Phone"
            value={form.phone}
            onChange={(event) => patchForm("phone", event.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1.5">
          <span className="text-xs font-medium leading-4 text-slate-500">Email</span>
          <Input
            aria-label="Email"
            type="email"
            value={form.email}
            onChange={(event) => patchForm("email", event.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1.5">
          <span className="text-xs font-medium leading-4 text-slate-500">Date of birth</span>
          <Input
            aria-label="Date of birth"
            type="date"
            value={form.date_of_birth}
            onChange={(event) => patchForm("date_of_birth", event.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1.5">
          <span className="text-xs font-medium leading-4 text-slate-500">Gender</span>
          <select
            aria-label="Gender"
            className={selectClass}
            value={form.gender}
            onChange={(event) => patchForm("gender", event.target.value)}
          >
            <option value="">Not set</option>
            <option value="female">Female</option>
            <option value="male">Male</option>
            <option value="other">Other</option>
            <option value="undisclosed">Prefer not to say</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1.5">
          <span className="text-xs font-medium leading-4 text-slate-500">Emergency contact</span>
          <Input
            aria-label="Emergency contact"
            value={form.emergency_contact_name}
            onChange={(event) => patchForm("emergency_contact_name", event.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1.5">
          <span className="text-xs font-medium leading-4 text-slate-500">Emergency phone</span>
          <Input
            aria-label="Emergency phone"
            value={form.emergency_contact_phone}
            onChange={(event) => patchForm("emergency_contact_phone", event.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1.5 sm:col-span-2">
          <span className="text-xs font-medium leading-4 text-slate-500">Address</span>
          <textarea
            aria-label="Address"
            className="min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
            value={form.address}
            onChange={(event) => patchForm("address", event.target.value)}
          />
        </label>
        </div>
        <DialogFooter className="mx-0 mb-0 shrink-0 bg-white">
          <Button
            type="button"
            variant="outline"
            disabled={saveProfile.isPending}
            onClick={() => closeIfIdle(false)}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={saveProfile.isPending}>
            {saveProfile.isPending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </form>
      </DialogContent>
    </Dialog>
  )
}
