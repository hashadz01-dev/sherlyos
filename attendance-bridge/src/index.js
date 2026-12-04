/**
 * Entry point for the attendance bridge. Runs on the office PC next to eTimeTrack Lite.
 * Usage:
 *   node src/index.js          scheduled loop (every SYNC_INTERVAL_MINUTES)
 *   node src/index.js --once   one cycle, then exit (for testing)
 */
import 'dotenv/config';
import { createEsslClient } from './essl-client.js';
import { logger } from './logger.js';
import { createStore } from './supabase-store.js';
import { syncDevice } from './sync.js';

/**
 * Reads a required environment variable or exits before any work starts.
 * @param {string} name - Variable name
 * @returns {string} Its value
 */
function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    logger.error('Missing required environment variable', { name });
    process.exit(1);
  }
  return value;
}

/**
 * Runs one cycle across all active devices. Devices are synced one at a time
 * because many biometric units allow only a few simultaneous connections.
 * @param {object} ctx - Shared client, store, and settings
 * @returns {Promise<void>}
 */
async function runCycle(ctx) {
  const started = Date.now();
  logger.info('Sync cycle started');

  const devices = await ctx.store.listActiveDevices();
  logger.debug('Active devices loaded', { count: devices.length });

  const results = [];
  for (const device of devices) {
    results.push(
      await syncDevice({
        client: ctx.client,
        store: ctx.store,
        device,
        now: new Date(),
        overlapMinutes: ctx.overlapMinutes,
        lookbackDays: ctx.lookbackDays,
        logDir: ctx.logDir,
      })
    );
  }

  logger.info('Sync cycle finished', { durationMs: Date.now() - started, results });
}

/**
 * Wires configuration, starts the schedule, and handles shutdown.
 * @returns {Promise<void>}
 */
async function main() {
  const once = process.argv.includes('--once');
  const intervalMinutes = Number(process.env.SYNC_INTERVAL_MINUTES ?? 3);

  const ctx = {
    client: createEsslClient({
      baseUrl: requireEnv('ESSL_BASE_URL'),
      user: requireEnv('ESSL_USER'),
      password: requireEnv('ESSL_PASSWORD'),
      strDataList: process.env.ESSL_STR_DATA_LIST,
    }),
    store: createStore({
      url: requireEnv('SUPABASE_URL'),
      serviceRoleKey: requireEnv('SUPABASE_SERVICE_ROLE_KEY'),
    }),
    overlapMinutes: Number(process.env.SYNC_OVERLAP_MINUTES ?? 10),
    lookbackDays: Number(process.env.SYNC_LOOKBACK_DAYS ?? 7),
    logDir: process.env.LOG_DIR ?? 'logs',
  };

  logger.info('Attendance bridge starting', { once, intervalMinutes });

  // Guard so a slow cycle never overlaps the next tick
  let running = false;
  const tick = async () => {
    if (running) {
      logger.warn('Previous cycle still running; skipping this tick');
      return;
    }
    running = true;
    try {
      await runCycle(ctx);
    } catch (err) {
      logger.error('Sync cycle crashed', { message: err.message });
    } finally {
      running = false;
    }
  };

  await tick();
  if (once) {
    logger.info('One-shot run finished; exiting');
    return;
  }

  const timer = setInterval(tick, intervalMinutes * 60000);

  // Clean shutdown on Ctrl+C or a service stop
  const stop = () => {
    clearInterval(timer);
    logger.info('Attendance bridge stopped');
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((err) => {
  logger.error('Attendance bridge failed to start', { message: err.message });
  process.exit(1);
});
