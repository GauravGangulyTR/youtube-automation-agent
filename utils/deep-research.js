// Finds related background sources for a topic (beyond the one news article)
// using free, keyless endpoints: Wikipedia search + page summaries and
// DuckDuckGo's HTML results. Discovered web pages are later read through the
// SSRF-safe source-ingest service; Wikipedia summaries are used directly.

const USER_AGENT = 'youtube-automation-agent/1.0 (research; https://github.com/GauravGangulyTR/youtube-automation-agent)';

const PREFERRED_DOMAINS = /(^|\.)(nasa\.gov|esa\.int|jpl\.nasa\.gov|noaa\.gov|nature\.com|science\.org|sciencedaily\.com|scientificamerican\.com|space\.com|phys\.org|newscientist\.com|skyandtelescope\.org|astronomy\.com|quantamagazine\.org|nationalgeographic\.com|smithsonianmag\.com|britannica\.com|cern\.ch|eso\.org|arxiv\.org|nih\.gov|bbc\.co\.uk|reuters\.com|apnews\.com)$/i;
const SKIP_DOMAINS = /(^|\.)(duckduckgo\.com|youtube\.com|youtu\.be|facebook\.com|instagram\.com|tiktok\.com|x\.com|twitter\.com|pinterest\.com|reddit\.com|quora\.com|amazon\.\w+|linkedin\.com)$/i;

function enabled() {
  return !/^(0|false|off|no)$/i.test(String(process.env.DEEP_RESEARCH ?? 'true').trim());
}

function maxSources() {
  const value = Number(process.env.DEEP_RESEARCH_MAX_SOURCES);
  return Number.isFinite(value) && value > 0 ? Math.min(10, Math.floor(value)) : 6;
}

// Search-friendly version of a video topic ("What if you rode... ?" -> keywords).
function researchQuery(topic = '') {
  return String(topic || '')
    .replace(/\|.*$/, '')
    .replace(/\b(what if|what happens if|why|how|could|would|you|your|we|the truth about|explained|here's|this is)\b/gi, ' ')
    .replace(/[?!"“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function stripHtml(value = '') {
  return String(value || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_error) { return ''; }
}

async function fetchJson(fetchImpl, url, timeoutMs = 10000) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: controller?.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function searchWikipedia(query, { fetchImpl, limit = 3 } = {}) {
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=${limit}&srsearch=${encodeURIComponent(query)}`;
  const payload = await fetchJson(fetchImpl, searchUrl);
  const titles = (payload?.query?.search || []).map(item => item.title).filter(Boolean).slice(0, limit);
  const out = [];
  for (const title of titles) {
    try {
      const summary = await fetchJson(fetchImpl, `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
      if (!summary?.extract || summary.type === 'disambiguation') continue;
      out.push({
        title: `Wikipedia — ${summary.title || title}`,
        url: summary.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
        publisher: 'Wikipedia',
        sourceType: 'reference',
        summary: summary.extract.slice(0, 900),
        excerpt: summary.extract.slice(0, 2500),
        accessedAt: new Date().toISOString()
      });
    } catch (_error) { /* skip this article */ }
  }
  return out;
}

// DuckDuckGo's no-JS HTML page wraps result links as /l/?uddg=<encoded url>.
function parseDuckDuckGoHtml(html = '') {
  const results = [];
  const pattern = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(String(html))) !== null) {
    let href = match[1].replace(/&amp;/g, '&');
    const wrapped = href.match(/[?&]uddg=([^&]+)/);
    if (wrapped) href = decodeURIComponent(wrapped[1]);
    if (href.startsWith('//')) href = `https:${href}`;
    if (!/^https?:\/\//i.test(href)) continue;
    const host = hostOf(href);
    if (!host || SKIP_DOMAINS.test(host) || /[?&](ad_|adurl)|y\.js/.test(href)) continue;
    results.push({ url: href, title: stripHtml(match[2]) || host, publisher: host });
  }
  return results;
}

async function searchDuckDuckGo(query, { fetchImpl, limit = 4 } = {}) {
  const response = await fetchImpl(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; youtube-automation-agent research)', Accept: 'text/html' }
  });
  if (!response.ok) throw new Error(`DuckDuckGo HTTP ${response.status}`);
  const parsed = parseDuckDuckGoHtml(await response.text());
  // Prefer agencies, journals and established science outlets.
  parsed.sort((a, b) => Number(PREFERRED_DOMAINS.test(hostOf(b.url))) - Number(PREFERRED_DOMAINS.test(hostOf(a.url))));
  return parsed.slice(0, limit).map(item => ({ ...item, sourceType: 'article' }));
}

/**
 * Related sources for a topic, excluding URLs already known. Never throws.
 * Returns up to `limit` items: Wikipedia summaries (already include text) and
 * web pages (title + URL; read later through source ingest).
 */
async function discoverRelatedSources(topic, options = {}) {
  if (!enabled()) return [];
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') return [];
  const limit = Number(options.limit) || maxSources();
  const known = new Set(options.knownUrls || []);
  const query = researchQuery(topic);
  if (!query) return [];
  const found = [];
  const add = items => {
    for (const item of items) {
      if (found.length >= limit) break;
      if (!item?.url || known.has(item.url)) continue;
      known.add(item.url);
      found.push(item);
    }
  };
  try {
    add(await searchWikipedia(query, { fetchImpl, limit: 2 }));
  } catch (error) {
    options.logger?.warn?.(`Wikipedia research skipped: ${error.message}`);
  }
  try {
    add(await searchDuckDuckGo(query, { fetchImpl, limit: Math.max(2, limit - found.length) }));
  } catch (error) {
    options.logger?.warn?.(`Web search research skipped: ${error.message}`);
  }
  return found;
}

module.exports = { discoverRelatedSources, parseDuckDuckGoHtml, researchQuery, searchWikipedia };
