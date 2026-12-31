/** The only bridge between the interface and the filesystem. */

import { parse, serialise, calendarFromBytes } from './ical.js';
import { CHANGED } from './core/disk-changed.js';
import { TABS_CHANGED } from './core/tabs.js';

const { invoke } = window.__TAURI__.core;

export const FILTERS = {
  ics: [{ name: 'Calendar', extensions: ['ics', 'ical', 'ifb'] }],
};

function toPath(result) {
  if (!result) return null;
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) return toPath(result[0]);
  if (typeof result === 'object' && typeof result.path === 'string') return result.path;
  return null;
}

export async function pickToOpen(title = 'Open calendar') {
  return toPath(await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: false, filters: FILTERS.ics },
  }));
}

export async function pickToSave(defaultPath, title = 'Save calendar') {
  return toPath(await invoke('plugin:dialog|save', {
    options: { title, defaultPath, filters: FILTERS.ics },
  }));
}

export async function pickDirectory(title = 'Choose calendar folder') {
  return toPath(await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: true },
  }));
}

export async function confirm(message, title = 'GRT Dates') {
  try {
    return await invoke('plugin:dialog|message', { message, title, kind: 'warning', buttons: 'YesNo' }) === 'Yes';
  } catch {
    return false;
  }
}

/** Told the label of the tab at the front whenever the tabs change. */
export const onFrontTab = (run) => window.__TAURI__.event.listen(TABS_CHANGED, (event) => run(event.payload?.active));

/** A reminder shown by the desktop, once for its key whichever tab asks. */
export const notifyDesktop = (summary, body, key) => invoke('notify_desktop', { summary, body, key });

export async function notify(message, title = 'GRT Dates') {
  try {
    await invoke('plugin:dialog|message', { message, title });
  } catch {
    // A dialog that will not open must not stop the program.
  }
}

// Calendars

export async function listCalendars(directory = null) {
  return invoke('list_calendars', { directory });
}

/** Larger than this a calendar file is refused. */
const MAX_CALENDAR = 64 * 1024 * 1024;

async function readBytes(path) {
  const bytes = new Uint8Array(await invoke('read_file', { path }));
  if (bytes.length > MAX_CALENDAR) throw new Error('That calendar is too large to open');
  return bytes;
}

/** The text of a file read before as a calendar, or null when it holds something else now; an error when it cannot be read. */
export async function reopenText(path) {
  const bytes = await readBytes(path);
  try {
    return calendarFromBytes(bytes);
  } catch {
    return null;
  }
}

/** Reads one calendar file, with the text it had. */
export async function readCalendar(path) {
  const text = calendarFromBytes(await readBytes(path));
  return { ...parse(text), text };
}

/** The file a calendar is written as. */
export function calendarText(calendar) {
  return serialise({ name: calendar.name, entries: calendar.entries, timezones: calendar.timezones ?? [], kept: calendar.kept ?? [], properties: calendar.properties ?? [] });
}

/** Writes a calendar's text; true when it was written, false when the file changed since it was read. */
export async function writeText(path, text) {
  try {
    await invoke('write_file_atomic', new TextEncoder().encode(text), { headers: { 'x-grt-path': encodeURIComponent(path) } });
    return true;
  } catch (error) {
    if (String(error?.message ?? error).startsWith(CHANGED)) return false;
    throw error;
  }
}

export async function removeCalendarFile(path) {
  return invoke('remove_calendar', { path });
}

export async function fileExists(path) {
  return invoke('file_exists', { path });
}

// Settings and startup

export async function runtimeInfo() {
  try {
    return await invoke('runtime_info');
  } catch {
    return { ephemeral: false, version: '0.0.0', defaultDirectory: null };
  }
}

export async function readSettings() {
  try {
    return await invoke('read_settings');
  } catch {
    return {};
  }
}

export async function writeSettings(settings) {
  try {
    return await invoke('write_settings', { settings });
  } catch {
    return false;
  }
}

export async function forgetSettings() {
  try {
    await invoke('forget_settings');
    return true;
  } catch {
    return false;
  }
}
