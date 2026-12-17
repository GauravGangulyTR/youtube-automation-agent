const OpenAI = require('openai');
const { Logger } = require('./logger');
const { describeNetworkError, isNetworkError } = require('./network');

const GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
];
const GEMINI_DEFAULT_MODEL = GEMINI_MODELS[0];
// Floor for the single retry after a thinking model exhausts a small budget.
const GEMINI_THINKING_RETRY_MIN_TOKENS = 1024;
const RATE_LIMIT_MAX_DELAY_MS = 120000;

function envInt(name, fallback) {
  const value = Number.parseInt(process.env[name], 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function isRateLimitError(error) {
  if (!error) return false;
  const message = String(error.message || '');
  if (/insufficient_quota|billing/i.test(message)) return false;
  const status = error.status ?? error.code ?? error.response?.status;
  if (Number(status) === 429) return true;
  return /RESOURCE_EXHAUSTED|rate.?limit|too many requests/i.test(message);
}

// Server overload (Gemini 503 "high demand"), gateway errors and flaky
// networks are temporary: retry them with backoff instead of falling back to
// template content on the first hiccup.
function isTransientError(error) {
  if (!error) return false;
  const status = Number(error.status ?? error.response?.status ?? (Number.isFinite(Number(error.code)) ? error.code : NaN));
  if ([500, 502, 503, 504].includes(status)) return true;
  const code = String(error.code || error.cause?.code || '');
  if (/^(ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EPIPE|UND_ERR_\w+|AI_REQUEST_TIMEOUT)$/.test(code)) return true;
  if (isNetworkError(error)) return true;
  const message = `${error.message || ''} ${error.cause?.message || ''}`;
  return /\bUNAVAILABLE\b|high demand|overloaded|try again later|fetch failed|socket hang up|network error|timed? ?out|INTERNAL|Bad Gateway|Service Unavailable|Gateway Timeout/i.test(message);
}

// Errors where trying a different model can help (quota, overload, network,
// unknown model, empty output) — not content/safety blocks.
function isFallbackWorthy(error) {
  if (!error) return false;
  if (isRateLimitError(error) || isTransientError(error)) return true;
  const status = Number(error.status ?? error.response?.status);
  if ([401, 403, 404].includes(status)) return true;
  return /insufficient_quota|billing|quota|not found|is not supported|returned an empty response|No AI text provider/i.test(String(error.message || ''));
}

// Best installed Ollama model for long-form writing that still fits a 6 GB
// laptop GPU (Q4 8B ≈ 5 GB). Falls back to the largest installed chat model
// under OLLAMA_MAX_MODEL_GB.
const LOCAL_MODEL_PREFERENCE = ['qwen3:8b', 'llama3.1:8b', 'qwen2.5:7b', 'gemma3:4b', 'qwen3:4b', 'llama3.2:3b', 'llama3.2', 'phi4-mini', 'gemma3:1b', 'llama3.2:1b'];

function pickLocalModel(models = []) {
  const maxBytes = Number(process.env.OLLAMA_MAX_MODEL_GB || 6.5) * 1024 ** 3;
  const usable = models
    .filter(item => item && item.name && !/embed|bge|nomic|minilm|whisper|llava|vision/i.test(item.name))
    .filter(item => !(Number(item.size) > maxBytes));
  if (!usable.length) return null;
  const names = usable.map(item => item.name);
  for (const preferred of LOCAL_MODEL_PREFERENCE) {
    const match = names.find(name => name === preferred || name === `${preferred}:latest` || name.startsWith(`${preferred}-`));
    if (match) return match;
  }
  return usable.slice().sort((a, b) => Number(b.size || 0) - Number(a.size || 0))[0].name;
}

function withTimeout(promise, ms, label) {
  if (!(ms > 0)) return promise;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`${label || 'AI request'} timed out after ${Math.round(ms / 1000)}s`);
      error.code = 'AI_REQUEST_TIMEOUT';
      reject(error);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Gemini puts "retryDelay": "17s" in the error details; OpenAI-compatible
// APIs send a Retry-After header (seconds).
function rateLimitDelayMs(error) {
  const headers = error?.headers || error?.response?.headers;
  let retryAfter = null;
  if (headers) {
    retryAfter = typeof headers.get === 'function' ? headers.get('retry-after') : headers['retry-after'];
  }
  const seconds = Number.parseFloat(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const match = /retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i.exec(String(error?.message || ''))
    || /retry in (\d+(?:\.\d+)?)\s*s/i.exec(String(error?.message || ''));
  return match ? Number.parseFloat(match[1]) * 1000 : null;
}

const PROVIDERS = {
  openai: {
    name: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.2-sol',
    models: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
    envKey: 'OPENAI_API_KEY',
  },
  openrouter: {
    name: 'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-6.2-sol',
    models: [
      'openai/gpt-6.2-sol',
      'anthropic/claude-fable-5.2',
      'anthropic/claude-sonnet-5.5',
      'google/gemini-4-hydrogen',
      'moonshotai/kimi-k3.1-pro',
      'z-ai/glm-5.3',
      'deepseek/deepseek-v4.1-flash',
      'minimax/minimax-m3.1-flash',
    ],
    envKey: 'OPENROUTER_API_KEY',
  },
  kimi: {
    name: 'Kimi (Moonshot AI)',
    baseURL: 'https://api.moonshot.ai/v1',
    defaultModel: 'kimi-k3.1-pro',
    models: ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3'],
    envKey: 'MOONSHOT_API_KEY',
  },
  mimo: {
    name: 'MiMo (Xiaomi)',
    baseURL: 'https://api.xiaomimimo.com/v1',
    defaultModel: 'mimo-v2.6-pro',
    models: ['mimo-v2.6-pro', 'mimo-v2.6-flash', 'mimo-v2.6-pro-ultraspeed'],
    envKey: 'MIMO_API_KEY',
  },
  glm: {
    name: 'GLM (Zhipu AI)',
    baseURL: 'https://api.z.ai/api/paas/v4/',
    defaultModel: 'glm-5.3',
    models: ['glm-5.3', 'glm-5.3-flash', 'glm-5.3-prime'],
    envKey: 'GLM_API_KEY',
  },
  deepseek: {
    name: 'DeepSeek',
    baseURL: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    models: ['deepseek-flash', 'deepseek-v4-pro'],
    envKey: 'DEEPSEEK_API_KEY',
  },
  minimax: {
    name: 'MiniMax',
    baseURL: 'https://api.minimax.io/v1',
    defaultModel: 'MiniMax-M3.1-Flash',
    models: ['MiniMax-M3.1-Flash', 'MiniMax-M3'],
    // MINIMAX_API_KEY already selects MiniMax H3 video; reusing it here would
    // silently switch Gemini users with a video key over to MiniMax text.
    envKey: 'MINIMAX_TEXT_API_KEY',
  },
  ollama: {
    name: 'Ollama (Local)',
    baseURL: 'http://127.0.0.1:11434/v1',
    // 8B-class default fits a 6-8 GB GPU; llama3.3 is 70B and needs ~40 GB.
    defaultModel: 'qwen3:8b',
    models: ['qwen3:8b', 'gemma3:4b', 'llama3.1:8b', 'qwen3:14b', 'gemma3:12b', 'llama3.3'],
    envKey: 'OLLAMA_MODEL',
    baseURLEnvKey: 'OLLAMA_BASE_URL',
    local: true,
  },
  local_llm: {
    name: 'Local OpenAI-Compatible (LM Studio / vLLM)',
    baseURL: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    models: ['local-model'],
    envKey: 'LOCAL_LLM_BASE_URL',
    baseURLEnvKey: 'LOCAL_LLM_BASE_URL',
    local: true,
  },
};

class AITextService {
  constructor(credentials = {}) {
    this.logger = new Logger('AITextService');
    this.client = null;
    this.gemini = null;
    this.model = null;
    this.providerName = null;
    this.sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    this.lastGrounding = null;

    this._init(credentials);
  }

  get searchGroundingEnabled() {
    return Boolean(this.gemini) && /^(1|true|yes|on)$/i.test(String(process.env.GEMINI_SEARCH_GROUNDING || ''));
  }

  // Retries 429 / RESOURCE_EXHAUSTED with exponential backoff, honouring the
  // provider's suggested delay, plus temporary 5xx / network failures. Every
  // attempt is bounded by AI_REQUEST_TIMEOUT_MS so a dead connection cannot
  // stall a pipeline stage for minutes.
  async _withRateLimitRetry(operation) {
    const maxRetries = envInt('AI_RATE_LIMIT_MAX_RETRIES', 3);
    const baseMs = envInt('AI_RATE_LIMIT_BASE_MS', 15000);
    const transientRetries = envInt('AI_TRANSIENT_MAX_RETRIES', 3);
    const transientBaseMs = envInt('AI_TRANSIENT_BASE_MS', 5000);
    const timeoutMs = envInt('AI_REQUEST_TIMEOUT_MS', 90000);
    let transientAttempts = 0;
    for (let attempt = 0; ; attempt++) {
      try {
        return await withTimeout(Promise.resolve().then(operation), timeoutMs, `${this.providerName || 'AI'} request`);
      } catch (error) {
        if (!isRateLimitError(error) && isTransientError(error) && transientAttempts < transientRetries) {
          const delay = Math.min(transientBaseMs * 2 ** transientAttempts, RATE_LIMIT_MAX_DELAY_MS);
          transientAttempts++;
          this.logger.warn(`${this.providerName || 'AI provider'} temporarily unavailable (${describeNetworkError(error).slice(0, 160)}); retry ${transientAttempts}/${transientRetries} in ${Math.round(delay / 1000)}s`);
          await this.sleep(delay);
          continue;
        }
        if (!isRateLimitError(error) || attempt >= maxRetries || /per.?day|PerDay|daily/i.test(String(error.message || ''))) {
          throw error;
        }
        const suggested = rateLimitDelayMs(error);
        const delay = Math.min(suggested ?? baseMs * 2 ** attempt, RATE_LIMIT_MAX_DELAY_MS);
        this.logger.warn(`${this.providerName || 'AI provider'} rate limited; retry ${attempt + 1}/${maxRetries} in ${Math.round(delay / 1000)}s`);
        await this.sleep(delay);
      }
    }
  }

  // Secondary Gemini models (each has its own free-tier quota bucket) tried
  // in order once the primary has exhausted its retries.
  // GEMINI_FALLBACK_MODEL accepts a comma-separated list; off disables it.
  get geminiFallbackModels() {
    const configured = String(process.env.GEMINI_FALLBACK_MODEL || '').trim();
    if (/^(off|none|false)$/i.test(configured)) return [];
    const list = (configured || 'gemini-3.8-flash,gemini-3.5-flash-lite').split(',').map(item => item.trim()).filter(Boolean);
    return [...new Set(list)];
  }

  get geminiFallbackModel() {
    return this.geminiFallbackModels[0] || null;
  }

  async _geminiGenerate(request, grounding) {
    if (!grounding) {
      return this._withRateLimitRetry(() => this.gemini.models.generateContent(request));
    }
    const groundedRequest = { ...request, config: { ...request.config, tools: [{ googleSearch: {} }] } };
    try {
      const response = await this._withRateLimitRetry(() => this.gemini.models.generateContent(groundedRequest));
      this.lastGrounding = this._extractGrounding(response);
      return response;
    } catch (error) {
      // Grounding is a paid-tier tool on most keys; never let it block a run.
      this.logger.warn(`Google Search grounding unavailable (${error.message}); retrying without grounding`);
      this.lastGrounding = null;
      return this._withRateLimitRetry(() => this.gemini.models.generateContent(request));
    }
  }

  _extractGrounding(response) {
    const metadata = response?.candidates?.[0]?.groundingMetadata;
    if (!metadata) return null;
    const sources = [];
    const seen = new Set();
    for (const chunk of metadata.groundingChunks || []) {
      const uri = chunk?.web?.uri;
      if (!uri || seen.has(uri)) continue;
      seen.add(uri);
      sources.push({ url: uri, title: chunk.web.title || chunk.web.domain || uri });
    }
    return { queries: metadata.webSearchQueries || [], sources };
  }

  _init(credentials) {
    const provider = credentials.aiProvider?.provider;
    const apiKey = credentials.aiProvider?.apiKey;
    const model = credentials.aiProvider?.model;
    const customBaseURL = credentials.aiProvider?.baseURL;

    if (provider && PROVIDERS[provider] && (apiKey || PROVIDERS[provider].local)) {
      const preset = PROVIDERS[provider];
      const effectiveBaseURL = customBaseURL || (preset.baseURLEnvKey ? process.env[preset.baseURLEnvKey] : null) || preset.baseURL;
      return this._initOpenAICompatible(
        { ...preset, baseURL: effectiveBaseURL },
        apiKey || (preset.local ? 'local-no-key' : ''),
        model || process.env.AI_MODEL
      );
    }

    if (credentials.openai?.apiKey) {
      return this._initOpenAICompatible(
        PROVIDERS.openai,
        credentials.openai.apiKey,
        credentials.openai.model || process.env.OPENAI_MODEL || process.env.AI_MODEL
      );
    }

    for (const [id, preset] of Object.entries(PROVIDERS)) {
      const envVal = process.env[preset.envKey];
      const localBaseVal = preset.local && preset.baseURLEnvKey ? process.env[preset.baseURLEnvKey] : null;
      if (envVal || localBaseVal) {
        const effectiveBaseURL = localBaseVal || preset.baseURL;
        const effectiveKey = preset.local ? (process.env.LOCAL_LLM_API_KEY || 'local-no-key') : envVal;
        const envModel =
          (id === 'openai' ? process.env.OPENAI_MODEL : null) ||
          (id === 'ollama' ? process.env.OLLAMA_MODEL : null) ||
          (id === 'local_llm' ? process.env.LOCAL_LLM_MODEL : null) ||
          process.env.AI_MODEL;
        return this._initOpenAICompatible({ ...preset, baseURL: effectiveBaseURL }, effectiveKey, envModel);
      }
    }

    const geminiKey = credentials.gemini?.apiKey || process.env.GEMINI_API_KEY;
    if (geminiKey) {
      return this._initGemini(geminiKey, credentials.gemini?.model || process.env.GEMINI_MODEL || process.env.AI_MODEL);
    }

    this.logger.warn('No AI text provider configured — text generation unavailable');
  }

  _initOpenAICompatible(preset, apiKey, model) {
    this.client = new OpenAI({
      apiKey,
      baseURL: preset.baseURL,
      timeout: envInt('AI_REQUEST_TIMEOUT_MS', 90000),
      maxRetries: 0
    });
    this.model = model || preset.defaultModel;
    this.providerName = preset.name;
    this.logger.info(`${preset.name} initialized (model: ${this.model})`);
  }

  _initGemini(apiKey, model) {
    try {
      const { GoogleGenAI } = require('@google/genai');
      this.gemini = new GoogleGenAI({ apiKey });
      this.model = model || GEMINI_DEFAULT_MODEL;
      this.providerName = 'Google Gemini';
      this.logger.info(`Gemini initialized (model: ${this.model})`);
    } catch (error) {
      this.logger.error('Failed to initialize Gemini:', error.message);
    }
  }

  async generateText(prompt, options = {}) {
    this.lastSource = null;
    try {
      const text = await this._generatePrimary(prompt, options);
      if (!this.lastSource) {
        this.lastSource = { provider: this.providerName, model: options.model || this.model, local: this.isLocalProvider };
      }
      this.lastError = null;
      return text;
    } catch (error) {
      this.lastError = { message: describeNetworkError(error), network: isNetworkError(error), at: new Date().toISOString() };
      if (options.noLocalFallback || this.isLocalProvider || !isFallbackWorthy(error)) throw error;
      const local = await this._resolveLocalFallback();
      if (!local) throw error;
      this.logger.warn(`${this.providerName} failed (${describeNetworkError(error).slice(0, 160)}); falling back to local Ollama model ${local.model}`);
      try {
        const text = await this._generateLocal(local, prompt, options);
        this.lastError = null;
        return text;
      } catch (localError) {
        this.logger.warn(`Local Ollama fallback failed: ${describeNetworkError(localError)}`);
        throw error;
      }
    }
  }

  get isLocalProvider() {
    return /Ollama|Local/i.test(this.providerName || '');
  }

  // Short hint for the dashboard when every AI writer failed.
  localFallbackHint() {
    if (/^(off|none|false|0)$/i.test(String(process.env.OLLAMA_FALLBACK_MODEL || 'auto').trim())) {
      return 'enable the local writer (OLLAMA_FALLBACK_MODEL=auto) and start Ollama';
    }
    const cached = this._localFallback?.value;
    return cached ? `check Ollama (${cached.model}) is still running` : 'start Ollama (ollama serve; ollama pull qwen3:8b)';
  }

  // Last-resort fallback to the user's own Ollama install (free, offline).
  // OLLAMA_FALLBACK_MODEL=auto (default) picks the best installed model that
  // fits a small laptop GPU; set a model name to force one, or off to disable.
  async _resolveLocalFallback() {
    const configured = String(process.env.OLLAMA_FALLBACK_MODEL || 'auto').trim();
    if (/^(off|none|false|0)$/i.test(configured)) return null;
    const baseURL = String(process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434/v1').replace(/\/+$/, '');
    if (this._localFallback && this._localFallback.checkedAt > Date.now() - 300000) return this._localFallback.value;
    let value = null;
    try {
      const response = await withTimeout(
        fetch(`${baseURL.replace(/\/v1$/, '')}/api/tags`),
        envInt('OLLAMA_PROBE_TIMEOUT_MS', 2500),
        'Ollama probe'
      );
      if (response.ok) {
        const data = await response.json();
        const model = /^auto$/i.test(configured) ? pickLocalModel(data.models || []) : configured;
        if (model) value = { model, baseURL };
      }
    } catch (_error) {
      value = null;
    }
    this._localFallback = { checkedAt: Date.now(), value };
    return value;
  }

  async _generateLocal(local, prompt, options = {}) {
    if (!this._localClient || this._localClient.baseURL !== local.baseURL) {
      this._localClient = new OpenAI({
        apiKey: process.env.LOCAL_LLM_API_KEY || 'local-no-key',
        baseURL: local.baseURL,
        timeout: envInt('OLLAMA_FALLBACK_TIMEOUT_MS', 600000),
        maxRetries: 0
      });
    }
    const response = await this._localClient.chat.completions.create({
      model: local.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: options.temperature ?? 0.7,
      max_tokens: Math.max(options.maxTokens || 2048, 1024)
    });
    const content = response?.choices?.[0]?.message?.content;
    const text = typeof content === 'string' ? content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() : '';
    if (!text) throw new Error(`Ollama model ${local.model} returned an empty response`);
    this.lastSource = { provider: 'Ollama (local)', model: local.model, local: true };
    return text;
  }

  // Direct call to the local Ollama fallback (used for chunked script writing
  // when the cloud model failed). Returns null when no local model is running.
  async generateLocalText(prompt, options = {}) {
    if (this.isLocalProvider && this.client) return this.generateText(prompt, { ...options, noLocalFallback: true });
    const local = await this._resolveLocalFallback();
    if (!local) return null;
    return this._generateLocal(local, prompt, options);
  }

  async hasLocalWriter() {
    if (this.isLocalProvider && this.client) return true;
    return Boolean(await this._resolveLocalFallback());
  }

  async _generatePrimary(prompt, options = {}) {
    const model = options.model || this.model;
    const maxTokens = options.maxTokens || 2048;
    const temperature = options.temperature ?? 0.7;

    if (this.gemini) {
      const config = { maxOutputTokens: maxTokens };
      if (!/^gemini-(?:3\.(?:[5-9]|\d{2,})|[4-9]|\d{2,})[.-]/.test(model)) config.temperature = temperature;
      const grounding = Boolean(options.grounding) && this.searchGroundingEnabled;
      if (!grounding) this.lastGrounding = null;
      let response;
      let usedModel = model;
      try {
        response = await this._geminiGenerate({ model, contents: prompt, config }, grounding);
      } catch (error) {
        if (!isFallbackWorthy(error)) throw error;
        let lastError = error;
        for (const fallback of this.geminiFallbackModels.filter(item => item !== model)) {
          this.logger.warn(`Gemini ${usedModel} unavailable (${describeNetworkError(lastError).slice(0, 160)}); trying fallback model ${fallback}`);
          const fallbackConfig = { maxOutputTokens: maxTokens };
          if (!/^gemini-(?:3\.(?:[5-9]|\d{2,})|[4-9]|\d{2,})[.-]/.test(fallback)) fallbackConfig.temperature = temperature;
          usedModel = fallback;
          try {
            response = await this._geminiGenerate({ model: fallback, contents: prompt, config: fallbackConfig }, grounding);
            break;
          } catch (fallbackError) {
            lastError = fallbackError;
            if (!isFallbackWorthy(fallbackError)) throw fallbackError;
          }
        }
        if (!response) throw lastError;
      }
      let text = response && response.text;

      // Thinking models (gemini-3.x flash/pro) count thoughts against
      // maxOutputTokens, so a small budget can be spent before any text is
      // written. Retry once with room for the thoughts plus the answer.
      if (!this._hasText(text) && this._geminiFinishReason(response) === 'MAX_TOKENS') {
        const retryTokens = Math.max(maxTokens * 4, GEMINI_THINKING_RETRY_MIN_TOKENS);
        response = await this._geminiGenerate({
          model: usedModel,
          contents: prompt,
          config: { ...config, maxOutputTokens: retryTokens },
        }, grounding);
        text = response && response.text;
      }

      if (!this._hasText(text)) {
        throw new Error(this._geminiEmptyResponseMessage(response));
      }
      this.lastSource = { provider: 'Google Gemini', model: usedModel, local: false };
      return text;
    }

    if (!this.client) {
      throw new Error('No AI text provider configured');
    }

    const params = {
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature,
    };

    const tokenParams = [
      { max_completion_tokens: maxTokens },
      { max_tokens: maxTokens },
    ];

    let lastError = null;
    for (let index = 0; index < tokenParams.length; index++) {
      const request = { ...params, ...tokenParams[index] };
      try {
        const response = await this._withRateLimitRetry(() => this.client.chat.completions.create(request));
        return this._extractContent(response);
      } catch (error) {
        lastError = error;
        const message = error?.message || '';
        const unsupportedTemperature =
          error?.status === 400 &&
          /temperature/i.test(message) &&
          /(unsupported value|does not support|only the default)/i.test(message);

        if (unsupportedTemperature) {
          const { temperature: _temperature, ...withoutTemperature } = request;
          try {
            const response = await this._withRateLimitRetry(() => this.client.chat.completions.create(withoutTemperature));
            return this._extractContent(response);
          } catch (retryError) {
            lastError = retryError;
          }
        }

        // Older models and some providers reject max_completion_tokens with a
        // 400; retry with the legacy max_tokens spelling. This also applies if
        // the temperature-compatible retry exposed the token incompatibility.
        if (
          index === 0 &&
          lastError?.status === 400 &&
          /max(_completion)?_tokens/i.test(lastError.message || '')
        ) {
          continue;
        }
        throw lastError;
      }
    }

    throw lastError;
  }

  _hasText(text) {
    return typeof text === 'string' && text.trim().length > 0;
  }

  _geminiFinishReason(response) {
    return response?.candidates?.[0]?.finishReason || null;
  }

  _geminiEmptyResponseMessage(response) {
    const finishReason = this._geminiFinishReason(response);
    const blockReason = response?.promptFeedback?.blockReason;
    if (finishReason === 'MAX_TOKENS') {
      const thoughts = response?.usageMetadata?.thoughtsTokenCount;
      return `${this.providerName} spent its whole output budget${thoughts ? ` (${thoughts} thinking tokens)` : ''} before writing any text. Raise maxTokens, or choose a model that does not think, such as gemini-3.5-flash-lite.`;
    }
    if (blockReason || ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'].includes(finishReason)) {
      return `${this.providerName} blocked the response (${blockReason || finishReason}). Rephrase the prompt or topic and try again.`;
    }
    return `${this.providerName} returned an empty response${finishReason ? ` (finishReason: ${finishReason})` : ''}. Check the API key and model quota — free-tier Gemini keys are rate-limited and can return empty output.`;
  }

  _extractContent(response) {
    const content =
      response &&
      response.choices &&
      response.choices[0] &&
      response.choices[0].message
        ? response.choices[0].message.content
        : null;

    if (typeof content !== 'string' || !content.trim()) {
      // A null/empty body used to surface as cryptic "Unexpected end of JSON input"
      // in the agents' JSON parsers. Report the real cause instead.
      throw new Error(
        `${this.providerName} returned an empty response. Check the API key and model quota.`
      );
    }
    return content;
  }

  isAvailable() {
    return !!(this.client || this.gemini);
  }
}

module.exports = { AITextService, PROVIDERS, GEMINI_MODELS, GEMINI_DEFAULT_MODEL, isRateLimitError, isTransientError, rateLimitDelayMs, pickLocalModel };
