import { defineConfig, devices } from "@playwright/test"
import { assertLocalPlaywrightTarget } from "./tests/e2e/assert-local-target.ts"

/**
 * Isolated M9.1A Purchasing & Cost browser and authenticated-HTTP config.
 * Loads gitignored .env.m91.local and refuses owner 54321, m81c 56321 and m82c 57321.
 * Two projects: a desktop browser and a phone-sized one (mobile responsiveness checks).
 */
process.env.SHERLYOS_ISOLATED = "1"
process.env.SHERLYOS_M91 = "1"
process.env.SHERLYOS_VITE_MODE = "m91"
process.env.SHERLYOS_PSQL_CONTAINER = "supabase_db_sherlyos_m91"

assertLocalPlaywrightTarget()

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/m9-1-purchasing-*.spec.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: ".rehearsal/m91/playwright-results.json" }]],
  use: {
    baseURL: "http://127.0.0.1:4491",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run dev -- --mode m91 --host 127.0.0.1 --port 4491 --strictPort",
    url: "http://127.0.0.1:4491",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: "**/*-mobile.spec.ts" },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: "**/m9-1-purchasing-mobile.spec.ts" },
  ],
})