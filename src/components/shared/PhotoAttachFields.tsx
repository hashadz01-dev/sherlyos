import { useRef, type ChangeEvent, type ReactNode } from "react"
import { Button } from "@/components/ui/button"

/**
 * Note and file control for photographic evidence.
 * The note wraps inside its own box. A single-line input let long notes paint
 * over the native file control ("Choose File" sitting inside the note text).
 * Optional dualActions replaces the native file control with Choose / Take photo.
 */
export function PhotoAttachFields({
  note = "",
  onNoteChange,
  noteAriaLabel = "Photo note",
  showNote = false,
  fileAriaLabel,
  fileSectionLabel,
  accept,
  disabled,
  maxLength = 500,
  onFile,
  dualActions,
  children,
}: {
  note?: string
  onNoteChange?: (value: string) => void
  noteAriaLabel?: string
  /** Opt-in note field; damage / receiving / verification leave this off. */
  showNote?: boolean
  fileAriaLabel: string
  /** When set (and dualActions is off), labels the native file control. */
  fileSectionLabel?: string
  accept: string
  disabled?: boolean
  maxLength?: number
  onFile: (file: File | undefined) => void
  /** Side-by-side Choose a file / Take a photo; camera stays closed until clicked. */
  dualActions?: {
    chooseLabel?: string
    takePhotoLabel?: string
    onTakePhoto: () => void
    takePhotoDisabled?: boolean
  }
  children?: ReactNode
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Allow the same file to be chosen again after a failed finalize.
    event.target.value = ""
    onFile(file)
  }

  return (
    <div className="grid min-w-0 gap-3">
      {showNote ? (
        <label className="grid min-w-0 gap-1 text-sm">
          Note
          <textarea
            aria-label={noteAriaLabel}
            value={note}
            disabled={disabled}
            rows={2}
            maxLength={maxLength}
            onChange={(event) => onNoteChange?.(event.target.value)}
            className="min-h-16 w-full min-w-0 resize-y overflow-auto rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm break-words"
          />
        </label>
      ) : null}

      {dualActions ? (
        <>
          <input
            ref={fileInputRef}
            aria-label={fileAriaLabel}
            type="file"
            accept={accept}
            disabled={disabled}
            onChange={choose}
            className="sr-only"
            tabIndex={-1}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => fileInputRef.current?.click()}
            >
              {dualActions.chooseLabel ?? "Choose a file"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || dualActions.takePhotoDisabled}
              onClick={dualActions.onTakePhoto}
            >
              {dualActions.takePhotoLabel ?? "Take a photo"}
            </Button>
          </div>
          {children}
        </>
      ) : (
        <>
          {children}
          <div className="grid min-w-0 gap-1">
            {fileSectionLabel ? (
              <p className="text-sm font-medium">{fileSectionLabel}</p>
            ) : null}
            <input
              aria-label={fileAriaLabel}
              type="file"
              accept={accept}
              disabled={disabled}
              onChange={choose}
              className="block w-full max-w-full min-w-0 text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5"
            />
          </div>
        </>
      )}
    </div>
  )
}
