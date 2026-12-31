/** Insert › Sparkline and Format › Sparklines › Edit Sparkline Group, as one dialog. */

import { showPanel, readFields, escapeHtml } from './core/panel.js';
import { formatArea } from './printing.js';
import { parsePlace } from './database-dialogs.js';
import { cleanSparklineLook, SPARKLINE_COLORS } from './sparklines.js';

const option = (value, label, chosen) => `<option value="${value}"${value === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;
const COLOUR_LABELS = [['series', 'Series'], ['negative', 'Negative points'], ['markers', 'Markers'], ['high', 'High point'], ['low', 'Low point'], ['first', 'First point'], ['last', 'Last point'], ['axis', 'Axis']];
const FLAG_LABELS = [['markers', 'Markers'], ['high', 'High points'], ['low', 'Low points'], ['first', 'First point'], ['last', 'Last point'], ['negative', 'Negative points'],
  ['xAxis', 'Show the axis'], ['hidden', 'Show hidden cells'], ['rightToLeft', 'Right to left']];

function lookFields(look) {
  return `
    <label>Type<select data-field="type">${option('line', 'Line', look.type)}${option('column', 'Column', look.type)}${option('stacked', 'Stacked (win or loss)', look.type)}</select></label>
    <label>Line width, in points<input type="number" data-field="lineWidth" min="0.25" max="20" step="0.25" value="${look.lineWidth}"></label>
    <div class="field-grid">${FLAG_LABELS.map(([k, l]) => `<label class="inline"><input type="checkbox" data-field="${k}"${look[k] ? ' checked' : ''}> ${l}</label>`).join('')}</div>
    <div class="field-grid">${COLOUR_LABELS.map(([k, l]) => `<label>${l}<input type="color" data-field="color-${k}" value="${look.colors[k]}"></label>`).join('')}</div>
    <label>Empty cells<select data-field="empty">${option('gap', 'Leave a gap', look.empty)}${option('zero', 'As zero', look.empty)}${option('span', 'Join the points around them', look.empty)}</select></label>
    <label>Lowest value of the axis<select data-field="minAxis">${option('individual', 'Each sparkline its own', look.minAxis)}${option('group', 'The same for the group', look.minAxis)}${option('custom', 'Written in', look.minAxis)}</select></label>
    <label>Written in<input type="number" data-field="manualMin" step="any" value="${look.manualMin ?? 0}"></label>
    <label>Highest value of the axis<select data-field="maxAxis">${option('individual', 'Each sparkline its own', look.maxAxis)}${option('group', 'The same for the group', look.maxAxis)}${option('custom', 'Written in', look.maxAxis)}</select></label>
    <label>Written in<input type="number" data-field="manualMax" step="any" value="${look.manualMax ?? 0}"></label>`;
}

function readLook(fields) {
  const look = {
    type: fields.type, lineWidth: Number(fields.lineWidth), empty: fields.empty, minAxis: fields.minAxis, maxAxis: fields.maxAxis,
    manualMin: Number(fields.manualMin), manualMax: Number(fields.manualMax),
    colors: Object.fromEntries(Object.keys(SPARKLINE_COLORS).map((k) => [k, fields[`color-${k}`]])),
  };
  for (const [k] of FLAG_LABELS) look[k] = Boolean(fields[k]);
  return cleanSparklineLook(look);
}

/** Insert › Sparkline: the data, the cells and the look; a two-row selection beside an empty column offers that column. */
export async function sparklineDialog(sheet, toast) {
  const selection = sheet.selection;
  const existing = sheet.sparklineAt(sheet.active.row, sheet.active.col)?.group;
  const look = cleanSparklineLook(existing ?? {});
  const filled = sheet.sheet.cell(selection.top, selection.left) !== null;
  // A selection of data puts the sparklines in the empty column after it, one a row; an empty cell waits for the data to be typed.
  const source = filled ? formatArea(selection) : '';
  const target = filled ? formatArea({ top: selection.top, bottom: selection.bottom, left: selection.right + 1, right: selection.right + 1 }) : formatArea(selection);
  const confirmed = await showPanel('Sparkline Properties', `
    <label>Input range<input data-field="source" value="${escapeHtml(source)}" placeholder="A1:E1 or Sheet2!A1:E3"></label>
    <label>Output range<input data-field="target" value="${escapeHtml(target)}" placeholder="F1:F3"></label>
    ${lookFields(look)}`, 'OK');
  if (!confirmed) return false;
  const fields = readFields();
  const from = parsePlace(fields.source);
  const to = parsePlace(fields.target);
  if (!from) { toast('The input range is not a range, as A1:E1'); return false; }
  if (!to || to.sheet) { toast('The output range is cells of this sheet, as F1:F3'); return false; }
  const why = sheet.insertSparklines({ source: from.area, sheet: from.sheet, target: to.area, look: readLook(fields) });
  if (why) { toast(why); return false; }
  return true;
}

/** Format › Sparklines › Edit Sparkline Group: the look of the active cell's group. */
export async function editSparklineDialog(sheet, toast) {
  const found = sheet.sparklineAt(sheet.active.row, sheet.active.col);
  if (!found) { toast('The cell has no sparkline'); return false; }
  const confirmed = await showPanel('Sparkline Properties', lookFields(cleanSparklineLook(found.group)), 'OK');
  if (!confirmed) return false;
  return sheet.editSparklineGroup(readLook(readFields()));
}
