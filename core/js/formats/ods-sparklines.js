/** Sparklines in OpenDocument, as LibreOffice writes them: calcext:sparkline-groups at the end of a table. */

import { NS, kids, kid, attr, tag } from '../xml.js';
import { odfArea, columnLetters } from './sheet-print.js';

const FLAGS = [['markers', 'markers'], ['high', 'high'], ['low', 'low'], ['first', 'first'], ['last', 'last'], ['negative', 'negative'],
  ['xAxis', 'display-x-axis'], ['hidden', 'display-hidden'], ['rightToLeft', 'right-to-left']];
const COLOURS = ['series', 'negative', 'axis', 'markers', 'first', 'last', 'high', 'low'];
const EMPTY = { gap: 'gap', zero: 'zero', span: 'span' };
const quoted = (name) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

/**
 * A table's sparkline groups, read with the address reader of the caller.
 * @param {(text: string) => {sheet: string, area: object} | null} readAddress
 */
export function readOdsSparklines(table, sheetName, readAddress) {
  const holder = kid(table, NS.calcext, 'sparkline-groups');
  const out = [];
  for (const group of kids(holder, NS.calcext, 'sparkline-group')) {
    const a = (name) => attr(group, NS.calcext, name);
    const width = parseFloat(a('line-width') ?? '');
    const look = {
      type: a('type') ?? 'line',
      lineWidth: Number.isFinite(width) ? width : 0.75,
      empty: EMPTY[a('display-empty-cells-as')] ?? 'gap',
      minAxis: a('min-axis-type') ?? 'individual',
      maxAxis: a('max-axis-type') ?? 'individual',
      colors: Object.fromEntries(COLOURS.map((c) => [c, a(`color-${c}`)])),
    };
    for (const [field, name] of FLAGS) if (a(name) === 'true') look[field] = true;
    if (a('manual-min') !== null) look.manualMin = Number(a('manual-min'));
    if (a('manual-max') !== null) look.manualMax = Number(a('manual-max'));
    const items = [];
    for (const line of kids(kid(group, NS.calcext, 'sparklines'), NS.calcext, 'sparkline')) {
      const at = readAddress(attr(line, NS.calcext, 'cell-address') ?? '');
      const data = readAddress(attr(line, NS.calcext, 'data-range') ?? '');
      if (!at || !data || at.sheet !== sheetName) continue;
      items.push({ row: at.area.top, col: at.area.left, area: data.area, ...(data.sheet !== sheetName ? { sheet: data.sheet } : {}) });
    }
    if (items.length) out.push({ ...look, items });
  }
  return out;
}

/** A sheet's sparkline groups as LibreOffice writes them, or null when it has none. */
export function writeOdsSparklines(sheetName, groups) {
  if (!groups?.length) return null;
  return tag('calcext:sparkline-groups', {}, groups.map((group, i) => {
    const attrs = {
      'calcext:id': `{00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}}`,
      'calcext:type': group.type,
      'calcext:line-width': `${group.lineWidth}pt`,
      'calcext:display-empty-cells-as': group.empty,
    };
    for (const [field, name] of FLAGS) if (group[field]) attrs[`calcext:${name}`] = 'true';
    attrs['calcext:min-axis-type'] = group.minAxis;
    attrs['calcext:max-axis-type'] = group.maxAxis;
    if (group.minAxis === 'custom') attrs['calcext:manual-min'] = String(group.manualMin ?? 0);
    if (group.maxAxis === 'custom') attrs['calcext:manual-max'] = String(group.manualMax ?? 0);
    for (const c of COLOURS) attrs[`calcext:color-${c}`] = group.colors[c];
    return tag('calcext:sparkline-group', attrs, tag('calcext:sparklines', {}, group.items.map((item) => tag('calcext:sparkline', {
      'calcext:cell-address': `${quoted(sheetName)}.${columnLetters(item.col)}${item.row + 1}`,
      'calcext:data-range': odfArea(item.sheet ?? sheetName, item.area),
    }))));
  }));
}
