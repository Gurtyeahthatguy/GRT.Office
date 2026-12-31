/** Expanding RRULE. */

import {
  dayNumber, dateFromDayNumber, addDays, addMonths, addYears,
  weekday, parseDate, daysInMonth, formatDate, today, currentTime,
} from './time.js';

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** Parts this expander implements. */
const IMPLEMENTED = new Set([
  'FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'WKST',
]);

const FREQUENCIES = new Set(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']);

/** How many days, weeks, months or years to go through before giving up on a runaway rule. */
const CEILING = 10000;

/**
 * Reads an RRULE string.
 * @returns {{freq, interval, count, until, byday, bymonthday, bymonth,
 */
export function parseRule(text) {
  const rule = {
    freq: null,
    interval: 1,
    count: null,
    until: null,
    untilTime: null,
    untilUtc: false,
    byday: [],
    bymonthday: [],
    bymonth: [],
    weekStart: 1,
    unsupported: [],
  };

  if (!text) return rule;

  for (const piece of String(text).split(';')) {
    const equals = piece.indexOf('=');
    if (equals === -1) continue;
    const key = piece.slice(0, equals).toUpperCase();
    const value = piece.slice(equals + 1);

    if (!IMPLEMENTED.has(key)) {
      rule.unsupported.push(key);
      continue;
    }

    switch (key) {
      case 'FREQ': rule.freq = value.toUpperCase(); break;
      case 'INTERVAL': rule.interval = Math.max(1, Number.parseInt(value, 10) || 1); break;
      case 'COUNT': rule.count = Number.parseInt(value, 10) || null; break;
      case 'UNTIL': {
        const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(?:\d{2})?(Z)?)?/i.exec(value.trim());
        if (!match) break;
        rule.until = `${match[1]}-${match[2]}-${match[3]}`;
        rule.untilTime = match[4] ? `${match[4]}:${match[5]}` : null;
        rule.untilUtc = Boolean(match[6]);
        break;
      }
      case 'BYMONTHDAY':
        rule.bymonthday = [...new Set(value.split(',').map((n) => Number.parseInt(n, 10)))]
          .filter((n) => Number.isFinite(n) && n !== 0);
        break;
      case 'BYMONTH':
        rule.bymonth = [...new Set(value.split(',').map((n) => Number.parseInt(n, 10)))]
          .filter((n) => n >= 1 && n <= 12);
        break;
      case 'WKST': {
        const index = DAY_CODES.indexOf(value.toUpperCase());
        if (index !== -1) rule.weekStart = index;
        break;
      }
      case 'BYDAY':
        for (const item of value.split(',')) {
          const match = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(item.trim());
          if (!match) continue;
          const ordinal = match[1] ? Number.parseInt(match[1], 10) : 0;
          const day = DAY_CODES.indexOf(match[2].toUpperCase());
          // A year has at most 53 of any weekday.
          if (Math.abs(ordinal) <= 53 && !rule.byday.some((d) => d.ordinal === ordinal && d.day === day)) rule.byday.push({ ordinal, day });
        }
        break;
      default: break;
    }
  }

  // A rule with implemented parts but no FREQ is not a rule at all.
  if (!rule.freq) rule.unsupported.push('FREQ');

  return rule;
}

/**
 * Every date on which an entry occurs between `from` and `to`, inclusive.
 * @param {Object} entry needs `start.date`, and optionally `start.time`, `rrule`, `exdate`
 * @param {string} from `YYYY-MM-DD`
 * @param {string} to `YYYY-MM-DD`
 * @param {?(at: {date: string, time: string}) => {date: string, time: string}} fromUtc
 *   puts an UNTIL written in UTC on the clock the entry's own times are written in; this machine's when left out
 * @returns {string[]} dates, ascending
 */
export function expand(entry, from, to, fromUtc = machineClock) {
  const first = entry?.start?.date;
  if (!first) return [];

  const excluded = new Set(entry.exdate ?? []);
  const rangeStart = dayNumber(from);
  const rangeEnd = dayNumber(to);

  const rule = entry.rrule ? parseRule(entry.rrule) : null;
  // A rule that cannot be followed at all still has its first occurrence.
  if (!rule || !FREQUENCIES.has(rule.freq)) {
    const day = dayNumber(first);
    if (day < rangeStart || day > rangeEnd || excluded.has(first)) return [];
    return [first];
  }

  const found = [];
  let produced = 0;
  const until = lastMoment(rule, entry, fromUtc);

  for (const date of candidates(first, rule, rangeStart, rangeEnd)) {
    const day = dayNumber(date);
    if (day > rangeEnd) break;
    if (until && (day > until.day || (day === until.day && entry.start.time > until.time))) break;

    produced += 1;
    if (rule.count && produced > rule.count) break;

    if (day >= rangeStart && !excluded.has(date)) found.push(date);
  }

  return found;
}

/** A UTC reading on this machine's clock. */
function machineClock({ date, time }) {
  const { year, month, day } = parseDate(date);
  const at = new Date(Date.UTC(year, month - 1, day, Number(time.slice(0, 2)), Number(time.slice(3, 5))));
  return { date: today(at), time: currentTime(at) };
}

/** The day of the last occurrence UNTIL allows, and the latest hour on it; null when the rule has none. */
function lastMoment(rule, entry, fromUtc) {
  if (!rule.until) return null;
  // Text sorts as time does, and this is after every time of day.
  if (!rule.untilTime || !entry.start.time) return { day: dayNumber(rule.until), time: '99:99' };
  const at = { date: rule.until, time: rule.untilTime };
  const local = rule.untilUtc ? fromUtc(at) : at;
  return { day: dayNumber(local.date), time: local.time };
}

/**
 * The occurrence dates a rule produces, in order, as a generator, up to the last day asked for.
 * Without a COUNT, nothing before the first day asked for has to be worked out.
 */
function* candidates(first, rule, rangeStart, rangeEnd) {
  const { interval } = rule;
  const skipped = (periods) => (rule.count ? 0 : Math.max(0, Math.floor(periods / interval)));

  if (rule.freq === 'DAILY') {
    let date = addDays(first, skipped(rangeStart - dayNumber(first)) * interval);
    for (let i = 0; i < CEILING && dayNumber(date) <= rangeEnd; i += 1) {
      if (matchesFilters(date, rule)) yield date;
      date = addDays(date, interval);
    }
    return;
  }

  if (rule.freq === 'WEEKLY') {
    // Which weekdays: the ones named, or the weekday the entry starts on, in the order the week has them.
    const place = (day) => (day - rule.weekStart + 7) % 7;
    const days = rule.byday.length > 0
      ? [...new Set(rule.byday.map((d) => d.day))].sort((a, b) => place(a) - place(b))
      : [weekday(first)];

    let weekStart = startOfWeekFor(first, rule.weekStart);
    weekStart = addDays(weekStart, skipped((rangeStart - dayNumber(weekStart)) / 7) * interval * 7);
    for (let step = 0; step < CEILING && dayNumber(weekStart) <= rangeEnd; step += 1) {
      for (const day of days) {
        const date = addDays(weekStart, place(day));
        if (dayNumber(date) < dayNumber(first)) continue;
        if (matchesMonthFilter(date, rule)) yield date;
      }
      weekStart = addDays(weekStart, 7 * interval);
    }
    return;
  }

  const begun = parseDate(first);
  const asked = parseDate(dateFromDayNumber(rangeStart));

  if (rule.freq === 'MONTHLY') {
    let month = monthAnchor(first);
    month = addMonths(month, skipped((asked.year - begun.year) * 12 + asked.month - begun.month) * interval);
    for (let step = 0; step < CEILING && dayNumber(month) <= rangeEnd; step += 1) {
      for (const date of monthOccurrences(month, first, rule)) yield date;
      month = addMonths(month, interval);
    }
    return;
  }

  if (rule.freq === 'YEARLY') {
    let year = addYears(formatDate({ ...begun, month: 1, day: 1 }), skipped(asked.year - begun.year) * interval);
    for (let step = 0; step < CEILING && dayNumber(year) <= rangeEnd; step += 1) {
      for (const date of yearOccurrences(year, first, rule)) yield date;
      year = addYears(year, interval);
    }
  }
}

/** The first of the month containing `iso`, so adding months cannot clamp. */
function monthAnchor(iso) {
  const { year, month } = parseDate(iso);
  return formatDate({ year, month, day: 1 });
}

function startOfWeekFor(iso, weekStart) {
  const shift = (weekday(iso) - weekStart + 7) % 7;
  return addDays(iso, -shift);
}

/** The dates a MONTHLY rule produces within one month. */
function* monthOccurrences(anchor, first, rule) {
  const { year, month } = parseDate(anchor);
  if (rule.bymonth.length > 0 && !rule.bymonth.includes(month)) return;

  const length = daysInMonth(year, month);
  const days = new Set();

  if (rule.byday.length > 0) {
    for (const { ordinal, day } of rule.byday) {
      for (const found of daysMatching(year, month, day, ordinal)) days.add(found);
    }
    // Friday the 13th is a Friday and a 13th.
    if (rule.bymonthday.length > 0) {
      const numbers = new Set(monthDays(rule, length));
      for (const day of [...days]) if (!numbers.has(day)) days.delete(day);
    }
  } else if (rule.bymonthday.length > 0) {
    for (const day of monthDays(rule, length)) days.add(day);
  } else {
    // Neither given: the same day of the month as the entry started on.
    const { day } = parseDate(first);
    if (day <= length) days.add(day);
  }

  for (const day of [...days].sort((a, b) => a - b)) {
    const date = formatDate({ year, month, day });
    if (dayNumber(date) >= dayNumber(first)) yield date;
  }
}

/** The days BYMONTHDAY names in a month of some length, those from the end counted back. */
function monthDays(rule, length) {
  return rule.bymonthday.map((n) => (n > 0 ? n : length + n + 1)).filter((day) => day >= 1 && day <= length);
}

/** The dates a YEARLY rule produces within one year. */
function* yearOccurrences(anchor, first, rule) {
  const { year } = parseDate(anchor);
  const begun = parseDate(first);
  let months = rule.bymonth.slice().sort((a, b) => a - b);
  const { byday } = rule;
  let { bymonthday } = rule;

  if (months.length === 0) {
    // Weekdays without a month are the year's, unless a part not followed here, such as BYWEEKNO, narrows them;
    // days of the month without one stay in the month of the start, as in the other calendar programs.
    if (byday.length > 0 && bymonthday.length === 0 && !rule.unsupported.some((part) => part === 'BYWEEKNO' || part === 'BYYEARDAY')) {
      const days = new Set(byday.flatMap((d) => yearDays(year, d)));
      for (const day of [...days].sort((a, b) => a - b)) if (day >= dayNumber(first)) yield dateFromDayNumber(day);
      return;
    }
    months = [begun.month];
  }
  // Without BYDAY or BYMONTHDAY, a yearly rule repeats the start date.
  if (byday.length === 0 && bymonthday.length === 0) bymonthday = [begun.day];

  for (const month of months) {
    yield* monthOccurrences(formatDate({ year, month, day: 1 }), first, { ...rule, bymonth: [], bymonthday });
  }
}

/** The day numbers of a year falling on a weekday, all of them, or the nth or the nth-last. */
function yearDays(year, { ordinal, day }) {
  const start = dayNumber(formatDate({ year, month: 1, day: 1 }));
  const end = dayNumber(formatDate({ year, month: 12, day: 31 }));
  const all = [];
  for (let n = start + ((day - weekday(dateFromDayNumber(start)) + 7) % 7); n <= end; n += 7) all.push(n);
  if (ordinal === 0) return all;
  const found = all[ordinal > 0 ? ordinal - 1 : all.length + ordinal];
  return found === undefined ? [] : [found];
}

/**
 * Days of a month falling on a weekday, optionally the nth or the nth-last.
 */
function daysMatching(year, month, targetDay, ordinal) {
  const length = daysInMonth(year, month);
  const all = [];

  for (let day = 1; day <= length; day += 1) {
    if (weekday(formatDate({ year, month, day })) === targetDay) all.push(day);
  }

  if (ordinal === 0) return all;
  if (ordinal > 0) return all[ordinal - 1] ? [all[ordinal - 1]] : [];
  return all[all.length + ordinal] ? [all[all.length + ordinal]] : [];
}

function matchesFilters(date, rule) {
  if (!matchesMonthFilter(date, rule)) return false;
  if (rule.byday.length > 0) {
    const day = weekday(date);
    if (!rule.byday.some((entry) => entry.day === day)) return false;
  }
  if (rule.bymonthday.length > 0) {
    const { year, month, day } = parseDate(date);
    const length = daysInMonth(year, month);
    const wanted = rule.bymonthday.some((n) => (n > 0 ? n : length + n + 1) === day);
    if (!wanted) return false;
  }
  return true;
}

function matchesMonthFilter(date, rule) {
  if (rule.bymonth.length === 0) return true;
  return rule.bymonth.includes(parseDate(date).month);
}

/** A rule in words, for the interface. */
export function describe(text) {
  const rule = parseRule(text);
  if (!rule.freq || rule.freq === 'FREQ') return null;

  const every = rule.interval === 1 ? '' : `every ${rule.interval} `;
  const unit = {
    DAILY: rule.interval === 1 ? 'Daily' : 'days',
    WEEKLY: rule.interval === 1 ? 'Weekly' : 'weeks',
    MONTHLY: rule.interval === 1 ? 'Monthly' : 'months',
    YEARLY: rule.interval === 1 ? 'Yearly' : 'years',
  }[rule.freq];
  if (!unit) return null;

  let text_ = rule.interval === 1 ? unit : `Repeats ${every}${unit}`;

  if (rule.byday.length > 0 && rule.freq === 'WEEKLY') {
    const names = rule.byday
      .map(({ day }) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]);
    text_ += ` on ${names.join(', ')}`;
  }

  if (rule.count) text_ += `, ${rule.count} times`;
  if (rule.until) text_ += `, until ${rule.until}`;
  if (rule.unsupported.length > 0) text_ += ' (shown approximately)';

  return text_;
}

export { dateFromDayNumber };
