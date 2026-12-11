/**
 * Attendance sync Edge Function.
 * Two callers, both checked here (the function is deployed with verify_jwt = false):
 *   1. pg_cron, which sends x-cron-secret and syncs every active device. Incremental
 *      windows always include the start of the current IST day so first/last punch stay correct.
 *   2. The ALM screen ("Sync now"), which sends the signed-in user's token. Only users with
 *      attendance.manage get through (attendance_manage_allowed). It can sync one device,
 *      and a deep sync looks back up to DEEP_SYNC_MAX_DAYS instead of using the cursor.
 *
 * Secrets (supabase secrets set): ESSL_BASE_URL, ESSL_USER, ESSL_PASSWORD, ATTENDANCE_CRON_SECRET.
 * SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by the Edge runtime.
 */
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import {
  fetchTransactionsRaw,
  formatEsslTime,
  parseTransactionsLog,
  type EsslConfig,
} from "../_shared/essl-transactions.ts";

/** Device row fields this function reads from attendance_devices. */
type DeviceRow = {
  serial_number: string;
  device_name: string | null;
  sync_cursor: string | null;
};

/** Request body accepted from the ALM screen. Both fields are optional. */
type SyncRequest = {
  serial_number?: string;
  lookback_days?: number;
};

/** Per-device outcome returned in the HTTP response and written to the function log. */
type DeviceResult = {
  serial: string;
  fetched?: number;
  inserted?: number;
  error?: string;
};

/** Which caller is asking; decides which devices and window to use. */
type CallerMode = "cron" | "manual";

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
// Upper bound for a deep sync; the device keeps history, but a wide window is slow to pull
const DEEP_SYNC_MAX_DAYS = 60;
/**
 * Hard floor for punch history in SherlysOS.
 * Never pull or store punches before 1 Dec 2026 00:00 IST (2026-11-30T18:30:00Z).
 * Override with ATTENDANCE_SYNC_FLOOR_ISO if needed (ISO timestamptz).
 */
const DEFAULT_SYNC_FLOOR_ISO = "2026-11-30T18:30:00.000Z";

/**
 * Earliest instant this project will request from eTimeTrack or write to attendance_punches.
 */
function syncFloor(): Date {
  const raw = Deno.env.get("ATTENDANCE_SYNC_FLOOR_ISO")?.trim();
  const floor = new Date(raw && raw.length > 0 ? raw : DEFAULT_SYNC_FLOOR_ISO);
  return Number.isNaN(floor.getTime()) ? new Date(DEFAULT_SYNC_FLOOR_ISO) : floor;
}

/**
 * Clamp a window start so it never begins before the product punch floor.
 * @param from - Proposed window start
 * @returns Clamped start (max of from and floor)
 */
function clampWindowStart(from: Date): Date {
  const floor = syncFloor();
  return from.getTime() < floor.getTime() ? floor : from;
}

/**
 * Midnight Asia/Kolkata for the calendar day that contains `now`.
 * Incremental sync always re-reads from this instant so a mid-day first sync
 * cannot leave morning punches missing (and show lunch as first in).
 * @param now - Instant whose IST calendar day we want
 * @returns Start of that IST day as a Date
 */
function startOfIstDay(now: Date): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  // Explicit +05:30 so parsing is IST midnight, not the runtime's local zone
  return new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00+05:30`);
}

// The ALM screen calls this from the browser, so every response must carry CORS headers
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/**
 * Writes one structured log line. Supabase function logs show these lines.
 * Plain console is used because the Edge runtime has no Winston logger yet.
 * @param level - Severity: info, warn, or error
 * @param message - Short description of the event
 * @param meta - Extra fields (serial, counts, error text) for filtering
 */
function log(
  level: "info" | "warn" | "error",
  message: string,
  meta: Record<string, unknown> = {},
): void {
  const line = JSON.stringify({ level, message, ...meta, at: new Date().toISOString() });
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

/**
 * Builds a JSON response with CORS headers and the given status.
 * @param status - HTTP status code
 * @param body - Value to serialise
 * @returns Response object
 */
function respond(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/**
 * Compares the cron secret in constant time, so a wrong guess can't be narrowed down by timing.
 * @param given - Header value from the request
 * @param expected - Secret configured on the function
 * @returns True only when both match exactly
 */
function sameSecret(given: string | null, expected: string): boolean {
  if (!given || given.length !== expected.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Decides who is calling. The cron secret wins; otherwise the signed-in user's token must
 * pass attendance_manage_allowed. The user check runs as that user, so RLS and auth.uid() apply.
 * @param request - Incoming request
 * @param url - Supabase project URL
 * @param anonKey - Anon key used to build a user-scoped client
 * @param cronSecret - Expected x-cron-secret value
 * @returns The caller mode, or null when the request is not allowed
 */
async function authorize(
  request: Request,
  url: string,
  anonKey: string,
  cronSecret: string,
): Promise<CallerMode | null> {
  if (cronSecret && sameSecret(request.headers.get("x-cron-secret"), cronSecret)) {
    return "cron";
  }

  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!bearer) {
    return null;
  }

  // Runs as the caller, so auth.uid() inside the check is the signed-in user
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${bearer}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await userClient.rpc("attendance_manage_allowed");
  if (error) {
    log("warn", "Could not check attendance.manage for sync caller", { message: error.message });
    return null;
  }
  return data === true ? "manual" : null;
}

/**
 * Works out the eTimeTrack window for one device.
 * A deep sync looks back a fixed number of days regardless of the cursor. Otherwise the window
 * starts at the cursor minus an overlap, so late punches are caught. With no cursor yet it
 * looks back the default number of days.
 * @param device - Device row being synced
 * @param now - Window end, shared with the cursor update
 * @param overlapMinutes - Re-read window behind the cursor
 * @param lookbackDays - First-run window size
 * @param deepDays - Requested deep-sync window, if any
 * @returns Window start
 */
function windowStart(
  device: DeviceRow,
  now: Date,
  overlapMinutes: number,
  lookbackDays: number,
  deepDays: number | undefined,
): Date {
  let from: Date;
  if (deepDays !== undefined) {
    from = new Date(now.getTime() - deepDays * MS_PER_DAY);
  } else {
    from = device.sync_cursor
      ? new Date(new Date(device.sync_cursor).getTime() - overlapMinutes * MS_PER_MINUTE)
      : new Date(now.getTime() - lookbackDays * MS_PER_DAY);
    // Re-read the whole IST day on every incremental run. Ingest is idempotent, so
    // duplicates are cheap; missing morning punches (cursor jumped ahead) are not.
    const dayStart = startOfIstDay(now);
    if (from.getTime() > dayStart.getTime()) {
      from = dayStart;
    }
  }
  // Never ask eTimeTrack for punches before the Dec 2026 go-live floor
  return clampWindowStart(from);
}

/**
 * Syncs one device. A failure is recorded on the device row and the other devices still sync.
 * The cursor only moves when the batch is stored, so a failed run is retried by the next one.
 * @param admin - Service-role Supabase client
 * @param config - eTimeTrack Lite connection settings
 * @param device - Device row to sync
 * @param overlapMinutes - Re-read window behind the cursor
 * @param lookbackDays - First-run window size
 * @param deepDays - Deep-sync window size, or undefined for a normal sync
 * @returns Outcome for this device
 */
async function syncDevice(
  admin: SupabaseClient,
  config: EsslConfig,
  device: DeviceRow,
  overlapMinutes: number,
  lookbackDays: number,
  deepDays: number | undefined,
): Promise<DeviceResult> {
  const serial = device.serial_number;
  // One "now" for both the window end and the cursor, so the next run starts where this one stopped
  const now = new Date();
  const from = windowStart(device, now, overlapMinutes, lookbackDays, deepDays);

  log("info", "Device sync started", {
    serial,
    window_from: from.toISOString(),
    deep_days: deepDays ?? null,
  });

  try {
    const raw = await fetchTransactionsRaw(
      config,
      serial,
      formatEsslTime(from),
      formatEsslTime(now),
    );
    const parsed = parseTransactionsLog(raw);
    const floorMs = syncFloor().getTime();
    // Drop anything before the floor even if the device returns older rows
    const punches = parsed.filter((punch) => {
      const at = new Date(punch.punched_at).getTime();
      return !Number.isNaN(at) && at >= floorMs;
    });
    const dropped = parsed.length - punches.length;
    if (dropped > 0) {
      log("info", "Dropped punches before sync floor", { serial, dropped, floor: syncFloor().toISOString() });
    }

    // The RPC upserts on the natural key and advances sync_cursor to p_synced_through
    const { data, error } = await admin.rpc("attendance_ingest_batch", {
      p_device_serial: serial,
      p_punches: punches,
      p_synced_through: now.toISOString(),
    });
    if (error) {
      throw new Error(error.message);
    }

    const inserted = typeof data === "number" ? data : punches.length;
    log("info", "Device sync complete", {
      serial,
      fetched: parsed.length,
      kept: punches.length,
      inserted,
    });
    return { serial, fetched: punches.length, inserted };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log("error", "Device sync failed", { serial, message });

    // Keep the error visible on the device row; the cursor is untouched, so the next run retries
    const { error: updateError } = await admin
      .from("attendance_devices")
      .update({ last_sync_error: message.slice(0, 500) })
      .eq("serial_number", serial);
    if (updateError) {
      log("warn", "Could not record sync error", { serial, message: updateError.message });
    }
    return { serial, error: message };
  }
}

/**
 * Reads and validates the optional JSON body. An empty body means "sync on the cursor".
 * @param request - Incoming request
 * @returns Parsed body, or null when the JSON or the fields are invalid
 */
async function readSyncRequest(request: Request): Promise<SyncRequest | null> {
  const text = await request.text();
  if (!text.trim()) {
    return {};
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return null;
  }

  const parsed = body as Record<string, unknown>;
  const result: SyncRequest = {};
  if (parsed.serial_number !== undefined) {
    if (typeof parsed.serial_number !== "string" || parsed.serial_number.trim() === "") {
      return null;
    }
    result.serial_number = parsed.serial_number.trim();
  }
  if (parsed.lookback_days !== undefined) {
    const days = parsed.lookback_days;
    if (!Number.isInteger(days) || (days as number) < 1 || (days as number) > DEEP_SYNC_MAX_DAYS) {
      return null;
    }
    result.lookback_days = days as number;
  }
  return result;
}

Deno.serve(async (request: Request): Promise<Response> => {
  // Browser preflight for the ALM screen's manual sync
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return respond(405, { error: "Use POST." });
  }

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) {
    log("error", "Supabase runtime variables are missing");
    return respond(500, { error: "Supabase runtime is not configured." });
  }

  // Cron secret first, then the signed-in user's attendance.manage check
  const cronSecret = Deno.env.get("ATTENDANCE_CRON_SECRET") ?? "";
  const mode = await authorize(request, url, anonKey, cronSecret);
  if (!mode) {
    log("warn", "Rejected attendance sync call: not the cron job and not an attendance manager");
    return respond(401, { error: "Not allowed." });
  }

  const body = await readSyncRequest(request);
  if (!body) {
    return respond(400, {
      error: `Invalid request. lookback_days must be 1 to ${DEEP_SYNC_MAX_DAYS}.`,
    });
  }
  // Only the signed-in manual path may narrow the run or deep-sync; cron always takes everything
  const scoped = mode === "manual";

  const config: EsslConfig = {
    baseUrl: Deno.env.get("ESSL_BASE_URL") ?? "",
    user: Deno.env.get("ESSL_USER") ?? "",
    password: Deno.env.get("ESSL_PASSWORD") ?? "",
    // Blank asks the server for the default data set; the window alone selects punches
    strDataList: "Blank",
  };
  if (!config.baseUrl || !config.user || !config.password) {
    log("error", "eTimeTrack Lite settings are missing");
    return respond(500, { error: "Attendance sync is not configured." });
  }

  // Server-side only: the service role bypasses RLS, which the ingest RPC needs
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const overlapMinutes = Number(Deno.env.get("SYNC_OVERLAP_MINUTES") ?? 10);
  const lookbackDays = Number(Deno.env.get("SYNC_LOOKBACK_DAYS") ?? 7);
  const deepDays = scoped ? body.lookback_days : undefined;

  let query = admin
    .from("attendance_devices")
    .select("serial_number, device_name, sync_cursor")
    .eq("is_active", true);
  if (scoped && body.serial_number) {
    query = query.eq("serial_number", body.serial_number);
  }
  const { data: devices, error } = await query;
  if (error) {
    log("error", "Could not load attendance devices", { message: error.message });
    return respond(500, { error: "Could not load devices." });
  }
  if (scoped && body.serial_number && (devices ?? []).length === 0) {
    return respond(404, { error: "That device is not active or does not exist." });
  }

  log("info", "Attendance sync cycle started", {
    mode,
    devices: devices?.length ?? 0,
    deep_days: deepDays ?? null,
  });

  // Devices run one after another; the eTimeTrack server is small and shouldn't be hit in parallel
  const results: DeviceResult[] = [];
  for (const device of (devices ?? []) as DeviceRow[]) {
    results.push(
      await syncDevice(admin, config, device, overlapMinutes, lookbackDays, deepDays),
    );
  }

  const failed = results.filter((result) => result.error).length;
  log("info", "Attendance sync cycle finished", { mode, devices: results.length, failed });
  return respond(200, { mode, results });
});
