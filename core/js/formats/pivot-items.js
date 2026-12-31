/** The items of a pivot table's fields, read from its source in a document's sheets, for the filters files keep as hidden items. */

const MAX_RECORDS = 200000;
const MAX_ITEMS = 5000;

const column = (letters) => [...letters.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** A block `A1:E6` as numbers. */
export function areaOf(ref) {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i.exec(String(ref ?? '').trim());
  if (!m) return null;
  const a = { col: column(m[1]), row: Number(m[2]) - 1 };
  const b = m[3] ? { col: column(m[3]), row: Number(m[4]) - 1 } : a;
  return { top: Math.min(a.row, b.row), left: Math.min(a.col, b.col), bottom: Math.max(a.row, b.row), right: Math.max(a.col, b.col) };
}

/** The sheet and block of a source as Grid writes it: `'My Sheet'!$A$1:$D$20`. */
export function parseSource(ref) {
  const m = /^(?:'((?:[^']|'')+)'|([^!]+))!(.+)$/.exec(ref ?? '');
  return m ? { sheet: (m[1] ?? m[2]).replace(/''/g, "'"), area: areaOf(m[3]) } : null;
}

/** The values of a block of a sheet in Grid's JSON, row by row. */
export function block(sheet, area) {
  const out = [];
  for (let r = area.top; r <= area.bottom && out.length < MAX_RECORDS; r += 1) {
    const row = [];
    for (let c = area.left; c <= area.right; c += 1) row.push(sheet.cells?.[`${r},${c}`]?.v ?? null);
    out.push(row);
  }
  return out;
}

let namer = null;

/** The program's own number formatting, for the names LibreOffice gives items: a date by its format, a number in general form. */
export function setItemNamer(format) {
  namer = typeof format === 'function' ? format : null;
}

/** How Grid names an item of a field: its text, a number in general form, or (empty). */
export function itemText(value) {
  if (value === null || value === undefined || value === '') return '(empty)';
  return typeof value === 'number' && namer ? String(namer(value, null)) : String(value);
}

/** How LibreOffice names an item: a number as its cell shows it. */
export function itemName(value, pattern) {
  return typeof value === 'number' && pattern && namer ? String(namer(value, pattern)) : itemText(value);
}

/** Whether a pivot table's filter keeps a value: one of its items, or a date in a timeline's span. */
export function keeps(filter, value) {
  if (filter.range) return typeof value === 'number' && value >= filter.range.from && value < filter.range.to;
  if (!filter.values?.length) return true;
  const text = itemText(value);
  return filter.values.some((v) => v === text || (typeof value === 'number' && v !== '' && Number(v) === value));
}

/**
 * The distinct values a field of a pivot table's source holds, in the order they first come, each with its cell's number format;
 * null when the source is not there.
 * @returns {?{value: *, pattern: ?string}[]}
 */
export function fieldValues(sheets, pivot, field, formatOf = () => null) {
  const source = parseSource(pivot.source);
  const from = source?.area && (sheets ?? []).find((s) => s.name === source.sheet);
  if (!from) return null;
  const { area } = source;
  let col = -1;
  for (let c = area.left; c <= area.right && col === -1; c += 1) {
    const head = from.cells?.[`${area.top},${c}`]?.v;
    if (head !== null && head !== undefined && String(head).toLowerCase() === String(field).toLowerCase()) col = c;
  }
  if (col === -1) return null;
  const seen = new Map();
  for (let r = area.top + 1; r <= area.bottom && r - area.top <= MAX_RECORDS && seen.size < MAX_ITEMS; r += 1) {
    const cell = from.cells?.[`${r},${col}`];
    const value = cell?.v ?? null;
    const key = JSON.stringify(value);
    if (!seen.has(key)) seen.set(key, { value, pattern: cell?.s !== undefined && cell?.s !== null ? formatOf(cell.s) ?? null : null });
  }
  return [...seen.values()];
}
