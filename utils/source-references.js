'use strict';

// Official NASA reference pages (verified live). Matched against the topic so the
// script writer gets authoritative "inspiration" material and the description
// can send viewers to the full story.
const NASA_REFERENCES = [
  { match: /\bblack holes?\b|event horizon|spaghettif/i, title: 'NASA Science — Black Hole Basics', url: 'https://science.nasa.gov/universe/black-holes/' },
  { match: /\bexoplanets?\b|alien world|habitable zone|other planets? beyond/i, title: 'NASA Science — Exoplanets', url: 'https://science.nasa.gov/exoplanets/' },
  { match: /\bgalax(y|ies)\b|milky way|andromeda/i, title: 'NASA Science — Galaxy Basics', url: 'https://science.nasa.gov/universe/galaxies/' },
  { match: /\bstars?\b|supernova|neutron star|white dwarf|red giant|light[- ]speed/i, title: 'NASA Science — Star Basics', url: 'https://science.nasa.gov/universe/stars/' },
  { match: /\bdark energy\b|expanding universe|expansion of the universe/i, title: 'NASA Science — Dark Energy', url: 'https://science.nasa.gov/dark-energy/' },
  { match: /\bdark matter\b/i, title: 'NASA Science — Dark Matter', url: 'https://science.nasa.gov/dark-matter/' },
  { match: /\bwebb\b|\bjwst\b/i, title: 'NASA — James Webb Space Telescope', url: 'https://science.nasa.gov/mission/webb/' },
  { match: /\bmars\b|martian/i, title: 'NASA Science — Mars', url: 'https://science.nasa.gov/mars/' },
  { match: /\bmoon\b|lunar|artemis/i, title: 'NASA Science — The Moon', url: 'https://science.nasa.gov/moon/' },
  { match: /\bsun\b|solar flare|solar storm|sunspot/i, title: 'NASA Science — The Sun', url: 'https://science.nasa.gov/sun/' },
  { match: /\bjupiter\b|europa|\bio\b|ganymede/i, title: 'NASA Science — Jupiter', url: 'https://science.nasa.gov/jupiter/' },
  { match: /\bsaturn\b|titan|enceladus/i, title: 'NASA Science — Saturn', url: 'https://science.nasa.gov/saturn/' },
  { match: /\bvenus\b/i, title: 'NASA Science — Venus', url: 'https://science.nasa.gov/venus/' },
  { match: /\bmercury\b/i, title: 'NASA Science — Mercury', url: 'https://science.nasa.gov/mercury/' },
  { match: /\buranus\b/i, title: 'NASA Science — Uranus', url: 'https://science.nasa.gov/uranus/' },
  { match: /\bneptune\b/i, title: 'NASA Science — Neptune', url: 'https://science.nasa.gov/neptune/' },
  { match: /\bpluto\b|dwarf planet/i, title: 'NASA Science — Pluto', url: 'https://science.nasa.gov/dwarf-planets/pluto/' },
  { match: /\basteroids?\b|meteor/i, title: 'NASA Science — Asteroids', url: 'https://science.nasa.gov/solar-system/asteroids/' },
  { match: /\bcomets?\b/i, title: 'NASA Science — Comets', url: 'https://science.nasa.gov/solar-system/comets/' },
  { match: /space station|\biss\b|astronauts?/i, title: 'NASA — International Space Station', url: 'https://www.nasa.gov/international-space-station/' },
  { match: /\bearth\b|climate|atmosphere/i, title: 'NASA Science — Earth', url: 'https://science.nasa.gov/earth/' },
  { match: /solar system|planets?\b/i, title: 'NASA Science — Our Solar System', url: 'https://science.nasa.gov/solar-system/' }
];
const NASA_GENERAL = { title: 'NASA Science — Explore the Universe', url: 'https://science.nasa.gov/universe/' };
const SPACE_HINT = /\b(space|nasa|esa|cosmos|cosmic|universe|astronom|astrophys|planet|star|galax|orbit|rocket|spacecraft|telescope|light[- ]year|black hole|nebula|moon|mars|sun)\w*/i;

const SOURCES_MARKER = '📚 SOURCES & FURTHER READING';

function nasaLinksEnabled() {
  return !/^(0|false|off|no)$/i.test(String(process.env.DESCRIPTION_NASA_LINKS ?? 'true').trim());
}

function isSpaceTopic(text = '') {
  return SPACE_HINT.test(String(text));
}

/** Up to `limit` official NASA pages relevant to the topic (none for non-space topics). */
function nasaReferencesFor(text = '', limit = 3) {
  const haystack = String(text || '');
  if (!isSpaceTopic(haystack) && !NASA_REFERENCES.some(ref => ref.match.test(haystack))) return [];
  const matched = NASA_REFERENCES.filter(ref => ref.match.test(haystack));
  const picks = matched.slice(0, limit);
  if (picks.length < limit) picks.push(NASA_GENERAL);
  return picks.slice(0, limit).map(ref => ({
    title: ref.title,
    url: ref.url,
    publisher: 'NASA',
    sourceType: 'official'
  }));
}

function trimText(value, max) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Fetch the full text of the first few research sources (news article, NASA page)
 * so the script writer works from real facts rather than a headline. Failures are
 * non-fatal: the source simply stays as-is.
 */
async function enrichResearchSources(sources = [], { ingest, maxFetch = 2, excerptChars = 2500, logger } = {}) {
  if (typeof ingest !== 'function') return sources;
  let fetched = 0;
  const out = [];
  for (const source of sources) {
    if (fetched >= maxFetch || !source?.url || source.excerpt) {
      out.push(source);
      continue;
    }
    fetched += 1;
    try {
      const brief = await ingest(source.url);
      out.push({
        ...source,
        title: source.title || brief.title,
        summary: trimText(source.summary || brief.summary, 900),
        keyPoints: (brief.keyPoints || []).slice(0, 8).map(point => trimText(point, 240)),
        excerpt: trimText(brief.excerpt, excerptChars),
        accessedAt: new Date().toISOString()
      });
    } catch (error) {
      logger?.warn?.(`Could not read source ${source.url}: ${error.message}`);
      out.push(source);
    }
  }
  return out;
}

/** Append (or refresh) a "Sources & further reading" block with real URLs. */
function appendSourcesSection(description = '', sources = [], maxLength = 5000) {
  const base = String(description || '');
  const markerIndex = base.indexOf(SOURCES_MARKER);
  const body = (markerIndex >= 0 ? base.slice(0, markerIndex) : base).trimEnd();
  const seen = new Set();
  const lines = [];
  for (const source of sources) {
    const url = String(source?.url || '').trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    lines.push(`• ${trimText(source.title || url, 90)}: ${url}`);
    if (lines.length >= 6) break;
  }
  if (!lines.length) return base;
  const section = `\n\n${SOURCES_MARKER}:\n${lines.join('\n')}`;
  const room = maxLength - section.length;
  if (room < 200) return base;
  return `${body.slice(0, room)}${section}`;
}

module.exports = {
  NASA_REFERENCES,
  SOURCES_MARKER,
  nasaLinksEnabled,
  isSpaceTopic,
  nasaReferencesFor,
  enrichResearchSources,
  appendSourcesSection
};
