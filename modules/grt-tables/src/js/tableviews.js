/** Views of a table, as Baserow, NocoDB and Grist draw them: a board of cards by a column, a gallery, a calendar and a form to fill in. */

import { quoteIdent } from './schema.js';

export const VIEW_KINDS = [['kanban', 'Kanban board'], ['gallery', 'Gallery'], ['calendar', 'Calendar'], ['form', 'Form to fill in']];
export const SETTING = 'GRTTableViews';

// What is drawn at once, so a large table stays quick: more comes when asked.
export const DRAW = { groups: 50, perGroup: 50, gallery: 60, calendar: 3000, perDay: 3, cover: 1024 * 1024 };
// A view comes back from a file, which may come from outside.
const LIMITS = { views: 100, fields: 100, text: 2000, json: 60 * 1024 };

const text = (value, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');

/** A view as stored, every part checked against the table's columns when they are given. */
export function cleanTableView(stored, columns = null) {
  if (!stored || typeof stored !== 'object') return null;
  const kind = VIEW_KINDS.some(([id]) => id === stored.kind) ? stored.kind : null;
  const table = text(stored.table, 1000);
  if (!kind || !table) return null;
  const known = (name) => (columns ? columns.includes(name) : Boolean(name));
  const column = (value) => (known(text(value)) ? text(value) : '');
  const view = {
    table, kind,
    groupBy: column(stored.groupBy), titleColumn: column(stored.titleColumn), dateColumn: column(stored.dateColumn), cover: column(stored.cover),
    fields: (Array.isArray(stored.fields) ? stored.fields : []).map((f) => text(f)).filter(known).slice(0, LIMITS.fields),
    heading: text(stored.heading, LIMITS.text), note: text(stored.note, LIMITS.text),
  };
  return view;
}

/** What a view still needs before it can be drawn, or null when it has it. */
export function missing(view) {
  if (view.kind === 'kanban' && !view.groupBy) return 'A board needs the column its cards are grouped by';
  if (view.kind === 'calendar' && !view.dateColumn) return 'A calendar needs the column with the dates';
  return null;
}

const q = quoteIdent;
const shown = (view) => [...new Set([view.titleColumn, ...view.fields].filter(Boolean))];

/** The groups of a board, the largest first after the empty one, and how many cards each holds. */
export function groupsSql(view) {
  return `SELECT ${q(view.groupBy)} AS "__group", COUNT(*) AS "__count" FROM ${q(view.table)} GROUP BY 1 ORDER BY ("__group" IS NULL) DESC, "__group" LIMIT ${DRAW.groups + 1}`;
}

/** The cards of a board: the first of each group, as many as each group shows now, by the order the rows were added. */
export function cardsSql(view, groups) {
  const columns = shown(view).map(q);
  const params = [];
  const cases = groups.map((g) => {
    const limit = Math.max(1, Math.min(10_000, Number(g.limit) || DRAW.perGroup));
    if (g.value === null) return `WHEN "__group" IS NULL THEN ${limit}`;
    params.push(g.value);
    return `WHEN "__group" = ?${params.length} THEN ${limit}`;
  }).join(' ');
  return {
    sql: `SELECT "__rowid", "__group"${columns.length ? `, ${columns.join(', ')}` : ''} FROM (SELECT rowid AS "__rowid", ${q(view.groupBy)} AS "__group"${columns.length ? `, ${columns.join(', ')}` : ''}, ROW_NUMBER() OVER (PARTITION BY ${q(view.groupBy)} ORDER BY rowid) AS "__n" FROM ${q(view.table)}) WHERE "__n" <= CASE ${cases || 'WHEN 0 THEN 0'} ELSE 0 END ORDER BY "__group", "__n"`,
    params,
  };
}

/** A page of a gallery. */
export function gallerySql(view, offset = 0) {
  const columns = shown(view).map(q);
  return { sql: `SELECT rowid AS "__rowid"${columns.length ? `, ${columns.join(', ')}` : ''} FROM ${q(view.table)} ORDER BY rowid LIMIT ${DRAW.gallery} OFFSET ?`, params: [Math.max(0, Number(offset) || 0)] };
}

/** One cover of a gallery, as hex, read only when it is small enough to show. */
export function coverSql(view) {
  return `SELECT hex(${q(view.cover)}) FROM ${q(view.table)} WHERE rowid = ? AND typeof(${q(view.cover)}) = 'blob' AND length(${q(view.cover)}) <= ${DRAW.cover}`;
}

/** The kind of picture some bytes are, from their first bytes; null for anything else, SVG among them, as it can hold scripts. */
export function pictureType(bytes) {
  const b = bytes;
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

export const bytesOfHex = (hex) => {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
};

/** A row's number as the page holds it: a number, its digits when a window would round it, null when it has none. */
export const rowNumber = (held) => (/^-?\d+$/.test(held ?? '') ? (Number.isSafeInteger(Number(held)) ? Number(held) : held) : null);

// The calendar: dates kept as ISO text, as GRT and SQLite write them.

const pad = (n) => String(n).padStart(2, '0');
export const isoDay = (date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

/** The weeks of a month as days from Monday, with the days of the months beside it to fill them. */
export function monthGrid(year, month) {
  const first = new Date(Date.UTC(year, month, 1));
  const start = new Date(first);
  start.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  const weeks = [];
  const day = new Date(start);
  do {
    const week = [];
    for (let i = 0; i < 7; i += 1) {
      week.push({ iso: isoDay(day), day: day.getUTCDate(), inMonth: day.getUTCMonth() === month });
      day.setUTCDate(day.getUTCDate() + 1);
    }
    weeks.push(week);
  } while (day.getUTCMonth() === month);
  return weeks;
}

/** The rows of a calendar between two days, the first included and the last not. */
export function calendarSql(view, from, to) {
  const columns = shown(view).filter((c) => c !== view.dateColumn).map(q);
  return {
    sql: `SELECT rowid AS "__rowid", ${q(view.dateColumn)} AS "__date"${columns.length ? `, ${columns.join(', ')}` : ''} FROM ${q(view.table)} WHERE ${q(view.dateColumn)} >= ? AND ${q(view.dateColumn)} < ? ORDER BY ${q(view.dateColumn)}, rowid LIMIT ${DRAW.calendar + 1}`,
    params: [from, to],
  };
}

/** The rows a calendar cannot place: a date that is not written year first. */
export function undatedSql(view) {
  return `SELECT COUNT(*) FROM ${q(view.table)} WHERE ${q(view.dateColumn)} IS NOT NULL AND NOT (CAST(${q(view.dateColumn)} AS TEXT) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*')`;
}

/** A date moved by some days, the time after it kept. */
export function movedDate(value, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(.*)$/s.exec(String(value ?? ''));
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  date.setUTCDate(date.getUTCDate() + days);
  return `${isoDay(date)}${m[4]}`;
}

/** A date put on another day, the time after it kept. */
export function onDay(value, iso) {
  const m = /^\d{4}-\d{2}-\d{2}(.*)$/s.exec(String(value ?? ''));
  return `${iso}${m ? m[1] : ''}`;
}

// In a .odb: one setting of the data source, a value for each view, which LibreOffice keeps and does not read.

/** The views as the values of the GRTTableViews setting, one JSON text each, as a reader takes up to 100 values of 64 KB. */
export function viewsSetting(views) {
  const values = views.slice(0, LIMITS.views).map(({ name, ...body }) => JSON.stringify({ name, ...body })).filter((v) => v.length <= LIMITS.json);
  return { name: SETTING, type: 'string', list: true, values };
}

/** The views read back from a .odb's settings, those out of shape left out. */
export function viewsFromSettings(settings) {
  const found = (settings ?? []).find((s) => s.name === SETTING);
  const out = [];
  for (const value of (Array.isArray(found?.values) ? found.values : []).slice(0, LIMITS.views)) {
    if (typeof value !== 'string' || value.length > LIMITS.json) continue;
    let entry;
    try {
      entry = JSON.parse(value);
    } catch {
      continue;
    }
    const name = text(entry?.name, 128).trim();
    const view = cleanTableView(entry);
    if (name && view && !out.some((v) => v.name === name)) out.push({ name, ...view });
  }
  return out;
}
