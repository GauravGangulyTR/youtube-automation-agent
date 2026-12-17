const fs = require('fs').promises;
const path = require('path');

const CAPTION_STYLES = {
  'kinetic-pop': {
    id: 'kinetic-pop',
    name: 'Kinetic Pop (Shorts)',
    description: 'Bold 3-word bursts with gold active-word pop-in animation for Shorts and hooks.',
    format: 'ass',
    wordsPerChunk: 3,
    uppercase: true,
    fontName: 'Arial',
    fontSize9x16: 82,
    fontSize16x9: 64,
    primaryColour: '&H00FFFFFF',
    highlightColour: '&H004DE1FF', // BGR for #FFE14D warm gold
    outlineColour: '&H00000000',
    backColour: '&H64000000',
    borderStyle: 1,
    outline: 6,
    shadow: 2,
    alignment: 2,
    marginV9x16: 340,
    marginV16x9: 95,
    popAnimation: true
  },
  'karaoke-bold': {
    id: 'karaoke-bold',
    name: 'Karaoke Bold',
    description: 'High-contrast cyan active-word highlighting with dark pill backing.',
    format: 'ass',
    wordsPerChunk: 4,
    uppercase: true,
    fontName: 'Arial',
    fontSize9x16: 74,
    fontSize16x9: 58,
    primaryColour: '&H00F2F5F8',
    highlightColour: '&H00E8FF52', // BGR for #52FFE8 mint-cyan
    outlineColour: '&H00000000',
    backColour: '&H9610131A',
    borderStyle: 3,
    outline: 8,
    shadow: 0,
    alignment: 2,
    marginV9x16: 320,
    marginV16x9: 90,
    popAnimation: false
  },
  'clean-bottom': {
    id: 'clean-bottom',
    name: 'Clean Editorial',
    description: 'Readable documentary lower-third captions suited for long-form explainers.',
    format: 'ass',
    wordsPerChunk: 7,
    uppercase: false,
    fontName: 'Arial',
    fontSize9x16: 54,
    fontSize16x9: 48,
    primaryColour: '&H00FFFFFF',
    highlightColour: '&H00FFFFFF',
    outlineColour: '&H00000000',
    backColour: '&H80000000',
    borderStyle: 1,
    outline: 3,
    shadow: 1,
    alignment: 2,
    marginV9x16: 220,
    marginV16x9: 64,
    popAnimation: false
  },
  'classic-srt': {
    id: 'classic-srt',
    name: 'Classic SRT',
    description: 'Standard subtitle track with clean bold outline.',
    format: 'srt',
    wordsPerChunk: 7,
    uppercase: false
  }
};

function listCaptionStyles() {
  return Object.values(CAPTION_STYLES).map(({ id, name, description, format }) => ({
    id,
    name,
    description,
    format
  }));
}

function getCaptionStyle(styleId = 'kinetic-pop') {
  return CAPTION_STYLES[styleId] || CAPTION_STYLES['kinetic-pop'];
}

function isValidCaptionStyle(styleId) {
  return Boolean(styleId && Object.prototype.hasOwnProperty.call(CAPTION_STYLES, styleId));
}

function srtTimestamp(seconds) {
  const ms = Math.max(0, Math.round(Number(seconds || 0) * 1000));
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  const millis = ms % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

function assTimestamp(seconds) {
  const centis = Math.max(0, Math.round(Number(seconds || 0) * 100));
  const hours = Math.floor(centis / 360000);
  const minutes = Math.floor((centis % 360000) / 6000);
  const secs = Math.floor((centis % 6000) / 100);
  const cs = centis % 100;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(value) {
  return String(value || '')
    .replaceAll('\\', '\\\\')
    .replaceAll('{', '\\{')
    .replaceAll('}', '\\}')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function buildTimedWords(scenes = [], totalDuration = 0) {
  const normalizedScenes = Array.isArray(scenes) ? scenes : [];
  const timedWords = [];

  const totalSceneDuration = normalizedScenes.reduce((sum, scene) => sum + Math.max(0.5, Number(scene?.duration || 0)), 0);
  const targetDuration = Number(totalDuration) > 0 ? Number(totalDuration) : Math.max(1, totalSceneDuration);
  const scale = totalSceneDuration > 0 ? targetDuration / totalSceneDuration : 1;

  let cursor = 0;
  for (const scene of normalizedScenes) {
    const rawText = String(scene?.scriptText || scene?.text || scene?.label || '').trim();
    const sceneDuration = Math.max(0.5, Number(scene?.duration || (targetDuration / Math.max(1, normalizedScenes.length))) * scale);
    const words = rawText.split(/\s+/).filter(Boolean);
    if (!words.length) {
      cursor += sceneDuration;
      continue;
    }

    // Weight word duration mildly by character length so longer words stay readable
    const weights = words.map(word => Math.max(2, word.replace(/[^A-Za-z0-9]/g, '').length + 1));
    const totalWeight = weights.reduce((sum, w) => sum + w, 0);

    let localCursor = cursor;
    for (let index = 0; index < words.length; index++) {
      const slice = sceneDuration * (weights[index] / totalWeight);
      const start = localCursor;
      const end = Math.min(targetDuration, localCursor + slice);
      timedWords.push({ word: words[index], start, end: Math.max(start + 0.08, end) });
      localCursor = end;
    }
    cursor += sceneDuration;
  }

  if (!timedWords.length) {
    const fallback = 'Watch the full video for more.'.split(' ');
    const step = targetDuration / fallback.length;
    fallback.forEach((word, index) => {
      timedWords.push({ word, start: index * step, end: (index + 1) * step });
    });
  }

  return timedWords;
}

function chunkTimedWords(timedWords, wordsPerChunk = 3) {
  const chunks = [];
  const size = Math.max(1, Number(wordsPerChunk) || 3);
  for (let index = 0; index < timedWords.length; index += size) {
    const group = timedWords.slice(index, index + size);
    if (!group.length) continue;
    chunks.push({
      words: group,
      start: group[0].start,
      end: group[group.length - 1].end
    });
  }
  return chunks;
}

function buildSRT(scenes, totalDuration, options = {}) {
  const style = getCaptionStyle(options.styleId || 'classic-srt');
  const timedWords = buildTimedWords(scenes, totalDuration);
  const chunks = chunkTimedWords(timedWords, options.wordsPerChunk || style.wordsPerChunk || 7);

  return chunks.map((chunk, index) => {
    const text = chunk.words.map(item => item.word).join(' ');
    const end = Math.max(chunk.start + 0.4, chunk.end);
    return `${index + 1}\n${srtTimestamp(chunk.start)} --> ${srtTimestamp(end)}\n${text}\n`;
  }).join('\n');
}

// Average advance width of Arial Bold glyphs as a fraction of the font size.
// Deliberately conservative (wide) so the fit check errs toward smaller text.
function charWidthEm(char) {
  if (char === ' ') return 0.3;
  if (/[MW@%]/.test(char)) return 0.95;
  if (/[A-Z0-9#&?]/.test(char)) return 0.74;
  if (/[mw]/.test(char)) return 0.9;
  if (/[ijl.,;:'!|]/.test(char)) return 0.3;
  if (/[a-z]/.test(char)) return 0.6;
  return 0.65;
}

function estimateTextWidth(text, fontSize) {
  return [...String(text || '')].reduce((sum, char) => sum + charWidthEm(char), 0) * Number(fontSize || 0);
}

function wrapCaptionWords(words = [], maxChars = 20) {
  const lines = [];
  let current = '';
  for (const word of words) {
    if (current && current.length + 1 + word.length > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

// Vertical (9:16) caption layout: at most `maxLines` lines of ~maxChars and a
// font size that keeps the widest line (including the active-word pop scale)
// inside the frame minus side margins. Bottom margin keeps text out of the
// YouTube Shorts UI (bottom ~20%) in the lower-middle of the frame.
function verticalCaptionLayout(style, width = 1080, height = 1920) {
  const maxChars = Math.max(10, Number(process.env.SHORTS_CAPTION_MAX_CHARS) || (style.uppercase ? 18 : 22));
  const marginH = Math.round(width * 0.07);
  const popScale = style.popAnimation ? 1.12 : 1;
  const baseFont = Math.round((style.fontSize9x16 || 76) * (width / 1080));
  return {
    maxChars,
    maxLines: 2,
    marginH,
    marginV: Math.round(height * 0.27),
    usableWidth: width - marginH * 2,
    popScale,
    baseFont
  };
}

function fitFontSize(lines, baseFont, usableWidth, popScale = 1, outline = 0) {
  const widest = Math.max(1, ...lines.map(line => estimateTextWidth(line, 1)));
  const fit = Math.floor((usableWidth - outline * 2) / (widest * popScale));
  return Math.max(28, Math.min(baseFont, fit));
}

// Groups timed words into on-screen chunks that wrap into <= maxLines lines.
function chunkWordsForLayout(timedWords, layout, uppercase, wordsPerChunk) {
  const chunks = [];
  let group = [];
  const fits = candidate => wrapCaptionWords(candidate.map(item => (uppercase ? item.word.toUpperCase() : item.word)), layout.maxChars).length <= layout.maxLines;
  for (const item of timedWords) {
    const candidate = [...group, item];
    if (group.length && (candidate.length > wordsPerChunk || !fits(candidate))) {
      chunks.push(group);
      group = [item];
    } else {
      group = candidate;
    }
    // End a caption at sentence punctuation so phrases read naturally.
    if (/[.!?]$/.test(item.word) && group.length >= 2) {
      chunks.push(group);
      group = [];
    }
  }
  if (group.length) chunks.push(group);
  return chunks.map(words => ({ words, start: words[0].start, end: words[words.length - 1].end }));
}

function buildKineticASS(scenes, totalDuration, options = {}) {
  const style = getCaptionStyle(options.styleId || 'kinetic-pop');
  const width = Number(options.width || 1080);
  const height = Number(options.height || 1920);
  const vertical = height >= width;
  const layout = vertical ? verticalCaptionLayout(style, width, height) : null;
  const fontSize = vertical ? layout.baseFont : (style.fontSize16x9 || 56);
  const marginV = vertical ? layout.marginV : (style.marginV16x9 || 80);
  const marginH = vertical ? layout.marginH : 110;

  const timedWords = buildTimedWords(scenes, totalDuration);
  const chunks = vertical
    ? chunkWordsForLayout(timedWords, layout, style.uppercase, Math.max(style.wordsPerChunk || 3, 6))
    : chunkTimedWords(timedWords, style.wordsPerChunk || 3);

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${style.fontName || 'Arial'},${fontSize},${style.primaryColour || '&H00FFFFFF'},${style.highlightColour || '&H004DE1FF'},${style.outlineColour || '&H00000000'},${style.backColour || '&H64000000'},-1,0,0,0,100,100,0,0,${style.borderStyle || 1},${style.outline ?? 5},${style.shadow ?? 2},${style.alignment || 2},${marginH},${marginH},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ];

  const events = [];
  const hasWordHighlight = style.highlightColour && style.highlightColour !== style.primaryColour;
  const outline = Number(style.outline ?? 5);

  for (const chunk of chunks) {
    const tokens = chunk.words.map(item => (style.uppercase ? item.word.toUpperCase() : item.word));
    // Vertical: manual line breaks (<= 2 lines) and a per-caption font size
    // that keeps the widest line inside the safe width (WrapStyle 2 = no auto wrap).
    let lineOf = tokens.map(() => 0);
    let sizeTag = '';
    if (vertical) {
      const lines = wrapCaptionWords(tokens, layout.maxChars);
      let wordIndex = 0;
      lineOf = [];
      lines.forEach((line, lineIndex) => {
        line.split(' ').forEach(() => { lineOf[wordIndex++] = lineIndex; });
      });
      const fitted = fitFontSize(lines, fontSize, layout.usableWidth, layout.popScale, outline);
      if (fitted !== fontSize) sizeTag = `{\\fs${fitted}}`;
    }
    const joinTokens = rendered => rendered.map((token, index) => (
      index === 0 ? token : `${lineOf[index] !== lineOf[index - 1] ? '\\N' : ' '}${token}`
    )).join('');

    if (!hasWordHighlight) {
      const lineText = joinTokens(tokens.map(escapeAssText));
      events.push(`Dialogue: 0,${assTimestamp(chunk.start)},${assTimestamp(chunk.end)},Default,,0,0,0,,${sizeTag}${lineText}`);
      continue;
    }

    // Emit one tightly synced event per spoken word in the chunk so the active
    // word pops in size and shifts to the accent color cleanly across FFmpeg builds.
    for (let activeIndex = 0; activeIndex < chunk.words.length; activeIndex++) {
      const current = chunk.words[activeIndex];
      const next = chunk.words[activeIndex + 1];
      const eventStart = current.start;
      const eventEnd = next ? next.start : Math.max(current.start + 0.12, chunk.end);
      const popTag = style.popAnimation
        ? '{\\fscx96\\fscy96\\t(0,85,\\fscx104\\fscy104)\\t(85,150,\\fscx100\\fscy100)}'
        : '';

      const renderedWords = joinTokens(tokens.map((word, wordIndex) => {
        const token = escapeAssText(word);
        if (wordIndex === activeIndex) {
          const activePop = style.popAnimation ? '\\fscx112\\fscy112' : '';
          return `{\\c${style.highlightColour}${activePop}}${token}{\\r${sizeTag ? sizeTag.slice(1, -1) : ''}}`;
        }
        return token;
      }));

      events.push(
        `Dialogue: 0,${assTimestamp(eventStart)},${assTimestamp(eventEnd)},Default,,0,0,0,,${sizeTag}${popTag}${renderedWords}`
      );
    }
  }

  return `${header.join('\n')}\n${events.join('\n')}\n`;
}

// Returns the vertical caption layout (lines + font size per on-screen caption)
// so callers/tests can verify nothing overflows the frame.
function layoutVerticalCaptions(scenes, totalDuration, options = {}) {
  const style = getCaptionStyle(options.styleId || 'kinetic-pop');
  const width = Number(options.width || 1080);
  const height = Number(options.height || 1920);
  const layout = verticalCaptionLayout(style, width, height);
  const timedWords = buildTimedWords(scenes, totalDuration);
  const chunks = chunkWordsForLayout(timedWords, layout, style.uppercase, Math.max(style.wordsPerChunk || 3, 6));
  return {
    ...layout,
    width,
    height,
    captions: chunks.map(chunk => {
      const tokens = chunk.words.map(item => (style.uppercase ? item.word.toUpperCase() : item.word));
      const lines = wrapCaptionWords(tokens, layout.maxChars);
      return {
        start: chunk.start,
        end: chunk.end,
        lines,
        fontSize: fitFontSize(lines, layout.baseFont, layout.usableWidth, layout.popScale, Number(style.outline ?? 5))
      };
    })
  };
}

function escapeFFmpegFilterPath(filePath) {
  return path.resolve(filePath)
    .replaceAll('\\', '/')
    .replace(/^([A-Za-z]):/, '$1\\:')
    .replaceAll("'", "\\'");
}

function buildBurnFilter(captionsPath, styleId = 'kinetic-pop') {
  const escaped = escapeFFmpegFilterPath(captionsPath);
  const ext = path.extname(captionsPath).toLowerCase();
  if (ext === '.ass' || (isValidCaptionStyle(styleId) && getCaptionStyle(styleId).format === 'ass' && ext !== '.srt')) {
    return `ass='${escaped}'`;
  }
  return `subtitles='${escaped}':force_style='FontName=Arial,FontSize=18,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=3,Shadow=1,Alignment=2,MarginV=170'`;
}

async function writeCaptionArtifacts(scenes, totalDuration, basePathWithoutExt, options = {}) {
  const style = getCaptionStyle(options.styleId || 'kinetic-pop');
  await fs.mkdir(path.dirname(basePathWithoutExt), { recursive: true });

  const srtPath = `${basePathWithoutExt}.srt`;
  const srtContent = buildSRT(scenes, totalDuration, { styleId: style.id });
  await fs.writeFile(srtPath, srtContent, 'utf8');

  let assPath = null;
  if (style.format === 'ass') {
    assPath = `${basePathWithoutExt}.ass`;
    const assContent = buildKineticASS(scenes, totalDuration, {
      styleId: style.id,
      width: options.width,
      height: options.height
    });
    await fs.writeFile(assPath, assContent, 'utf8');
  }

  return {
    styleId: style.id,
    srtPath,
    assPath,
    burnPath: assPath || srtPath,
    burnFilter: buildBurnFilter(assPath || srtPath, style.id)
  };
}

module.exports = {
  CAPTION_STYLES,
  listCaptionStyles,
  getCaptionStyle,
  isValidCaptionStyle,
  buildTimedWords,
  buildSRT,
  buildKineticASS,
  layoutVerticalCaptions,
  estimateTextWidth,
  wrapCaptionWords,
  buildBurnFilter,
  escapeFFmpegFilterPath,
  writeCaptionArtifacts
};
