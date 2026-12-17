const { buildSearchQueries, extractSearchQuery } = require('./stock-broll-service');

// Splits narration into short "visual beats" (one shot each, ~3–7 s) so the
// picture changes with what is being said instead of one clip per section.

const WORDS_PER_SECOND = 2.5;

function envNumber(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function splitSentences(text = '') {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'“])/)
    .map(item => item.trim())
    .filter(Boolean);
}

function words(text = '') {
  return String(text || '').split(/\s+/).filter(Boolean);
}

// Long sentences are split at commas/semicolons (or by word count) so no beat
// runs past maxSeconds; short ones are merged until they reach minSeconds.
function splitIntoPhrases(sentence, maxWords) {
  const tokens = words(sentence);
  if (tokens.length <= maxWords) return [sentence];
  const phrases = [];
  let current = [];
  for (const token of tokens) {
    current.push(token);
    const atBreak = /[,;:—–]$/.test(token) && current.length >= Math.ceil(maxWords / 2);
    if (atBreak || current.length >= maxWords) {
      phrases.push(current.join(' '));
      current = [];
    }
  }
  if (current.length) {
    if (current.length < 4 && phrases.length) phrases[phrases.length - 1] += ` ${current.join(' ')}`;
    else phrases.push(current.join(' '));
  }
  return phrases;
}

const CALLOUT_UNITS = '(?:light[- ]years?|years?|million|billion|trillion|percent|%|kilometers?(?: per (?:second|hour))?|km\\/s|km\\/h|km|miles?(?: per hour)?|mph|degrees?(?: (?:Celsius|Fahrenheit))?|°[CF]|AU|astronomical units?|times|x|galaxies|stars|planets|tons?|kg|meters?|m\\/s|seconds?|minutes?|hours?|days?)';
const CALLOUT_PATTERN = new RegExp(`(?:[$~±]\\s?)?\\b\\d[\\d,]*(?:\\.\\d+)?\\s?${CALLOUT_UNITS}(?![a-z])`, 'i');

// A short on-screen stat ("4.24 light-years") for lower-third callouts.
function extractCallout(text = '') {
  const match = String(text || '').match(CALLOUT_PATTERN);
  if (!match) return null;
  const value = match[0].replace(/\s+/g, ' ').trim();
  return value.length <= 28 ? value : null;
}

function buildVisualBeats(narrationText = '', options = {}) {
  const wps = Number(options.wordsPerSecond) || WORDS_PER_SECOND;
  const minSeconds = Number(options.minSeconds) || 3;
  const maxSeconds = Number(options.maxSeconds) || 7;
  const maxWords = Math.max(4, Math.round(maxSeconds * wps));
  const minWords = Math.max(2, Math.round(minSeconds * wps));
  const context = options.context || '';

  const phrases = splitSentences(narrationText).flatMap(sentence => splitIntoPhrases(sentence, maxWords));
  const grouped = [];
  for (const phrase of phrases) {
    const last = grouped[grouped.length - 1];
    if (last && words(last).length < minWords && words(last).length + words(phrase).length <= maxWords) {
      grouped[grouped.length - 1] = `${last} ${phrase}`;
    } else {
      grouped.push(phrase);
    }
  }

  let beats = grouped.map((text, index) => {
    const { queries } = buildSearchQueries(text, context);
    return {
      index,
      text,
      seconds: Math.max(1, words(text).length / wps),
      query: queries[0],
      queries,
      keywords: extractSearchQuery(text, '', 4),
      callout: extractCallout(text)
    };
  });

  // Merge neighbouring beats when the video would need more assets than the cap.
  const maxBeats = Math.max(1, Number(options.maxBeats) || envNumber('VISUAL_MAX_ASSETS', 90));
  while (beats.length > maxBeats) {
    const merged = [];
    for (let i = 0; i < beats.length; i += 2) {
      const a = beats[i];
      const b = beats[i + 1];
      merged.push(b ? {
        ...a,
        text: `${a.text} ${b.text}`,
        seconds: a.seconds + b.seconds,
        callout: a.callout || b.callout
      } : a);
    }
    beats = merged;
  }

  // Scale estimated speaking time to the real narration length.
  const totalSeconds = Number(options.totalSeconds) || 0;
  const estimated = beats.reduce((sum, beat) => sum + beat.seconds, 0);
  if (totalSeconds > 0 && estimated > 0) {
    const scale = totalSeconds / estimated;
    beats.forEach(beat => { beat.seconds *= scale; });
  }
  // Slow narration stretches beats; split long ones so cuts stay within maxSeconds
  // (the extra shot uses the beat's alternate query for variety).
  const capped = [];
  for (const beat of beats) {
    const parts = beat.seconds > maxSeconds * 1.15 ? Math.ceil(beat.seconds / maxSeconds) : 1;
    for (let part = 0; part < parts; part++) {
      const alt = beat.queries?.length ? beat.queries[part % beat.queries.length] : beat.query;
      capped.push({ ...beat, seconds: beat.seconds / parts, query: part ? alt : beat.query, callout: part ? null : beat.callout });
    }
  }
  beats = capped;
  return beats.map((beat, index) => ({ ...beat, index }));
}

// One text-model call (optional) turning each beat into a concrete, filmable
// stock search ("astronaut floating ISS window"). Falls back to keywords.
async function refineBeatQueries(beats, aiTextService, options = {}) {
  if (!aiTextService?.isAvailable?.() || !beats.length) return beats;
  const sample = beats.slice(0, 120);
  const prompt = [
    'You pick stock-footage search terms for a narrated video.',
    `Video topic: ${options.topic || 'unknown'}.`,
    'For each numbered narration line, give 2-4 concrete, visual English keywords that a stock photo/video site would match',
    '(objects, places, phenomena; no abstract words, no people names unless famous places/spacecraft, never "subscribe", "youtube", "logo", "text").',
    'Answer ONLY a JSON array of strings, same length and order as the lines.',
    '',
    ...sample.map((beat, index) => `${index + 1}. ${beat.text.slice(0, 220)}`)
  ].join('\n');
  try {
    const raw = await aiTextService.generateText(prompt, { maxTokens: Math.min(4000, 40 * sample.length + 200), temperature: 0.3 });
    const match = String(raw || '').match(/\[[\s\S]*\]/);
    const parsed = match ? JSON.parse(match[0]) : null;
    if (!Array.isArray(parsed)) return beats;
    return beats.map((beat, index) => {
      const query = typeof parsed[index] === 'string' ? extractSearchQuery(parsed[index], '', 4) : '';
      return query ? { ...beat, query, queries: [query, ...beat.queries.filter(item => item !== query)] } : beat;
    });
  } catch (_error) {
    return beats;
  }
}

module.exports = { buildVisualBeats, refineBeatQueries, extractCallout, splitSentences };
