/** Data › Data Provider, Refresh Data Provider, Refresh Range and XML Source, as dialogs over the person's own files. */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { readProvider, xmlRepeats, htmlTables, kindOf, PROVIDER_KINDS } from './providers.js';
import { DATABASE_NAME } from './model.js';

const FILE_FILTERS = [
  { name: 'Data files', extensions: ['csv', 'tsv', 'txt', 'json', 'xml', 'html', 'htm'] },
  { name: 'CSV', extensions: ['csv', 'tsv', 'txt'] }, { name: 'JSON', extensions: ['json'] }, { name: 'XML', extensions: ['xml'] }, { name: 'HTML', extensions: ['html', 'htm'] },
];

// Where each range was read from, for this session only: a document never carries a path, which would name the person's folders.
const paths = new Map();

/** A free name for a new range, from a file's name. */
function nameFor(file, taken) {
  const base = String(file).replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_.]/g, '_').replace(/^([^A-Za-z_])/, '_$1').slice(0, 200) || 'Import';
  let name = base;
  for (let i = 2; taken.has(name.toUpperCase()); i += 1) name = `${base}_${i}`;
  return name;
}

async function readInto(sheet, { name, at, path, kind, element = null, table = 0, io, toast }) {
  let rows;
  try {
    rows = readProvider(kind, await io.readText(path), { element, table });
  } catch (error) {
    toast(`Could not read ${io.baseName(path)}: ${error.message}`, true);
    return false;
  }
  if (!rows.length) { toast(`${io.baseName(path)} holds no rows`); return false; }
  const provider = { kind, name: io.baseName(path), ...(element ? { element } : {}), ...(table ? { table } : {}) };
  if (!sheet.importTable({ name, at, rows, provider })) return false;
  paths.set(name.toUpperCase(), path);
  toast(`${rows.length} row(s) from ${io.baseName(path)} in the range ${name}`);
  return true;
}

/** Data › Data Provider: a file chosen and read into a new range at the cursor, or into a range named before. */
export async function dataProviderDialog(sheet, toast, io) {
  const ranges = sheet.databases;
  const confirmed = await showPanel('Data Provider', `
    <label>Range<select data-field="range"><option value="">A new range at ${escapeHtml(sheet.sheet.name)}, the cursor's cell</option>${ranges.map((d) => `<option value="${escapeHtml(d.name)}">${escapeHtml(d.name)}${d.provider ? `, from ${escapeHtml(d.provider.name)}` : ''}</option>`).join('')}</select></label>
    <label>Provider<select data-field="kind"><option value="">By the file's name</option>${Object.entries(PROVIDER_KINDS).map(([k, l]) => `<option value="${k}">${escapeHtml(l)}</option>`).join('')}</select></label>
    <p class="hint">The file is read here; nothing in it runs and nothing it names is fetched. The document keeps the file's name, never its folder.</p>`, 'Choose File…');
  if (!confirmed) return;
  const f = readFields();
  const path = await io.pickToOpen(FILE_FILTERS, 'Data Provider');
  if (!path) return;
  const kind = f.kind || kindOf(path);
  if (!kind) { toast('Choose the provider: the file\'s name does not say what it holds'); return; }
  const existing = ranges.find((d) => d.name === f.range);
  if (existing && existing.sheetId !== sheet.sheetId) sheet.switchSheet(existing.sheetId);
  const name = existing?.name ?? nameFor(io.baseName(path), new Set(ranges.map((d) => d.name.toUpperCase())));
  const at = existing ? { row: existing.area.top, col: existing.area.left } : { row: sheet.active.row, col: sheet.active.col };
  let table = 0;
  if (kind === 'html') table = await chooseTable(await io.readText(path), toast);
  if (table === null) return;
  await readInto(sheet, { name, at, path, kind, table, element: existing?.provider?.element ?? null, io, toast });
}

async function chooseTable(text, toast) {
  const tables = htmlTables(text);
  if (tables.length <= 1) return 0;
  const confirmed = await showPanel('Data Provider', `<label>Table<select data-field="table">${tables.map((t, i) => `<option value="${i}">Table ${i + 1}: ${escapeHtml(String(t[0]?.slice(0, 3).join(', ') ?? ''))} (${t.length} rows)</option>`).join('')}</select></label>`, 'Read');
  if (!confirmed) { toast('Nothing read'); return null; }
  return Number(readFields().table) || 0;
}

/** The named range under the cursor, or the only one there is. */
function rangeHere(sheet) {
  const { row, col } = sheet.active;
  const all = sheet.databases;
  return all.find((d) => d.sheetId === sheet.sheetId && row >= d.area.top && row <= d.area.bottom && col >= d.area.left && col <= d.area.right) ?? (all.length === 1 ? all[0] : null);
}

/** Data › Refresh Data Provider and Refresh Range: the range under the cursor read again from its file. */
export async function refreshRange(sheet, toast, io) {
  const range = rangeHere(sheet);
  if (!range) { toast('Put the cursor in a range that Data, Data Provider or XML Source made'); return; }
  if (!range.provider) { toast(`The range ${range.name} was not read from a file, so there is nothing to refresh`); return; }
  let path = paths.get(range.name.toUpperCase());
  if (!path) {
    // A document reopened knows the file's name only, so the person points to it again.
    const answer = await showChoice('Refresh Range', `<p>The range ${escapeHtml(range.name)} was read from ${escapeHtml(range.provider.name)}. Choose that file to read it again.</p>`,
      [{ id: 'no', label: 'Cancel' }, { id: 'pick', label: 'Choose File…', primary: true }]);
    if (answer !== 'pick') return;
    path = await io.pickToOpen(FILE_FILTERS, `Refresh ${range.name}`);
    if (!path) return;
  }
  if (range.sheetId !== sheet.sheetId) sheet.switchSheet(range.sheetId);
  await readInto(sheet, { name: range.name, at: { row: range.area.top, col: range.area.left }, path, kind: range.provider.kind, element: range.provider.element ?? null, table: range.provider.table ?? 0, io, toast });
}

/** Data › XML Source: an XML file's repeating element chosen, and its records read into a range at the cursor. */
export async function xmlSourceDialog(sheet, toast, io) {
  const path = await io.pickToOpen([{ name: 'XML', extensions: ['xml'] }], 'XML Source');
  if (!path) return;
  let text;
  let repeats;
  try {
    text = await io.readText(path);
    repeats = xmlRepeats(text);
  } catch (error) {
    toast(`Could not read ${io.baseName(path)}: ${error.message}`, true);
    return;
  }
  if (!repeats.length) { toast(`No element repeats in ${io.baseName(path)}, so there are no records to map`); return; }
  const taken = new Set(sheet.databases.map((d) => d.name.toUpperCase()));
  const confirmed = await showPanel('XML Source', `
    <p class="hint">${escapeHtml(io.baseName(path))}: each element below repeats; choose the one that is a record. Its attributes and child elements become the columns.</p>
    <label>Records<select data-field="element" size="${Math.min(8, Math.max(3, repeats.length))}">${repeats.map((r, i) => `<option value="${escapeHtml(r.path)}"${i === 0 ? ' selected' : ''}>${escapeHtml(`${r.path} (${r.count})`)}</option>`).join('')}</select></label>
    <label>Range name<input data-field="name" value="${escapeHtml(nameFor(io.baseName(path), taken))}" maxlength="255"></label>`, 'Import');
  if (!confirmed) return;
  const f = readFields();
  const name = String(f.name ?? '').trim();
  if (!DATABASE_NAME.test(name)) { toast('A name starts with a letter or an underscore, then letters, digits, underscores or dots'); return; }
  await readInto(sheet, { name, at: { row: sheet.active.row, col: sheet.active.col }, path, kind: 'xml', element: f.element, io, toast });
}
