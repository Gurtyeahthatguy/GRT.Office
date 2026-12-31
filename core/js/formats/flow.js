/** What the readers of the XML word processors share: a text's runs gathered with their marks, and the named entities HTML knows. */

import { normaliseRuns } from '../editor/model.js';

/** The five entities XML itself knows. */
const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);
let decoder = null;

/** HTML's named entities, such as &nbsp; and &mdash;, written as their characters, so that XML without its DTD still parses. */
export function namedEntities(text) {
  return text.replace(/&([A-Za-z][A-Za-z0-9]{1,31});/g, (whole, name) => {
    if (XML_ENTITIES.has(name)) return whole;
    decoder ??= new DOMParser();
    const ch = decoder.parseFromString(`<!doctype html><p>${whole}`, 'text/html').body.textContent;
    if (!ch || ch === whole) return '';
    return ch.replace(/[&<]/g, (c) => (c === '&' ? '&amp;' : '&lt;'));
  });
}

/** A document type declaration without an internal subset is dropped: GRT never fetches a DTD. */
export const withoutDoctype = (text) => text.replace(/<!DOCTYPE[^[>]*>/i, '');

/**
 * The runs of an element's text.
 * @param {Element} element
 * @param {(el: Element, marks: Object) => (?{marks?: Object, runs?: Object[], skip?: boolean})} rule what each inner element is:
 *        new marks for its text, runs of its own, or nothing to read
 * @param {Object} marks
 */
export function inlineRuns(element, rule, marks = {}, depth = 0) {
  const out = [];
  if (depth > 60) return out;
  for (let node = element.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 3 || node.nodeType === 4) {
      // A no-break space is kept: only the spaces XML lays out with become one.
      const text = node.data.replace(/[ \t\r\n]+/g, ' ');
      if (text) out.push({ text, ...marks });
    } else if (node.nodeType === 1) {
      const answer = rule(node, marks) ?? { marks };
      if (answer.skip) continue;
      if (answer.runs) out.push(...answer.runs);
      else out.push(...inlineRuns(node, rule, answer.marks ?? marks, depth + 1));
    }
  }
  return out;
}

/** Runs tidied: spaces at the ends of a paragraph taken off, adjacent runs merged. */
export function tidyRuns(runs) {
  const list = runs.map((run) => ({ ...run }));
  while (list.length && list[0].text !== '\uFFFC' && !list[0].text.trim()) list.shift();
  while (list.length && list[list.length - 1].text !== '\uFFFC' && !list[list.length - 1].text.trim()) list.pop();
  if (list.length) {
    if (list[0].text !== '\uFFFC') list[0].text = list[0].text.replace(/^\s+/, '');
    const last = list[list.length - 1];
    if (last.text !== '\uFFFC') last.text = last.text.replace(/\s+$/, '');
  }
  return normaliseRuns(list);
}

export const paragraph = (runs, extra = {}) => ({ kind: 'paragraph', style: 'body', align: 'left', runs: tidyRuns(runs), ...extra });
export const heading = (level, runs) => {
  const shown = Math.max(1, Math.min(4, level));
  return { kind: 'heading', level: shown, style: `h${shown}`, align: 'left', runs: tidyRuns(runs) };
};

/**
 * A table block from rows of cells as HTML and CALS give them, each cell's runs and spans, a spanned place left out:
 * the cells are set on the grid, the places a span covers filled as the model wants them.
 */
export function tableBlock(rows) {
  const grid = [];
  rows.forEach((row, r) => {
    grid[r] ??= [];
    let c = 0;
    for (const cell of row.cells) {
      while (grid[r][c]) c += 1;
      if (c >= 64) break;
      const colspan = Math.max(1, Math.min(64 - c, Math.floor(cell.colspan ?? 1)));
      const rowspan = Math.max(1, Math.min(rows.length - r, Math.floor(cell.rowspan ?? 1)));
      grid[r][c] = { ...cell, runs: tidyRuns(cell.runs ?? []), ...(colspan > 1 ? { colspan } : {}), ...(rowspan > 1 ? { rowspan } : {}) };
      if (colspan === 1) delete grid[r][c].colspan;
      if (rowspan === 1) delete grid[r][c].rowspan;
      for (let dr = 0; dr < rowspan; dr += 1) {
        grid[r + dr] ??= [];
        for (let dc = 0; dc < colspan; dc += 1) if (dr || dc) grid[r + dr][c + dc] = { covered: true, runs: [{ text: '' }] };
      }
      c += colspan;
    }
  });
  const width = Math.max(1, ...grid.map((row) => row.length));
  return {
    kind: 'table', style: 'body', align: 'left', borders: 'all', widths: Array(width).fill(1),
    rows: grid.map((cells, r) => ({
      ...(rows[r]?.header ? { header: true } : {}),
      cells: Array.from({ length: width }, (_, c) => cells[c] ?? { runs: [{ text: '' }] }),
    })),
  };
}
