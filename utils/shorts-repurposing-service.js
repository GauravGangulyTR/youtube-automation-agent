const fs = require('fs').promises;
const path = require('path');
const { runFFmpeg, getMediaDuration } = require('./ffmpeg');
const { Logger } = require('./logger');
const {
  isValidCaptionStyle,
  buildBurnFilter,
  writeCaptionArtifacts,
  buildSRT
} = require('./kinetic-captions-service');

const LAYOUTS = new Set(['blur', 'crop', 'stacked']);

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, Number(value) || minimum));
}

function sentence(value = '') {
  return String(value).trim().split(/(?<=[.!?])\s+/)[0]?.trim() || '';
}

function truncate(value, maximum) {
  const normalized = String(value || '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= maximum) return normalized;
  return `${normalized.slice(0, Math.max(0, maximum - 1)).trim()}…`;
}

const TEASER_TEXT = 'Full answer in the full video ↑';
const LOCKED_STATUSES = ['approved', 'scheduled', 'uploading', 'published', 'reconciliation_required'];

function wordCount(text = '') {
  return String(text).split(/\s+/).filter(Boolean).length;
}

function splitSentences(text = '') {
  return String(text).replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[A-Z0-9"'“])/).map(item => item.trim()).filter(Boolean);
}

// Curiosity score for a sentence used as a Short's opening line: questions,
// "what if"/"imagine" framing, surprising numbers and strong words make
// viewers stay — and want the payoff in the full video.
function hookScore(sentence = '') {
  const text = String(sentence);
  let score = 0;
  if (/\?/.test(text)) score += 3;
  if (/\b(what if|imagine|why|how|secret|never|impossible|strange|shocking|actually|nobody|mystery|wrong)\b/i.test(text)) score += 3;
  if (/\b\d[\d,.]*\s?(%|percent|times|years|million|billion|trillion|km|miles|light.?years|degrees)?/i.test(text)) score += 2;
  if (/\b(fastest|biggest|largest|smallest|hottest|coldest|deadliest|first|last|only)\b/i.test(text)) score += 2;
  const words = wordCount(text);
  if (words >= 6 && words <= 22) score += 1;
  return score;
}

function scriptTextPieces(script = {}) {
  const pieces = [];
  const push = (value) => {
    if (!value) return;
    if (Array.isArray(value)) { value.forEach(push); return; }
    if (typeof value === 'object') { push(value.text || value.content || value.script || value.narration); return; }
    const text = String(value).trim();
    if (text) pieces.push(text);
  };
  push(script.hook);
  push(script.introduction);
  for (const section of script.mainContent?.sections || []) push(section.content || section.text || section.script);
  push(script.conclusion);
  return pieces;
}

// Sentence-level timeline for the final video. Uses saved scenes when they
// carry narration text; otherwise spreads the script over the measured
// duration by word count (narration speed is close to constant).
function buildSentenceTimeline(bundle = {}, totalDuration = 0) {
  const scenes = (bundle.scenes || []).filter(scene => String(scene.scriptText || '').trim());
  const blocks = scenes.length
    ? scenes.map(scene => ({ text: scene.scriptText, weight: Math.max(0.5, Number(scene.duration) || wordCount(scene.scriptText) / 2.5) }))
    : scriptTextPieces(bundle.script || {}).map(text => ({ text, weight: Math.max(0.5, wordCount(text) / 2.5) }));
  const totalWeight = blocks.reduce((sum, block) => sum + block.weight, 0);
  if (!totalWeight) return [];
  const scale = totalDuration > 0 ? totalDuration / totalWeight : 1;
  const sentences = [];
  let cursor = 0;
  for (const block of blocks) {
    const blockDuration = block.weight * scale;
    const parts = splitSentences(block.text);
    const words = parts.reduce((sum, part) => sum + Math.max(1, wordCount(part)), 0) || 1;
    let local = cursor;
    for (const part of parts) {
      const duration = blockDuration * Math.max(1, wordCount(part)) / words;
      sentences.push({ text: part, start: local, duration });
      local += duration;
    }
    cursor += blockDuration;
  }
  return sentences;
}

// Parses FFmpeg silencedetect output into speech intervals within [0, duration].
function speechIntervalsFromSilence(stderr = '', duration = 0) {
  const silences = [];
  let openStart = null;
  for (const line of String(stderr).split(/\r?\n/)) {
    const start = line.match(/silence_start:\s*(-?[\d.]+)/);
    const end = line.match(/silence_end:\s*(-?[\d.]+)/);
    if (start) openStart = Math.max(0, Number(start[1]));
    if (end) {
      silences.push({ start: openStart ?? 0, end: Number(end[1]) });
      openStart = null;
    }
  }
  if (openStart !== null) silences.push({ start: openStart, end: duration });
  const speech = [];
  let cursor = 0;
  for (const silence of silences.sort((a, b) => a.start - b.start)) {
    if (silence.start - cursor > 0.05) speech.push({ start: cursor, end: Math.min(duration, silence.start) });
    cursor = Math.max(cursor, silence.end);
  }
  if (duration - cursor > 0.05) speech.push({ start: cursor, end: duration });
  return speech.filter(item => item.end > item.start);
}

// Spreads the window's words over the measured speech (skipping pauses) so
// burned captions follow the real narration instead of an estimate.
// Returns contiguous scenes; silent gaps become empty-text scenes.
function alignTextToSpeech(texts = [], speech = [], duration = 0) {
  const totalSpeech = speech.reduce((sum, item) => sum + (item.end - item.start), 0);
  const words = texts.reduce((sum, text) => sum + Math.max(1, wordCount(text)), 0);
  if (!texts.length || totalSpeech < 0.5 || !words) return null;
  const toRealTime = speechSeconds => {
    let remaining = speechSeconds;
    for (const item of speech) {
      const length = item.end - item.start;
      if (remaining <= length + 1e-6) return item.start + remaining;
      remaining -= length;
    }
    return speech[speech.length - 1].end;
  };
  const scenes = [];
  let cursor = 0;
  let spokenWords = 0;
  for (const text of texts) {
    const startSpeech = totalSpeech * spokenWords / words;
    spokenWords += Math.max(1, wordCount(text));
    const endSpeech = totalSpeech * spokenWords / words;
    const start = toRealTime(startSpeech + 1e-4);
    const end = toRealTime(endSpeech);
    if (start - cursor > 0.15) scenes.push({ scriptText: '', duration: start - cursor });
    scenes.push({ scriptText: text, duration: Math.max(0.3, end - Math.max(cursor, start)) });
    cursor = Math.max(cursor, end);
  }
  if (duration - cursor > 0.05) scenes.push({ scriptText: '', duration: duration - cursor });
  return scenes;
}

// Picks non-overlapping 30–55 s windows that open on the most curious lines
// and stop at a sentence boundary before the payoff (cliffhanger cut).
function selectCliffhangerWindows(sentences = [], count = 3, options = {}) {
  const minSeconds = Number(options.minSeconds || 30);
  const maxSeconds = Number(options.maxSeconds || 55);
  if (!sentences.length) return [];
  const total = sentences[sentences.length - 1].start + sentences[sentences.length - 1].duration;
  if (total <= minSeconds) {
    return [{ startSeconds: 0, duration: Math.min(total, 59), sentences, hook: sentences[0].text, score: hookScore(sentences[0].text) }];
  }
  const candidates = [];
  sentences.forEach((sentence, index) => {
    const chosen = [];
    let duration = 0;
    for (let next = index; next < sentences.length; next++) {
      if (duration + sentences[next].duration > maxSeconds) break;
      chosen.push(sentences[next]);
      duration += sentences[next].duration;
      if (duration >= minSeconds && next + 1 < sentences.length && /\?|but|until|except|however|turns out|here's/i.test(sentences[next + 1].text)) break;
    }
    if (duration < minSeconds) return;
    const endsBeforeFinale = index + chosen.length < sentences.length;
    candidates.push({
      startSeconds: sentence.start,
      duration,
      sentences: chosen,
      hook: sentence.text,
      score: hookScore(sentence.text) + (endsBeforeFinale ? 1 : 0) + (index === 0 ? 2 : 0)
    });
  });
  candidates.sort((a, b) => b.score - a.score || a.startSeconds - b.startSeconds);
  const picked = [];
  for (const candidate of candidates) {
    const end = candidate.startSeconds + candidate.duration;
    if (picked.some(item => candidate.startSeconds < item.startSeconds + item.duration && end > item.startSeconds)) continue;
    picked.push(candidate);
    if (picked.length >= count) break;
  }
  return picked.sort((a, b) => a.startSeconds - b.startSeconds);
}

const PARENT_PLACEHOLDER = '(link added when the full video goes live)';

function linkParentInDescription(description = '', parentUrl = '') {
  const text = String(description || '');
  if (!parentUrl) return text;
  if (text.includes(PARENT_PLACEHOLDER)) return text.split(PARENT_PLACEHOLDER).join(parentUrl).slice(0, 5000);
  if (text.includes(parentUrl)) return text;
  return `${text}\n\nWatch the full video: ${parentUrl}`.slice(0, 5000);
}

function shortTitle(hook, fallback) {
  const suffix = ' (Full video ↑)';
  const base = String(hook || fallback || 'Watch this').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  return `${truncate(base, 100 - suffix.length)}${suffix}`;
}

class ShortsRepurposingService {
  constructor(db, publishing, options = {}) {
    this.db = db;
    this.publishing = publishing;
    this.logger = options.logger || new Logger('ShortsRepurposing');
    this.dataRoot = options.dataRoot || path.join(__dirname, '..', 'data', 'shorts');
    this.width = Number(options.width || 1080);
    this.height = Number(options.height || 1920);
    this.runFFmpeg = options.runFFmpeg || runFFmpeg;
  }

  // One-click / automatic Shorts: 2–3 cliffhanger cuts from a finished long
  // video. Unlike propose(), this works from the narration text even when the
  // per-scene rows are incomplete (stock/hybrid renders), and renders each
  // clip immediately so they are ready for review.
  async autoCreate(productionId, input = {}) {
    const bundle = await this.requireSource(productionId);
    const existing = await this.db.listShortClips(productionId);
    if (existing.some(clip => LOCKED_STATUSES.includes(clip.status))) {
      const error = new Error('Approved, scheduled, or published Shorts cannot be replaced');
      error.status = 409;
      throw error;
    }
    if (existing.length && input.replace !== true) return existing;
    const count = Math.round(clamp(input.count || process.env.SHORTS_PER_VIDEO || 3, 1, 5));
    const totalDuration = await this.sourceDuration(bundle);
    const sentences = buildSentenceTimeline(bundle, totalDuration);
    const windows = selectCliffhangerWindows(sentences, count);
    if (!windows.length) {
      const error = new Error('No narration text found to cut Shorts from');
      error.status = 409;
      throw error;
    }
    const sourceTitle = bundle.editorData?.title || bundle.seo?.title || bundle.script?.title || bundle.strategy?.topic || 'the full video';
    const baseTime = this.nextPublishBase(bundle);
    const staggerHours = Math.max(1, Number(process.env.SHORTS_STAGGER_HOURS || 24));
    const captionStyle = isValidCaptionStyle(input.captionStyle) ? input.captionStyle : 'kinetic-pop';
    const parentUrl = bundle.schedule?.youtube_url || bundle.schedule?.youtubeUrl || '';
    const clips = windows.map((window, position) => ({
      productionId,
      position,
      title: shortTitle(window.hook, sourceTitle),
      description: truncate([
        `${window.hook}`,
        `The answer is in the full video: ${parentUrl || PARENT_PLACEHOLDER}`,
        `From: ${sourceTitle}`,
        '#Shorts'
      ].join('\n\n'), 5000),
      tags: [...new Set([...(bundle.seo?.tags || []), 'Shorts'])].slice(0, 15),
      sourceSceneIds: [],
      startSeconds: Number(window.startSeconds.toFixed(2)),
      duration: Number(Math.min(59 - 3, window.duration).toFixed(2)),
      layout: 'blur',
      captionStyle,
      rationale: `Auto cliffhanger cut (hook score ${window.score}) that stops before the payoff and points to the full video.`,
      status: 'proposed',
      publishTime: new Date(baseTime.getTime() + position * staggerHours * 3600000).toISOString(),
      privacyStatus: 'private',
      inheritedEvidence: {}
    }));
    const saved = await this.db.replaceShortClips(productionId, clips);
    if (input.render === false) return saved;
    const rendered = [];
    for (const clip of saved) {
      try {
        rendered.push(await this.render(productionId, clip.id));
      } catch (error) {
        this.logger.warn(`Short ${clip.position + 1} render failed: ${error.message}`);
        rendered.push(await this.db.getShortClip(clip.id));
      }
    }
    return rendered;
  }

  async sourceDuration(bundle) {
    const known = Number(bundle.assets?.finalVideo?.duration);
    if (known > 0) return known;
    try {
      const measured = await getMediaDuration(bundle.assets.finalVideo.path);
      if (measured > 0) return measured;
    } catch (_error) { /* fall through */ }
    return Number(bundle.script?.duration) || 60;
  }

  async propose(productionId, input = {}) {
    const bundle = await this.requireSource(productionId);
    const existing = await this.db.listShortClips(productionId);
    if (existing.length && input.replace !== true) return existing;
    if (existing.some(clip => ['approved', 'scheduled', 'uploading', 'published', 'reconciliation_required'].includes(clip.status))) {
      const error = new Error('Approved, scheduled, or published Shorts cannot be replaced');
      error.status = 409;
      throw error;
    }

    const count = Math.round(clamp(input.count || 3, 1, 5));
    const sourceScenes = bundle.scenes || [];
    const scenes = sourceScenes.filter(scene =>
      scene.assetPath && scene.status === 'ready' &&
      ['current', 'intentional_silence'].includes(scene.narrationStatus)
    );
    if (!scenes.length || scenes.length !== sourceScenes.length) {
      const error = new Error('Every source scene must be rebuilt and current before creating Short drafts');
      error.status = 409;
      throw error;
    }

    const sourceTitle = bundle.editorData?.title || bundle.seo?.title || bundle.script?.title || bundle.strategy?.topic || 'Untitled video';
    const windows = this.selectWindows(scenes, count);
    const baseTime = this.nextPublishBase(bundle);
    const inheritedEvidence = this.inheritedEvidence(bundle);
    const clips = windows.map((window, position) => {
      const lead = window.scenes[0];
      const hook = sentence(lead.scriptText) || lead.label || sourceTitle;
      const title = truncate(hook, 96);
      return {
        productionId,
        position,
        title,
        description: truncate(`A quick takeaway from ${sourceTitle}. Watch the full video on this channel. #Shorts`, 5000),
        tags: [...new Set([...(bundle.seo?.tags || []), 'Shorts'])].slice(0, 15),
        sourceSceneIds: window.scenes.map(scene => scene.id),
        startSeconds: window.startSeconds,
        duration: window.duration,
        layout: position === 1 ? 'crop' : position === 2 ? 'stacked' : 'blur',
        captionStyle: isValidCaptionStyle(input.captionStyle) ? input.captionStyle : 'kinetic-pop',
        rationale: `Selected from ${window.scenes.map(scene => scene.label).join(', ')} as a self-contained vertical excerpt.`,
        status: 'proposed',
        publishTime: new Date(baseTime.getTime() + position * 86400000).toISOString(),
        privacyStatus: 'private',
        inheritedEvidence
      };
    });
    return this.db.replaceShortClips(productionId, clips);
  }

  selectWindows(scenes, requestedCount) {
    const timeline = [];
    let cursor = 0;
    for (const scene of scenes) {
      const duration = clamp(scene.duration || 5, 1, 180);
      timeline.push({ ...scene, startSeconds: cursor, duration });
      cursor += duration;
    }
    const count = Math.min(requestedCount, timeline.length);
    const anchorIndexes = [];
    for (let index = 0; index < count; index++) {
      anchorIndexes.push(Math.min(timeline.length - 1, Math.floor(index * timeline.length / count)));
    }
    return [...new Set(anchorIndexes)].map(anchorIndex => {
      const selected = [timeline[anchorIndex]];
      let total = selected[0].duration;
      let next = anchorIndex + 1;
      while (total < 20 && next < timeline.length && total + timeline[next].duration <= 60) {
        selected.push(timeline[next]);
        total += timeline[next].duration;
        next++;
      }
      let previous = anchorIndex - 1;
      while (total < 15 && previous >= 0 && total + timeline[previous].duration <= 60) {
        selected.unshift(timeline[previous]);
        total += timeline[previous].duration;
        previous--;
      }
      return {
        scenes: selected,
        startSeconds: selected[0].startSeconds,
        duration: Math.min(180, total)
      };
    });
  }

  async update(productionId, clipId, input = {}) {
    const clip = await this.requireClip(productionId, clipId);
    if (['approved', 'scheduled', 'uploading', 'published', 'reconciliation_required'].includes(clip.status)) {
      const error = new Error('This Short is locked after approval');
      error.status = 409;
      throw error;
    }
    const changes = {};
    if (input.title !== undefined) {
      const title = String(input.title).trim();
      if (!title || title.length > 100) throw new Error('Short title must be between 1 and 100 characters');
      changes.title = title;
    }
    if (input.description !== undefined) changes.description = String(input.description).trim().slice(0, 5000);
    if (input.tags !== undefined) {
      const tags = Array.isArray(input.tags) ? input.tags : String(input.tags).split(',');
      changes.tags = [...new Set(tags.map(tag => String(tag).trim()).filter(Boolean))].slice(0, 30);
    }
    if (input.layout !== undefined) {
      if (!LAYOUTS.has(input.layout)) throw new Error('Short layout must be blur, crop, or stacked');
      changes.layout = input.layout;
    }
    if (input.captionStyle !== undefined) {
      if (!isValidCaptionStyle(input.captionStyle)) {
        throw new Error('Short caption style must be kinetic-pop, karaoke-bold, clean-bottom, or classic-srt');
      }
      changes.captionStyle = input.captionStyle;
    }
    if (input.publishTime !== undefined) {
      const date = new Date(input.publishTime);
      if (Number.isNaN(date.getTime())) throw new Error('Short publish time is invalid');
      changes.publishTime = date.toISOString();
    }
    if (input.privacyStatus !== undefined) {
      if (!['private', 'unlisted', 'public'].includes(input.privacyStatus)) throw new Error('Short privacy is invalid');
      changes.privacyStatus = input.privacyStatus;
    }
    if (clip.status === 'rendered' && Object.keys(changes).some(key => ['layout', 'captionStyle'].includes(key))) {
      changes.status = 'proposed';
      changes.outputPath = null;
      changes.captionsPath = null;
    }
    return this.db.updateShortClip(clipId, changes);
  }

  // Measures pauses in the Short's own audio window (FFmpeg silencedetect) and
  // times captions to the actual speech; null = fall back to estimated timing.
  async alignedCaptionScenes(sourceVideo, clip, texts) {
    if (!texts.length || /^(0|false|off|no)$/i.test(String(process.env.SHORTS_CAPTION_ALIGN ?? 'true'))) return null;
    try {
      const result = await this.runFFmpeg([
        '-hide_banner', '-ss', String(clip.startSeconds), '-t', String(clip.duration), '-i', sourceVideo,
        '-vn', '-af', 'silencedetect=noise=-35dB:d=0.25', '-f', 'null', '-'
      ], { timeoutMs: 60000 + clip.duration * 2000 });
      const stderr = result?.stderr || '';
      if (!/silencedetect|size=|time=/i.test(stderr)) return null;
      return alignTextToSpeech(texts, speechIntervalsFromSilence(stderr, clip.duration), clip.duration);
    } catch (error) {
      this.logger?.warn?.(`Short caption alignment skipped: ${error.message}`);
      return null;
    }
  }

  async render(productionId, clipId) {
    const bundle = await this.requireSource(productionId);
    const clip = await this.requireClip(productionId, clipId);
    if (['approved', 'scheduled', 'uploading', 'published', 'reconciliation_required'].includes(clip.status)) {
      const error = new Error('This Short is locked after approval');
      error.status = 409;
      throw error;
    }
    const sourceVideo = bundle.assets?.finalVideo?.path;
    await this.requireFile(sourceVideo, 'The approved source MP4 is missing');
    const autoCut = !clip.sourceSceneIds.length;
    const teaserSeconds = autoCut ? 2.5 : 0;
    let sourceScenes;
    if (autoCut) {
      const windowEnd = clip.startSeconds + clip.duration;
      const sentences = buildSentenceTimeline(bundle, await this.sourceDuration(bundle))
        .filter(item => item.start + item.duration > clip.startSeconds + 0.05 && item.start < windowEnd - 0.05);
      const aligned = await this.alignedCaptionScenes(sourceVideo, clip, sentences.map(item => item.text));
      sourceScenes = [
        ...(aligned || sentences.map(item => ({
          scriptText: item.text,
          duration: Math.max(0.3, Math.min(windowEnd, item.start + item.duration) - Math.max(clip.startSeconds, item.start))
        }))),
        { scriptText: TEASER_TEXT, duration: teaserSeconds }
      ];
    } else {
      sourceScenes = (bundle.scenes || []).filter(scene => clip.sourceSceneIds.includes(scene.id));
    }
    if (!sourceScenes.length) throw new Error('The selected source scenes no longer exist');

    const directory = path.join(this.dataRoot, productionId);
    await fs.mkdir(directory, { recursive: true });
    const outputPath = path.join(directory, `${clip.id}.mp4`);
    const captionStyle = isValidCaptionStyle(clip.captionStyle) ? clip.captionStyle : 'kinetic-pop';
    const outputDuration = clip.duration + teaserSeconds;
    const captionArtifacts = await writeCaptionArtifacts(
      sourceScenes,
      outputDuration,
      path.join(directory, clip.id),
      { styleId: captionStyle, width: this.width, height: this.height }
    );
    const captionsPath = captionArtifacts.srtPath;
    await this.db.updateShortClip(clip.id, { status: 'rendering', error: null });

    try {
      const filter = this.videoFilter(clip.layout, captionArtifacts.burnPath, captionStyle, { padSeconds: teaserSeconds });
      await this.runFFmpeg([
        '-y', '-ss', String(clip.startSeconds), '-t', String(clip.duration), '-i', sourceVideo,
        '-filter_complex', filter, '-map', '[shortv]', '-map', '0:a:0?',
        ...(teaserSeconds ? ['-af', `apad=pad_dur=${teaserSeconds}`] : []),
        '-t', String(outputDuration),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21',
        '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outputPath
      ], { timeoutMs: 180000 + outputDuration * 8000 });
      await this.runFFmpeg(['-v', 'error', '-i', outputPath, '-f', 'null', '-'], { timeoutMs: 120000 });
      const stats = await fs.stat(outputPath);
      if (!stats.isFile() || stats.size <= 0) throw new Error('FFmpeg returned an empty Short');
      return this.db.updateShortClip(clip.id, {
        status: 'rendered', outputPath, captionsPath, captionStyle, error: null,
        renderedAt: new Date().toISOString()
      });
    } catch (error) {
      await this.db.updateShortClip(clip.id, { status: 'failed', error: error.message });
      throw error;
    }
  }

  videoFilter(layout, captionsPath, captionStyle = 'kinetic-pop', options = {}) {
    const subtitles = buildBurnFilter(captionsPath, captionStyle);
    const pad = Number(options.padSeconds) > 0 ? `tpad=stop_mode=clone:stop_duration=${Number(options.padSeconds)},` : '';
    const source = `[0:v]${pad}setsar=1,`;
    if (layout === 'crop') {
      return `${source}scale=${this.width}:${this.height}:force_original_aspect_ratio=increase,crop=${this.width}:${this.height},${subtitles},fps=30,format=yuv420p[shortv]`;
    }
    if (layout === 'stacked') {
      const foregroundHeight = Math.round(this.height * 0.56);
      const y = Math.round(this.height * 0.13);
      return `${source}split=2[bg][fg];` +
        `[bg]scale=${this.width}:${this.height}:force_original_aspect_ratio=increase,crop=${this.width}:${this.height},boxblur=28:3[soft];` +
        `[fg]scale=${this.width}:${foregroundHeight}:force_original_aspect_ratio=decrease[front];` +
        `[soft][front]overlay=(W-w)/2:${y},${subtitles},setsar=1,fps=30,format=yuv420p[shortv]`;
    }
    return `${source}split=2[bg][fg];` +
      `[bg]scale=${this.width}:${this.height}:force_original_aspect_ratio=increase,crop=${this.width}:${this.height},boxblur=28:3[soft];` +
      `[fg]scale=${this.width}:${this.height}:force_original_aspect_ratio=decrease[front];` +
      `[soft][front]overlay=(W-w)/2:(H-h)/2,${subtitles},setsar=1,fps=30,format=yuv420p[shortv]`;
  }

  buildCaptions(scenes, duration) {
    return buildSRT(scenes, duration, { styleId: 'classic-srt' });
  }

  async approve(productionId, clipId, input = {}) {
    if (input.confirmed !== true) {
      const error = new Error('Confirm the inherited evidence and Short schedule before approval');
      error.status = 409;
      error.code = 'SHORT_APPROVAL_REQUIRED';
      throw error;
    }
    const bundle = await this.requireSource(productionId);
    const clip = await this.requireClip(productionId, clipId);
    if (bundle.review_status !== 'approved') {
      const error = new Error('Approve the source production before scheduling its Shorts');
      error.status = 409;
      throw error;
    }
    const evidence = this.inheritedEvidence(bundle, { autoCut: !clip.sourceSceneIds.length });
    if (!evidence.ready) {
      const error = new Error(`Source evidence is incomplete: ${evidence.blockingReasons.join(', ')}`);
      error.status = 409;
      throw error;
    }
    if (clip.status !== 'rendered') {
      const error = new Error('Render the current Short draft before approval');
      error.status = 409;
      throw error;
    }
    await this.requireFile(clip.outputPath, 'The rendered Short MP4 is missing');
    const publishTime = new Date(input.publishTime || clip.publishTime);
    if (Number.isNaN(publishTime.getTime())) throw new Error('Choose a valid Short publish time');
    const privacyStatus = input.privacyStatus || clip.privacyStatus || 'private';
    if (!['private', 'unlisted', 'public'].includes(privacyStatus)) throw new Error('Short privacy is invalid');
    const parentUrl = bundle.schedule?.youtube_url || bundle.schedule?.youtubeUrl;
    const description = linkParentInDescription(clip.description, parentUrl);
    const audio = bundle.assets?.audio || {};
    const schedule = await this.publishing.scheduleContent({
      id: clip.id,
      script: { title: clip.title },
      seo: {
        title: clip.title,
        description,
        tags: [...new Set([...(clip.tags || []), 'Shorts'])]
      },
      assets: {
        finalVideo: { path: clip.outputPath, simulated: false, aspectRatio: '9:16', duration: clip.duration },
        audio,
        captions: clip.captionsPath ? { path: clip.captionsPath } : null,
        thumbnail: null
      },
      scheduledPublishTime: publishTime.toISOString(),
      priority: 60,
      privacyStatus,
      containsSyntheticMedia: evidence.containsSyntheticMedia,
      contentType: 'short',
      sourceProductionId: productionId,
      shortClipId: clip.id
    });
    if (!schedule) {
      const error = new Error('The Short could not be scheduled because its rendered media or narration evidence is incomplete');
      error.status = 409;
      throw error;
    }
    return this.db.updateShortClip(clip.id, {
      status: 'scheduled', publishTime: publishTime.toISOString(), privacyStatus,
      inheritedEvidence: evidence, approvedAt: new Date().toISOString(), scheduleId: schedule.id,
      error: null
    });
  }

  inheritedEvidence(bundle, options = {}) {
    const blockingReasons = [];
    if (bundle.review_status !== 'approved') blockingReasons.push('source approval');
    if (!['verified', 'not_required'].includes(bundle.provenance?.status || 'not_required')) blockingReasons.push('provenance review');
    const unlicensed = (bundle.scenes || []).filter(scene => scene.assetOrigin === 'uploaded' && !scene.rightsConfirmed);
    if (unlicensed.length) blockingReasons.push('media rights');
    // Auto-cut Shorts reuse the approved final MP4 directly, so per-scene
    // editor rows (often absent for stock/hybrid renders) are not required.
    const stale = options.autoCut ? [] : (bundle.scenes || []).filter(scene =>
      !['ready'].includes(scene.status) || !['current', 'intentional_silence'].includes(scene.narrationStatus)
    );
    if (stale.length) blockingReasons.push('current scene evidence');
    return {
      ready: blockingReasons.length === 0,
      blockingReasons,
      sourceReviewStatus: bundle.review_status || 'needs_review',
      provenanceStatus: bundle.provenance?.status || 'not_required',
      rightsConfirmed: unlicensed.length === 0,
      containsSyntheticMedia: bundle.provenance?.containsSyntheticMedia === true,
      capturedAt: new Date().toISOString()
    };
  }

  nextPublishBase(bundle) {
    const sourceTime = new Date(bundle.schedule?.publish_time || bundle.schedule?.published_at || bundle.scheduled_publish_time || Date.now());
    const minimum = new Date(Date.now() + 3600000);
    const candidate = Number.isNaN(sourceTime.getTime()) ? minimum : new Date(sourceTime.getTime() + 86400000);
    return candidate > minimum ? candidate : minimum;
  }

  async requireSource(productionId) {
    const bundle = await this.db.getProductionBundle(productionId);
    if (!bundle) {
      const error = new Error('Source production not found');
      error.status = 404;
      throw error;
    }
    if (!bundle.assets?.finalVideo?.path || bundle.assets.finalVideo.simulated) {
      const error = new Error('A real source MP4 is required before creating Shorts');
      error.status = 409;
      throw error;
    }
    return bundle;
  }

  async requireClip(productionId, clipId) {
    const clip = await this.db.getShortClip(clipId);
    if (!clip || clip.productionId !== productionId) {
      const error = new Error('Short draft not found');
      error.status = 404;
      throw error;
    }
    return clip;
  }

  async requireFile(filePath, message) {
    try {
      const stats = await fs.stat(filePath);
      if (!stats.isFile() || stats.size <= 0) throw new Error(message);
    } catch (_error) {
      const error = new Error(message);
      error.status = 409;
      throw error;
    }
  }
}

module.exports = { ShortsRepurposingService, LAYOUTS, buildSentenceTimeline, selectCliffhangerWindows, hookScore, shortTitle, linkParentInDescription, speechIntervalsFromSilence, alignTextToSpeech };
