/** Calc's Detective: arrows from the cells a formula reads, to the cells that read it, and back along an error. */

import { nodeId, parseNodeId } from './engine/graph.js';
import { isError } from './engine/values.js';
import { validate, validationAt } from './conditions.js';

/** What a cell reads directly: single cells and blocks, each on its sheet. */
function readsOf(engine, sheetId, row, col) {
  const held = engine.graph.precedents.get(nodeId(sheetId, row, col));
  if (!held) return [];
  return [
    ...[...held.cells].map((id) => ({ ...parseNodeId(id), area: null })),
    ...held.ranges.map((r) => ({ sheetId: r.sheetId, row: r.top, col: r.left, area: { top: r.top, left: r.left, bottom: r.bottom, right: r.right } })),
  ];
}

/**
 * The arrows of the traces asked for on one sheet, each from a cell or block to a cell; an arrow from another sheet has no start.
 * @param {import('./engine/recalc.js').Engine} engine
 * @param {string} sheetId
 * @param {{kind: 'precedents'|'dependents'|'error', row: number, col: number, levels: number}[]} traces
 */
export function traceArrows(engine, sheetId, traces) {
  const arrows = [];
  const seen = new Set();
  const add = (arrow) => {
    const key = JSON.stringify(arrow);
    if (seen.has(key)) return;
    seen.add(key);
    arrows.push(arrow);
  };
  for (const trace of traces) {
    if (trace.kind === 'precedents') {
      let level = [{ row: trace.row, col: trace.col }];
      for (let step = 0; step < trace.levels && level.length; step += 1) {
        const next = [];
        for (const to of level) {
          for (const read of readsOf(engine, sheetId, to.row, to.col)) {
            if (read.sheetId !== sheetId) add({ from: null, to: { row: to.row, col: to.col }, kind: 'external' });
            else {
              add({ from: { row: read.row, col: read.col }, area: read.area, to: { row: to.row, col: to.col }, kind: 'precedent' });
              if (!read.area) next.push(read);
            }
          }
        }
        level = next;
      }
    } else if (trace.kind === 'dependents') {
      let level = [{ row: trace.row, col: trace.col }];
      for (let step = 0; step < trace.levels && level.length; step += 1) {
        const next = [];
        for (const from of level) {
          for (const id of engine.graph.directDependentsOf(nodeId(sheetId, from.row, from.col))) {
            const to = parseNodeId(id);
            if (to.sheetId !== sheetId) add({ from: { row: from.row, col: from.col }, to: null, kind: 'external' });
            else {
              add({ from: { row: from.row, col: from.col }, to: { row: to.row, col: to.col }, kind: 'dependent' });
              next.push(to);
            }
          }
        }
        level = next;
      }
    } else if (trace.kind === 'error') {
      // Back from the cell along every read that is itself an error, to the cells the error starts in.
      const queue = [{ row: trace.row, col: trace.col }];
      const visited = new Set();
      while (queue.length && visited.size < 10_000) {
        const to = queue.shift();
        const key = `${to.row},${to.col}`;
        if (visited.has(key)) continue;
        visited.add(key);
        for (const read of readsOf(engine, sheetId, to.row, to.col)) {
          if (read.sheetId !== sheetId) continue;
          const cells = read.area ? cellsOf(read.area) : [read];
          const wrong = cells.filter((c) => isError(engine.valueAt(sheetId, c.row, c.col)));
          if (!wrong.length) continue;
          add({ from: { row: read.row, col: read.col }, area: read.area, to: { row: to.row, col: to.col }, kind: 'error' });
          queue.push(...wrong);
        }
      }
    }
  }
  return arrows;
}

/** The cells of a block, at most a hundred thousand, so a whole column stays cheap. */
function cellsOf(area) {
  const out = [];
  for (let row = area.top; row <= area.bottom && out.length < 100_000; row += 1) {
    for (let col = area.left; col <= area.right && out.length < 100_000; col += 1) out.push({ row, col });
  }
  return out;
}

/** The cells whose value their validation rule does not accept, as Calc circles them. */
export function invalidCells(sheet, engine) {
  const out = [];
  if (!sheet.validations?.length) return out;
  for (const at of sheet.cells.keys()) {
    const [row, col] = at.split(',').map(Number);
    const rule = validationAt(sheet, row, col);
    if (!rule) continue;
    const value = sheet.valueAt(row, col);
    if (value === null || value === undefined || value === '') continue;
    if (!validate(rule, value, row, col, sheet, engine).ok) out.push({ row, col });
  }
  return out;
}
