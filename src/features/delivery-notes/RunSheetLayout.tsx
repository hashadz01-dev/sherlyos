/**
 * Shared frame of the two sheets a run carries: the consolidated delivery note
 * and the consolidated invoice note. A4 landscape, vehicle details on the left,
 * company in the centre, driver on the right, three sign-offs at the bottom.
 */
import type { ReactNode } from "react"
import { brandLogoSrc } from "@/components/layout/BrandMark"
import { formatBillDate, type billSeller } from "@/lib/invoices/bill-sheet"

export type RunSheetHeader = {
  seller: ReturnType<typeof billSeller>
  /** Labels as saved in the plan, such as "Benz (B) · KL-43-F-948". */
  vehicles: string[]
  routes: string[]
  driverName: string | null
  helpers: string[]
}

export const sheetHead = "border border-black px-1 py-1 text-center font-bold"
export const sheetCell = "border border-black px-1 py-1 align-top break-words"

function InfoBox({ fields }: { fields: [string, string | null][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] content-start gap-x-1.5 self-start border border-black px-2 py-1">
      {fields.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="whitespace-nowrap">{label} :</dt>
          <dd className="font-bold break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function SignOff({ title, note }: { title: string; note?: string }) {
  return (
    <div>
      <p className="font-bold">{title}</p>
      <p className="mt-[14mm] border-t border-black pt-0.5">Signature{note}</p>
    </div>
  )
}

const join = (values: string[]) => values.filter(Boolean).join(", ") || null

export function RunSheetLayout({
  title,
  seller,
  vehicles,
  routes,
  driverName,
  helpers,
  dateLabel,
  date,
  reference,
  children,
}: RunSheetHeader & {
  title: string
  dateLabel: string
  date: string | null
  /** Last line of the driver box. */
  reference: [string, string | null]
  children: ReactNode
}) {
  const vehicleParts = vehicles.map((label) => {
    const at = label.lastIndexOf(" · ")
    return at < 0
      ? { name: "", number: label }
      : { name: label.slice(0, at), number: label.slice(at + 3) }
  })
  return (
    <div className="overflow-x-auto print:overflow-visible">
      {/* Landscape for this sheet only; the page unmounts it on the way out. */}
      <style>
        {"@media print { @page { size: A4 landscape; margin: 8mm } }"}
      </style>
      <article className="run-sheet-page mx-auto w-[297mm] bg-white p-[8mm] font-[Arial,Helvetica,sans-serif] text-[11px] leading-[1.3] text-black ring-1 ring-slate-200 print:w-auto print:p-[0.5mm] print:ring-0">
        <header className="grid grid-cols-[66mm_1fr_66mm] gap-4">
          <InfoBox
            fields={[
              ["Vehicle Name", join(vehicleParts.map((part) => part.name))],
              ["Vehicle No", join(vehicleParts.map((part) => part.number))],
              ["Route", join(routes)],
              // Written by hand at the gate.
              ["Starting KM", null],
              ["Ending KM", null],
            ]}
          />
          <div className="text-center">
            <img
              src={brandLogoSrc}
              alt="Sherly's"
              className="mx-auto h-[15mm] w-auto"
            />
            <p className="text-[13px] font-bold">{seller.name}</p>
            <p className="text-[10px]">
              {/* Wrap between details, never inside one. */}
              {seller.lines
                .map((line) => line.replaceAll(" ", "\u00a0"))
                .join(" | ")}
            </p>
            <h2 className="mt-1.5 text-[15px] font-bold underline underline-offset-2">
              {title}
            </h2>
          </div>
          <InfoBox
            fields={[
              ["Driver's Name", driverName],
              ["Contact Number", null],
              ["Helper", join(helpers)],
              [dateLabel, date ? formatBillDate(date) : null],
              reference,
            ]}
          />
        </header>

        {children}

        <footer className="mt-5 grid break-inside-avoid grid-cols-3 gap-10">
          <SignOff title="Dispatch By :" />
          <SignOff title="Security Guard :" note=" (checked & verified)" />
          <SignOff title="Delivery Completion Verified & Confirmed By :" />
        </footer>
      </article>
    </div>
  )
}
