/**
 * Thin Vite wrapper used by npm run dev / build / preview.
 * VitePWA with devOptions.enabled writes into dev-dist/. Stale service-worker
 * files there can keep serving an old shell after a restart, so this script
 * removes that folder first, then forwards every remaining argument to Vite.
 *
 * Also clears node_modules/.vite so browsers never hit 504 Outdated Optimize Dep
 * from a half-rebuilt dep graph after config / lockfile changes.
 *
 * Windows usernames with `#` (C:\\Users\\#Dev\\...) break Vite 8 / Rolldown:
 * native path APIs treat `#` as a URL fragment (os error 5 / missing files).
 * subst and junctions still expand via realpathSync.native, so we mirror into
 * a real hash-free directory and run Vite from there. A background robocopy
 * keeps Cursor edits under the `#` path flowing into that workdir for HMR.
 */
import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, rmSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(join(dirname(fileURLToPath(import.meta.url)), ".."))
const viteBin = join(root, "node_modules", "vite", "bin", "vite.js")
const staleDevDist = join(root, "dev-dist")

/** Physical workdir without `#` — Rolldown can load files from here. */
const HASH_SAFE_APP_DIR = "C:\\sherlyos-app"

/** Dev ports Vite may hold from a previous `npm run dev` that never exited. */
const VITE_DEV_PORTS = [5173, 5174, 5175]

if (!existsSync(viteBin)) {
  console.error("Vite is not installed. Run npm install and try again.")
  process.exit(1)
}

/**
 * Remove a cache/workdir folder if present (ignore missing / locked races).
 * @param {string} absolutePath
 * @param {string} label
 */
function removeIfPresent(absolutePath, label) {
  if (!existsSync(absolutePath)) return
  try {
    rmSync(absolutePath, { recursive: true, force: true })
    console.info(`Cleared ${label}: ${absolutePath}`)
  } catch (error) {
    console.warn(`Could not clear ${label} at ${absolutePath}:`, error)
  }
}

// Drop the previous PWA generateSW output so a fresh worker is written on start
removeIfPresent(staleDevDist, "dev-dist")
removeIfPresent(join(HASH_SAFE_APP_DIR, "dev-dist"), "mirrored dev-dist")

// Wipe optimize-deps caches in both trees so ?v= hashes match this process.
removeIfPresent(join(root, "node_modules", ".vite"), "workspace Vite cache")
removeIfPresent(join(HASH_SAFE_APP_DIR, "node_modules", ".vite"), "mirrored Vite cache")

/**
 * On Windows, stop orphan Vite listeners so we do not land on :5174 while an
 * older optimizer still owns :5173 (browser + SW then pin mismatched hashes).
 */
function stopOrphanViteDevServers() {
  if (process.platform !== "win32") return

  /** @type {Set<number>} */
  const pids = new Set()

  for (const port of VITE_DEV_PORTS) {
    try {
      const stdout = execFileSync("netstat", ["-ano"], { encoding: "utf8" })
      for (const line of stdout.split(/\r?\n/)) {
        if (!line.includes(`:${port}`) || !line.includes("LISTENING")) continue
        const parts = line.trim().split(/\s+/)
        const pid = Number(parts[parts.length - 1])
        if (Number.isFinite(pid) && pid > 0) pids.add(pid)
      }
    } catch {
      // netstat unavailable — skip; Vite will pick the next free port.
    }
  }

  for (const pid of pids) {
    try {
      const meta = execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
        ],
        { encoding: "utf8" },
      ).trim()
      // Only kill our Vite / run-vite-clean trees — never unrelated node apps.
      if (!/vite\.js|run-vite-clean\.mjs/i.test(meta)) continue
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" })
      console.info(`Stopped orphan Vite process pid ${pid}`)
    } catch {
      // Process may have exited between netstat and taskkill.
    }
  }
}

// Only when starting the dev server. `vite build` must not kill a running `npm run dev`.
const viteCliArgs = process.argv.slice(2)
const viteSubcommand = viteCliArgs.find((arg) => !arg.startsWith("-"))
if (!viteSubcommand || viteSubcommand === "serve") {
  stopOrphanViteDevServers()
}

/** Top-level folders excluded from every mirror (absolute — not bare names). */
function mirrorExcludeArgs(projectRoot) {
  return [
    "/XD",
    join(projectRoot, ".git"),
    join(projectRoot, "dist"),
    join(projectRoot, "dev-dist"),
    join(projectRoot, "test-results"),
    join(projectRoot, "playwright-report"),
    join(projectRoot, "agent-transcripts"),
  ]
}

/**
 * Mirror project trees into a hash-free directory via robocopy.
 * /MIR keeps deletes in sync; exit codes 0–7 are success.
 * @param {string} from
 * @param {string} to
 * @param {string[]} [extraArgs]
 */
function robocopyMirror(from, to, extraArgs = []) {
  try {
    execFileSync(
      "robocopy",
      [from, to, "/MIR", "/NFL", "/NDL", "/NJH", "/NJS", "/NP", "/R:1", "/W:1", ...extraArgs],
      { stdio: "pipe" },
    )
  } catch (error) {
    const code = error && typeof error === "object" && "status" in error ? error.status : null
    if (typeof code === "number" && code >= 0 && code <= 7) return
    throw error
  }
}

/**
 * Ensure C:\\sherlyos-app is a loadable copy of this repo for Vite/Rolldown.
 * @param {string} projectRoot
 * @returns {{ cwd: string, liveSync: import('node:child_process').ChildProcess | null }}
 */
function resolveViteCwd(projectRoot) {
  if (!/[#?]/.test(projectRoot) || process.platform !== "win32") {
    return { cwd: projectRoot, liveSync: null }
  }

  mkdirSync(HASH_SAFE_APP_DIR, { recursive: true })

  console.info(`Note: path contains # — syncing Vite workdir to ${HASH_SAFE_APP_DIR}`)

  // Full tree once (includes node_modules) so Rolldown never opens a `#` path.
  robocopyMirror(projectRoot, HASH_SAFE_APP_DIR, mirrorExcludeArgs(projectRoot))

  const mirroredVite = join(HASH_SAFE_APP_DIR, "node_modules", "vite", "bin", "vite.js")
  if (!existsSync(mirroredVite)) {
    console.error(
      `Hash-safe workdir missing Vite at ${mirroredVite}. Run npm install in the project, then retry.`,
    )
    process.exit(1)
  }

  // Watch the real workspace (without re-copying node_modules) so HMR sees Cursor edits.
  const liveSync = spawn(
    "robocopy",
    [
      projectRoot,
      HASH_SAFE_APP_DIR,
      "/MIR",
      "/MON:1",
      "/MOT:1",
      "/NFL",
      "/NDL",
      "/NJH",
      "/NJS",
      "/NP",
      "/R:1",
      "/W:1",
      ...mirrorExcludeArgs(projectRoot),
      "/XD",
      join(projectRoot, "node_modules"),
    ],
    { stdio: "ignore", windowsHide: true },
  )

  return { cwd: HASH_SAFE_APP_DIR, liveSync }
}

const { cwd: viteCwd, liveSync } = resolveViteCwd(root)
const viteBinForCwd = join(viteCwd, "node_modules", "vite", "bin", "vite.js")

const child = spawn(process.execPath, [viteBinForCwd, ...process.argv.slice(2)], {
  cwd: viteCwd,
  stdio: "inherit",
  env: process.env,
})

function shutdownLiveSync() {
  if (!liveSync || liveSync.killed) return
  try {
    liveSync.kill()
  } catch {
    // Watcher may already have exited.
  }
}

child.on("exit", (code, signal) => {
  shutdownLiveSync()
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 1)
})

process.on("SIGINT", () => {
  shutdownLiveSync()
  child.kill("SIGINT")
})
process.on("SIGTERM", () => {
  shutdownLiveSync()
  child.kill("SIGTERM")
})
