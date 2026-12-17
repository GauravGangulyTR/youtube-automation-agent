const crypto = require('crypto');
const { Logger } = require('./logger');

// Autopilot: finds hot topics for the channel niche, queues them for the
// owner's approval, then generates approved topics on a weekly cadence.
// It is OFF by default and never publishes on its own — every video still
// goes through the normal review/approval gate.

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const STYLES = ['explainer', 'tutorial', 'list', 'review', 'story'];
const LENGTHS = ['short', 'medium', 'long'];
const PRIVACY = ['private', 'unlisted', 'public'];
const MAX_TOPICS = 150;

const SPACE_KEYWORDS = [
  'space', 'nasa', 'esa', 'spacex', 'planet', 'star', 'stars', 'galaxy', 'black hole', 'moon', 'mars', 'jupiter', 'saturn',
  'venus', 'sun', 'solar', 'universe', 'cosmic', 'cosmos', 'asteroid', 'comet', 'meteor', 'rocket', 'telescope', 'webb',
  'hubble', 'orbit', 'astronaut', 'light speed', 'light-year', 'exoplanet', 'nebula', 'supernova', 'gravity', 'physics',
  'quantum', 'time', 'dark matter', 'dark energy', 'alien', 'earth', 'climate', 'ocean', 'volcano', 'science'
];

const SPACE_EVERGREEN = [
  'What If You Fell Into a Black Hole?',
  'What If the Moon Disappeared Tonight?',
  'What If Earth Stopped Spinning for One Second?',
  'What If You Rode a Near-Light-Speed Train to the Stars?',
  'What If the Sun Suddenly Vanished?',
  'What If You Lived on Mars for a Year?',
  'What If a Rogue Planet Entered Our Solar System?',
  'What If Jupiter Became a Star?',
  'What If You Stood on a Neutron Star?',
  'What If Earth Had Rings Like Saturn?',
  'What If an Asteroid Hit the Ocean Tomorrow?',
  'What If We Found Life on Europa?',
  'What If You Traveled to the Edge of the Universe?',
  'What If Gravity Doubled Overnight?',
  'What If the Speed of Light Was 100 km/h?',
  'What If Betelgeuse Exploded Tonight?',
  'What If Humans Built a Dyson Sphere?',
  'What If You Spent One Day on Venus?',
  'What If Earth Was Twice as Big?',
  'What If We Could Hear Sound in Space?'
];

function defaultConfig() {
  return {
    enabled: false,
    niche: 'Space & science "What if" explainers for a global audience',
    keywords: SPACE_KEYWORDS.slice(0, 30),
    sources: { news: true, nasa: true, evergreen: true },
    longPerWeek: 3,
    days: ['mon', 'wed', 'sat'],
    time: '19:00',
    style: 'explainer',
    length: 'medium',
    shortsPerLong: 3,
    requireTopicApproval: true,
    autoGenerateApproved: true,
    requireVideoApproval: true,
    privacy: 'private',
    maxDailyRuns: 1,
    minScore: 55
  };
}

function spacePreset() {
  return { ...defaultConfig(), keywords: SPACE_KEYWORDS.slice(), style: 'explainer', length: 'medium' };
}

function sanitizeConfig(input = {}, base = defaultConfig()) {
  const config = { ...base };
  if (input.enabled !== undefined) config.enabled = input.enabled === true || input.enabled === 'true';
  if (input.niche !== undefined) config.niche = String(input.niche || '').trim().slice(0, 200) || base.niche;
  if (input.keywords !== undefined) {
    const list = Array.isArray(input.keywords) ? input.keywords : String(input.keywords).split(',');
    config.keywords = [...new Set(list.map(item => String(item).trim().toLowerCase()).filter(Boolean))].slice(0, 60);
  }
  if (input.sources && typeof input.sources === 'object') {
    config.sources = {
      news: input.sources.news !== false && input.sources.news !== 'false',
      nasa: input.sources.nasa !== false && input.sources.nasa !== 'false',
      evergreen: input.sources.evergreen !== false && input.sources.evergreen !== 'false'
    };
  }
  if (input.days !== undefined) {
    const days = (Array.isArray(input.days) ? input.days : String(input.days).split(','))
      .map(day => String(day).trim().toLowerCase().slice(0, 3)).filter(day => DAYS.includes(day));
    if (days.length) config.days = [...new Set(days)].sort((a, b) => DAYS.indexOf(a) - DAYS.indexOf(b));
  }
  if (input.time !== undefined) {
    const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(input.time).trim());
    if (!match) throw new Error('Autopilot time must be HH:MM (24-hour)');
    config.time = `${match[1].padStart(2, '0')}:${match[2]}`;
  }
  if (input.style !== undefined) {
    if (!STYLES.includes(input.style)) throw new Error('Unsupported autopilot style');
    config.style = input.style;
  }
  if (input.length !== undefined) {
    if (!LENGTHS.includes(input.length)) throw new Error('Unsupported autopilot length');
    config.length = input.length;
  }
  if (input.privacy !== undefined) {
    if (!PRIVACY.includes(input.privacy)) throw new Error('Unsupported autopilot privacy');
    config.privacy = input.privacy;
  }
  const bool = key => { if (input[key] !== undefined) config[key] = input[key] === true || input[key] === 'true'; };
  ['requireTopicApproval', 'autoGenerateApproved'].forEach(bool);
  // Video approval before publishing is always required by the review gate.
  config.requireVideoApproval = true;
  const int = (key, min, max) => {
    if (input[key] === undefined || input[key] === '') return;
    const value = Number.parseInt(input[key], 10);
    if (!Number.isFinite(value)) throw new Error(`Autopilot ${key} must be a number`);
    config[key] = Math.min(max, Math.max(min, value));
  };
  int('longPerWeek', 1, 14);
  int('shortsPerLong', 0, 5);
  int('maxDailyRuns', 1, 4);
  int('minScore', 0, 100);
  return config;
}

function tokens(text = '') {
  return new Set(String(text).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
    .filter(word => word.length > 2 && !['what', 'the', 'and', 'you', 'for', 'with', 'this', 'that', 'into', 'from', 'your', 'are', 'was', 'how', 'why'].includes(word)));
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / (a.size + b.size - shared);
}

function curiosity(text = '') {
  let score = 0;
  if (/\?/.test(text)) score += 6;
  if (/\b(what if|imagine|why|how|secret|never|impossible|strange|mystery|first|biggest|fastest|largest|deadliest|discover|found|reveals?)\b/i.test(text)) score += 8;
  if (/\d/.test(text)) score += 3;
  return Math.min(20, score);
}

function nicheFit(text = '', keywords = []) {
  const lower = ` ${String(text).toLowerCase()} `;
  const hits = keywords.filter(keyword => lower.includes(` ${keyword}`) || lower.includes(`${keyword} `)).length;
  return Math.min(45, hits * 15);
}

// 0–100: niche fit (45) + freshness (25) + curiosity (20) + coverage/base (10).
function scoreCandidate(candidate, config) {
  const text = `${candidate.topic} ${candidate.summary || ''}`;
  const fit = nicheFit(text, config.keywords);
  const freshness = candidate.source === 'evergreen' ? 12 : Math.round((Number(candidate.freshness ?? 50) / 100) * 25);
  const hook = curiosity(candidate.topic);
  const extra = candidate.source === 'evergreen' ? 10 : Math.min(10, (Number(candidate.coverageCount || 1) - 1) * 4 + 3);
  const total = Math.max(0, Math.min(100, fit + freshness + hook + extra));
  return { total, breakdown: { nicheFit: fit, freshness, curiosity: hook, coverage: extra } };
}

function localDayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

class AutopilotService {
  constructor(options = {}) {
    this.db = options.db;
    this.newsFeeds = options.newsFeeds || null;
    this.getAI = options.getAI || (() => null);
    this.startJob = options.startJob;
    this.getJob = options.getJob || (async () => null);
    this.logger = options.logger || new Logger('Autopilot');
    this.fetchImpl = 'fetchImpl' in options ? options.fetchImpl : (typeof fetch === 'function' ? fetch : null);
    this.now = options.now || (() => new Date());
    this.ticking = false;
  }

  async getJSON(key, fallback) {
    try {
      const raw = await this.db.getSetting(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_error) {
      return fallback;
    }
  }

  async getConfig() {
    const stored = await this.getJSON('autopilot_config', null);
    return stored ? sanitizeConfig(stored, defaultConfig()) : defaultConfig();
  }

  async saveConfig(input = {}) {
    const config = sanitizeConfig(input, await this.getConfig());
    await this.db.setSetting('autopilot_config', JSON.stringify(config), 'Autopilot configuration');
    return config;
  }

  async applyPreset(name = 'space') {
    if (name !== 'space') throw new Error('Unknown autopilot preset');
    const current = await this.getConfig();
    return this.saveConfig({ ...spacePreset(), enabled: current.enabled });
  }

  async getState() {
    return this.getJSON('autopilot_state', { runs: {}, lastDiscoveryAt: null, lastTickAt: null, lastError: null });
  }

  async saveState(state) {
    await this.db.setSetting('autopilot_state', JSON.stringify(state));
  }

  async listTopics() {
    const topics = await this.getJSON('autopilot_topics', []);
    return Array.isArray(topics) ? topics : [];
  }

  async saveTopics(topics) {
    const order = { generating: 0, approved: 1, proposed: 2, failed: 3, done: 4, rejected: 5 };
    const sorted = topics.slice().sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || b.score - a.score);
    await this.db.setSetting('autopilot_topics', JSON.stringify(sorted.slice(0, MAX_TOPICS)));
    return sorted.slice(0, MAX_TOPICS);
  }

  async recentTopics() {
    if (!this.db.getAllRows) return [];
    const rows = await this.db.getAllRows('SELECT topic, title FROM content_history ORDER BY created_at DESC LIMIT 200').catch(() => []);
    return rows.map(row => `${row.topic || ''} ${row.title || ''}`.trim()).filter(Boolean);
  }

  async fetchNasa(limit = 6) {
    if (!this.fetchImpl) return [];
    const key = process.env.NASA_API_KEY || 'DEMO_KEY';
    const response = await this.fetchImpl(`https://api.nasa.gov/planetary/apod?api_key=${encodeURIComponent(key)}&count=${limit}&thumbs=true`, {
      signal: globalThis.AbortSignal?.timeout ? globalThis.AbortSignal.timeout(15000) : undefined
    });
    if (!response.ok) throw new Error(`NASA APOD returned ${response.status}`);
    const items = await response.json();
    return (Array.isArray(items) ? items : []).filter(item => item && item.title).map(item => {
      const date = String(item.date || '');
      const page = /^\d{4}-\d{2}-\d{2}$/.test(date) ? `https://apod.nasa.gov/apod/ap${date.slice(2).replace(/-/g, '')}.html` : 'https://apod.nasa.gov/apod/';
      return {
        topic: item.title,
        summary: String(item.explanation || '').slice(0, 400),
        source: 'nasa',
        sourceUrl: page,
        freshness: 45
      };
    });
  }

  // One AI call turns raw headlines into channel-style curiosity titles.
  async rewriteForChannel(candidates, config) {
    const ai = this.getAI();
    if (!ai || typeof ai.generateText !== 'function' || !candidates.length) return candidates;
    const list = candidates.map((item, index) => `${index}. ${item.topic}`).join('\n');
    const prompt = `You plan videos for a YouTube channel: ${config.niche}.\nRewrite each idea below as one irresistible but honest video title for this channel (curiosity-driven, e.g. "What If ...?" when it fits, max 70 characters, no false claims). Skip ideas that do not fit the niche.\nReturn ONLY JSON: [{"index": number, "title": string, "angle": string}]\n\n${list}`;
    try {
      const text = await ai.generateText(prompt, { maxTokens: 1500, temperature: 0.8 });
      const json = JSON.parse(String(text).replace(/^[\s\S]*?(\[)/, '$1').replace(/\][^\]]*$/, ']'));
      const rewritten = [];
      for (const row of Array.isArray(json) ? json : []) {
        const original = candidates[Number(row.index)];
        if (!original || !row.title) continue;
        rewritten.push({ ...original, originalTitle: original.topic, topic: String(row.title).slice(0, 100), angle: String(row.angle || '').slice(0, 300) });
      }
      return rewritten.length ? rewritten : candidates;
    } catch (error) {
      this.logger.warn(`Autopilot title rewrite skipped: ${error.message}`);
      return candidates;
    }
  }

  async discover(options = {}) {
    const config = await this.getConfig();
    const errors = [];
    const raw = [];
    const recent = await this.recentTopics();
    if (config.sources.news && this.newsFeeds) {
      try {
        const result = await this.newsFeeds.getCandidates({ recentTopics: recent, limit: 60, force: options.force === true });
        for (const item of result.candidates || []) {
          raw.push({
            topic: item.topic || item.title, summary: item.summary, source: 'news', sourceUrl: item.url,
            freshness: item.freshness, coverageCount: item.coverageCount, researchSources: item.sources || []
          });
        }
      } catch (error) {
        errors.push(`news: ${error.message}`);
      }
    }
    if (config.sources.nasa) {
      try {
        raw.push(...await this.fetchNasa());
      } catch (error) {
        errors.push(`nasa: ${error.message}`);
      }
    }
    if (config.sources.evergreen) {
      const shuffled = SPACE_EVERGREEN.slice().sort(() => Math.random() - 0.5).slice(0, 6);
      raw.push(...shuffled.map(topic => ({ topic, source: 'evergreen', freshness: 0 })));
    }

    const fitting = raw
      .map(item => ({ ...item, prelim: scoreCandidate(item, config).total }))
      .filter(item => item.source === 'evergreen' || nicheFit(`${item.topic} ${item.summary || ''}`, config.keywords) > 0)
      .sort((a, b) => b.prelim - a.prelim)
      .slice(0, 15);
    const rewritten = await this.rewriteForChannel(fitting.filter(item => item.source !== 'evergreen'), config);
    const candidates = [...rewritten, ...fitting.filter(item => item.source === 'evergreen')];

    const topics = await this.listTopics();
    const known = [...topics.map(topic => tokens(`${topic.topic} ${topic.originalTitle || ''}`)), ...recent.map(text => tokens(text))];
    let added = 0;
    let duplicates = 0;
    for (const candidate of candidates) {
      const candidateTokens = tokens(`${candidate.topic} ${candidate.originalTitle || ''}`);
      if (known.some(existing => jaccard(candidateTokens, existing) >= 0.5)) {
        duplicates++;
        continue;
      }
      const { total, breakdown } = scoreCandidate({ ...candidate, topic: candidate.originalTitle || candidate.topic }, config);
      const hookBonus = curiosity(candidate.topic) - curiosity(candidate.originalTitle || candidate.topic);
      const score = Math.max(0, Math.min(100, total + Math.max(0, hookBonus)));
      known.push(candidateTokens);
      topics.push({
        id: `apt_${crypto.randomBytes(6).toString('hex')}`,
        topic: candidate.topic,
        originalTitle: candidate.originalTitle || null,
        summary: candidate.summary ? String(candidate.summary).slice(0, 600) : '',
        angle: candidate.angle || '',
        source: candidate.source,
        sourceUrl: candidate.sourceUrl || null,
        researchSources: (candidate.researchSources || []).slice(0, 5),
        score,
        breakdown,
        status: !config.requireTopicApproval && score >= config.minScore ? 'approved' : 'proposed',
        jobId: null,
        createdAt: this.now().toISOString(),
        updatedAt: this.now().toISOString()
      });
      added++;
    }
    const saved = await this.saveTopics(topics);
    const state = await this.getState();
    state.lastDiscoveryAt = this.now().toISOString();
    await this.saveState(state);
    this.logger.info(`Autopilot discovery: ${added} new topic(s), ${duplicates} duplicate(s) skipped${errors.length ? `, errors: ${errors.join('; ')}` : ''}`);
    return { added, duplicates, errors, topics: saved };
  }

  async setTopicStatus(id, status) {
    if (!['approved', 'rejected', 'proposed'].includes(status)) throw new Error('Unsupported topic status');
    const topics = await this.listTopics();
    const topic = topics.find(item => item.id === id);
    if (!topic) {
      const error = new Error('Autopilot topic not found');
      error.status = 404;
      throw error;
    }
    if (topic.status === 'generating') {
      const error = new Error('This topic is already generating');
      error.status = 409;
      throw error;
    }
    topic.status = status;
    topic.updatedAt = this.now().toISOString();
    await this.saveTopics(topics);
    return topic;
  }

  async addTopic(input = {}) {
    const text = String(input.topic || '').trim();
    if (text.length < 5) throw new Error('Enter a topic of at least 5 characters');
    const config = await this.getConfig();
    const topics = await this.listTopics();
    const { total, breakdown } = scoreCandidate({ topic: text, source: 'manual', freshness: 50 }, config);
    const topic = {
      id: `apt_${crypto.randomBytes(6).toString('hex')}`, topic: text.slice(0, 120), originalTitle: null, angle: '',
      source: 'manual', sourceUrl: null, researchSources: [], score: total, breakdown,
      status: 'approved', jobId: null, createdAt: this.now().toISOString(), updatedAt: this.now().toISOString()
    };
    topics.push(topic);
    await this.saveTopics(topics);
    return topic;
  }

  async generateTopic(id) {
    const config = await this.getConfig();
    const topics = await this.listTopics();
    const topic = topics.find(item => item.id === id);
    if (!topic) {
      const error = new Error('Autopilot topic not found');
      error.status = 404;
      throw error;
    }
    if (topic.status === 'generating') return topic;
    const job = await this.startJob({
      topic: topic.topic,
      style: config.style,
      length: config.length,
      source: 'autopilot',
      strategyContext: {
        angle: topic.angle ? topic.angle.slice(0, 500) : undefined,
        sourceUrl: (topic.sourceUrl || topic.researchSources?.[0]?.url || '').slice(0, 500) || undefined,
        sourceTitle: (topic.originalTitle || topic.topic).slice(0, 250),
        sourceSummary: topic.summary ? String(topic.summary).slice(0, 1500) : undefined
      }
    });
    topic.status = 'generating';
    topic.jobId = job.id;
    topic.updatedAt = this.now().toISOString();
    await this.saveTopics(topics);
    return topic;
  }

  // Which cadence slot is due now: today is a configured day, the configured
  // time has passed, and fewer than maxDailyRuns jobs ran today.
  dueSlot(config, state, now = this.now()) {
    const day = DAYS[now.getDay()];
    if (!config.days.includes(day)) return null;
    const [hours, minutes] = config.time.split(':').map(Number);
    if (now.getHours() * 60 + now.getMinutes() < hours * 60 + minutes) return null;
    const key = localDayKey(now);
    const runsToday = Number(state.runs?.[key] || 0);
    const perSlot = Math.max(1, Math.ceil(config.longPerWeek / Math.max(1, config.days.length)));
    if (runsToday >= Math.min(perSlot, config.maxDailyRuns)) return null;
    return key;
  }

  async refreshJobs() {
    const topics = await this.listTopics();
    let changed = false;
    for (const topic of topics.filter(item => item.status === 'generating' && item.jobId)) {
      const job = await this.getJob(topic.jobId);
      if (!job) continue;
      if (job.status === 'completed') {
        topic.status = 'done';
        topic.productionId = job.productionId || null;
      } else if (['failed', 'cancelled', 'interrupted'].includes(job.status)) {
        topic.status = 'failed';
        topic.error = job.error || job.status;
      } else {
        continue;
      }
      topic.updatedAt = this.now().toISOString();
      changed = true;
    }
    if (changed) await this.saveTopics(topics);
    return topics;
  }

  async tick() {
    if (this.ticking) return { skipped: 'busy' };
    this.ticking = true;
    try {
      const config = await this.getConfig();
      await this.refreshJobs();
      if (!config.enabled) return { skipped: 'disabled' };
      const state = await this.getState();
      state.lastTickAt = this.now().toISOString();
      const discoveryAge = state.lastDiscoveryAt ? this.now() - new Date(state.lastDiscoveryAt) : Infinity;
      const topics = await this.listTopics();
      const pending = topics.filter(topic => ['proposed', 'approved'].includes(topic.status)).length;
      if (discoveryAge > 20 * 3600000 || pending < 3) {
        await this.saveState(state);
        await this.discover().catch(error => this.logger.warn(`Autopilot discovery failed: ${error.message}`));
      }
      const fresh = await this.getState();
      fresh.lastTickAt = state.lastTickAt;
      if (!config.autoGenerateApproved) {
        await this.saveState(fresh);
        return { skipped: 'auto-generate off' };
      }
      const slot = this.dueSlot(config, fresh);
      if (!slot) {
        await this.saveState(fresh);
        return { skipped: 'no slot due' };
      }
      const queue = (await this.listTopics())
        .filter(topic => topic.status === 'approved' && topic.score >= (config.requireTopicApproval ? 0 : config.minScore))
        .sort((a, b) => b.score - a.score);
      if (!queue.length) {
        await this.saveState(fresh);
        return { skipped: 'no approved topics' };
      }
      try {
        const topic = await this.generateTopic(queue[0].id);
        fresh.runs = { ...(fresh.runs || {}), [slot]: Number(fresh.runs?.[slot] || 0) + 1 };
        fresh.lastError = null;
        const keys = Object.keys(fresh.runs).sort().slice(-30);
        fresh.runs = Object.fromEntries(keys.map(key => [key, fresh.runs[key]]));
        await this.saveState(fresh);
        this.logger.info(`Autopilot started "${topic.topic}" (job ${topic.jobId})`);
        return { started: topic };
      } catch (error) {
        fresh.lastError = error.message;
        await this.saveState(fresh);
        this.logger.warn(`Autopilot could not start a video: ${error.message}`);
        return { error: error.message };
      }
    } finally {
      this.ticking = false;
    }
  }

  async status() {
    const [config, state, topics] = await Promise.all([this.getConfig(), this.getState(), this.listTopics()]);
    return { config, state, topics, nextSlot: this.nextSlot(config) };
  }

  nextSlot(config, from = this.now()) {
    const [hours, minutes] = config.time.split(':').map(Number);
    for (let offset = 0; offset < 8; offset++) {
      const date = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset, hours, minutes);
      if (config.days.includes(DAYS[date.getDay()]) && date > from) return date.toISOString();
    }
    return null;
  }
}

module.exports = { AutopilotService, defaultConfig, spacePreset, sanitizeConfig, scoreCandidate, SPACE_EVERGREEN };
