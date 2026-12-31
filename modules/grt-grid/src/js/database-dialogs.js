/** Data › Define Range, Select Range, and More Filters › Advanced Filter, as dialogs. */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { parseArea, formatArea } from './printing.js';
import { parseRef } from './references.js';
import { looksLikeHeader } from './data.js';
import { consolidate, CONSOLIDATE_FUNCTIONS } from './consolidate.js';

/** A range as typed, with the sheet it names when it names one: `Sheet2!A1:C3`, `'My data'!A1:C3` or `$Sheet2.$A$1:$C$3`. */
export function parsePlace(text) {
  const raw = String(text ?? '').trim();
  const named = /^'((?:[^']|'')+)'[!.](.+)$/.exec(raw) ?? /^\$?([^!.'][^!.]*)[!.](.+)$/.exec(raw);
  if (named && /[A-Za-z]/.test(named[2])) {
    const area = parseArea(named[2]);
    return area ? { sheet: named[1].replace(/''/g, "'"), area } : null;
  }
  const area = parseArea(raw);
  return area ? { sheet: null, area } : null;
}

const option = (value, label, chosen) => `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;

/** Data › Define Range: a name for the chosen cells, or a change to a range already named. */
export async function defineRangeDialog(sheet, toast) {
  const area = sheet.dataArea();
  const existing = sheet.databases;
  const here = existing.find((d) => d.sheetId === sheet.sheetId && d.area.top === area.top && d.area.left === area.left && d.area.bottom === area.bottom && d.area.right === area.right);
  const choice = await showChoice('Define Database Range', `
    <label>Name<input data-field="name" value="${escapeHtml(here?.name ?? '')}" maxlength="255" list="db-names" placeholder="Sales"></label>
    <datalist id="db-names">${existing.map((d) => `<option value="${escapeHtml(d.name)}">`).join('')}</datalist>
    <label>Range<input data-field="range" value="${escapeHtml(formatArea(area))}" size="14"></label>
    <label class="inline"><input type="checkbox" data-field="header"${(here?.header ?? looksLikeHeader(sheet.sheet, area)) ? ' checked' : ''}> Contains column labels</label>
    ${existing.length ? `<p class="hint">Named: ${existing.map((d) => escapeHtml(`${d.name} (${d.sheetName}!${formatArea(d.area)})`)).join(', ')}</p>` : ''}`, [
    ...(existing.length ? [{ id: 'delete', label: 'Delete' }] : []), { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true },
  ]);
  if (choice !== 'ok' && choice !== 'delete') return;
  const f = readFields();
  const name = String(f.name ?? '').trim();
  if (choice === 'delete') {
    if (!sheet.deleteDatabase(name)) toast(`No range is called ${name || 'that'}`);
    return;
  }
  const range = parseArea(f.range);
  if (!range) { toast('The range is not a range, like A1:C20'); return; }
  if (!sheet.defineDatabase({ name, area: range, header: Boolean(f.header) })) toast('A name starts with a letter or an underscore, then letters, digits, underscores or dots');
}

/** Data › Select Range: the named ranges, one of them selected. */
export async function selectRangeDialog(sheet, toast) {
  const ranges = sheet.databases;
  if (!ranges.length) { toast('No range is named yet: Data, Define Range names one'); return; }
  const confirmed = await showPanel('Select Database Range', `<label>Ranges<select data-field="name" size="${Math.min(10, Math.max(3, ranges.length))}">${ranges.map((d, i) => `<option value="${escapeHtml(d.name)}"${i === 0 ? ' selected' : ''}>${escapeHtml(`${d.name}  ${d.sheetName}!${formatArea(d.area)}`)}</option>`).join('')}</select></label>`, 'Select');
  if (!confirmed) return;
  sheet.selectDatabase(readFields().name);
}

/** Data › Consolidate: the function, the source ranges one per line, where the result goes, and how sources are matched. */
export async function consolidateDialog(sheet, toast) {
  const area = sheet.dataArea();
  const confirmed = await showPanel('Consolidate', `
    <label>Function<select data-field="fn">${Object.entries(CONSOLIDATE_FUNCTIONS).map(([id, [name]]) => option(id, name, 'sum')).join('')}</select></label>
    <label>Source ranges, one per line<textarea data-field="sources" rows="4" placeholder="Sheet1!A1:C10">${escapeHtml(`${sheet.sheet.name}!${formatArea(area)}`)}</textarea></label>
    <label>Copy results to<input data-field="target" value="${escapeHtml(formatArea({ top: area.bottom + 2, bottom: area.bottom + 2, left: area.left, right: area.left }))}" size="8"></label>
    <p>Consolidate by</p>
    <label class="inline"><input type="checkbox" data-field="rowLabels"> Row labels</label>
    <label class="inline"><input type="checkbox" data-field="colLabels"> Column labels</label>
    <label class="inline"><input type="checkbox" data-field="link"> Link to source data</label>
    <p class="hint">Linked results are formulas, so they follow the sources when those change.</p>`, 'OK');
  if (!confirmed) return;
  const f = readFields();
  const sources = [];
  for (const line of String(f.sources ?? '').split(/[\n;]+/).map((l) => l.trim()).filter(Boolean)) {
    const place = parsePlace(line);
    const owner = place && (place.sheet ? sheet.model.sheets.find((each) => each.name === place.sheet) : sheet.sheet);
    if (!owner) { toast(`${line} is not a range of this document`); return; }
    sources.push({ sheet: owner, area: place.area });
  }
  const target = parseRef(String(f.target ?? '').replace(/\$/g, '').trim());
  if (!target) { toast('Copy results to needs a cell, like A20'); return; }
  let table;
  try {
    table = consolidate({ sources, fn: f.fn, rowLabels: Boolean(f.rowLabels), colLabels: Boolean(f.colLabels), link: Boolean(f.link), here: sheet.sheet.name });
  } catch (error) {
    toast(error.message, true);
    return;
  }
  const covered = sheet.filledIn(target.row, target.col, table);
  if (covered && (await showChoice('Consolidate', `<p>${covered} cell(s) there already have content. Write over them?</p>`, [{ id: 'no', label: 'Cancel' }, { id: 'yes', label: 'Write Over', primary: true }])) !== 'yes') return;
  sheet.writeTable(target.row, target.col, table);
}

/** Data › Multiple Operations: the formulas to work out again, and the input cells the chosen block's first column and row stand for. */
export async function multipleOperationsDialog(sheet, toast) {
  const area = sheet.selection;
  const confirmed = await showPanel('Multiple Operations', `
    <p class="hint">Fills ${escapeHtml(formatArea(area))}: its first column holds the values for the column input cell, its first row those for the row input cell.</p>
    <label>Formulas<input data-field="formulas" size="12" placeholder="B4"></label>
    <label>Row input cell<input data-field="row" size="8"></label>
    <label>Column input cell<input data-field="col" size="8"></label>`, 'OK');
  if (!confirmed) return;
  const f = readFields();
  const formulas = parseArea(f.formulas);
  const cell = (text) => (String(text ?? '').trim() ? parseRef(String(text).replace(/\$/g, '').trim()) : null);
  const rowInput = cell(f.row);
  const colInput = cell(f.col);
  if (!formulas) { toast('Formulas needs the cell or cells holding them, like B4'); return; }
  if ((String(f.row ?? '').trim() && !rowInput) || (String(f.col ?? '').trim() && !colInput)) { toast('An input cell is one cell, like B2'); return; }
  const refused = sheet.multipleOperations({ area, formulas, rowInput, colInput });
  if (refused) toast(refused);
}

/** The records a data form walks through: the rows below the labels, and the text a record's cells show to edit. */
export function formRecords(sheet, area) {
  const labels = [];
  for (let col = area.left; col <= area.right; col += 1) labels.push(String(sheet.valueAt(area.top, col) ?? `Column ${col - area.left + 1}`));
  const fieldOf = (row, col) => {
    const formula = sheet.formulaAt(row, col);
    const value = sheet.valueAt(row, col);
    return { formula: Boolean(formula), text: formula ? String(value ?? '') : value === null ? '' : String(value) };
  };
  const record = (row) => labels.map((_, i) => fieldOf(row, area.left + i));
  return { labels, count: area.bottom - area.top, record };
}

/** Data › Form: one record at a time, to read, change, add, delete or find, as Calc's data form does. */
export async function formDialog(sheet, toast) {
  let area = sheet.dataArea();
  if (area.bottom <= area.top) { toast('Choose a block of data with labels on its first row'); return; }
  let index = 1;
  let found = '';
  for (;;) {
    const { labels, count, record } = formRecords(sheet.sheet, area);
    index = Math.max(1, Math.min(index, Math.max(1, count)));
    const row = area.top + index;
    const fields = count ? record(row) : labels.map(() => ({ formula: false, text: '' }));
    const choice = await showChoice(`Form: ${sheet.sheet.name}`, `
      <p class="hint">Record ${count ? index : 0} of ${count}</p>
      <div class="form-grid">${labels.map((l, i) => `<span class="label">${escapeHtml(l)}</span><input data-field="f${i}" value="${escapeHtml(fields[i].text)}"${fields[i].formula ? ' readonly title="A formula works this out"' : ''}>`).join('')}</div>
      <label>Find<input data-field="find" value="${escapeHtml(found)}" placeholder="Text in any field"></label>`, [
      { id: 'previous', label: 'Previous' }, { id: 'next', label: 'Next' }, { id: 'find', label: 'Find Next' },
      { id: 'new', label: 'New' }, { id: 'delete', label: 'Delete' }, { id: 'close', label: 'Close', primary: true },
    ]);
    const f = readFields();
    found = String(f.find ?? '');
    if (choice === undefined || choice === null || choice === 'cancel') return;
    // What was typed in the record is kept before moving on, as in Calc.
    if (count) {
      labels.forEach((_, i) => {
        const text = String(f[`f${i}`] ?? '');
        if (!fields[i].formula && text !== fields[i].text) sheet.setCell(row, area.left + i, text);
      });
    }
    if (choice === 'close') return;
    if (choice === 'previous') index -= 1;
    if (choice === 'next') index += 1;
    if (choice === 'new') {
      area = { ...area, bottom: area.bottom + 1 };
      index = area.bottom - area.top;
      sheet.select(area.bottom, area.left);
    }
    if (choice === 'delete' && count) {
      const answer = await showChoice('Form', '<p>Delete this record? The rows below move up.</p>', [{ id: 'no', label: 'Cancel' }, { id: 'yes', label: 'Delete', primary: true }]);
      if (answer === 'yes') {
        sheet.selectRange(row, area.left, row, area.right);
        sheet.deleteCells('up');
        area = { ...area, bottom: area.bottom - 1 };
      }
    }
    if (choice === 'find' && found) {
      const needle = found.toLowerCase();
      const hit = [...Array(count).keys()].map((k) => ((index + k) % count) + 1).find((i) => record(area.top + i).some((x) => x.text.toLowerCase().includes(needle)));
      if (hit) index = hit; else toast(`No record holds ${found}`);
    }
  }
}

/** Data › More Filters › Advanced Filter: the criteria read from a range of cells, labels on its first row. */
export async function advancedFilterDialog(sheet, toast) {
  const area = sheet.dataArea();
  const previous = sheet.sheet.filter?.advanced;
  const confirmed = await showPanel('Advanced Filter', `
    <p class="hint">Filtering ${escapeHtml(formatArea(area))}. The criteria range has the data's column labels on its first row; the conditions on one row must all hold, any row may.</p>
    <label>Read filter criteria from<input data-field="criteria" value="${escapeHtml(previous ? `${previous.sheet ? `${previous.sheet}!` : ''}${formatArea(previous.criteria)}` : '')}" size="16" placeholder="H1:I3"></label>
    <label class="inline"><input type="checkbox" data-field="caseSensitive"${previous?.caseSensitive ? ' checked' : ''}> Case sensitive</label>
    <label class="inline"><input type="checkbox" data-field="unique"${previous?.unique ? ' checked' : ''}> No duplications</label>
    <label class="inline"><input type="checkbox" data-field="copy"> Copy results to</label><input data-field="copyTo" size="8" placeholder="K1">`, 'OK');
  if (!confirmed) return;
  const f = readFields();
  const place = parsePlace(f.criteria);
  if (!place) { toast('The criteria range is not a range, like H1:I3'); return; }
  const target = f.copy ? parseRef(String(f.copyTo ?? '').replace(/\$/g, '').trim()) : null;
  if (f.copy && !target) { toast('Copy results to needs a cell, like K1'); return; }
  try {
    const passed = sheet.advancedFilter({ area, criteria: place.area, sheet: place.sheet, caseSensitive: Boolean(f.caseSensitive), unique: Boolean(f.unique), copyTo: target ? { row: target.row, col: target.col } : null });
    toast(`${passed} row(s) pass the criteria`);
  } catch (error) {
    toast(error.message, true);
  }
}
