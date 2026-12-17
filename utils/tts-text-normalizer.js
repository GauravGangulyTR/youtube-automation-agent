'use strict';

// Pre-TTS text normalizer. Local voice models (Chatterbox, Piper, Kokoro) read
// "Dec. 16, 2026" as "Dec" + sentence end, skip symbols and mangle units, so
// narration text is rewritten into fully spoken words. Captions keep the
// readable script text; only the audio input goes through this.

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
const ORDINAL_WORDS = {
  one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth'
};

const MONTHS = {
  jan: 'January', feb: 'February', mar: 'March', apr: 'April', jun: 'June', jul: 'July', aug: 'August',
  sep: 'September', sept: 'September', oct: 'October', nov: 'November', dec: 'December'
};
const MONTH_NAMES = 'January|February|March|April|May|June|July|August|September|October|November|December';
const DAYS = { mon: 'Monday', tue: 'Tuesday', tues: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', thur: 'Thursday', thurs: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

const ABBREVIATIONS = [
  [/\be\.g\.,?/gi, 'for example,'],
  [/\bi\.e\.,?/gi, 'that is,'],
  [/\betc\./gi, 'et cetera'],
  [/\bvs\.?(?=\s)/gi, 'versus'],
  [/\bapprox\./gi, 'approximately'],
  [/\bDr\.(?=\s+[A-Z])/g, 'Doctor'],
  [/\bProf\.(?=\s+[A-Z])/g, 'Professor'],
  [/\bMr\.(?=\s+[A-Z])/g, 'Mister'],
  [/\bMrs\.(?=\s+[A-Z])/g, 'Missus'],
  [/\bMt\.(?=\s+[A-Z])/g, 'Mount'],
  [/\bNo\.\s?(?=\d)/g, 'number '],
  [/\bfig\.\s?(?=\d)/gi, 'figure '],
  [/\bca\.\s?(?=\d)/g, 'around ']
];

// Acronyms with a fuller spoken form on first use, then letters afterwards.
const ACRONYMS = {
  ISS: { first: 'International Space Station', later: 'I S S' },
  JWST: { first: 'James Webb Space Telescope', later: 'Webb telescope' },
  LEO: { first: 'low Earth orbit', later: 'low Earth orbit' },
  AU: null // handled as a unit after numbers
};
// Pronounced as words, never spelled out.
const SPOKEN_ACRONYMS = new Set(['NASA', 'ESA', 'SETI', 'CERN', 'LIGO', 'NOAA', 'JAXA', 'ISRO', 'LASER', 'RADAR', 'SONAR', 'COVID', 'UNESCO', 'NATO', 'AU']);
const SPELLED = { AI: 'A I', UFO: 'U F O', UFOS: 'U F Os', EU: 'E U', UK: 'U K', US: 'U S', USA: 'U S A', UV: 'U V', DNA: 'D N A', RNA: 'R N A', CO2: 'C O two', H2O: 'H two O', GPU: 'G P U', CPU: 'C P U', ET: 'E T' };

const UNITS = [
  ['km/s', 'kilometers per second', 'kilometer per second'],
  ['km/h', 'kilometers per hour', 'kilometer per hour'],
  ['kph', 'kilometers per hour', 'kilometer per hour'],
  ['m/s', 'meters per second', 'meter per second'],
  ['mph', 'miles per hour', 'mile per hour'],
  ['°C', 'degrees Celsius', 'degree Celsius'],
  ['°F', 'degrees Fahrenheit', 'degree Fahrenheit'],
  ['°', 'degrees', 'degree'],
  ['km', 'kilometers', 'kilometer'],
  ['cm', 'centimeters', 'centimeter'],
  ['mm', 'millimeters', 'millimeter'],
  ['nm', 'nanometers', 'nanometer'],
  ['kg', 'kilograms', 'kilogram'],
  ['mi', 'miles', 'mile'],
  ['ft', 'feet', 'foot'],
  ['lbs', 'pounds', 'pound'],
  ['lb', 'pounds', 'pound'],
  ['AU', 'astronomical units', 'astronomical unit'],
  ['ly', 'light-years', 'light-year'],
  ['kpc', 'kiloparsecs', 'kiloparsec'],
  ['pc', 'parsecs', 'parsec'],
  ['m', 'meters', 'meter'],
  ['GHz', 'gigahertz', 'gigahertz'],
  ['MHz', 'megahertz', 'megahertz'],
  ['Hz', 'hertz', 'hertz'],
  ['GW', 'gigawatts', 'gigawatt'],
  ['MW', 'megawatts', 'megawatt'],
  ['kW', 'kilowatts', 'kilowatt'],
  ['TB', 'terabytes', 'terabyte'],
  ['GB', 'gigabytes', 'gigabyte'],
  ['MB', 'megabytes', 'megabyte']
];

function integerToWords(value) {
  let n = Math.floor(Math.abs(Number(value)));
  if (!Number.isFinite(n)) return String(value);
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ''}`;
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${integerToWords(n % 100)}` : ''}`;
  const parts = [];
  for (const [size, label] of SCALES) {
    if (n >= size) {
      parts.push(`${integerToWords(Math.floor(n / size))} ${label}`);
      n %= size;
    }
  }
  if (n) parts.push(integerToWords(n));
  return parts.join(' ');
}

function numberToWords(raw) {
  const text = String(raw).replace(/,/g, '');
  const negative = text.startsWith('-');
  const [whole, fraction] = text.replace(/^-/, '').split('.');
  let words = integerToWords(Number(whole || 0));
  if (fraction) words += ` point ${fraction.split('').map(digit => ONES[Number(digit)]).join(' ')}`;
  return `${negative ? 'minus ' : ''}${words}`;
}

function ordinalWords(n) {
  const words = integerToWords(n);
  const parts = words.split(/([ -])/);
  const last = parts.pop();
  let ordinal;
  if (ORDINAL_WORDS[last]) ordinal = ORDINAL_WORDS[last];
  else if (last.endsWith('y')) ordinal = `${last.slice(0, -1)}ieth`;
  else ordinal = `${last}th`;
  return `${parts.join('')}${ordinal}`;
}

// 2026 -> "twenty twenty-six", 1969 -> "nineteen sixty-nine", 2005 -> "two thousand five".
function yearToWords(year) {
  const n = Number(year);
  if (n >= 2000 && n < 2010) return integerToWords(n);
  if (n >= 1100 && n < 2100) {
    const high = Math.floor(n / 100);
    const low = n % 100;
    if (low === 0) return `${integerToWords(high)} hundred`;
    return `${integerToWords(high)} ${low < 10 ? `oh ${ONES[low]}` : integerToWords(low)}`;
  }
  return integerToWords(n);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

function normalizeDates(text) {
  let out = text;
  // Month abbreviations ("Dec." / "Sept") before a day or year.
  out = out.replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?(?=\s+\d)/g, (_m, abbr) => MONTHS[abbr.toLowerCase()]);
  out = out.replace(/\b(Mon|Tues|Tue|Wed|Thurs|Thur|Thu|Fri|Sat|Sun)\.(?=\s*,?\s+(?:\d|[A-Z]))/g, (_m, abbr) => DAYS[abbr.toLowerCase()]);
  // "December 16, 2026" / "December 16th 2026" / "December 16"
  const monthDay = new RegExp(`\\b(${MONTH_NAMES})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(,?\\s*(\\d{4})\\b)?`, 'g');
  out = out.replace(monthDay, (_m, month, day, _rest, year) =>
    `${month} ${ordinalWords(Number(day))}${year ? `, ${yearToWords(year)}` : ''}`);
  // "16 December 2026"
  const dayMonth = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAMES})\\b(,?\\s*(\\d{4})\\b)?`, 'g');
  out = out.replace(dayMonth, (_m, day, month, _rest, year) =>
    `the ${ordinalWords(Number(day))} of ${month}${year ? `, ${yearToWords(year)}` : ''}`);
  // "in 2026" style standalone years
  out = out.replace(/\b(in|since|by|until|from|of|year|before|after|around)\s+(1[1-9]\d\d|20\d\d)\b(?!\s*(?:km|kg|m\b|%|people|stars|times))/gi,
    (_m, lead, year) => `${lead} ${yearToWords(year)}`);
  out = out.replace(/\b(1[1-9]\d\d|20\d\d)s\b/g, (_m, year) => `${yearToWords(year).replace(/y$/, 'ie')}s`);
  return out;
}

function normalizeAcronyms(text) {
  let out = text;
  for (const [acronym, forms] of Object.entries(ACRONYMS)) {
    if (!forms) continue;
    let used = false;
    out = out.replace(new RegExp(`\\b${acronym}\\b`, 'g'), () => {
      const spoken = used ? forms.later : forms.first;
      used = true;
      return spoken;
    });
  }
  // Dotted initialisms (U.S.A., U.K.) lose the periods that read as sentence ends.
  out = out.replace(/\b((?:[A-Z]\.){2,})(?=\s|,|$)/g, (_m, dotted) => dotted.replace(/\./g, ' ').trim());
  out = out.replace(/\b[A-Z][A-Z0-9]{1,5}s?\b/g, token => {
    if (SPELLED[token]) return SPELLED[token];
    if (SPOKEN_ACRONYMS.has(token)) return token;
    // No vowels -> cannot be said as a word (JWST, LHC, GPS): spell it out.
    if (/^[A-Z]{2,5}$/.test(token) && !/[AEIOUY]/.test(token)) return token.split('').join(' ');
    return token;
  });
  return out;
}

function normalizeUnitsAndNumbers(text) {
  let out = text;
  // Currency: $4.5 billion -> 4.5 billion dollars
  out = out.replace(/([$€£])\s?(\d[\d,]*(?:\.\d+)?)(\s*(?:thousand|million|billion|trillion))?/g, (_m, symbol, amount, scale = '') => {
    const unit = { $: 'dollars', '€': 'euros', '£': 'pounds' }[symbol];
    return `${amount}${scale} ${unit}`;
  });
  out = out.replace(/~\s?(?=\d)/g, 'about ');
  out = out.replace(/±\s?/g, ' plus or minus ');
  out = out.replace(/(\d)\s?%/g, '$1 percent');
  out = out.replace(/(\d)\s?x\b/g, '$1 times');
  out = out.replace(/(\d)\s?[×x]\s?10\^(-?\d+)/g, (_m, lead, exp) => `${lead} times ten to the ${numberToWords(exp)}`);
  for (const [unit, plural, singular] of UNITS) {
    const pattern = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s?${escapeRegex(unit)}(?![A-Za-z0-9])`, 'g');
    out = out.replace(pattern, (_m, amount) => `${amount} ${Number(amount.replace(/,/g, '')) === 1 ? singular : plural}`);
  }
  out = out.replace(/\b(\d+)(st|nd|rd|th)\b/g, (_m, n) => ordinalWords(Number(n)));
  // Remaining numbers: thousands separators and decimals are spoken in words so
  // "3.26" is not read as "3. 26" (sentence break) by sentence-splitting models.
  out = out.replace(/(?<![\w.])-?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\w])|(?<![\w.])-?\d+\.\d+(?![\w])/g, match => numberToWords(match));
  out = out.replace(/(?<![\w.])(\d{5,})(?![\w])/g, match => numberToWords(match));
  return out;
}

function normalizeSymbols(text) {
  return text
    .replace(/\s+\|\s+/g, '. ')
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s*\+\s*(?=\w)/g, ' plus ')
    .replace(/\s*=\s*/g, ' equals ')
    .replace(/→|->/g, ' to ')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[*_#`]+/g, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/^\s*[-•]\s+/gm, '');
}

function normalizeForTTS(input = '') {
  let text = String(input || '');
  if (!text.trim()) return '';
  text = normalizeSymbols(text);
  for (const [pattern, replacement] of ABBREVIATIONS) text = text.replace(pattern, replacement);
  text = normalizeDates(text);
  text = normalizeAcronyms(text);
  text = normalizeUnitsAndNumbers(text);
  return text
    .replace(/[ \t]+/g, ' ')
    .replace(/ +([,.!?;:])/g, '$1')
    .replace(/\.{2,}(?!\.)/g, '.')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = { normalizeForTTS, numberToWords, ordinalWords, yearToWords };
