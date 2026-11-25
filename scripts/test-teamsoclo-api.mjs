/**
 * Smoke-test TeamSocLo Claude/OpenAI-compatible gateway using Test_API_KEY.
 * Reads .env from the repo root; never prints the full key.
 */
import { readFileSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, "..")

/** Parse KEY=value lines from .env (no dependency on dotenv). */
function loadEnvFile(path) {
  const out = {}
  let raw = ""
  try {
    raw = readFileSync(path, "utf8")
  } catch {
    return out
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const eq = trimmed.indexOf("=")
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    out[key] = value
  }
  return out
}

const fileEnv = loadEnvFile(resolve(root, ".env"))
const apiKey = process.env.Test_API_KEY || fileEnv.Test_API_KEY || ""
const baseUrl = (
  process.env.TEST_LLM_BASE_URL ||
  fileEnv.TEST_LLM_BASE_URL ||
  "https://gpt.teamsoclo.site"
).replace(/\/$/, "")

function maskKey(key) {
  if (!key) return "(missing)"
  if (key.length < 12) return "***"
  return `${key.slice(0, 6)}…${key.slice(-4)}`
}

async function requestJson(path, { method = "GET", body } = {}) {
  const url = `${baseUrl}${path}`
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01",
  }
  const started = Date.now()
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = { raw: text.slice(0, 500) }
  }
  return { ok: res.ok, status: res.status, ms: Date.now() - started, json, text }
}

function pickTextFromAnthropic(json) {
  const block = json?.content?.find?.((c) => c.type === "text")
  return block?.text ?? null
}

function pickTextFromOpenAI(json) {
  return json?.choices?.[0]?.message?.content ?? null
}

async function main() {
  console.log("=== TeamSocLo API smoke test ===")
  console.log(`baseUrl : ${baseUrl}`)
  console.log(`apiKey  : ${maskKey(apiKey)}`)

  if (!apiKey) {
    console.error("FAIL: Test_API_KEY is missing from .env / env")
    process.exitCode = 1
    return
  }

  // 1) List models this key can call
  console.log("\n[1] GET /v1/models")
  const models = await requestJson("/v1/models")
  console.log(`status=${models.status} (${models.ms}ms)`)
  if (models.ok && Array.isArray(models.json?.data)) {
    const ids = models.json.data.map((m) => m.id).filter(Boolean)
    console.log(`models (${ids.length}): ${ids.slice(0, 20).join(", ")}${ids.length > 20 ? "…" : ""}`)
  } else {
    console.log("models body:", JSON.stringify(models.json, null, 2).slice(0, 800))
  }

  const modelIds = Array.isArray(models.json?.data)
    ? models.json.data.map((m) => m.id).filter(Boolean)
    : []
  // Prefer Claude models for a Claude product key; fall back to first listed id.
  const anthropicModel =
    modelIds.find((id) => id.startsWith("claude-")) ||
    "claude-sonnet-5"
  const openaiModel =
    modelIds.find((id) => id.startsWith("claude-")) ||
    modelIds.find((id) => id.startsWith("gpt-")) ||
    "claude-sonnet-5"

  // 2) Anthropic Messages API (Claude Code path)
  console.log(`\n[2] POST /v1/messages model=${anthropicModel}`)
  const msg = await requestJson("/v1/messages", {
    method: "POST",
    body: {
      model: anthropicModel,
      max_tokens: 64,
      messages: [
        {
          role: "user",
          content: "Reply with exactly: TeamSocLo OK",
        },
      ],
    },
  })
  console.log(`status=${msg.status} (${msg.ms}ms)`)
  const anthropicText = pickTextFromAnthropic(msg.json)
  if (msg.ok && anthropicText) {
    console.log("assistant:", anthropicText)
  } else {
    console.log("body:", JSON.stringify(msg.json, null, 2).slice(0, 1200))
  }

  // 3) OpenAI Chat Completions (compatible path)
  console.log(`\n[3] POST /v1/chat/completions model=${openaiModel}`)
  const chat = await requestJson("/v1/chat/completions", {
    method: "POST",
    body: {
      model: openaiModel,
      max_tokens: 64,
      messages: [
        {
          role: "user",
          content: "Reply with exactly: TeamSocLo OK",
        },
      ],
    },
  })
  console.log(`status=${chat.status} (${chat.ms}ms)`)
  const openaiText = pickTextFromOpenAI(chat.json)
  if (chat.ok && openaiText) {
    console.log("assistant:", openaiText)
  } else {
    console.log("body:", JSON.stringify(chat.json, null, 2).slice(0, 1200))
  }

  const working = (msg.ok && Boolean(anthropicText)) || (chat.ok && Boolean(openaiText))
  console.log("\n=== RESULT ===")
  if (working) {
    console.log("WORKING: LLM call succeeded through TeamSocLo gateway.")
    process.exitCode = 0
  } else {
    console.log("NOT WORKING: no successful LLM response from either endpoint.")
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error("FAIL: unexpected error", err)
  process.exitCode = 1
})
