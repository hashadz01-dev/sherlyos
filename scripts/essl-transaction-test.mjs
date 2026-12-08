/**
 * Test client for the eTimeTrackLite Web API `GetTransactionsLog` method.
 * Run it on the PC that hosts eTimeTrackLite, because the server is only
 * reachable on that machine's network. It prints the raw SOAP response so the
 * real punch-record format can be confirmed before the bridge is built.
 *
 * The API document's schema and sample disagree on the date element names
 * (FromDateTime/ToDateTime vs FromDate/ToDate), so both are tried in order.
 *
 * Required environment variables (never hardcode credentials here):
 *   ESSL_USER, ESSL_PASSWORD  - eTimeTrackLite web login with API permission
 *   ESSL_SERIAL               - device serial number to read punches from
 *   ESSL_FROM, ESSL_TO        - window as "yyyy/MM/dd HH:mm"
 * Optional:
 *   ESSL_BASE_URL             - default http://localhost:85
 *   ESSL_STR_DATA_LIST        - default "Blank" (the document's own placeholder)
 *
 * Example (PowerShell on the server PC, Node 18+):
 *   $env:ESSL_USER="..."; $env:ESSL_PASSWORD="..."; $env:ESSL_SERIAL="..."
 *   $env:ESSL_FROM="2026/12/01 00:00"; $env:ESSL_TO="2026/12/04 23:59"
 *   node scripts/essl-transaction-test.mjs
 */

/**
 * Minimal leveled logger. Replaced by Winston when the bridge service is built.
 * @param {'info'|'warn'|'error'|'debug'} level - Severity of the message
 * @param {string} message - Text to print with a timestamp
 * @returns {void}
 */
function log(level, message) {
  console.log(`${new Date().toISOString()} [${level.toUpperCase()}] ${message}`);
}

/**
 * Escapes XML special characters so values are safe inside the SOAP body.
 * @param {unknown} value - Any value to embed in XML
 * @returns {string} XML-safe string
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
 * Builds a SOAP 1.1 envelope for GetTransactionsLog.
 * The date element names are passed in because the document is inconsistent.
 * @param {{from: string, to: string, fromTag: string, toTag: string,
 *          serial: string, user: string, password: string, strDataList: string}} p
 * @returns {string} The XML request body
 */
function buildEnvelope(p) {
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
 * Detects the vendor's login rejection ("Unathorised User", returned with HTTP 200).
 * @param {string} text - Raw SOAP response
 * @returns {boolean} True when the server rejected the login
 */
function isAuthFailure(text) {
  return /<GetTransactionsLogResult>[^<]*(unauthori[sz]ed|unathori[sz]ed|authentication)[^<]*<\/GetTransactionsLogResult>/i.test(
    text
  );
}

/**
 * Sends one GetTransactionsLog request and returns the HTTP status and raw body.
 * Uses a 30-second timeout so a dead network path fails fast.
 * @param {string} url - Full ASMX endpoint URL
 * @param {string} body - SOAP envelope from buildEnvelope
 * @returns {Promise<{status: number, text: string}>} Raw HTTP result
 */
async function postSoap(url, body) {
  // SOAPAction must be quoted per SOAP 1.1
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: '"http://tempuri.org/GetTransactionsLog"',
    },
    body,
    signal: AbortSignal.timeout(30000),
  });
  return { status: res.status, text: await res.text() };
}

/**
 * Entry point: validates config, then tries each date-element naming style
 * until one returns something other than a SOAP fault.
 * @returns {Promise<void>}
 */
async function main() {
  const config = {
    baseUrl: process.env.ESSL_BASE_URL ?? 'http://localhost:85',
    user: process.env.ESSL_USER,
    password: process.env.ESSL_PASSWORD,
    serial: process.env.ESSL_SERIAL,
    from: process.env.ESSL_FROM,
    to: process.env.ESSL_TO,
    strDataList: process.env.ESSL_STR_DATA_LIST ?? 'Blank',
  };

  // Fail early if anything required is missing; never print the password
  const missing = ['user', 'password', 'serial', 'from', 'to'].filter((k) => !config[k]);
  if (missing.length > 0) {
    log('error', `Missing environment variables for: ${missing.join(', ')}`);
    process.exitCode = 1;
    return;
  }

  const url = `${config.baseUrl}/iclock/WebAPIService.asmx`;
  log('info', `Endpoint ${url}, serial ${config.serial}, window ${config.from} to ${config.to}`);

  // Schema name first, then the sample's name
  const attempts = [
    { fromTag: 'FromDateTime', toTag: 'ToDateTime' },
    { fromTag: 'FromDate', toTag: 'ToDate' },
  ];

  for (const names of attempts) {
    log('debug', `Trying element names ${names.fromTag}/${names.toTag} (password masked)`);
    try {
      const body = buildEnvelope({ ...config, ...names });
      const { status, text } = await postSoap(url, body);
      log('info', `HTTP ${status} with ${names.fromTag}/${names.toTag}`);

      // Login rejection arrives as HTTP 200 with "Unathorised User", so check it before the fault test
      if (status === 200 && isAuthFailure(text)) {
        log('error', 'Login rejected by eTimeTrack Lite (Unathorised User). Stopping.');
        process.exitCode = 1;
        return;
      }

      // A SOAP fault means the element names or parameters were rejected
      if (status === 200 && !text.includes('Fault')) {
        log('info', 'Raw response follows. Save this to design the bridge parser:');
        console.log(text);
        return;
      }
      log('warn', `Rejected or fault. Response body:\n${text}`);
    } catch (err) {
      log('error', `Request failed: ${err.message}`);
    }
  }

  log('error', 'Neither date-element naming style produced a usable response.');
  process.exitCode = 1;
}

main();
