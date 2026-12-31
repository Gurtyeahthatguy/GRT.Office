/** Undo for the entries of every calendar. */

import { UndoStack } from './core/undo.js';

/** The lists of an entry that change in place, copied with it. */
const copyOf = (entry) => {
  const copy = { ...entry };
  for (const [key, value] of Object.entries(copy)) if (Array.isArray(value)) copy[key] = [...value];
  return copy;
};

function same(a, b) {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => a[key] === b[key]
    || (Array.isArray(a[key]) && Array.isArray(b[key]) && a[key].length === b[key].length && a[key].every((item, i) => item === b[key][i])));
}

/**
 * An undo stack over a model. An entry that did not change is held once for every state, so a hundred states of a long calendar stay small;
 * it is put back into the same object, which keeps the name it has within the program.
 */
export function calendarHistory(model, limit = 100) {
  const last = new WeakMap();
  const stateOf = (entry) => {
    const known = last.get(entry);
    if (known && same(known, entry)) return known;
    const copy = copyOf(entry);
    last.set(entry, copy);
    return copy;
  };
  return new UndoStack({
    snapshot: () => new Map(model.calendars.map((calendar) => [calendar.id, {
      entries: calendar.entries.map((entry) => ({ entry, state: stateOf(entry) })),
      timezones: calendar.timezones,
    }])),
    restore(snapshot) {
      // A calendar added or removed since is left as it is.
      for (const calendar of model.calendars) {
        const held = snapshot.get(calendar.id);
        if (!held) continue;
        let changed = held.entries.length !== calendar.entries.length;
        held.entries.forEach(({ entry, state }, i) => {
          if (calendar.entries[i] !== entry) changed = true;
          if (same(entry, state)) return;
          changed = true;
          for (const key of Object.keys(entry)) delete entry[key];
          Object.assign(entry, copyOf(state));
        });
        if (!changed) continue;
        calendar.entries = held.entries.map(({ entry }) => entry);
        calendar.timezones = held.timezones;
        calendar.dirty = true;
      }
    },
  }, limit);
}
