const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const { Logger } = require('./logger');
const { createLimiter, limitedFetch, describeNetworkError } = require('./network');

// One shared queue for every stock/NASA request so bursts of per-beat searches
// don't trip connection resets or provider rate limits.
const STOCK_LIMITER = createLimiter(Math.max(1, Number(process.env.STOCK_MAX_CONCURRENCY) || 3));

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'about', 'your',
  'their', 'there', 'where', 'when', 'what', 'which', 'while', 'have', 'has',
  'will', 'would', 'could', 'should', 'been', 'being', 'more', 'most', 'some',
  'very', 'just', 'like', 'make', 'made', 'over', 'under', 'only', 'also',
  'scene', 'cinematic', 'shot', 'camera', 'movement', 'captions', 'screen', 'text',
  'explanatory', 'b-roll', 'roll', 'natural', 'motion', 'coherent', 'lighting', 'opening',
  // Script-title filler that drags searches toward unrelated stock photos
  'you', 'yours', 'our', 'are', 'was', 'were', 'can', 'did', 'does', 'how', 'why', 'who',
  'not', 'all', 'any', 'out', 'its', 'then', 'than', 'they', 'them', 'one', 'got', 'get',
  'happen', 'happens', 'happened', 'really', 'actually', 'ever', 'imagine', 'explained',
  'rode', 'ride', 'riding', 'went', 'goes', 'going', 'took', 'take', 'thing', 'things',
  'section', 'part', 'introduction', 'intro', 'conclusion', 'hook', 'relevant', 'visual',
  'clear', 'storytelling', 'supporting', 'video', 'topic', 'near', 'truth', 'secret',
  // Call-to-action words pull "subscribe button" / "thanks for watching" animations
  'subscribe', 'subscribed', 'subscribers', 'watch', 'watching', 'thanks', 'thank', 'comment',
  'comments', 'channel', 'notification', 'bell', 'click', 'button', 'welcome', 'everyone'
]);

// Stock results that are YouTube chrome/end-screen graphics rather than footage.
// They ended up as the first shot of a video (an outro at the hook).
const BLOCKED_STOCK_PATTERN = /\b(subscribe|subscription|thanks? for watching|thank you for watching|like button|end ?screen|outro|intro|green ?screen|chroma|youtube|you tube|bell icon|notification bell|logo|lower third|title card|countdown|watermark|social media icons?|click here)\b/i;

function isBlockedStockItem(item) {
  return BLOCKED_STOCK_PATTERN.test(String(item?.label || ''));
}

// Pexels page URLs end in a descriptive slug ("/video/subscribe-button-123/").
function slugText(url = '') {
  const match = String(url || '').match(/\/(?:photo|video)\/([^/?#]+)/i);
  return match ? match[1].replace(/-\d+$/, '').replace(/-/g, ' ') : '';
}

// Niche hints bias stock searches toward the channel's subject, so a space video
// about a "light-speed train" searches for spaceflight instead of bullet trains.
const NICHE_HINTS = [
  {
    niche: 'space',
    hint: 'space',
    pattern: /\b(space|planet\w*|star|stars|galax\w*|universe|cosm\w*|orbit\w*|astro\w*|nasa|mars|moon|lunar|solar|black hole|nebula\w*|asteroid\w*|comet\w*|light.?speed|light.?years?|interstellar|spacecraft|rocket\w*|telescope|exoplanet\w*|supernova\w*)\b/i
  },
  { niche: 'ocean', hint: 'ocean', pattern: /\b(ocean\w*|sea|deep sea|marine|underwater|reef\w*|whale\w*)\b/i },
  { niche: 'earth', hint: 'earth', pattern: /\b(volcan\w*|earthquake\w*|tectonic|climate|weather|glacier\w*)\b/i }
];

function detectVisualNiche(text = '') {
  const override = String(process.env.STOCK_QUERY_HINT || '').trim().toLowerCase();
  if (override) return { niche: override, hint: override };
  const value = String(text || '');
  return NICHE_HINTS.find(entry => entry.pattern.test(value)) || null;
}

function extractSearchQuery(prompt = '', fallback = 'technology workspace', maxWords = 4) {
  const words = String(prompt || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(word => word.length >= 3 && !STOP_WORDS.has(word));

  const unique = [...new Set(words)].slice(0, maxWords);
  return unique.join(' ') || fallback;
}

// Ordered search queries for one scene: niche-biased scene keywords, plain scene
// keywords, then topic-level keywords. The first query with results wins.
function buildSearchQueries(prompt = '', context = '') {
  const niche = detectVisualNiche(`${prompt} ${context}`);
  const scene = extractSearchQuery(prompt, '', niche ? 2 : 3);
  const topic = extractSearchQuery(context, '', 2);
  const queries = [];
  const add = value => {
    const query = String(value || '').trim().replace(/\s+/g, ' ');
    if (query && !queries.includes(query)) queries.push(query);
  };
  if (niche) {
    if (scene) add(scene.split(' ').includes(niche.hint) ? scene : `${scene} ${niche.hint}`);
    if (topic) add(topic.split(' ').includes(niche.hint) ? topic : `${topic} ${niche.hint}`);
  }
  add(scene);
  add(topic);
  if (niche) add(niche.hint);
  if (!queries.length) add('technology workspace');
  return { queries, niche: niche?.niche || null };
}

function isPortrait(item) {
  return Number(item?.height) > Number(item?.width) && Number(item?.width) > 0;
}

class StockBRollService {
  constructor(credentials = {}, options = {}) {
    const resolved = credentials?.credentials || credentials || {};
    this.pexelsApiKey = options.pexelsApiKey || resolved.pexels?.apiKey || process.env.PEXELS_API_KEY || null;
    this.pixabayApiKey = options.pixabayApiKey || resolved.pixabay?.apiKey || process.env.PIXABAY_API_KEY || null;
    // NASA Image and Video Library needs no key. 'auto' uses it for space topics.
    this.nasaMode = String(options.nasaImages ?? process.env.NASA_IMAGES ?? 'auto').toLowerCase();
    this.cacheDir = options.cacheDir || path.join(__dirname, '..', 'data', 'stock-cache');
    this.fetchImpl = limitedFetch(options.fetchImpl || globalThis.fetch, {
      limiter: options.fetchImpl ? createLimiter(3) : STOCK_LIMITER,
      retries: options.retries ?? 2,
      baseDelayMs: options.retryDelayMs ?? (options.fetchImpl ? 5 : 800)
    });
    this.logger = options.logger || new Logger('StockBRoll');
  }

  isAvailable() {
    return Boolean(this.pexelsApiKey || this.pixabayApiKey || this.nasaMode === 'true');
  }

  // Keyless NASA imagery can serve space-topic photos even with no stock key.
  isAvailableFor({ mediaType = 'video', text = '' } = {}) {
    if (this.isAvailable()) return true;
    return this.useNasaFor(detectVisualNiche(text)?.niche, mediaType);
  }

  configuredProviders() {
    const providers = [];
    if (this.nasaMode !== 'false') providers.push('nasa');
    if (this.pexelsApiKey) providers.push('pexels');
    if (this.pixabayApiKey) providers.push('pixabay');
    return providers;
  }

  useNasaFor(niche, mediaType) {
    if (mediaType !== 'photo' || this.nasaMode === 'false') return false;
    return this.nasaMode === 'true' || niche === 'space';
  }

  async searchNasa(query, { perPage = 4 } = {}) {
    const endpoint = `https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=image&page_size=${Math.max(4, perPage * 2)}`;
    const response = await this.fetchImpl(endpoint);
    if (!response.ok) throw new Error(`NASA image search failed (${response.status})`);
    const payload = await response.json();
    return (payload.collection?.items || []).map(item => {
      const data = item.data?.[0] || {};
      const preview = item.links?.find(link => /\.jpe?g$/i.test(link.href || ''))?.href;
      if (!data.nasa_id || !preview) return null;
      const base = preview.replace(/~[a-z]+\.jpe?g$/i, '');
      return {
        provider: 'nasa',
        mediaType: 'image',
        externalId: data.nasa_id,
        // Not every asset has every size; downloadAsset tries these in order.
        downloadUrls: [`${base}~large.jpg`, `${base}~medium.jpg`, `${base}~orig.jpg`, preview],
        downloadUrl: `${base}~large.jpg`,
        sourceUrl: `https://images.nasa.gov/details/${encodeURIComponent(data.nasa_id)}`,
        creator: data.secondary_creator || data.photographer || data.center || 'NASA',
        creatorUrl: 'https://images.nasa.gov',
        license: 'NASA media (generally not copyrighted; follow NASA media usage guidelines, no endorsement implied, check third-party credits)',
        title: data.title || null,
        label: `${data.title || ''} ${(data.keywords || []).join(' ')}`,
        width: null,
        height: null,
        duration: null
      };
    }).filter(Boolean).slice(0, perPage * 2);
  }

  async searchPexels(query, { mediaType = 'video', orientation = 'landscape', perPage = 3 } = {}) {
    if (!this.pexelsApiKey) return [];
    const endpoint = mediaType === 'photo'
      ? `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&orientation=${encodeURIComponent(orientation)}&per_page=${perPage}`
      : `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=${encodeURIComponent(orientation)}&per_page=${perPage}`;

    const response = await this.fetchImpl(endpoint, {
      headers: { Authorization: this.pexelsApiKey }
    });
    if (!response.ok) {
      throw new Error(`Pexels ${mediaType} search failed (${response.status})`);
    }
    const payload = await response.json();

    if (mediaType === 'photo') {
      return (payload.photos || []).map(photo => ({
        provider: 'pexels',
        mediaType: 'image',
        externalId: String(photo.id),
        downloadUrl: photo.src?.large2x || photo.src?.original || photo.src?.landscape,
        sourceUrl: photo.url,
        label: `${photo.alt || ''} ${slugText(photo.url)}`,
        creator: photo.photographer || 'Pexels contributor',
        creatorUrl: photo.photographer_url || 'https://www.pexels.com',
        license: 'Pexels License (free commercial use, no attribution required)',
        width: photo.width,
        height: photo.height,
        duration: null
      })).filter(item => item.downloadUrl);
    }

    return (payload.videos || []).map(video => {
      const files = (video.video_files || []).filter(file => file.file_type === 'video/mp4' && file.link);
      const preferred = files
        .sort((a, b) => Math.abs((a.width || 0) - 1280) - Math.abs((b.width || 0) - 1280))[0];
      if (!preferred) return null;
      return {
        provider: 'pexels',
        mediaType: 'video',
        externalId: String(video.id),
        downloadUrl: preferred.link,
        sourceUrl: video.url,
        label: slugText(video.url),
        creator: video.user?.name || 'Pexels contributor',
        creatorUrl: video.user?.url || 'https://www.pexels.com',
        license: 'Pexels License (free commercial use, no attribution required)',
        width: preferred.width || video.width,
        height: preferred.height || video.height,
        duration: Number(video.duration || 8)
      };
    }).filter(Boolean);
  }

  async searchPixabay(query, { mediaType = 'video', orientation = 'landscape', perPage = 3 } = {}) {
    if (!this.pixabayApiKey) return [];
    const pxOrientation = orientation === 'portrait' ? 'vertical' : 'horizontal';
    const endpoint = mediaType === 'photo'
      ? `https://pixabay.com/api/?key=${encodeURIComponent(this.pixabayApiKey)}&q=${encodeURIComponent(query)}&image_type=photo&orientation=${pxOrientation}&safesearch=true&per_page=${Math.max(3, perPage)}`
      : `https://pixabay.com/api/videos/?key=${encodeURIComponent(this.pixabayApiKey)}&q=${encodeURIComponent(query)}&safesearch=true&per_page=${Math.max(3, perPage)}`;

    const response = await this.fetchImpl(endpoint);
    if (!response.ok) {
      throw new Error(`Pixabay ${mediaType} search failed (${response.status})`);
    }
    const payload = await response.json();

    if (mediaType === 'photo') {
      return (payload.hits || []).map(hit => ({
        provider: 'pixabay',
        mediaType: 'image',
        externalId: String(hit.id),
        downloadUrl: hit.largeImageURL || hit.webformatURL,
        sourceUrl: hit.pageURL,
        label: `${hit.tags || ''} ${slugText(hit.pageURL)}`,
        creator: hit.user || 'Pixabay contributor',
        creatorUrl: hit.user ? `https://pixabay.com/users/${encodeURIComponent(hit.user)}-${hit.user_id || ''}/` : 'https://pixabay.com',
        license: 'Pixabay Content License (free commercial use)',
        width: hit.imageWidth,
        height: hit.imageHeight,
        duration: null
      })).filter(item => item.downloadUrl);
    }

    return (payload.hits || []).map(hit => {
      const candidate = hit.videos?.medium || hit.videos?.large || hit.videos?.small;
      if (!candidate?.url) return null;
      return {
        provider: 'pixabay',
        mediaType: 'video',
        externalId: String(hit.id),
        downloadUrl: candidate.url,
        sourceUrl: hit.pageURL,
        label: `${hit.tags || ''} ${slugText(hit.pageURL)}`,
        creator: hit.user || 'Pixabay contributor',
        creatorUrl: hit.user ? `https://pixabay.com/users/${encodeURIComponent(hit.user)}-${hit.user_id || ''}/` : 'https://pixabay.com',
        license: 'Pixabay Content License (free commercial use)',
        width: candidate.width,
        height: candidate.height,
        duration: Number(hit.duration || 8)
      };
    }).filter(Boolean);
  }

  async searchProviders(query, options, niche) {
    const providers = [];
    if (this.useNasaFor(niche, options.mediaType)) providers.push(['NASA', () => this.searchNasa(query, options)]);
    if (this.pexelsApiKey) providers.push(['Pexels', () => this.searchPexels(query, options)]);
    if (this.pixabayApiKey) providers.push(['Pixabay', () => this.searchPixabay(query, options)]);
    const combined = [];
    for (const [name, run] of providers) {
      try {
        let results = (await run()).filter(item => !isBlockedStockItem(item));
        // Pixabay videos have no orientation filter; a vertical phone clip
        // cropped into a 16:9 frame looks broken, so drop them for landscape.
        if (options.orientation === 'landscape') results = results.filter(item => !isPortrait(item));
        if (results.length && !options.allProviders) return results;
        combined.push(...results);
      } catch (error) {
        this.logger.warn(`${name} stock search failed: ${describeNetworkError(error)}`);
      }
    }
    return combined;
  }

  async search(prompt, options = {}) {
    const { queries, niche } = buildSearchQueries(prompt, options.context || '');
    for (const query of queries) {
      const results = await this.searchProviders(query, options, niche);
      if (results.length) return { query, results, niche };
    }
    return { query: queries[0], results: [], niche };
  }

  async downloadAsset(asset) {
    const urls = [...new Set([...(asset?.downloadUrls || []), asset?.downloadUrl].filter(Boolean))];
    if (!urls.length) throw new Error('Stock asset is missing a downloadUrl');
    await fs.mkdir(this.cacheDir, { recursive: true });
    const ext = asset.mediaType === 'video' ? '.mp4' : '.jpg';
    const hash = crypto.createHash('sha1').update(`${asset.provider}:${asset.externalId}:${urls[0]}`).digest('hex').slice(0, 14);
    const localPath = path.join(this.cacheDir, `${asset.provider}_${String(asset.externalId).replace(/[^\w.-]/g, '_')}_${hash}${ext}`);

    try {
      const stat = await fs.stat(localPath);
      if (stat.isFile() && stat.size > 512) {
        return { ...asset, localPath, cached: true };
      }
    } catch (_error) {
      // Cache miss; fetch below
    }

    let lastError = null;
    for (const url of urls) {
      try {
        const response = await this.fetchImpl(url);
        if (!response.ok) throw new Error(`Failed to download stock ${asset.mediaType} (${response.status})`);
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length < 512) throw new Error(`Downloaded stock ${asset.mediaType} was empty or truncated`);
        await fs.writeFile(localPath, buffer);
        return { ...asset, downloadUrl: url, localPath, cached: false };
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  async fetchForScenes(prompts = [], options = {}) {
    if (!this.isAvailableFor({ mediaType: options.mediaType, text: `${prompts.join(' ')} ${options.context || ''}` })) return [];
    const mediaType = options.mediaType || 'video';
    const orientation = options.orientation || 'landscape';
    const maxClips = Math.max(1, Number(options.maxClips || prompts.length || 4));
    const downloaded = [];
    const seenIds = options.seenIds || new Set();
    const scenePrompts = prompts.length === 1 && maxClips > 1 ? Array(maxClips).fill(prompts[0]) : prompts.slice(0, maxClips);

    for (const [promptIndex, prompt] of scenePrompts.entries()) {
      try {
        const { query, results } = await this.search(prompt, { mediaType, orientation, perPage: 8, context: options.context });
        // Never repeat an asset within a video; reuse only as a last resort so
        // a scene is not left with a placeholder.
        const lastChance = !downloaded.length && promptIndex === scenePrompts.length - 1;
        const picked = results.find(item => !seenIds.has(`${item.provider}:${item.externalId}`)) || (lastChance ? results[0] : null);
        if (!picked) continue;
        seenIds.add(`${picked.provider}:${picked.externalId}`);
        const saved = await this.downloadAsset(picked);
        const publisher = { pexels: 'Pexels', pixabay: 'Pixabay', nasa: 'NASA Image and Video Library' }[saved.provider] || saved.provider;
        downloaded.push({
          ...saved,
          query,
          provenanceSource: {
            title: `${saved.provider.toUpperCase()} stock ${saved.mediaType} by ${saved.creator}`,
            url: saved.sourceUrl,
            sourceType: 'asset_license',
            publisher,
            notes: `${saved.license}. Asset ID: ${saved.externalId}. Query: "${query}".`
          }
        });
      } catch (error) {
        this.logger.warn(`Skipping stock B-roll scene: ${error.message}`);
      }
    }

    return downloaded;
  }

  withProvenance(saved, query) {
    const publisher = { pexels: 'Pexels', pixabay: 'Pixabay', nasa: 'NASA Image and Video Library' }[saved.provider] || saved.provider;
    return {
      ...saved,
      query,
      provenanceSource: {
        title: `${saved.provider.toUpperCase()} stock ${saved.mediaType} by ${saved.creator}`,
        url: saved.sourceUrl,
        sourceType: 'asset_license',
        publisher,
        notes: `${saved.license}. Asset ID: ${saved.externalId}. Query: "${query}".`
      }
    };
  }

  // One unique asset per visual beat. Mixes clips and stills (clipRatio of
  // beats try video first), searches every configured provider, caches each
  // query's results, and never uses the same asset twice in one video.
  // Returns [{ beatIndex, asset }] in beat order; beats with nothing usable are omitted.
  async fetchUniqueForBeats(beats = [], options = {}) {
    const orientation = options.orientation || 'landscape';
    const clipRatio = Math.min(1, Math.max(0, Number(options.clipRatio ?? process.env.VISUAL_CLIP_RATIO ?? 0.35)));
    const hasVideoProvider = Boolean(this.pexelsApiKey || this.pixabayApiKey);
    const seenIds = options.seenIds || new Set();
    const cache = new Map();
    const picks = [];
    let clipCredit = 0;
    const niche = options.niche ?? detectVisualNiche(`${options.context || ''} ${beats.map(beat => beat.text).join(' ').slice(0, 4000)}`)?.niche ?? null;

    const candidates = async (query, mediaType) => {
      const key = `${mediaType}:${query}`;
      if (!cache.has(key)) {
        cache.set(key, this.searchProviders(query, { mediaType, orientation, perPage: 12, allProviders: true }, niche).catch(() => []));
      }
      return cache.get(key);
    };

    for (const beat of beats) {
      clipCredit += clipRatio;
      const wantClip = hasVideoProvider && clipCredit >= 1;
      const order = wantClip ? ['video', 'photo'] : ['photo', 'video'];
      const queries = [...new Set([beat.query, ...(beat.queries || [])].filter(Boolean))].slice(0, 3);
      let picked = null;
      let pickedQuery = null;
      for (const mediaType of order) {
        if (mediaType === 'video' && !hasVideoProvider) continue;
        for (const query of queries) {
          const results = await candidates(query, mediaType);
          picked = results.find(item => !seenIds.has(`${item.provider}:${item.externalId}`));
          if (picked) { pickedQuery = query; break; }
        }
        if (picked) break;
      }
      if (!picked) continue;
      if (picked.mediaType === 'video') clipCredit -= 1;
      seenIds.add(`${picked.provider}:${picked.externalId}`);
      try {
        const saved = await this.downloadAsset(picked);
        picks.push({ beatIndex: beat.index, asset: this.withProvenance(saved, pickedQuery) });
      } catch (error) {
        this.logger.warn(`Skipping stock asset for beat ${beat.index + 1}: ${error.message}`);
      }
    }
    return picks;
  }
}

module.exports = { StockBRollService, extractSearchQuery, buildSearchQueries, detectVisualNiche, isBlockedStockItem };
