import { expect, type Browser, type Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { runLocalSql } from "./disposable-stock.ts"

/** Shared by the M9.1A browser and HTTP specs. Isolated stack only (guarded in the config). */
export const M91_PASSWORD = "local-only-m91"
export const M91_USERS = {
  admin: "admin.m91@example.test",
  accounts: "accounts.m91@example.test",
  gma: "gma.m91@example.test", // Godown Manager, godown 1
  gma2: "gma2.m91@example.test", // Godown Manager, godown 1 (colleague)
  gmb: "gmb.m91@example.test", // Godown Manager, godown 2
  gmn: "gmn.m91@example.test", // Godown Manager, no godown
  office: "office.m91@example.test", // Office Manager, explicit godown 3
  office0: "office0.m91@example.test", // Office Manager, no godown
  sales: "sales.m91@example.test", // Salesperson: outside the module
  keeper: "keeper.m91@example.test", // Store Keeper assigned to godown 1: outside the module
} as const
export type M91User = keyof typeof M91_USERS

/** Reads one key from the gitignored .env.m91.local. */
function envValue(key: string) {
  const text = readFileSync(resolve(process.cwd(), ".env.m91.local"), "utf8")
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${key}=`))
  if (!line) throw new Error(`${key} missing from .env.m91.local`)
  return line.slice(key.length + 1).trim()
}
export const M91_API = envValue("VITE_SUPABASE_URL")
export const M91_ANON_KEY = envValue("VITE_SUPABASE_PUBLISHABLE_KEY")

/** Runs SQL on the m91 database only (container pinned by the config). */
export function m91Sql(sql: string, label = "m91 sql") {
  return runLocalSql(sql, label)
}

/** Signs in through the real login page. */
export async function login(page: Page, user: M91User) {
  await page.goto("/login")
  await page.getByLabel("Email").fill(M91_USERS[user])
  await page.getByLabel("Password", { exact: true }).fill(M91_PASSWORD)
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible({ timeout: 30_000 })
}

/** A fresh browser context per role so sessions never leak between roles. */
export async function asUser(browser: Browser, user: M91User) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await login(page, user)
  return { context, page }
}

/** 1x1 PNG used for attachment tests. */
export const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)

/** Signs in over HTTP and returns the access token (authenticated HTTP tests). */
export async function httpToken(user: M91User) {
  const response = await fetch(`${M91_API}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: M91_ANON_KEY, "content-type": "application/json" },
    body: JSON.stringify({ email: M91_USERS[user], password: M91_PASSWORD }),
  })
  if (!response.ok) throw new Error(`sign-in failed for ${user}: ${response.status}`)
  return ((await response.json()) as { access_token: string }).access_token
}