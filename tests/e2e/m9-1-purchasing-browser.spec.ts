import { expect, test, type Page } from "@playwright/test"
import { asUser, TINY_PNG } from "./m9-1-purchasing-helpers.ts"

/**
 * M9.1A browser validation for Purchasing & Cost, run against the isolated m91 stack.
 * Serial: later tests reuse the tickets created by earlier ones (same worker, module state).
 */
test.describe.configure({ mode: "serial", timeout: 90_000 })

const RUN = Date.now().toString(36)
const TITLE = `M91 trolley wheels ${RUN}`
const CANCEL_TITLE = `M91 cancel me ${RUN}`
const ACC_TITLE = `M91 accounts office ${RUN}`
const OFFICE_TITLE = `M91 office chairs ${RUN}`
const DENIED = "You do not have access to this page"

// State handed from one test to the next.
let ticketUrl = ""
let ticketNo = ""

/** Fills the common ticket fields. Godown scope is auto-selected for single-godown users. */
async function fillTicket(page: Page, title: string, scope: "godown" | "office") {
  await page.getByLabel("Title", { exact: true }).fill(title)
  await page.getByLabel("Category", { exact: true }).selectOption({ label: "Godown equipment" })
  await page.getByLabel("Needed for", { exact: true }).selectOption(scope)
  await page.getByLabel("Priority", { exact: true }).selectOption("high")
  await page.getByLabel("Description", { exact: true }).fill("Wheels are worn and unsafe.")
  await page.getByLabel("Justification", { exact: true }).fill("A worker could be hurt by them.")
}

/** Option labels of a select, read only after the form context has loaded (options beyond the placeholder). */
async function optionsOf(page: Page, label: string) {
  const select = page.getByLabel(label, { exact: true })
  await expect(select).toBeVisible({ timeout: 20_000 })
  await expect(select.locator("option")).not.toHaveCount(1, { timeout: 20_000 })
  return (await select.locator("option").allTextContents()).join("|")
}
async function addItem(page: Page, n: number, description: string, qty: string, unit: string, cost: string) {
  await page.getByRole("button", { name: "Add item" }).click()
  await page.getByLabel(`Item ${n} description`, { exact: true }).fill(description)
  await page.getByLabel(`Item ${n} quantity`, { exact: true }).fill(qty)
  await page.getByLabel(`Item ${n} unit`, { exact: true }).fill(unit)
  await page.getByLabel(`Item ${n} unit cost`, { exact: true }).fill(cost)
}

test("Godown Manager signs in and sees Purchasing & Cost in the sidebar", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  const nav = page.getByRole("navigation", { name: "Primary" })
  await expect(nav.getByRole("link", { name: "Tickets", exact: true })).toBeVisible()
  // Admin-only screens are not offered to a Godown Manager.
  await expect(nav.getByRole("link", { name: "Approvals", exact: true })).toHaveCount(0)
  await page.goto("/purchasing")
  await expect(page.getByRole("heading", { name: "Purchasing & Cost" })).toBeVisible()
  await context.close()
})

test("creates a draft with several items and an exact calculated estimate", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  await page.goto("/purchasing/tickets/new")
  await expect(page.getByRole("heading", { name: "New ticket" })).toBeVisible()
  await fillTicket(page, TITLE, "godown")
  // The only assigned godown is selected for the manager automatically.
  await expect(page.getByLabel("Godown", { exact: true })).not.toHaveValue("")
  await addItem(page, 1, "Trolley wheel", "2", "pcs", "1000.50")
  await addItem(page, 2, "Axle bolt", "3", "pcs", "250.25")
  await addItem(page, 3, "Grease tube", "1", "pcs", "99.99")
  // 2 x 1000.50 + 3 x 250.25 + 1 x 99.99 = 2851.74, computed without floating point.
  await expect(page.getByLabel("Estimated expenditure")).toHaveValue("2851.74")
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page).toHaveURL(/\/purchasing\/tickets\/[0-9a-f-]{36}$/, { timeout: 20_000 })
  ticketUrl = new URL(page.url()).pathname
  const heading = page.getByRole("heading", { level: 1 })
  await expect(heading).toContainText(TITLE)
  ticketNo = ((await heading.textContent()) ?? "").split("·")[0].trim()
  expect(ticketNo).toMatch(/\S+/)
  await expect(page.getByText(/2,851\.74/).first()).toBeVisible()
  await expect(page.getByRole("region", { name: "Items" }).getByRole("row")).toHaveCount(4) // header + 3
  await expect(page.getByRole("button", { name: "Submit for review" })).toBeVisible()
  await context.close()
})

test("edits the draft: change title, quantity, and remove an item", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  await page.goto(ticketUrl)
  await page.getByRole("link", { name: "Edit draft" }).click()
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(TITLE)
  await page.getByLabel("Title", { exact: true }).fill(`${TITLE} v2`)
  await page.getByLabel("Item 1 quantity", { exact: true }).fill("3") // 3 x 1000.50 = 3001.50
  await page.getByRole("button", { name: "Remove" }).nth(2).click() // drop the grease tube
  // 3001.50 + 750.75 = 3752.25
  await expect(page.getByLabel("Estimated expenditure")).toHaveValue("3752.25")
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page).toHaveURL(new RegExp(`${ticketUrl}$`), { timeout: 20_000 })
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`${TITLE} v2`)
  await expect(page.getByText(/3,752\.25/).first()).toBeVisible()
  await expect(page.getByRole("region", { name: "Items" }).getByRole("row")).toHaveCount(3) // header + 2
  await context.close()
})

test("attaches a file, retrieves it through a signed link, and rejects a bad type", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  await page.goto(ticketUrl)
  // A text file is refused before any upload starts.
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not allowed"),
  })
  await expect(page.getByRole("alert").filter({ hasText: /PDF|JPEG|PNG|type/i }).first()).toBeVisible()
  // A PNG goes through reserve, upload and finalize.
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: "quote.png",
    mimeType: "image/png",
    buffer: TINY_PNG,
  })
  await page.getByLabel("File label").fill("Supplier quote")
  await page.getByRole("button", { name: "Upload file" }).click()
  const files = page.getByRole("region", { name: "Files" })
  await expect(files.getByText("Supplier quote")).toBeVisible({ timeout: 20_000 })
  await expect(files.getByText(/quote\.png/)).toBeVisible()
  // Open: a short-lived signed URL that serves the same bytes.
  const popupPromise = context.waitForEvent("page")
  await files.getByRole("button", { name: "Open" }).click()
  const popup = await popupPromise
  const signedUrl = popup.url()
  expect(signedUrl).toContain("/storage/v1/object/sign/purchasing-cost-documents/")
  const fetched = await context.request.get(signedUrl)
  expect(fetched.status()).toBe(200)
  expect((await fetched.body()).length).toBe(TINY_PNG.length)
  await popup.close()
  await context.close()
})

test("submits the ticket and the detail view reflects it", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  await page.goto(ticketUrl)
  await page.getByRole("button", { name: "Submit for review" }).click()
  const history = page.getByRole("region", { name: "History" })
  await expect(history.getByText("Submitted for review").first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole("button", { name: "Submit for review" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Edit draft" })).toHaveCount(0)
  await expect(page.getByText("Not approved yet")).toBeVisible() // approval is a later milestone
  await context.close()
})

test("adds a comment that appears on the ticket and in its history", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  await page.goto(ticketUrl)
  const comments = page.getByRole("region", { name: "Comments" })
  await comments.getByLabel("Add a comment").fill(`Quotation attached ${RUN}`)
  await comments.getByRole("button", { name: "Post comment" }).click()
  await expect(comments.getByText(`Quotation attached ${RUN}`)).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole("region", { name: "History" }).getByText("Comment added")).toBeVisible()
  await context.close()
})

test("cancels a second draft with a reason", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  await page.goto("/purchasing/tickets/new")
  await fillTicket(page, CANCEL_TITLE, "godown")
  await page.getByLabel("Estimated expenditure").fill("500.00")
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page).toHaveURL(/\/purchasing\/tickets\/[0-9a-f-]{36}$/, { timeout: 20_000 })
  await page.getByRole("button", { name: "Cancel ticket" }).click()
  const dialog = page.getByRole("dialog")
  // The confirm button stays disabled until a reason is given.
  await expect(dialog.getByRole("button", { name: "Cancel ticket" })).toBeDisabled()
  await dialog.getByLabel("Cancellation reason").fill("Raised by mistake")
  await dialog.getByRole("button", { name: "Cancel ticket" }).click()
  await expect(page.getByRole("region", { name: "History" }).getByText("Cancelled").first()).toBeVisible({
    timeout: 20_000,
  })
  // A cancelled ticket offers no further actions.
  await expect(page.getByRole("button", { name: "Cancel ticket" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Submit for review" })).toHaveCount(0)
  await context.close()
})

test("list, board, search and filters", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  await page.goto("/purchasing/tickets")
  const search = page.getByLabel("Search tickets")
  await search.fill(RUN)
  // List view: both tickets, with their status.
  const row = (title: string) => page.getByRole("row").filter({ hasText: title })
  await expect(row(`${TITLE} v2`)).toContainText("Submitted")
  await expect(row(CANCEL_TITLE)).toContainText("Cancelled")
  // Filters narrow it down.
  await page.getByLabel("Status", { exact: true }).selectOption("submitted")
  await expect(row(`${TITLE} v2`)).toBeVisible()
  await expect(row(CANCEL_TITLE)).toHaveCount(0)
  await page.getByLabel("Status", { exact: true }).selectOption("draft")
  await expect(page.getByText("No tickets")).toBeVisible()
  await page.getByRole("button", { name: "Clear filters" }).click()
  await search.fill(RUN)
  await page.getByLabel("Priority", { exact: true }).selectOption("low")
  await expect(page.getByText("No tickets")).toBeVisible()
  await page.getByLabel("Priority", { exact: true }).selectOption("high")
  await expect(row(`${TITLE} v2`)).toBeVisible()
  // "Mine" and "Assigned to me" views.
  await page.getByRole("button", { name: "Assigned to me" }).click()
  await expect(page.getByText("No tickets")).toBeVisible()
  await page.getByRole("button", { name: "My tickets" }).click()
  await expect(row(`${TITLE} v2`)).toBeVisible()
  // Board: cards sit in the right columns, no drag and drop.
  await page.getByRole("button", { name: "Board" }).click()
  await expect(page.getByRole("region", { name: "Awaiting Admin" }).getByText(`${TITLE} v2`)).toBeVisible()
  await expect(page.getByRole("region", { name: "Closed or rejected" })).toBeVisible()
  await page.getByRole("region", { name: "Awaiting Admin" }).getByText(`${TITLE} v2`).click()
  await expect(page).toHaveURL(new RegExp(`${ticketUrl}$`))
  await context.close()
})

test("a colleague on the same godown sees the ticket; another godown does not", async ({ browser }) => {
  const colleague = await asUser(browser, "gma2")
  await colleague.page.goto(ticketUrl)
  await expect(colleague.page.getByRole("heading", { level: 1 })).toContainText(TITLE)
  // Not the requester, so there are no edit or cancel actions.
  await expect(colleague.page.getByRole("button", { name: "Cancel ticket" })).toHaveCount(0)
  await colleague.context.close()

  const other = await asUser(browser, "gmb")
  await other.page.goto("/purchasing/tickets")
  await other.page.getByLabel("Search tickets").fill(RUN)
  await expect(other.page.getByText("No tickets")).toBeVisible({ timeout: 20_000 })
  // Direct route to the other godown's ticket is refused by the database.
  await other.page.goto(ticketUrl)
  await expect(other.page.getByRole("alert")).toContainText(/not found/i)
  await expect(other.page.getByRole("heading", { level: 1, name: new RegExp(TITLE) })).toHaveCount(0)
  // Raising a ticket only offers its own godown.
  await other.page.goto("/purchasing/tickets/new")
  const godowns = await optionsOf(other.page, "Godown")
  expect(godowns).toContain("Godown 2")
  expect(godowns).not.toContain("Godown 1")
  await other.context.close()
})

test("Admin sees the ticket for oversight but cannot raise tickets", async ({ browser }) => {
  const { context, page } = await asUser(browser, "admin")
  const nav = page.getByRole("navigation", { name: "Primary" })
  await expect(nav.getByRole("link", { name: "Approvals", exact: true })).toBeVisible()
  await page.goto("/purchasing/tickets")
  await page.getByLabel("Search tickets").fill(RUN)
  await expect(page.getByRole("row").filter({ hasText: `${TITLE} v2` })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole("link", { name: "New ticket" })).toHaveCount(0)
  await page.goto("/purchasing/tickets/new")
  await expect(page.getByText(DENIED)).toBeVisible()
  // Edit routes need the create permission too.
  await page.goto(`${ticketUrl}/edit`)
  await expect(page.getByText(DENIED)).toBeVisible()
  await context.close()
})

test("Accounts raises an office ticket and a godown ticket, and sees every godown", async ({ browser }) => {
  const { context, page } = await asUser(browser, "accounts")
  await page.goto("/purchasing/tickets/new")
  const scopes = await optionsOf(page, "Needed for")
  expect(scopes).toContain("The office")
  expect(scopes).toContain("A godown")
  await fillTicket(page, ACC_TITLE, "office")
  await page.getByLabel("Estimated expenditure").fill("1200.00")
  await page.getByRole("button", { name: "Save and submit for review" }).click()
  await expect(page).toHaveURL(/\/purchasing\/tickets\/[0-9a-f-]{36}$/, { timeout: 20_000 })
  await expect(page.getByRole("region", { name: "History" }).getByText("Submitted for review").first()).toBeVisible()
  // A godown ticket: Accounts may choose any godown, so the Godown field is not preselected.
  await page.goto("/purchasing/tickets/new")
  await fillTicket(page, `${ACC_TITLE} godown`, "godown")
  await expect(page.getByLabel("Godown", { exact: true })).toHaveValue("")
  await page.getByLabel("Godown", { exact: true }).selectOption({ label: await page.getByLabel("Godown", { exact: true }).locator("option", { hasText: "Godown 2" }).first().textContent().then((s) => s ?? "") })
  await page.getByLabel("Estimated expenditure").fill("300.00")
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page).toHaveURL(/\/purchasing\/tickets\/[0-9a-f-]{36}$/, { timeout: 20_000 })
  // Accounts has consolidated read access: it also sees the other godown's ticket.
  await page.goto("/purchasing/tickets")
  await page.getByLabel("Search tickets").fill(RUN)
  await expect(page.getByRole("row").filter({ hasText: `${TITLE} v2` })).toBeVisible({ timeout: 20_000 })
  await context.close()
})

test("Office Manager: office tickets and the explicitly assigned godown only", async ({ browser }) => {
  const { context, page } = await asUser(browser, "office")
  await page.goto("/purchasing/tickets/new")
  const scopes = await optionsOf(page, "Needed for")
  expect(scopes).toContain("The office")
  expect(scopes).toContain("A godown")
  await fillTicket(page, OFFICE_TITLE, "office")
  await page.getByLabel("Estimated expenditure").fill("800.00")
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page).toHaveURL(/\/purchasing\/tickets\/[0-9a-f-]{36}$/, { timeout: 20_000 })
  await page.goto("/purchasing/tickets")
  await page.getByLabel("Search tickets").fill(RUN)
  // Sees office tickets (its own and Accounts') but not the godown 1 ticket.
  await expect(page.getByRole("row").filter({ hasText: OFFICE_TITLE })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole("row").filter({ hasText: ACC_TITLE })).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: `${TITLE} v2` })).toHaveCount(0)
  await page.goto(ticketUrl)
  await expect(page.getByRole("alert")).toContainText(/not found/i)
  await context.close()

  // An Office Manager with no godown can only raise office tickets.
  const bare = await asUser(browser, "office0")
  await bare.page.goto("/purchasing/tickets/new")
  const bareScopes = await optionsOf(bare.page, "Needed for")
  expect(bareScopes).toContain("The office")
  expect(bareScopes).not.toContain("A godown")
  await bare.context.close()
})

test("a Godown Manager with no godown cannot raise a ticket", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gmn")
  await page.goto("/purchasing/tickets/new")
  await expect(page.getByRole("alert")).toContainText(/not assigned to a godown/i)
  await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0)
  await context.close()
})

for (const user of ["sales", "keeper"] as const) {
  test(`${user}: no Purchasing & Cost menu and every route is refused`, async ({ browser }) => {
    const { context, page } = await asUser(browser, user)
    const nav = page.getByRole("navigation", { name: "Primary" })
    await expect(nav.getByRole("link", { name: "Tickets", exact: true })).toHaveCount(0)
    await expect(nav.getByRole("link", { name: "Approvals", exact: true })).toHaveCount(0)
    for (const path of ["/purchasing", "/purchasing/tickets", "/purchasing/tickets/new", ticketUrl, `${ticketUrl}/edit`, "/purchasing/approvals"]) {
      await page.goto(path)
      await expect(page.getByText(DENIED)).toBeVisible({ timeout: 20_000 })
    }
    await context.close()
  })
}