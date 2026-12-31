/** Reading and writing iCalendar (RFC 5545). */

import { newUid } from './ids.js';
import { parseDate, formatDate, addDays, addMinutes } from './time.js';
import { readTimezone, zoneResolver, toLocal, toZone } from './zones.js';

/** Identifies the software. */
export const PRODID = '-//GRT//Calendar//EN';

/** The fixed `DTSTAMP`. */
export const FIXED_DTSTAMP = '19800101T000000Z';

/** Properties handled by name. */
const KNOWN_EVENT = new Set([
  'UID', 'SUMMARY', 'DESCRIPTION', 'LOCATION', 'DTSTART', 'DTEND', 'DURATION',
  'RRULE', 'RDATE', 'EXDATE', 'DTSTAMP', 'CREATED', 'LAST-MODIFIED', 'SEQUENCE',
  'TRANSP', 'CATEGORIES', 'STATUS', 'PRIORITY', 'DUE', 'COMPLETED',
  'PERCENT-COMPLETE', 'X-GRT-NOTE', 'X-GRT-COLOUR',
]);

/** The most dates an event may add to its rule, each worked out on every view. */
const MOST_DATES = 1000;

/** Calendar properties written by GRT itself; METHOD belongs to a message, not to a calendar kept in a file. */
const OWN_CALENDAR = new Set(['VERSION', 'PRODID', 'CALSCALE', 'METHOD', 'X-WR-CALNAME']);

// Line handling

/** Undoes RFC 5545 line folding. */
export function unfold(text) {
  return String(text)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '');
}

/** Folds a line to 75 octets, continuing with a space. */
export function fold(line) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;

  const pieces = [];
  let current = '';
  let width = 0;
  let limit = 75;

  for (const character of line) {
    const size = encoder.encode(character).length;
    if (width + size > limit) {
      pieces.push(current);
      current = '';
      width = 1;      // the leading space of a continuation line.
      limit = 75;
    }
    current += character;
    width += size;
  }
  if (current) pieces.push(current);

  return pieces.join('\r\n ');
}

/** Splits `NAME;PARAM=value:content` into its three parts. */
export function parseLine(line) {
  let colon = -1;
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ':' && !quoted) { colon = i; break; }
  }
  if (colon === -1) return null;

  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  // A quoted value may hold a semicolon.
  const [name, ...rest] = head.match(/(?:[^;"]|"[^"]*"?)+/g) ?? [''];

  const params = {};
  for (const piece of rest) {
    const equals = piece.indexOf('=');
    if (equals === -1) continue;
    const key = piece.slice(0, equals).toUpperCase();
    params[key] = piece.slice(equals + 1).replace(/^"|"$/g, '');
  }

  return { name: name.toUpperCase(), params, value, raw: line };
}

/** Undoes TEXT escaping: `\\`, `\;`, `\,`, `\n`. */
export function unescapeText(value) {
  return String(value).replace(/\\([\\;,nN])/g, (match, c) => (
    c === 'n' || c === 'N' ? '\n' : c
  ));
}

/** Applies TEXT escaping. */
export function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

// Date and time values

/** Reads a DATE or DATE-TIME value into wall-clock components. */
export function parseDateValue(value, params = {}) {
  const text = String(value).trim();

  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (dateOnly || params.VALUE === 'DATE') {
    const match = dateOnly ?? /^(\d{4})(\d{2})(\d{2})/.exec(text);
    if (!match) return null;
    return {
      date: `${match[1]}-${match[2]}-${match[3]}`,
      time: null,
      zone: null,
    };
  }

  const full = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(text);
  if (!full) return null;

  return {
    date: `${full[1]}-${full[2]}-${full[3]}`,
    time: `${full[4]}:${full[5]}`,
    zone: full[7] ? 'UTC' : (params.TZID ?? null),
  };
}

/** Writes wall-clock components back as a DATE or floating DATE-TIME. */
export function formatDateValue({ date, time }) {
  const { year, month, day } = parseDate(date);
  const compact = `${String(year).padStart(4, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
  if (!time) return compact;
  const [hour, minute] = time.split(':');
  return `${compact}T${hour}${minute}00`;
}

// Reading

/**
 * Parses a calendar file.
 * @returns {{name: string|null, entries: Object[], unsupported: string[], timezones: Object[], kept: string[]}}
 *   `unsupported` names the components that were seen and kept as they are, in `kept`, so they go back into the file;
 *   `timezones` are the file's VTIMEZONE rules with their lines.
 */
export function parse(text) {
  const lines = unfold(text).split('\n').map((line) => line.trimEnd()).filter(Boolean);

  const entries = [];
  const unsupported = new Set();
  const timezones = [];
  const kept = [];
  // What the calendar says of itself, kept as it came.
  const properties = [];
  let name = null;

  let current = null;
  // The lines of the entry being read, so one that cannot be shown is still written back as it came.
  let currentLines = [];
  let depth = [];
  // A component inside an entry, or a calendar-level one GRT does not show, is gathered whole.
  let block = null;

  // A file cut short ends inside an entry, which is closed where it stops.
  const finishCut = () => {
    if (block) {
      for (const component of block.open.reverse()) block.lines.push(`END:${component}`);
      closeBlock(block, current, { timezones, kept, unsupported });
      block = null;
    }
    if (current) entries.push({ entry: current, lines: [...currentLines, `END:${current.kind === 'task' ? 'VTODO' : 'VEVENT'}`] });
    current = null;
  };

  for (const line of lines) {
    const parsed = parseLine(line);
    if (!parsed) continue;
    if (current) currentLines.push(line);

    if (block) {
      block.lines.push(line);
      block.properties.push(parsed);
      if (parsed.name === 'BEGIN') block.open.push(parsed.value);
      if (parsed.name === 'END') block.open.pop();
      if (block.open.length > 0) continue;
      closeBlock(block, current, { timezones, kept, unsupported });
      block = null;
      depth.pop();
      continue;
    }

    if (parsed.name === 'BEGIN') {
      const component = parsed.value.toUpperCase();
      depth.push(component);

      if ((component === 'VEVENT' || component === 'VTODO') && !current) {
        current = blankEntry(component === 'VEVENT' ? 'event' : 'task');
        currentLines = [line];
      } else if (component !== 'VCALENDAR') {
        block = { component, open: [parsed.value], lines: [line], properties: [parsed] };
      }
      continue;
    }

    if (parsed.name === 'END') {
      const component = parsed.value.toUpperCase();
      depth.pop();
      if ((component === 'VEVENT' || component === 'VTODO') && current) {
        entries.push({ entry: current, lines: currentLines });
        current = null;
      } else if (component === 'VCALENDAR' && current) finishCut();
      continue;
    }

    if (!current) {
      // Calendar-level property.
      if (parsed.name === 'X-WR-CALNAME') name = unescapeText(parsed.value);
      else if (!OWN_CALENDAR.has(parsed.name)) properties.push(line);
      continue;
    }

    absorb(current, parsed);
  }

  finishCut();

  // Zones are known once the whole file is read, wherever its VTIMEZONEs sit.
  const resolver = zoneResolver(timezones);
  // An entry dated outside the years 1 to 9999 cannot be shown, so it is kept as it came and counted.
  const finished = [];
  let dropped = 0;
  for (const { entry, lines: raw } of entries) {
    let done = null;
    try {
      done = finishEntry(entry, resolver);
    } catch {
      done = null;
    }
    if (done && [done.start, done.end, done.due].every(withinYears)) finished.push(done);
    else {
      dropped += 1;
      addAll(kept, raw);
    }
  }
  placeChanged(finished, resolver);
  return { name, entries: finished, unsupported: [...unsupported], timezones, kept, properties, dropped };
}

/** The occurrence each changed entry stands for, on the clock its series counts its days in. */
function placeChanged(entries, resolver) {
  const series = new Map(entries.filter((e) => e.rrule && !e.recurrence).map((e) => [e.uid, e]));
  for (const entry of entries) {
    if (!entry.recurrence) continue;
    const { zone, ...at } = entry.recurrence;
    entry.recurrence = { date: toZone(at, zone, series.get(entry.uid)?.zone ?? null, resolver).date };
  }
}

function withinYears(point) {
  if (!point) return true;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(point.date ?? '');
  return !!match && +match[1] >= 1 && +match[2] >= 1 && +match[2] <= 12 && +match[3] >= 1 && +match[3] <= 31;
}

/** Adds a list to another one line at a time: spread into a call, a hostile file's would be too many arguments. */
const addAll = (list, more) => { for (const item of more) list.push(item); };

/** A component gathered whole: a time zone, a reminder, or something kept as it arrived. */
function closeBlock(block, entry, { timezones, kept, unsupported }) {
  if (block.component === 'VTIMEZONE' && !entry) {
    const zone = readTimezone(block.properties);
    if (zone && timezones.length < 100) timezones.push({ ...zone, lines: block.lines });
    return;
  }
  if (block.component === 'VALARM' && entry) {
    const alarm = readAlarm(block.properties);
    if (alarm && entry.alarms.length < 20) entry.alarms.push(alarm);
    else addAll(entry.extra, block.lines);
    return;
  }
  if (entry) {
    addAll(entry.extra, block.lines);
    return;
  }
  unsupported.add(block.component);
  addAll(kept, block.lines);
}

/** A reminder: how long before the start, when it is that simple; null otherwise, and it is kept as written. */
function readAlarm(properties) {
  const trigger = properties.find((p) => p.name === 'TRIGGER');
  const action = properties.find((p) => p.name === 'ACTION')?.value.trim().toUpperCase();
  if (!trigger || (action && action !== 'DISPLAY' && action !== 'AUDIO')) return null;
  if (trigger.params.RELATED === 'END' || trigger.params.VALUE === 'DATE-TIME') return null;
  const minutes = durationMinutes(trigger.value);
  if (minutes === null) return null;
  // One that says more than when, such as a sound or repeats, is written back as it came.
  const more = action === 'AUDIO' || properties.some((p) => !['BEGIN', 'END', 'ACTION', 'TRIGGER', 'DESCRIPTION'].includes(p.name));
  return more ? { before: -minutes, lines: properties.map((p) => p.raw) } : { before: -minutes };
}

/** An iCalendar duration, such as -PT15M or P1DT2H, in minutes. */
export function durationMinutes(text) {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(text ?? '').trim());
  if (!match || text.trim() === 'P' || text.trim().endsWith('T')) return null;
  const [, sign, w = 0, d = 0, h = 0, m = 0, sec = 0] = match;
  const total = Number(w) * 10080 + Number(d) * 1440 + Number(h) * 60 + Number(m) + Math.floor(Number(sec) / 60);
  return sign === '-' ? -total : total;
}

function blankEntry(kind) {
  return {
    kind,
    uid: '',
    summary: '',
    description: '',
    location: '',
    start: null,
    end: null,
    due: null,
    allDay: false,
    rrule: null,
    exdate: [],
    rdate: [],
    status: null,
    priority: 0,
    completed: false,
    note: null,
    extra: [],
    alarms: [],
    duration: null,
    zone: null,
  };
}

/** Keeps the parameters a text came with, such as its language, for as long as the text stays the same. */
function keepHead(entry, name, value, raw) {
  const head = raw.slice(0, raw.length - value.length - 1);
  if (head.includes(';')) entry.heads = { ...entry.heads, [name]: { head, text: unescapeText(value) } };
}

function absorb(entry, { name, params, value, raw }) {
  if (name === 'SUMMARY' || name === 'DESCRIPTION' || name === 'LOCATION') keepHead(entry, name, value, raw);
  switch (name) {
    case 'UID': entry.uid = value.trim(); break;
    case 'SUMMARY': entry.summary = unescapeText(value); break;
    case 'DESCRIPTION': entry.description = unescapeText(value); break;
    case 'LOCATION': entry.location = unescapeText(value); break;
    case 'X-GRT-NOTE': entry.note = value.trim(); break;

    case 'DTSTART': entry.start = parseDateValue(value, params); break;
    case 'DTEND': entry.end = parseDateValue(value, params); break;
    case 'DUE': entry.due = parseDateValue(value, params); break;
    case 'DURATION': entry.duration = durationMinutes(value); break;

    // The rule is kept as written.
    case 'RRULE': entry.rrule = value.trim(); break;

    case 'EXDATE':
      for (const piece of value.split(',')) {
        const parsed = parseDateValue(piece, params);
        // Put on the clock of the series once the zones are known.
        if (parsed) entry.exdate.push(parsed);
      }
      break;

    // The line goes back as it came; periods, which carry a length of their own, are not shown.
    case 'RDATE':
      entry.extra.push(raw);
      if (params.VALUE === 'PERIOD') break;
      for (const piece of value.split(',')) {
        const parsed = entry.rdate.length < MOST_DATES ? parseDateValue(piece, params) : null;
        if (parsed) entry.rdate.push(parsed);
      }
      break;

    case 'RECURRENCE-ID': entry.recurrence = parseDateValue(value, params); entry.extra.push(raw); break;

    // A task's are written from what it holds; an event's go back as they came.
    case 'STATUS':
      entry.status = value.trim().toUpperCase();
      if (entry.kind === 'event') entry.extra.push(raw);
      break;
    case 'PRIORITY':
      entry.priority = Number.parseInt(value, 10) || 0;
      if (entry.kind === 'event') entry.extra.push(raw);
      break;
    case 'CATEGORIES': case 'TRANSP': entry.extra.push(raw); break;
    case 'COMPLETED': entry.completed = true; entry.completedLine = raw; break;
    case 'PERCENT-COMPLETE':
      entry.percent = Number.parseInt(value, 10) || 0;
      if (entry.percent >= 100) entry.completed = true;
      break;

    // Written by us with fixed or absent values, so an incoming one is read
    // and discarded rather than carried forward.
    case 'DTSTAMP': case 'CREATED': case 'LAST-MODIFIED': case 'SEQUENCE':
      break;

    default:
      if (!KNOWN_EVENT.has(name)) entry.extra.push(raw);
  }
}

function finishEntry(entry, resolver) {
  if (entry.start) {
    entry.allDay = entry.start.time === null;
    // A task's DURATION gives when it is due.
    const last = entry.kind === 'task' ? 'due' : 'end';
    if (!entry[last] && entry.duration !== null) {
      entry[last] = entry.start.time
        ? { ...addMinutes(entry.start, entry.duration), zone: entry.start.zone }
        : { date: addDays(entry.start.date, Math.max(1, Math.round(entry.duration / 1440))), time: null, zone: null };
    }
    const zone = entry.start.zone;
    if (zone && entry.start.time && !resolver.knows(zone)) entry.unknownZone = zone;
    if (zone && entry.start.time && entry.rrule && resolver.knows(zone)) {
      // A repeating event keeps its zone, so each occurrence lands at the right hour across changes to summer time.
      entry.zone = zone;
      entry.start = { date: entry.start.date, time: entry.start.time, zone: null };
      if (entry.end) entry.end = { ...(entry.end.zone && entry.end.zone !== zone ? toLocal(entry.end, entry.end.zone, resolver) : entry.end), zone: null };
    } else {
      entry.start = { ...toLocal(entry.start, zone, resolver), zone: null };
      if (entry.end) entry.end = { ...toLocal(entry.end, entry.end.zone, resolver), zone: null };
    }
  }
  const own = entry.zone ?? null;
  entry.exdate = [...new Set(entry.exdate.map((at) => (at.time && !entry.allDay ? toZone(at, at.zone, own, resolver) : at).date))];
  entry.rdate = entry.rdate.map((at) => (at.time && !entry.allDay ? toZone(at, at.zone, own, resolver) : { date: at.date, time: entry.start?.time ?? null })).filter(withinYears);
  if (entry.due) entry.due = { ...toLocal(entry.due, entry.due.zone, resolver), zone: null };
  delete entry.duration;
  if (entry.status === 'COMPLETED') entry.completed = true;
  if (!entry.uid) {
    entry.uid = newUid();
    entry.unnamed = true;
  }
  return entry;
}

// Writing

/** Serialises a calendar, with the VTIMEZONEs its repeating events use and the components kept as they came. */
export function serialise({ name = null, entries = [], timezones = [], kept = [], properties = [] } = {}) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${PRODID}`,
    'CALSCALE:GREGORIAN',
  ];

  if (name) lines.push(`X-WR-CALNAME:${escapeText(name)}`);

  addAll(lines, properties);

  const used = new Set(entries.map((e) => e.zone).filter(Boolean));
  // A line kept as it came may name a zone too.
  const naming = entries.flatMap((e) => (e.extra ?? []).filter((line) => line.includes('TZID=')));
  for (const zone of timezones) if (used.has(zone.tzid) || naming.some((line) => line.includes(zone.tzid))) lines.push(...zone.lines);
  const sorted = [...entries].sort((a, b) => a.uid.localeCompare(b.uid));
  for (const entry of sorted) lines.push(...entryLines(entry));
  addAll(lines, kept);

  lines.push('END:VCALENDAR');

  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** A parameter's value, in quotes when it holds a character that would end it. */
export const parameter = (value) => (/[:;,]/.test(value) ? `"${value.replace(/"/g, '')}"` : value);

function entryLines(entry) {
  const text = (name, value) => {
    const kept = entry.heads?.[name];
    return `${kept && kept.text === value ? kept.head : name}:${escapeText(value)}`;
  };
  const component = entry.kind === 'task' ? 'VTODO' : 'VEVENT';
  const lines = [`BEGIN:${component}`];

  lines.push(`UID:${entry.uid}`);
  lines.push(`DTSTAMP:${FIXED_DTSTAMP}`);

  if (entry.summary) lines.push(text('SUMMARY', entry.summary));

  // A repeating event that came with a zone keeps it; everything else is written as the local wall clock.
  const zoned = (property, at) => (entry.zone === 'UTC'
    ? `${property}:${formatDateValue(at)}Z`
    : `${property};TZID=${parameter(entry.zone)}:${formatDateValue(at)}`);
  if (entry.start) {
    lines.push(entry.allDay
      ? `DTSTART;VALUE=DATE:${formatDateValue(entry.start)}`
      : entry.zone ? zoned('DTSTART', entry.start) : `DTSTART:${formatDateValue(entry.start)}`);
  }

  if (entry.end) {
    lines.push(entry.allDay
      ? `DTEND;VALUE=DATE:${formatDateValue(entry.end)}`
      : entry.zone ? zoned('DTEND', entry.end) : `DTEND:${formatDateValue(entry.end)}`);
  }

  if (entry.due) {
    lines.push(entry.due.time
      ? `DUE:${formatDateValue(entry.due)}`
      : `DUE;VALUE=DATE:${formatDateValue(entry.due)}`);
  }

  if (entry.rrule) lines.push(`RRULE:${entry.rrule}`);

  if (entry.exdate.length > 0) {
    const values = [...new Set(entry.exdate)].sort();
    // A date added to the rule may have an hour of its own, which is the one to leave out.
    const hour = (d) => entry.rdate?.find((at) => at.date === d)?.time ?? entry.start?.time ?? '00:00';
    lines.push(entry.allDay
      ? `EXDATE;VALUE=DATE:${values.map((d) => formatDateValue({ date: d, time: null })).join(',')}`
      : entry.zone && entry.zone !== 'UTC'
        ? `EXDATE;TZID=${parameter(entry.zone)}:${values.map((d) => formatDateValue({ date: d, time: hour(d) })).join(',')}`
        : `EXDATE:${values.map((d) => `${formatDateValue({ date: d, time: hour(d) })}${entry.zone === 'UTC' ? 'Z' : ''}`).join(',')}`);
  }

  if (entry.location) lines.push(text('LOCATION', entry.location));
  if (entry.description) lines.push(text('DESCRIPTION', entry.description));
  if (entry.note) lines.push(`X-GRT-NOTE:${entry.note}`);

  if (entry.kind === 'task') {
    const open = entry.status && entry.status !== 'COMPLETED' ? entry.status : 'NEEDS-ACTION';
    lines.push(`STATUS:${entry.completed ? 'COMPLETED' : open}`);
    if (entry.completed) lines.push('PERCENT-COMPLETE:100');
    else if (entry.percent > 0 && entry.percent < 100) lines.push(`PERCENT-COMPLETE:${entry.percent}`);
    if (entry.completed && entry.completedLine) lines.push(entry.completedLine);
    if (entry.priority) lines.push(`PRIORITY:${entry.priority}`);
  }

  for (const alarm of entry.alarms ?? []) {
    if (alarm.lines) { lines.push(...alarm.lines); continue; }
    const before = Math.round(alarm.before);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(entry.summary || 'Reminder')}`, before ? `TRIGGER:${before > 0 ? '-' : ''}PT${Math.abs(before)}M` : 'TRIGGER:PT0S', 'END:VALARM');
  }

  // Everything the parser did not recognise, exactly as it arrived.
  lines.push(...entry.extra);

  lines.push(`END:${component}`);
  return lines;
}

/** An entry as its file has it, to tell whether two versions of it are the same. */
export const entryText = (entry) => entryLines(entry).map((line) => line.trimEnd()).join('\n');

/** A calendar file's text, whatever its encoding: UTF-8, UTF-16, or the Windows one old programs wrote. Refuses what is not a calendar. */
export function calendarFromBytes(bytes) {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
    : bytes.length > 1 && bytes[1] === 0 ? 'utf-16le' : bytes.length > 1 && bytes[0] === 0 ? 'utf-16be' : null;
  let text;
  try {
    text = new TextDecoder(wide ?? 'utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder(wide ?? 'windows-1252').decode(bytes);
  }
  if (text.trim() && !/^BEGIN:VCALENDAR/im.test(text)) throw new Error('That file is not a calendar');
  return text;
}

/** The end of an all-day event, as iCalendar means it. */
export function allDayEndFor(lastDay) {
  return addDays(lastDay, 1);
}

/** The inverse, for display: the last day the event actually covers. */
export function allDayLastDay(end) {
  return addDays(end, -1);
}

export { formatDate };
