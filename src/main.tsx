import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "@/app/App"
import { registerSherlysPwa } from "@/lib/pwa/register"
import "@/index.css"

const root = document.getElementById("root")

if (!root) {
  throw new Error("SherlysOS could not find the root element.")
}

// Install prompt / offline shell only work after the SW is registered.
registerSherlysPwa()

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
