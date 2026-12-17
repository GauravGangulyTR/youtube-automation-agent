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

module.exports = { analyzeRepetition };
