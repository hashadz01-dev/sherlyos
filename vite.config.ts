import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { copyFileSync, existsSync, mkdirSync, realpathSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath, URL } from "node:url"
import { loadEnv, normalizePath, type Plugin } from "vite"
import { VitePWA } from "vite-plugin-pwa"
import { defineConfig } from "vitest/config"
import { assertDevelopmentReleaseEnv } from "./src/lib/supabase/release-env.ts"

const require = createRequire(import.meta.url)

/**
 * Vite uses fs.realpathSync.native, which expands subst drives back to the
 * underlying folder. Detect `#`/`?` on that path so workarounds stay on.
 */
function pathHasUrlReservedChars(absolutePath: string): boolean {
  if (/[#?]/.test(absolutePath)) return true
  try {
    return /[#?]/.test(realpathSync.native(absolutePath))
  } catch {
    return false
  }
}

/** Fail Netlify/development production builds that are not the approved project. */
function sherlysReleaseEnvPlugin(): Plugin {
  return {
    name: "sherlys-release-env",
    config(_userConfig, { command, mode }) {
      if (command !== "build") return
      const loaded = loadEnv(mode, process.cwd(), "")
      assertDevelopmentReleaseEnv({
        url: loaded.VITE_SUPABASE_URL,
        publishableKey: loaded.VITE_SUPABASE_PUBLISHABLE_KEY,
        serviceRoleBrowserKey: loaded.VITE_SUPABASE_SERVICE_ROLE_KEY,
        netlify: Boolean(loaded.NETLIFY || process.env.NETLIFY),
        releaseTarget: loaded.SHERLYS_RELEASE_TARGET || process.env.SHERLYS_RELEASE_TARGET,
      })
    },
  }
}

/**
 * Windows paths like C:\\Users\\#Dev\\... put `#` inside Vite's /@fs/ client URLs.
 * The browser treats `#` as a fragment, so /@vite/client falls through to index.html.
 * Mirror client/env into C:\\sherlyos-vite-runtime (no reserved chars) and alias there.
 *
 * Rolldown's dep scanner also mis-parses `#` (treats it as a fragment → os error 5).
 * When the project root has reserved URL chars, skip discovery and pre-bundle known deps.
 */
const HASH_SAFE_VITE_RUNTIME_DIR = "C:/sherlyos-vite-runtime"
const projectRoot = fileURLToPath(new URL(".", import.meta.url))
const hashUnsafeProjectRoot =
  pathHasUrlReservedChars(projectRoot) || pathHasUrlReservedChars(process.cwd())

/** Bare imports that must still pre-bundle when the crawler cannot touch this tree. */
const HASH_PATH_OPTIMIZE_INCLUDE = [
  "react",
  "react-dom",
  "react-dom/client",
  "react-router",
  "react-hook-form",
  "cn",
  "@supabase/supabase-js",
  "@tanstack/react-query",
  "@tanstack/react-table",
  "@hookform/resolvers/zod",
  "zod",
  "zustand",
  "sonner",
  "clsx",
  "tailwind-merge",
  "class-variance-authority",
  "lucide-react",
  "gsap",
  "@gsap/react",
  "recharts",
  "radix-ui",
  "@lucasmarkes/hairline",
  "jspdf",
  "jspdf-autotable",
  "xlsx",
  "tesseract.js",
]

function hashPathClientAliasPlugin(): Plugin {
  const vitePkgDir = dirname(require.resolve("vite/package.json"))
  const clientSrc = join(vitePkgDir, "dist/client/client.mjs")
  const envSrc = join(vitePkgDir, "dist/client/env.mjs")
  const clientSafe = join(HASH_SAFE_VITE_RUNTIME_DIR, "client.mjs")
  const envSafe = join(HASH_SAFE_VITE_RUNTIME_DIR, "env.mjs")

  if (!existsSync(HASH_SAFE_VITE_RUNTIME_DIR)) {
    mkdirSync(HASH_SAFE_VITE_RUNTIME_DIR, { recursive: true })
  }
  copyFileSync(clientSrc, clientSafe)
  copyFileSync(envSrc, envSafe)

  const toFsUrl = (absolutePath: string) => `/@fs/${normalizePath(absolutePath)}`

  return {
    name: "sherlys-hash-path-client-alias",
    config(userConfig) {
      const overrides = [
        { find: /^\/?@vite\/env/, replacement: toFsUrl(envSafe) },
        { find: /^\/?@vite\/client/, replacement: toFsUrl(clientSafe) },
      ]
      const existing = userConfig.resolve?.alias
      const asArray = Array.isArray(existing)
        ? existing
        : existing
          ? Object.entries(existing).map(([find, replacement]) => ({ find, replacement }))
          : []
      userConfig.resolve = {
        ...userConfig.resolve,
        // User aliases are merged before Vite's built-in client aliases, so these win.
        alias: [...overrides, ...asArray],
      }
    },
  }
}

export default defineConfig({
  plugins: [
    // Only when the process root still has `#` — raw mirrored env.mjs skips Vite's
    // __DEFINES__ inject and blanks the page. Prefer C:\\sherlyos-app via run-vite-clean.
    ...(hashUnsafeProjectRoot ? [hashPathClientAliasPlugin()] : []),
    react(),
    tailwindcss(),
    sherlysReleaseEnvPlugin(),
    // Installable shell: manifest + service worker so phones can Add to Home Screen.
    // Icon filenames include a content hash so browsers can detect asset changes.
    // OS home-screen icons may still lag; we never claim SherlysOS can force every
    // platform to replace an installed icon immediately.
    VitePWA({
      // Prompt mode: show an in-app update dialog instead of silently reloading.
      registerType: "prompt",
      includeAssets: [
        "favicon-32x32-v5fe73620.png",
        "favicon-48x48-v3bcc2221.png",
        "apple-touch-icon-v45da09f5.png",
        "branding/sherlys-app-icon.png",
        // Sidebar/login wordmark — precache so custom-domain clients keep the mark.
        "branding/sherlys-logo.png",
        // Unversioned copies remain for stale manifests until clients update.
        "favicon-32x32.png",
        "favicon-48x48.png",
        "apple-touch-icon.png",
        "pwa-192x192.png",
        "pwa-512x512.png",
        "pwa-512x512-maskable.png",
      ],
      manifest: {
        name: "SherlysOS",
        short_name: "SherlysOS",
        description: "SherlysOS operations workspace for orders, stock, and delivery.",
        theme_color: "#011b56",
        background_color: "#011b56",
        display: "standalone",
        orientation: "any",
        start_url: "/",
        scope: "/",
        icons: [
          {
            src: "pwa-192x192-v79bf5535.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-512x512-v8e9c046d.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-512x512-maskable-v0c813e37.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // Drop previous precache generations so updated JS/CSS/images are not shadowed.
        cleanupOutdatedCaches: true,
        // SPA deep links must fall back to the shell when offline or cold-start.
        navigateFallback: "/index.html",
        // Hashed build assets + static icons; revisions change when file bytes change.
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2,webp}"],
      },
      // Off in `vite` so a stale workbox shell cannot keep serving outdated optimize-deps URLs.
      // Re-enable temporarily when testing Add to Home Screen over a phone tunnel.
      devOptions: {
        enabled: false,
      },
    }),
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  // Always skip dep discovery. The crawl hangs for minutes under the C:\\sherlyos-app
  // mirror (and under `#Dev`), which rewrites browserHash while transforms still point
  // at the previous ?v= → blank page + 504 Outdated Optimize Dep. Explicit include
  // covers login-critical packages so a cache bust still serves a consistent graph.
  optimizeDeps: {
    noDiscovery: true,
    include: HASH_PATH_OPTIMIZE_INCLUDE,
  },
  // Do not move cacheDir off-tree: relative deps metadata would embed Users/#Dev.
  // Phone tunnels rotate subdomains; allow known tunnel zones for install testing.
  server: {
    allowedHosts: [".trycloudflare.com", ".loca.lt"],
    fs: {
      // Mirrored /@vite/client files live outside the #Dev project root.
      allow: [HASH_SAFE_VITE_RUNTIME_DIR, "."],
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./tests/setup.ts",
    include: [
      "tests/unit/**/*.test.ts",
      "tests/unit/**/*.test.tsx",
      "tests/integration/**/*.test.tsx",
    ],
  },
})
