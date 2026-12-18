import type { ReactNode } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

export function AppModal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  headerAction,
  contentClassName,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children?: ReactNode
  footer?: ReactNode
  /** Optional control beside the title, such as Edit. */
  headerAction?: ReactNode
  /** Extra classes for DialogContent (width / scroll for tall forms). */
  contentClassName?: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={["bg-white text-slate-950", contentClassName].filter(Boolean).join(" ")}
      >
        <DialogHeader>
          <div className="flex items-start justify-between gap-3 pr-8">
            <div className="min-w-0 flex-1">
              <DialogTitle>{title}</DialogTitle>
              {description ? (
                <DialogDescription className="text-slate-600">
                  {description}
                </DialogDescription>
              ) : null}
            </div>
            {headerAction}
          </div>
        </DialogHeader>
        {children}
        {footer ? <DialogFooter className="bg-white">{footer}</DialogFooter> : null}
      </DialogContent>
    </Dialog>
  )
}
