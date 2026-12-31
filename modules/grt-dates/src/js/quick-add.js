/**
 * Events written in words, after GNOME Calendar and Thunderbird: "cena venerdì
 * alle 20 da Marco" or "dinner Friday at 8pm" read as a title, a day, a time and
 * a length, in Italian and in English. Nothing here saves anything: the program
 * shows what was understood first, so a wrong guess is caught.
 */

import { addDays, addMinutes, dayNumber, daysInMonth, formatDate, parseDate, weekday, minutesOfDay, today as todayIso, longDate, WEEKDAY_NAMES } from './time.js';

/** The longest line read: an event typed in a field, not a document. */
export const MAX_INPUT = 500;
/** The longest event a line can make, in minutes: four weeks. */
export const MAX_MINUTES = 28 * 1440;
/** An event given a time and no length lasts an hour, as a new event does. */
const DEFAULT_MINUTES = 60;

/** Days of the week, 0 for Sunday as time.js counts them, with the language of each name. */
const WEEKDAYS = {
  domenica: [0, 'it'], lunedi: [1, 'it'], martedi: [2, 'it'], mercoledi: [3, 'it'], giovedi: [4, 'it'], venerdi: [5, 'it'], sabato: [6, 'it'],
  sunday: [0, 'en'], monday: [1, 'en'], tuesday: [2, 'en'], wednesday: [3, 'en'], thursday: [4, 'en'], friday: [5, 'en'], saturday: [6, 'en'],
  dom: [0, 'it'], lun: [1, 'it'], mer: [3, 'it'], gio: [4, 'it'], ven: [5, 'it'], sab: [6, 'it'],
  mon: [1, 'en'], tue: [2, 'en'], tues: [2, 'en'], thu: [4, 'en'], thur: [4, 'en'], thurs: [4, 'en'], fri: [5, 'en'],
  mar: [2, 'it'], sat: [6, 'en'], sun: [0, 'en'], wed: [3, 'en'],
};
/** Short names that are also words or names (the sea, the sun, Gio): a day only with a dot or a date after them. */
const AMBIGUOUS_DAYS = new Set(['mar', 'sat', 'sun', 'wed', 'dom', 'lun', 'mer', 'gio', 'ven', 'sab']);
const FULL_DAYS = Object.keys(WEEKDAYS).filter((name) => name.length > 5 || name === 'sabato');

const MONTHS = {
  gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8, settembre: 9, ottobre: 10, novembre: 11, dicembre: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  gen: 1, feb: 2, mar: 3, apr: 4, mag: 5, giu: 6, lug: 7, ago: 8, set: 9, sett: 9, ott: 10, nov: 11, dic: 12,
  jan: 1, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, dec: 12,
};
/** Month names English puts before the day, as in January 3; Italian puts the day first. */
const ENGLISH_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec'];

const NUMBER_WORDS = {
  "un'": 1, un: 1, uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, undici: 11, dodici: 12,
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

/** Today, tomorrow and the rest, with the part of the day some of them name. */
const RELATIVE = {
  oggi: [0], today: [0], domani: [1], tomorrow: [1], dopodomani: [2], 'the day after tomorrow': [2], 'day after tomorrow': [2],
  stasera: [0, 'evening'], stanotte: [0, 'night'], tonight: [0, 'evening'], stamattina: [0, 'morning'], stamani: [0, 'morning'], stamane: [0, 'morning'],
  domattina: [1, 'morning'], 'this morning': [0, 'morning'], 'this afternoon': [0, 'afternoon'], 'this evening': [0, 'evening'],
};
const PARTS = { mattina: 'morning', mattino: 'morning', pomeriggio: 'afternoon', sera: 'evening', serata: 'evening', notte: 'night', morning: 'morning', afternoon: 'afternoon', evening: 'evening', night: 'night' };

/** Words that join the parts of a line, dropped when left at either end of the title. */
const JOINERS = new Set(['alle', 'ore', 'il', 'lo', 'la', 'le', 'di', 'del', 'della', 'dal', 'dalla', 'dallo', 'per', 'dalle', 'a', 'e', 'on', 'at', 'the', 'for', 'from', 'to', 'and', 'in', 'of', 'this', 'next', 'questo', 'prossimo', 'starting']);

const alternation = (words) => words.slice().sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';
const re = (source) => new RegExp(source, 'gu');

const FULL_DAY_NAMES = alternation(FULL_DAYS);
const SHORT_DAY_NAMES = alternation(Object.keys(WEEKDAYS).filter((name) => !FULL_DAYS.includes(name)));
const MONTH_NAMES = alternation(Object.keys(MONTHS));
const EN_MONTH_NAMES = alternation(ENGLISH_MONTHS);
const NUMBER_NAMES = alternation(Object.keys(NUMBER_WORDS));
const RELATIVE_NAMES = alternation(Object.keys(RELATIVE));
const PART_NAMES = alternation(Object.keys(PARTS));
const ORDINAL = '(?:st|nd|rd|th|°|º)?';
const SUFFIX = '(?:\\s*(am|pm|a\\.m\\.?|p\\.m\\.?))?';
const HALF = "(?:\\s+e\\s+(mezza|mezzo|un quarto|quarto|tre quarti))?";
const PART = `(?:\\s+(?:di|del|della|dello|in the|at|of the)\\s+(${PART_NAMES}))?`;
const CLOCK = `(\\d{1,2})(?:([:.])(\\d{2}))?${SUFFIX}${HALF}`;

/**
 * The patterns, in the order they are tried: a later one never takes words an
 * earlier one took. Each reads its match, or refuses it by giving null.
 */
const RULES = [
  { kind: 'range', pattern: re(`${B}(?:dalle(?:\\s+ore)?|from|between|tra le|fra le)\\s+${CLOCK}\\s+(?:alle|to|till|until|and|e le|-)\\s+${CLOCK}${PART}${E}`), read: readRange },
  { kind: 'range', pattern: re(`${B}(\\d{1,2})(?:(:)(\\d{2}))?\\s*(am|pm)?\\s*[-–]\\s*(\\d{1,2})(?:(:)(\\d{2}))?\\s*(am|pm)?${E}`), read: readDashRange },
  { kind: 'time', pattern: re(`${B}(?:(?:a|at|alle|verso|around)\\s+)?(mezzogiorno|mezzanotte|noon|midday|midnight)${E}`), read: readNamedTime },
  { kind: 'time', pattern: re(`${B}all'una${PART}${E}`), read: readOneOClock },
  { kind: 'time', pattern: re(`(?:${B}(alle(?:\\s+ore)?|ore|at|around|verso le)\\s+|${B}(h)\\s?|(@)\\s?|${B})${CLOCK}${PART}(?![\\p{L}\\p{N}]|[.:/-]\\d)`), read: readTime },
  { kind: 'duration', pattern: re(`${B}(?:per|for|lasting)\\s+(?:(mezz'ora|mezzora|half an hour|an hour and a half|un'ora e mezza|un'ora e mezzo)|(\\d{1,4}(?:[.,]\\d{1,2})?|${NUMBER_NAMES})\\s*(ore|ora|h|hours?|hrs?|minuti|minuto|min|mins|minutes?|giorni|giorno|days?|settimane|settimana|weeks?)(?:\\s+(?:e|and)\\s+(?:(mezza|mezzo|a half)|(\\d{1,2})(?:\\s*(?:minuti|min|mins|minutes?))?)|\\s+(\\d{1,2})\\s*(?:minuti|min|mins|minutes?))?)${E}`), read: readDuration },
  { kind: 'date', pattern: re(`${B}(?:(?:il|on|the)\\s+)?(\\d{4})-(\\d{1,2})-(\\d{1,2})${E}`), read: (m, c) => calendarDate(c, +m[1], +m[2], +m[3]) },
  { kind: 'date', pattern: re(`${B}(?:(?:il|l'|on|the)\\s*)?(\\d{1,2})(?:/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?|([.-])(\\d{1,2})\\4(\\d{4}|\\d{2}))${E}`), read: readNumericDate },
  { kind: 'date', pattern: re(`${B}(?:(?:il|l'|on|the)\\s*)?(\\d{1,2})${ORDINAL}\\s*(?:(?:di|of)\\s+)?(${MONTH_NAMES})\\.?(?:,?\\s+(\\d{4}))?${E}`), read: (m, c) => namedDate(c, +m[1], m[2], m[3]) },
  { kind: 'date', pattern: re(`${B}(?:on\\s+)?(${EN_MONTH_NAMES})\\.?\\s+(\\d{1,2})${ORDINAL}(?:,?\\s+(\\d{4}))?${E}(?!\\s*(?:[:.]\\d|am|pm|a\\.m|p\\.m))`), read: readEnglishDate },
  { kind: 'relative', pattern: re(`${B}(${RELATIVE_NAMES})(?:\\s+(${PART_NAMES}))?${E}`), read: readRelative },
  { kind: 'relative', pattern: re(`${B}(?:in|tra|fra)\\s+(\\d{1,3}|${NUMBER_NAMES})\\s+(giorni|giorno|days?|settimane|settimana|weeks?)${E}`), read: readInDays },
  // Whole names first, so the short ones, which are often words, are only read when no whole name is there.
  { kind: 'weekday', pattern: re(`${B}(?:(?:il|la|di|on|this|questo|questa|next|prossimo|prossima)\\s+)?(${FULL_DAY_NAMES})()(?:\\s+(prossimo|prossima))?${E}`), read: readWeekday },
  { kind: 'weekday', pattern: re(`${B}(?:(?:il|la|di|on|this|questo|questa|next|prossimo|prossima)\\s+)?(${SHORT_DAY_NAMES})(\\.)?(?:\\s+(prossimo|prossima))?${E}`), read: readWeekday },
  { kind: 'date', pattern: re(`${B}(?:il|l'|the|on the)\\s*(\\d{1,2})${ORDINAL}${E}(?!\\s*(?:[:./-]\\d|am|pm))`), read: (m, c) => dayOfMonth(c, +m[1]) },
];

/** Hours on a 24-hour clock from a reading of one: its am or pm, or the part of the day named after it. */
function hourOf(hour, suffix, part) {
  const meridiem = suffix ? suffix.replace(/\./g, '')[0] : null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    return meridiem === 'p' ? (hour % 12) + 12 : hour % 12;
  }
  if (hour > 23) return null;
  if (part === 'evening' || part === 'afternoon') return hour >= 1 && hour < 12 ? hour + 12 : hour;
  if (part === 'night') return hour >= 6 && hour < 12 ? hour + 12 : hour === 12 ? 0 : hour;
  return hour;
}

const QUARTERS = { mezza: 30, mezzo: 30, 'un quarto': 15, quarto: 15, 'tre quarti': 45 };

/** A time read from its digits, am or pm, the half or quarter after it and the part of the day; null when it is not one. */
function clock(hourText, separator, minuteText, suffix, quarter, part) {
  const named = part ? PARTS[part] : null;
  const hour = hourOf(Number(hourText), suffix, named);
  let minutes = minuteText === undefined ? 0 : Number(minuteText);
  if (quarter) {
    if (minuteText !== undefined) return null;
    minutes = QUARTERS[quarter];
  }
  if (hour === null || minutes > 59) return null;
  return { minutes: hour * 60 + minutes, suffix: Boolean(suffix), part: named };
}

function readTime(m) {
  const [, connector, h, at, hour, separator, minutes, suffix, quarter, part] = m;
  const anchored = Boolean(connector || h || at);
  // A number alone is a day as often as an hour: it is a time only with a word before it, its minutes or am and pm.
  if (!anchored && minutes === undefined && !suffix) return null;
  // A dot is a time's only when something else says it is one, as 3.10 may be a date.
  if (separator === '.' && !anchored && !suffix && Number(hour) < 13) return null;
  const time = clock(hour, separator, minutes, suffix, quarter, part);
  if (!time) return anchored || suffix ? { invalid: 'is not a time of day' } : null;
  return { time };
}

function readOneOClock(m) {
  const part = m[1] ? PARTS[m[1]] : null;
  // "All'una" is one in the afternoon unless the night or the morning is named.
  return { time: { minutes: part === 'night' || part === 'morning' ? 60 : 13 * 60, suffix: false, part } };
}

function readNamedTime(m) {
  return { time: { minutes: m[1] === 'mezzanotte' || m[1] === 'midnight' ? 0 : 12 * 60, suffix: true, part: null } };
}

function readRange(m) {
  const [, h1, s1, m1, x1, q1, h2, s2, m2, x2, q2, part] = m;
  // From 8 to 10pm: the first takes the second's pm when that keeps it before.
  const inherited = !x1 && x2 && Number(h1) <= Number(h2) ? x2 : x1;
  const from = clock(h1, s1, m1, inherited, q1, part);
  const to = clock(h2, s2, m2, x2, q2, part);
  return from && to ? { time: from, endTime: to } : null;
}

function readDashRange(m) {
  const [, h1, c1, m1, x1, h2, c2, m2, x2] = m;
  // 20-22 may be anything; a range of times shows its minutes or am and pm.
  if (!c1 && !c2 && !x1 && !x2) return null;
  const inherited = !x1 && x2 && Number(h1) <= Number(h2) ? x2 : x1;
  const from = clock(h1, c1, m1, inherited);
  const to = clock(h2, c2, m2, x2);
  return from && to ? { time: from, endTime: to } : null;
}

function readDuration(m) {
  const [, phrase, amountText, unit, half, extraAfterAnd, extraMinutes] = m;
  let minutes;
  if (phrase) minutes = /an hour and|un'ora e/.test(phrase) ? 90 : 30;
  else {
    const amount = NUMBER_WORDS[amountText] ?? Number(amountText.replace(',', '.'));
    const per = /^(ore|ora|h|hour|hr)/.test(unit) ? 60 : /^(minut|min)/.test(unit) ? 1 : /^(giorn|day)/.test(unit) ? 1440 : 7 * 1440;
    minutes = amount * per;
    const extra = half ? 30 : Number(extraAfterAnd ?? extraMinutes ?? 0);
    // Half an hour or minutes after hours, not after days or minutes.
    if ((half || extraAfterAnd || extraMinutes) && per !== 60) return null;
    if (extra > 59) return null;
    minutes += extra;
    if (per >= 1440 && Number.isInteger(amount)) return checkedLength({ minutes: Math.round(minutes), days: amount * (per / 1440) });
  }
  return checkedLength({ minutes: Math.round(minutes), days: null });
}

function checkedLength(length) {
  if (!Number.isFinite(length.minutes) || length.minutes <= 0) return null;
  if (length.minutes > MAX_MINUTES) return { tooLong: true };
  return { length };
}

/** The year a date without one falls in: this year's if it is still to come, or next year's. */
function nextYearOf(c, month, day) {
  for (let year = c.year; year <= c.year + 8; year += 1) {
    if (day > daysInMonth(year, month)) continue;
    const iso = formatDate({ year, month, day });
    if (dayNumber(iso) >= dayNumber(c.today)) return iso;
  }
  return null;
}

const NO_SUCH_DAY = { invalid: 'is not a day of the calendar' };

function calendarDate(c, year, month, day) {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return NO_SUCH_DAY;
  return { date: formatDate({ year, month, day }), explicit: true };
}

function withYear(c, month, day, yearText) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return NO_SUCH_DAY;
  if (!yearText) {
    const date = nextYearOf(c, month, day);
    return date ? { date, explicit: true } : NO_SUCH_DAY;
  }
  const year = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText);
  return calendarDate(c, year, month, day);
}

function readNumericDate(m, c) {
  const [, first, slashSecond, slashYear, , dotSecond, dotYear] = m;
  const second = slashSecond ?? dotSecond;
  const year = slashYear ?? dotYear;
  // 3/1 is the 3rd of January in Italy and Britain, and the 1st of March in the United States.
  const [day, month] = c.order === 'mdy' ? [Number(second), Number(first)] : [Number(first), Number(second)];
  return withYear(c, month, day, year);
}

function namedDate(c, day, name, year) {
  return withYear(c, MONTHS[name], day, year);
}

function readEnglishDate(m, c) {
  // Mar before a number is Tuesday to an Italian, and March in English.
  if (m[1] === 'mar' && c.language === 'it') return null;
  return withYear(c, MONTHS[m[1]], Number(m[2]), m[3]);
}

function readRelative(m, c) {
  const [offset, part] = RELATIVE[m[1]];
  return { date: addDays(c.today, offset), part: m[2] ? PARTS[m[2]] : part ?? null };
}

function readInDays(m, c) {
  const count = NUMBER_WORDS[m[1]] ?? Number(m[1]);
  const days = /^(settiman|week)/.test(m[2]) ? count * 7 : count;
  if (!(days > 0) || days > 3660) return null;
  return { date: addDays(c.today, days) };
}

/** The next day of the month with that number, this month or a later one; with a day of the week, the next that is that day, within three months. */
function dayOfMonth(c, day, wanted = null) {
  if (day < 1 || day > 31) return null;
  const { year, month } = parseDate(c.today);
  let first = null;
  for (let i = 0; i < (wanted === null ? 48 : 4); i += 1) {
    const y = year + Math.floor((month - 1 + i) / 12);
    const mo = ((month - 1 + i) % 12) + 1;
    if (day > daysInMonth(y, mo)) continue;
    const iso = formatDate({ year: y, month: mo, day });
    if (dayNumber(iso) < dayNumber(c.today)) continue;
    first ??= iso;
    // Friday the 20th is the next 20th that is a Friday.
    if (wanted === null || weekday(iso) === wanted) return { date: iso, explicit: true };
  }
  return first && { date: first, explicit: true, mismatch: wanted };
}

/** A day number after a day's name: bare in Italian unless a month or a time follows, with an ordinal in English. */
const ITALIAN_DAY_NUMBER = new RegExp(`^\\s+(\\d{1,2})(?:°|º)?(?![\\p{L}\\p{N}]|\\s*(?:[:./-]\\d|am|pm)|\\s*(?:(?:di|of)\\s+)?(?:${MONTH_NAMES})${E})`, 'u');
const ENGLISH_DAY_NUMBER = /^\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)(?![\p{L}\p{N}])/u;
const MONTH_AFTER = new RegExp(`^\\s+(?:the\\s+)?\\d{1,2}${ORDINAL}\\s*(?:(?:di|of)\\s+)?(?:${MONTH_NAMES})${E}`, 'u');

function readWeekday(m, c, folded) {
  const [whole, name, dot, after] = m;
  const [day, language] = WEEKDAYS[name];
  const next = /^(next|prossim)/.test(whole) || Boolean(after);
  // A day number after the name: bare in Italian (venerdì 20), with an ordinal or "the" in English (Friday the 20th).
  const rest = folded.slice(m.index + whole.length);
  const number = (language === 'it' ? ITALIAN_DAY_NUMBER : ENGLISH_DAY_NUMBER).exec(rest);
  const monthAfter = MONTH_AFTER.test(rest);
  if (AMBIGUOUS_DAYS.has(name) && !dot && !number && !monthAfter) return null;
  if (number) {
    const found = dayOfMonth(c, Number(number[1]), day);
    if (found) return { ...found, weekday: day, to: m.index + whole.length + number[0].length };
  }
  const shift = (day - weekday(c.today) + 7) % 7;
  return { date: addDays(c.today, shift === 0 && next ? 7 : shift), weekday: day, fromWeekday: true };
}

/** Lowercase without accents, one character for each of the line, so what matched can be cut from the title. */
function fold(text) {
  let out = '';
  for (const unit of text) {
    const plain = unit.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    out += plain.length === unit.length ? plain : unit.toLowerCase().length === unit.length ? unit.toLowerCase() : unit;
  }
  return out;
}

const minutesText = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

function lengthText({ minutes, days }) {
  if (days) return days === 1 ? '1 day' : `${days} days`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = hours ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : '';
  const m = rest ? `${rest} ${rest === 1 ? 'minute' : 'minutes'}` : '';
  return [h, m].filter(Boolean).join(' ');
}

/** What is left of the line once the date and time are taken: the title, without the joining words that were theirs. */
function titleOf(text, taken) {
  const words = [...text.matchAll(/\S+/gu)].map((m) => ({ word: m[0], from: m.index, to: m.index + m[0].length }))
    .filter((w) => !taken.slice(w.from, w.to).every(Boolean));
  // A word taken in part keeps only what was not.
  for (const w of words) {
    let kept = '';
    for (let i = w.from; i < w.to; i += 1) kept += taken[i] ? ' ' : text[i];
    w.word = kept.trim();
  }
  const gone = taken.slice();
  // Only a word before what was taken went with it: in "venerdì alle terme" the alle is the title's.
  const beforeTaken = (w) => {
    let j = w.to;
    while (j < text.length && /\s/.test(text[j]) && !gone[j]) j += 1;
    return gone[j] === true;
  };
  const joiner = (w) => JOINERS.has(fold(w.word).replace(/[,;:.!?]+$/, '')) || /^[,;:\-–]+$/.test(w.word);
  // "Ferie dal lunedì": the dal went with the day, and a joining word before one dropped went too.
  let kept = words;
  for (let changed = true; changed;) {
    changed = false;
    kept = kept.filter((w) => {
      if (!joiner(w) || !beforeTaken(w)) return true;
      for (let i = w.from; i < w.to; i += 1) gone[i] = true;
      changed = true;
      return false;
    });
  }
  const title = kept.map((w) => w.word).filter(Boolean).join(' ').replace(/\s+([,;:.!?])/g, '$1').replace(/^[,;:\-–\s]+|[,;:\-–\s]+$/g, '');
  if (!title) return '';
  const [first, ...rest] = title;
  // A letter whose capital is two, as ß is SS, stays as it was typed.
  const upper = first.toLocaleUpperCase();
  return (upper.length === first.length ? upper : first) + rest.join('');
}

/**
 * Reads a line as an event.
 * @param {string} input
 * @param {{today?: string, locale?: string}} options today as YYYY-MM-DD; the locale orders numeric dates and settles words both languages have
 * @returns {{ok: false, reason: string} | {ok: true, summary: string, allDay: boolean, start: {date: string, time: ?string}, end: {date: string, time: ?string}, understood: {text: string, means: string}[], warnings: string[]}}
 */
export function parseQuickEvent(input, options = {}) {
  if (typeof input !== 'string') return { ok: false, reason: 'Type what the event is, and when' };
  // Control characters and the typographer's apostrophe become what the patterns read, one for one.
  const text = input.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/[’‘`´]/g, "'").replace(/[\u00a0\u2000-\u200b\u202f]/g, ' ');
  if (!text.trim()) return { ok: false, reason: 'Type what the event is, and when' };
  if (text.length > MAX_INPUT) return { ok: false, reason: `That is too long for one event: at most ${MAX_INPUT} characters` };

  const today = /^\d{4}-\d{2}-\d{2}$/.test(options.today ?? '') ? options.today : todayIso();
  const locale = String(options.locale ?? 'en-GB');
  const c = {
    today,
    year: parseDate(today).year,
    language: /^it\b/i.test(locale) ? 'it' : 'en',
    order: /^en-(US|PH)\b/i.test(locale) ? 'mdy' : 'dmy',
  };
  const folded = fold(text);
  const taken = new Array(text.length).fill(false);
  const found = {};
  const understood = [];
  const warnings = [];

  for (const rule of RULES) {
    const slot = rule.kind === 'range' ? 'time' : rule.kind === 'relative' ? 'date' : rule.kind;
    if (found[slot] && rule.kind !== 'weekday') continue;
    if (rule.kind === 'weekday' && found.weekday) continue;
    rule.pattern.lastIndex = 0;
    for (const m of folded.matchAll(rule.pattern)) {
      // The joining word before a match is part of it; the text it takes starts at its first character that is not a space.
      const from = m.index + (m[0].length - m[0].trimStart().length);
      let to = m.index + m[0].length;
      if (taken.slice(from, to).some(Boolean)) continue;
      const piece = rule.read(m, c, folded);
      if (!piece) continue;
      if (piece.tooLong) { warnings.push(`"${text.slice(from, to).trim()}" is longer than an event can be here, ${MAX_MINUTES / 1440} days at most`); continue; }
      if (piece.invalid) { warnings.push(`"${text.slice(from, to).trim()}" ${piece.invalid}`); continue; }
      if (piece.to) to = piece.to;
      if (taken.slice(from, to).some(Boolean)) continue;
      for (let i = from; i < to; i += 1) taken[i] = true;
      const words = text.slice(from, to).trim();
      found[slot] = { ...piece, words, from };
      if (rule.kind === 'weekday' && !found.date) found.date = found.weekday;
      break;
    }
  }

  // An explicit date wins over a day of the week, which is checked against it.
  const when = found.date;
  const date = when?.date ?? today;
  const weekdayGiven = found.weekday?.weekday ?? when?.mismatch ?? null;
  if (weekdayGiven !== null && weekday(date) !== weekdayGiven) {
    warnings.push(`${longDate(date)} is a ${WEEKDAY_NAMES[weekday(date)]}, not a ${WEEKDAY_NAMES[weekdayGiven]}`);
  }
  if (when) {
    const parts = [when, found.weekday].filter((piece, i, all) => piece && all.indexOf(piece) === i).sort((a, b) => a.from - b.from);
    understood.push({ text: parts.map((piece) => piece.words).join(' … '), means: longDate(date) });
  }

  const time = found.time ? { ...found.time.time } : null;
  // Tonight at 8 is eight in the evening: the part of the day goes to a time that did not say am or pm.
  if (time && !time.suffix && !time.part && when?.part) {
    const hour = hourOf(Math.floor(time.minutes / 60), null, when.part);
    if (hour !== null) time.minutes = hour * 60 + (time.minutes % 60);
  }

  let allDay = !time;
  let start = { date, time: null };
  let end = { date: addDays(date, 1), time: null };
  const length = found.duration?.length ?? null;
  if (time) {
    start = { date, time: minutesText(time.minutes) };
    if (found.time.endTime) {
      let span = found.time.endTime.minutes - time.minutes;
      // Ten to two at night ends the next day.
      if (span <= 0) span += 1440;
      end = addMinutes(start, span);
      understood.push({ text: found.time.words, means: `${start.time} to ${end.time}` });
    } else {
      end = addMinutes(start, length?.minutes ?? DEFAULT_MINUTES);
      understood.push({ text: found.time.words, means: start.time });
    }
  } else if (length?.days) {
    end = { date: addDays(date, length.days), time: null };
  } else if (length) {
    warnings.push('A length in hours needs a time to start at: the event is all day');
  }
  if (found.duration && !found.time?.endTime) understood.push({ text: found.duration.words, means: lengthText(length) });
  if (found.duration && found.time?.endTime) warnings.push(`"${found.duration.words}" was left aside: the times give the end`);
  if (dayNumber(start.date) < dayNumber(today)) warnings.push('That day is already past');
  if (!understood.length) warnings.push('No day or time was found in it: the event is today, all day');
  allDay = !time;
  const summary = titleOf(text, taken);
  const left = fold(summary);
  if (/(?<!\p{L})(ogni|every|tutti i|tutte le)(?!\p{L})/u.test(left)) warnings.push('Repeats are not read here: choose Edit to set one');
  if (/(?<!\p{L})(dal|from|between|tra il)\s+(the\s+)?\d{1,2}(?!\d|:|\.\d).*(?<!\p{L})(al|to|till|until|and|e il)\s+(the\s+)?\d/u.test(fold(text))) warnings.push('Only one day was read: choose Edit to set the last one');

  return { ok: true, summary, allDay, start, end, understood, warnings };
}

/** The event in a line, as the preview shows it: Friday 25 December 2026, 20:00 to 21:00. */
export function describeQuickEvent(event) {
  if (!event?.ok) return '';
  if (event.allDay) {
    const last = addDays(event.end.date, -1);
    return last === event.start.date ? `${longDate(event.start.date)}, all day` : `${longDate(event.start.date)} to ${longDate(last)}, all day`;
  }
  const sameDay = event.end.date === event.start.date;
  return `${longDate(event.start.date)}, ${event.start.time} to ${sameDay ? '' : `${longDate(event.end.date)}, `}${event.end.time}`;
}

/** Minutes the event lasts, for the form that edits it further. */
export function quickEventMinutes(event) {
  if (!event?.ok || event.allDay) return null;
  return (dayNumber(event.end.date) - dayNumber(event.start.date)) * 1440 + minutesOfDay(event.end.time) - minutesOfDay(event.start.time);
}
