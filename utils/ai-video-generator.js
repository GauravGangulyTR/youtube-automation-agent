const OpenAI = require('openai');
const Replicate = require('replicate');
const fs = require('fs').promises;
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const axios = require('axios');
const sharp = require('sharp');
const { Logger } = require('./logger');
const { runFFmpeg, getMediaDuration, checkFFmpeg, ffmpegInstallHint, renderTimeoutMs, hasAudioStream } = require('./ffmpeg');
const { MediaGenerationService } = require('./media-generation-service');
const { StockBRollService } = require('./stock-broll-service');
const { buildBurnFilter } = require('./kinetic-captions-service');
const { normalizeForTTS } = require('./tts-text-normalizer');
const { buildVisualBeats, refineBeatQueries } = require('./visual-beats');

const execFileAsync = promisify(execFile);
const DEFAULT_OPENAI_IMAGE_MODEL = 'gpt-image-2.6-flare';

// Shared by every generator instance so one "no quota" answer stops all later
// Gemini image calls for this process (free keys get 429 limit: 0 every time).
const geminiImageQuota = { exhaustedReason: null };

function escapeXml(value) {
  return String(value || '').replace(/[<>&'"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[char]));
}

function wrapWords(text, maxChars, maxLines) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (current && (current.length + 1 + word.length) > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1].replace(/[\s,.;:!?]+$/, '')}…`;
  return kept;
}

// SVG text rendered by sharp (librsvg); the font stack falls back to whatever
// bold sans-serif the OS has, so no font files need to ship with the app.
const OVERLAY_FONT = "Impact, 'Arial Black', 'Segoe UI Black', 'DejaVu Sans', Arial, sans-serif";

function buildTextOverlaySvg({ width, height, heading = '', body = '', align = 'center' }) {
  let headingSize = Math.round(height * 0.075);
  let headingLines = wrapWords(heading, 34, 3);
  if (align === 'thumbnail') {
    // Widen the wrap until the whole title fits in 3 lines, shrinking the font to match.
    const upper = String(heading).toUpperCase();
    let maxChars = 14;
    while (maxChars < 28 && wrapWords(upper, maxChars, 99).length > 3) maxChars += 2;
    headingLines = wrapWords(upper, maxChars, 3);
    const longest = Math.max(...headingLines.map(line => line.length), 1);
    headingSize = Math.round(Math.min(height * 0.16, (width * 0.9) / (longest * 0.52)));
  }
  const bodySize = Math.round(height * 0.04);
  const bodyLines = wrapWords(body, 60, 2);
  const lineGap = 1.12;
  const blockHeight = headingLines.length * headingSize * lineGap + (bodyLines.length ? bodySize * 0.6 + bodyLines.length * bodySize * 1.3 : 0);
  const anchorX = align === 'thumbnail' ? Math.round(width * 0.05) : Math.round(width / 2);
  const anchor = align === 'thumbnail' ? 'start' : 'middle';
  let y = align === 'thumbnail' ? Math.round((height - blockHeight) / 2 + headingSize) : Math.round((height - blockHeight) / 2 + headingSize * 0.9);
  const texts = [];
  headingLines.forEach((line, index) => {
    const fill = align === 'thumbnail' && index === headingLines.length - 1 && headingLines.length > 1 ? '#FFD600' : '#FFFFFF';
    texts.push(`<text x="${anchorX}" y="${y}" text-anchor="${anchor}" font-family="${OVERLAY_FONT}" font-weight="900" font-size="${headingSize}" fill="${fill}" stroke="#000000" stroke-width="${Math.max(2, Math.round(headingSize / 14))}" paint-order="stroke">${escapeXml(line)}</text>`);
    y += Math.round(headingSize * lineGap);
  });
  if (bodyLines.length) y += Math.round(bodySize * 0.6);
  bodyLines.forEach(line => {
    texts.push(`<text x="${anchorX}" y="${y}" text-anchor="${anchor}" font-family="${OVERLAY_FONT}" font-size="${bodySize}" fill="#F1F5F9" stroke="#000000" stroke-width="2" paint-order="stroke">${escapeXml(line)}</text>`);
    y += Math.round(bodySize * 1.3);
  });
  const scrim = align === 'thumbnail'
    ? '<linearGradient id="s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity="0.75"/><stop offset="0.7" stop-color="#000" stop-opacity="0.15"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>'
    : '<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.25"/><stop offset="1" stop-color="#000" stop-opacity="0.65"/></linearGradient>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs>${scrim}</defs><rect width="100%" height="100%" fill="url(#s)"/>${texts.join('')}</svg>`;
}

const THUMB_STOPWORDS = new Set('a an the of to in on for and or but is are was were be you your we our it its this that what if how why when who which with from at by into than then just really ever'.split(' '));

// Short, punchy thumbnail text when the script did not supply one: the most
// concrete 2-3 words of the title, upper-cased, keeping a question mark.
function deriveThumbnailText(title = '') {
  const clean = String(title).replace(/[“”"']/g, '').trim();
  const words = clean.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean);
  const strong = words.filter(word => !THUMB_STOPWORDS.has(word.toLowerCase()));
  const picked = (strong.length ? strong : words).slice(-3).join(' ');
  return `${picked.toUpperCase()}${/\?\s*$/.test(clean) ? '?' : ''}`.trim() || 'WAIT… WHAT?';
}

const THUMBNAIL_STYLES = ['impact', 'arrow', 'banner'];

// Curiosity-style overlay: huge 2-4 word text with a dark scrim plus a red/yellow
// accent (circle + arrow, or a red banner) pointing at the subject on the right.
function buildCuriosityOverlaySvg({ width = 1280, height = 720, text = '', style = 'impact' }) {
  const upper = String(text).toUpperCase().trim();
  const lines = wrapWords(upper, upper.length <= 12 ? 12 : 11, 2);
  const longest = Math.max(...lines.map(line => line.length), 1);
  const size = Math.round(Math.min(height * (lines.length > 1 ? 0.24 : 0.3), (width * 0.6) / (longest * 0.5)));
  const stroke = Math.max(4, Math.round(size / 10));
  const x = Math.round(width * 0.045);
  let y = Math.round(height / 2 - ((lines.length - 1) * size * 1.02) / 2 + size * 0.35);
  const parts = [];
  if (style === 'banner') {
    const bannerH = Math.round(lines.length * size * 1.08 + size * 0.35);
    const bannerY = Math.round(height / 2 - bannerH / 2);
    const bannerW = Math.round(Math.min(width * 0.62, longest * size * 0.6 + x * 2));
    parts.push(`<rect x="0" y="${bannerY}" width="${bannerW}" height="${bannerH}" fill="#E50914" transform="skewX(-6)"/>`);
  }
  lines.forEach((line, index) => {
    const fill = style === 'banner' ? '#FFFFFF' : (index === lines.length - 1 ? '#FFD600' : '#FFFFFF');
    parts.push(`<text x="${x}" y="${y}" font-family="${OVERLAY_FONT}" font-weight="900" font-size="${size}" fill="${fill}" stroke="#000000" stroke-width="${stroke}" paint-order="stroke">${escapeXml(line)}</text>`);
    y += Math.round(size * 1.02);
  });
  if (style === 'arrow') {
    const cx = Math.round(width * 0.78);
    const cy = Math.round(height * 0.5);
    const r = Math.round(height * 0.22);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#FF1E1E" stroke-width="${Math.round(height * 0.018)}"/>`);
    const sx = Math.round(width * 0.58);
    const sy = Math.round(height * 0.82);
    const ex = cx - Math.round(r * 0.85);
    const ey = cy + Math.round(r * 0.55);
    parts.push(`<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="#FF1E1E" stroke-width="${Math.round(height * 0.03)}" stroke-linecap="round"/>`);
    const angle = Math.atan2(ey - sy, ex - sx);
    const head = height * 0.07;
    const p1 = `${ex},${ey}`;
    const p2 = `${Math.round(ex - head * Math.cos(angle - 0.5))},${Math.round(ey - head * Math.sin(angle - 0.5))}`;
    const p3 = `${Math.round(ex - head * Math.cos(angle + 0.5))},${Math.round(ey - head * Math.sin(angle + 0.5))}`;
    parts.push(`<polygon points="${p1} ${p2} ${p3}" fill="#FF1E1E"/>`);
  }
  const scrim = '<linearGradient id="s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity="0.8"/><stop offset="0.55" stop-color="#000" stop-opacity="0.25"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs>${scrim}</defs><rect width="100%" height="100%" fill="url(#s)"/>${parts.join('')}</svg>`;
}

function isNoQuotaError(error) {
  const raw = `${error?.status || ''} ${error?.code || ''} ${error?.message || error || ''}`;
  return /limit:\s*0\b/i.test(raw)
    || (/\b429\b|RESOURCE_EXHAUSTED/i.test(raw) && /free.?tier/i.test(raw));
}

// Turns an image provider SDK error into one readable line that leads with the
// fix when the cause is recognisable. @google/genai puts the raw JSON error
// body in error.message, which is unreadable on a console.
function describeImageProviderError(provider, model, error) {
  const raw = String(error?.message || error || 'Unknown error');
  let status = Number(error?.status) || null;
  let code = String(error?.code || '');
  let detail = raw;
  try {
    const body = JSON.parse(raw.slice(raw.indexOf('{')));
    if (body?.error) {
      status = status || Number(body.error.code) || null;
      code = body.error.status || code;
      detail = body.error.message || raw;
    }
  } catch (_error) { /* not a JSON error body */ }

  const text = `${code} ${detail}`;
  let fix = null;
  if (provider === 'Gemini') {
    if (/limit:\s*0\b/i.test(text) || (status === 429 && /free.?tier/i.test(text))) {
      fix = `this key has no quota for ${model}. Gemini image models are not on the free tier: turn on billing for the Google Cloud project that owns this API key (AI Studio → API keys → Set up billing). A paid account does not help if the key belongs to a different project.`;
    } else if (status === 429 || /RESOURCE_EXHAUSTED/i.test(code)) {
      fix = 'Gemini rate-limited this key. Wait a minute and retry, or raise the project quota.';
    } else if (/API key not valid|API key expired|API_KEY_INVALID/i.test(text)) {
      fix = 'the Gemini API key was rejected. Create a new key in Google AI Studio and save it in Settings.';
    } else if (/location is not supported|user location/i.test(text)) {
      fix = 'Gemini image generation is not available in your region for this key.';
    } else if (status === 404 || /NOT_FOUND|not supported for generateContent/i.test(text)) {
      fix = `${model} is not available to this key. Set GEMINI_IMAGE_MODEL to an image model your key can use (for example gemini-3.1-flash-image).`;
    } else if (status === 403 || /PERMISSION_DENIED|SERVICE_DISABLED/i.test(text)) {
      fix = "this key's Google Cloud project cannot call the Gemini API. Enable the Generative Language API for that project, or create the key in Google AI Studio.";
    }
  } else if (provider === 'OpenAI') {
    if (status === 401 || /invalid_api_key|Incorrect API key/i.test(text)) {
      fix = 'the OpenAI API key was rejected. Check the key in Settings.';
    } else if (/insufficient_quota|billing/i.test(text)) {
      fix = 'the OpenAI account has no remaining credit. Add billing at platform.openai.com.';
    } else if (status === 403 && /verif/i.test(text)) {
      fix = `${model} requires a verified OpenAI organization (platform.openai.com → Settings → Organization → Verify).`;
    } else if (status === 429) {
      fix = 'OpenAI rate-limited this key. Wait a minute and retry.';
    }
  }

  const label = [status, code && code !== String(status) ? code : null].filter(Boolean).join(' ');
  const summary = `${provider} image generation (${model}) failed${label ? ` [${label}]` : ''}.`;
  const shortDetail = detail.replace(/\s+/g, ' ').trim().slice(0, 220);
  return fix ? `${summary} Fix: ${fix} Details: ${shortDetail}` : `${summary} ${shortDetail}`;
}

class AIVideoGenerator {
  constructor(credentials, options = {}) {
    this.logger = new Logger('AIVideoGenerator');
    const resolvedCredentials = credentials?.credentials || credentials || {};
    this.db = options.db || null;
    this.getMediaDuration = options.getMediaDuration || getMediaDuration;
    this.lastVideoResult = null;
    this.lastNarrationResult = null;
    
    // Initialize AI services with graceful fallback
    const openaiKey = resolvedCredentials.openai?.apiKey || process.env.OPENAI_API_KEY;
    const replicateKey = resolvedCredentials.replicate?.apiKey || process.env.REPLICATE_API_TOKEN || process.env.REPLICATE_API_KEY;
    
    if (openaiKey) {
      this.openai = new OpenAI({ apiKey: openaiKey });
      this.logger.info('OpenAI service initialized');
    } else {
      this.logger.warn('OpenAI API key not found - AI features will be simulated');
    }
    
    if (replicateKey) {
      this.replicate = new Replicate({ auth: replicateKey });
      this.logger.info('Replicate service initialized');
    } else {
      this.logger.warn('Replicate API key not found - advanced video generation unavailable');
    }

    // Gemini media generation (images + native TTS) — free-tier alternative to OpenAI
    const geminiKey = resolvedCredentials.gemini?.apiKey || process.env.GEMINI_API_KEY;
    if (geminiKey) {
      try {
        const { GoogleGenAI } = require('@google/genai');
        this.gemini = new GoogleGenAI({ apiKey: geminiKey });
        this.logger.info('Gemini media service initialized (images + TTS)');
      } catch (error) {
        this.logger.warn('Failed to initialize Gemini media service:', error.message);
      }
    }
    
    // ElevenLabs configuration
    this.elevenLabsApiKey = resolvedCredentials.elevenLabs?.apiKey || process.env.ELEVENLABS_API_KEY;
    this.elevenLabsVoiceId = resolvedCredentials.elevenLabs?.voiceId || process.env.ELEVENLABS_VOICE_ID;
    this.elevenLabsModel = process.env.ELEVENLABS_TTS_MODEL || 'eleven_v4';
    
    // Azure Speech configuration
    this.azureSpeechKey = resolvedCredentials.azure?.speechKey || process.env.AZURE_SPEECH_KEY;
    this.azureSpeechRegion = resolvedCredentials.azure?.speechRegion || process.env.AZURE_SPEECH_REGION;

    // Local / zero-key TTS configuration (Kokoro / OpenedAI Speech / Edge-TTS / Piper)
    this.localTtsUrl = resolvedCredentials.localTts?.baseURL || process.env.KOKORO_TTS_URL || process.env.LOCAL_TTS_URL || null;
    this.localTtsVoice = resolvedCredentials.localTts?.voice || process.env.LOCAL_TTS_VOICE || process.env.KOKORO_TTS_VOICE || 'af_heart';
    // A reference-audio voice (my_voice.wav) means a voice-cloning server such as
    // Chatterbox, so do not label it "kokoro" in logs and production evidence.
    this.localTtsModel = resolvedCredentials.localTts?.model || process.env.LOCAL_TTS_MODEL
      || (/\.(wav|mp3|flac|ogg|m4a)$/i.test(this.localTtsVoice) || process.env.LOCAL_TTS_VOICE_FILE ? 'chatterbox' : 'kokoro');
    this.edgeTtsVoice = resolvedCredentials.edgeTts?.voice || process.env.EDGE_TTS_VOICE || null;
    this.piperModelPath = resolvedCredentials.piper?.modelPath || process.env.PIPER_MODEL_PATH || null;

    // Free stock B-roll (Pexels / Pixabay) and background music defaults
    this.stockBRoll = options.stockBRoll || new StockBRollService(resolvedCredentials, { logger: this.logger });
    this.lastStockAssets = [];

    this.mediaGeneration = options.mediaGeneration || (this.db
      ? new MediaGenerationService(this.db, resolvedCredentials, { logger: this.logger })
      : null);
  }

  async generateTTSAudio(rawText, outputPath) {
    this.logger.info('Generating TTS audio...');
    this.lastNarrationResult = null;
    // Spoken form only ("Dec. 16" -> "December sixteenth"); captions keep the script text.
    const text = /^(0|false|off|no)$/i.test(String(process.env.TTS_NORMALIZE ?? 'true').trim())
      ? String(rawText || '')
      : normalizeForTTS(rawText);
    let provider = 'simulation';
    let model = null;
    const preferLocal = String(process.env.TTS_PROVIDER || '').toLowerCase() === 'local';

    try {
      let generatedPath;
      if (preferLocal && this.localTtsUrl) {
        provider = 'local_tts';
        model = this.localTtsModel;
        generatedPath = await this.generateLocalOpenAITTS(text, outputPath);
      } else if (this.elevenLabsApiKey && this.elevenLabsVoiceId) {
        provider = 'elevenlabs';
        model = this.elevenLabsModel;
        generatedPath = await this.generateElevenLabsTTS(text, outputPath);
      } else if (this.openai) {
        provider = 'openai';
        model = 'gpt-4o-mini-tts';
        generatedPath = await this.generateOpenAITTS(text, outputPath);
      } else if (this.gemini) {
        provider = 'gemini';
        model = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts';
        generatedPath = await this.generateGeminiTTS(text, outputPath);
      } else if (this.localTtsUrl) {
        provider = 'local_tts';
        model = this.localTtsModel;
        generatedPath = await this.generateLocalOpenAITTS(text, outputPath);
      } else if (this.edgeTtsVoice) {
        provider = 'edge_tts';
        model = this.edgeTtsVoice;
        generatedPath = await this.generateEdgeTTS(text, outputPath);
      } else if (this.piperModelPath) {
        provider = 'piper';
        model = path.basename(this.piperModelPath);
        generatedPath = await this.generatePiperTTS(text, outputPath);
      } else {
        generatedPath = await this.simulateTTSGeneration(text, outputPath);
      }

      const usable = await this.isUsableAudioFile(generatedPath);
      const localFree = ['local_tts', 'edge_tts', 'piper', 'simulation'].includes(provider);
      this.lastNarrationResult = {
        status: usable ? 'ready' : 'unavailable',
        path: generatedPath,
        provider,
        model,
        externalTaskId: null,
        generatedAt: new Date().toISOString(),
        simulated: !usable,
        cost: {
          provider,
          amount: localFree ? 0 : null,
          currency: localFree ? 'USD' : null,
          invoiceRequired: !localFree
        }
      };
      return generatedPath;
    } catch (error) {
      this.lastNarrationResult = {
        status: 'failed', path: null, provider, model, externalTaskId: null,
        generatedAt: new Date().toISOString(), simulated: false, error: error.message,
        cost: { provider, amount: null, currency: null, invoiceRequired: !['local_tts', 'edge_tts', 'piper', 'simulation'].includes(provider) }
      };
      this.logger.error('TTS generation failed:', error);
      throw error;
    }
  }

  localTtsEndpoints() {
    const base = String(this.localTtsUrl || '').replace(/\/+$/, '');
    const speech = /\/audio\/speech$/i.test(base)
      ? base
      : /\/v1$/i.test(base)
        ? `${base}/audio/speech`
        : `${base}/v1/audio/speech`;
    const root = speech.replace(/\/v1\/audio\/speech$/i, '').replace(/\/audio\/speech$/i, '');
    return { speech, root };
  }

  // Chatterbox-TTS-Server clones a voice from a file in its reference_audio/
  // folder. LOCAL_TTS_VOICE_FILE uploads that sample once and uses its name.
  async ensureLocalTtsVoice() {
    const voiceFile = process.env.LOCAL_TTS_VOICE_FILE;
    if (!voiceFile) return this.localTtsVoice;
    if (this.localTtsVoiceUploaded) return this.localTtsVoiceUploaded;
    const fileName = path.basename(voiceFile);
    try {
      const FormData = require('form-data');
      const form = new FormData();
      form.append('files', await fs.readFile(voiceFile), { filename: fileName });
      await axios.post(`${this.localTtsEndpoints().root}/upload_reference`, form, {
        headers: form.getHeaders(),
        timeout: 60000,
        maxBodyLength: 50 * 1024 * 1024
      });
      this.logger.info(`Uploaded reference voice ${fileName} to the local TTS server`);
    } catch (error) {
      this.logger.warn(`Could not upload LOCAL_TTS_VOICE_FILE (${error.message}); assuming ${fileName} is already on the server`);
    }
    this.localTtsVoiceUploaded = fileName;
    return fileName;
  }

  splitTextForTTS(text, maxChars) {
    const clean = String(text || '').trim();
    if (!maxChars || clean.length <= maxChars) return clean ? [clean] : [];
    const sentences = clean.match(/[^.!?\n]+(?:[.!?]+["')\]]*|\n+|$)/g) || [clean];
    const chunks = [];
    let current = '';
    for (const raw of sentences) {
      let sentence = raw.trim();
      if (!sentence) continue;
      while (sentence.length > maxChars) {
        const cut = sentence.lastIndexOf(' ', maxChars) > maxChars / 2 ? sentence.lastIndexOf(' ', maxChars) : maxChars;
        if (current) { chunks.push(current); current = ''; }
        chunks.push(sentence.slice(0, cut).trim());
        sentence = sentence.slice(cut).trim();
      }
      if (current && current.length + 1 + sentence.length > maxChars) {
        chunks.push(current);
        current = sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }
    if (current) chunks.push(current);
    return chunks;
  }

  buildLocalTtsPayload(input, voice) {
    const payload = { model: this.localTtsModel, voice, input, response_format: 'mp3' };
    const speed = Number.parseFloat(process.env.LOCAL_TTS_SPEED);
    const seed = Number.parseInt(process.env.LOCAL_TTS_SEED, 10);
    // Fast narration is hard to follow (especially in Shorts): never exceed TTS_MAX_SPEED.
    const maxSpeed = Number.parseFloat(process.env.TTS_MAX_SPEED);
    const cap = Number.isFinite(maxSpeed) && maxSpeed > 0 ? maxSpeed : 1.05;
    if (Number.isFinite(speed) && speed > 0) payload.speed = Math.min(speed, cap);
    if (Number.isFinite(seed)) payload.seed = seed;
    if (process.env.LOCAL_TTS_LANGUAGE) payload.language = process.env.LOCAL_TTS_LANGUAGE;
    return payload;
  }

  async generateLocalOpenAITTS(text, outputPath) {
    const { speech: endpoint } = this.localTtsEndpoints();
    const voice = await this.ensureLocalTtsVoice();
    const chunkChars = Number.parseInt(process.env.LOCAL_TTS_CHUNK_CHARS || '1500', 10);
    const chunks = this.splitTextForTTS(text, Number.isFinite(chunkChars) && chunkChars > 0 ? chunkChars : 0);
    if (!chunks.length) throw new Error('No narration text to synthesize');
    const timeout = Number.parseInt(process.env.LOCAL_TTS_TIMEOUT_MS || '600000', 10) || 600000;
    const buffers = [];
    const started = Date.now();
    const seconds = since => ((Date.now() - since) / 1000).toFixed(1);
    this.logger.info(`Local TTS (${this.localTtsModel}, voice ${voice}): ${chunks.length} chunk(s), ${text.length} characters`);
    for (const [index, chunk] of chunks.entries()) {
      const chunkStarted = Date.now();
      if (chunks.length > 1) this.logger.info(`Local TTS chunk ${index + 1}/${chunks.length} started (${chunk.length} chars, ${seconds(started)}s elapsed)`);
      const response = await axios({
        method: 'POST',
        url: endpoint,
        data: this.buildLocalTtsPayload(chunk, voice),
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.LOCAL_TTS_API_KEY ? { Authorization: `Bearer ${process.env.LOCAL_TTS_API_KEY}` } : {})
        },
        responseType: 'arraybuffer',
        timeout
      });
      const buffer = Buffer.from(response.data);
      if (!buffer.length) {
        throw new Error('Local TTS endpoint returned empty audio');
      }
      buffers.push(buffer);
      if (chunks.length > 1) this.logger.info(`Local TTS chunk ${index + 1}/${chunks.length} done in ${seconds(chunkStarted)}s`);
    }
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    if (buffers.length === 1) {
      await fs.writeFile(outputPath, buffers[0]);
    } else {
      await this.joinAudioChunks(buffers, outputPath);
    }
    this.logger.info(`Local TTS generation complete (${this.localTtsModel}, voice ${voice}) in ${seconds(started)}s`);
    return outputPath;
  }

  async joinAudioChunks(buffers, outputPath) {
    const partsDir = `${outputPath}.parts`;
    await fs.mkdir(partsDir, { recursive: true });
    try {
      const files = [];
      for (const [index, buffer] of buffers.entries()) {
        const file = path.join(partsDir, `part-${String(index).padStart(3, '0')}.mp3`);
        await fs.writeFile(file, buffer);
        files.push(file);
      }
      const listFile = path.join(partsDir, 'list.txt');
      await fs.writeFile(listFile, files.map(file => `file '${file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
      try {
        await runFFmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c:a', 'libmp3lame', '-b:a', '192k', outputPath]);
      } catch (error) {
        // MP3 frames can be concatenated byte-wise; good enough without FFmpeg.
        this.logger.warn(`FFmpeg concat failed (${error.message}); joining MP3 chunks directly`);
        await fs.writeFile(outputPath, Buffer.concat(buffers));
      }
    } finally {
      await fs.rm(partsDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async generateEdgeTTS(text, outputPath) {
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    const voice = this.edgeTtsVoice || 'en-US-AndrewNeural';
    await execFileAsync('edge-tts', ['--voice', voice, '--text', text, '--write-media', outputPath], {
      timeout: 120000
    });
    this.logger.info(`Edge-TTS generation complete (${voice})`);
    return outputPath;
  }

  async generatePiperTTS(text, outputPath) {
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    const wavPath = outputPath.replace(/\.[^.]+$/, '.wav');
    await new Promise((resolve, reject) => {
      const child = execFile('piper', ['--model', this.piperModelPath, '--output_file', wavPath], { timeout: 120000 }, error => {
        if (error) reject(error);
        else resolve();
      });
      child.stdin.write(String(text || ''));
      child.stdin.end();
    });
    if (wavPath !== outputPath) {
      await runFFmpeg(['-y', '-i', wavPath, '-c:a', 'libmp3lame', '-b:a', '192k', outputPath]);
      await fs.unlink(wavPath).catch(() => {});
    }
    this.logger.info('Piper local TTS generation complete');
    return outputPath;
  }

  async generateElevenLabsTTS(text, outputPath) {
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${this.elevenLabsVoiceId}`;
    
    const data = {
      text: text,
      model_id: this.elevenLabsModel,
      voice_settings: {
        stability: 0.5,
        similarity_boost: 0.8,
        style: 0.0,
        use_speaker_boost: true
      }
    };

    const response = await axios({
      method: 'POST',
      url: url,
      data: data,
      headers: {
        'Accept': 'audio/mpeg',
        'Content-Type': 'application/json',
        'xi-api-key': this.elevenLabsApiKey
      },
      responseType: 'stream'
    });

    const writer = require('fs').createWriteStream(outputPath);
    response.data.pipe(writer);

    return new Promise((resolve, reject) => {
      writer.on('finish', () => {
        this.logger.info('ElevenLabs TTS generation complete');
        resolve(outputPath);
      });
      writer.on('error', reject);
    });
  }

  async generateOpenAITTS(text, outputPath) {
    const response = await this.openai.audio.speech.create({
      model: "gpt-4o-mini-tts",
      voice: "coral",
      input: text,
      speed: 1.0
    });

    const buffer = Buffer.from(await response.arrayBuffer());
    await fs.writeFile(outputPath, buffer);

    this.logger.info('OpenAI TTS generation complete');
    return outputPath;
  }

  async generateGeminiTTS(text, outputPath) {
    const model = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts';
    const voiceName = process.env.GEMINI_TTS_VOICE || 'Kore';

    const response = await this.gemini.models.generateContent({
      model,
      contents: [{ parts: [{ text }] }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName }
          }
        }
      }
    });

    const audioData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!audioData) {
      throw new Error('Gemini TTS returned no audio data');
    }

    // Gemini returns raw PCM (24kHz, mono, 16-bit); encode to the requested container via FFmpeg
    const pcmPath = outputPath + '.pcm';
    await fs.writeFile(pcmPath, Buffer.from(audioData, 'base64'));
    await runFFmpeg(['-y', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', pcmPath, outputPath]);
    await fs.unlink(pcmPath).catch(() => {});

    this.logger.info('Gemini TTS generation complete');
    return outputPath;
  }

  // True when some AI image provider may still work this session. A Gemini key
  // that answered "no quota" (free tier) is not retried until restart.
  hasImageProvider() {
    return Boolean(this.openai || (this.gemini && !geminiImageQuota.exhaustedReason));
  }

  async generateVisualAssets(prompt, style = "ethereal", count = 1, options = {}) {
    this.logger.info(`Generating ${count} visual assets with style: ${style}`);

    try {
      const preferStock = String(process.env.VISUAL_SOURCE || '').toLowerCase() === 'stock';
      if (preferStock || !this.hasImageProvider()) {
        const stockPaths = await this.tryStockPhotos(prompt, count, options.context);
        if (stockPaths) return stockPaths;
        return await this.simulateVisualAssets(prompt, style, count);
      }

      const enhancedPrompt = this.enhanceVisualPrompt(prompt, style);
      const localPaths = [];

      for (let i = 0; i < count; i++) {
        const imagePath = path.join(__dirname, '..', 'data', 'assets', `visual_${Date.now()}_${i}.png`);
        await this.generateImage(enhancedPrompt, imagePath);
        localPaths.push(imagePath);
      }

      this.logger.info(`Generated ${localPaths.length} visual assets`);
      return localPaths;
    } catch (error) {
      this.logger.error(`Visual asset generation failed: ${error.message}`);
      // Free-tier Gemini keys cannot generate images; real stock footage beats placeholders.
      const stockPaths = await this.tryStockPhotos(prompt, count, options.context).catch(() => null);
      if (stockPaths) return stockPaths;
      return await this.simulateVisualAssets(prompt, style, count);
    }
  }

  async tryStockPhotos(prompt, count, context = '') {
    if (!this.stockBRoll || process.env.STOCK_BROLL_ENABLED === 'false') return null;
    if (this.stockBRoll.isAvailableFor && !this.stockBRoll.isAvailableFor({ mediaType: 'photo', text: `${prompt} ${context || ''}` })) return null;
    if (!this.stockBRoll.isAvailableFor && !this.stockBRoll.isAvailable?.()) return null;
    this.stockSeenIds = this.stockSeenIds || new Set();
    const stockPhotos = await this.stockBRoll.fetchForScenes([prompt], {
      mediaType: 'photo',
      orientation: 'landscape',
      maxClips: count,
      context,
      seenIds: this.stockSeenIds
    });
    if (!stockPhotos.length) return null;
    this.lastStockAssets.push(...stockPhotos);
    return stockPhotos.map(item => item.localPath);
  }

  async generateImage(prompt, imagePath) {
    await fs.mkdir(path.dirname(imagePath), { recursive: true });

    const providers = [];
    if (this.openai) {
      providers.push({ name: 'OpenAI', model: this.openaiImageModel(), run: () => this.generateOpenAIImage(prompt, imagePath) });
    }
    if (this.gemini && !geminiImageQuota.exhaustedReason) {
      providers.push({ name: 'Gemini', model: this.geminiImageModel(), run: () => this.generateGeminiImage(prompt, imagePath) });
    }
    if (!providers.length) {
      throw new Error(geminiImageQuota.exhaustedReason || 'No image generation provider configured');
    }

    // Try every configured provider before giving up, so a broken OpenAI key
    // does not hide a working Gemini key (or the reverse).
    const failures = [];
    for (const [index, provider] of providers.entries()) {
      try {
        return await provider.run();
      } catch (error) {
        const description = describeImageProviderError(provider.name, provider.model, error);
        failures.push(description);
        if (provider.name === 'Gemini' && isNoQuotaError(error)) {
          geminiImageQuota.exhaustedReason = `Gemini image generation skipped for this session: ${description}`;
          this.logger.warn('This Gemini key has no image quota (free tier). Skipping Gemini image calls until restart; using stock photos instead.');
        }
        if (index < providers.length - 1) {
          this.logger.warn(`${description} Trying ${providers[index + 1].name} instead.`);
        }
      }
    }

    const error = new Error(failures.join(' | '));
    error.providerFailures = failures;
    throw error;
  }

  openaiImageModel() {
    return process.env.OPENAI_IMAGE_MODEL || DEFAULT_OPENAI_IMAGE_MODEL;
  }

  geminiImageModel() {
    return process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';
  }

  async generateOpenAIImage(prompt, imagePath) {
    const response = await this.openai.images.generate({
      model: this.openaiImageModel(),
      prompt: prompt,
      n: 1,
      size: "1536x1024",
      quality: "high",
    });

    if (response.data[0].b64_json) {
      const buffer = Buffer.from(response.data[0].b64_json, 'base64');
      await fs.writeFile(imagePath, buffer);
    } else {
      await this.downloadImage(response.data[0].url, imagePath);
    }

    return imagePath;
  }

  async generateGeminiImage(prompt, imagePath) {
    const model = this.geminiImageModel();

    const response = await this.gemini.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          aspectRatio: '16:9',
          imageSize: '1K'
        }
      }
    });

    const parts = response.candidates?.[0]?.content?.parts || [];
    const imageParts = parts.filter(part =>
      part.inlineData?.data && (!part.inlineData.mimeType || part.inlineData.mimeType.startsWith('image/'))
    );
    const renderedImages = imageParts.filter(part => part.thought !== true);
    const imagePart = (renderedImages.length ? renderedImages : imageParts).at(-1);
    if (!imagePart) {
      throw new Error('Gemini image generation returned no image data');
    }

    const imageBuffer = Buffer.from(imagePart.inlineData.data, 'base64');
    const metadata = await sharp(imageBuffer, { failOn: 'error' }).metadata();
    if (!metadata.width || !metadata.height) {
      throw new Error('Gemini image generation returned an invalid image asset');
    }

    const extension = path.extname(imagePath).toLowerCase();
    const output = sharp(imageBuffer, { failOn: 'error' });
    if (extension === '.jpg' || extension === '.jpeg') {
      await output.jpeg({ quality: 92 }).toFile(imagePath);
    } else if (extension === '.webp') {
      await output.webp({ quality: 92 }).toFile(imagePath);
    } else {
      await output.png().toFile(imagePath);
    }
    return imagePath;
  }

  enhanceVisualPrompt(prompt, style) {
    const styleEnhancements = {
      ethereal: "ethereal, dreamy, mystical, soft lighting, floating particles, cosmic background",
      modern: "modern, clean, minimalist, professional, sleek design, contemporary",
      animated: "animated style, cartoon, vibrant colors, expressive, dynamic",
      cinematic: "cinematic lighting, dramatic, movie poster style, high contrast",
      abstract: "abstract art, geometric shapes, gradient colors, artistic composition"
    };

    const normalizedStyle = String(style || '').trim().toLowerCase();
    const enhancement = styleEnhancements[normalizedStyle] || String(style || '').trim() || styleEnhancements.ethereal;
    return `${prompt}, ${enhancement}, high quality, 16:9 aspect ratio, digital art`;
  }

  async downloadImage(url, outputPath) {
    const response = await axios({
      method: 'GET',
      url: url,
      responseType: 'stream'
    });

    const writer = require('fs').createWriteStream(outputPath);
    response.data.pipe(writer);

    return new Promise((resolve, reject) => {
      writer.on('finish', resolve);
      writer.on('error', reject);
    });
  }

  async generateVideo(script, visualAssets, audioPath, outputPath, options = {}) {
    this.logger.info('Generating video from assets...');
    this.lastVideoResult = null;
    try {
      if (this.mediaGeneration && options.productionId) {
        const generated = await this.mediaGeneration.generateClips({
          jobId: options.jobId || null,
          productionId: options.productionId,
          script,
          visualAssets,
          outputDir: path.dirname(outputPath)
        });
        if (generated.clips.length) {
          const produced = await this.generateHybridVideo(
            generated.clips,
            visualAssets,
            audioPath,
            outputPath,
            options.estimatedDuration || this.calculateScriptDuration(script),
            options
          );
          this.lastVideoResult = {
            requestedProvider: generated.requestedProvider,
            actualProvider: generated.actualProvider,
            model: generated.model,
            mode: generated.settings.mode,
            generatedSeconds: generated.clips.reduce((total, clip) => total + clip.duration, 0),
            tasks: generated.clips.map(clip => ({ scene: clip.index, taskId: clip.taskId, provider: clip.provider, model: clip.model })),
            scenes: generated.clips.map(clip => ({
              index: clip.index, label: clip.label, prompt: clip.prompt, duration: clip.duration,
              path: clip.path, taskId: clip.taskId, provider: clip.provider, model: clip.model
            }))
          };
          return produced;
        }
      }

      const beatsEnabled = !/^(0|false|off|no)$/i.test(String(process.env.VISUAL_BEATS ?? 'true'));
      if (beatsEnabled && options.narrationText && this.stockBRoll?.fetchUniqueForBeats && process.env.STOCK_BROLL_ENABLED !== 'false'
        && (this.stockBRoll.isAvailableFor?.({ mediaType: 'photo', text: `${options.visualContext || ''} ${options.narrationText}`.slice(0, 4000) }) ?? this.stockBRoll.isAvailable())) {
        try {
          const produced = await this.generateBeatVideo(script, audioPath, outputPath, options);
          if (produced) return produced;
        } catch (error) {
          this.logger.warn(`Scene-matched visuals failed (${error.message}); using the standard stock timeline.`);
        }
      }

      // Optional free stock B-roll video clips (Pexels / Pixabay) when configured
      if (this.stockBRoll?.isAvailable() && process.env.STOCK_BROLL_ENABLED !== 'false') {
        // Section content, not the hook line: hook text ("...stay till the end")
        // matched subscribe/end-screen animations and put an outro first.
        const prompts = [
          ...((script?.mainContent?.sections || []).map(section => `${section.title || ''} ${typeof section.content === 'string' ? section.content : ''}`)),
          script?.title
        ].filter(Boolean);
        const stockClips = await this.stockBRoll.fetchForScenes(prompts, {
          mediaType: 'video',
          orientation: options.orientation || 'landscape',
          maxClips: Math.min(6, Math.max(2, prompts.length)),
          context: options.visualContext || script?.title || ''
        });
        if (stockClips.length) {
          this.lastStockAssets = stockClips;
          const totalSeconds = await this.resolveTimelineSeconds(audioPath, options.estimatedDuration || this.calculateScriptDuration(script));
          const segments = stockClips.map(clip => ({
            type: 'video',
            path: clip.localPath,
            duration: Number(clip.duration) || 8
          }));
          const produced = await this.generateHybridVideo(
            segments.map((seg, index) => ({ ...seg, index, label: `Stock ${index + 1}` })),
            visualAssets,
            audioPath,
            outputPath,
            totalSeconds,
            options
          );
          this.lastVideoResult = {
            requestedProvider: 'stock_broll',
            actualProvider: stockClips[0].provider,
            model: `${stockClips[0].provider}-stock-video`,
            mode: 'stock_broll',
            generatedSeconds: 0,
            stockAssets: stockClips.map(clip => ({
              provider: clip.provider,
              externalId: clip.externalId,
              sourceUrl: clip.sourceUrl,
              creator: clip.creator,
              license: clip.license,
              localPath: clip.localPath
            })),
            tasks: [],
            scenes: stockClips.map((clip, index) => ({
              index, label: `Stock B-roll ${index + 1}`, prompt: clip.query, duration: clip.duration,
              path: clip.localPath, provider: clip.provider, model: 'stock-video'
            }))
          };
          return produced;
        }
      }

      const produced = await this.generateSlideshowVideo(script, visualAssets, audioPath, outputPath, options);
      this.lastVideoResult = {
        requestedProvider: 'slideshow',
        actualProvider: 'slideshow',
        model: 'local-ffmpeg',
        mode: 'slideshow',
        motionEffect: options.motionEffect || process.env.VIDEO_MOTION_EFFECT || 'kenburns',
        generatedSeconds: 0,
        tasks: [],
        scenes: []
      };
      return produced;
    } catch (error) {
      // The Logger's console line only shows the message string, so put the real
      // reason inline. Previously the stack alone went to the file transport and
      // the console printed "Video generation failed:" with no detail.
      const reason = error && error.message ? error.message : String(error);
      this.logger.error(`Video provider generation failed; using the local slideshow: ${reason}`, error);
      try {
        const produced = await this.generateSlideshowVideo(script, visualAssets, audioPath, outputPath, options);
        this.lastVideoResult = {
          requestedProvider: this.lastVideoResult?.requestedProvider || 'configured-provider',
          actualProvider: 'slideshow', model: 'local-ffmpeg', mode: 'fallback', generatedSeconds: 0,
          fallbackReason: reason, tasks: [], scenes: []
        };
        return produced;
      } catch (fallbackError) {
        this.logger.error(`Local slideshow fallback failed: ${fallbackError.message}`, fallbackError);
        const produced = await this.simulateVideoGeneration(script, visualAssets, audioPath, outputPath);
        this.lastVideoResult = {
          requestedProvider: 'configured-provider', actualProvider: 'simulation', model: null,
          mode: 'simulation', generatedSeconds: 0, fallbackReason: `${reason}; ${fallbackError.message}`, tasks: [], scenes: []
        };
        return produced;
      }
    }
  }

  // Lower-third stat/keyword callout (transparent PNG overlaid on a shot).
  async renderCalloutOverlay(text, outputPath, width = 1920, height = 1080) {
    const label = String(text || '').trim().slice(0, 32);
    if (!label) return null;
    const fontSize = Math.round(height * 0.058);
    const boxWidth = Math.min(width * 0.6, Math.round(label.length * fontSize * 0.62 + fontSize * 1.6));
    const boxHeight = Math.round(fontSize * 1.7);
    const x = Math.round(width * 0.06);
    const y = Math.round(height * 0.72);
    const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect x="${x}" y="${y}" width="${boxWidth}" height="${boxHeight}" rx="${Math.round(fontSize * 0.25)}" fill="#0b0f1a" fill-opacity="0.78"/>
      <rect x="${x}" y="${y}" width="${Math.round(fontSize * 0.22)}" height="${boxHeight}" fill="#ffd400"/>
      <text x="${x + Math.round(fontSize * 0.7)}" y="${y + Math.round(boxHeight * 0.68)}" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="${fontSize}" fill="#ffffff">${escapeXml(label)}</text>
    </svg>`;
    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  // Scene-specific visuals: one unique stock shot per ~3–7 s of narration,
  // matched to what is being said, with stat callouts. Returns null when too
  // few assets were found so the caller falls back to the older paths.
  async generateBeatVideo(script, audioPath, outputPath, options = {}) {
    const total = await this.resolveTimelineSeconds(audioPath, options.estimatedDuration || this.calculateScriptDuration(script));
    const context = options.visualContext || script?.title || '';
    let beats = buildVisualBeats(options.narrationText, {
      totalSeconds: total,
      context,
      minSeconds: Number(process.env.VISUAL_MIN_SHOT_SECONDS) || 3,
      maxSeconds: Number(process.env.VISUAL_MAX_SHOT_SECONDS) || 7
    });
    if (beats.length < 2) return null;
    if (options.aiTextService && !/^(0|false|off|no)$/i.test(String(process.env.VISUAL_QUERY_AI ?? 'true'))) {
      beats = await refineBeatQueries(beats, options.aiTextService, { topic: context });
    }
    this.stockSeenIds = this.stockSeenIds || new Set();
    const picks = await this.stockBRoll.fetchUniqueForBeats(beats, {
      orientation: options.orientation || 'landscape',
      context,
      seenIds: this.stockSeenIds
    });
    if (picks.length < Math.min(3, beats.length)) {
      this.logger.warn(`Scene-matched visuals found only ${picks.length}/${beats.length} assets; using the standard stock timeline.`);
      return null;
    }

    const pickByBeat = new Map(picks.map(pick => [pick.beatIndex, pick.asset]));
    const segments = [];
    let carry = 0;
    const showCallouts = !/^(0|false|off|no)$/i.test(String(process.env.VISUAL_CALLOUTS ?? 'true'));
    let lastCalloutAt = -Infinity;
    for (const beat of beats) {
      const asset = pickByBeat.get(beat.index);
      if (!asset) {
        if (segments.length) segments[segments.length - 1].duration += beat.seconds;
        else carry += beat.seconds;
        continue;
      }
      const callout = showCallouts && beat.callout && beat.seconds >= 2.5 && segments.length - lastCalloutAt >= 2 ? beat.callout : null;
      if (callout) lastCalloutAt = segments.length;
      segments.push({
        type: asset.mediaType === 'video' ? 'video' : 'image',
        path: asset.localPath,
        duration: beat.seconds + carry,
        variant: segments.length,
        callout,
        query: asset.query
      });
      carry = 0;
    }
    const clips = segments.filter(seg => seg.type === 'video').length;
    this.logger.info(`Scene-matched timeline: ${segments.length} unique shots (${clips} clips, ${segments.length - clips} stills) over ${total.toFixed(1)}s`);

    const visualPath = outputPath.replace(/\.mp4$/i, '_beats_visual.mp4');
    try {
      await this.renderMediaTimeline(segments, visualPath, options);
      await this.addAudioToVideo(visualPath, audioPath, outputPath, { ...options, loopVideo: true });
    } finally {
      await fs.unlink(visualPath).catch(() => {});
    }
    const assets = picks.map(pick => pick.asset);
    this.lastStockAssets = assets;
    this.lastVideoResult = {
      requestedProvider: 'stock_broll',
      actualProvider: [...new Set(assets.map(asset => asset.provider))].join('+'),
      model: 'scene-matched-stock',
      mode: 'stock_beats',
      generatedSeconds: 0,
      stockAssets: assets.map(asset => ({
        provider: asset.provider, externalId: asset.externalId, sourceUrl: asset.sourceUrl,
        creator: asset.creator, license: asset.license, localPath: asset.localPath
      })),
      tasks: [],
      scenes: segments.map((seg, index) => ({
        index, label: `Shot ${index + 1}`, prompt: seg.query, duration: seg.duration,
        path: seg.path, provider: assets[index]?.provider, model: seg.type === 'video' ? 'stock-video' : 'stock-photo'
      }))
    };
    return outputPath;
  }

  async generateHybridVideo(clips, visualAssets, audioPath, outputPath, totalDuration, options = {}) {
    if (!(await checkFFmpeg())) throw new Error(ffmpegInstallHint());
    const validImages = await this.filterLocalImageAssets(visualAssets);
    const total = await this.resolveTimelineSeconds(audioPath, totalDuration);
    const segments = this.planTimeline(clips, validImages, total);
    if (!segments.length) throw new Error('No usable provider clips or still images were generated');
    const clipSlots = segments.filter(seg => seg.type === 'video').length;
    const stillSlots = segments.length - clipSlots;
    this.logger.info(`Hybrid timeline: ${segments.length} segments (${clipSlots} clip slots from ${clips.length} clips, ${stillSlots} still slots from ${validImages.length} stills) over ${total.toFixed(1)}s`);

    const visualPath = outputPath.replace(/\.mp4$/i, '_hybrid_visual.mp4');
    try {
      await this.renderMediaTimeline(segments, visualPath, options);
      await this.addAudioToVideo(visualPath, audioPath, outputPath, { ...options, loopVideo: true });
    } finally {
      await fs.unlink(visualPath).catch(() => {});
    }
    return outputPath;
  }

  // Narration length is the real video length; script estimates are often far off.
  async resolveTimelineSeconds(audioPath, fallbackDuration) {
    if (await this.isUsableAudioFile(audioPath)) {
      try {
        const measured = await this.getMediaDuration(audioPath);
        if (measured > 0) return measured + 0.5;
      } catch (_error) { /* fall back to the estimate */ }
    }
    return Math.max(1, this.parseDurationSeconds(fallbackDuration));
  }

  // Lays clips and stills out to fill totalSeconds. Stills are cycled in short
  // Ken Burns segments (IMAGE_SEGMENT_SECONDS, default 8s) and interleaved
  // between clips instead of one 90-second frozen image at the end.
  planTimeline(clips = [], images = [], totalSeconds = 0) {
    const maxImageSeconds = Math.max(3, Number(process.env.IMAGE_SEGMENT_SECONDS) || 8);
    const total = Math.max(0, Number(totalSeconds) || 0);
    const clipSegments = clips.map(clip => ({ type: 'video', path: clip.path, duration: Math.max(1, Number(clip.duration) || 5) }));
    // With stills available, cap each clip so long stock clips do not eat the
    // whole timeline and leave every still unused.
    const maxClipSeconds = Math.max(3, Number(process.env.CLIP_SEGMENT_SECONDS) || 12);
    if (images.length) clipSegments.forEach(item => { item.duration = Math.min(item.duration, maxClipSeconds); });
    let clipTotal = clipSegments.reduce((sum, item) => sum + item.duration, 0);
    if (total && clipTotal > total) {
      const scale = total / clipTotal;
      clipSegments.forEach(item => { item.duration = Math.max(0.5, item.duration * scale); });
      clipTotal = clipSegments.reduce((sum, item) => sum + item.duration, 0);
    }

    const remaining = Math.max(0, total - clipTotal);
    const imageSegments = [];
    if (remaining > 0.5 && images.length) {
      const count = Math.min(150, Math.max(images.length, Math.ceil(remaining / maxImageSeconds)));
      const per = remaining / count;
      for (let i = 0; i < count; i++) imageSegments.push({ type: 'image', path: images[i % images.length], duration: per, variant: i });
    } else if (remaining > 0.5 && clipSegments.length) {
      // No stills: stretch clips (they loop) so the visuals cover the narration.
      clipSegments.forEach(item => { item.duration += remaining / clipSegments.length; });
    }

    if (!clipSegments.length) return imageSegments;
    if (!imageSegments.length) return clipSegments;
    const timeline = [];
    clipSegments.forEach((clip, index) => {
      timeline.push(clip);
      const from = Math.floor((index * imageSegments.length) / clipSegments.length);
      const to = Math.floor(((index + 1) * imageSegments.length) / clipSegments.length);
      timeline.push(...imageSegments.slice(from, to));
    });
    return timeline;
  }

  // Renders each segment to its own normalized 1080p30 MP4, then joins them
  // with the concat demuxer (stream copy). The previous single filter_complex
  // fed every clip and still into one concat filter; with several 4K stock
  // clips FFmpeg buffered decoded frames for inputs concat was not reading yet
  // and could stall indefinitely with no timeout. Per-segment renders keep
  // memory bounded, give progress logs, and each has a hard timeout.
  async renderMediaTimeline(segments, outputPath, options = {}) {
    const width = Number(options.width) || 1920;
    const height = Number(options.height) || 1080;
    const motion = String(options.motionEffect || process.env.VIDEO_MOTION_EFFECT || 'kenburns').toLowerCase() !== 'static';
    const workDir = `${outputPath}.parts`;
    await fs.mkdir(workDir, { recursive: true });
    const parts = [];
    const totalSeconds = segments.reduce((sum, seg) => sum + Math.max(0.1, Number(seg.duration) || 0), 0);
    let doneSeconds = 0;
    try {
      for (let index = 0; index < segments.length; index++) {
        const segment = segments[index];
        const duration = Math.max(0.1, Number(segment.duration) || 0);
        const seconds = duration.toFixed(2);
        // Fill the frame (crop, no black bars) and force square pixels.
        const fill = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`;
        const partPath = path.join(workDir, `part_${String(index).padStart(3, '0')}.mp4`);
        const args = ['-y', '-loglevel', 'error', '-stats'];
        let filter;
        if (segment.type === 'image' && motion) {
          // Pre-scale big stills so zoompan never works on 6000px photos.
          args.push('-i', segment.path);
          const frames = Math.max(2, Math.round(duration * 30));
          filter = `${fill},${this.kenBurnsZoompan(frames, width, height, segment.variant ?? index)},setsar=1,fps=30,format=yuv420p`;
        } else if (segment.type === 'image') {
          args.push('-loop', '1', '-framerate', '30', '-i', segment.path);
          filter = `${fill},fps=30,format=yuv420p`;
        } else {
          args.push('-stream_loop', '-1', '-i', segment.path);
          filter = `${fill},fps=30,format=yuv420p`;
        }
        const calloutPath = segment.callout
          ? await this.renderCalloutOverlay(segment.callout, path.join(workDir, `callout_${index}.png`), width, height).catch(() => null)
          : null;
        if (calloutPath) {
          args.push('-loop', '1', '-framerate', '30', '-i', calloutPath);
          const fadeIn = Math.min(0.4, duration / 4).toFixed(2);
          args.push('-filter_complex', `[0:v]${filter}[base];[1:v]format=rgba,fade=t=in:st=0:d=${fadeIn}:alpha=1[ov];[base][ov]overlay=0:0:shortest=1,format=yuv420p[v]`, '-map', '[v]');
        } else {
          args.push('-vf', filter);
        }
        args.push('-t', seconds, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', '30', partPath);
        const started = Date.now();
        await runFFmpeg(args, { timeoutMs: options.segmentTimeoutMs || renderTimeoutMs(duration) });
        doneSeconds += duration;
        parts.push(partPath);
        this.logger.info(`Rendered segment ${index + 1}/${segments.length} (${segment.type}, ${seconds}s) in ${((Date.now() - started) / 1000).toFixed(1)}s — ${Math.round((doneSeconds / Math.max(0.1, totalSeconds)) * 100)}% of timeline`);
      }
      const listFile = path.join(workDir, 'concat.txt');
      await fs.writeFile(listFile, parts.map(part => `file '${part.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
      await runFFmpeg(['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', outputPath], {
        timeoutMs: renderTimeoutMs(totalSeconds / 4)
      });
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
    return outputPath;
  }

  async filterLocalImageAssets(visualAssets = []) {
    const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp']);
    const images = [];
    for (const asset of visualAssets) {
      if (typeof asset !== 'string' || !imageExtensions.has(path.extname(asset).toLowerCase())) continue;
      try {
        await fs.access(asset);
        images.push(asset);
      } catch (_error) { /* ignore missing assets */ }
    }
    return images;
  }

  parseDurationSeconds(value) {
    if (Number.isFinite(Number(value))) return Math.max(0, Number(value));
    const parts = String(value || '').split(':').map(Number);
    if (parts.length === 2 && parts.every(Number.isFinite)) return Math.max(0, parts[0] * 60 + parts[1]);
    if (parts.length === 3 && parts.every(Number.isFinite)) return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
    return 0;
  }

  async generateReplicateVideo(script, visualAssets, audioPath, outputPath) {
    const output = await this.replicate.run(
      "wan-video/wan-2.7-i2v",
      {
        input: {
          image: visualAssets[0],
          prompt: script.title || "smooth cinematic motion",
          duration: 5,
          resolution: "720p"
        }
      }
    );

    // Download the generated video
    if (output && output.length > 0) {
      await this.downloadVideo(output[0], outputPath);
      
      // Add audio track
      await this.addAudioToVideo(outputPath, audioPath, outputPath);
    }

    return outputPath;
  }

  // SLIDESHOW_RENDERER: auto (Playwright if installed, else FFmpeg), ffmpeg, or playwright.
  async generateSlideshowVideo(script, visualAssets, audioPath, outputPath, options = {}) {
    const renderer = String(options.slideshowRenderer || process.env.SLIDESHOW_RENDERER || 'auto').toLowerCase();
    if (renderer !== 'ffmpeg') {
      try {
        return await this.generatePlaywrightSlideshow(script, visualAssets, audioPath, outputPath, options);
      } catch (error) {
        if (renderer === 'playwright' || error.code !== 'PLAYWRIGHT_UNAVAILABLE') throw error;
        this.logger.warn(`Headless Chromium is not available (${error.message.split('\n')[0]}); rendering the slideshow with FFmpeg only.`);
      }
    }
    return await this.generateFfmpegSlideshow(script, visualAssets, audioPath, outputPath, options);
  }

  async generatePlaywrightSlideshow(script, visualAssets, audioPath, outputPath, options = {}) {
    this.logger.info('Creating slideshow video...');

    if (!(await checkFFmpeg())) {
      throw new Error(ffmpegInstallHint());
    }

    let browser;
    try {
      const { chromium } = require('playwright');
      browser = await chromium.launch();
    } catch (error) {
      error.code = 'PLAYWRIGHT_UNAVAILABLE';
      throw error;
    }
    const slidesDir = path.join(path.dirname(outputPath), 'slides');

    try {
      const page = await browser.newPage();
      await page.setViewportSize({ width: 1920, height: 1080 });

      // Create HTML for slideshow (only real image files can be embedded)
      const imageAssets = await this.filterImageAssets(visualAssets);
      await page.setContent(this.createSlideshowHTML(script, imageAssets));

      // Freeze CSS transitions/animations so each still is captured fully rendered
      await page.addStyleTag({ content: '* { transition: none !important; animation: none !important; }' });
      await page.waitForTimeout(1000); // Wait for assets to load

      // Capture ONE still per slide instead of screenshotting at 30fps —
      // FFmpeg turns the stills into a Ken Burns motion video with crossfades.
      const slideCount = await page.evaluate(() => document.querySelectorAll('.slide').length);
      await fs.mkdir(slidesDir, { recursive: true });

      const stills = [];
      for (let i = 0; i < slideCount; i++) {
        await page.evaluate((index) => {
          document.querySelectorAll('.slide').forEach((slide, s) => {
            slide.classList.toggle('active', s === index);
          });
        }, i);

        const stillPath = path.join(slidesDir, `slide_${String(i).padStart(3, '0')}.png`);
        await page.screenshot({ path: stillPath });
        stills.push(stillPath);
      }

      const videoPath = outputPath.replace('.mp4', '_visual.mp4');
      const duration = await this.resolveSlideshowDuration(script, audioPath);
      await this.renderSlidesToVideo(stills, duration, videoPath, {
        motionEffect: options.motionEffect || process.env.VIDEO_MOTION_EFFECT || 'kenburns'
      });

      // Add audio (plus optional auto-ducked background music & burned captions)
      await this.addAudioToVideo(videoPath, audioPath, outputPath, options);

      return outputPath;
    } finally {
      await browser.close().catch(() => {});
      await this.cleanupDirectory(slidesDir);
    }
  }

  // Browser-free slideshow: sharp renders each still (stock/AI image or a
  // gradient, plus the section heading) and FFmpeg adds Ken Burns motion,
  // crossfades and the narration. Always yields a real MP4 when FFmpeg works.
  async generateFfmpegSlideshow(script, visualAssets, audioPath, outputPath, options = {}) {
    this.logger.info('Creating slideshow video with FFmpeg (no browser needed)...');
    if (!(await checkFFmpeg())) throw new Error(ffmpegInstallHint());

    const slidesDir = path.join(path.dirname(outputPath), `slides_${Date.now()}`);
    await fs.mkdir(slidesDir, { recursive: true });
    try {
      const images = await this.filterLocalImageAssets(visualAssets);
      const slides = this.buildSlideTexts(script);
      const duration = await this.resolveSlideshowDuration(script, audioPath);
      const slideSeconds = Math.max(4, Number(process.env.IMAGE_SEGMENT_SECONDS) || 8);
      const count = Math.min(90, Math.max(slides.length, Math.ceil(duration / slideSeconds)));
      const stills = [];
      let previousSlide = -1;
      for (let i = 0; i < count; i++) {
        const slideIndex = Math.min(slides.length - 1, Math.floor((i * slides.length) / count));
        const slide = slides[slideIndex];
        const stillPath = path.join(slidesDir, `slide_${String(i).padStart(3, '0')}.jpg`);
        // Show the heading on the first still of each section; later stills are clean B-roll.
        await this.renderSlideStill({
          background: images.length ? images[i % images.length] : null,
          heading: slideIndex !== previousSlide ? slide.heading : '',
          body: slideIndex !== previousSlide ? slide.body : '',
          variant: i
        }, stillPath);
        previousSlide = slideIndex;
        stills.push(stillPath);
      }

      const videoPath = outputPath.replace(/\.mp4$/i, '_visual.mp4');
      await this.renderSlidesToVideo(stills, duration, videoPath, {
        motionEffect: options.motionEffect || process.env.VIDEO_MOTION_EFFECT || 'kenburns'
      });
      await this.addAudioToVideo(videoPath, audioPath, outputPath, options);
      await fs.unlink(videoPath).catch(() => {});
      return outputPath;
    } finally {
      await fs.rm(slidesDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  buildSlideTexts(script = {}) {
    const firstLine = section => {
      const content = Array.isArray(section.content)
        ? section.content.find(line => typeof line === 'string' && line.trim() && !line.startsWith('['))
        : typeof section.content === 'string' ? section.content : '';
      return String(content || '').split(/(?<=[.!?])\s/)[0].slice(0, 110);
    };
    const slides = [{ heading: script.title || 'Untitled', body: '' }];
    for (const section of script.mainContent?.sections || []) {
      if (section?.title) slides.push({ heading: section.title, body: firstLine(section) });
    }
    slides.push({ heading: 'Thanks for watching', body: 'Subscribe for more videos like this' });
    return slides;
  }

  async renderSlideStill({ background = null, heading = '', body = '', variant = 0 }, outputPath, width = 1920, height = 1080) {
    const gradients = [['#0b1026', '#3a1c71'], ['#020617', '#1e3a8a'], ['#111827', '#7c2d12']];
    const [from, to] = gradients[variant % gradients.length];
    let base;
    if (background) {
      try {
        base = await sharp(background, { failOn: 'none' }).rotate().resize(width, height, { fit: 'cover' }).toBuffer();
      } catch (_error) { base = null; }
    }
    if (!base) {
      base = await sharp(Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`
      )).png().toBuffer();
    }
    const overlay = heading || body
      ? buildTextOverlaySvg({ width, height, heading, body, align: 'center' })
      : null;
    const image = sharp(base);
    if (overlay) image.composite([{ input: Buffer.from(overlay) }]);
    await image.jpeg({ quality: 90 }).toFile(outputPath);
    return outputPath;
  }

  async resolveSlideshowDuration(script, audioPath) {
    try {
      return (await this.getMediaDuration(audioPath)) + 0.5;
    } catch (error) {
      this.logger.warn(`Could not read narration duration, falling back to word-count estimate: ${error.message}`);
      return this.calculateScriptDuration(script);
    }
  }

  kenBurnsZoompan(frames, width, height, variant = 0) {
    const safeFrames = Math.max(2, Math.round(frames));
    const mode = variant % 6;
    const zp = (z, x, y) => `zoompan=z='${z}':x='${x}':y='${y}':d=${safeFrames}:s=${width}x${height}:fps=30`;
    if (mode === 0) return zp('min(zoom+0.0006,1.10)', 'iw/2-(iw/zoom/2)', 'ih/2-(ih/zoom/2)');
    if (mode === 1) return zp('if(lte(on,1),1.10,max(1.0,zoom-0.0006))', 'iw/2-(iw/zoom/2)', 'ih/2-(ih/zoom/2)');
    if (mode === 2) return zp('1.06', `(iw-iw/zoom)*(on/${safeFrames})`, 'ih/2-(ih/zoom/2)');
    if (mode === 3) return zp('1.06', `(iw-iw/zoom)*(1-on/${safeFrames})`, 'ih/2-(ih/zoom/2)');
    if (mode === 4) return zp('min(zoom+0.0008,1.14)', '(iw-iw/zoom)*0.25', '(ih-ih/zoom)*0.25');
    return zp('1.08', 'iw/2-(iw/zoom/2)', `(ih-ih/zoom)*(on/${safeFrames})`);
  }

  buildKenBurnsFilter(inputIndex, frames, width, height, variant = 0) {
    const zoompan = this.kenBurnsZoompan(Math.max(30, Math.round(frames)), width, height, variant);
    return `[${inputIndex}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},${zoompan},setpts=PTS-STARTPTS,setsar=1,format=yuv420p[s${inputIndex}]`;
  }

  async renderSlidesToVideo(stills, totalDuration, videoPath, options = {}) {
    if (stills.length === 0) {
      throw new Error('No slides to render');
    }

    const fade = 0.5;
    const overlapDuration = fade * Math.max(0, stills.length - 1);
    const perSlide = Math.max(2, (totalDuration + overlapDuration) / stills.length);
    const motionEffect = String(options.motionEffect || process.env.VIDEO_MOTION_EFFECT || 'kenburns').toLowerCase();
    const useKenBurns = motionEffect !== 'static';

    let width = 1920;
    let height = 1080;
    try {
      const meta = await sharp(stills[0]).metadata();
      if (meta.width && meta.height) {
        width = meta.width % 2 === 0 ? meta.width : meta.width - 1;
        height = meta.height % 2 === 0 ? meta.height : meta.height - 1;
      }
    } catch (_error) { /* keep 1920x1080 default */ }

    const args = ['-y'];
    const filters = [];

    if (useKenBurns) {
      const frames = Math.max(30, Math.round(perSlide * 30));
      for (let i = 0; i < stills.length; i++) {
        args.push('-i', stills[i]);
        filters.push(this.buildKenBurnsFilter(i, frames, width, height, i));
      }
      if (stills.length === 1) {
        args.push(
          '-filter_complex', filters.join(';'),
          '-map', '[s0]',
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-r', '30',
          videoPath
        );
        await runFFmpeg(args, { timeoutMs: renderTimeoutMs(totalDuration) });
        return videoPath;
      }
      let prev = '[s0]';
      const transitions = ['fade', 'smoothleft', 'dissolve', 'smoothright'];
      for (let i = 1; i < stills.length; i++) {
        const out = `[v${i}]`;
        const offset = (i * (perSlide - fade)).toFixed(2);
        const transition = transitions[(i - 1) % transitions.length];
        filters.push(`${prev}[s${i}]xfade=transition=${transition}:duration=${fade}:offset=${offset}${out}`);
        prev = out;
      }
      filters.push(`${prev}format=yuv420p[vfinal]`);
      args.push(
        '-filter_complex', filters.join(';'),
        '-map', '[vfinal]',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-r', '30',
        videoPath
      );
      await runFFmpeg(args, { timeoutMs: renderTimeoutMs(totalDuration) });
      return videoPath;
    }

    for (const still of stills) {
      args.push('-loop', '1', '-t', perSlide.toFixed(2), '-framerate', '30', '-i', still);
    }

    if (stills.length === 1) {
      args.push('-vf', 'format=yuv420p', '-c:v', 'libx264', videoPath);
      await runFFmpeg(args, { timeoutMs: renderTimeoutMs(totalDuration) });
      return videoPath;
    }

    // Chain crossfades: transition k starts fade seconds before slide k ends
    let prev = '[0:v]';
    for (let i = 1; i < stills.length; i++) {
      const out = `[v${i}]`;
      const offset = (i * (perSlide - fade)).toFixed(2);
      filters.push(`${prev}[${i}:v]xfade=transition=fade:duration=${fade}:offset=${offset}${out}`);
      prev = out;
    }
    filters.push(`${prev}format=yuv420p[vfinal]`);

    args.push(
      '-filter_complex', filters.join(';'),
      '-map', '[vfinal]',
      '-c:v', 'libx264',
      '-r', '30',
      videoPath
    );

    await runFFmpeg(args, { timeoutMs: renderTimeoutMs(totalDuration) });
    return videoPath;
  }

  async filterImageAssets(visualAssets = []) {
    const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp']);
    const mimeTypes = {
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp'
    };
    const images = [];

    for (const asset of visualAssets) {
      if (typeof asset !== 'string' || !imageExtensions.has(path.extname(asset).toLowerCase())) {
        continue;
      }

      try {
        const imageBuffer = await fs.readFile(asset);
        const metadata = await sharp(imageBuffer, { failOn: 'error' }).metadata();
        const mimeType = mimeTypes[metadata.format];
        if (mimeType && metadata.width && metadata.height) {
          images.push(`data:${mimeType};base64,${imageBuffer.toString('base64')}`);
        }
      } catch (_error) {
        // Skip missing or invalid image files
      }
    }

    return images;
  }

  createSlideshowHTML(script, visualAssets) {
    return `
<!DOCTYPE html>
<html>
<head>
    <style>
        body {
            margin: 0;
            padding: 0;
            width: 1920px;
            height: 1080px;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            font-family: 'Arial', sans-serif;
            overflow: hidden;
        }
        
        .slide {
            position: absolute;
            width: 100%;
            height: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
            opacity: 0;
            transition: opacity 2s ease-in-out;
        }
        
        .slide.active {
            opacity: 1;
        }
        
        .content {
            position: relative;
            z-index: 2;
            text-align: center;
            color: white;
            max-width: 80%;
        }
        
        h1 {
            font-size: 72px;
            margin-bottom: 30px;
            text-shadow: 2px 2px 4px rgba(0,0,0,0.5);
        }
        
        h2 {
            font-size: 48px;
            margin-bottom: 20px;
            text-shadow: 2px 2px 4px rgba(0,0,0,0.5);
        }
        
        p {
            font-size: 36px;
            line-height: 1.4;
            text-shadow: 1px 1px 2px rgba(0,0,0,0.5);
        }
        
        .background-image {
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            object-fit: cover;
            z-index: 0;
        }

        /* Darkens the image just enough to keep the slide text readable */
        .scrim {
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: linear-gradient(180deg, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.6) 100%);
            z-index: 1;
        }

        .particles {
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            overflow: hidden;
            z-index: -1;
        }
        
        .particle {
            position: absolute;
            background: rgba(255,255,255,0.8);
            border-radius: 50%;
            animation: float 6s ease-in-out infinite;
        }
        
        @keyframes float {
            0%, 100% { transform: translateY(0px); }
            50% { transform: translateY(-20px); }
        }
    </style>
</head>
<body>
    <div class="particles"></div>
    
    <!-- Title Slide -->
    <div class="slide active">
        ${visualAssets[0] ? `<img class="background-image" src="${visualAssets[0]}" /><div class="scrim"></div>` : ''}
        <div class="content">
            <h1>${script.title}</h1>
        </div>
    </div>

    ${this.generateContentSlides(script, visualAssets).join('')}

    <!-- Subscribe Slide -->
    <div class="slide">
        <div class="content">
            <h2>Thanks for watching</h2>
            <p>Subscribe for more videos like this</p>
        </div>
    </div>
    
    <script>
        // Create floating particles
        function createParticles() {
            const container = document.querySelector('.particles');
            for (let i = 0; i < 20; i++) {
                const particle = document.createElement('div');
                particle.className = 'particle';
                particle.style.left = Math.random() * 100 + '%';
                particle.style.top = Math.random() * 100 + '%';
                particle.style.width = (Math.random() * 4 + 2) + 'px';
                particle.style.height = particle.style.width;
                particle.style.animationDelay = Math.random() * 6 + 's';
                container.appendChild(particle);
            }
        }
        
        let currentSlide = 0;
        const slides = document.querySelectorAll('.slide');
        
        function advanceAnimation() {
            slides[currentSlide].classList.remove('active');
            currentSlide = (currentSlide + 1) % slides.length;
            slides[currentSlide].classList.add('active');
        }
        
        window.advanceAnimation = advanceAnimation;
        createParticles();
    </script>
</body>
</html>`;
  }

  generateContentSlides(script, visualAssets) {
    const slides = [];
    
    if (script.mainContent && script.mainContent.sections) {
      script.mainContent.sections.forEach((section, index) => {
        const assetIndex = Math.min(index + 1, visualAssets.length - 1);
        
        slides.push(`
        <div class="slide">
            ${visualAssets[assetIndex] ? `<img class="background-image" src="${visualAssets[assetIndex]}" /><div class="scrim"></div>` : ''}
            <div class="content">
                <h2>${section.title}</h2>
                ${this.formatSectionContent(section)}
            </div>
        </div>`);
      });
    }
    
    return slides;
  }

  formatSectionContent(section) {
    if (section.items && Array.isArray(section.items)) {
      return section.items.slice(0, 3).map(item => 
        `<p>${item.number}. ${item.title}</p>`
      ).join('');
    }
    
    if (section.steps && Array.isArray(section.steps)) {
      return section.steps.slice(0, 3).map(step => 
        `<p>${step.title}</p>`
      ).join('');
    }
    
    // Script writers store spoken lines as an array of strings
    if (Array.isArray(section.content)) {
      return section.content
        .filter(line => typeof line === 'string' && line.trim())
        .slice(0, 3)
        .map(line => `<p>${line.slice(0, 120)}${line.length > 120 ? '...' : ''}</p>`)
        .join('');
    }

    if (typeof section.content === 'string') {
      return `<p>${section.content.slice(0, 200)}${section.content.length > 200 ? '...' : ''}</p>`;
    }

    return '';
  }

  calculateScriptDuration(script) {
    // Estimate duration based on word count (average 150 words per minute)
    let totalWords = 0;
    
    if (script.hook) totalWords += script.hook.text.split(' ').length;
    if (script.introduction) {
      totalWords += (script.introduction.greeting || '').split(' ').length;
      totalWords += (script.introduction.topicIntro || '').split(' ').length;
    }
    
    if (script.mainContent && script.mainContent.sections) {
      script.mainContent.sections.forEach(section => {
        if (typeof section.content === 'string') {
          totalWords += section.content.split(' ').length;
        }
        if (section.items) {
          section.items.forEach(item => {
            totalWords += (item.title + ' ' + item.description).split(' ').length;
          });
        }
        if (section.steps) {
          section.steps.forEach(step => {
            totalWords += (step.title + ' ' + step.description).split(' ').length;
          });
        }
      });
    }
    
    if (script.conclusion) {
      totalWords += script.conclusion.finalThought.split(' ').length;
    }
    
    // Convert to duration (150 words per minute)
    return Math.max(30, Math.ceil((totalWords / 150) * 60));
  }

  async resolveBgmTrack(options = {}) {
    const candidate = options.bgmPath || process.env.BGM_TRACK_PATH || null;
    if (candidate && await this.isUsableAudioFile(candidate)) {
      return candidate;
    }
    return null;
  }

  async addAudioToVideo(videoPath, audioPath, outputPath, options = {}) {
    const hasRealAudio = await this.isUsableAudioFile(audioPath);

    if (!hasRealAudio) {
      if (options.allowSilent === true) {
        this.logger.warn('Creating an intentionally silent video from an operator-confirmed override.');
        if (videoPath !== outputPath) await fs.copyFile(videoPath, outputPath);
        return outputPath;
      }
      const error = new Error('Narration audio is required. Regenerate narration or explicitly confirm an intentional silent video.');
      error.code = 'NARRATION_REQUIRED';
      throw error;
    }

    // FFmpeg cannot write to its own input, so mux to a temp file when paths collide
    const muxPath = outputPath === videoPath
      ? outputPath.replace(/\.mp4$/i, '_muxed.mp4')
      : outputPath;

    let narrationSeconds = 0;
    try { narrationSeconds = await this.getMediaDuration(audioPath); } catch (_error) { narrationSeconds = 0; }
    // An infinite -stream_loop with -c:v copy and -shortest never terminates on
    // current FFmpeg builds (the muxed file grows forever). Always bound the
    // output with -t at the narration length, and only loop when it is known.
    const loop = Boolean(options.loopVideo) && narrationSeconds > 0;
    const videoInput = loop ? ['-stream_loop', '-1', '-i', videoPath] : ['-i', videoPath];
    const durationArgs = narrationSeconds > 0 ? ['-t', narrationSeconds.toFixed(3)] : [];
    const bgmPath = options.disableBgm ? null : await this.resolveBgmTrack(options);
    const captionsPath = this.shouldBurnCaptions(options) ? options.captionsPath : null;
    const bgmVolume = Math.min(0.6, Math.max(0.02, Number(options.bgmVolume ?? process.env.BGM_VOLUME ?? 0.16)));
    const muxTimeout = { timeoutMs: renderTimeoutMs((narrationSeconds || 600) / (captionsPath ? 1 : 4)) };

    if (bgmPath || captionsPath) {
      const args = ['-y', ...videoInput, '-i', audioPath];
      const filterParts = [];
      let videoMap = '0:v:0';
      let audioMap = '1:a:0';

      if (bgmPath) {
        args.push('-stream_loop', '-1', '-i', bgmPath);
        // Sidechain-duck background music cleanly under narration so voice always stays crisp
        filterParts.push(
          `[1:a]asplit=2[voice][sc]`,
          `[2:a]volume=${bgmVolume.toFixed(2)}[music]`,
          `[music][sc]sidechaincompress=threshold=0.03:ratio=6:attack=25:release=350[ducked]`,
          `[voice][ducked]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[aout]`
        );
        audioMap = '[aout]';
      }

      if (captionsPath) {
        const burnFilter = buildBurnFilter(captionsPath, options.captionStyle || 'clean-bottom');
        filterParts.push(`[0:v]${burnFilter},format=yuv420p[vout]`);
        videoMap = '[vout]';
      }

      args.push('-filter_complex', filterParts.join(';'), '-map', videoMap, '-map', audioMap);
      if (captionsPath) {
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21');
      } else {
        args.push('-c:v', 'copy');
      }
      args.push('-c:a', 'aac', '-b:a', '192k', ...durationArgs, '-shortest', muxPath);
      await runFFmpeg(args, muxTimeout);
    } else {
      await runFFmpeg(['-y', ...videoInput, '-i', audioPath, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', ...durationArgs, '-shortest', muxPath], muxTimeout);
    }

    if (muxPath !== outputPath) {
      await fs.rename(muxPath, outputPath);
    }

    if (!(await hasAudioStream(outputPath))) {
      const error = new Error('Muxed video has no audio stream; refusing to treat a silent file as the final video.');
      error.code = 'AUDIO_MUX_FAILED';
      throw error;
    }

    this.logger.info(`${bgmPath ? 'Audio + auto-ducked background music' : 'Audio'} added to video${captionsPath ? ' with burned captions' : ''}`);
    return outputPath;
  }

  // BURN_CAPTIONS=true|false overrides; otherwise Shorts (vertical) burn by
  // default and long-form keeps the .srt as a YouTube caption track only.
  shouldBurnCaptions(options = {}) {
    if (!options.captionsPath) return false;
    if (options.burnCaptions === true || options.burnCaptions === false) return options.burnCaptions;
    const flag = String(process.env.BURN_CAPTIONS || '').trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(flag)) return true;
    if (['false', '0', 'no', 'off'].includes(flag)) return false;
    return options.orientation === 'portrait' || options.format === 'short' || options.isShort === true;
  }

  async isUsableAudioFile(audioPath) {
    if (typeof audioPath !== 'string' || audioPath.endsWith('.info')) {
      return false;
    }

    try {
      const stats = await fs.stat(audioPath);
      return stats.isFile() && stats.size > 0;
    } catch (error) {
      return false;
    }
  }

  async downloadVideo(url, outputPath) {
    const response = await axios({
      method: 'GET',
      url: url,
      responseType: 'stream'
    });

    const writer = require('fs').createWriteStream(outputPath);
    response.data.pipe(writer);

    return new Promise((resolve, reject) => {
      writer.on('finish', resolve);
      writer.on('error', reject);
    });
  }

  async cleanupDirectory(dirPath) {
    try {
      const files = await fs.readdir(dirPath);
      for (const file of files) {
        await fs.unlink(path.join(dirPath, file));
      }
      await fs.rmdir(dirPath);
    } catch (error) {
      this.logger.warn('Cleanup failed:', error.message);
    }
  }

  async generateThumbnail(script, style = "ethereal", options = {}) {
    this.logger.info('Generating custom thumbnail...');
    const title = script?.title || 'Untitled';
    const thumbnailDir = path.join(__dirname, '..', 'uploads', 'thumbnails');
    await fs.mkdir(thumbnailDir, { recursive: true });

    const preferStock = String(process.env.VISUAL_SOURCE || '').toLowerCase() === 'stock';
    if (!preferStock && this.hasImageProvider()) {
      try {
        const prompt = `YouTube thumbnail for "${title}", ${style} style, eye-catching, high contrast text, professional design, clickable, engaging`;
        const thumbnailPath = path.join(thumbnailDir, `thumbnail_${Date.now()}.png`);
        await this.generateImage(prompt, thumbnailPath);
        const metadata = await sharp(thumbnailPath).metadata();
        return {
          path: thumbnailPath,
          dimensions: { width: metadata.width, height: metadata.height },
          fileSize: await this.getFileSize(thumbnailPath),
          source: 'ai'
        };
      } catch (error) {
        this.logger.warn(`AI thumbnail failed (${error.message.split('\n')[0]}); building a free stock-photo thumbnail instead.`);
      }
    }

    // Free path: best stock photos (NASA/Pexels/Pixabay) + curiosity text, in
    // 2-3 variants the reviewer can pick from. Variant 1 is the default.
    try {
      const backgrounds = await this.collectThumbnailBackgrounds(script, options);
      const texts = [options.text, ...(script?.thumbnailTexts || []), script?.thumbnailText]
        .map(text => String(text || '').trim()).filter(Boolean);
      if (!texts.length) texts.push(deriveThumbnailText(title));
      const count = Math.max(1, Math.min(3, Number(process.env.THUMBNAIL_VARIANTS || 3) || 3));
      const stamp = Date.now();
      const variants = [];
      for (let index = 0; index < count; index++) {
        const style = THUMBNAIL_STYLES[index % THUMBNAIL_STYLES.length];
        const text = texts[index % texts.length];
        const background = backgrounds.length ? backgrounds[index % backgrounds.length] : null;
        const variantPath = path.join(thumbnailDir, `thumbnail_${stamp}_v${index + 1}.jpg`);
        try {
          await this.composeCuriosityThumbnail(background, text, variantPath, style);
          variants.push({ path: variantPath, style, text, background: background ? path.basename(background) : null });
        } catch (error) {
          this.logger.warn(`Thumbnail variant ${index + 1} failed: ${error.message}`);
        }
      }
      if (!variants.length) {
        const fallbackPath = path.join(thumbnailDir, `thumbnail_${stamp}.jpg`);
        await this.composeTitleThumbnail(backgrounds[0] || null, options.text || title, fallbackPath);
        variants.push({ path: fallbackPath, style: 'title', text: options.text || title });
      }
      return {
        path: variants[0].path,
        dimensions: { width: 1280, height: 720 },
        fileSize: await this.getFileSize(variants[0].path),
        source: backgrounds.length ? 'stock' : 'text',
        text: variants[0].text,
        variants,
        selectedVariant: 0
      };
    } catch (error) {
      this.logger.error('Thumbnail generation failed:', error);
      return await this.simulateThumbnailGeneration(script, style);
    }
  }

  // Real photos for a free thumbnail, most striking first: supplied images,
  // fresh stock/NASA searches (several simpler queries), then frames from the
  // video's stock clips or the rendered video. A plain gradient is the last resort.
  async collectThumbnailBackgrounds(script = {}, options = {}) {
    const want = Math.max(1, Math.min(3, Number(process.env.THUMBNAIL_VARIANTS || 3) || 3));
    const isImage = file => /\.(jpe?g|png|webp)$/i.test(String(file || ''));
    const isVideo = file => /\.(mp4|mov|webm|mkv|m4v)$/i.test(String(file || ''));
    const usable = file => fs.stat(file).then(stat => stat.isFile() && stat.size > 512).catch(() => false);
    const found = [];
    const add = async file => {
      if (file && isImage(file) && !found.includes(file) && await usable(file)) found.push(file);
    };

    for (const file of [options.backgroundImage, ...(options.backgroundImages || [])]) await add(file);

    if (found.length < want) {
      const title = script?.title || '';
      const context = options.context || '';
      const hint = String(process.env.STOCK_QUERY_HINT || '').trim()
        || (/\b(space|nasa|planet|galaxy|star|universe|black hole|mars|moon|cosmic|astronom)/i.test(`${title} ${context}`) ? 'galaxy nebula stars' : '');
      const queries = [...new Set([title, script?.thumbnailText, hint].map(query => String(query || '').trim()).filter(Boolean))];
      for (const query of queries) {
        if (found.length >= want) break;
        const stock = await this.tryStockPhotos(query, want - found.length, context).catch(() => null);
        for (const file of stock || []) await add(file);
      }
    }

    const frameDir = path.join(__dirname, '..', 'data', 'thumbnails');
    const grabFrame = async (videoPath, fraction, label) => {
      if (!isVideo(videoPath) || !(await usable(videoPath))) return;
      try {
        const duration = await getMediaDuration(videoPath).catch(() => 0);
        const at = duration > 1 ? Math.max(0.5, duration * fraction) : 1;
        await fs.mkdir(frameDir, { recursive: true });
        const framePath = path.join(frameDir, `frame_${Date.now()}_${label}.jpg`);
        await runFFmpeg(['-y', '-ss', at.toFixed(2), '-i', videoPath, '-frames:v', '1', '-q:v', '2', framePath]);
        await add(framePath);
      } catch (error) {
        this.logger.warn(`Could not grab a thumbnail frame from ${path.basename(videoPath)}: ${error.message}`);
      }
    };
    if (found.length < want) {
      const clips = [...new Set((options.videoPaths || []).filter(isVideo))].slice(0, want * 2);
      for (const [index, clip] of clips.entries()) {
        if (found.length >= want) break;
        await grabFrame(clip, 0.4, `clip${index}`);
      }
    }
    if (found.length < want && options.videoPath) {
      for (const fraction of [0.3, 0.55, 0.8]) {
        if (found.length >= want) break;
        await grabFrame(options.videoPath, fraction, `video${Math.round(fraction * 100)}`);
      }
    }

    return this.rankThumbnailBackgrounds(found);
  }

  // Thumbnails need a striking image: favour colourful, high-contrast photos.
  async rankThumbnailBackgrounds(files = []) {
    const scored = await Promise.all(files.map(async (file, order) => {
      try {
        const { channels } = await sharp(file, { failOn: 'none' }).resize(160, 90, { fit: 'cover' }).stats();
        const contrast = channels.slice(0, 3).reduce((sum, channel) => sum + channel.stdev, 0) / 3;
        const means = channels.slice(0, 3).map(channel => channel.mean);
        const colourfulness = Math.max(...means) - Math.min(...means);
        const brightness = means.reduce((sum, mean) => sum + mean, 0) / 3;
        const darkPenalty = brightness < 25 ? 40 : 0;
        return { file, order, score: contrast + colourfulness * 0.6 - darkPenalty };
      } catch (_error) {
        return { file, order, score: -1 };
      }
    }));
    return scored.filter(item => item.score >= 0)
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .map(item => item.file);
  }

  async composeCuriosityThumbnail(background, text, outputPath, style = 'impact', width = 1280, height = 720) {
    let base = null;
    if (background) {
      try {
        // Punchier than the raw photo: crop on the most "interesting" area and lift saturation/contrast.
        base = await sharp(background, { failOn: 'none' }).rotate()
          .resize(width, height, { fit: 'cover', position: 'attention' })
          .modulate({ saturation: 1.3, brightness: 1.05 })
          .linear(1.15, -12)
          .toBuffer();
      } catch (_error) { base = null; }
    }
    if (!base) {
      base = await sharp(Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><radialGradient id="g" cx="0.75" cy="0.45" r="0.8"><stop offset="0" stop-color="#f97316"/><stop offset="0.35" stop-color="#7c2d12"/><stop offset="1" stop-color="#020617"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`
      )).png().toBuffer();
    }
    const overlay = buildCuriosityOverlaySvg({ width, height, text, style });
    await sharp(base).composite([{ input: Buffer.from(overlay) }]).jpeg({ quality: 90 }).toFile(outputPath);
    return outputPath;
  }

  async composeTitleThumbnail(background, title, outputPath, width = 1280, height = 720) {
    let base = null;
    if (background) {
      try {
        base = await sharp(background, { failOn: 'none' }).rotate().resize(width, height, { fit: 'cover', position: 'attention' }).toBuffer();
      } catch (_error) { base = null; }
    }
    if (!base) {
      base = await sharp(Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><radialGradient id="g" cx="0.7" cy="0.4" r="0.9"><stop offset="0" stop-color="#3b82f6"/><stop offset="0.5" stop-color="#1e1b4b"/><stop offset="1" stop-color="#020617"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`
      )).png().toBuffer();
    }
    const overlay = buildTextOverlaySvg({ width, height, heading: title, align: 'thumbnail' });
    await sharp(base)
      .composite([{ input: Buffer.from(overlay) }])
      .jpeg({ quality: 90 })
      .toFile(outputPath);
    return outputPath;
  }

  async getFileSize(filePath) {
    const stats = await fs.stat(filePath);
    return stats.size;
  }

  // Simulation methods for when APIs are not available
  async simulateTTSGeneration(text, outputPath) {
    this.logger.info('Simulating TTS generation...');
    
    const infoPath = outputPath + '.info';
    await fs.writeFile(infoPath, JSON.stringify({
      message: 'AI TTS audio would be generated here',
      text: text.substring(0, 100) + '...',
      timestamp: new Date().toISOString()
    }, null, 2));
    
    return infoPath;
  }

  async simulateVisualAssets(prompt, style, count) {
    this.logger.info(`Simulating ${count} visual assets...`);
    
    const paths = [];
    for (let i = 0; i < count; i++) {
      const assetPath = path.join(__dirname, '..', 'data', 'assets', `visual_sim_${Date.now()}_${i}.info`);
      
      await fs.writeFile(assetPath, JSON.stringify({
        message: 'AI visual asset would be generated here',
        prompt: prompt,
        style: style,
        timestamp: new Date().toISOString()
      }, null, 2));
      
      paths.push(assetPath);
    }
    
    return paths;
  }

  async simulateVideoGeneration(script, visualAssets, audioPath, outputPath) {
    this.logger.info('Simulating video generation...');
    
    const infoPath = outputPath + '.info';
    await fs.writeFile(infoPath, JSON.stringify({
      message: 'AI video would be generated here',
      script: script.title,
      visualAssets: visualAssets.length,
      audioPath: audioPath,
      timestamp: new Date().toISOString()
    }, null, 2));
    
    return infoPath;
  }

  async simulateThumbnailGeneration(script, style) {
    this.logger.info('Simulating thumbnail generation...');
    
    const thumbnailPath = path.join(__dirname, '..', 'uploads', 'thumbnails', `thumbnail_sim_${Date.now()}.info`);
    await fs.mkdir(path.dirname(thumbnailPath), { recursive: true });
    
    await fs.writeFile(thumbnailPath, JSON.stringify({
      message: 'AI thumbnail would be generated here',
      title: script.title,
      style: style,
      timestamp: new Date().toISOString()
    }, null, 2));
    
    return {
      path: thumbnailPath,
      dimensions: { width: 1792, height: 1024 },
      fileSize: 1024,
      simulated: true
    };
  }
}

module.exports = { AIVideoGenerator, describeImageProviderError, isNoQuotaError, geminiImageQuota, buildTextOverlaySvg, buildCuriosityOverlaySvg, deriveThumbnailText, wrapWords };
