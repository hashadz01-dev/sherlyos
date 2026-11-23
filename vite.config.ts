import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { fileURLToPath, URL } from "node:url"
import { loadEnv, type Plugin } from "vite"
import { VitePWA } from "vite-plugin-pwa"
import { defineConfig } from "vitest/config"
import { assertDevelopmentReleaseEnv } from "./src/lib/supabase/release-env.ts"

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

export default defineConfig({
  plugins: [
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
      // Needed so phone tunnels (localtunnel / Cloudflare) can exercise install in `vite`.
      devOptions: {
        enabled: true,
      },
    }),
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  // Phone tunnels rotate subdomains; allow known tunnel zones for install testing.
  server: {
    allowedHosts: [".trycloudflare.com", ".loca.lt"],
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
