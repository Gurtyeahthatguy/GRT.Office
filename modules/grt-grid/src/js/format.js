/** Turning a value into what the cell shows. */

import { isError, formatNumberForText, roundBy } from './engine/values.js';
import { fromSerial } from './functions/index.js';

/**
 * A format pattern in pieces: quoted text, escaped characters and the codes
 * spreadsheets write as literal text are literals; the rest is code.
 */
function pieces(section) {
  const out = [];
  const literal = (text) => out.push({ literal: text });
  for (let i = 0; i < section.length; i += 1) {
    const c = section[i];
    const noon = /^(AM\/PM|A\/P)/i.exec(section.slice(i));
    if (noon) {
      out.push({ code: noon[0], noon: true });
      i += noon[0].length - 1;
    } else if (c === '"') {
      const end = section.indexOf('"', i + 1);
      literal(section.slice(i + 1, end === -1 ? section.length : end));
      i = end === -1 ? section.length : end;
    } else if (c === '\\') {
      literal(section[i + 1] ?? '');
      i += 1;
    } else if (c === '[') {
      const end = section.indexOf(']', i);
      const inner = section.slice(i + 1, end === -1 ? section.length : end);
      const currency = /^\$([^-]*)/.exec(inner);
      if (/^(h+|m+|s+)$/i.test(inner)) out.push({ code: inner, elapsed: true });
      else if (currency && currency[1]) literal(currency[1]);
      i = end === -1 ? section.length : end;
    } else if (c === '_') {
      literal(' ');
      i += 1;
    } else if (c === '*') {
      i += 1;
    } else {
      out.push({ code: c });
    }
  }
  return out;
}

const DATE_PART = /^[ymdhs]$/i;

/** The codes of a part of a format in a row; the tenths of a second in `ss.0` are not the digits of a number. */
const codesOf = (parts) => parts.filter((part) => part.code).map((part) => part.code).join('').replace(/(s)\.0+/gi, '$1');

/** Whether a format shows a date: years, days, or months without hours or seconds beside them. */
export function isDateFormat(pattern) {
  if (!pattern || typeof pattern !== 'string') return false;
  const codes = pieces(section(pattern, 1).text).filter((p) => p.code).map((p) => p.code[0].toLowerCase());
  return codes.includes('y') || codes.includes('d') || (codes.includes('m') && !codes.includes('h') && !codes.includes('s'));
}

const CONDITION = /^(?:\[[^\]]*\])*?\[(<=|>=|<>|=|<|>)\s*(-?[\d.]+)\]/;
const HOLDS = { '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b, '=': (a, b) => a === b, '<>': (a, b) => a !== b };

function sectionsOf(pattern) {
  const sections = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '\\' && !quoted) {
      current += c + (pattern[i + 1] ?? '');
      i += 1;
      continue;
    }
    if (c === '"') quoted = !quoted;
    if (c === ';' && !quoted) {
      sections.push(current);
      current = '';
    } else current += c;
  }
  sections.push(current);
  return sections;
}

/** Whether a format shows a date or a time of day. */
export function isTimeFormat(pattern) {
  if (!pattern || typeof pattern !== 'string') return false;
  const codes = codesOf(pieces(section(pattern, 1).text));
  return /[ymdhs]/i.test(codes) && !/[#0?]|general/i.test(codes);
}

/** The section of a pattern that applies to a number: positive;negative;zero, or the first whose condition in brackets holds. An empty one shows nothing. */
function section(pattern, value) {
  const sections = sectionsOf(pattern).slice(0, 3);
  const conditions = sections.map((text) => CONDITION.exec(text));
  if (conditions.some(Boolean)) {
    const last = sections.length - 1;
    const at = conditions.findIndex((c, i) => (c ? HOLDS[c[1]](value, Number(c[2])) : i === last || (i === 0 ? value > 0 : value < 0)));
    // No section takes it: the last one does, as LibreOffice does, sign and all.
    return { text: sections[at === -1 ? last : at], signed: true };
  }
  if (value < 0 && sections.length > 1) return { text: sections[1], signed: false };
  if (value === 0 && sections.length > 2) return { text: sections[2], signed: false };
  return { text: sections[0], signed: true };
}

/** Text as a format shows it: by the fourth section, or by the last one that has an `@`; otherwise as it is. */
function formatText(value, pattern) {
  const sections = sectionsOf(pattern);
  const text = sections[3] ?? (pieces(sections[sections.length - 1]).some((part) => part.code === '@') ? sections[sections.length - 1] : '@');
  return pieces(text).map((part) => (part.code === '@' ? value : part.literal ?? part.code)).join('');
}

/**
 * @param {*} value
 * @param {?string} pattern
 * @returns {string}
 */
export function formatValue(value, pattern = null) {
  if (value === null || value === undefined) return '';
  if (isError(value)) return value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';

  if (typeof value !== 'number') return pattern ? formatText(String(value), pattern) : String(value);
  if (!pattern || /^general$/i.test(pattern.trim()) || pattern.trim() === '@') return formatNumberForText(value);

  const chosen = section(pattern, value);
  const parts = pieces(chosen.text);
  const codes = codesOf(parts);
  const shown = chosen.signed ? value : Math.abs(value);

  if (/[ymdhs]/i.test(codes) && !/[#0?]/.test(codes)) return formatDate(shown, parts);
  if (!/[#0?]/.test(codes)) {
    if (/general/i.test(codes)) return parts.map((part) => part.literal ?? part.code).join('').replace(/general/i, () => formatNumberForText(shown));
    return parts.map((part) => (part.code === '@' ? formatNumberForText(shown) : part.literal ?? part.code)).join('');
  }
  return formatNumber(shown, parts);
}

const CURRENCIES = { GB: '£', US: '$', CA: '$', AU: '$', NZ: '$', CH: 'CHF', JP: '¥', CN: '¥', IN: '₹', SE: 'kr', NO: 'kr', DK: 'kr', PL: 'zł' };

/** The currency format of the region the system language names, euros when it names none. */
export function currencyFormat(language = globalThis.navigator?.language ?? '') {
  const region = String(language).split('-')[1]?.toUpperCase() ?? '';
  const symbol = CURRENCIES[region] ?? '€';
  return symbol === '$' || symbol === '£' ? `"${symbol}"#,##0.00` : `#,##0.00 "${symbol}"`;
}

/** The colours a format section may name, as Calc and Excel draw them. */
const COLOURS = {
  black: '#000000', blue: '#0000ff', cyan: '#00ffff', green: '#00ff00', magenta: '#ff00ff', red: '#ff0000',
  white: '#ffffff', yellow: '#ffff00', brown: '#808000', grey: '#808080', gray: '#808080',
};

/** The colour the part of a format that shows a number names, such as red in `0.00;[RED]-0.00`. */
export function formatColor(value, pattern) {
  if (typeof value !== 'number' || !pattern) return null;
  const name = /^(?:\[[^\]]*\])*?\[([a-z]+)\]/i.exec(section(pattern, value).text)?.[1]?.toLowerCase();
  return COLOURS[name] ?? null;
}

/** Whether a formatted value should sit right or left in its cell. */
export function alignmentFor(value) {
  if (value === null || value === undefined) return 'left';
  if (isError(value)) return 'center';
  if (typeof value === 'number') return 'right';
  if (typeof value === 'boolean') return 'center';
  return 'left';
}

// Numbers

/** Formats a number with the numeric run of a pattern, its literals kept around it. */
function formatNumber(value, parts) {
  const written = parts.map((part) => (part.code ?? '\u0000')).join('');
  if (/[#0?]\/[#0?\d]/.test(written)) return fraction(value, parts);
  // Digits with other characters between them, as in 000-00-0000, are filled from the right.
  if (/[#0?][^#0?.,%]+[#0?]/.test(written) && !/[.,%]|E[+-]/i.test(written)) return masked(value, parts);
  const isNumeric = (c) => /[#0?,.Ee+\-]/.test(c);
  const first = parts.findIndex((part) => part.code && /[#0?]/.test(part.code));
  let last = first;
  while (last + 1 < parts.length && parts[last + 1].code && isNumeric(parts[last + 1].code)) last += 1;
  const before = parts.slice(0, first).map((part) => part.literal ?? part.code).join('');
  const after = parts.slice(last + 1).map((part) => part.literal ?? part.code).join('');
  const core = parts.slice(first, last + 1).map((part) => part.code).join('');
  const percent = parts.some((part) => part.code === '%');
  // The minus goes before the whole of a one-part format, symbol and all, as in -$1.00.
  const body = numberCore(Math.abs(percent ? value * 100 : value), core);
  return `${value < 0 && /[1-9]/.test(body.replace(/E.*$/i, '')) ? '-' : ''}${before}${body}${after}`;
}

function numberCore(value, core) {
  const exponent = /[Ee][+-]/.exec(core);
  if (exponent) {
    const mantissa = core.slice(0, exponent.index);
    const decimals = (mantissa.split('.')[1] ?? '').replace(/[^#0?]/g, '').length;
    const digits = core.slice(exponent.index + 2).replace(/[^0]/g, '').length || 1;
    const [m, e] = value.toExponential(decimals).split('e');
    const power = Number(e);
    const sign = power < 0 ? '-' : (exponent[0][1] === '+' ? '+' : '');
    return `${m}E${sign}${String(Math.abs(power)).padStart(digits, '0')}`;
  }

  // Commas at the end of the digits divide by a thousand each.
  const commas = /,+$/.exec(core.replace(/%/g, ''))?.[0].length ?? 0;
  const [head0 = '', fractionPattern = ''] = core.replace(/%/g, '').split('.');
  const early = /,+$/.exec(head0)?.[0].length ?? 0;
  const intPattern = head0.replace(/,+$/, '');
  const decimals = (fractionPattern.match(/[#0?]/g) ?? []).length;
  const grouped = intPattern.includes(',');
  const scale = 1000 ** (core.includes('.') ? commas + early : commas);

  const negative = value < 0;
  const fixed = roundBy(Math.round, Math.abs(value / scale), 10 ** decimals).toFixed(decimals);
  const [whole, fraction = ''] = fixed.split('.');

  const minimumDigits = (intPattern.match(/0/g) ?? []).length;
  let head = whole === '0' && minimumDigits === 0 && decimals > 0 ? '' : whole.padStart(Math.max(1, minimumDigits), '0');
  if (grouped && head) head = head.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  // A `#` after the decimal point means "only if there is something there".
  let tail = fraction;
  const required = (fractionPattern.match(/0/g) ?? []).length;
  while (tail.length > required && tail.endsWith('0')) tail = tail.slice(0, -1);

  const body = tail ? `${head || '0'}.${tail}` : (head || '0');
  return `${negative && Number(fixed) !== 0 ? '-' : ''}${body}`;
}

/** Digits put into their places from the right, whatever stands between the places; what is left over goes before the first. */
function masked(value, parts) {
  const places = parts.filter((part) => part.code && /[#0?]/.test(part.code)).length;
  const digits = String(Math.round(Math.abs(value))).padStart(places, '\u0000');
  let at = digits.length - places;
  let started = at > 0;
  const lead = digits.slice(0, at);
  const out = [];
  for (const part of parts) {
    if (!part.code || !/[#0?]/.test(part.code)) { out.push(part.literal ?? part.code); continue; }
    const digit = digits[at];
    out.push(at === digits.length - places ? lead : '', digit === '\u0000' ? { 0: '0', '#': '', '?': ' ' }[part.code] : digit);
    if (digit !== '\u0000') started = true;
    at += 1;
  }
  return `${value < 0 && started && Math.round(value) !== 0 ? '-' : ''}${out.join('')}`;
}

/** The nearest fraction whose denominator has at most so many digits. */
function nearest(x, most) {
  let [a, b, c, d] = [0, 1, 1, 0];
  let rest = x;
  for (let i = 0; i < 40; i += 1) {
    const whole = Math.floor(rest);
    if (whole * d + b > most) {
      const k = Math.floor((most - b) / d);
      const [n, m] = [k * c + a, k * d + b];
      return Math.abs(n / m - x) < Math.abs(c / d - x) ? [n, m] : [c, d];
    }
    [a, b, c, d] = [c, d, whole * c + a, whole * d + b];
    if (rest - whole < 1e-10) break;
    rest = 1 / (rest - whole);
  }
  return [c, d];
}

/** A number as `# ?/?` shows it: 3.75 is 3 3/4; a number after the bar is the denominator itself. */
function fraction(value, parts) {
  const bar = parts.findIndex((part) => part.code === '/');
  let from = bar;
  while (from > 0 && /[#0?]/.test(parts[from - 1].code ?? '')) from -= 1;
  let to = bar + 1;
  while (to < parts.length && /[#0?\d]/.test(parts[to].code ?? '')) to += 1;
  const below = parts.slice(bar + 1, to).map((part) => part.code).join('');
  const mixed = parts.slice(0, from).some((part) => /[#0?]/.test(part.code ?? ''));
  const size = Math.abs(value);
  let whole = mixed ? Math.floor(size) : 0;
  let [n, d] = /[1-9]/.test(below) ? [Math.round((size - whole) * Number(below)), Number(below)] : nearest(size - whole, 10 ** Math.min(below.length, 6) - 1);
  if (mixed && n === d) { whole += 1; n = 0; }
  const bare = mixed && n === 0;
  const front = parts.slice(0, from);
  const digits = mixed && (whole > 0 || bare || front.some((part) => part.code === '0')) ? String(whole) : '';
  let placed = false;
  const before = front.map((part) => {
    if (!/[#0?]/.test(part.code ?? '')) return part.literal ?? part.code;
    if (placed) return '';
    placed = true;
    return digits;
  }).join('');
  const after = parts.slice(to).map((part) => part.literal ?? part.code).join('');
  const body = bare ? before.trimEnd() : `${digits === '' ? before.trimStart() : before}${n}/${d}`;
  return `${value < 0 && (whole > 0 || n > 0) ? '-' : ''}${body}${after}`;
}

// Dates

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function formatDate(serial, parts) {
  const days = Math.floor(serial);
  const date = fromSerial(days);
  // Past the last day there is, nothing can be written.
  if (Number.isNaN(date.getTime())) return '###';
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const weekday = date.getUTCDay();

  // Elapsed time, as in [hh]:mm:ss, counts the whole value and may run past a day or below zero.
  const elapsed = parts.some((part) => part.elapsed);
  if (elapsed && serial < 0) return `-${formatDate(-serial, parts)}`;
  // The digits after the seconds, as in ss.000, are part of the time and round it.
  const written = parts.map((part) => part.code ?? '\u0000').join('');
  const tenths = Math.min(/s\.(0+)/i.exec(written)?.[1].length ?? 0, 6);
  const unit = 10 ** tenths;
  const ticks = elapsed ? Math.round(serial * 86400 * unit) : Math.min(Math.round((serial - days) * 86400 * unit), 86400 * unit - 1);
  const total = Math.floor(ticks / unit);
  const seconds = total;
  const noon = parts.some((part) => part.noon);
  const clock = Math.floor(seconds / 3600) % 24;
  const hour = noon ? clock % 12 || 12 : clock;
  const minute = Math.floor(seconds / 60) % 60;
  const second = seconds % 60;

  const pad = (n, width = 2) => String(n).padStart(width, '0');

  const tokens = [];
  for (const part of parts) {
    const last = tokens[tokens.length - 1];
    if (part.code && !part.elapsed && !last?.elapsed && DATE_PART.test(part.code) && last?.code && last.code[0].toLowerCase() === part.code.toLowerCase()) {
      last.code += part.code;
    } else tokens.push({ ...part });
  }
  if (tenths) {
    const point = tokens.findIndex((token, i) => token.code === '.' && /^s/i.test(tokens[i - 1]?.code ?? ''));
    tokens.splice(point, 1 + /^0+/.exec(tokens.slice(point + 1).map((token) => token.code ?? '\u0000').join(''))[0].length, { literal: `.${pad(ticks % unit, tenths)}` });
  }
  const isPart = (token) => token.code && !token.noon && DATE_PART.test(token.code[0]);
  // `m` and `mm` are minutes right after an hour or right before a second.
  const minutesAt = (i) => {
    const before = tokens.slice(0, i).reverse().find(isPart);
    const after = tokens.slice(i + 1).find(isPart);
    return /^h/i.test(before?.code ?? '') || /^s/i.test(after?.code ?? '');
  };

  return tokens.map((token, i) => {
    if (token.literal !== undefined) return token.literal;
    if (token.noon) return token.code.split('/')[clock < 12 ? 0 : 1];
    const code = token.code.toLowerCase();
    if (token.elapsed) return pad({ h: Math.floor(total / 3600), m: Math.floor(total / 60), s: total }[code[0]], code.length);
    switch (code) {
      case 'yyyy': case 'yyy': return String(year);
      case 'yy': case 'y': return pad(year % 100);
      case 'mmmmm': return MONTHS[month - 1][0];
      case 'mmmm': return MONTHS[month - 1];
      case 'mmm': return MONTHS[month - 1].slice(0, 3);
      case 'mm': return minutesAt(i) ? pad(minute) : pad(month);
      case 'm': return minutesAt(i) ? String(minute) : String(month);
      case 'dddd': return DAYS[weekday];
      case 'ddd': return DAYS[weekday].slice(0, 3);
      case 'dd': return pad(day);
      case 'd': return String(day);
      case 'hh': return pad(hour);
      case 'h': return String(hour);
      case 'ss': return pad(second);
      case 's': return String(second);
      default: return DATE_PART.test(code[0]) ? token.code : code;
    }
  }).join('');
}

const two = (n) => String(n).padStart(2, '0');

/** A day as 2024-01-05, an hour as 18:30, or both, as the number a sheet keeps and the format that shows it; null for anything else. */
function parseMoment(text) {
  const m = /^(?:(\d{4})-(\d\d?)-(\d\d?))?(?:(^|[ T])(\d\d?):(\d\d)(?::(\d\d))?)?$/.exec(text);
  if (!m || (m[1] === undefined && m[5] === undefined)) return null;
  const [hour, minute, second] = [Number(m[5] ?? 0), Number(m[6] ?? 0), Number(m[7] ?? 0)];
  if (hour > 23 || minute > 59 || second > 59) return null;
  let days = 0;
  if (m[1] !== undefined) {
    const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (date.getUTCMonth() !== Number(m[2]) - 1 || date.getUTCDate() !== Number(m[3])) return null;
    days = Math.round((date.getTime() - Date.UTC(1899, 11, 30)) / 86400000);
    if (days < 1) return null;
  }
  const clock = m[5] === undefined ? '' : m[7] === undefined ? 'hh:mm' : 'hh:mm:ss';
  return { value: days + (hour * 3600 + minute * 60 + second) / 86400, format: [m[1] === undefined ? '' : 'yyyy-mm-dd', clock].filter(Boolean).join(' ') };
}

/** A date or time in a cell as it is typed, so editing it changes nothing; null when no text reads back as the same number. */
export function typedMoment(value, pattern) {
  if (typeof value !== 'number' || value < 0 || !isTimeFormat(pattern) || /\[[hms]+\]/i.test(pattern)) return null;
  const seconds = Math.round((value - Math.floor(value)) * 86400);
  const at = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
  if (Number.isNaN(at.getTime()) || seconds > 86399) return null;
  const clock = `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}${seconds % 60 ? `:${two(seconds % 60)}` : ''}`;
  const day = `${String(at.getUTCFullYear()).padStart(4, '0')}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
  const text = value < 1 ? clock : seconds ? `${day} ${clock}` : day;
  const back = parseMoment(text);
  return back && Math.abs(back.value - value) < 1e-9 ? text : null;
}

/** Reads what someone typed into a cell. */
export function parseInput(text) {
  const trimmed = String(text ?? '').trim();

  if (trimmed === '') return { kind: 'blank', value: null };
  if (trimmed.startsWith('=')) return { kind: 'formula', value: trimmed };
  // A leading apostrophe keeps the rest as text, as in Calc and Excel.
  if (trimmed.startsWith("'") && trimmed.length > 1) return { kind: 'value', value: trimmed.slice(1) };

  if (/^(TRUE|FALSE)$/i.test(trimmed)) {
    return { kind: 'value', value: trimmed.toUpperCase() === 'TRUE' };
  }

  const percent = /^-?[\d.,]+%$/.test(trimmed);
  const numeric = percent ? trimmed.slice(0, -1) : trimmed;
  // Commas count only where they group thousands: 1,5 is no number here, and never 15.
  const cleaned = /^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(numeric) ? numeric.replace(/,/g, '') : numeric;

  if (/^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(cleaned)) {
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) {
      return { kind: 'value', value: percent ? parsed / 100 : parsed, percent };
    }
  }

  const moment = parseMoment(trimmed);
  if (moment) return { kind: 'value', ...moment };

  return { kind: 'value', value: trimmed };
}
