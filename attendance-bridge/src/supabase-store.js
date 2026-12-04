/**
 * Supabase access for the bridge. Uses the service role key, which bypasses RLS,
 * so it must stay on the office PC and never reach the frontend. All punch writes
 * go through the attendance_ingest_batch RPC.
 */
import { createClient } from '@supabase/supabase-js';
import { logger } from './logger.js';

/**
 * Creates the store used by the sync loop.
 * @param {{url: string, serviceRoleKey: string}} cfg - Supabase project settings
 * @returns {{
 *   listActiveDevices: () => Promise<Array<{serial_number: string, device_name: string, sync_cursor: string|null}>>,
 *   ingestBatch: (serial: string, punches: object[], syncedThrough: Date) => Promise<number>,
 *   recordSyncError: (serial: string, message: string) => Promise<void>
 * }}
 */
export function createStore(cfg) {
  // No session persistence: this is a server process, not a browser
  const supabase = createClient(cfg.url, cfg.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    /**
     * Loads devices that are switched on in the CRM.
     * @returns {Promise<Array<{serial_number: string, device_name: string, sync_cursor: string|null}>>}
     * @throws {Error} When the query fails
     */
    async listActiveDevices() {
      const { data, error } = await supabase
        .from('attendance_devices')
        .select('serial_number, device_name, sync_cursor')
        .eq('is_active', true);
      if (error) {
        logger.error('Loading active devices failed', { message: error.message });
        throw error;
      }
      return data;
    },

    /**
     * Writes one device's punches and advances its cursor in a single transaction.
     * @param {string} serial - Device serial number
     * @param {object[]} punches - Normalised punches from the parser
     * @param {Date} syncedThrough - End of the window this batch covers
     * @returns {Promise<number>} Number of new punches inserted
     * @throws {Error} When the RPC fails, so the cursor does not advance
     */
    async ingestBatch(serial, punches, syncedThrough) {
      const { data, error } = await supabase.rpc('attendance_ingest_batch', {
        p_device_serial: serial,
        p_punches: punches,
        p_synced_through: syncedThrough.toISOString(),
      });
      if (error) {
        logger.error('Punch ingest failed', { serial, message: error.message });
        throw error;
      }
      return data;
    },

    /**
     * Stores the latest sync error on the device so the CRM can show it.
     * @param {string} serial - Device serial number
     * @param {string} message - Error text, trimmed to fit the column
     * @returns {Promise<void>}
     */
    async recordSyncError(serial, message) {
      const { error } = await supabase
        .from('attendance_devices')
        .update({ last_sync_error: message.slice(0, 500) })
        .eq('serial_number', serial);
      if (error) {
        logger.warn('Recording sync error failed', { serial, message: error.message });
      }
    },
  };
}
