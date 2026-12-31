/** Edit › Track Changes in OpenDocument, as LibreOffice keeps them: table:tracked-changes before the sheets, with no names and no dates. */

import { NS, kids, kid, attr, tag } from '../xml.js';
import { fromOpenFormula, toOpenFormula } from './formulas.js';

const NO_DATE = '1970-01-01T00:00:00';
const info = (comment) => tag('office:change-info', {}, tag('dc:date', {}, NO_DATE), comment ? comment.split('\n').map((line) => tag('text:p', {}, line)) : null);

/** A cell as a change keeps it: its value or formula, or empty. */
function trackCell(input) {
  if (!input) return tag('table:change-track-table-cell');
  if (input.f !== undefined) return tag('table:change-track-table-cell', { 'table:formula': toOpenFormula(input.f) });
  if (typeof input.v === 'number') return tag('table:change-track-table-cell', { 'office:value-type': 'float', 'office:value': String(input.v) }, tag('text:p', {}, String(input.v)));
  if (typeof input.v === 'boolean') return tag('table:change-track-table-cell', { 'office:value-type': 'boolean', 'office:boolean-value': String(input.v) }, tag('text:p', {}, input.v ? 'TRUE' : 'FALSE'));
  return tag('table:change-track-table-cell', { 'office:value-type': 'string' }, tag('text:p', {}, String(input.v)));
}

function readTrackCell(cell, losses) {
  if (!cell) return null;
  const formula = attr(cell, NS.table, 'formula');
  if (formula) {
    const { formula: f, problems } = fromOpenFormula(formula);
    for (const p of problems) losses?.add(p);
    return f ? { f } : null;
  }
  const type = attr(cell, NS.office, 'value-type');
  if (!type) return null;
  if (['float', 'percentage', 'currency'].includes(type)) return { v: Number(attr(cell, NS.office, 'value')) };
  if (type === 'boolean') return { v: attr(cell, NS.office, 'boolean-value') === 'true' };
  const text = kids(cell, NS.text, 'p').map((p) => p.textContent).join('\n');
  return text === '' ? null : { v: text };
}

/**
 * The tracked changes of a document, or null when it has none; `protection` gives the lock's attributes.
 * @param {(id: string) => number} placeOf a sheet's place by its id
 */
export function writeOdsChanges(changes, placeOf, protection) {
  if (!changes || (!changes.record && !changes.items?.length && !changes.lock)) return null;
  const lock = protection(changes.lock);
  delete lock['table:protected'];
  return tag('table:tracked-changes', { 'table:track-changes': changes.record ? 'true' : 'false', ...lock }, (changes.items ?? []).map((c) => {
    const table = String(Math.max(0, placeOf(c.sheet)));
    const id = `ct${c.id}`;
    if (c.type === 'content') {
      return tag('table:cell-content-change', { 'table:id': id },
        tag('table:cell-address', { 'table:column': String(c.col), 'table:row': String(c.row), 'table:table': table }),
        info(c.comment), tag('table:previous', {}, trackCell(c.before)));
    }
    const type = c.axis === 'row' ? 'row' : 'column';
    if (c.type === 'insert') {
      return tag('table:insertion', { 'table:id': id, 'table:type': type, 'table:position': String(c.at), 'table:count': c.count > 1 ? String(c.count) : null, 'table:table': table }, info(c.comment));
    }
    // ODF takes out one line a deletion; more lines are as many deletions, as LibreOffice writes them.
    return Array.from({ length: c.count }, (_, k) => tag('table:deletion', { 'table:id': k ? `${id}x${k}` : id, 'table:type': type, 'table:position': String(c.at), 'table:table': table }, info(k ? '' : c.comment),
      tag('table:deletions', {}, Object.entries(c.cells ?? {}).filter(([at]) => Number(at.split(',')[c.axis === 'row' ? 0 : 1]) === k).map(([at, input]) => {
        const [a, b] = at.split(',').map(Number);
        const row = c.axis === 'row' ? c.at + a : a;
        const col = c.axis === 'row' ? b : c.at + b;
        return tag('table:cell-content-deletion', {}, tag('table:cell-address', { 'table:column': String(col), 'table:row': String(row), 'table:table': table }), trackCell(input));
      }))));
  }));
}

/** The tracked changes a file holds, its sheets named by place as `#0`; names and dates are left behind. */
export function readOdsChanges(body, lockOf, losses) {
  const holder = kid(body, NS.table, 'tracked-changes');
  if (!holder) return null;
  const items = [];
  let next = 1;
  const comment = (node) => kids(kid(node, NS.office, 'change-info'), NS.text, 'p').map((p) => p.textContent).join('\n');
  const number = (node, name) => Number(attr(node, NS.table, name) ?? 0);
  for (const node of holder.children) {
    if (attr(node, NS.table, 'acceptance-state') && attr(node, NS.table, 'acceptance-state') !== 'pending') continue;
    const note = comment(node);
    const extra = note ? { comment: note } : {};
    if (node.localName === 'cell-content-change') {
      const address = kid(node, NS.table, 'cell-address');
      if (!address) continue;
      const before = readTrackCell(kid(kid(node, NS.table, 'previous'), NS.table, 'change-track-table-cell'), losses);
      items.push({ id: next++, type: 'content', sheet: `#${number(address, 'table')}`, row: number(address, 'row'), col: number(address, 'column'), before, ...extra });
    } else if (node.localName === 'insertion' && ['row', 'column'].includes(attr(node, NS.table, 'type'))) {
      items.push({ id: next++, type: 'insert', sheet: `#${number(node, 'table')}`, axis: attr(node, NS.table, 'type') === 'row' ? 'row' : 'col', at: number(node, 'position'), count: Math.max(1, number(node, 'count') || 1), ...extra });
    } else if (node.localName === 'deletion' && ['row', 'column'].includes(attr(node, NS.table, 'type'))) {
      const axis = attr(node, NS.table, 'type') === 'row' ? 'row' : 'col';
      const at = number(node, 'position');
      const sheet = `#${number(node, 'table')}`;
      const cells = {};
      for (const gone of kids(kid(node, NS.table, 'deletions'), NS.table, 'cell-content-deletion')) {
        const address = kid(gone, NS.table, 'cell-address');
        const input = readTrackCell(kid(gone, NS.table, 'change-track-table-cell'), losses);
        if (!address || !input) continue;
        const row = number(address, 'row');
        const col = number(address, 'column');
        cells[axis === 'row' ? `${row - at},${col}` : `${row},${col - at}`] = input;
      }
      // Lines taken out one after the other at one place are one deletion of them all.
      const last = items[items.length - 1];
      if (last?.type === 'delete' && last.sheet === sheet && last.axis === axis && last.at === at) {
        for (const [k, input] of Object.entries(cells)) {
          const [a, b] = k.split(',').map(Number);
          last.cells[axis === 'row' ? `${a + last.count},${b}` : `${a},${b + last.count}`] = input;
        }
        last.count += 1;
      } else items.push({ id: next++, type: 'delete', sheet, axis, at, count: 1, cells, ...extra });
    } else if (['movement', 'deletion', 'insertion'].includes(node.localName)) {
      losses?.add('Recorded changes that move cells or add sheets, left out');
    }
  }
  const lock = lockOf(holder);
  return { record: attr(holder, NS.table, 'track-changes') !== 'false', items, ...(lock.odf ? { lock } : {}) };
}
