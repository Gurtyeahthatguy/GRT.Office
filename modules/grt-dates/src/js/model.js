/** Calendars, events and tasks. */

import { newUid } from './ids.js';
import { expand } from './recurrence.js';
import { formatDateValue, parameter } from './ical.js';
import { zoneResolver, toLocal, toZone } from './zones.js';
import {
  dayNumber, dateFromDayNumber, addDays, today, minutesOfDay, addMinutes, minutesBetween, weekday,
} from './time.js';

/** Calendar colours. */
export const COLOURS = [
  '#2e6b58', '#c43635', '#2b5f8a', '#e5a754',
  '#8b1e62', '#4a7c2f', '#a4551f', '#4b4b8f',
];

export function createModel() {
  return {
    directory: null,
    calendars: [],
    view: 'month',
    cursor: today(),
    selection: null,
    search: '',
  };
}

// Calendars

export function addCalendar(model, { name, path = null, entries = [], colour = null, timezones = [], kept = [], properties = [] }) {
  const calendar = {
    id: newUid(),
    name,
    path,
    colour: colour ?? COLOURS[model.calendars.length % COLOURS.length],
    visible: true,
    dirty: path === null,
    entries,
    timezones,
    kept,
    properties,
  };
  nameEntries(model, entries);
  model.calendars.push(calendar);
  return calendar;
}

export function calendarById(model, id) {
  return model.calendars.find((calendar) => calendar.id === id) ?? null;
}

export function removeCalendar(model, id) {
  const index = model.calendars.findIndex((calendar) => calendar.id === id);
  if (index === -1) return null;
  return model.calendars.splice(index, 1)[0];
}

export function visibleCalendars(model) {
  return model.calendars.filter((calendar) => calendar.visible);
}

/** A file name for a calendar, unique within the ones already loaded and the names given as taken. */
export function fileNameFor(model, name, alsoTaken = []) {
  const cleaned = String(name || 'Calendar')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .trim() || 'Calendar';

  const taken = new Set(model.calendars
    .filter((calendar) => calendar.path)
    .map((calendar) => calendar.path.split(/[/\\]/).pop().toLowerCase()));
  for (const other of alsoTaken) taken.add(other.toLowerCase());

  let candidate = `${cleaned}.ics`;
  let n = 2;
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${cleaned} ${n}.ics`;
    n += 1;
  }
  return candidate;
}

// Entries

/** What names an entry within the program: its UID, or something added to it when another entry has the same one. */
const keys = new WeakMap();
export const keyOf = (entry) => keys.get(entry) ?? entry.uid;

function nameEntries(model, entries) {
  const taken = new Set(model.calendars.flatMap((calendar) => calendar.entries).filter((e) => !entries.includes(e)).map(keyOf));
  // A series keeps its UID as it is, and the occurrences changed in it take another key.
  for (const entry of [...entries.filter((e) => !e.recurrence), ...entries.filter((e) => e.recurrence)]) {
    let key = entry.uid;
    for (let n = 2; taken.has(key); n += 1) key = `${entry.uid}#${n}`;
    taken.add(key);
    keys.set(entry, key);
  }
}

/** Puts other entries in a calendar, each keeping the name it has. */
export function replaceEntries(model, calendar, entries) {
  calendar.entries = entries;
  resolvers.delete(calendar);
  const fresh = entries.filter((entry) => !keys.has(entry));
  if (fresh.length > 0) nameEntries(model, fresh);
}

/** Whether an entry has more than one date, by a rule or by a list. */
export const repeats = (entry) => Boolean(entry.rrule) || (entry.rdate?.length ?? 0) > 0;

/** The entries that go together: a series and the occurrences of it changed on their own. */
function familyOf(calendar, entry) {
  if (!repeats(entry) && !entry.recurrence) return [entry];
  return calendar.entries.filter((e) => e === entry || (e.uid === entry.uid && (repeats(e) || e.recurrence)));
}

/** A new event. Times are wall-clock and floating, with no zone attached. */
export function createEvent({
  summary = '', date = today(), time = '09:00', durationMinutes = 60,
  allDay = false, description = '', location = '',
} = {}) {
  const start = { date, time: allDay ? null : time, zone: null };
  const end = allDay
    ? { date: addDays(date, 1), time: null, zone: null }
    : { ...addMinutes({ date, time }, durationMinutes), zone: null };

  return {
    kind: 'event',
    uid: newUid(),
    summary,
    description,
    location,
    start,
    end,
    due: null,
    allDay,
    rrule: null,
    exdate: [],
    status: null,
    priority: 0,
    completed: false,
    note: null,
    extra: [],
  };
}

/** A new task. Tasks have a due date rather than a span. */
export function createTask({
  summary = '', due = today(), time = null, priority = 0,
} = {}) {
  return {
    kind: 'task',
    uid: newUid(),
    summary,
    description: '',
    location: '',
    start: null,
    end: null,
    due: due ? { date: due, time, zone: null } : null,
    allDay: time === null,
    rrule: null,
    exdate: [],
    status: 'NEEDS-ACTION',
    priority,
    completed: false,
    note: null,
    extra: [],
  };
}

export function addEntry(model, calendarId, entry) {
  const calendar = calendarById(model, calendarId);
  if (!calendar) return null;
  nameEntries(model, [entry]);
  calendar.entries.push(entry);
  calendar.dirty = true;
  return entry;
}

/** A repeating event from another zone, put on the local clock once it is changed here. */
function localise(entry, calendar) {
  if (!entry.zone) return;
  const resolver = resolverFor(calendar);
  const own = entry.start;
  const local = (date) => toLocal({ date, time: own.time }, entry.zone, resolver).date;
  const shift = dayNumber(local(own.date)) - dayNumber(own.date);
  entry.exdate = entry.exdate.map(local);
  entry.rdate = (entry.rdate ?? []).map((at) => toLocal(at, entry.zone, resolver));
  // Tuesday morning in Tokyo is Monday night here, and so are the days the rule names.
  if (shift && entry.rrule && /FREQ=(WEEKLY|DAILY)/i.test(entry.rrule)) {
    const days = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    entry.rrule = entry.rrule.replace(/(BYDAY=)([^;]*)/i, (all, head, list) => head + list.split(',').map((d) => days[(days.indexOf(d.trim().toUpperCase()) + shift + 7) % 7]).join(','));
  }
  for (const other of calendar.entries) {
    if (other !== entry && other.uid === entry.uid && other.recurrence) other.recurrence = { date: local(other.recurrence.date) };
  }
  entry.start = { ...toLocal(entry.start, entry.zone, resolver), zone: null };
  if (entry.end) entry.end = { ...toLocal(entry.end, entry.zone, resolver), zone: null };
  entry.zone = null;
}

const resolvers = new WeakMap();
function resolverFor(calendar) {
  if (!resolvers.has(calendar)) resolvers.set(calendar, zoneResolver(calendar.timezones ?? []));
  return resolvers.get(calendar);
}

/** An entry with its times on this machine's clock, for a form to show. */
export function onLocalClock(entry, calendar) {
  if (!entry.zone || !entry.start?.time) return entry;
  const resolver = resolverFor(calendar);
  const local = (at) => at && { ...toLocal(at, entry.zone, resolver), zone: null };
  return { ...entry, start: local(entry.start), end: local(entry.end) };
}

export function updateEntry(model, uid, changes) {
  for (const calendar of model.calendars) {
    const entry = calendar.entries.find((item) => keyOf(item) === uid);
    if (!entry) continue;
    if ('start' in changes || 'end' in changes || 'rrule' in changes) localise(entry, calendar);
    Object.assign(entry, changes);
    // The day it was completed belonged to that time only.
    if ('completed' in changes) entry.completedLine = null;
    calendar.dirty = true;
    return entry;
  }
  return null;
}

export function removeEntry(model, uid) {
  for (const calendar of model.calendars) {
    const removed = calendar.entries.find((item) => keyOf(item) === uid);
    if (!removed) continue;
    const gone = new Set(removed.recurrence ? [removed] : familyOf(calendar, removed));
    // The day a changed occurrence stood for does not come back with the series.
    const series = removed.recurrence && calendar.entries.find((e) => e.uid === removed.uid && repeats(e) && !e.recurrence);
    if (series && !series.exdate.includes(removed.recurrence.date)) series.exdate.push(removed.recurrence.date);
    calendar.entries = calendar.entries.filter((e) => !gone.has(e));
    calendar.dirty = true;
    return removed;
  }
  return null;
}

/** Moves an entry to another calendar, a series with its changed occurrences and the rules of its zone. */
export function moveEntry(model, uid, calendarId) {
  const found = findEntry(model, uid);
  const target = calendarById(model, calendarId);
  if (!found || !target || found.calendar === target) return null;
  const going = familyOf(found.calendar, found.entry);
  found.calendar.entries = found.calendar.entries.filter((e) => !going.includes(e));
  target.entries.push(...going);
  const lines = going.flatMap((e) => [e.zone, ...(e.extra ?? [])]).join('\n');
  const missing = (found.calendar.timezones ?? []).filter((z) => lines.includes(z.tzid) && !target.timezones.some((t) => t.tzid === z.tzid));
  target.timezones = [...target.timezones, ...missing];
  resolvers.delete(target);
  found.calendar.dirty = true;
  target.dirty = true;
  return found.entry;
}

export function findEntry(model, uid) {
  for (const calendar of model.calendars) {
    const entry = calendar.entries.find((item) => keyOf(item) === uid);
    if (entry) return { entry, calendar };
  }
  return null;
}

/** The occurrence shown on a day, on the clock its series counts its days in; the day shown is on the local one. */
function occurrenceOn({ entry, calendar }, day) {
  const resolver = resolverFor(calendar);
  return datesOf(entry, addDays(day, -1), addDays(day, 1), utcReader(entry, resolver))
    .find((at) => (entry.zone && !entry.allDay ? toLocal(at, entry.zone, resolver).date : at.date) === day) ?? null;
}

/** One occurrence of a series as an event of its own, on the local clock, for a form to show or to put beside the series. */
export function occurrenceAlone(model, uid, day) {
  const found = findEntry(model, uid);
  const at = found && repeats(found.entry) ? occurrenceOn(found, day) : null;
  if (!at) return null;
  const { entry, calendar } = found;
  const zone = entry.allDay ? null : entry.zone;
  const start = { ...(zone ? toLocal(at, zone, resolverFor(calendar)) : at), zone: null };
  const length = durationOf(entry);
  const end = !entry.end ? null : entry.allDay ? { date: addDays(start.date, length / 1440), time: null, zone: null } : { ...addMinutes(start, length), zone: null };
  const line = entry.allDay ? `RECURRENCE-ID;VALUE=DATE:${formatDateValue(at)}`
    : !zone ? `RECURRENCE-ID:${formatDateValue(at)}`
      : zone === 'UTC' ? `RECURRENCE-ID:${formatDateValue(at)}Z` : `RECURRENCE-ID;TZID=${parameter(zone)}:${formatDateValue(at)}`;
  return {
    ...entry, start, end, zone: null, rrule: null, exdate: [], rdate: [], recurrence: { date: at.date },
    alarms: [...(entry.alarms ?? [])],
    extra: [...entry.extra.filter((kept) => !/^(RDATE|EXRULE)[;:]/i.test(kept)), line],
  };
}

/** Changes one occurrence of a series and leaves the others, as an entry with the same UID that says which one it stands for. */
export function changeOccurrence(model, uid, day, changes) {
  const alone = occurrenceAlone(model, uid, day);
  return alone && addEntry(model, findEntry(model, uid).calendar.id, Object.assign(alone, changes));
}

/** Removes one occurrence of a recurring entry, by excluding its date. */
export function excludeOccurrence(model, uid, date) {
  const found = findEntry(model, uid);
  if (!found) return null;
  date = occurrenceOn(found, date)?.date ?? date;
  if (!found.entry.exdate.includes(date)) found.entry.exdate.push(date);
  found.calendar.dirty = true;
  return found.entry;
}

// Querying

/** Puts an UNTIL written in UTC on the clock a series counts its days in. */
const utcReader = (entry, resolver) => (at) => toZone(at, 'UTC', entry.zone ?? null, resolver);

/** The occurrences of an entry between two dates: those of its rule, and the dates it adds to them, each with its hour. */
function datesOf(entry, from, to, fromUtc) {
  const time = entry.start?.time ?? null;
  const dates = expand(entry, from, to, fromUtc).map((date) => ({ date, time }));
  for (const at of entry.rdate ?? []) {
    if (at.date < from || at.date > to || entry.exdate.includes(at.date)) continue;
    if (!dates.some((d) => d.date === at.date && d.time === at.time)) dates.push({ date: at.date, time: entry.allDay ? null : at.time ?? time });
  }
  return dates;
}

/** The days of each series that a changed occurrence stands in for, by UID. */
function changedDays(calendar) {
  const days = new Map();
  for (const { uid, recurrence } of calendar.entries) {
    if (recurrence) days.set(uid, [...(days.get(uid) ?? []), recurrence.date]);
  }
  return days;
}

/** Every occurrence between two dates, from the calendars currently shown. */
export function occurrencesBetween(model, from, to) {
  return rowsBetween(model, from, to, entryOccurrences);
}

/** Every day an event covers between two dates: one over several days is there on each, up to its end. */
export function daysBetween(model, from, to) {
  return rowsBetween(model, from, to, (entry, calendar, first, last, changed) => {
    const length = durationOf(entry);
    // How far back one that still goes on may have begun: a single event from its own start, a series a year at most.
    const back = Math.min(Math.ceil(length / 1440) + 1, repeats(entry) ? 366 : Infinity);
    const begin = Math.max(dayNumber(first) - back, dayNumber(entry.start.date) - 1);
    const out = [];
    for (const row of entryOccurrences(entry, calendar, dateFromDayNumber(Math.min(begin, dayNumber(first))), last, changed)) {
      const start = dayNumber(row.date);
      const final = start + Math.floor((row.minutes + length - 1) / 1440);
      for (let day = Math.max(start, dayNumber(first)); day <= Math.min(final, dayNumber(last)); day += 1) {
        if (day === start) out.push({ ...row, first: row.date, continued: false });
        else out.push({ ...row, date: dateFromDayNumber(day), time: row.time && '00:00', minutes: 0, lengthMinutes: row.minutes + length - (day - start) * 1440, first: row.date, continued: true });
      }
    }
    return out;
  });
}

function rowsBetween(model, from, to, rowsOf) {
  const rows = [];
  const needle = plain(model.search.trim());

  for (const calendar of visibleCalendars(model)) {
    const changed = changedDays(calendar);
    for (const entry of calendar.entries) {
      if (entry.kind !== 'event') continue;
      if (needle && !matches(entry, needle)) continue;
      try {
        rows.push(...rowsOf(entry, calendar, from, to, entry.recurrence ? [] : changed.get(entry.uid) ?? []));
      } catch {
        // One entry that cannot be worked out does not take the rest of the calendar with it.
      }
    }
  }

  rows.sort((a, b) => (
    dayNumber(a.date) - dayNumber(b.date)
    || Number(b.entry.allDay) - Number(a.entry.allDay)
    || a.minutes - b.minutes
    || a.entry.summary.localeCompare(b.entry.summary)
  ));

  return rows;
}

/** The occurrences of one event between two dates, each placed on the local clock. */
function entryOccurrences(entry, calendar, from, to, changed = []) {
  const rows = [];
  const series = changed.length > 0 ? { ...entry, exdate: [...entry.exdate, ...changed] } : entry;
  if (entry.zone && !entry.allDay) {
    // Each occurrence is placed in its own zone and then on the local clock, a day either side to catch those that move across midnight.
    const resolver = resolverFor(calendar);
    for (const at of datesOf(series, addDays(from, -1), addDays(to, 1), utcReader(entry, resolver))) {
      const local = toLocal(at, entry.zone, resolver);
      if (local.date < from || local.date > to) continue;
      rows.push({ entry, calendar, date: local.date, occurrence: at.date, time: local.time, minutes: minutesOfDay(local.time), lengthMinutes: durationOf(entry) });
    }
    return rows;
  }
  for (const { date, time } of datesOf(series, from, to)) {
    rows.push({
      entry,
      calendar,
      date,
      occurrence: date,
      time: entry.allDay ? null : time,
      minutes: entry.allDay ? 0 : minutesOfDay(time),
      lengthMinutes: durationOf(entry),
    });
  }
  return rows;
}

/** Occurrences on one day. */
export function occurrencesOn(model, date) {
  return occurrencesBetween(model, date, date);
}

/** How long an event lasts, in minutes. */
export function durationOf(entry) {
  if (entry.allDay || !entry.start?.time) {
    const days = entry.start?.date && entry.end?.date ? dayNumber(entry.end.date) - dayNumber(entry.start.date) : 1;
    return Math.max(1, days) * 1440;
  }
  if (!entry.end?.time) return 60;
  const span = minutesBetween(entry.start, entry.end);
  return span > 0 ? span : 60;
}

/**
 * Tasks from the visible calendars, optionally filtered by the search box.
 */
export function tasks(model, { includeCompleted = true } = {}) {
  const needle = plain(model.search.trim());
  const rows = [];

  for (const calendar of visibleCalendars(model)) {
    for (const entry of calendar.entries) {
      if (entry.kind !== 'task') continue;
      if (!includeCompleted && entry.completed) continue;
      if (needle && !matches(entry, needle)) continue;
      rows.push({ entry, calendar });
    }
  }

  // Incomplete first, then by due date, then by priority.
  rows.sort((a, b) => (
    Number(a.entry.completed) - Number(b.entry.completed)
    || dueOrder(a.entry) - dueOrder(b.entry)
    || priorityOrder(a.entry) - priorityOrder(b.entry)
    || a.entry.summary.localeCompare(b.entry.summary)
  ));

  return rows;
}

function dueOrder(entry) {
  return entry.due?.date ? dayNumber(entry.due.date) : Number.MAX_SAFE_INTEGER;
}

/** RFC 5545 priority: 1 is highest, 9 lowest, 0 means unset. */
function priorityOrder(entry) {
  return entry.priority > 0 ? entry.priority : 10;
}

/** Text without its accents or capitals, so perche finds Perché. */
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function matches(entry, needle) {
  return plain(`${entry.summary} ${entry.description} ${entry.location}`).includes(needle);
}

// Moving things

/** Moves an entry to another day, keeping its length and its time of day. */
export function moveTo(model, uid, date, time = null) {
  const found = findEntry(model, uid);
  if (!found || !found.entry.start) return null;

  const entry = found.entry;
  localise(entry, found.calendar);
  const length = durationOf(entry);

  if (entry.allDay) {
    const span = entry.end ? dayNumber(entry.end.date) - dayNumber(entry.start.date) : 1;
    entry.start = { date, time: null, zone: null };
    entry.end = { date: addDays(date, Math.max(1, span)), time: null, zone: null };
  } else {
    const start = { date, time: time ?? entry.start.time };
    entry.start = { ...start, zone: null };
    entry.end = { ...addMinutes(start, length), zone: null };
  }

  found.calendar.dirty = true;
  return entry;
}
