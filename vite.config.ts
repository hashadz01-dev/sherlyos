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
    VitePWA({
      // Prompt mode: show an in-app update dialog instead of silently reloading.
      registerType: "prompt",
      includeAssets: [
        "favicon-32x32.png",
        "favicon-48x48.png",
        "apple-touch-icon.png",
        "branding/sherlys-app-icon.png",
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
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "pwa-512x512-maskable.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // SPA deep links must fall back to the shell when offline or cold-start.
        navigateFallback: "/index.html",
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
