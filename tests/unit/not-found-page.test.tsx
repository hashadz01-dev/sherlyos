import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"
import { NotFoundPage } from "@/pages/errors/NotFoundPage"

vi.mock("@/hooks/use-document-title", () => ({
  useDocumentTitle: () => undefined,
}))

describe("Page not found", () => {
  it("shows the missing address and a way back into the workspace", () => {
    render(
      <MemoryRouter initialEntries={["/missing-help"]}>
        <NotFoundPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole("heading", { name: "Page not found" })).toBeTruthy()
    expect(screen.getByText("/missing-help")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Back to overview" }).getAttribute("href")).toBe("/")
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings")
  })

  it("asks a signed-out visitor to sign in", () => {
    render(
      <MemoryRouter initialEntries={["/missing-help"]}>
        <NotFoundPage signedOut />
      </MemoryRouter>,
    )

    expect(screen.getByRole("heading", { name: "Page not found" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login")
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull()
  })
})
