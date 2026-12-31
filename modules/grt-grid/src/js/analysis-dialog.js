/** Data › Statistics: one dialog for every tool, its own options below the input and output. */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { analysisTable, TOOLS } from './analysis.js';
import { parseArea, formatArea } from './printing.js';
import { looksLikeHeader } from './data.js';
import { parseRef } from './references.js';

const number = (name, label, value, attrs = '') => `<label>${label}<input type="number" data-field="${name}" value="${value}" ${attrs}></label>`;
const alphaField = number('alpha', 'Alpha', '0.05', 'min="0.0001" max="0.5" step="0.01"');
const select = (name, label, options) => `<label>${label}<select data-field="${name}">${options.map(([v, l]) => `<option value="${v}">${escapeHtml(l)}</option>`).join('')}</select></label>`;

const OPTIONS = {
  sampling: () => `${select('method', 'Method', [['random', 'Random'], ['periodic', 'Periodic']])}${number('size', 'Sample size', '10', 'min="1"')}${number('period', 'Period', '2', 'min="1"')}
    <label class="inline"><input type="checkbox" data-field="replace"> With replacement</label>`,
  anova: () => `${select('factor', 'Type', [['single', 'Single factor'], ['two', 'Two factor, without replication']])}${alphaField}`,
  smoothing: () => number('smoothing', 'Smoothing factor', '0.2', 'min="0.01" max="0.99" step="0.05"'),
  moving: () => number('interval', 'Interval', '2', 'min="1"'),
  regression: () => `${select('model', 'Model', [['linear', 'Linear'], ['logarithmic', 'Logarithmic'], ['power', 'Power']])}${number('confidence', 'Confidence level', '0.95', 'min="0.5" max="0.9999" step="0.01"')}
    <label class="inline"><input type="checkbox" data-field="noIntercept"> Force the intercept to zero</label><p class="hint">The last column is the dependent variable, the others the independent ones.</p>`,
  ttest: () => `${alphaField}${number('difference', 'Hypothesized mean difference', '0')}`,
  ftest: () => alphaField,
  ztest: () => `${alphaField}${number('difference', 'Hypothesized mean difference', '0')}`,
  chisquare: () => alphaField,
  fourier: () => `<label class="inline"><input type="checkbox" data-field="inverse"> Inverse</label><label class="inline"><input type="checkbox" data-field="polar"> Output in polar form</label>
    <p class="hint">One column of real values, or two of real and imaginary parts.</p>`,
};

/** Asks for the input, the output and the options, then writes the tool's table; false when nothing was written. */
export async function statisticsDialog(sheet, tool, toast) {
  const area = sheet.dataArea();
  const header = looksLikeHeader(sheet.sheet, area);
  const out = { row: area.top, col: area.right + 2 };
  const confirmed = await showPanel(TOOLS[tool], `
    <div class="row">
      <label>Input range<input data-field="input" value="${escapeHtml(formatArea(area))}" size="14"></label>
      <label>Results to<input data-field="output" value="${escapeHtml(formatArea({ top: out.row, bottom: out.row, left: out.col, right: out.col }))}" size="8"></label>
    </div>
    <div class="row">
      ${select('by', 'Grouped by', [['columns', 'Columns'], ['rows', 'Rows']])}
      <label class="inline"><input type="checkbox" data-field="labels"${header ? ' checked' : ''}> Labels in the first row or column</label>
    </div>
    ${OPTIONS[tool]?.() ?? ''}
    <p class="hint">The results are formulas, so they follow the input when it changes.</p>`, 'OK');
  if (!confirmed) return false;
  const f = readFields();
  const input = parseArea(f.input);
  const target = parseRef(String(f.output ?? '').replace(/\$/g, '').trim());
  if (!input) { toast('The input range is not a range, like A1:C20'); return false; }
  if (!target) { toast('Results to needs a cell, like H1'); return false; }
  let table;
  try {
    table = analysisTable(tool, {
      area: input, at: { row: target.row, col: target.col }, by: f.by, labels: Boolean(f.labels),
      labelAt: (r, c) => sheet.sheet.valueAt(r, c), valueAt: (r, c) => sheet.sheet.valueAt(r, c),
      alpha: Number(f.alpha), method: f.method, size: Number(f.size), period: Number(f.period), replace: Boolean(f.replace),
      factor: f.factor, smoothing: Number(f.smoothing), interval: Number(f.interval), model: f.model, confidence: Number(f.confidence),
      intercept: !f.noIntercept, difference: Number(f.difference) || 0, inverse: Boolean(f.inverse), polar: Boolean(f.polar),
    });
  } catch (error) {
    toast(error.message, true);
    return false;
  }
  const covered = sheet.filledIn(target.row, target.col, table);
  if (covered && (await showChoice(TOOLS[tool], `<p>${covered} cell(s) at ${escapeHtml(formatArea({ top: target.row, bottom: target.row, left: target.col, right: target.col }))} already have content. Write over them?</p>`,
    [{ id: 'no', label: 'Cancel' }, { id: 'yes', label: 'Write Over', primary: true }])) !== 'yes') return false;
  sheet.writeTable(target.row, target.col, table);
  return true;
}
