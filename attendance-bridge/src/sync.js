/**
 * Sync for one device: fetch the window, keep the raw response, parse, and ingest.
 * The cursor only moves when ingest succeeds, so a failed window is retried on the next cycle.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { formatEsslTime } from './essl-client.js';
import { logger } from './logger.js';
import { parseTransactionsLog } from './transactions-parser.js';

/**
 * Saves a raw response before parsing, so a parser problem never loses data.
 * @param {string} logDir - Base log folder
 * @param {string} serial - Device serial, used in the file name
 * @param {string} raw - Raw SOAP text
 * @param {Date} now - Timestamp for the file name
 * @returns {Promise<string>} Path of the saved file
 */
async function saveRawResponse(logDir, serial, raw, now) {
  const dir = path.join(logDir, 'raw');
  await fs.mkdir(dir, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `${serial}-${stamp}.xml`);
  await fs.writeFile(file, raw, 'utf8');
  logger.debug('Raw response saved', { serial, file });
  return file;
}

/**
 * Runs one sync for one device.
 * @param {{
 *   client: {fetchTransactionsRaw: Function},
 *   store: {ingestBatch: Function, recordSyncError: Function},
 *   device: {serial_number: string, device_name: string, sync_cursor: string|null},
 *   now: Date,
 *   overlapMinutes: number,
 *   lookbackDays: number,
 *   logDir: string
 * }} ctx - Sync dependencies and settings
 * @returns {Promise<{serial: string, inserted?: number, fetched?: number, error?: string}>}
 */
export async function syncDevice(ctx) {
  const { client, store, device, now, overlapMinutes, lookbackDays, logDir } = ctx;
  const serial = device.serial_number;

  // Start a little before the cursor so nothing near the boundary is missed; SQL dedupes repeats
  const from = device.sync_cursor
    ? new Date(new Date(device.sync_cursor).getTime() - overlapMinutes * 60000)
    : new Date(now.getTime() - lookbackDays * 86400000);

  logger.info('Device sync started', { serial, name: device.device_name });

  try {
    const raw = await client.fetchTransactionsRaw(serial, formatEsslTime(from), formatEsslTime(now));
    await saveRawResponse(logDir, serial, raw, now);

    // Throws until the record layout is confirmed; the cursor stays put in that case
    const punches = parseTransactionsLog(raw);
    const inserted = await store.ingestBatch(serial, punches, now);

    logger.info('Device sync complete', { serial, fetched: punches.length, inserted });
    return { serial, fetched: punches.length, inserted };
  } catch (err) {
    logger.error('Device sync failed', { serial, message: err.message });
    await store.recordSyncError(serial, err.message).catch((e) =>
      logger.warn('Could not store sync error', { serial, message: e.message })
    );
    return { serial, error: err.message };
  }
}
