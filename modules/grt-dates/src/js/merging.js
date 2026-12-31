/** A calendar changed here and in its file, brought together from the version both started from. */

import { entryText } from './ical.js';

/** Whether a calendar's text is there to its end, so one being written by another program is not taken as it stands. */
export const isWhole = (text) => /^BEGIN:VCALENDAR/im.test(text) && /^END:VCALENDAR\s*$/im.test(text.slice(-200));

/** Each entry under its UID, the occurrence it stands for and, when the file repeats both, its turn. */
function byName(entries) {
  const out = new Map();
  for (const entry of entries) {
    const name = `${entry.uid}|${entry.recurrence?.date ?? ''}`;
    let key = name;
    for (let n = 2; out.has(key); n += 1) key = `${name}|${n}`;
    out.set(key, { entry, text: entryText(entry) });
  }
  return out;
}

/**
 * @param {object[]} base the entries both versions started from
 * @param {object[]} mine
 * @param {object[]} theirs
 * @param {'mine'|'theirs'|null} pick which version wins where both changed the same entry; null only looks for those
 * @returns {{entries: object[], conflicts: object[]}} an entry taken from the file is put into the object that held it here
 */
export function mergeEntries(base, mine, theirs, pick = null) {
  const from = byName(base);
  const here = byName(mine);
  const there = byName(theirs);
  const entries = [];
  const conflicts = [];
  for (const key of new Set([...here.keys(), ...there.keys()])) {
    const b = from.get(key)?.text;
    const m = here.get(key);
    const t = there.get(key);
    const both = m?.text !== t?.text && m?.text !== b && t?.text !== b;
    if (both) conflicts.push((m ?? t).entry);
    if (!pick) continue;
    if (m?.text === t?.text || t?.text === b || (both && pick === 'mine')) {
      if (m) entries.push(m.entry);
    } else if (t && m) {
      for (const name of Object.keys(m.entry)) delete m.entry[name];
      entries.push(Object.assign(m.entry, t.entry));
    } else if (t) entries.push(t.entry);
  }
  return { entries, conflicts };
}
