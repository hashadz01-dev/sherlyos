/**
 * One-time Gmail authorization for the SherlysOS email inbox.
 *
 * Signs in as jeffin@hashadz.com with the Gmail read and send scopes and writes the three
 * Edge Function secrets to .env.gmail (git-ignored). Nothing is printed except the
 * sign-in URL, and the secrets are never logged.
 *
 * Usage:
 *   $env:GMAIL_CLIENT_ID="..."; $env:GMAIL_CLIENT_SECRET="..."; npm run gmail:authorize
 *   npx supabase secrets set --env-file .env.gmail --project-ref ypkfondrkhkydkgovwup
 */
import { createHash, randomBytes } from "node:crypto"
import { writeFileSync } from "node:fs"
import { createServer } from "node:http"

// Read the inbox, and send mail from the Email inbox compose window. Nothing broader (no delete/modify).
const SCOPE = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
].join(" ")
const MAILBOX = "jeffin@hashadz.com"
const OUTPUT_FILE = ".env.gmail"
const TIMEOUT_MS = 5 * 60 * 1000

const clientId = process.env.GMAIL_CLIENT_ID?.trim()
const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim()
if (!clientId || !clientSecret) {
  console.error("Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET first (Google Cloud → Credentials).")
  process.exit(1)
}

/** PKCE and state stop another local process from completing the sign-in. */
const verifier = randomBytes(32).toString("base64url")
const challenge = createHash("sha256").update(verifier).digest("base64url")
const state = randomBytes(16).toString("hex")

/**
 * Resolve with the authorization code once Google redirects back to the loopback server.
 * The redirect URI is saved while the server is listening. Reading server.address() after
 * server.close() returns null, which crashed the script before the token exchange.
 */
function waitForCode() {
  return new Promise((resolve, reject) => {
    let redirectUri = ""
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1")
      const code = url.searchParams.get("code")
      const error = url.searchParams.get("error")
      if (url.pathname !== "/" || (!code && !error)) {
        response.writeHead(404).end()
        return
      }
      response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" })
      if (error || url.searchParams.get("state") !== state) {
        response.end("Authorization failed. You can close this tab and check the terminal.")
        server.close()
        reject(new Error(error ? `Google returned: ${error}` : "State did not match."))
        return
      }
      response.end("Gmail connected. You can close this tab and return to the terminal.")
      server.close()
      resolve({ code, redirectUri })
    })
    server.listen(0, "127.0.0.1", () => {
      // Saved here, while the server is still open, so the handler can reuse it.
      redirectUri = `http://127.0.0.1:${server.address().port}`
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth")
      authUrl.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: SCOPE,
        access_type: "offline",
        prompt: "consent",
        login_hint: MAILBOX,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }).toString()
      console.log(`\nOpen this link and sign in as ${MAILBOX}:\n\n${authUrl}\n`)
    })
    setTimeout(() => {
      server.close()
      reject(new Error("Timed out waiting for sign-in."))
    }, TIMEOUT_MS).unref()
  })
}

try {
  const { code, redirectUri } = await waitForCode()
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || !payload.refresh_token) {
    console.error(
      payload.refresh_token
        ? "Google rejected the code."
        : `No refresh token returned (${payload.error ?? response.status}). Run this again and approve every prompt.`,
    )
    process.exit(1)
  }
  writeFileSync(
    OUTPUT_FILE,
    `GMAIL_CLIENT_ID=${clientId}\nGMAIL_CLIENT_SECRET=${clientSecret}\nGMAIL_REFRESH_TOKEN=${payload.refresh_token}\n`,
    { encoding: "utf8" },
  )
  console.log(`Saved ${OUTPUT_FILE}. Next:`)
  console.log("  npx supabase secrets set --env-file .env.gmail --project-ref ypkfondrkhkydkgovwup")
  console.log(`Then delete ${OUTPUT_FILE}.`)
} catch (caught) {
  console.error(caught instanceof Error ? caught.message : String(caught))
  process.exit(1)
}
