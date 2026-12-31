/** Format › AutoFormat Styles: the formats with a small table drawn in each, and what of them to apply. */

import { showPanel, readFields, escapeHtml } from './core/panel.js';
import { AUTOFORMATS, partOf, keptLook } from './autoformat.js';

const SAMPLE = [['', 'Jan', 'Feb', 'Mar', 'Sum'], ['North', '6', '7', '8', '21'], ['Mid', '11', '12', '13', '36'], ['South', '16', '17', '18', '51'], ['Sum', '33', '36', '39', '108']];

function css(look) {
  const parts = [];
  if (look.bg) parts.push(`background:${look.bg}`);
  if (look.color) parts.push(`color:${look.color}`);
  if (look.bold) parts.push('font-weight:bold');
  if (look.font) parts.push(`font-family:'${look.font}'`);
  if (look.align) parts.push(`text-align:${look.align}`);
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const b = look.borders?.[side];
    if (b) parts.push(`border-${side}:${b.width}px solid ${b.color}`);
  }
  return parts.join(';');
}

function preview(format, options) {
  return `<table class="autoformat-sample">${SAMPLE.map((cells, r) => `<tr>${cells.map((text, c) => `<td style="${css(keptLook(format.look(partOf(r, 0, 4), partOf(c, 0, 4)), options))}">${escapeHtml(text)}</td>`).join('')}</tr>`).join('')}</table>`;
}

/** The dialog; the selection must be three rows and three columns or more. */
export async function autoFormatDialog(sheet, toast) {
  const area = sheet.selection;
  if (area.bottom - area.top < 2 || area.right - area.left < 2) { toast('Select at least three rows and three columns'); return; }
  const check = (field, label) => `<label class="inline"><input type="checkbox" data-field="${field}" checked> ${label}</label>`;
  const ok = await showPanel('AutoFormat', `
    <div class="autoformat-list">${AUTOFORMATS.map((f, i) => `<label class="autoformat-item"><input type="radio" name="autoformat" data-field="format" value="${escapeHtml(f.name)}"${i === 0 ? ' checked' : ''}> ${escapeHtml(f.name)}${preview(f, {})}</label>`).join('')}</div>
    <fieldset class="field-grid"><legend>Formatting</legend>
      ${check('number', 'Number format')}${check('font', 'Font')}${check('alignment', 'Alignment')}${check('borders', 'Borders')}${check('pattern', 'Pattern')}${check('autofit', 'AutoFit width and height')}
    </fieldset>`, 'OK');
  if (!ok) return;
  const f = readFields();
  const why = sheet.autoFormat(f.format, { number: f.number, font: f.font, alignment: f.alignment, borders: f.borders, pattern: f.pattern });
  if (why) { toast(why); return; }
  return Boolean(f.autofit);
}
