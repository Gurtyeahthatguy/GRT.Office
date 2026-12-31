/** Data › Consolidate: several ranges brought into one, by position or by their labels, as values or as formulas. */

import { columnName } from './references.js';

export const CONSOLIDATE_FUNCTIONS = {
  sum: ['Sum', 'SUM'], count: ['Count', 'COUNTA'], average: ['Average', 'AVERAGE'], max: ['Max', 'MAX'], min: ['Min', 'MIN'],
  product: ['Product', 'PRODUCT'], countNumbers: ['Count (numbers only)', 'COUNT'], stdev: ['StDev (sample)', 'STDEV'],
  stdevp: ['StDevP (population)', 'STDEVP'], var: ['Var (sample)', 'VAR'], varp: ['VarP (population)', 'VARP'],
};

/** The function over a list of cell values, as the sheet function would work it out. */
export function aggregate(fn, values) {
  const present = values.filter((v) => v !== null && v !== undefined && v !== '');
  const numbers = present.filter((v) => typeof v === 'number');
  const mean = numbers.reduce((a, b) => a + b, 0) / numbers.length;
  const squares = numbers.reduce((a, b) => a + (b - mean) ** 2, 0);
  switch (fn) {
    case 'count': return present.length;
    case 'countNumbers': return numbers.length;
    case 'sum': return numbers.reduce((a, b) => a + b, 0);
    case 'product': return numbers.length ? numbers.reduce((a, b) => a * b, 1) : 0;
    case 'average': return numbers.length ? mean : '#DIV/0!';
    case 'max': return numbers.length ? Math.max(...numbers) : 0;
    case 'min': return numbers.length ? Math.min(...numbers) : 0;
    case 'stdev': return numbers.length > 1 ? Math.sqrt(squares / (numbers.length - 1)) : '#DIV/0!';
    case 'stdevp': return numbers.length ? Math.sqrt(squares / numbers.length) : '#DIV/0!';
    case 'var': return numbers.length > 1 ? squares / (numbers.length - 1) : '#DIV/0!';
    case 'varp': return numbers.length ? squares / numbers.length : '#DIV/0!';
    default: throw new Error(`There is no function called ${fn}`);
  }
}

const label = (v) => String(v ?? '').trim().toLowerCase();

/**
 * The consolidated table, as rows of cell inputs from its top left.
 * @param {{sources: Array<{sheet: object, area: object}>, fn: string, rowLabels?: boolean, colLabels?: boolean, link?: boolean, here?: string}} options
 */
export function consolidate({ sources, fn = 'sum', rowLabels = false, colLabels = false, link = false, here = null }) {
  if (!sources.length) throw new Error('Consolidate needs at least one source range');
  if (!CONSOLIDATE_FUNCTIONS[fn]) throw new Error(`There is no function called ${fn}`);
  const refOf = (sheet, row, col) => {
    const cell = `$${columnName(col)}$${row + 1}`;
    if (!sheet.name || sheet.name === here) return cell;
    if (sheet.name.includes("'")) throw new Error('A sheet whose name has an apostrophe cannot be referred to');
    return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(sheet.name) ? `${sheet.name}!${cell}` : `'${sheet.name}'!${cell}`;
  };
  // Each source's cells, with the row and column keys they are consolidated by.
  const rowKeys = [];
  const colKeys = [];
  const remember = (list, key, text) => { if (!list.some((k) => k.key === key)) list.push({ key, text }); };
  const cells = [];
  for (const { sheet, area } of sources) {
    const firstRow = area.top + (colLabels ? 1 : 0);
    const firstCol = area.left + (rowLabels ? 1 : 0);
    for (let r = firstRow; r <= area.bottom; r += 1) {
      const rowKey = rowLabels ? label(sheet.valueAt(r, area.left)) : String(r - firstRow);
      if (rowLabels && !rowKey) continue;
      remember(rowKeys, rowKey, rowLabels ? sheet.valueAt(r, area.left) : null);
      for (let c = firstCol; c <= area.right; c += 1) {
        const colKey = colLabels ? label(sheet.valueAt(area.top, c)) : String(c - firstCol);
        if (colLabels && !colKey) continue;
        remember(colKeys, colKey, colLabels ? sheet.valueAt(area.top, c) : null);
        cells.push({ rowKey, colKey, sheet, row: r, col: c });
      }
    }
  }
  if (!rowLabels) rowKeys.sort((a, b) => Number(a.key) - Number(b.key));
  if (!colLabels) colKeys.sort((a, b) => Number(a.key) - Number(b.key));
  const [, sheetFn] = CONSOLIDATE_FUNCTIONS[fn];
  const value = (rowKey, colKey) => {
    const found = cells.filter((x) => x.rowKey === rowKey && x.colKey === colKey);
    if (!found.length) return null;
    if (link) return `=${sheetFn}(${found.map((x) => refOf(x.sheet, x.row, x.col)).join(',')})`;
    return aggregate(fn, found.map((x) => x.sheet.valueAt(x.row, x.col)));
  };
  const table = rowKeys.map((r) => [...(rowLabels ? [r.text] : []), ...colKeys.map((c) => value(r.key, c.key))]);
  return colLabels ? [[...(rowLabels ? [null] : []), ...colKeys.map((c) => c.text)], ...table] : table;
}
