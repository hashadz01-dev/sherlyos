import { expect, test, type Page } from "@playwright/test"
import { asUser } from "./m9-1-purchasing-helpers.ts"

/**
 * M9.1A mobile responsiveness (Pixel 7 profile, 412 px wide) on the isolated m91 stack.
 * The page itself must never scroll sideways; wide tables scroll inside their own container.
 */
test.describe.configure({ mode: "serial", timeout: 90_000 })

const RUN = Date.now().toString(36)
const TITLE = `M91 mobile ticket ${RUN}`
let ticketUrl = ""

/** True when the document is wider than the viewport (a sideways scroll on the page). */
async function overflowsHorizontally(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
}

test("navigation drawer reaches Purchasing & Cost tickets", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  expect(page.viewportSize()?.width).toBeLessThan(500)
  await page.getByRole("button", { name: "Open navigation" }).click()
  // Menu groups are collapsed in the drawer; open the Purchasing & Cost group like a user would.
  const nav = page.getByRole("navigation", { name: "Primary" })
  await nav.getByRole("button", { name: /Purchasing & Cost/ }).click()
  const link = nav.getByRole("link", { name: "Tickets", exact: true })
  await expect(link).toBeVisible()
  await link.click()
  await expect(page).toHaveURL(/\/purchasing\/tickets$/)
  await expect(page.getByRole("heading", { name: "Tickets", level: 1 })).toBeVisible()
  expect(await overflowsHorizontally(page)).toBe(false)
  await page.screenshot({ path: ".rehearsal/m91/screens/mobile-tickets-list.png" })
  await context.close()
})

test("the ticket form fits the phone and a ticket can be raised", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  await page.goto("/purchasing/tickets/new")
  await expect(page.getByLabel("Title", { exact: true })).toBeVisible()
  await page.getByLabel("Title", { exact: true }).fill(TITLE)
  await page.getByLabel("Category", { exact: true }).selectOption({ label: "Godown equipment" })
  await page.getByLabel("Description", { exact: true }).fill("Phone-sized form check.")
  await page.getByLabel("Justification", { exact: true }).fill("Checking the layout.")
  await page.getByRole("button", { name: "Add item" }).click()
  await page.getByLabel("Item 1 description", { exact: true }).fill("Wheel")
  await page.getByLabel("Item 1 unit cost", { exact: true }).fill("10.00")
  // Every field and both action buttons stay inside the viewport width.
  const width = page.viewportSize()!.width
  for (const locator of [
    page.getByLabel("Title", { exact: true }),
    page.getByLabel("Item 1 description", { exact: true }),
    page.getByRole("button", { name: "Save draft" }),
    page.getByRole("button", { name: "Save and submit for review" }),
  ]) {
    await locator.scrollIntoViewIfNeeded()
    const box = (await locator.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
  }
  expect(await overflowsHorizontally(page)).toBe(false)
  await page.screenshot({ path: ".rehearsal/m91/screens/mobile-new-ticket.png", fullPage: true })
  await page.getByRole("button", { name: "Save and submit for review" }).click()
  await expect(page).toHaveURL(/\/purchasing\/tickets\/[0-9a-f-]{36}$/, { timeout: 20_000 })
  ticketUrl = new URL(page.url()).pathname
  await context.close()
})

test("detail, comments, files, list scrolling and board fit the phone", async ({ browser }) => {
  const { context, page } = await asUser(browser, "gma")
  await page.goto(ticketUrl)
  await expect(page.getByRole("heading", { level: 1 })).toContainText(TITLE)
  const comments = page.getByRole("region", { name: "Comments" })
  await comments.getByLabel("Add a comment").fill("From a phone")
  await comments.getByRole("button", { name: "Post comment" }).click()
  await expect(comments.getByText("From a phone")).toBeVisible({ timeout: 20_000 })
  expect(await overflowsHorizontally(page)).toBe(false)
  await page.screenshot({ path: ".rehearsal/m91/screens/mobile-ticket-detail.png", fullPage: true })

  // The wide list table scrolls inside its own container instead of widening the page.
  await page.goto("/purchasing/tickets")
  await page.getByLabel("Search tickets").fill(RUN)
  await expect(page.getByRole("row").filter({ hasText: TITLE })).toBeVisible({ timeout: 20_000 })
  expect(await overflowsHorizontally(page)).toBe(false)
  const shellScrolls = await page.locator("table").evaluate((table) => {
    const shell = table.parentElement!
    return shell.scrollWidth > shell.clientWidth
  })
  expect(shellScrolls).toBe(true)

  // Board view.
  await page.getByRole("button", { name: "Board" }).click()
  await expect(page.getByRole("region", { name: "Awaiting Admin" }).getByText(TITLE)).toBeVisible()
  expect(await overflowsHorizontally(page)).toBe(false)
  await page.screenshot({ path: ".rehearsal/m91/screens/mobile-board.png" })
  await context.close()
})

test("an unauthorized role has no Purchasing & Cost entry on mobile", async ({ browser }) => {
  const { context, page } = await asUser(browser, "sales")
  await page.getByRole("button", { name: "Open navigation" }).click()
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: /Purchasing & Cost/ })).toHaveCount(0)
  await page.goto("/purchasing/tickets")
  await expect(page.getByText("You do not have access to this page")).toBeVisible()
  await context.close()
})