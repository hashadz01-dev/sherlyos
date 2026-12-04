/**
 * The two halves of the restock compose window:
 *  - RestockFieldsForm (left): one input per template field.
 *  - RestockMailPreview (right): the email as it will be sent, with unfilled blanks highlighted.
 */
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type {
  PreviewPart,
  RestockTemplate,
  TemplateValues,
} from "@/lib/emails/restock-templates"

export function RestockFieldsForm({
  template,
  values,
  onChange,
  disabled,
}: {
  template: RestockTemplate
  values: TemplateValues
  onChange: (key: string, value: string) => void
  disabled: boolean
}) {
  return (
    <div className="grid gap-3">
      {template.fields.map((field) => {
        const id = `restock-field-${field.key}`
        return (
          <div key={field.key} className="grid gap-1.5">
            <Label htmlFor={id} className="text-sm font-medium">
              {field.label}
              {field.optional ? (
                <span className="font-normal text-muted-foreground"> (optional)</span>
              ) : null}
            </Label>
            {field.kind === "textarea" ? (
              <textarea
                id={id}
                className="min-h-20 w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                value={values[field.key] ?? ""}
                placeholder={field.placeholder}
                maxLength={2_000}
                disabled={disabled}
                onChange={(event) => onChange(field.key, event.target.value)}
              />
            ) : (
              <Input
                id={id}
                type={field.kind === "date" ? "date" : "text"}
                autoComplete="off"
                value={values[field.key] ?? ""}
                placeholder={field.placeholder}
                maxLength={200}
                disabled={disabled}
                onChange={(event) => onChange(field.key, event.target.value)}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Runs of text; blank runs are shown highlighted so it is obvious what is still to be filled. */
function Parts({ parts }: { parts: PreviewPart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        part.blank ? (
          <mark
            key={index}
            data-blank="true"
            className="rounded bg-amber-100 px-1 font-medium text-amber-900"
          >
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  )
}

export function RestockMailPreview({
  to,
  subject,
  body,
}: {
  /** The To field as typed, shown so the whole mail can be checked in one place. */
  to: string
  subject: PreviewPart[]
  body: PreviewPart[]
}) {
  return (
    <section aria-label="Email preview" className="grid content-start gap-2">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Email preview
      </p>
      <div className="rounded-xl border border-border bg-muted/30 p-4 text-sm">
        <p className="break-words">
          <span className="text-muted-foreground">To: </span>
          {to.trim() ? to : <span className="text-muted-foreground italic">no recipient yet</span>}
        </p>
        <p className="mt-1 break-words">
          <span className="text-muted-foreground">Subject: </span>
          <span className="font-medium">
            <Parts parts={subject} />
          </span>
        </p>
        {/* pre-wrap keeps the template's line breaks exactly as they will arrive. */}
        <div className="mt-3 rounded-lg border border-border bg-white p-3 break-words whitespace-pre-wrap">
          <Parts parts={body} />
        </div>
      </div>
    </section>
  )
}
