/** Form controls on a sheet: what each shows from its cell or its form's record, and what it writes back, with no macros. */

import { parseRef, parseRange } from './references.js';

const unquote = (name) => (/^'.*'$/.test(name) ? name.slice(1, -1).replace(/''/g, "'") : name);

/** A control's A1, or Other!B2:C9, as the sheet and cells it names; the control's own sheet when none is named. */
export function resolve(model, sheetId, text) {
  const m = /^(?:('(?:[^']|'')+'|[^!]+)!)?(.+)$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const sheet = m[1] ? model.sheets.find((s) => s.name === unquote(m[1])) : model.sheets.find((s) => s.id === sheetId);
  if (!sheet) return null;
  const range = parseRange(m[2]);
  if (range) return { sheet, top: Math.min(range.from.row, range.to.row), left: Math.min(range.from.col, range.to.col), bottom: Math.max(range.from.row, range.to.row), right: Math.max(range.from.col, range.to.col) };
  const ref = parseRef(m[2]);
  return ref ? { sheet, top: ref.row, left: ref.col, bottom: ref.row, right: ref.col } : null;
}

const shown = (v) => (v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v));

/** The values of a block of cells, row by row. */
function block(at) {
  const rows = [];
  for (let r = at.top; r <= Math.min(at.bottom, at.top + 5000); r += 1) {
    const row = [];
    for (let c = at.left; c <= Math.min(at.right, at.left + 200); c += 1) row.push(at.sheet.valueAt(r, c));
    rows.push(row);
  }
  return rows;
}

/** The form a control belongs to, and the block its records come from. */
function formOf(model, o) {
  const sheet = model.sheets.find((s) => s.id === o.sheet);
  const form = sheet?.forms?.find((f) => f.name === (o.control.form || 'Form'));
  const source = form?.source ? resolve(model, o.sheet, form.source) : null;
  return { form, source };
}

/** Where a field-bound control's value is: its column in the form's block, on the record shown. */
function fieldCell(model, o, record) {
  const { source } = formOf(model, o);
  if (!source || !o.control.field) return null;
  const heads = block({ ...source, bottom: source.top }).at(0) ?? [];
  const col = heads.findIndex((h) => shown(h) === o.control.field);
  if (col < 0) return null;
  const row = source.top + 1 + record;
  return row > source.bottom ? null : { sheet: source.sheet, row, col: source.left + col };
}

/** How many records a form's block holds, its first row being the headings. */
export function recordCount(model, o) {
  const { source } = formOf(model, o);
  return source ? Math.max(0, source.bottom - source.top) : 0;
}

/** The cell a control reads and writes: its field on the record shown, or its linked cell. */
export function targetOf(model, o, record = 0) {
  const field = fieldCell(model, o, record);
  if (field) return field;
  const at = o.control.link ? resolve(model, o.sheet, o.control.link) : null;
  return at ? { sheet: at.sheet, row: at.top, col: at.left } : null;
}

/** What controlHtml needs to draw a control as the document is now. */
export function controlState(model, o, { design = false, record = 0 } = {}) {
  const c = o.control;
  const state = { design };
  const target = targetOf(model, o, record);
  if (target) {
    const v = target.sheet.valueAt(target.row, target.col);
    if (c.type === 'checkbox') state.value = v === true || v === 1 || /^(true|1)$/i.test(shown(v));
    else if (c.type === 'radio') state.value = shown(v);
    else if (['spin', 'scroll', 'number', 'currency'].includes(c.type)) state.value = typeof v === 'number' ? v : v === null ? c.value ?? c.min ?? '' : Number(v) || 0;
    else if (c.type === 'date' && typeof v === 'number') state.value = new Date(Date.UTC(1899, 11, 30) + v * 86400000).toISOString().slice(0, 10);
    else if (c.type === 'time' && typeof v === 'number') state.value = new Date(Math.round((v % 1) * 86400000)).toISOString().slice(11, 19);
    else if (c.type === 'list' && c.linkage === 'position') state.value = shown(block(resolve(model, o.sheet, c.source) ?? { sheet: target.sheet, top: 0, left: 0, bottom: -1, right: -1 }).flat()[Number(v) - 1] ?? '');
    else state.value = shown(v);
  }
  if (['list', 'combo'].includes(c.type) && c.source) {
    const at = resolve(model, o.sheet, c.source);
    state.items = at ? block(at).flat().map(shown).filter((x) => x !== '') : [];
  }
  if (c.type === 'table') {
    const at = c.source ? resolve(model, o.sheet, c.source) : formOf(model, o).source;
    state.rows = at ? block(at).map((r) => r.map(shown)) : [];
    if (!c.source) state.record = { at: record, count: recordCount(model, o) };
  }
  if (c.type === 'navigation') state.record = { at: record, count: recordCount(model, o) };
  return state;
}

/** What a control writes into its cell for what was done to it; undefined when nothing is written. */
export function valueFor(model, o, input) {
  const c = o.control;
  if (c.type === 'checkbox') return input ? 'TRUE' : 'FALSE';
  if (c.type === 'radio') return input ? c.refValue || c.label : undefined;
  if (c.type === 'list' && c.linkage === 'position') {
    const items = controlState(model, o).items ?? [];
    const at = items.indexOf(String(input));
    return at < 0 ? '' : String(at + 1);
  }
  if (['spin', 'scroll', 'number', 'currency'].includes(c.type)) {
    const n = Number(input);
    if (!Number.isFinite(n)) return '';
    return String(Math.min(c.max, Math.max(c.min, n)));
  }
  if (c.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(String(input))) return String(input);
  if (c.type === 'time' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(String(input))) return String(input).length === 5 ? `${input}:00` : String(input);
  // Text a control writes is never taken as a formula.
  const text = String(input ?? '');
  return /^[=+-@]/.test(text) && !/^[-+]?\d/.test(text) ? `'${text}` : text;
}

/** A copy of a control holding what its cell shows, for printing, where nothing is read live. */
export function printedControl(model, o) {
  const state = controlState(model, o);
  const c = { ...o.control };
  if (['checkbox', 'radio'].includes(c.type) && state.value !== undefined) c.state = c.type === 'checkbox' ? state.value === true : state.value === String(c.refValue || c.label);
  else if (state.value !== undefined) c.value = c.type === 'pattern' ? String(state.value) : state.value;
  return { ...o, control: c, printed: { ...state, design: true } };
}
