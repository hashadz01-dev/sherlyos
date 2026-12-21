import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { ReceiptForm } from "@/features/receiving/ReceiptForm"
import { emptyReceiptLine, type ReceiptDraft } from "@/features/receiving/receipt-draft"
import type { ReceivingOptions } from "@/lib/receiving/api"

const godownId = "11111111-1111-4111-8111-111111111111"
const zoneId = "55555555-5555-4555-8555-555555555555"
const crateId = "66666666-6666-4666-8666-666666666666"

const options: ReceivingOptions = {
  godowns: [{ id: godownId, code: "GD1", name: "Godown-1" }],
  suppliers: [{ id: "22222222-2222-4222-8222-222222222222", name: "AVT" }],
  products: [],
  zones: [{ id: zoneId, branch_id: godownId, code: "Z1", name: "Zone 1" }],
  crates: [{ id: crateId, zone_id: zoneId, code: "CR-1", name: "Crate 1" }],
  refill_requests: [],
}

function renderForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const initial: ReceiptDraft = {
    godownId: "",
    supplierId: "",
    refillRequestId: "",
    documentReference: "",
    receivedDate: "2026-12-21",
    notes: "",
    lines: [emptyReceiptLine()],
  }
  return render(
    <QueryClientProvider client={client}>
      <ReceiptForm
        initial={initial}
        options={options}
        pending={false}
        submitLabel="Save draft"
        onSubmit={() => undefined}
      />
    </QueryClientProvider>,
  )
}

describe("receipt location pickers", () => {
  it("keeps zone and crate locked until godown then zone are chosen", async () => {
    const user = userEvent.setup()
    renderForm()

    const zone = screen.getByLabelText("Zone")
    const crate = screen.getByLabelText("Destination crate")

    // Location lists depend on the header godown, matching the supplier lock on Product.
    expect(zone).toBeDisabled()
    expect(crate).toBeDisabled()
    expect(screen.getAllByRole("option", { name: "Choose a godown first" })).toHaveLength(2)

    await user.selectOptions(screen.getByLabelText("Godown"), godownId)

    expect(zone).toBeEnabled()
    expect(crate).toBeDisabled()
    expect(screen.getByRole("option", { name: "Choose a zone" })).toBeInTheDocument()
    expect(screen.getByRole("option", { name: "Choose a zone first" })).toBeInTheDocument()

    await user.selectOptions(zone, zoneId)

    expect(crate).toBeEnabled()
    expect(screen.getByRole("option", { name: "Choose a crate" })).toBeInTheDocument()
  })
})
