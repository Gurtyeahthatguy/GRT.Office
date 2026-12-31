/** Sparklines in XLSX, as Excel writes them: x14:sparklineGroups in the worksheet's extLst. */

import { kids, kid, tag } from '../xml.js';
import { parseCell, columnLetters } from './formulas.js';

const X14 = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main';
const XM = 'http://schemas.microsoft.com/office/excel/2006/main';
const EXT = '{05C60535-1F16-4fd2-B633-F4F36F0B64E0}';
const FLAGS = [['markers', 'markers'], ['high', 'high'], ['low', 'low'], ['first', 'first'], ['last', 'last'], ['negative', 'negative'],
  ['xAxis', 'displayXAxis'], ['hidden', 'displayHidden'], ['rightToLeft', 'rightToLeft']];
const COLOURS = [['series', 'colorSeries'], ['negative', 'colorNegative'], ['axis', 'colorAxis'], ['markers', 'colorMarkers'],
  ['first', 'colorFirst'], ['last', 'colorLast'], ['high', 'colorHigh'], ['low', 'colorLow']];
const quoted = (name) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

/** `Sheet1!$A$1:$E$1` or `'My data'!A1:E1` to a sheet name and a block. */
function readRef(text) {
  const match = /^(?:('(?:[^']|'')+'|[^!]+)!)?(\$?[A-Z]+\$?\d+)(?::(\$?[A-Z]+\$?\d+))?$/.exec(String(text ?? '').trim());
  if (!match) return null;
  const from = parseCell(match[2].replace(/\$/g, ''));
  const to = parseCell((match[3] ?? match[2]).replace(/\$/g, ''));
  if (!from || !to) return null;
  const sheet = match[1] ? match[1].replace(/^'|'$/g, '').replace(/''/g, "'") : null;
  return { sheet, area: { top: Math.min(from.row, to.row), left: Math.min(from.col, to.col), bottom: Math.max(from.row, to.row), right: Math.max(from.col, to.col) } };
}

/** A worksheet's sparkline groups. */
export function readXlsxSparklines(root, sheetName) {
  const out = [];
  for (const ext of kids(kid(root, root.namespaceURI, 'extLst'), root.namespaceURI, 'ext')) {
    for (const group of kids(kid(ext, X14, 'sparklineGroups'), X14, 'sparklineGroup')) {
      const a = (name) => group.getAttribute(name);
      const look = {
        type: a('type') ?? 'line',
        lineWidth: a('lineWeight') ? Number(a('lineWeight')) : 0.75,
        empty: a('displayEmptyCellsAs') ?? 'zero',
        minAxis: a('minAxisType') ?? 'individual',
        maxAxis: a('maxAxisType') ?? 'individual',
        colors: {},
      };
      for (const [field, name] of FLAGS) if (['1', 'true'].includes(a(name))) look[field] = true;
      if (a('manualMin') !== null) look.manualMin = Number(a('manualMin'));
      if (a('manualMax') !== null) look.manualMax = Number(a('manualMax'));
      for (const [field, name] of COLOURS) {
        const rgb = kid(group, X14, name)?.getAttribute('rgb');
        if (/^[0-9a-f]{8}$/i.test(rgb ?? '')) look.colors[field] = `#${rgb.slice(2).toLowerCase()}`;
      }
      const items = [];
      for (const line of kids(kid(group, X14, 'sparklines'), X14, 'sparkline')) {
        const data = readRef(kid(line, XM, 'f')?.textContent);
        const at = parseCell(String(kid(line, XM, 'sqref')?.textContent ?? '').trim().split(/\s+/)[0]);
        if (!data || !at) continue;
        const sheet = data.sheet && data.sheet !== sheetName ? data.sheet : null;
        items.push({ row: at.row, col: at.col, area: data.area, ...(sheet ? { sheet } : {}) });
      }
      if (items.length) out.push({ ...look, items });
    }
  }
  return out;
}

/** A sheet's sparkline groups as Excel writes them, inside an extLst, or null when it has none. */
export function xlsxSparklinesXml(sheetName, groups) {
  if (!groups?.length) return null;
  const corner = (row, col) => `$${columnLetters(col)}$${row + 1}`;
  return tag('extLst', {}, tag('ext', { uri: EXT, 'xmlns:x14': X14 }, tag('x14:sparklineGroups', { 'xmlns:xm': XM }, groups.map((group) => {
    const attrs = {
      type: group.type === 'line' ? null : group.type,
      lineWeight: group.lineWidth === 0.75 ? null : String(group.lineWidth),
      displayEmptyCellsAs: group.empty === 'zero' ? null : group.empty,
      minAxisType: group.minAxis === 'individual' ? null : group.minAxis,
      maxAxisType: group.maxAxis === 'individual' ? null : group.maxAxis,
      manualMin: group.minAxis === 'custom' ? String(group.manualMin ?? 0) : null,
      manualMax: group.maxAxis === 'custom' ? String(group.manualMax ?? 0) : null,
    };
    for (const [field, name] of FLAGS) if (group[field]) attrs[name] = '1';
    return tag('x14:sparklineGroup', attrs,
      COLOURS.map(([field, name]) => tag(`x14:${name}`, { rgb: `FF${group.colors[field].slice(1).toUpperCase()}` })),
      tag('x14:sparklines', {}, group.items.map((item) => {
        const single = item.area.top === item.area.bottom && item.area.left === item.area.right;
        const ref = `${quoted(item.sheet ?? sheetName)}!${corner(item.area.top, item.area.left)}${single ? '' : `:${corner(item.area.bottom, item.area.right)}`}`;
        return tag('x14:sparkline', {}, tag('xm:f', {}, ref), tag('xm:sqref', {}, `${columnLetters(item.col)}${item.row + 1}`));
      })));
  }))));
}
