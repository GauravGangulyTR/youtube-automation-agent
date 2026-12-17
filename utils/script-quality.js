// Detects robotic/repetitive narration: the title repeated over and over,
// near-duplicate sentences, and recycled phrasing (repeated 4-word runs).

function normalize(text = '') {
  return String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function sentencesOf(text = '') {
  return String(text || '').split(/(?<=[.!?])\s+|\n+/).map(item => item.trim()).filter(item => item.split(/\s+/).length >= 4);
}

function trigrams(text) {
  const tokens = normalize(text).split(' ').filter(Boolean);
  const grams = new Set();
  for (let i = 0; i + 2 < tokens.length; i++) grams.add(tokens.slice(i, i + 3).join(' '));
  return grams;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared / (a.size + b.size - shared);
}

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

const FILLER_4GRAMS = new Set(['one of the most', 'at the same time', 'in the middle of', 'the speed of light', 'as fast as light', 'at the speed of', 'for the first time', 'a lot of the', 'is one of the', 'the edge of the', 'of the universe and']);

function analyzeRepetition(text = '', title = '', options = {}) {
  const maxTitleMentions = Number(options.maxTitleMentions ?? 1);
  const body = normalize(text);
  // Title mentions: the full title (or its core phrase without "what if" etc.).
  const titleCore = normalize(String(title || '').replace(/(\s[|–—-]\s|:\s|\|).*$/, '').replace(/^(what if|why|how|the truth about)\s+/i, ''));
  const titleMentions = titleCore.split(' ').length >= 3 ? countOccurrences(body, titleCore) : 0;

  const sentences = sentencesOf(text);
  const grams = sentences.map(trigrams);
  const duplicates = [];
  for (let i = 0; i < sentences.length; i++) {
    for (let j = i + 1; j < sentences.length; j++) {
      const score = jaccard(grams[i], grams[j]);
      if (score > 0.6) duplicates.push({ a: sentences[i], b: sentences[j], score: Number(score.toFixed(2)) });
    }
  }

  const tokens = body.split(' ').filter(Boolean);
  const counts = new Map();
  for (let i = 0; i + 3 < tokens.length; i++) {
    const gram = tokens.slice(i, i + 4).join(' ');
    if (!FILLER_4GRAMS.has(gram)) counts.set(gram, (counts.get(gram) || 0) + 1);
  }
  const totalGrams = Math.max(1, tokens.length - 3);
  const repeatedGramHits = [...counts.values()].filter(count => count > 2).reduce((sum, count) => sum + count, 0);
  const repeatedRatio = repeatedGramHits / totalGrams;
  const topRepeats = [...counts.entries()].filter(([, count]) => count > 2).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([gram, count]) => `${gram} (${count}x)`);

  const issues = [];
  if (titleMentions > maxTitleMentions) issues.push(`The title phrase "${titleCore}" is spoken ${titleMentions} times (max ${maxTitleMentions}).`);
  if (duplicates.length) issues.push(`${duplicates.length} near-duplicate sentence pair(s), e.g. "${duplicates[0].a}" / "${duplicates[0].b}".`);
  if (repeatedRatio > 0.08) issues.push(`Recycled phrasing: ${topRepeats.join(', ')}.`);
  return { repetitive: issues.length > 0, issues, titleMentions, duplicates, repeatedRatio: Number(repeatedRatio.toFixed(3)) };
}

// Phrases that signal a filler/template script instead of real narration.
const BANNED_PHRASES = [
  'this section covers', 'in this section', "let's explore", 'let us explore', 'we will discuss', "we'll discuss",
  'we will explore', "we'll explore", 'in this video we will', "today we're diving deep", 'everything you need to know',
  'stay tuned to find out', 'important aspects of'
];

const NOT_ENTITIES = new Set(['I', 'The', 'A', 'An', 'And', 'But', 'So', 'If', 'In', 'On', 'It', 'This', 'That', 'Now', 'Imagine', 'What', 'Why', 'How', 'When', 'Then', 'You', 'We', 'They', 'Our', 'Your', 'Even', 'Just', 'Here', 'There', 'Yet', 'Or', 'For', 'Because']);

// "8-12 minutes" -> 8; "2-4 minutes" -> 2; "90 seconds" -> 1.5.
function targetMinutes(length = '') {
  const text = String(length || '');
  const number = Number((text.match(/\d+(?:\.\d+)?/) || [])[0]);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return /sec/i.test(text) && !/min/i.test(text) ? number / 60 : number;
}

function isConcreteSentence(sentence) {
  if (/\d/.test(sentence)) return true;
  if (/\b(million|billion|trillion|thousand|hundred|percent|degrees?|kilomet|miles?|light-years?|years? old|times (?:faster|larger|bigger|more))\b/i.test(sentence)) return true;
  const words = sentence.split(/\s+/).slice(1);
  return words.some(word => {
    const clean = word.replace(/[^A-Za-z'-]/g, '');
    return /^[A-Z][a-z]+|^[A-Z]{2,}$/.test(clean) && !NOT_ENTITIES.has(clean);
  });
}

/**
 * Checks that a script has real substance before it is rendered:
 * enough spoken words for the target length, concrete facts (numbers / named
 * things), no filler phrases, and no heading-only sections.
 * `script` is the assembled script object; returns { passed, score, issues, stats }.
 */
function analyzeSubstance(script = {}, options = {}) {
  const sections = script.mainContent?.sections || script.sections || [];
  const sectionText = section => (Array.isArray(section?.content) ? section.content : [section?.content]).filter(item => typeof item === 'string').join(' ');
  const hook = typeof script.hook === 'object' ? script.hook?.text : script.hook;
  const intro = typeof script.introduction === 'string' ? script.introduction : script.introduction?.topicIntro;
  const conclusion = script.conclusion && typeof script.conclusion === 'object'
    ? [...(Array.isArray(script.conclusion.recap) ? script.conclusion.recap : []), script.conclusion.finalThought].join(' ')
    : script.conclusion;
  const spoken = [hook, intro, ...sections.map(sectionText), conclusion].filter(item => typeof item === 'string' && item.trim()).join(' ');
  const wordCount = spoken.split(/\s+/).filter(Boolean).length;

  const minutes = Number(options.targetMinutes ?? targetMinutes(options.length)) || 0;
  const minWpm = Number(options.minWordsPerMinute ?? process.env.SCRIPT_MIN_WORDS_PER_MINUTE ?? 100);
  const requiredWords = Math.round(minutes * minWpm);
  const sentences = spoken.split(/(?<=[.!?])\s+/).map(item => item.trim()).filter(item => item.split(/\s+/).length >= 4);
  const concrete = sentences.filter(isConcreteSentence).length;
  const factRatio = sentences.length ? concrete / sentences.length : 0;
  const minFactRatio = Number(options.minFactRatio ?? process.env.SCRIPT_MIN_FACT_RATIO ?? 0.25);
  const lower = spoken.toLowerCase();
  const banned = BANNED_PHRASES.filter(phrase => lower.includes(phrase));
  const thinSections = sections.filter(section => {
    const text = sectionText(section).trim();
    const words = text.split(/\s+/).filter(Boolean).length;
    return words < 25 || text.toLowerCase() === String(section?.title || '').toLowerCase();
  }).map(section => section?.title || '(untitled)');

  const issues = [];
  if (requiredWords && wordCount < requiredWords) issues.push(`Too short: ${wordCount} spoken words for ${minutes} min (needs at least ${requiredWords}).`);
  if (factRatio < minFactRatio) issues.push(`Too few concrete facts: ${Math.round(factRatio * 100)}% of sentences mention a number, name or measurement (needs ${Math.round(minFactRatio * 100)}%).`);
  if (banned.length) issues.push(`Filler phrases: ${banned.map(item => `"${item}"`).join(', ')}.`);
  if (thinSections.length) issues.push(`Heading-only or very thin sections: ${thinSections.slice(0, 4).join(', ')}.`);
  if (!sections.length) issues.push('No narration sections.');

  const lengthScore = requiredWords ? Math.min(1, wordCount / requiredWords) : 1;
  const factScore = Math.min(1, factRatio / Math.max(0.01, minFactRatio));
  const sectionScore = sections.length ? 1 - thinSections.length / sections.length : 0;
  const score = Math.round(Math.max(0, (lengthScore * 40 + factScore * 30 + sectionScore * 20 + (banned.length ? 0 : 10)) - banned.length * 5));
  return {
    passed: issues.length === 0,
    score,
    issues,
    stats: { wordCount, requiredWords, targetMinutes: minutes, sentences: sentences.length, factRatio: Number(factRatio.toFixed(2)), bannedPhrases: banned, thinSections }
  };
}

module.exports = { analyzeRepetition, analyzeSubstance, targetMinutes, BANNED_PHRASES };
