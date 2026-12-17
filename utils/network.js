const dns = require('dns');
const net = require('net');

// Error codes that mean "this computer could not reach the server" rather than
// "the server said no". Jobs hitting these should pause, not degrade.
const NETWORK_CODES = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT', 'ENETUNREACH', 'ENETDOWN',
  'EHOSTUNREACH', 'EPIPE', 'EPROTO', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_CLOSED', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID'
]);

function causeChain(error) {
  const chain = [];
  const seen = new Set();
  const visit = item => {
    if (!item || typeof item !== 'object' || seen.has(item) || chain.length > 8) return;
    seen.add(item);
    chain.push(item);
    if (Array.isArray(item.errors)) item.errors.forEach(visit);
    visit(item.cause);
  };
  visit(error);
  return chain;
}

function networkErrorCode(error) {
  for (const item of causeChain(error)) {
    const code = String(item.code || '');
    if (NETWORK_CODES.has(code) || /^UND_ERR_|CERT/.test(code)) return code;
  }
  return null;
}

function isNetworkError(error) {
  if (!error) return false;
  if (networkErrorCode(error)) return true;
  return /fetch failed|getaddrinfo|socket hang up|network (?:error|is down)|other side closed|Connect Timeout/i.test(
    causeChain(error).map(item => item.message || '').join(' ')
  );
}

// "fetch failed" -> "fetch failed (ENOTFOUND pixabay.com)" so the log says what broke.
function describeNetworkError(error) {
  if (!error) return 'unknown error';
  const base = error.message || String(error);
  const details = [];
  for (const item of causeChain(error).slice(1)) {
    const code = item.code ? String(item.code) : '';
    const host = item.hostname || item.host || (item.address ? `${item.address}${item.port ? `:${item.port}` : ''}` : '');
    const text = [code, host].filter(Boolean).join(' ') || (item.message && item.message !== base ? item.message : '');
    if (text && !details.includes(text) && !base.includes(text)) details.push(text);
  }
  const code = !details.length && error.code && !base.includes(error.code) ? String(error.code) : '';
  const extra = details.length ? details.join('; ') : code;
  return extra ? `${base} (${extra})` : base;
}

const flag = value => /^(1|true|yes|on)$/i.test(String(value || '').trim());
let configured = null;

// Applies DNS / IPv4 / proxy preferences once per process. Safe to call often.
function configureNetwork(env = process.env, logger = null) {
  if (configured) return configured;
  const applied = { ipv4First: false, autoSelectFamily: false, proxy: null };
  if (flag(env.NODE_DNS_IPV4_FIRST) && typeof dns.setDefaultResultOrder === 'function') {
    dns.setDefaultResultOrder('ipv4first');
    applied.ipv4First = true;
  }
  if (!/^(0|false|off|no)$/i.test(String(env.NODE_AUTO_SELECT_FAMILY ?? 'true')) && typeof net.setDefaultAutoSelectFamily === 'function') {
    net.setDefaultAutoSelectFamily(true);
    applied.autoSelectFamily = true;
  }
  const proxy = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy;
  if (proxy) {
    try {
      const { EnvHttpProxyAgent, setGlobalDispatcher } = require('undici');
      setGlobalDispatcher(new EnvHttpProxyAgent());
      applied.proxy = redactProxy(proxy);
    } catch (error) {
      logger?.warn?.(`HTTPS_PROXY is set but the proxy agent could not load (${error.message}). Run npm ci, or on Node 24+ start with NODE_USE_ENV_PROXY=1.`);
    }
  }
  configured = applied;
  if (logger && (applied.ipv4First || applied.proxy)) {
    logger.info?.(`Network: ${[applied.ipv4First && 'IPv4-first DNS', applied.proxy && `proxy ${applied.proxy}`].filter(Boolean).join(', ')}`);
  }
  return applied;
}

function redactProxy(value) {
  try {
    const url = new URL(value);
    if (url.username || url.password) { url.username = '***'; url.password = ''; }
    return url.toString().replace(/\/$/, '');
  } catch (_error) {
    return 'configured';
  }
}

// Tiny promise semaphore: at most `limit` tasks run at once.
function createLimiter(limit = 3) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= limit || !queue.length) return;
    active += 1;
    const { task, resolve, reject } = queue.shift();
    Promise.resolve().then(task).then(resolve, reject).finally(() => { active -= 1; next(); });
  };
  const run = task => new Promise((resolve, reject) => { queue.push({ task, resolve, reject }); next(); });
  run.stats = () => ({ active, queued: queue.length, limit });
  return run;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const RETRY_STATUS = new Set([429, 502, 503, 504]);

// Wraps a fetch function with a shared concurrency limit and retry/backoff for
// connection resets, timeouts, 429 and 5xx gateway errors.
function limitedFetch(fetchImpl, { limiter, retries = 2, baseDelayMs = 800 } = {}) {
  const run = limiter || createLimiter(3);
  return async (url, options) => {
    let attempt = 0;
    for (;;) {
      try {
        const response = await run(() => fetchImpl(url, options));
        if (response && RETRY_STATUS.has(response.status) && attempt < retries) {
          const retryAfter = Number(response.headers?.get?.('retry-after'));
          await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 15000) : baseDelayMs * 2 ** attempt);
          attempt += 1;
          continue;
        }
        return response;
      } catch (error) {
        if (!isNetworkError(error) || attempt >= retries) {
          if (isNetworkError(error) && error.message && !/\(/.test(error.message)) error.message = describeNetworkError(error);
          throw error;
        }
        await sleep(baseDelayMs * 2 ** attempt);
        attempt += 1;
      }
    }
  };
}

const DOCTOR_HOSTS = [
  { host: 'generativelanguage.googleapis.com', url: 'https://generativelanguage.googleapis.com/', purpose: 'Gemini (script, SEO, strategy)' },
  { host: 'images-api.nasa.gov', url: 'https://images-api.nasa.gov/search?q=moon&page_size=1', purpose: 'NASA images' },
  { host: 'pixabay.com', url: 'https://pixabay.com/api/', purpose: 'Pixabay stock' },
  { host: 'api.pexels.com', url: 'https://api.pexels.com/v1/', purpose: 'Pexels stock' },
  { host: 'youtube.googleapis.com', url: 'https://youtube.googleapis.com/', purpose: 'YouTube upload & analytics' }
];

async function checkHost(target, { lookup = dns.promises.lookup, fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const result = { host: target.host, purpose: target.purpose, dns: null, addresses: [], https: null, status: null, ms: null, error: null };
  try {
    const addresses = await lookup(target.host, { all: true });
    result.addresses = addresses.map(item => `${item.address}${item.family === 6 ? ' (IPv6)' : ''}`);
    result.dns = true;
  } catch (error) {
    result.dns = false;
    result.error = describeNetworkError(error);
    return result;
  }
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(target.url, { method: 'GET', signal: controller.signal, redirect: 'manual' });
    result.status = response.status;
    // Any HTTP answer (even 400/401/404) proves the connection works.
    result.https = response.status > 0;
  } catch (error) {
    result.https = false;
    result.error = error.name === 'AbortError' ? `timed out after ${timeoutMs} ms` : describeNetworkError(error);
  } finally {
    clearTimeout(timer);
    result.ms = Date.now() - started;
  }
  return result;
}

function networkHints(results, env = process.env) {
  const hints = [];
  const proxy = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy;
  if (results.some(item => item.dns === false)) {
    hints.push('DNS lookup failed: check Wi-Fi/VPN, or set your adapter DNS to 1.1.1.1 / 8.8.8.8 and run "ipconfig /flushdns".');
  }
  const ipv6Only = results.filter(item => item.addresses.length && item.addresses.every(address => address.includes('IPv6')));
  if (ipv6Only.length || results.some(item => item.https === false && item.addresses.some(address => address.includes('IPv6')))) {
    hints.push('IPv6 routes may be broken on this network: add NODE_DNS_IPV4_FIRST=true to .env and restart.');
  }
  if (results.some(item => item.https === false && item.dns)) {
    hints.push(proxy
      ? `HTTPS failed through proxy ${redactProxy(proxy)}: check the proxy address, and NO_PROXY for local services (localhost,127.0.0.1).`
      : 'HTTPS failed after DNS worked: a firewall, VPN or corporate proxy may block it. If you need a proxy, set HTTPS_PROXY=http://proxy:port in .env.');
  }
  if (results.some(item => /CERT|certificate/i.test(item.error || ''))) {
    hints.push('Certificate error: a security tool or proxy is intercepting HTTPS. Set NODE_EXTRA_CA_CERTS to its root certificate file.');
  }
  if (!hints.length && results.every(item => item.https)) hints.push('All services reachable.');
  return hints;
}

async function runNetworkDoctor(options = {}) {
  const env = options.env || process.env;
  const hosts = options.hosts || DOCTOR_HOSTS;
  const results = await Promise.all(hosts.map(target => checkHost(target, options)));
  return {
    ok: results.every(item => item.dns && item.https),
    checkedAt: new Date().toISOString(),
    settings: {
      proxy: (env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy) ? redactProxy(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy) : null,
      noProxy: env.NO_PROXY || env.no_proxy || null,
      ipv4First: flag(env.NODE_DNS_IPV4_FIRST)
    },
    results,
    hints: networkHints(results, env)
  };
}

module.exports = {
  isNetworkError,
  networkErrorCode,
  describeNetworkError,
  configureNetwork,
  createLimiter,
  limitedFetch,
  runNetworkDoctor,
  networkHints,
  DOCTOR_HOSTS
};
