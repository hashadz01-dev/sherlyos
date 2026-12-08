/**
 * Converts a raw GetTransactionsLog response into normalised punch objects.
 *
 * Confirmed layout (captured from GODOWN, serial PGG2241300252):
 *   <GetTransactionsLogResult>Logs Count:63</GetTransactionsLogResult>
 *   <strDataList> one record per line: DeviceUserId, TAB, "yyyy-MM-dd HH:mm:ss" </strDataList>
 *
 * The server sends device-local time with no offset. The site runs on IST, so +05:30
 * is appended. The layout has no punch state or verify mode, so those stay null.
 * The record count is checked against "Logs Count" so a truncated reply can't pass silently.
 *
 * Output shape consumed by attendance_ingest_batch:
 *   { device_user_id, punched_at (ISO with +05:30), punch_state, verify_mode, raw }
 */

// Matches the count line the server always returns, e.g. "Logs Count:63"
const COUNT_PATTERN = /Logs Count:\s*(\d+)/i;
// Strict shape check so a malformed row fails the whole batch instead of ingesting bad times
const DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * Reverses the XML entities the server may use inside text nodes.
 * @param {string} text - Raw text from an XML element
 * @returns {string} Decoded text
 */
function xmlUnescape(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Pulls the text of one element out of the SOAP envelope.
 * Regex is enough here because the envelope is small and fixed; no XML library is needed.
 * @param {string} xml - Full SOAP envelope
 * @param {string} tag - Element name without angle brackets
 * @returns {string|null} Decoded text, or null when the element is missing
 */
function extractElement(xml, tag) {
  // A self-closing tag (<tag />) is an empty value, which the server sends for an empty window
  if (new RegExp(`<${tag}\\s*/>`).test(xml)) {
    return '';
  }
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match ? xmlUnescape(match[1]) : null;
}

/**
 * Parses one raw transaction-log response.
 * @param {string} rawSoap - Full SOAP envelope text from the server
 * @returns {Array<{device_user_id: string, punched_at: string, punch_state: null,
 *                  verify_mode: null, raw: {line: string}}>} Normalised punches
 * @throws {Error} When the result is not a count line, a row is malformed, or the count doesn't match
 */
export function parseTransactionsLog(rawSoap) {
  const result = extractElement(rawSoap, 'GetTransactionsLogResult');
  if (result === null) {
    throw new Error('Response has no GetTransactionsLogResult element');
  }

  // An empty window: the server returns an empty result with "Blank" in strDataList and no count line.
  // That is zero records, not an error.
  const listText = (extractElement(rawSoap, 'strDataList') ?? '').trim();
  if (result.trim() === '' && listText === 'Blank') {
    return [];
  }

  // Anything other than a count line (for example a login rejection) is not data
  const countMatch = result.match(COUNT_PATTERN);
  if (!countMatch) {
    throw new Error(`Unexpected GetTransactionsLogResult: "${result.slice(0, 120)}"`);
  }
  const expected = Number(countMatch[1]);

  // Rows are split by newline; each row's fields are trimmed below, which drops the trailing tab
  const list = extractElement(rawSoap, 'strDataList') ?? '';
  const lines = list
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const punches = lines.map((line, index) => {
    const [userId, dateTime] = line.split('\t').map((field) => field.trim());
    if (!userId || !DATETIME_PATTERN.test(dateTime ?? '')) {
      throw new Error(`Malformed transaction record at row ${index + 1}: "${line}"`);
    }
    return {
      device_user_id: userId,
      // "2026-12-03 17:30:16" becomes "2026-12-03T17:30:16+05:30"
      punched_at: `${dateTime.replace(' ', 'T')}+05:30`,
      punch_state: null,
      verify_mode: null,
      raw: { line },
    };
  });

  // Catches truncated or partial responses that would otherwise look like valid data
  if (punches.length !== expected) {
    throw new Error(
      `Record count mismatch: server reported ${expected}, parsed ${punches.length}`
    );
  }

  return punches;
}
