import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { DamageEvidencePanel } from "@/features/damage/components/DamageEvidencePanel"
import { damagePhotoPreview } from "@/lib/damage/api"

vi.mock("@/lib/damage/api", () => ({
  damagePhotoPreview: vi.fn(async (id: string) => `https://example.test/${id}`),
}))

function renderPanel(
  evidence: Array<{
    id: string
    finalized: boolean
    mime_type: string | null
    uploaded_at: string
    note?: string | null
  }> = [],
  sessionPhotos: Array<{
    id: string
    url: string
    name: string
    evidenceId?: string
  }> = [],
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <DamageEvidencePanel evidence={evidence} sessionPhotos={sessionPhotos} />
    </QueryClientProvider>,
  )
}

describe("damage evidence viewer", () => {
  it("keeps the empty state when nothing is viewable", () => {
    renderPanel()
    expect(
      screen.getByText("No finalized evidence is available for this report."),
    ).toBeInTheDocument()
  })

  it("shows each attached image as a thumbnail with View", async () => {
    const user = userEvent.setup()
    renderPanel(
      [],
      [
        { id: "a", url: "blob:photo-a", name: "carton-a.jpg" },
        { id: "b", url: "blob:photo-b", name: "carton-b.jpg" },
      ],
    )

    expect(screen.getByRole("img", { name: "Evidence photo" })).toHaveAttribute(
      "src",
      "blob:photo-a",
    )
    expect(
      screen.getByRole("img", { name: "Evidence photo 2" }),
    ).toHaveAttribute("src", "blob:photo-b")
    const viewButtons = screen.getAllByRole("button", { name: "View" })
    expect(viewButtons).toHaveLength(2)
    await user.click(viewButtons[0]!)
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    expect(screen.getByText("Evidence (2)")).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "Evidence photo" })).toHaveAttribute(
      "src",
      "blob:photo-a",
    )
  })

  it("loads a finalized photo preview without a separate Preview click", async () => {
    renderPanel([
      {
        id: "e65e1ff5-dfb1-40ce-8d94-ba892d0e6b60",
        finalized: true,
        mime_type: "image/jpeg",
        uploaded_at: "2026-12-22T11:16:15.959Z",
      },
    ])

    expect(
      await screen.findByRole("img", { name: "Evidence photo" }),
    ).toHaveAttribute(
      "src",
      "https://example.test/e65e1ff5-dfb1-40ce-8d94-ba892d0e6b60",
    )
    expect(damagePhotoPreview).toHaveBeenCalledWith(
      "e65e1ff5-dfb1-40ce-8d94-ba892d0e6b60",
    )
  })

  it("keeps the local capture visible after the report lists the finalized row", () => {
    renderPanel(
      [
        {
          id: "ev-1",
          finalized: true,
          mime_type: "image/jpeg",
          uploaded_at: "2026-12-22T11:16:15.959Z",
        },
      ],
      [
        {
          id: "ev-1",
          evidenceId: "ev-1",
          url: "blob:just-captured",
          name: "damage-proof.jpg",
        },
      ],
    )

    expect(
      screen.getByRole("img", { name: "Evidence photo" }),
    ).toHaveAttribute("src", "blob:just-captured")
  })

  it("exposes a delete control next to a single attached image", async () => {
    const user = userEvent.setup()
    const onRemove = vi.fn()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <DamageEvidencePanel
          evidence={[]}
          sessionPhotos={[
            { id: "a", url: "blob:photo-a", name: "carton-a.jpg" },
          ]}
          onRemove={onRemove}
        />
      </QueryClientProvider>,
    )

    expect(
      screen.getByRole("img", { name: "Evidence photo" }),
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Delete image" }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Delete image" }))
    expect(onRemove).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a", src: "blob:photo-a" }),
    )
  })
})
