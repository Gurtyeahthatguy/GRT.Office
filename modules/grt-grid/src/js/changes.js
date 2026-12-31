/**
 * Edit › Track Changes: what was changed in the cells and in the rows and columns, kept to be accepted or rejected.
 * A change keeps no name and no date, as in Paper; a comment is kept when one is written.
 */

/** A line's place after lines were put in or taken out, or null when it went; as model.js has it, without importing it back. */
function shiftIndex(at, change) {
  if (change.count > 0) return at < change.at ? at : at + change.count;
  const removed = -change.count;
  if (at < change.at) return at;
  return at < change.at + removed ? null : at - removed;
}

export const CHANGE_LIMITS = { changes: 20_000, deleted: 200_000, comment: 2000 };

/** What a cell holds as typed: its formula, its value, or null when empty. */
export function inputOf(cell) {
  if (!cell) return null;
  if (typeof cell.f === 'string') return { f: cell.f };
  if (['string', 'number', 'boolean'].includes(typeof cell.v) && cell.v !== '') return { v: cell.v };
  return null;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const cleanInput = (x) => (x && typeof x.f === 'string' ? { f: x.f } : x && ['string', 'number', 'boolean'].includes(typeof x.v) ? { v: x.v } : null);
const whole = (n) => Number.isInteger(n) && n >= 0;

/** The tracking of a document made safe: whether it records, its lock, and the changes waiting. */
export function cleanChanges(raw) {
  const items = [];
  let deleted = 0;
  let next = 1;
  for (const item of Array.isArray(raw?.items) ? raw.items.slice(0, CHANGE_LIMITS.changes) : []) {
    if (!item || typeof item.sheet !== 'string') continue;
    const comment = typeof item.comment === 'string' && item.comment ? { comment: item.comment.slice(0, CHANGE_LIMITS.comment) } : {};
    const id = Number.isInteger(item.id) && item.id > 0 ? item.id : next;
    next = Math.max(next, id + 1);
    if (item.type === 'content' && whole(item.row) && whole(item.col)) {
      items.push({ id, type: 'content', sheet: item.sheet, row: item.row, col: item.col, before: cleanInput(item.before), ...comment });
    } else if (['insert', 'delete'].includes(item.type) && ['row', 'col'].includes(item.axis) && whole(item.at) && Number.isInteger(item.count) && item.count > 0) {
      const cells = {};
      if (item.type === 'delete') {
        for (const [at, input] of Object.entries(item.cells ?? {})) {
          if (deleted >= CHANGE_LIMITS.deleted || !/^\d+,\d+$/.test(at)) continue;
          const kept = cleanInput(input);
          if (kept) { cells[at] = kept; deleted += 1; }
        }
      }
      items.push({ id, type: item.type, sheet: item.sheet, axis: item.axis, at: item.at, count: Math.min(item.count, 1_048_576), ...(item.type === 'delete' ? { cells } : {}), ...comment });
    }
  }
  return {
    record: raw?.record === true,
    show: raw?.show !== false,
    lock: raw?.lock && typeof raw.lock === 'object' ? structuredClone(raw.lock) : null,
    items,
  };
}

/** The cells whose input differs between two snapshots of the sheets, each with what it held before. */
export function contentChanges(beforeSheets, afterSheets) {
  const out = [];
  for (const after of afterSheets) {
    const before = beforeSheets.find((s) => s.id === after.id);
    if (!before) continue;
    for (const at of new Set([...Object.keys(before.cells ?? {}), ...Object.keys(after.cells ?? {})])) {
      const a = inputOf(before.cells?.[at]);
      const b = inputOf(after.cells?.[at]);
      if (same(a, b)) continue;
      const [row, col] = at.split(',').map(Number);
      out.push({ sheet: after.id, row, col, before: a });
    }
  }
  return out;
}

/** The changes after rows or columns of a sheet were put in or taken out: their places move, those inside what went go. */
export function shiftChanges(items, sheet, change) {
  return items.map((item) => {
    if (item.sheet !== sheet) return item;
    if (item.type === 'content') {
      const key = change.axis === 'row' ? 'row' : 'col';
      const moved = shiftIndex(item[key], change);
      return moved === null ? null : { ...item, [key]: moved };
    }
    if (item.axis !== change.axis) return item;
    const moved = shiftIndex(item.at, change);
    return moved === null ? null : { ...item, at: moved };
  }).filter(Boolean);
}

/** A cell's pending change on a sheet, if it has one. */
export function changeAt(changes, sheet, row, col) {
  return changes.items.find((c) => c.type === 'content' && c.sheet === sheet && c.row === row && c.col === col) ?? null;
}

/** A change in words, for the Manage dialog and the tip on a changed cell. */
export function describeChange(item, sheetName, place, now) {
  const text = (x) => (x === null ? '(empty)' : x.f ?? String(x.v));
  if (item.type === 'content') return `${sheetName}!${place}: ${text(item.before)} → ${now === undefined ? '' : text(now)}`;
  const what = item.axis === 'row' ? (item.count === 1 ? 'row' : 'rows') : (item.count === 1 ? 'column' : 'columns');
  return `${sheetName}: ${item.count} ${what} ${item.type === 'insert' ? 'inserted' : 'deleted'} at ${place}`;
}

/** Where a deleted cell goes back: its line counted from the first line taken out. */
export function deletedPlace(item, at) {
  const [a, b] = at.split(',').map(Number);
  return item.axis === 'row' ? { row: item.at + a, col: b } : { row: a, col: item.at + b };
}
