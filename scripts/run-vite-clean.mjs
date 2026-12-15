/**
 * Thin Vite wrapper used by npm run dev / build / preview.
 * VitePWA with devOptions.enabled writes into dev-dist/. Stale service-worker
 * files there can keep serving an old shell after a restart, so this script
 * removes that folder first, then forwards every remaining argument to Vite.
 */
import { spawn } from "node:child_process"
import { existsSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const viteBin = join(root, "node_modules", "vite", "bin", "vite.js")
const staleDevDist = join(root, "dev-dist")

if (!existsSync(viteBin)) {
  console.error("Vite is not installed. Run npm install and try again.")
  process.exit(1)
}

// Drop the previous PWA generateSW output so a fresh worker is written on start
if (existsSync(staleDevDist)) {
  rmSync(staleDevDist, { recursive: true, force: true })
}

const child = spawn(process.execPath, [viteBin, ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
})

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 1)
})
