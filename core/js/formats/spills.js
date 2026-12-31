/** Formulas that fill a block of cells: what the files keep of them, and how Grid hands them over. */

import { cellAt } from './cell-map.js';

/**
 * Empties the cells a block formula covers, so the formula fills them again; the size mark goes too.
 * @param {Object|Map<string, Object>} cells
 * @param {?string[]} spilled the places of the block formulas, when the reader noted them, so the rest is not walked
 */
export function clearSpilled(cells, spilled = null) {
  const isMap = cells instanceof Map;
  for (const at of spilled ?? (isMap ? [...cells.keys()] : Object.keys(cells))) {
    const cell = cellAt(cells, at);
    if (!cell?.a) continue;
    const [row, col] = at.split(',').map(Number);
    const [rows, cols] = cell.a;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (r === 0 && c === 0) continue;
        const place = `${row + r},${col + c}`;
        const covered = cellAt(cells, place);
        if (!covered || covered.f) continue;
        delete covered.v;
        if (Object.keys(covered).length === 0) { if (isMap) cells.delete(place); else delete cells[place]; }
      }
    }
    delete cell.a;
  }
  return cells;
}
