/**
 * Data › Data Cleaning, after OpenRefine: a column's values counted as facets, near-equal values gathered
 * into clusters to merge, and the common fixes for text that came from elsewhere.
 */

import { shownText } from './data.js';

export const CLUSTER_METHODS = { fingerprint: 'Same words', ngram: 'Same letters', distance: 'Similar spelling' };
export const CLEANING_LIMITS = { values: 20000, distance: 2000, shown: 1000 };

/** The rows of a table's records, its heading row left out when it has one. */
export function recordRows(area, header) {
  const rows = [];
  for (let row = area.top + (header ? 1 : 0); row <= area.bottom; row += 1) rows.push(row);
  return rows;
}

/**
 * A column's values as a facet: each text once, how many rows hold it and which.
 * @returns {{text: string, count: number, rows: number[]}[]} the most common first
 */
export function facet(sheet, area, col, { header = true, styles = null, order = 'count' } = {}) {
  const values = new Map();
  for (const row of recordRows(area, header)) {
    const text = shownText(sheet, row, col, styles);
    let entry = values.get(text);
    if (!entry) {
      if (values.size >= CLEANING_LIMITS.values) continue;
      entry = { text, count: 0, rows: [] };
      values.set(text, entry);
    }
    entry.count += 1;
    entry.rows.push(row);
  }
  const byName = (a, b) => (a.text === '') - (b.text === '') || a.text.localeCompare(b.text, undefined, { numeric: true, sensitivity: 'base' }) || (a.text < b.text ? -1 : 1);
  return [...values.values()].sort(order === 'name' ? byName : (a, b) => b.count - a.count || byName(a, b));
}

/** Text with its accents taken off and its letters small, the base every method compares. */
function folded(text) {
  return String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The words of a text, without case, accents, punctuation or order: "Roma, Italia" and "italia roma" share it. */
export function fingerprint(text) {
  const words = folded(text).replace(/[\p{P}\p{S}\p{C}]/gu, ' ').split(/\s+/).filter(Boolean);
  return [...new Set(words)].sort().join(' ');
}

/** The pairs of letters of a text, without spaces, punctuation, case or accents: "Ro ma" and "roma" share it. */
export function ngramFingerprint(text, size = 2) {
  const letters = folded(text).replace(/[\p{P}\p{S}\p{C}\s]/gu, '');
  if (letters.length <= size) return letters;
  const grams = new Set();
  for (let i = 0; i + size <= letters.length; i += 1) grams.add(letters.slice(i, i + size));
  return [...grams].sort().join('');
}

/** How many letters must change to make one text the other, or more than the limit when that is all that is known. */
export function editDistance(a, b, limit = Infinity) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let least = i;
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (current[j] < least) least = current[j];
    }
    if (least > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length];
}

/**
 * Values that look like one another, gathered: each cluster with its values, the most common first,
 * and that one offered as the value to keep.
 * @returns {{values: {text: string, count: number}[], count: number, keep: string}[]}
 */
export function clusters(entries, method = 'fingerprint', { radius = 1 } = {}) {
  const texts = entries.filter((e) => e.text.trim() !== '');
  let groups;
  if (method === 'distance') {
    // Every pair is compared, so only so many values are; short values are left alone, as one letter changes them too much.
    const list = texts.slice(0, CLEANING_LIMITS.distance).map((e) => ({ entry: e, key: folded(e.text).trim() }));
    const parent = list.map((_, i) => i);
    const root = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].key.length < 4) continue;
      for (let j = i + 1; j < list.length; j += 1) {
        if (list[j].key.length < 4) continue;
        if (editDistance(list[i].key, list[j].key, radius) <= radius) parent[root(j)] = root(i);
      }
    }
    groups = new Map();
    list.forEach((item, i) => {
      const r = root(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(item.entry);
    });
  } else {
    const keyOf = method === 'ngram' ? ngramFingerprint : fingerprint;
    groups = new Map();
    for (const entry of texts) {
      const key = keyOf(entry.text);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
  }
  return [...groups.values()].filter((group) => group.length > 1).map((group) => {
    const values = group.map(({ text, count }) => ({ text, count })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
    return { values, count: values.reduce((n, v) => n + v.count, 0), keep: values[0].text };
  }).sort((a, b) => b.values.length - a.values.length || b.count - a.count);
}

/** Text with no spaces at its ends, single spaces inside, and no characters that print nothing. */
export function trimmed(text) {
  return String(text)
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[ \t\r\n]+/g, ' ')
    .trim();
}

/** The values a multi-valued text holds, at a separator, each trimmed and none empty. */
export function splitValues(text, separator) {
  if (!separator) return [String(text)];
  return String(text).split(separator).map((part) => part.trim()).filter(Boolean);
}
