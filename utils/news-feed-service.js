const crypto = require('crypto');
const { Logger } = require('./logger');
const { assertSafePublicUrl } = require('./source-ingest-service');

// Public RSS/Atom feeds that need no API key. Override with NEWS_FEEDS.
const DEFAULT_NEWS_FEEDS = [
  'https://blog.google/technology/ai/rss/',
  'https://deepmind.google/blog/rss.xml',
  'https://huggingface.co/blog/feed.xml',
  'https://techcrunch.com/category/artificial-intelligence/feed/',
  'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
  'https://feeds.arstechnica.com/arstechnica/technology-lab',
  'https://www.technologyreview.com/feed/',
  'https://news.ycombinator.com/rss',
  'https://www.sciencedaily.com/rss/top/science.xml',
  'https://www.nasa.gov/news-release/feed/'
];

const MAX_FEED_BYTES = 1536 * 1024;
const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'was', 'be', 'by', 'at',
  'as', 'it', 'its', 'from', 'this', 'that', 'how', 'what', 'why', 'new', 'now', 'just', 'your', 'you', 'can',
  'will', 'has', 'have', 'about', 'into', 'after', 'over', 'says', 'than', 'more', 'up', 'out'
]);

function decodeEntities(text = '') {
  return String(text)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&');
}

function cleanText(text = '') {
  return decodeEntities(decodeEntities(text).replace(/<[^>]+>/g, ' ')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function firstTag(block, names) {
  for (const name of names) {
    const escaped = name.replace(':', '\\:');
    const match = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`, 'i').exec(block);
    if (match && match[1].trim()) return match[1];
  }
  return '';
}

function atomLink(block) {
  const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)].map(match => match[1]);
  const pick = links.find(attrs => /rel=["']alternate["']/i.test(attrs)) || links.find(attrs => !/rel=/i.test(attrs)) || links[0];
  const href = pick && /href=["']([^"']+)["']/i.exec(pick);
  return href ? decodeEntities(href[1]) : '';
}

function parseDate(value) {
  const time = Date.parse(cleanText(value));
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function parseFeed(xml = '', feedUrl = '') {
  const source = String(xml || '');
  const isAtom = /<feed[\s>]/i.test(source) && !/<rss[\s>]/i.test(source);
  const blockPattern = isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi;
  const head = source.split(isAtom ? /<entry[\s>]/i : /<item[\s>]/i)[0];
  let publisher = cleanText(firstTag(head, ['title']));
  if (!publisher) {
    try { publisher = new URL(feedUrl).hostname.replace(/^www\./, ''); } catch (_error) { publisher = 'News feed'; }
  }

  const items = [];
  for (const match of source.matchAll(blockPattern)) {
    const block = match[0];
    const title = cleanText(firstTag(block, ['title']));
    let url = isAtom ? atomLink(block) : cleanText(firstTag(block, ['link']));
    if (!url) url = atomLink(block) || cleanText(firstTag(block, ['guid']));
    if (!title || !url) continue;
    items.push({
      title: title.slice(0, 240),
      url: url.trim(),
      summary: cleanText(firstTag(block, ['description', 'summary', 'content', 'content:encoded'])).slice(0, 400),
      publishedAt: parseDate(firstTag(block, ['pubDate', 'published', 'updated', 'dc:date'])),
      publisher,
      feedUrl
    });
  }
  return { publisher, items };
}

function titleTokens(text = '') {
  return new Set(String(text).toLowerCase().replace(/[^a-z0-9\s.-]/g, ' ').split(/\s+/)
    .map(word => word.replace(/^[.-]+|[.-]+$/g, ''))
    .filter(word => word.length > 2 && !STOP_WORDS.has(word)));
}

function similarity(a, b) {
  const left = a instanceof Set ? a : titleTokens(a);
  const right = b instanceof Set ? b : titleTokens(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared / Math.min(left.size, right.size);
}

function parseFeedList(value) {
  return String(value || '').split(/[\s,]+/).map(url => url.trim()).filter(Boolean);
}

class NewsFeedService {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.logger = options.logger || new Logger('NewsFeeds');
    this.timeoutMs = Number(options.timeoutMs || 12000);
    const configured = options.feeds || parseFeedList(process.env.NEWS_FEEDS);
    this.feeds = configured.length ? configured : DEFAULT_NEWS_FEEDS;
    this.enabled = options.enabled ?? !/^(0|false|no|off)$/i.test(String(process.env.NEWS_FEEDS_ENABLED || 'true'));
    this.maxAgeDays = Number(options.maxAgeDays || process.env.NEWS_MAX_AGE_DAYS || 7);
    this.maxItemsPerFeed = Number(options.maxItemsPerFeed || 15);
    this.cacheTtlMs = Number(options.cacheTtlMs ?? (Number(process.env.NEWS_CACHE_MINUTES || 30) * 60000));
    this.now = options.now || (() => Date.now());
    this.cache = null;
  }

  async fetchFeed(feedUrl) {
    const safeUrl = assertSafePublicUrl(feedUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(safeUrl.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; youtube-automation-agent/news)',
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5'
        },
        signal: controller.signal
      });
      if (response.url) assertSafePublicUrl(response.url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      return parseFeed(text.slice(0, MAX_FEED_BYTES), safeUrl.toString());
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchAll() {
    const results = await Promise.allSettled(this.feeds.map(url => this.fetchFeed(url)));
    const items = [];
    const errors = [];
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        items.push(...result.value.items.slice(0, this.maxItemsPerFeed));
      } else {
        errors.push({ feed: this.feeds[index], error: result.reason?.message || String(result.reason) });
      }
    });
    return { items, errors };
  }

  buildCandidates(items, recentTopics = []) {
    const now = this.now();
    const maxAgeMs = this.maxAgeDays * 86400000;
    const recentTokens = recentTopics.filter(Boolean).map(topic => titleTokens(topic));
    const seenUrls = new Set();
    const clusters = [];
    let skippedAsCovered = 0;

    for (const item of items) {
      try { assertSafePublicUrl(item.url); } catch (_error) { continue; }
      if (seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      const time = item.publishedAt ? Date.parse(item.publishedAt) : NaN;
      if (Number.isFinite(time) && now - time > maxAgeMs) continue;
      const tokens = titleTokens(item.title);
      if (recentTokens.some(recent => similarity(tokens, recent) >= 0.6)) {
        skippedAsCovered++;
        continue;
      }
      // Stories several outlets cover are stronger signals; group near-duplicate headlines.
      const cluster = clusters.find(group => similarity(tokens, group.tokens) >= 0.6);
      if (cluster) cluster.items.push(item);
      else clusters.push({ tokens, items: [item] });
    }

    const candidates = clusters.map(({ items: group }) => {
      const sorted = [...group].sort((a, b) => Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0));
      const lead = sorted[0];
      const ageHours = lead.publishedAt ? Math.max(0, (now - Date.parse(lead.publishedAt)) / 3600000) : null;
      const freshness = ageHours === null ? 40 : Math.round(Math.max(0, 100 - Math.log2(ageHours / 24 + 1) * 14));
      const publishers = [...new Set(group.map(item => item.publisher))];
      return {
        id: crypto.createHash('sha1').update(lead.url).digest('hex').slice(0, 16),
        topic: lead.title,
        title: lead.title,
        url: lead.url,
        summary: lead.summary,
        publisher: lead.publisher,
        publishedAt: lead.publishedAt,
        ageHours: ageHours === null ? null : Number(ageHours.toFixed(1)),
        coverageCount: publishers.length,
        freshness,
        score: Math.min(100, freshness + (publishers.length - 1) * 10),
        sources: sorted.slice(0, 5).map(item => ({
          url: item.url,
          title: item.title,
          publisher: item.publisher,
          publishedAt: item.publishedAt,
          sourceType: 'article'
        }))
      };
    }).sort((a, b) => b.score - a.score || Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0));

    return { candidates, skippedAsCovered };
  }

  async getCandidates(options = {}) {
    if (!this.enabled) {
      return { enabled: false, candidates: [], errors: [], feeds: this.feeds, fetchedAt: null, cached: false };
    }
    if (!this.fetchImpl) throw new Error('fetch is not available in this Node.js runtime');
    const now = this.now();
    if (!options.force && this.cache && now - this.cache.fetchedAtMs < this.cacheTtlMs) {
      const { candidates, skippedAsCovered } = this.buildCandidates(this.cache.items, options.recentTopics || []);
      return this._result(candidates, skippedAsCovered, this.cache, true, options.limit);
    }
    const { items, errors } = await this.fetchAll();
    if (errors.length) this.logger.warn(`${errors.length}/${this.feeds.length} news feeds failed`);
    this.cache = { items, errors, fetchedAtMs: now };
    const { candidates, skippedAsCovered } = this.buildCandidates(items, options.recentTopics || []);
    return this._result(candidates, skippedAsCovered, this.cache, false, options.limit);
  }

  _result(candidates, skippedAsCovered, cache, cached, limit = 40) {
    return {
      enabled: true,
      cached,
      fetchedAt: new Date(cache.fetchedAtMs).toISOString(),
      feeds: this.feeds,
      errors: cache.errors,
      skippedAsCovered,
      candidates: candidates.slice(0, Math.max(1, Math.min(100, Number(limit) || 40)))
    };
  }
}

module.exports = { NewsFeedService, DEFAULT_NEWS_FEEDS, parseFeed, similarity };
