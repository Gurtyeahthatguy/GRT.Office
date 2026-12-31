/** Wiring. */

import { backUp, restoreBackup } from './core/backup.js';
import {
  createModel, createEvent, createTask, addCalendar, addEntry, updateEntry,
  removeEntry, findEntry, excludeOccurrence, calendarById, removeCalendar,
  fileNameFor, moveEntry, onLocalClock, repeats, occurrenceAlone, changeOccurrence, replaceEntries,
} from './model.js';
import { calendarHistory } from './history.js';
import { mergeEntries, isWhole } from './merging.js';
import { draw, drawCalendars, drawTasks, viewTitle, entryAt, dateAt } from './render.js';
import { describe } from './recurrence.js';
import {
  today, addDays, addMonths, longDate, addMinutes, minutesBetween,
} from './time.js';
import { allDayEndFor, allDayLastDay, parse } from './ical.js';
import * as io from './io.js';
import * as settingsStore from './settings.js';
import { showPanel, showChoice, readFields, escapeHtml, isDialogOpen } from './core/panel.js';
import { openPalette, isPaletteOpen } from './core/palette.js';
import { installHelp, openHelp } from './core/help.js';
import { Tabs } from './core/tabs.js';
import { THEMES, applyTheme } from './core/theme.js';
import { SaveBeforeClose } from './core/closing.js';
import { printPreview, pageControls, isPrintPreviewOpen } from './core/print.js';
import { printablePages } from './printing.js';
import { REMINDERS, dueReminders, reminderText } from './reminders.js';
import { parseQuickEvent, describeQuickEvent, quickEventMinutes } from './quick-add.js';

const el = (id) => document.getElementById(id);

const model = createModel();
let settings = { ...settingsStore.DEFAULTS };
let runtime = { ephemeral: false, version: '0.0.0', defaultDirectory: null };

/** Which entry the open panel is editing. */
let editing = null;

/** Every change to an entry goes through here, so it can be undone. */
const history = calendarHistory(model);

/** Makes a change to the entries, shows it and saves it. */
function change(mutate) {
  history.do(mutate);
  refresh();
  autoSave();
}

function stepBack(redo = false) {
  if (!(redo ? history.redo() : history.undo())) {
    toast(redo ? 'Nothing to redo' : 'Nothing to undo');
    return;
  }
  refresh();
  autoSave();
  toast(redo ? 'Done again' : 'Undone');
}

let toastTimer = null;
function toast(message, isError = false) {
  const node = el('toast');
  node.textContent = message;
  node.classList.toggle('error', isError);
  node.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.add('hidden'), 3400);
}

/** Why the last save failed, for the question asked when closing. */
let saveProblem = null;

/** Closing waits for the calendars being written to reach their files. */
const closing = new SaveBeforeClose({
  pending: () => !runtime.ephemeral
    && model.calendars.some((calendar) => calendar.dirty && calendar.path),
  flush: async () => {
    if (await saveDirty()) return true;
    throw new Error(saveProblem ?? 'a calendar was not written');
  },
  toast,
});

// Startup

async function start() {
  runtime = await io.runtimeInfo();
  settings = await settingsStore.load();
  model.view = settings.view;

  el('version').textContent = runtime.version;
  el('ephemeral').classList.toggle('hidden', !runtime.ephemeral);

  await loadCalendars();

  if (runtime.initialFile) await openCalendarFile(runtime.initialFile);

  wire();
  wireSafetyNet();
  await closing.start();
  refresh();
  showSaveState(runtime.ephemeral ? 'unsaved' : 'idle');
  startReminders();
}

// Reminders

const fired = new Set();
let lastReminderCheck = Date.now();

/** Looks for reminders now due every twenty seconds while the program is open; nothing runs when it is closed. */
function startReminders() {
  lastReminderCheck = Date.now();
  setInterval(checkReminders, 20000);
}

async function checkReminders(now = Date.now()) {
  // After the machine sleeps, only the last quarter of an hour is caught up, not a flood.
  const from = Math.max(lastReminderCheck, now - 15 * 60000);
  lastReminderCheck = now;
  for (const due of dueReminders(model, from, now)) {
    if (fired.has(due.key)) continue;
    fired.add(due.key);
    const { summary, body } = reminderText(due);
    try {
      await io.notifyDesktop(summary, body, due.key);
    } catch {
      // Without a notification service, the reminder shows in the window.
      toast(`${summary}${body ? `: ${body}` : ''}`);
    }
  }
}

/** What a calendar's file held when it was last read or written, which tells what changed here from what changed there. */
function startFrom(calendar, text) {
  calendar.disk = text;
  // An entry without a UID gets one here, which has to be the same when the file is read again to compare.
  calendar.base = calendar.entries.some((entry) => entry.unnamed) ? io.calendarText(calendar) : text;
}

/** Loads whatever calendars are in the folder. */
async function loadCalendars() {
  const directory = settings.directory ?? runtime.defaultDirectory;

  let listing = { directory, calendars: [] };
  try {
    listing = await io.listCalendars(directory);
  } catch {
    // A folder that cannot be read leaves the program usable and empty.
  }

  model.directory = listing.directory ?? directory;

  for (const found of listing.calendars) {
    try {
      const parsed = await io.readCalendar(found.path);
      const calendar = addCalendar(model, {
        name: parsed.name || found.name,
        path: found.path,
        entries: parsed.entries,
        timezones: parsed.timezones,
        kept: parsed.kept,
        properties: parsed.properties,
      });
      startFrom(calendar, parsed.text);
      calendar.visible = !settings.hiddenCalendars.includes(calendar.name);
      if (parsed.unsupported.length > 0) {
        console.info(`${found.name}: components kept but not shown: ${parsed.unsupported.join(', ')}`);
      }
    } catch (error) {
      console.warn(`Cannot read ${found.path}: ${error}`);
    }
  }

  if (model.calendars.length === 0) {
    // The first run creates a calendar and immediately gives it a file, so
    // that everything typed into it from then on is saved without anyone
    // being asked anything.
    const first = addCalendar(model, { name: 'Personal', path: null, entries: [] });
    await giveItAFile(first);
  }
}

async function openCalendarFile(path) {
  // One file is one calendar: opened again, the one in the list is shown.
  const already = model.calendars.find((calendar) => calendar.path === path);
  if (already) {
    already.visible = true;
    document.title = `${already.name} - GRT Dates`;
    toast(`${already.name} is already open`);
    return;
  }
  try {
    const parsed = await io.readCalendar(path);
    const name = parsed.name || path.split(/[/\\]/).pop().replace(/\.ics$/i, '');
    startFrom(addCalendar(model, { name, path, entries: parsed.entries, timezones: parsed.timezones, kept: parsed.kept, properties: parsed.properties }), parsed.text);
    // The window and its tab are named after the calendar last opened.
    document.title = `${name} - GRT Dates`;
    const notes = [];
    if (parsed.unsupported.length > 0) notes.push(`These parts were kept in the file but are not shown: ${parsed.unsupported.join(', ')}.`);
    if (parsed.dropped > 0) notes.push(`${parsed.dropped} ${parsed.dropped === 1 ? 'entry is' : 'entries are'} dated outside the years 1 to 9999, kept in the file but not shown.`);
    if (notes.length > 0) await io.notify(`Opened. ${notes.join(' ')}`, 'Calendar opened');
  } catch (error) {
    await io.notify(`Cannot open that calendar.\n\n${error}`, 'Open failed');
  }
}

// Saving

/** Saving is automatic. */

/** What the status bar is currently reporting. */
let saveState = 'idle';

function showSaveState(state) {
  saveState = state;
  const node = el('save-state');
  if (!node) return;

  const text = {
    idle: '',
    saving: 'Saving…',
    saved: 'Saved',
    unsaved: 'Not saved yet',
    failed: 'Could not save',
  }[state] ?? '';

  node.textContent = text;
  node.classList.toggle('failed', state === 'failed');
  node.classList.toggle('unsaved', state === 'unsaved');
}

/** Saves and rereads go one after the other, so no save starts on a calendar being brought together with its file. */
let turn = Promise.resolve();
function inTurn(run) {
  const done = turn.then(run);
  turn = done.catch(() => {});
  return done;
}

/**
 * Writes every calendar that has changed, now.
 * @param {{silent?: boolean}} options `silent` false reports failures in a dialog
 */
async function saveDirty(options = {}) {
  try {
    return await inTurn(() => writeDirty(options));
  } finally {
    closing.update();
  }
}

/** Writes one calendar, taking in first what another tab or program wrote to its file. */
async function writeOne(calendar) {
  for (let tries = 0; tries < 5; tries += 1) {
    if (calendar.found !== undefined) await takeIn(calendar);
    const text = io.calendarText(calendar);
    if (await io.writeText(calendar.path, text)) {
      startFrom(calendar, text);
      if (io.calendarText(calendar) === text) calendar.dirty = false;
      return;
    }
    // Read whatever it holds: until it is taken in, no save writes over it.
    calendar.found = null;
    calendar.found = await io.reopenText(calendar.path).catch(() => null);
  }
  throw new Error('its file keeps changing on disk');
}

/** Brings a calendar together with the text found in its file, asking only when the same entry changed on both sides. */
async function takeIn(calendar) {
  const file = escapeHtml(String(calendar.path).split(/[\\/]/).pop());
  const ask = async (html, choices) => {
    if (isDialogOpen()) throw new Error('its file changed on disk');
    const choice = await showChoice('Changed on disk', html, [{ id: 'cancel', label: 'Cancel' }, ...choices]);
    if (!choice || choice === 'cancel') throw new Error('its file changed on disk');
    return choice;
  };

  const text = calendar.found;
  if (text === null || !isWhole(text)) {
    await ask(`<p>${file} was changed by another program and is no longer a whole calendar. Saving now replaces what it holds.</p>`, [{ id: 'save', label: 'Save Anyway', primary: true }]);
    delete calendar.found;
    return;
  }

  const base = parse(calendar.base ?? '').entries;
  const { conflicts } = mergeEntries(base, calendar.entries, parse(text).entries);
  let pick = 'theirs';
  if (conflicts.length > 0 && calendar.dirty) {
    const names = conflicts.slice(0, 8).map((entry) => `<li>${escapeHtml(entry.summary || '(no title)')}</li>`).join('');
    pick = await ask(`<p>Changed both here and in ${file} by another window or program:</p><ul>${names}</ul>${conflicts.length > 8 ? `<p>and ${conflicts.length - 8} more.</p>` : ''}`, [
      { id: 'theirs', label: 'Take the Other' },
      { id: 'mine', label: 'Keep Mine', primary: true },
    ]);
  }
  const theirs = parse(text);
  replaceEntries(model, calendar, mergeEntries(base, calendar.entries, theirs.entries, pick).entries);
  calendar.timezones = [...theirs.timezones, ...calendar.timezones.filter((zone) => !theirs.timezones.some((t) => t.tzid === zone.tzid))];
  calendar.kept = theirs.kept;
  calendar.properties = theirs.properties;
  calendar.name = theirs.name || calendar.name;
  startFrom(calendar, text);
  delete calendar.found;
  // The steps held are of the calendar as it was before the other changes came in.
  history.clear();
  refresh();
}

/** Rereads the calendars another tab or program wrote to while this one was not looking. */
async function reread() {
  for (const calendar of [...model.calendars]) {
    // One being changed here is brought together when it is saved.
    if (!calendar.path || calendar.dirty || isDialogOpen()) continue;
    const text = await io.reopenText(calendar.path).catch(() => undefined);
    if (text === undefined || text === calendar.disk) continue;
    calendar.found = text;
    if (text !== null && isWhole(text) && !calendar.dirty && !isDialogOpen()) await takeIn(calendar);
  }
}

async function writeDirty({ silent = true } = {}) {
  const pending = model.calendars.filter((calendar) => calendar.dirty && calendar.path);
  saveProblem = null;

  if (pending.length === 0) {
    const homeless = model.calendars.some((calendar) => calendar.dirty && !calendar.path);
    showSaveState(homeless ? 'unsaved' : saveState === 'failed' ? 'idle' : saveState);
    return true;
  }

  showSaveState('saving');

  // One that cannot be written does not keep the others from their files.
  let failed = 0;
  for (const calendar of pending) {
    try {
      await writeOne(calendar);
    } catch (error) {
      failed += 1;
      saveProblem = `${calendar.name}: ${error?.message ?? error}`;
      if (!silent) await io.notify(`Cannot save ${calendar.name}.\n\n${error}`, 'Save failed');
    }
  }

  showSaveState(failed > 0 ? 'failed' : 'saved');
  drawCalendars(model, el('calendars'));
  return failed === 0;
}

/** Called after every change that touched the model. */
function autoSave() {
  closing.update();
  if (runtime.ephemeral) {
    showSaveState('unsaved');
    return;
  }
  saveDirty();
}


async function giveItAFile(calendar) {
  if (runtime.ephemeral || calendar.path || !model.directory) return false;
  // A file put in the folder since the program started is not in the list, and is not written over.
  const taken = [];
  let name = fileNameFor(model, calendar.name);
  while (await io.fileExists(`${model.directory}/${name}`)) {
    taken.push(name);
    name = fileNameFor(model, calendar.name, taken);
  }
  calendar.path = `${model.directory}/${name}`;
  return saveDirty();
}

async function saveCalendarAs(calendar) {
  const path = await io.pickToSave(fileNameFor(model, calendar.name));
  if (!path) return;
  calendar.path = path.endsWith('.ics') ? path : `${path}.ics`;
  // The file chosen is replaced, as the dialog said.
  delete calendar.found;
  calendar.dirty = true;
  await saveDirty({ silent: false });
  refresh();
}

/** A last chance to write anything outstanding. */
function wireSafetyNet() {
  const flush = () => { if (!runtime.ephemeral) saveDirty(); };
  window.addEventListener('pagehide', flush);
  window.addEventListener('blur', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
    else look();
  });
  let looked = 0;
  const look = () => {
    // Coming back gives both a focus and a visibility change.
    if (Date.now() - looked < 500) return;
    looked = Date.now();
    inTurn(reread);
  };
  window.addEventListener('focus', look);
  // A tab brought to the front may get neither, as the window had the focus all along.
  let front = null;
  io.onFrontTab((active) => {
    if (active !== front && active === tabs.state.me) look();
    front = active;
  }).catch(() => {});
}

// Drawing

function refresh() {
  el('view-title').textContent = viewTitle(model, settings.weekStart);
  draw(model, el('surface'), { weekStart: settings.weekStart });
  drawCalendars(model, el('calendars'));
  drawTasks(model, el('tasks'), { includeCompleted: settings.showCompletedTasks });

  for (const button of document.querySelectorAll('[data-view]')) {
    button.classList.toggle('active', button.dataset.view === model.view);
  }
}

function persist() {
  settings.view = model.view;
  settings.hiddenCalendars = model.calendars
    .filter((calendar) => !calendar.visible)
    .map((calendar) => calendar.name);
  settingsStore.save(settings);
}

// Navigation

function step(direction) {
  if (model.view === 'month') model.cursor = addMonths(model.cursor, direction);
  else if (model.view === 'week') model.cursor = addDays(model.cursor, 7 * direction);
  else if (model.view === 'day') model.cursor = addDays(model.cursor, direction);
  else model.cursor = addDays(model.cursor, 30 * direction);
  refresh();
}

/** Shows the view at a date typed in, as Ctrl+G asks. */
async function goToDate() {
  const form = `<label>Date<input type="date" data-field="date" value="${escapeHtml(model.cursor)}" required></label>`;
  if (!(await showPanel('Go to date', form, 'Go'))) return;
  const { date } = readFields();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) {
    toast('Choose a date first');
    return;
  }
  model.cursor = date;
  refresh();
}

function setView(view) {
  model.view = view;
  refresh();
  persist();
}

// Event editing

const REPEATS = [
  ['', 'Does not repeat'],
  ['FREQ=DAILY', 'Every day'],
  ['FREQ=WEEKLY', 'Every week'],
  ['FREQ=WEEKLY;INTERVAL=2', 'Every two weeks'],
  ['FREQ=MONTHLY', 'Every month'],
  ['FREQ=YEARLY', 'Every year'],
];

/** @param {boolean} [alone] whether it is one occurrence of a series, which has no rule or calendar of its own */
function eventForm(entry, calendarId, alone = false) {
  const start = entry.start ?? { date: today(), time: '09:00' };
  const end = entry.end ?? (entry.allDay ? { date: allDayEndFor(start.date), time: null } : addMinutes({ date: start.date, time: start.time ?? '09:00' }, 60));
  const lastDay = entry.allDay ? allDayLastDay(end.date) : end.date;

  const calendars = model.calendars.map((calendar) => (
    `<option value="${calendar.id}"${calendar.id === calendarId ? ' selected' : ''}>${escapeHtml(calendar.name)}</option>`
  )).join('');

  // A rule this program did not write is offered back as it stands, so
  // choosing something else is a deliberate act rather than an accident of
  // opening the dialog.
  const known = REPEATS.some(([value]) => value === (entry.rrule ?? ''));
  const custom = !known && entry.rrule
    ? `<option value="${escapeHtml(entry.rrule)}" selected>${escapeHtml(describe(entry.rrule) ?? entry.rrule)}</option>`
    : '';

  const rules = REPEATS.map(([value, label]) => (
    `<option value="${value}"${known && value === (entry.rrule ?? '') ? ' selected' : ''}>${label}</option>`
  )).join('');

  // A reminder the list does not have is offered back as it stands, as a rule is.
  const before = entry.alarms?.[0]?.before;
  const reminders = before === undefined || REMINDERS.some(([value]) => value === String(before)) ? REMINDERS
    : [...REMINDERS, [String(before), `${Math.abs(before)} minutes ${before > 0 ? 'before' : 'after'}`]];

  return `
    <label>Title<input data-field="summary" value="${escapeHtml(entry.summary)}" placeholder="What is it?"></label>
    <label class="inline"><input type="checkbox" data-field="allDay"${entry.allDay ? ' checked' : ''}> All day</label>
    <div class="row">
      <label>Starts<input type="date" data-field="startDate" value="${start.date}"></label>
      <label>at<input type="time" data-field="startTime" value="${start.time ?? '09:00'}"></label>
    </div>
    <div class="row">
      <label>Ends<input type="date" data-field="endDate" value="${lastDay}"></label>
      <label>at<input type="time" data-field="endTime" value="${end.time ?? '10:00'}"></label>
    </div>
    ${alone ? '' : `<label>Repeat<select data-field="rrule">${rules}${custom}</select></label>`}
    <label>Reminder<select data-field="reminder">${reminders.map(([value, label]) => `<option value="${value}"${value === String(before ?? '') ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
    ${alone ? '' : `<label>Calendar<select data-field="calendar">${calendars}</select></label>`}
    <label>Location<input data-field="location" value="${escapeHtml(entry.location)}"></label>
    <label>Notes<textarea data-field="description" rows="3">${escapeHtml(entry.description)}</textarea></label>
  `;
}

/** @param {object} fields the form as it is now @param {object} shown the form as it was opened, which gives what was left empty and the length */
function readEventForm(fields, shown = fields) {
  fields = { ...fields };
  for (const key of ['startDate', 'startTime', 'endDate', 'endTime']) fields[key] = fields[key] || shown[key] || (key === 'endDate' ? fields.startDate : '09:00');
  const allDay = Boolean(fields.allDay);
  const start = { date: fields.startDate, time: allDay ? null : fields.startTime, zone: null };
  const moved = fields.startDate !== shown.startDate || fields.startTime !== shown.startTime;
  if (moved && fields.endDate === shown.endDate && fields.endTime === shown.endTime) {
    // Only the start was changed: the event keeps its length.
    const length = minutesBetween({ date: shown.startDate, time: shown.startTime }, { date: shown.endDate, time: shown.endTime });
    const end = addMinutes({ date: fields.startDate, time: fields.startTime }, Math.max(0, length));
    fields.endDate = allDay ? addDays(fields.startDate, Math.max(0, minutesBetween({ date: shown.startDate, time: '00:00' }, { date: shown.endDate, time: '00:00' }) / 1440)) : end.date;
    fields.endTime = end.time;
  }

  let end;
  if (allDay) {
    // DTEND is exclusive: an event covering only today ends tomorrow.
    // Text sorts as dates do.
    end = { date: allDayEndFor(fields.endDate > fields.startDate ? fields.endDate : fields.startDate), time: null, zone: null };
  } else {
    end = { date: fields.endDate, time: fields.endTime, zone: null };
    // An end before the start is a typo, not an instruction.
    if (minutesBetween(start, end) <= 0) {
      end = { ...addMinutes({ date: start.date, time: start.time }, 60), zone: null };
    }
  }

  return {
    summary: fields.summary ?? '',
    location: fields.location ?? '',
    description: fields.description ?? '',
    allDay,
    start,
    end,
    rrule: fields.rrule || null,
    alarms: fields.reminder === '' || fields.reminder === undefined ? [] : [{ before: Number(fields.reminder) }],
  };
}

async function newEvent(date = model.cursor, time = null, prepared = null) {
  const target = model.calendars.find((calendar) => calendar.visible) ?? model.calendars[0];
  if (!target) return;

  const draft = prepared ?? createEvent({ date, time: time ?? '09:00', allDay: time === null && model.view === 'month' });
  const asked = showPanel('New event', eventForm(draft, target.id), 'Add');
  const shown = readFields();
  if (!(await asked)) return false;

  const fields = readFields();
  const changes = readEventForm(fields, shown);
  if (!changes.summary.trim()) changes.summary = '(no title)';

  Object.assign(draft, changes);
  change(() => addEntry(model, fields.calendar || target.id, draft));
  return true;
}

/** @param {?object} typed what was typed for the series before choosing to change this occurrence only */
async function editEvent(uid, occurrenceDate, typed = null) {
  const found = findEntry(model, uid);
  if (!found) return;

  const { calendar } = found;
  const alone = typed && occurrenceAlone(model, uid, occurrenceDate);
  const entry = alone || found.entry;
  const repeating = repeats(entry);
  editing = { uid, date: occurrenceDate };

  const asked = showPanel(
    repeating || alone ? `Event, ${longDate(occurrenceDate)}` : 'Event',
    eventForm(onLocalClock(entry, calendar), calendar.id, Boolean(entry.recurrence))
      + (repeating ? '<p class="hint">Changes apply to the whole series. <button type="button" id="panel-alone">Change just this one</button></p>' : '')
      + (alone ? '<p class="hint">Changes apply to this one only. The rest of the series stays as it is.</p>' : '')
      + (alone ? '' : '<button type="button" id="panel-delete" class="danger">Delete</button>'),
    'Save',
  );
  const shown = readFields();
  editing.shown = shown;
  for (const [key, value] of Object.entries(typed ?? {})) {
    const field = document.querySelector(`#panel-body [data-field="${key}"]`);
    if (field) field[field.type === 'checkbox' ? 'checked' : 'value'] = value;
  }
  const confirmed = await asked;

  editing = null;
  if (!confirmed) return;

  const fields = readFields();
  const changes = readEventForm(fields, shown);
  // Only what was changed here is changed: the rest stays as the file had it, its zone included.
  const same = (...keys) => keys.every((key) => fields[key] === shown[key]);
  for (const key of ['summary', 'location', 'description', 'rrule']) if (same(key)) delete changes[key];
  if (same('allDay', 'startDate', 'startTime', 'endDate', 'endTime')) for (const key of ['allDay', 'start', 'end']) delete changes[key];
  // Only the first reminder is in the dialog; any others the file had stay.
  if (same('reminder')) delete changes.alarms;
  else changes.alarms = [...changes.alarms, ...(entry.alarms ?? []).slice(1)];
  // Moving an entry to another calendar is a remove and an add.
  const moved = fields.calendar && fields.calendar !== calendar.id;
  if (Object.keys(changes).length === 0 && !moved) return;
  change(() => {
    if (alone) changeOccurrence(model, uid, occurrenceDate, changes);
    else if (Object.keys(changes).length > 0) updateEntry(model, uid, changes);
    if (moved) moveEntry(model, uid, fields.calendar);
  });
}

async function deleteOccurrence(uid, date) {
  const found = findEntry(model, uid);
  if (!found) return;

  const title = found.entry.summary || '(no title)';
  if (!repeats(found.entry)) {
    change(() => removeEntry(model, uid));
  } else {
    const whole = await showPanel(
      'Delete repeating event',
      `<p>${escapeHtml(found.entry.summary)} repeats.</p>
       <label class="inline"><input type="radio" name="scope" data-field="scope" value="one" checked> Just ${escapeHtml(longDate(date))}</label>
       <label class="inline"><input type="radio" name="scope" value="all"> The whole series</label>`,
      'Delete',
    );
    if (!whole) return;
    const chosen = document.querySelector('input[name="scope"]:checked')?.value ?? 'one';
    change(() => (chosen === 'all' ? removeEntry(model, uid) : excludeOccurrence(model, uid, date)));
  }
  toast(`Deleted ${title}. Ctrl+Z brings it back.`);
}

// Events written in words

/** The language that orders numeric dates, 3/1, and settles words both languages have. */
const LOCALE = globalThis.navigator?.language || 'en-GB';

/** Reads a line as an event, shows what was understood, and adds it only when that is confirmed. */
async function quickAdd(text) {
  const target = model.calendars.find((calendar) => calendar.visible) ?? model.calendars[0];
  if (!target) return false;
  const event = parseQuickEvent(text, { today: today(), locale: LOCALE });
  if (!event.ok) { toast(event.reason); return false; }

  const title = event.summary || '(no title)';
  const understood = event.understood.map((u) => `"${escapeHtml(u.text)}" as ${escapeHtml(u.means)}`).join('; ');
  const choice = await showChoice('Add this event?', `
    <p class="quick-title">${escapeHtml(title)}</p>
    <p>${escapeHtml(describeQuickEvent(event))}</p>
    ${understood ? `<p class="hint">Understood: ${understood}.</p>` : ''}
    ${event.warnings.map((warning) => `<p class="hint quick-warning">${escapeHtml(warning)}.</p>`).join('')}
    <p class="hint">In the calendar ${escapeHtml(target.name)}.</p>`, [
    { id: 'cancel', label: 'Cancel' },
    { id: 'edit', label: 'Edit…' },
    { id: 'add', label: 'Add', primary: true },
  ]);
  if (choice !== 'add' && choice !== 'edit') return false;

  const draft = createEvent({
    summary: title, date: event.start.date, time: event.start.time ?? '09:00',
    allDay: event.allDay, durationMinutes: quickEventMinutes(event) ?? 60,
  });
  if (event.allDay) draft.end = { date: event.end.date, time: null, zone: null };
  // The line stays in its box until the event is added, so a cancelled edit loses nothing.
  if (choice === 'edit') {
    if (!(await newEvent(event.start.date, null, draft))) return false;
  } else {
    change(() => addEntry(model, target.id, draft));
    toast(`Added ${title}`);
  }
  el('quick-add').value = '';
  // The view goes to the day of the event, so it is seen where it was put.
  model.cursor = draft.start.date;
  refresh();
  return true;
}

// Tasks

async function newTask() {
  const target = model.calendars.find((calendar) => calendar.visible) ?? model.calendars[0];
  if (!target) return;

  const confirmed = await showPanel('New task', `
    <label>Task<input data-field="summary" placeholder="What has to be done?"></label>
    <label>Due<input type="date" data-field="due" value="${today()}"></label>
    <label>Priority<select data-field="priority">
      <option value="0">None</option>
      <option value="1">High</option>
      <option value="5">Medium</option>
      <option value="9">Low</option>
    </select></label>
  `, 'Add');
  if (!confirmed) return;

  const fields = readFields();
  const task = createTask({
    summary: fields.summary || '(no title)',
    due: fields.due || null,
    priority: Number(fields.priority) || 0,
  });
  change(() => addEntry(model, target.id, task));
}

function toggleTask(uid) {
  const found = findEntry(model, uid);
  if (!found) return;
  change(() => updateEntry(model, uid, {
    completed: !found.entry.completed,
    status: found.entry.completed ? 'NEEDS-ACTION' : 'COMPLETED',
  }));
}

// Calendars

async function newCalendar() {
  const confirmed = await showPanel('New calendar', `
    <label>Name<input data-field="name" placeholder="Work"></label>
  `, 'Create');
  if (!confirmed) return;

  const fields = readFields();
  const name = (fields.name || '').trim();
  if (!name) return;

  const calendar = addCalendar(model, { name, path: null, entries: [] });
  await giveItAFile(calendar);
  refresh();
}

async function forgetCalendar(id) {
  const calendar = calendarById(model, id);
  if (!calendar) return;

  const alsoDelete = calendar.path
    ? await io.confirm(
      `Remove "${calendar.name}" from the list, and delete ${calendar.path}?\n\nThis cannot be undone.`,
      'Delete calendar',
    )
    : false;

  if (calendar.path && alsoDelete) {
    try {
      await io.removeCalendarFile(calendar.path);
    } catch (error) {
      await io.notify(`Cannot delete the file.\n\n${error}`, 'Delete failed');
      return;
    }
  } else if (calendar.path && !alsoDelete) {
    return;
  }

  removeCalendar(model, id);
  refresh();
}

// Settings

async function openSettings() {
  const themes = THEMES.map((theme) => (
    `<option value="${theme.id}"${theme.id === settings.theme ? ' selected' : ''}>${theme.label}</option>`
  )).join('');

  const confirmed = await showPanel('Settings', `
    <label>Theme<select data-field="theme">${themes}</select></label>
    <label>Week starts on<select data-field="weekStart">
      <option value="1"${settings.weekStart === 1 ? ' selected' : ''}>Monday</option>
      <option value="0"${settings.weekStart === 0 ? ' selected' : ''}>Sunday</option>
    </select></label>
    <label class="inline"><input type="checkbox" data-field="showCompletedTasks"${settings.showCompletedTasks ? ' checked' : ''}> Show completed tasks</label>
    <p class="hint">Calendars are read from<br><code>${escapeHtml(model.directory ?? 'nowhere yet')}</code></p>
    <p class="hint">Files are written as plain iCalendar, with no software name,
    no timestamps and no timezone in them. Any other calendar program can read
    them; none of them can tell where they came from.</p>
  `, 'Apply');

  if (!confirmed) return;

  const fields = readFields();
  settings.theme = fields.theme;
  settings.weekStart = Number(fields.weekStart);
  settings.showCompletedTasks = Boolean(fields.showCompletedTasks);
  applyTheme(settings.theme);
  refresh();
  persist();
}

// Wiring

function wire() {
  el('btn-prev').onclick = () => step(-1);
  el('btn-next').onclick = () => step(1);
  el('btn-today').onclick = () => { model.cursor = today(); refresh(); };
  el('btn-new-event').onclick = () => newEvent();
  el('btn-new-task').onclick = () => newTask();
  el('btn-new-calendar').onclick = () => newCalendar();
  el('btn-open').onclick = async () => {
    const path = await io.pickToOpen();
    if (path) { await openCalendarFile(path); refresh(); }
  };
  // Saving is automatic, so this button exists for the two cases automation
  // does not cover.
  el('btn-save').onclick = async () => {
    for (const calendar of model.calendars) {
      if (calendar.dirty && !calendar.path) await saveCalendarAs(calendar);
    }
    await saveDirty({ silent: false });
    refresh();
  };
  el('btn-settings').onclick = () => openSettings();
  el('btn-print').onclick = () => printCalendar();

  for (const button of document.querySelectorAll('[data-view]')) {
    button.onclick = () => setView(button.dataset.view);
  }

  // A click on the title asks for a date, as the page number does in the other programs.
  el('view-title').onclick = () => goToDate();
  el('view-title').onkeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); goToDate(); }
  };
  el('search').oninput = (event) => {
    model.search = event.target.value;
    refresh();
  };
  el('quick-add').addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.target.value = ''; event.target.blur(); return; }
    if (event.key !== 'Enter' || event.isComposing || !event.target.value.trim()) return;
    // Taken here, so the Enter does not reach the dialog's Add button as it opens.
    event.preventDefault();
    quickAdd(event.target.value);
  });

  el('surface').addEventListener('click', onSurfaceClick);
  el('calendars').addEventListener('click', onCalendarsClick);
  el('tasks').addEventListener('click', onTasksClick);
  document.addEventListener('keydown', onKey);
}

// Printing

let printSetup = { what: 'month', span: 14, size: 'A4', orientation: 'landscape' };

async function printCalendar() {
  const what = model.view === 'agenda' ? 'agenda' : model.view === 'month' ? 'month' : 'week';
  printSetup = await printPreview({
    title: 'Print',
    setup: { ...printSetup, what, orientation: what === 'agenda' ? 'portrait' : printSetup.orientation },
    controls: (s) => `
      <label>Print<select data-print-field="what">
        <option value="month"${s.what === 'month' ? ' selected' : ''}>The month</option>
        <option value="week"${s.what === 'week' ? ' selected' : ''}>The week</option>
        <option value="agenda"${s.what === 'agenda' ? ' selected' : ''}>The agenda</option>
      </select></label>
      ${s.what === 'agenda' ? `<label>Days<input type="number" data-print-field="span" min="1" max="366" value="${s.span}" style="width:4.5em"></label>` : ''}
      ${pageControls(s)}`,
    build: (s) => printablePages(model, s, settings.weekStart),
  });
}

function onSurfaceClick(event) {
  const more = event.target.closest('[data-action="show-day"]');
  if (more) {
    model.cursor = more.dataset.date;
    setView('day');
    return;
  }

  const entry = entryAt(event.target);
  if (entry) {
    editEvent(entry.uid, entry.date);
    return;
  }

  const where = dateAt(event.target);
  if (!where) return;
  newEvent(where.date, where.hour === null
    ? null
    : `${String(where.hour).padStart(2, '0')}:00`);
}

function onCalendarsClick(event) {
  const toggle = event.target.closest('[data-action="toggle-calendar"]');
  if (toggle) {
    const calendar = calendarById(model, toggle.dataset.calendar);
    if (calendar) calendar.visible = toggle.checked;
    refresh();
    persist();
    return;
  }

  const row = event.target.closest('[data-calendar]');
  if (row && event.detail === 2) forgetCalendar(row.dataset.calendar);
}

function onTasksClick(event) {
  const box = event.target.closest('[data-action="toggle-task"]');
  if (box) { toggleTask(box.dataset.uid); return; }

  const text = event.target.closest('.task-text');
  if (text) editTask(text.dataset.uid);
}

async function editTask(uid) {
  const found = findEntry(model, uid);
  if (!found) return;
  const task = found.entry;

  const asked = showPanel('Task', `
    <label>Task<input data-field="summary" value="${escapeHtml(task.summary)}"></label>
    <label>Due<input type="date" data-field="due" value="${task.due?.date ?? ''}"></label>
    <label>Priority<select data-field="priority">
      <option value="0"${task.priority === 0 ? ' selected' : ''}>None</option>
      <option value="1"${task.priority > 0 && task.priority <= 4 ? ' selected' : ''}>High</option>
      <option value="5"${task.priority === 5 ? ' selected' : ''}>Medium</option>
      <option value="9"${task.priority > 5 ? ' selected' : ''}>Low</option>
    </select></label>
    <label class="inline"><input type="checkbox" data-field="completed"${task.completed ? ' checked' : ''}> Done</label>
  `, 'Save');
  const shown = readFields();
  if (!(await asked)) return;

  const fields = readFields();
  const changes = {};
  if (fields.summary !== shown.summary) changes.summary = fields.summary || '(no title)';
  // A new day keeps the hour the task was due at.
  if (fields.due !== shown.due) changes.due = fields.due ? { date: fields.due, time: task.due?.time ?? null, zone: null } : null;
  if (fields.priority !== shown.priority) changes.priority = Number(fields.priority) || 0;
  if (fields.completed !== shown.completed) {
    changes.completed = Boolean(fields.completed);
    changes.status = fields.completed ? 'COMPLETED' : 'NEEDS-ACTION';
  }
  if (Object.keys(changes).length > 0) change(() => updateEntry(model, uid, changes));
}

function onKey(event) {
  if (isDialogOpen() || isPaletteOpen() || isPrintPreviewOpen()) return;
  if (event.target instanceof HTMLInputElement
    || event.target instanceof HTMLTextAreaElement) return;

  const control = event.ctrlKey || event.metaKey;

  if (control && event.key.toLowerCase() === 'z') { event.preventDefault(); stepBack(event.shiftKey); return; }
  if (control && event.key.toLowerCase() === 'y') { event.preventDefault(); stepBack(true); return; }
  if (control && event.key === 'k') { event.preventDefault(); openPalette(commands()); return; }
  if (control && event.key === 'n') { event.preventDefault(); newEvent(); return; }
  if (control && event.key === 's') { event.preventDefault(); el('btn-save').click(); return; }
  if (control && event.key === 'f') { event.preventDefault(); el('search').focus(); return; }
  if (control && event.key === 'p') { event.preventDefault(); printCalendar(); return; }
  if (control && event.key === 'g') { event.preventDefault(); goToDate(); return; }
  if (control) return;

  const keys = {
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    PageUp: () => step(-1),
    PageDown: () => step(1),
    Home: () => { model.cursor = today(); refresh(); },
    t: () => { model.cursor = today(); refresh(); },
    m: () => setView('month'),
    w: () => setView('week'),
    d: () => setView('day'),
    a: () => setView('agenda'),
    q: () => el('quick-add').focus(),
  };

  const action = keys[event.key];
  if (action) { event.preventDefault(); action(); }
}

/** A backup's step, its trouble said rather than thrown. */
async function guardBackup(run) {
  try {
    await run();
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Backup');
  }
}

const tabs = new Tabs({ pickFile: () => io.pickToOpen('Open in a new tab'), toast });
tabs.install().catch(() => {});
installHelp({ name: 'GRT Dates', about: 'calendar and tasks', commands });

function commands() {
  return [
    ...tabs.commands(),
    { label: 'Help', hint: 'F1', run: () => openHelp() },
    { label: 'New event', hint: 'Ctrl+N', run: () => newEvent() },
    { label: 'Quick add event…', hint: 'Q', run: () => el('quick-add').focus(), aliases: ['Add an event in words', 'Natural language event', 'Quick event'] },
    { label: 'Undo', hint: 'Ctrl+Z', run: () => stepBack() },
    { label: 'Redo', hint: 'Ctrl+Shift+Z', run: () => stepBack(true) },
    { label: 'New task', run: () => newTask() },
    { label: 'New calendar', run: () => newCalendar() },
    { label: 'Open calendar', run: () => el('btn-open').click() },
    { label: 'Save', hint: 'Ctrl+S', run: () => el('btn-save').click() },
    { label: 'Go to today', hint: 'T', run: () => { model.cursor = today(); refresh(); } },
    { label: 'Go to date…', hint: 'Ctrl+G', run: () => goToDate() },
    { label: 'Month view', hint: 'M', run: () => setView('month') },
    { label: 'Week view', hint: 'W', run: () => setView('week') },
    { label: 'Day view', hint: 'D', run: () => setView('day') },
    { label: 'Agenda view', hint: 'A', run: () => setView('agenda') },
    { label: 'Print…', hint: 'Ctrl+P', run: () => printCalendar() },
    { label: 'Back up the calendars…', run: () => guardBackup(() => backUp({ folder: model.directory, what: 'the calendars', name: 'GRT Calendar', toast })), aliases: ['Backup', 'Copy to an external disk', 'Encrypted backup'] },
    { label: 'Restore a backup…', run: () => guardBackup(() => restoreBackup({ toast })), aliases: ['Restore', 'Backup'] },
    { label: 'Settings', run: () => openSettings() },
  ];
}

/** The button inside the panel of a series that changes one occurrence only, keeping what was typed so far. */
document.addEventListener('click', (event) => {
  if (event.target?.id !== 'panel-alone' || !editing) return;
  const { uid, date, shown } = editing;
  const typed = Object.fromEntries(Object.entries(readFields()).filter(([key, value]) => value !== shown[key]));
  editing = null;
  el('panel-cancel').click();
  // The panel closed above is done with before another takes its place.
  setTimeout(() => editEvent(uid, date, typed));
});

/** Delete button inside the event panel. */
document.addEventListener('click', (event) => {
  if (event.target?.id !== 'panel-delete') return;
  const target = editing;
  editing = null;
  el('panel-cancel').click();
  if (target) deleteOccurrence(target.uid, target.date);
});

start();

export { model, readEventForm, quickAdd };
