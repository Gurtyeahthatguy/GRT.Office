/** Edits a text refuses: changes to protected table cells, and, while Tools › Protect Document says so, taking away fields or bookmarks. */

import { itemsOf } from './model.js';

/** The objects of a list of blocks, every run of every item and cell. */
function objects(blocks) {
  const out = [];
  const runs = (list) => { for (const run of list ?? []) if (run.object) out.push(run.object); };
  for (const block of blocks ?? []) {
    runs(block.runs);
    for (const item of itemsOf(block) ?? []) runs(item.runs);
    runs(block.caption);
  }
  return out;
}

const FIELD_TYPES = new Set(['field', 'ref', 'seq', 'cite', 'merge', 'index']);

/** How many of each field there are, by what it is. */
function fieldCounts(blocks) {
  const counts = new Map();
  for (const o of objects(blocks)) {
    if (!FIELD_TYPES.has(o.type)) continue;
    const key = JSON.stringify(o);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** The protected cells of each table, in reading order, by their text. */
function protectedCells(blocks) {
  const out = new Map();
  for (const block of blocks ?? []) {
    if (block.kind !== 'table') continue;
    const cells = [];
    block.rows.forEach((row, r) => row.cells.forEach((cell, c) => { if (cell.protect) cells.push({ r, c, runs: JSON.stringify(cell.runs) }); }));
    if (cells.length) out.set(block.id, { block, cells });
  }
  return out;
}

/**
 * Why an edit may not stand, or null when it may.
 * @param {{blocks: Object[], protection?: Object}} before the document as it was
 * @param {{blocks: Object[], protection?: Object}} after the document as the edit left it
 */
export function protectionRefusal(before, after) {
  const was = protectedCells(before.blocks);
  if (was.size) {
    const byId = new Map((after.blocks ?? []).map((b) => [b.id, b]));
    for (const [id, { block, cells }] of was) {
      const now = byId.get(id);
      if (!now) return 'The table has protected cells: Table › Unprotect Cells first';
      const sameShape = now.rows.length === block.rows.length && now.rows[0]?.cells.length === block.rows[0]?.cells.length;
      for (const { r, c, runs } of cells) {
        const cell = sameShape ? now.rows[r]?.cells[c] : null;
        if (sameShape && cell && JSON.stringify(cell.runs) === runs) continue;
        if (!sameShape) {
          // Rows or columns put in or taken out: each protected cell must still be there, protected and as it was.
          const left = protectedCells([now]).get(id)?.cells.map((x) => x.runs) ?? [];
          if (left.length === cells.length && left.every((x, i) => x === cells[i].runs)) break;
        }
        return 'The cell is protected: Table › Unprotect Cells lets it change';
      }
    }
  }
  const guard = after.protection ?? before.protection;
  if (guard?.fields && before.protection?.fields) {
    const now = fieldCounts(after.blocks);
    for (const [key, count] of fieldCounts(before.blocks)) {
      if ((now.get(key) ?? 0) < count) return 'Fields are protected: Tools › Protect Document › Protect Fields lets them go';
    }
  }
  if (guard?.bookmarks && before.protection?.bookmarks) {
    const names = new Set(objects(after.blocks).filter((o) => o.type === 'bookmark').map((o) => o.name));
    if (objects(before.blocks).some((o) => o.type === 'bookmark' && !names.has(o.name))) return 'Bookmarks are protected: Tools › Protect Document › Protect Bookmarks lets them go';
  }
  return null;
}
