import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DispatchDetailPage } from "@/features/dispatch/DispatchDetailPage"
import type { DispatchDetail } from "@/lib/dispatch/api"

const getDispatchRequest = vi.fn()
const recordPartialDispatchDelivery = vi.fn()
const acknowledgeDispatchDelivery = vi.fn()
const uploadDispatchPodAsset = vi.fn()

vi.mock("@/lib/dispatch/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dispatch/api")>()),
  getDispatchRequest: (...args: unknown[]) => getDispatchRequest(...args),
  recordPartialDispatchDelivery: (...args: unknown[]) => recordPartialDispatchDelivery(...args),
  acknowledgeDispatchDelivery: (...args: unknown[]) => acknowledgeDispatchDelivery(...args),
  uploadDispatchPodAsset: (...args: unknown[]) => uploadDispatchPodAsset(...args),
}))

vi.mock("@/lib/orders/api", () => ({ getOrderLoadWeight: async () => null }))
vi.mock("@/hooks/use-document-title", () => ({ useDocumentTitle: () => undefined }))
vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({ can: (permission: string) => permission === "deliveries.execute" }),
}))

// Camera and canvas are unavailable in jsdom, so stand-ins emit the same outputs.
vi.mock("@/features/dispatch/StorePhotoCapture", () => ({
  StorePhotoCapture: ({
    photo,
    onPhotoChange,
    onGeoChange,
  }: {
    photo: File | null
    onPhotoChange: (file: File | null) => void
    onGeoChange: (geo: unknown) => void
  }) => (
    <button
      type="button"
      onClick={() => {
        onPhotoChange(new File(["p"], "photo.jpg", { type: "image/jpeg" }))
        onGeoChange({ latitude: 10, longitude: 76, accuracyM: 5, capturedAt: "2026-12-28T10:00:00Z" })
      }}
    >
      {photo ? "Photo ready" : "Take photo"}
    </button>
  ),
}))

vi.mock("@/features/dispatch/DocSealPad", () => ({
  DocSealPad: ({
    disabled,
    onSignatureChange,
  }: {
    disabled?: boolean
    onSignatureChange: (file: File | null) => void
  }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onSignatureChange(new File(["s"], "sig.png", { type: "image/png" }))}
    >
      Save signature
    </button>
  ),
}))

const dispatch = {
  id: "d1",
  request_number: "DS-1",
  order_id: "o1",
  order_number: "SO-1",
  shop_id: "s1",
  branch_id: "b1",
  status: "in_transit",
  version: 4,
  stock_consumed: true,
  assigned_to: "u1",
  total_cases: 3,
  reservations: [],
  assignments: [],
  attempts: [],
  events: [],
  delivery_lines: [
    {
      order_line_id: "l1",
      product_id: "p1",
      sku: "SKU-1",
      product_name: "Milk",
      dispatched_cases: 3,
      delivered_cases: null,
      undelivered_cases: null,
    },
  ],
} as unknown as DispatchDetail

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/dispatch/d1"]}>
        <Routes>
          <Route path="/dispatch/:dispatchId" element={<DispatchDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Fill every partial-delivery input except the signature. */
async function openAndFill(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Record partial delivery" }))
  const dialog = within(await screen.findByRole("dialog"))
  const qty = dialog.getByLabelText("Delivered cases for SKU-1")
  await user.clear(qty)
  await user.type(qty, "1")
  await user.type(dialog.getByLabelText("Partial delivery reason"), "Shop took one")
  await user.type(dialog.getByLabelText("Recipient name"), "Owner")
  expect(dialog.getByRole("button", { name: "Save signature" })).toBeDisabled()
  await user.click(dialog.getByRole("button", { name: "Take photo" }))
  return dialog
}

describe("partial delivery proof", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getDispatchRequest.mockResolvedValue(dispatch)
    recordPartialDispatchDelivery.mockResolvedValue(dispatch)
    acknowledgeDispatchDelivery.mockResolvedValue(dispatch)
    uploadDispatchPodAsset.mockImplementation(async (_id: string, kind: string) => `${kind}-id`)
  })

  it("requires photo and signature, then sends them with the partial delivery", async () => {
    const user = userEvent.setup()
    renderPage()
    const dialog = await openAndFill(user)
    const submit = dialog.getByRole("button", { name: "Record partial delivery" })
    expect(submit).toBeDisabled()

    await user.click(dialog.getByRole("button", { name: "Save signature" }))
    expect(submit).toBeEnabled()
    await user.click(submit)

    await waitFor(() => expect(recordPartialDispatchDelivery).toHaveBeenCalledTimes(1))
    expect(recordPartialDispatchDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        target_dispatch: "d1",
        delivered_lines: [{ order_line_id: "l1", delivered_cases: 1 }],
        recipient_name: "Owner",
        pod_photo_asset: "store_photo-id",
        pod_signature_asset: "signature-id",
        p_latitude: 10,
        p_longitude: 76,
      }),
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("drops the signature when quantities change and keeps proof after an error", async () => {
    recordPartialDispatchDelivery.mockRejectedValueOnce(new Error("Upload failed"))
    const user = userEvent.setup()
    renderPage()
    const dialog = await openAndFill(user)
    const submit = dialog.getByRole("button", { name: "Record partial delivery" })
    await user.click(dialog.getByRole("button", { name: "Save signature" }))

    const qty = dialog.getByLabelText("Delivered cases for SKU-1")
    await user.clear(qty)
    await user.type(qty, "2")
    expect(submit).toBeDisabled()

    await user.click(dialog.getByRole("button", { name: "Save signature" }))
    await user.click(submit)
    expect(await dialog.findByRole("alert")).toHaveTextContent("Upload failed")
    expect(submit).toBeEnabled()
  })

  it("does not carry partial proof into the full delivery form", async () => {
    const user = userEvent.setup()
    renderPage()
    const dialog = await openAndFill(user)
    await user.click(dialog.getByRole("button", { name: "Save signature" }))
    await user.click(dialog.getByRole("button", { name: "Back" }))

    await user.click(screen.getByRole("button", { name: "Record proof of delivery" }))
    const full = within(await screen.findByRole("dialog"))
    const ack = full.getByRole("button", { name: "Acknowledge delivery" })
    expect(ack).toBeDisabled()
    expect(full.queryByLabelText("Acknowledgement notes")).toBeNull()
    await user.click(full.getByRole("button", { name: "Take photo" }))
    await user.click(full.getByRole("button", { name: "Save signature" }))
    await user.click(ack)
    await waitFor(() => expect(acknowledgeDispatchDelivery).toHaveBeenCalledTimes(1))
    expect(acknowledgeDispatchDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient_name: "Owner",
        acknowledgement_notes: null,
        pod_photo_asset: "store_photo-id",
      }),
    )
  })
})
