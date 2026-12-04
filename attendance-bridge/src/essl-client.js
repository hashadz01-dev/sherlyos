/**
 * SOAP client for the eTimeTrack Lite Web API (WebAPIService.asmx).
 * Only GetTransactionsLog is used here. Passwords are never logged or
 * written to disk; the request body is built in memory and sent once.
 */
import { logger } from './logger.js';

// Per SOAP 1.1 the action header is quoted
const SOAP_ACTION = '"http://tempuri.org/GetTransactionsLog"';
const REQUEST_TIMEOUT_MS = 30000;

// The vendor document names the date elements two ways; try the schema name first
const DATE_ELEMENT_STYLES = [
  { fromTag: 'FromDateTime', toTag: 'ToDateTime' },
  { fromTag: 'FromDate', toTag: 'ToDate' },
];

/**
 * Escapes XML special characters so values are safe inside the SOAP body.
 * @param {unknown} value - Any value to embed in XML
 * @returns {string} XML-safe text
 */
function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Formats a Date as the vendor's "yyyy/MM/dd HH:mm" in IST.
 * Device clocks and the eTimeTrack Lite server are on IST, so the window is built in IST
 * rather than the host's local time.
 * @param {Date} date - Instant to format
 * @returns {string} Window boundary string
 */
export function formatEsslTime(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}/${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}

/**
 * Builds the GetTransactionsLog SOAP envelope.
 * @param {{from: string, to: string, fromTag: string, toTag: string, serial: string,
 *          user: string, password: string, strDataList: string}} p - Request fields
 * @returns {string} XML request body
 */
export function buildTransactionsLogEnvelope(p) {
  return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <GetTransactionsLog xmlns="http://tempuri.org/">
      <${p.fromTag}>${xmlEscape(p.from)}</${p.fromTag}>
      <${p.toTag}>${xmlEscape(p.to)}</${p.toTag}>
      <SerialNumber>${xmlEscape(p.serial)}</SerialNumber>
      <UserName>${xmlEscape(p.user)}</UserName>
      <UserPassword>${xmlEscape(p.password)}</UserPassword>
      <strDataList>${xmlEscape(p.strDataList)}</strDataList>
    </GetTransactionsLog>
  </soap:Body>
</soap:Envelope>`;
}

/**
 * Sends one SOAP request with a timeout so a dead network path fails fast.
 * @param {string} endpoint - Full ASMX URL
 * @param {string} body - SOAP envelope
 * @returns {Promise<{status: number, text: string}>} HTTP status and raw body
 */
async function postSoap(endpoint, body) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: SOAP_ACTION,
    },
    body,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: res.status, text: await res.text() };
}

/**
 * Detects the vendor's login rejection. Bad credentials come back as HTTP 200 with
 * GetTransactionsLogResult set to "Unathorised User" (the vendor's spelling), not as a SOAP fault.
 * @param {string} text - Raw SOAP response
 * @returns {boolean} True when the server rejected the API login
 */
export function isAuthFailure(text) {
  return /<GetTransactionsLogResult>[^<]*(unauthori[sz]ed|unathori[sz]ed|authentication)[^<]*<\/GetTransactionsLogResult>/i.test(
    text
  );
}

/**
 * Creates a client bound to one eTimeTrack Lite server.
 * @param {{baseUrl: string, user: string, password: string, strDataList?: string}} cfg - Server settings
 * @returns {{fetchTransactionsRaw: (serial: string, from: string, to: string) => Promise<string>}}
 */
export function createEsslClient(cfg) {
  const endpoint = `${cfg.baseUrl.replace(/\/$/, '')}/iclock/WebAPIService.asmx`;

  return {
    /**
     * Fetches the raw GetTransactionsLog response for one device and window.
     * Tries each date-element style until the server stops answering with a fault.
     * @param {string} serial - Device serial number
     * @param {string} from - Window start, "yyyy/MM/dd HH:mm" in IST
     * @param {string} to - Window end, same format
     * @returns {Promise<string>} Raw SOAP response text
     * @throws {Error} When every style is rejected or the request fails
     */
    async fetchTransactionsRaw(serial, from, to) {
      logger.info('Requesting transaction log', { serial, from, to });

      let lastText = '';
      for (const style of DATE_ELEMENT_STYLES) {
        // Body is built per attempt and never logged, because it contains the password
        const body = buildTransactionsLogEnvelope({
          ...cfg,
          strDataList: cfg.strDataList ?? 'Blank',
          serial,
          from,
          to,
          ...style,
        });

        const { status, text } = await postSoap(endpoint, body);

        // Login rejected: the date-element style cannot fix this, so stop now instead of retrying
        if (status === 200 && isAuthFailure(text)) {
          logger.error('eTimeTrack Lite rejected the API login', { serial, status });
          throw new Error(
            'eTimeTrack Lite rejected the API login (Unathorised User). Check ESSL_USER and ESSL_PASSWORD, and that the user has API permission.'
          );
        }

        if (status === 200 && !text.includes('Fault')) {
          logger.debug('Transaction log accepted', { serial, dateElements: style.fromTag });
          return text;
        }

        logger.warn('Transaction log request rejected', {
          serial,
          status,
          dateElements: style.fromTag,
        });
        lastText = text;
      }

      throw new Error(
        `eTimeTrack Lite rejected GetTransactionsLog for ${serial}: ${lastText.slice(0, 300)}`
      );
    },
  };
}
