/** Wiring. */

import { TablesController, PAGE_SIZE } from './controller.js';
import {
  TYPES, ON_DELETE, newTable, newColumn, createTableSql, dropTableSql,
  alterationsPossible,
} from './schema.js';
import { showPanel, showChoice, readFields, escapeHtml, isDialogOpen } from './core/panel.js';
import { writeClipboard } from './core/clipboard.js';
import { readPackage, writePackage } from './core/package.js';
import { withPassword, passwordFields, wirePasswordFields, passwordFrom, PROTECTION } from './core/protection.js';
import { readOds, writeOds } from './core/formats/ods.js';
import { readXlsx, writeXlsx } from './core/formats/xlsx.js';
import { printPreview, pageControls, isPrintPreviewOpen } from './core/print.js';
import { sheetRows, tablesAsSpreadsheet } from './spreadsheets.js';
import { printablePages, reportPages } from './printing.js';
import { isOwnTable, inputFor, valuesFrom, typedValue, recordSql, countSql, searchFilter, buildReport, reportHtml, TOTALS } from './forms.js';
import { quoteIdent, renameTableSql, checkName } from './schema.js';
import { createMenubar, paletteEntries } from './core/menubar.js';
import { applyShortcuts, customizeDialog } from './core/customize.js';
import { aboutDialog, licencesDialog } from './core/about.js';
import { installHelp, openHelp } from './core/help.js';
import { Tabs, addWindowMenu } from './core/tabs.js';
import { tablesMenus } from './menus.js';
import { readOdb, sqliteImport, writeOdb, hsqlPortable, leftOut } from './odb.js';
import { tableModel, inKeyOrder, odbForm, odbReport, reportDocument, objectsFromOdb } from './base.js';
import { writeOdt } from './core/formats/odt-write.js';
import { openPalette, isPaletteOpen } from './core/palette.js';
import { searchEverywhere } from './core/everywhere.js';
import { THEMES, applyTheme, isTheme } from './core/theme.js';
import { dumpSql, fromHexRows } from './dump.js';
import { ADVANCED, cleanSettings, missingRequired, settingsFromOdb, settingsToOdb } from './dbsettings.js';
import { sampleTables, sampleDesign } from './wizards.js';
import { showSignatures, packageSignatures } from './core/signatures/ui.js';
import { verifyOdfSignatures } from './core/signatures/xml.js';
import { VIEW_KINDS, rowNumber, cleanTableView, viewsSetting, viewsFromSettings } from './tableviews.js';
import { drawTableView } from './boards.js';
import { ACTIONS, keysOf, childrenOf, withForeignKey, withoutForeignKey, rebuildSql, orphansSql } from './relations.js';
import { FUNCTIONS, JOIN_TYPES, emptyDesign, cleanDesign, addTable, removeTable, newField, designSql, wizardDesign } from './querydesign.js';
import * as io from './io.js';

const el = (id) => document.getElementById(id);

const PAGE_SIZES = [25, 50, 100, 200, 500];
const SAFE = 'grt:tables:safe';
const REOPEN = 'grt:tables:reopen';

let sheet = null;               // the controller.
let runtime = { ephemeral: false, version: '0.0.0', initialFile: null };
let settings = settingsFrom({});
let safeMode = false;           // Help › Restart in Safe Mode: no settings read or written, new databases in memory.
let view = 'data';
let designing = null;           // the table being designed.
let saved = { query: [], form: [], report: [], folder: [] };
let dbSettings = cleanSettings(null);  // Advanced Settings and the Table Filter, kept inside the database.
let queryDesign = null;         // the query drawn in Design View, or null in SQL View.
let designFor = 'query';        // 'view' when Insert › View Design or View (Simple) started it.
let lastDesign = null;          // the design left for SQL View, and the SQL it made then.
const designSchemas = new Map();
let signed = null;              // the signed .odb this database was read from, and its name.
let tableView = null;           // the name of the view the Views tab shows.
let viewsToken = 0;
const viewStates = new Map();   // what each view has open: a month, a page, the groups shown in full.
let selected = null;            // { kind, name } of the object last chosen in the sidebar.
let currentForm = null;         // the saved form being shown, with its fields.
let copied = null;              // { name, cut } of the table on the clipboard.
let allRowsSelected = false;
let objectsDescending = false;  // View › Sort Descending, for the lists of objects.
let menus = [];

/** The tab's own storage, which a reload keeps and a new window does not. */
function session() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** Settings as read from the file, anything unknown or out of range left at its default. */
function settingsFrom(stored) {
  const bars = stored?.bars && typeof stored.bars === 'object' ? stored.bars : {};
  return {
    theme: isTheme(stored?.theme) ? stored.theme : 'system',
    keyboard: stored?.keyboard && typeof stored.keyboard === 'object' ? stored.keyboard : {},
    bars: { standard: bars.standard !== false, form: bars.form !== false, status: bars.status !== false },
    pageSize: PAGE_SIZES.includes(Number(stored?.pageSize)) ? Number(stored.pageSize) : PAGE_SIZE,
    trustedCertificates: Array.isArray(stored?.trustedCertificates) ? stored.trustedCertificates : [],
    preview: ['none', 'info', 'document'].includes(stored?.preview) ? stored.preview : 'none',
  };
}

/** Writes the settings, except in safe mode, which writes nothing. */
function saveSettings() {
  return safeMode ? Promise.resolve(false) : io.writeSettings(settings);
}

// Startup

async function start() {
  runtime = await io.runtimeInfo();
  safeMode = session()?.getItem(SAFE) === '1';
  if (safeMode) runtime = { ...runtime, ephemeral: true };
  settings = settingsFrom(safeMode ? {} : await io.readSettings());
  applyTheme(settings.theme);

  el('version').textContent = runtime.version;
  el('ephemeral').classList.toggle('hidden', !runtime.ephemeral);
  if (safeMode) el('ephemeral').textContent = 'Safe mode: no settings read or written, new databases in memory';
  applyBars();

  sheet = new TablesController(io, { onChange: redraw, pageSize: settings.pageSize });

  // A database in memory, so the program is usable the moment it opens
  //.
  await sheet.createDatabase(null);

  const reopen = session()?.getItem(REOPEN);
  if (reopen) session().removeItem(REOPEN);
  const first = reopen || runtime.initialFile;
  if (first && await io.fileExists(first)) {
    await openPath(first);
  }

  wire();
  wireMenus();
  redraw();
}

/** The toolbars and the status bar as View shows them. */
function applyBars() {
  el('toolbar-standard').classList.toggle('hidden', !settings.bars.standard);
  el('form-navigation').classList.toggle('hidden', !settings.bars.form);
  el('statusbar').classList.toggle('hidden', !settings.bars.status);
}

function toggleBar(which) {
  settings.bars[which] = !settings.bars[which];
  applyBars();
  saveSettings();
}

/** Help › Restart in Safe Mode: the tab starts again reading no settings and writing none, as GRT's ephemeral mode does. */
async function restartInSafeMode() {
  if (runtime.ephemeral && !safeMode) {
    await io.notify('GRT Tables was started with --ephemeral: it reads and writes no settings already, and keeps new databases in memory.', 'Restart in Safe Mode');
    return;
  }
  const store = session();
  if (!store) {
    await io.notify('This window cannot carry the choice across a restart. Start GRT Tables with --ephemeral instead.', 'Restart in Safe Mode');
    return;
  }
  const lost = sheet.database?.inMemory && sheet.tables.some((t) => !isOwnTable(t.name))
    ? '\n\nThe database open now is in memory only, and is lost.' : '';
  const again = sheet.database?.path ? '\n\nThe database open now is opened again, read-only until you allow changes.' : '';
  const sure = await io.confirm(safeMode
    ? `GRT Tables starts again as usual, with its settings.${again}${lost}`
    : `GRT Tables starts again in safe mode: it reads none of its settings and writes none, as on its first run, and new databases stay in memory. Closing the window ends it.${again}${lost}`,
  safeMode ? 'Restart Normally' : 'Restart in Safe Mode');
  if (!sure) return;
  if (safeMode) store.removeItem(SAFE);
  else store.setItem(SAFE, '1');
  if (sheet.database?.path) store.setItem(REOPEN, sheet.database.path);
  else store.removeItem(REOPEN);
  globalThis.location.reload();
}

// Drawing

const tabs = new Tabs({ pickFile: () => io.pickToOpen(io.FILTERS.openable, 'Open in a new tab'), toast });

function redraw() {
  drawTableList();
  drawObjectLists();
  drawStatus();

  if (view === 'data') drawData();
  if (view === 'design') drawDesign();
  if (view === 'form') drawForm();
  if (view === 'report') drawReportSetup();
  if (view === 'views') drawViews();

  el('readonly-bar').classList.toggle('hidden', !sheet.database || !sheet.readOnly);
  for (const button of ['btn-new-table', 'btn-add-row', 'btn-delete-row', 'btn-import-csv', 'btn-share']) {
    el(button).disabled = sheet.readOnly;
  }
}

/** Objects by name, as View › Sort Ascending and Sort Descending order them. */
function inObjectOrder(list) {
  const sorted = [...list].sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base', numeric: true }));
  return objectsDescending ? sorted.reverse() : sorted;
}

function drawStatus() {
  const path = sheet.database?.path;
  el('db-path').textContent = path
    ? path
    : (sheet.database?.inMemory ? 'A new database, not saved anywhere yet' : '');
  // The window and its tab are named after the database.
  const name = path ? path.split(/[/\\]/).pop() : sheet.database?.inMemory ? 'Untitled' : '';
  document.title = name ? `${name} - GRT Tables` : 'GRT Tables';
}

function drawTableList() {
  const list = el('table-list');
  const every = sheet.tables.filter((entry) => !isOwnTable(entry.name));
  const tables = inObjectOrder(every.filter((entry) => !dbSettings.hiddenTables.includes(entry.name)));
  const hidden = every.length - tables.length;
  const note = hidden ? [Object.assign(document.createElement('p'), { className: 'hint', textContent: `${hidden} hidden by Tools › Table Filter` })] : [];

  if (tables.length === 0) {
    list.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'hint',
      textContent: 'No tables yet.',
    }), ...note);
    return;
  }

  list.replaceChildren(...note, ...tables.map((entry) => {
    const row = document.createElement('button');
    row.className = 'table-row';
    row.dataset.table = entry.name;
    row.classList.toggle('current', entry.name === sheet.table);

    const name = document.createElement('span');
    name.textContent = entry.name;
    row.append(name);

    if (entry.kind === 'view') {
      const kind = document.createElement('span');
      kind.className = 'kind';
      kind.textContent = 'view';
      row.append(kind);
    }

    return row;
  }));
}

/** The saved queries, forms and reports, each list read again whenever the database changes; forms and reports in their folders. */
async function drawObjectLists() {
  if (!sheet?.database) return;
  const lists = await Promise.all(['query', 'form', 'report', 'setting', 'folder'].map((kind) => sheet.objects(kind)));
  saved = { query: lists[0], form: lists[1], report: lists[2], folder: lists[4] };
  const before = dbSettings.hiddenTables.join('\n');
  dbSettings = cleanSettings(lists[3].find((entry) => entry.name === 'database'));
  if (dbSettings.hiddenTables.join('\n') !== before) drawTableList();
  for (const kind of ['query', 'form', 'report']) {
    const host = el(`${kind}-list`);
    const folders = kind === 'query' ? [] : foldersOf(kind);
    if (!saved[kind].length && !folders.length) {
      host.replaceChildren(Object.assign(document.createElement('p'), { className: 'hint', textContent: `No ${kind === 'query' ? 'queries' : `${kind}s`} yet.` }));
      continue;
    }
    const row = (entry, depth) => {
      const button = document.createElement('button');
      button.className = 'table-row';
      button.dataset.kind = kind;
      button.dataset.name = entry.name;
      button.style.paddingInlineStart = depth ? `${8 + depth * 14}px` : '';
      button.classList.toggle('current', selected?.kind === kind && selected.name === entry.name);
      button.textContent = entry.name.split('/').pop();
      return button;
    };
    const out = [];
    // Each folder, then what is in it, folders first as Base lists them.
    const level = (path, depth) => {
      for (const folder of folders.filter((f) => f.split('/').length === depth + 1 && f.startsWith(path))) {
        const button = document.createElement('button');
        button.className = 'table-row folder-row';
        button.dataset.folder = `${kind}/${folder}`;
        button.style.paddingInlineStart = depth ? `${8 + depth * 14}px` : '';
        button.classList.toggle('current', selected?.kind === 'folder' && selected.name === `${kind}/${folder}`);
        button.textContent = `${folder.split('/').pop()}/`;
        button.setAttribute('aria-label', `Folder ${folder}`);
        out.push(button);
        level(`${folder}/`, depth + 1);
      }
      for (const entry of inObjectOrder(saved[kind]).filter((e) => e.name.startsWith(path) && !e.name.slice(path.length).includes('/'))) out.push(row(entry, depth));
    };
    if (kind === 'query') out.push(...inObjectOrder(saved[kind]).map((entry) => row(entry, 0)));
    else level('', 0);
    host.replaceChildren(...out);
  }
  drawPreview();
}

/** The folders of the forms or the reports: those made with Insert › Folder and those their names live in. */
function foldersOf(kind) {
  const paths = new Set(saved.folder.filter((f) => f.name.startsWith(`${kind}/`)).map((f) => f.name.slice(kind.length + 1)));
  for (const entry of saved[kind]) {
    const parts = entry.name.split('/').slice(0, -1);
    parts.forEach((_, i) => paths.add(parts.slice(0, i + 1).join('/')));
  }
  return inObjectOrder([...paths].filter(Boolean).map((name) => ({ name }))).map((f) => f.name);
}

function drawData() {
  const host = el('data-grid');
  const page = sheet.page;

  if (!page || page.rows.length === 0) {
    host.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'empty',
      textContent: sheet.table ? 'This table is empty.' : 'No table selected.',
    }));
    el('page-label').textContent = '';
    drawFilterColumns();
    return;
  }

  host.replaceChildren(gridTable(sheet.displayColumns, page.rows.map((row) => row.slice(1)), {
    onSort: true,
    rowIds: page.rows.map((row) => row[0]),
  }));

  el('page-label').textContent =
    `${page.total} row(s), page ${sheet.pageNumber} of ${sheet.pageCount}`;
  el('btn-prev-page').disabled = sheet.pageNumber <= 1;
  el('btn-next-page').disabled = sheet.pageNumber >= sheet.pageCount;

  drawFilterColumns();
}

function drawFilterColumns() {
  const select = el('filter-column');
  const wanted = ['', ...sheet.displayColumns];
  const current = select.value;

  select.replaceChildren(...wanted.map((name) => {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name === '' ? 'Any column' : name;
    return option;
  }));

  if (wanted.includes(current)) select.value = current;
}

/** A table of values. */
function gridTable(columns, rows, { onSort = false, rowIds = null } = {}) {
  const table = document.createElement('table');

  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const name of columns) {
    const cell = document.createElement('th');
    cell.textContent = name;
    if (onSort) {
      cell.dataset.column = name;
      if (sheet.orderBy === name) {
        const mark = document.createElement('span');
        mark.className = 'sort';
        mark.textContent = sheet.descending ? '▾' : '▴';
        cell.append(mark);
      }
    }
    headRow.append(cell);
  }
  head.append(headRow);
  table.append(head);

  const body = document.createElement('tbody');
  rows.forEach((row, index) => {
    const line = document.createElement('tr');
    if (rowIds) {
      line.dataset.rowid = String(rowIds[index]);
      line.classList.toggle('selected', allRowsSelected || (rowIds[index] !== null && rowIds[index] === sheet.selectedRow));
    }

    for (const value of row) {
      const cell = document.createElement('td');
      if (value === null) {
        cell.textContent = 'null';
        cell.className = 'null';
      } else if (typeof value === 'number') {
        cell.textContent = String(value);
        cell.className = 'number';
      } else {
        cell.textContent = String(value);
      }
      line.append(cell);
    }
    body.append(line);
  });
  table.append(body);

  return table;
}

// The designer

function drawDesign() {
  if (!designing) {
    designing = sheet.schema
      ? { name: sheet.schema.name, columns: columnsOf(sheet.schema), existing: true }
      : newTable('');
  }

  const host = el('design-panel');
  const table = document.createElement('table');
  table.className = 'design-table';

  const head = document.createElement('tr');
  for (const label of ['Name', 'Type', 'Required', 'Unique', 'Key', 'Default', '']) {
    const cell = document.createElement('th');
    cell.textContent = label;
    head.append(cell);
  }
  table.append(head);

  designing.columns.forEach((column, index) => {
    const row = document.createElement('tr');
    row.append(
      field('text', column.name, (value) => { column.name = value; }),
      choice(TYPES.map((t) => [t.id, t.label]), column.type, (value) => { column.type = value; }),
      tick(column.notNull, (value) => { column.notNull = value; }),
      tick(column.unique, (value) => { column.unique = value; }),
      tick(column.primaryKey, (value) => { column.primaryKey = value; }),
      field('text', column.default ?? '', (value) => { column.default = value; }),
    );

    const remove = document.createElement('td');
    const button = document.createElement('button');
    button.textContent = '−';
    button.title = 'Remove this column';
    button.onclick = () => {
      designing.columns.splice(index, 1);
      drawDesign();
    };
    remove.append(button);
    row.append(remove);

    table.append(row);
  });

  const nameRow = document.createElement('div');
  nameRow.className = 'filter-bar';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.value = designing.name;
  nameInput.placeholder = 'Table name';
  nameInput.oninput = () => { designing.name = nameInput.value; drawSql(); };

  const add = document.createElement('button');
  add.textContent = 'Add column';
  add.onclick = () => { designing.columns.push(newColumn('')); drawDesign(); };

  const create = document.createElement('button');
  create.className = 'primary';
  create.textContent = designing.existing ? 'Table already exists' : 'Create table';
  create.disabled = Boolean(designing.existing) || sheet.readOnly;
  create.onclick = () => createDesignedTable();

  const drop = document.createElement('button');
  drop.className = 'danger';
  drop.textContent = 'Drop table';
  drop.disabled = !designing.existing || sheet.readOnly;
  drop.onclick = () => dropCurrentTable();

  nameRow.append(nameInput, add, create, drop);

  host.replaceChildren(nameRow, table);

  if (designing.existing) {
    const limits = alterationsPossible();
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = `${limits.why} It can: ${limits.canDo.join(', ')}.`;
    host.append(note);
  }

  drawSql();
}

function drawSql() {
  const { sql, problems } = createTableSql(designing);
  el('design-sql').textContent = problems.length > 0
    ? `${sql}\n\n-- ${problems.join('\n-- ')}`
    : sql;
}

function columnsOf(schema) {
  return (schema.columns ?? []).map((column) => ({
    ...newColumn(column.name),
    type: column.type || 'TEXT',
    notNull: Boolean(column.notNull),
    primaryKey: Boolean(column.primaryKey),
    default: column.default ?? '',
  }));
}

function field(type, value, onInput) {
  const cell = document.createElement('td');
  const input = document.createElement('input');
  input.type = type;
  input.value = value ?? '';
  input.oninput = () => { onInput(input.value); drawSql(); };
  cell.append(input);
  return cell;
}

function tick(checked, onChange) {
  const cell = document.createElement('td');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = Boolean(checked);
  input.onchange = () => { onChange(input.checked); drawSql(); };
  cell.append(input);
  return cell;
}

function choice(options, value, onChange) {
  const cell = document.createElement('td');
  const select = document.createElement('select');
  for (const [id, label] of options) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = label;
    option.selected = id === value;
    select.append(option);
  }
  select.onchange = () => { onChange(select.value); drawSql(); };
  cell.append(select);
  return cell;
}

async function createDesignedTable() {
  try {
    const result = await sheet.createTable(designing);
    if (!result.ran) {
      await io.notify(result.problems.join('\n'), 'That table cannot be created');
      return;
    }
    designing = null;
    setView('data');
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Failed');
  }
}

async function dropCurrentTable() {
  const name = designing?.name;
  if (!name) return;

  // A destructive schema change is confirmed, and the statement is shown.
  const sure = await io.confirm(
    `${dropTableSql(name)}\n\nEvery row in ${name} goes with it. `
    + 'It can be undone while the program is open, and not afterwards.',
    'Drop table',
  );
  if (!sure) return;

  try {
    await sheet.dropTable(name);
    designing = null;
    setView('data');
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Failed');
  }
}

// Rows

async function addRow() {
  if (!sheet.schema) return;

  const fields = sheet.schema.columns
    .filter((column) => !(column.primaryKey && /INT/i.test(column.type)))
    .map((column) => `
      <label>${escapeHtml(column.name)}
        <span class="hint">${escapeHtml(column.type)}${column.notNull ? ' · required' : ''}</span>
        <input data-field="${escapeHtml(column.name)}">
      </label>`)
    .join('');

  const confirmed = await showPanel(`New row in ${sheet.table}`, fields, 'Add');
  if (!confirmed) return;

  const values = {};
  for (const [name, value] of Object.entries(readFields())) {
    if (value !== '') values[name] = typedValue(sheet.schema.columns.find((c) => c.name === name), value);
  }

  try {
    await sheet.addRow(values);
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Could not add that row');
  }
}

const GONE = 'That row is not in the table any more: it was deleted after it was shown, here or by another program.';

async function editRow(rowid) {
  const record = (sheet.page?.rows ?? [])
    .map((row, index) => ({ row, index }))
    .find(({ row }) => row[0] === rowid);
  if (!record) return;

  const values = sheet.rowAt(record.index);

  // A text of several lines needs a box that keeps them.
  const fields = sheet.displayColumns.map((name) => `
    <label>${escapeHtml(name)}
      ${/[\r\n]/.test(values[name] ?? '') ? `<textarea data-field="${escapeHtml(name)}" rows="3">\n${escapeHtml(values[name])}</textarea>`
    : `<input data-field="${escapeHtml(name)}" value="${escapeHtml(values[name] ?? '')}">`}
    </label>`).join('');

  const answer = showPanel(`Row ${rowid} of ${sheet.table}`, fields, 'Save');
  // What the fields hold before a key is pressed: only one that differs from it was changed.
  const shown = readFields();
  if (!await answer) return;

  const changes = {};
  for (const [name, value] of Object.entries(readFields())) {
    if (value !== shown[name]) changes[name] = value === '' ? null : typedValue(sheet.schema.columns.find((c) => c.name === name), value);
  }
  if (Object.keys(changes).length === 0) return;

  try {
    if (!await sheet.changeRow(rowid, changes)) throw new Error(GONE);
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Could not save that row');
  }
}

async function deleteSelectedRow() {
  if (sheet.selectedRow === null) {
    await io.notify('Choose a row first.', 'Nothing selected');
    return;
  }
  const sure = await io.confirm(`Delete row ${sheet.selectedRow} from ${sheet.table}?`, 'Delete row');
  if (!sure) return;

  try {
    await sheet.removeRow(sheet.selectedRow);
    sheet.selectedRow = null;
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Could not delete that row');
  }
}

// Queries

async function runQuery() {
  const sql = el('query-input').value.trim();
  if (!sql) return;

  const what = await sheet.inspect(sql);

  // A statement that would change everything is pointed out first.
  if (what.unbounded) {
    const sure = await io.confirm(
      `${sql}\n\nThis has no WHERE clause, so it applies to every row. Run it?`,
      'That affects everything',
    );
    if (!sure) return;
  }

  const result = await sheet.runQuery(sql);
  const host = el('query-result');
  const note = el('query-note');

  if (!result) {
    note.textContent = sheet.lastError ?? 'That did not run';
    note.className = 'warning';
    host.replaceChildren();
    return;
  }

  note.className = 'dim';

  if (result.rows.length === 0) {
    note.textContent = what.writes
      ? `${result.changed} row(s) changed`
      : 'No rows';
    host.replaceChildren();
    return;
  }

  note.textContent = `${result.rows.length} row(s)`;
  host.replaceChildren(gridTable(result.columns, result.rows));
}

// Files

async function openPath(path) {
  if (/\.odb$/i.test(path)) {
    await openOdb(path);
    return;
  }
  try {
    await sheet.openDatabase(path);
    signed = null;
    designing = null;
    redraw();
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Could not open that database');
  }
}

/** Imports a CSV file or a spreadsheet's sheets, each as a new table. */
async function importFile() {
  const source = await io.pickToOpen(io.FILTERS.importable, 'Import');
  if (!source) return;
  if (/\.(ods|fods|xlsx)$/i.test(source)) await importSpreadsheet(source);
  else await importCsv(source);
}

async function importCsv(source) {
  const text = await io.readText(source);
  const plan = sheet.planCsvImport(text, {
    tableName: tableNameFrom(io.baseName(source).replace(/\.[^.]+$/, '')),
  });
  await confirmAndImport(plan, 'Import CSV');
}

const tableNameFrom = (name) => String(name ?? '').replace(/[^\w]/g, '_') || 'imported';

async function importSpreadsheet(source) {
  let opened;
  try {
    opened = await withPassword(io.baseName(source), async (password) => {
      if (/\.xlsx$/i.test(source)) return readXlsx(await readPackage(source, { password }));
      if (/\.fods$/i.test(source)) return readOds(await io.readText(source));
      return readOds(await readPackage(source, { password }));
    });
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Cannot read that spreadsheet');
    return;
  }
  if (!opened) return;
  const result = opened.value;
  const sheets = result.document.sheets
    .map((each) => ({ name: each.name, rows: sheetRows(each, result.document.styles) }))
    .filter((each) => each.rows.length > 0);
  if (sheets.length === 0) {
    await io.notify('Every sheet in it is empty.', 'Nothing to import');
    return;
  }
  let chosen = sheets;
  if (sheets.length > 1) {
    const confirmed = await showPanel('Import spreadsheet', `
      <p class="hint">Each sheet chosen becomes a table of its own.</p>
      ${sheets.map((each, i) => `
        <label class="inline"><input type="checkbox" data-field="sheet_${i}" checked>
        ${escapeHtml(each.name)} <span class="hint">${each.rows.length} row(s)</span></label>`).join('')}
    `, 'Next');
    if (!confirmed) return;
    const fields = readFields();
    chosen = sheets.filter((_, i) => fields[`sheet_${i}`]);
  }
  for (const each of chosen) {
    const plan = sheet.planRowsImport(each.rows, { tableName: tableNameFrom(each.name) });
    if (!await confirmAndImport(plan, `Import “${escapeHtml(each.name)}”`)) return;
  }
}

/** Shows the columns and types a plan proposes, lets them be changed, and imports. */
async function confirmAndImport(plan, title) {
  // The types are proposed with their evidence, and confirmed.
  const rows = plan.columns.map((column, index) => `
    <tr>
      <td><input data-field="name_${index}" value="${escapeHtml(column.name)}"></td>
      <td><select data-field="type_${index}">
        ${TYPES.map((type) => `<option value="${type.id}"${type.id === column.type ? ' selected' : ''}>${type.label}</option>`).join('')}
      </select></td>
      <td class="hint">${escapeHtml(column.sample.join(', ') || '-')}</td>
      <td class="hint" data-read="${index}"></td>
      <td class="hint">${column.confident ? '' : 'few values'}</td>
    </tr>`).join('');

  const asked = showPanel(title, `
    <p class="hint">${escapeHtml(plan.reason)}</p>
    <label>Table name<input data-field="table" value="${escapeHtml(plan.table.name)}"></label>
    <label class="inline"><input type="checkbox" data-field="header"${plan.header ? ' checked' : ''}> The first row is column names</label>
    <p class="hint">${plan.rowCount} row(s). These types are a guess from the first rows; change any that are wrong.</p>
    <table class="design-table">
      <tr><th>Column</th><th>Type</th><th>Examples</th><th>Stored as</th><th></th></tr>
      ${rows}
    </table>
  `, 'Import');
  const body = el('panel-body');
  const showRead = () => {
    const header = body.querySelector('[data-field="header"]').checked;
    for (const cell of body.querySelectorAll('[data-read]')) {
      const type = body.querySelector(`[data-field="type_${cell.dataset.read}"]`).value;
      cell.textContent = sheet.previewImport(plan, Number(cell.dataset.read), type, header)
        // A number too long for the window is held as its digits.
        .map((value) => (typeof value === 'string' && /^(INTEGER|REAL|BOOLEAN)$/.test(type) && !/^-?\d+$/.test(value) ? `${value} (text)` : String(value))).join('; ') || '-';
    }
  };
  for (const field of body.querySelectorAll('select, [data-field="header"]')) field.addEventListener('change', showRead);
  showRead();

  if (!await asked) return false;

  const fields = readFields();
  plan.header = Boolean(fields.header);
  plan.table.name = fields.table || plan.table.name;
  plan.table.columns = plan.columns.map((column, index) => ({
    ...column,
    name: fields[`name_${index}`] || column.name,
    type: fields[`type_${index}`] || column.type,
  }));

  try {
    const result = await sheet.importCsv(plan);
    if (!result.ran) {
      await io.notify(result.problems.join('\n'), 'That table cannot be created');
      return false;
    }
    await io.notify(`${result.imported} row(s) imported into ${plan.table.name}.`, 'Imported');
    return true;
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Import failed');
    return false;
  }
}

/** Exports the table, the query's result or every table, as CSV or as a spreadsheet. */
async function exportData() {
  const hasQuery = !!sheet.queryResult;
  let problem = '';
  let fields;
  let chosen = { what: view === 'query' && hasQuery ? 'query' : 'table', format: 'ods' };
  for (;;) {
    const answer = showPanel('Export', `
      <div class="form-grid">
        <label>What<select data-field="what">
          <option value="table"${chosen.what === 'table' ? ' selected' : ''}${sheet.table ? '' : ' disabled'}>This table</option>
          <option value="query"${chosen.what === 'query' ? ' selected' : ''}${hasQuery ? '' : ' disabled'}>The query's result</option>
          <option value="all"${chosen.what === 'all' ? ' selected' : ''}${sheet.tables.length > 0 ? '' : ' disabled'}>Every table, a sheet each</option>
        </select></label>
        <label>Format<select data-field="format">
          <option value="ods"${chosen.format === 'ods' ? ' selected' : ''}>OpenDocument spreadsheet (.ods)</option>
          <option value="xlsx"${chosen.format === 'xlsx' ? ' selected' : ''}>Excel workbook (.xlsx)</option>
          <option value="csv"${chosen.format === 'csv' ? ' selected' : ''}>CSV, one table only</option>
          <option value="odb"${chosen.format === 'odb' ? ' selected' : ''}>LibreOffice Base database (.odb), everything</option>
        </select></label>
      </div>
      ${passwordFields(null, problem)}
      <p class="hint">Rows go out as they are filtered and sorted now. Dates stored as text become dates in a spreadsheet.
      A CSV file cannot carry a password.</p>
    `, 'Choose file');
    wirePasswordFields();
    if (!await answer) return;
    fields = readFields();
    const protection = passwordFrom(fields, fields.format);
    if (!protection.error) {
      fields.password = protection.password;
      break;
    }
    problem = protection.error;
    chosen = fields;
  }
  const { what, format, password } = fields;
  if (format === 'odb') {
    await exportOdb(password);
    return;
  }
  if (format === 'csv' && what === 'all') {
    await io.notify('A CSV file holds one table. Choose a spreadsheet to export them all.', 'Export');
    return;
  }
  const suggested = what === 'query' ? 'query' : what === 'all' ? 'database' : sheet.table ?? 'table';
  const destination = await io.pickToSave(`${suggested}.${format}`, io.FILTERS[format], 'Export');
  if (!destination) return;
  const path = io.withExtension(destination, format);

  if (format === 'csv') {
    await io.writeText(path, await sheet.exportCsv({ fromQuery: what === 'query' }));
    await io.notify('Saved. It opens in GRT Grid.', 'Exported');
    return;
  }
  const tables = what === 'all'
    ? await Promise.all(sheet.tables.map((table) => sheet.allRows({ table: table.name ?? table })))
    : [await sheet.allRows({ fromQuery: what === 'query' })];
  const document = tablesAsSpreadsheet(tables);
  const { entries } = format === 'xlsx' ? writeXlsx(document) : writeOds(document);
  await writePackage(path, entries, { protection: PROTECTION[format], password });
  await io.notify(`${tables.reduce((n, t) => n + t.rows.length, 0)} row(s) saved. It opens in GRT Grid.`, 'Exported');
}

// Printing

let printSetup = { what: 'table', size: 'A4', orientation: 'portrait', margin: 12 };

async function printData() {
  const hasQuery = !!sheet.queryResult;
  if (!sheet.table && !hasQuery) {
    await io.notify('Open a table, or run a query, to have something to print.', 'Print');
    return;
  }
  const loaded = new Map();
  const rowsFor = async (what) => {
    if (!loaded.has(what)) loaded.set(what, await sheet.allRows({ fromQuery: what === 'query' }));
    return loaded.get(what);
  };
  printSetup = await printPreview({
    title: 'Print',
    setup: { ...printSetup, what: view === 'query' && hasQuery ? 'query' : sheet.table ? 'table' : 'query' },
    controls: (s) => `
      <label>Print<select data-print-field="what">
        <option value="table"${s.what === 'table' ? ' selected' : ''}${sheet.table ? '' : ' disabled'}>This table</option>
        <option value="query"${s.what === 'query' ? ' selected' : ''}${hasQuery ? '' : ' disabled'}>The query's result</option>
      </select></label>
      ${pageControls(s, { margins: true })}`,
    build: async (s) => printablePages(await rowsFor(s.what), s),
  });
}

async function exportArchive() {
  let problem = '';
  let password;
  for (;;) {
    const answer = showPanel('Export archive', `
      <p class="hint">The archive holds the schema and the data as readable text.</p>
      ${passwordFields(null, problem)}
      <p class="hint">A password protects the archive only: the .sqlite file you work on stays as it is.</p>`, 'Choose file');
    wirePasswordFields();
    if (!await answer) return;
    const protection = passwordFrom(readFields());
    if (!protection.error) {
      ({ password } = protection);
      break;
    }
    problem = protection.error;
  }
  const destination = await io.pickToSave('database.grt', io.FILTERS.grt, 'Export archive');
  if (!destination) return;

  await sheet.exportArchive(io.withExtension(destination, 'grt'), password);
  await io.notify(
    'Saved. The archive holds the schema and the data as readable text, so it '
    + 'can be inspected in any editor and compared in version control.',
    'Archive written',
  );
}

async function importArchive(chosen = null) {
  const source = typeof chosen === 'string' ? chosen : await io.pickToOpen(io.FILTERS.grt, 'Import archive');
  if (!source) return;

  const destination = runtime.ephemeral ? null : await io.pickToSave('imported.sqlite');
  if (!runtime.ephemeral && !destination) return;

  try {
    const into = destination ? io.withExtension(destination, 'sqlite') : null;
    const opened = await withPassword(io.baseName(source), (password) => sheet.importArchive(source, into, password));
    if (!opened) return;
    designing = null;
    redraw();
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Import failed');
  }
}

async function prepareForSharing() {
  const sure = await io.confirm(
    'This compacts the file so that deleted records are really gone from it, '
    + 'and removes the journal files beside it.\n\nUndo history is lost.',
    'Prepare for sharing',
  );
  if (!sure) return;

  try {
    const result = await sheet.prepareForSharing();
    await io.notify(
      `Done. ${result.removed.length} file(s) removed from beside the database.`,
      'Ready to share',
    );
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Failed');
  }
}

// Settings

async function openSettings() {
  const themes = THEMES.map((theme) => (
    `<option value="${theme.id}"${theme.id === settings.theme ? ' selected' : ''}>${theme.label}</option>`
  )).join('');
  const sizes = PAGE_SIZES.map((n) => `<option value="${n}"${n === settings.pageSize ? ' selected' : ''}>${n}</option>`).join('');

  const confirmed = await showPanel('Options', `
    <label>Theme<select data-field="theme">${themes}</select></label>
    <label>Rows on a page of the grid<select data-field="pageSize">${sizes}</select></label>
    <label class="inline"><input type="checkbox" data-field="forget"> Forget every setting, as on the first run</label>
    ${safeMode ? '<p class="hint">Safe mode: what is chosen here lasts until the window closes.</p>' : ''}
    <p class="hint">There is no scripting engine here and there will not be one,
    for the same reason as in GRT Grid.</p>
    <p class="hint">Journal files are switched off and deleted content is
    overwritten, so a database does not leave recent rows in files beside it.
    "Prepare for sharing" compacts the file itself.</p>
  `, 'OK');

  if (!confirmed) return;
  const fields = readFields();
  if (fields.forget) {
    if (!safeMode) await io.forgetSettings();
    settings = settingsFrom({});
    settings.keyboard = applyShortcuts(menus, {});
    toast('Every setting is back as on the first run');
  } else {
    settings.theme = fields.theme;
    settings.pageSize = PAGE_SIZES.includes(Number(fields.pageSize)) ? Number(fields.pageSize) : PAGE_SIZE;
    saveSettings();
  }
  applyTheme(settings.theme);
  applyBars();
  if (sheet.pageSize !== settings.pageSize) {
    sheet.pageSize = settings.pageSize;
    sheet.offset = 0;
    await sheet.loadPage();
  }
}

// Wiring

/** A short note in the status bar, gone after a moment. */
let noteTimer = null;
function toast(message) {
  const node = el('status-note');
  node.textContent = message;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { node.textContent = ''; }, 2500);
}

// Forms: one record at a time

const form = { offset: 0, count: 0, rowid: null, search: '', table: null, ticket: 0 };

/** For each foreign key, the rows it may point at, named by their first text column. */
async function keyChoices() {
  const choices = new Map();
  for (const key of sheet.schema?.foreignKeys ?? []) {
    try {
      const target = await io.tableSchema(key.table);
      const label = target.columns.find((c) => /TEXT|CHAR|CLOB/i.test(c.type ?? '') && c.name !== key.toColumn)?.name ?? key.toColumn;
      const to = key.toColumn ?? target.columns.find((c) => c.primaryKey)?.name ?? 'rowid';
      const options = await sheet.read(`SELECT ${quoteIdent(to)}, ${quoteIdent(label ?? to)} FROM ${quoteIdent(key.table)} LIMIT 1000`);
      choices.set(key.column, new Map((options?.rows ?? []).map((r) => [String(r[0]), String(r[1] ?? r[0])])));
    } catch {
      // A broken key is a plain field.
    }
  }
  return choices;
}

async function drawForm() {
  // Only the latest drawing may fill the form in, or a slower earlier one could show one record and save another.
  const ticket = ++form.ticket;
  const stale = () => ticket !== form.ticket;
  const host = el('form-fields');
  if (!sheet.schema) {
    host.innerHTML = '<p class="hint">Choose a table to fill in.</p>';
    return;
  }
  if (form.table !== sheet.table) Object.assign(form, { offset: 0, rowid: null, search: '', table: sheet.table });
  const every = sheet.schema.columns;
  const chosen = currentForm?.table === sheet.table && currentForm.fields?.length ? currentForm.fields : null;
  const columns = chosen ? chosen.map((name) => every.find((c) => c.name === name)).filter(Boolean) : every;
  const { where, params } = searchFilter(every, form.search);
  const counted = await sheet.read(countSql(sheet.table, where), params);
  if (stale()) return;
  form.count = Number(counted?.rows?.[0]?.[0] ?? 0);
  form.offset = Math.max(0, Math.min(form.offset, Math.max(0, form.count - 1)));
  const read = (options) => sheet.read(recordSql(sheet.table, where, options), [...params, form.offset]);
  // A view and a table without row numbers are shown, and changed nowhere here.
  const found = form.count && form.rowid !== 'new' ? await read() ?? await read({ numbered: false }) : null;
  if (stale()) return;
  const names = found?.columns ?? [];
  const row = found?.rows?.[0] ?? null;
  const record = row ? Object.fromEntries(names.map((n, i) => [n, row[i]])) : {};
  const rowid = row ? record.__rowid : 'new';
  const choices = await keyChoices();
  if (stale()) return;
  host.innerHTML = columns.map((column) => `
    <label class="form-field"><span>${escapeHtml(column.name)}${column.notNull ? ' *' : ''}</span>
      ${inputFor(column, record[column.name], { choices: choices.get(column.name) ?? null })}</label>`).join('');
  form.rowid = rowid;
  form.shown = readFormFields(host);
  el('form-position').textContent = form.rowid === 'new' ? `New record (${form.count} in all)` : `${form.offset + 1} of ${form.count}`;
  for (const id of ['btn-form-new', 'btn-form-delete', 'btn-form-save']) el(id).disabled = sheet.readOnly || form.rowid === null;
}

async function saveForm() {
  if (!sheet.schema || form.rowid === null) return;
  const now = readFormFields(el('form-fields'));
  const fresh = form.rowid === 'new';
  // Of a record already there only what was changed is written: the rest may be a file, a blank or another program's work.
  const values = valuesFrom(sheet.schema.columns.filter((c) => fresh || now[c.name] !== form.shown[c.name]), now);
  if (!fresh && !Object.keys(values).length) {
    toast('Nothing was changed');
    return;
  }
  const missing = dbSettings.checkRequired ? missingRequired(sheet.schema.columns.filter((c) => fresh || c.name in values), values) : [];
  if (missing.length) {
    await io.notify(`Fill in ${missing.join(', ')} first: the table needs ${missing.length === 1 ? 'it' : 'them'}.`, 'A required field is empty');
    return;
  }
  try {
    if (form.rowid === 'new') {
      await sheet.addRow(values);
      form.offset = form.count;
    } else if (!await sheet.changeRow(form.rowid, values)) {
      throw new Error(GONE);
    }
    form.rowid = null;
    toast('Saved');
    drawForm();
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Could not save that record');
  }
}

/** The fields of a form as a plain object, checkboxes as booleans. */
function readFormFields(host) {
  const out = {};
  for (const field of host.querySelectorAll('[data-field]')) out[field.dataset.field] = field.type === 'checkbox' ? field.checked : field.value;
  return out;
}

// Reports: groups, totals, a chart, on paper

let reportDefinition = { title: '', groupBy: '', sortBy: '', descending: false, columns: [], totals: {}, chart: true };
let lastReport = null;

async function drawReportSetup() {
  const host = el('report-setup');
  if (!sheet.schema) {
    host.innerHTML = '<p class="hint">Choose a table to report on.</p>';
    el('report-output').replaceChildren();
    return;
  }
  const columns = sheet.schema.columns.map((c) => c.name);
  const numeric = sheet.schema.columns.filter((c) => /INT|REAL|FLOA|DOUB|NUM|DEC/i.test(c.type ?? '')).map((c) => c.name);
  const def = reportDefinition;
  const option = (value, label, chosen) => `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  host.innerHTML = `
    <label>Title<input data-report="title" value="${escapeHtml(def.title || sheet.table)}"></label>
    <label>Group by<select data-report="groupBy">${option('', '(no groups)', def.groupBy)}${columns.map((c) => option(c, c, def.groupBy)).join('')}</select></label>
    <label>Sort by<select data-report="sortBy">${option('', '(as stored)', def.sortBy)}${columns.map((c) => option(c, c, def.sortBy)).join('')}</select></label>
    <label class="inline"><input type="checkbox" data-report="descending"${def.descending ? ' checked' : ''}> Highest first</label>
    ${numeric.map((c) => `<label>${escapeHtml(c)}<select data-total="${escapeHtml(c)}">${option('', 'No total', def.totals[c] ?? '')}${Object.entries(TOTALS).map(([k, l]) => option(k, l, def.totals[c] ?? '')).join('')}</select></label>`).join('')}
    <label class="inline"><input type="checkbox" data-report="chart"${def.chart ? ' checked' : ''}> A chart of the totals by group</label>
    <button id="btn-report-print">Print…</button>
    <button id="btn-report-save">Save report…</button>
    <button id="btn-report-text">As a text document…</button>`;
  host.oninput = host.onchange = () => {
    for (const field of host.querySelectorAll('[data-report]')) reportDefinition[field.dataset.report] = field.type === 'checkbox' ? field.checked : field.value;
    reportDefinition.totals = Object.fromEntries([...host.querySelectorAll('[data-total]')].filter((f) => f.value).map((f) => [f.dataset.total, f.value]));
    showReport();
  };
  el('btn-report-print').onclick = () => printReport();
  el('btn-report-save').onclick = () => saveReport();
  el('btn-report-text').onclick = () => reportToText();
  showReport();
}

async function showReport() {
  const result = await sheet.read(`SELECT * FROM ${quoteIdent(sheet.table)} LIMIT 50000`);
  if (!result) return;
  const of = result.rows.length < 50000 ? result.rows.length : Number((await sheet.read(countSql(sheet.table)))?.rows?.[0]?.[0] ?? result.rows.length);
  lastReport = buildReport({ ...reportDefinition, title: reportDefinition.title || sheet.table }, result.columns, result.rows, { labels: await keyChoices(), of });
  el('report-output').innerHTML = reportHtml(lastReport, reportDefinition);
}

/** The report on paper: its HTML flowed onto pages by the shared print engine. */
async function printReport() {
  if (!lastReport) return;
  const html = reportHtml(lastReport, reportDefinition);
  printSetup = await printPreview({
    title: 'Print the report',
    setup: { ...printSetup },
    controls: (s) => pageControls(s, { margins: true }),
    build: async (s) => reportPages(html, s),
  });
}

/** The tasks Base lists over the objects of each kind, each running the command it names. */
const TASKS = {
  tables: [['Create Table in Design View…', () => el('btn-new-table').click()], ['Use Wizard to Create Table…', () => tableWizard()], ['Create View…', () => startDesign(emptyDesign(), 'view')]],
  queries: [['Create Query in Design View…', () => startDesign(emptyDesign(), 'query')], ['Use Wizard to Create Query…', () => queryWizard()], ['Create Query in SQL View…', () => startSql('query')]],
  forms: [['Create Form…', () => formWizard()]],
  reports: [['Create Report…', () => reportWizard()]],
};
let category = 'tables';

/** The kind of object the Database column has chosen: its tasks and its objects in the middle column. */
function showCategory(next, { focus = false } = {}) {
  if (!TASKS[next]) return;
  category = next;
  for (const tab of document.querySelectorAll('.database-pane [role=tab]')) {
    const on = tab.dataset.category === next;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    if (on && focus) tab.focus();
  }
  for (const section of document.querySelectorAll('[data-objects]')) section.hidden = section.dataset.objects !== next;
  el('task-list').replaceChildren(...TASKS[next].map(([label, run]) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
    button.onclick = run;
    return button;
  }));
}

function setView(next) {
  view = next;
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('active', tab.dataset.view === next);
  }
  for (const name of ['data', 'design', 'query', 'form', 'report', 'views']) {
    el(`view-${name}`).classList.toggle('hidden', name !== next);
  }
  redraw();
}

function wire() {
  for (const tab of document.querySelectorAll('.tab')) {
    tab.onclick = () => setView(tab.dataset.view);
  }
  const kinds = [...document.querySelectorAll('.database-pane [role=tab]')];
  for (const tab of kinds) tab.onclick = () => showCategory(tab.dataset.category);
  // The arrows move between the kinds, as in a list of tabs.
  document.querySelector('.database-pane').addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = kinds.findIndex((t) => t.dataset.category === category);
    showCategory(kinds[(at + step + kinds.length) % kinds.length].dataset.category, { focus: true });
  });
  showCategory('tables');

  const goTo = (offset) => {
    form.offset = offset;
    form.rowid = null;
    drawForm();
  };
  el('btn-form-first').onclick = () => goTo(0);
  el('btn-form-prev').onclick = () => goTo(Math.max(0, form.offset - 1));
  el('btn-form-next').onclick = () => goTo(Math.min(form.count - 1, form.offset + 1));
  el('btn-form-last').onclick = () => goTo(Math.max(0, form.count - 1));
  el('btn-form-new').onclick = () => {
    form.rowid = 'new';
    drawForm();
  };
  el('btn-form-save').onclick = () => saveForm();
  el('btn-form-delete').onclick = async () => {
    if (form.rowid === 'new' || form.rowid === null) return;
    if (!await io.confirm('Delete this record?', 'Delete record')) return;
    await guarded('Could not delete that record', async () => {
      await sheet.removeRow(form.rowid);
      form.rowid = null;
      drawForm();
    });
  };
  el('form-search').oninput = (event) => {
    form.search = event.target.value;
    goTo(0);
  };

  el('table-list').addEventListener('click', (event) => {
    const row = event.target.closest('[data-table]');
    if (!row) return;
    designing = null;
    currentForm = null;
    allRowsSelected = false;
    selected = { kind: 'table', name: row.dataset.table };
    sheet.showTable(row.dataset.table);
  });
  for (const kind of ['query', 'form', 'report']) {
    el(`${kind}-list`).addEventListener('click', (event) => {
      const folder = event.target.closest('[data-folder]');
      if (folder) {
        selected = { kind: 'folder', name: folder.dataset.folder };
        drawObjectLists();
        return;
      }
      const row = event.target.closest('[data-name]');
      if (row) openObject(kind, row.dataset.name);
    });
  }
  el('btn-save-query').onclick = () => saveQuery();
  el('btn-save-view').onclick = () => saveView();
  el('btn-save-form').onclick = () => saveFormAs();

  el('data-grid').addEventListener('click', (event) => {
    const header = event.target.closest('th[data-column]');
    if (header) { sheet.sortBy(header.dataset.column); return; }

    const row = event.target.closest('tr[data-rowid]');
    if (!row) return;
    allRowsSelected = false;
    // The second click of a double click opens the row.
    if (event.detail === 2) {
      editRow(rowNumber(row.dataset.rowid));
      return;
    }
    sheet.selectedRow = rowNumber(row.dataset.rowid);
    if (sheet.selectedRow === null) toast('The rows of a view, or of a table without row numbers, are changed in the Query view');
    redraw();
  });

  el('btn-new').onclick = async () => {
    signed = null;
    const path = runtime.ephemeral ? null : await io.pickToSave('database.sqlite');
    if (!runtime.ephemeral && !path) return;
    await sheet.createDatabase(path ? io.withExtension(path, 'sqlite') : null);
    designing = null;
    redraw();
  };

  el('btn-open').onclick = async () => {
    const path = await io.pickToOpen(io.FILTERS.openable);
    if (path) await openPath(path);
  };

  el('btn-close').onclick = async () => {
    const result = await sheet.close();
    await sheet.createDatabase(null);
    if (result.removed.length > 0) {
      await io.notify(`${result.removed.length} journal file(s) removed.`, 'Closed');
    }
    redraw();
  };

  el('btn-unlock').onclick = async () => {
    const sure = await io.confirm(
      'This database was opened rather than created here. Allow changes to it?',
      'Allow changes',
    );
    if (sure) await sheet.unlock();
  };

  el('btn-new-table').onclick = () => { designing = newTable(''); setView('design'); };
  el('btn-undo').onclick = async () => {
    try {
      const undone = await sheet.undo();
      if (!undone) await io.notify('There is nothing to undo.', 'Undo');
    } catch (error) {
      await io.notify(String(error?.message ?? error), 'Undo');
    }
  };

  el('btn-add-row').onclick = () => addRow();
  el('btn-delete-row').onclick = () => deleteSelectedRow();

  el('btn-prev-page').onclick = () => sheet.previousPage();
  el('btn-next-page').onclick = () => sheet.nextPage();

  el('filter-value').oninput = () => {
    sheet.filter(el('filter-column').value || null, el('filter-value').value);
  };
  el('filter-column').onchange = () => {
    if (el('filter-value').value) el('filter-value').dispatchEvent(new Event('input'));
  };

  el('btn-run-query').onclick = () => runQuery();
  el('btn-query-design').onclick = () => toggleDesign();
  el('tableview-pick').onchange = () => { tableView = el('tableview-pick').value; drawViews(); };
  el('btn-tableview-new').onclick = () => editTableView();
  el('btn-tableview-edit').onclick = async () => editTableView((await viewsOfTable()).find((v) => v.name === tableView));
  el('btn-tableview-delete').onclick = () => deleteTableView();
  const pane = el('query-design');
  pane.addEventListener('input', (event) => {
    if (event.target.matches('input:not([type="checkbox"])')) designChanged(event.target);
  });
  pane.addEventListener('change', (event) => {
    if (event.target.matches('select, input[type="checkbox"]')) designChanged(event.target);
  });
  pane.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act]');
    if (button && !button.disabled) designAction(button);
  });
  el('query-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      runQuery();
    }
  });

  el('btn-import-csv').onclick = () => importFile();
  el('btn-export-csv').onclick = () => exportData();
  el('btn-print').onclick = () => printData();
  el('btn-export-grt').onclick = () => exportArchive();
  el('btn-import-grt').onclick = () => importArchive();
  el('btn-share').onclick = () => prepareForSharing();
  el('btn-settings').onclick = () => openSettings();

  document.addEventListener('keydown', (event) => {
    if (isDialogOpen() || isPaletteOpen() || isPrintPreviewOpen()) return;
    const control = event.ctrlKey || event.metaKey;
    const target = event.target;
    const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
      || target instanceof HTMLSelectElement || target?.isContentEditable;
    // The keys that click a button only do what the button would, so a disabled one does nothing.
    const press = (id) => { if (!el(id).disabled && !el(id).closest('.hidden')) { event.preventDefault(); el(id).click(); } };

    if (!control) {
      // Page Up and Page Down turn pages of rows, or records in a form; not while typing, which would lose an edit.
      if (typing) return;
      const keys = view === 'form'
        ? { PageUp: 'btn-form-prev', PageDown: 'btn-form-next', Home: 'btn-form-first', End: 'btn-form-last' }
        : view === 'data' ? { PageUp: 'btn-prev-page', PageDown: 'btn-next-page' } : {};
      if (keys[event.key]) press(keys[event.key]);
      return;
    }

    if (event.key === 'f' && (view === 'data' || view === 'form')) {
      event.preventDefault();
      const box = el(view === 'form' ? 'form-search' : 'filter-value');
      box.focus();
      box.select();
    }
    else if (event.key === 's' && view === 'form') press('btn-form-save');
    else if (event.key === 'k') { event.preventDefault(); openPalette(commands()); }
    else if (event.key === 'o') { event.preventDefault(); el('btn-open').click(); }
    else if (event.key === 'p') { event.preventDefault(); printData(); }
    else if (event.key === 'z') { event.preventDefault(); el('btn-undo').click(); }
  });
}

function commands() {
  return paletteEntries(menus).filter((entry) => entry.enabled());
}

function wireMenus() {
  const has = {
    table: () => Boolean(sheet.table),
    copied: () => Boolean(copied),
    selected: () => Boolean(selected),
    report: () => Boolean(lastReport),
    database: () => Boolean(sheet?.database),
  };
  menus = tablesMenus({
    view: () => view,
    has,
    actions: {
      newDatabase: () => el('btn-new').click(),
      open: () => el('btn-open').click(),
      close: () => el('btn-close').click(),
      importFile, exportData, exportOdb: () => exportOdb(), reportToText,
      saveAs: () => saveAs(), saveAll: () => saveAll(),
      relationships: () => relationships(),
      newFolder: () => newFolder(),
      preview: (mode) => setPreview(mode), previewMode: () => settings.preview,
      digitalSignature: () => digitalSignature(),
      newTableView: () => { setView('views'); if (sheet.table) editTableView(); },
      queryDesign: () => startDesign(emptyDesign(), 'query'), querySql: () => startSql('query'),
      viewDesign: () => startDesign(emptyDesign(), 'view'), viewSimple: () => startSql('view'),
      edit: () => editSelected(), openObject: () => openDatabaseObject(),
      tableWizard: () => tableWizard(), queryWizard: () => queryWizard(),
      databaseProperties: () => databaseProperties(), advancedSettings: () => advancedSettings(), tableFilter: () => tableFilter(), exportArchive, importArchive,
      print: () => printData(), prepareForSharing,
      undo: () => el('btn-undo').click(),
      cutTable: () => copyTable(true), copyTable: () => copyTable(false), pasteTable, selectAll, copyRows,
      rename: renameSelected, remove: removeSelected, saveView, saveQuery,
      setView, showCategory, newTable: () => el('btn-new-table').click(), formWizard, reportWizard, addRow,
      settings: () => openSettings(),
      sortObjects: (descending) => { objectsDescending = descending; redraw(); },
      objectsDescending: () => objectsDescending,
      refresh: () => guarded('Could not read the tables again', () => sheet.afterSchemaChange()),
      toggleBar, barShown: (which) => settings.bars[which] !== false,
      safeMode: () => restartInSafeMode(), inSafeMode: () => safeMode || runtime.ephemeral,
      customize: async () => {
        const next = await customizeDialog(menus, settings.keyboard);
        if (!next) return;
        settings.keyboard = applyShortcuts(menus, next);
        saveSettings();
        toast('Shortcuts saved');
      },
      help: () => openHelp(),
      palette: () => openPalette(commands()),
      about: () => aboutDialog({ name: 'GRT Tables', version: runtime.version }),
      licences: () => licencesDialog({ name: 'GRT Tables' }),
      // A Tables archive found is imported, which asks where its database goes.
      everywhere: () => searchEverywhere({ kind: 'tables', open: (path) => importArchive(path), toast }),
    },
  });
  addWindowMenu(menus, tabs);
  createMenubar(el('menubar'), menus);
  tabs.install().catch(() => {});
  window.__TAURI__?.event?.listen?.(SAVE_ALL, (event) => saveAllArrived(event?.payload?.labels))?.catch?.(() => {});
  settings.keyboard = applyShortcuts(menus, settings.keyboard);
  installHelp({ name: 'GRT Tables', about: 'database', menus });
}

// Base's objects: saved queries, forms and reports

/** Asks for a name, with a hint of what it is for; null when cancelled. */
async function askName(title, value, hint = '') {
  const confirmed = await showPanel(title, `
    <label>Name<input data-field="name" value="${escapeHtml(value ?? '')}"></label>
    ${hint ? `<p class="hint">${escapeHtml(hint)}</p>` : ''}`, 'OK');
  if (!confirmed) return null;
  const name = String(readFields().name ?? '').trim();
  const problem = checkName(name);
  if (problem) {
    await io.notify(problem, title);
    return null;
  }
  return name;
}

async function openObject(kind, name) {
  // One just saved may not be in the list drawn a moment ago.
  if (!saved[kind].some((o) => o.name === name)) saved[kind] = await sheet.objects(kind);
  const entry = saved[kind].find((o) => o.name === name);
  if (!entry) return;
  selected = { kind, name };
  showCategory(`${kind === 'query' ? 'querie' : kind}s`);
  if (kind === 'query') {
    if (entry.design) {
      await startDesign(entry.design, 'query', { ask: false });
    } else {
      queryDesign = null;
      designFor = 'query';
      setView('query');
      el('query-input').value = entry.sql ?? '';
    }
    await runQuery();
    return;
  }
  if (!sheet.tables.some((t) => t.name === entry.table)) {
    await io.notify(`The table ${entry.table ?? ''} it shows is not in this database.`, `Cannot open ${name}`);
    return;
  }
  await sheet.showTable(entry.table);
  if (kind === 'form') {
    currentForm = entry;
    setView('form');
  } else {
    reportDefinition = { title: '', groupBy: '', sortBy: '', descending: false, columns: [], totals: {}, chart: true, ...entry };
    setView('report');
  }
}

async function saveQuery() {
  const sql = el('query-input').value.trim();
  if (!sql) {
    await io.notify('Write a query in the Query view first.', 'Save query');
    return;
  }
  const name = await askName('Save query', selected?.kind === 'query' ? selected.name : '', 'Saved queries are kept in the database and listed on the left.');
  if (!name || !await mayTake('query', name, selected?.kind === 'query' ? selected.name : null)) return;
  await guarded('Could not save the query', async () => {
    await sheet.saveObject('query', name, queryDesign ? { sql, design: queryDesign } : { sql });
    selected = { kind: 'query', name };
    toast('Saved');
  });
}

async function saveView() {
  const sql = el('query-input').value.trim().replace(/;\s*$/, '');
  if (!/^(SELECT|WITH)\b/i.test(sql) || sql.includes(';')) {
    await io.notify('A view is one SELECT query. Write it in the Query view first.', 'Create as view');
    return;
  }
  const editing = designFor === 'view' && selected?.kind === 'table' && sheet.tables.find((t) => t.name === selected.name)?.kind === 'view';
  const name = await askName('Create as view', editing ? selected.name : '', 'A view is opened like a table, and always shows what the query finds now.');
  if (!name) return;
  const existing = sheet.tables.find((t) => t.name === name);
  if (existing && existing.kind !== 'view') {
    await io.notify(`${name} is a table already.`, 'Create as view');
    return;
  }
  if (existing && !await io.confirm(`Replace the view ${name} with this query?`, 'Create as view')) return;
  await guarded('Could not create the view', async () => {
    await sheet.runSchema(`${existing ? `DROP VIEW ${quoteIdent(name)};\n` : ''}CREATE VIEW ${quoteIdent(name)} AS ${sql};`);
    // The drawing of a view made in View Design is kept beside it, for the next edit.
    if (queryDesign) await sheet.saveObject('viewdesign', name, { design: queryDesign, sql });
    else if (existing) await sheet.deleteObject('viewdesign', name).catch(() => {});
    selected = { kind: 'table', name };
    toast(`The view ${name} is in the list of tables`);
  });
}

// Insert › Query (Design View), View Design and View (Simple)

/** Edit › Edit: the chosen object opened to be changed, a table in Design and a view in View Design. */
async function editSelected() {
  if (!selected) return;
  if (selected.kind !== 'table') {
    await openObject(selected.kind, selected.name);
    return;
  }
  const entry = sheet.tables.find((t) => t.name === selected.name);
  if (!entry) return;
  if (entry.kind === 'view') {
    await editView(entry.name);
    return;
  }
  designing = null;
  await sheet.showTable(entry.name);
  setView('design');
}

/** Edit › Open Database Object: any table, view, query, form or report, chosen by name. */
async function openDatabaseObject() {
  const groups = [
    ['Tables and views', sheet.tables.filter((t) => !isOwnTable(t.name)).map((t) => ['table', t.name])],
    ['Queries', saved.query.map((q) => ['query', q.name])],
    ['Forms', saved.form.map((f) => ['form', f.name])],
    ['Reports', saved.report.map((r) => ['report', r.name])],
  ].filter(([, list]) => list.length);
  if (!groups.length) {
    await io.notify('This database holds nothing yet.', 'Open Database Object');
    return;
  }
  const all = groups.flatMap(([, list]) => list);
  let at = -1;
  const html = groups.map(([label, list]) => `<optgroup label="${escapeHtml(label)}">${list.map(([, name]) => { at += 1; return `<option value="${at}">${escapeHtml(name)}</option>`; }).join('')}</optgroup>`).join('');
  if (!await showPanel('Open Database Object', `<label>Object<select data-field="object">${html}</select></label>`, 'Open')) return;
  const [kind, name] = all[Number(readFields().object)] ?? [];
  if (!kind) return;
  if (kind !== 'table') {
    await openObject(kind, name);
    return;
  }
  selected = { kind: 'table', name };
  designing = null;
  await sheet.showTable(name);
  setView('data');
}

/** Starts Design View on a design, reading the tables it uses. */
async function startDesign(design = emptyDesign(), purpose = 'query', { ask = true } = {}) {
  queryDesign = cleanDesign(design);
  designFor = purpose;
  designSchemas.clear();
  setView('query');
  await readDesignSchemas();
  drawQueryDesign();
  if (ask && !queryDesign.tables.length) await addDesignTable();
}

/** SQL View for a new query or view, the design put away. */
function startSql(purpose = 'query') {
  queryDesign = null;
  designFor = purpose;
  setView('query');
  el('query-input').value = '';
  drawQueryDesign();
  el('query-input').focus();
}

async function readDesignSchemas() {
  for (const t of queryDesign?.tables ?? []) {
    if (designSchemas.has(t.name)) continue;
    designSchemas.set(t.name, await io.tableSchema(t.name).catch(() => null));
  }
}

const designOptions = () => ({ appendAlias: dbSettings.appendAlias, asBeforeAlias: dbSettings.asBeforeAlias, crlf: dbSettings.crlf });
const columnsOfDesigned = (alias) => {
  const table = queryDesign.tables.find((t) => t.alias === alias);
  return (designSchemas.get(table?.name)?.columns ?? []).slice(0, 500).map((c) => c.name);
};

/** The SQL the design makes, in the SQL box below it; a criterion that cannot be read is said there. */
function syncDesignSql() {
  const note = el('query-note');
  try {
    el('query-input').value = designSql(queryDesign, designOptions());
    note.className = 'dim';
    note.textContent = designFor === 'view' ? 'View Design: Save as view… keeps it as a view' : '';
  } catch (error) {
    note.className = 'warning';
    note.textContent = error.message;
  }
}

function drawQueryDesign() {
  const host = el('query-design');
  const on = Boolean(queryDesign);
  host.classList.toggle('hidden', !on);
  el('query-input').readOnly = on;
  el('btn-query-design').setAttribute('aria-pressed', String(on));
  if (!on) {
    host.replaceChildren();
    el('query-note').textContent = designFor === 'view' ? 'View (Simple): write the SELECT, then Save as view…' : '';
    el('query-note').className = 'dim';
    return;
  }
  const active = document.activeElement?.closest?.('#query-design') ? document.activeElement : null;
  const focused = active ? ['act', 'part', 'at', 'row', 'alias', 'column'].map((k) => active.dataset[k] ?? '').join('|') : null;
  const caret = typeof active?.selectionStart === 'number' ? active.selectionStart : null;
  const e = escapeHtml;
  const options = (list, chosen) => list.map(([value, label]) => `<option value="${e(value)}"${value === chosen ? ' selected' : ''}>${e(label)}</option>`).join('');
  const d = queryDesign;
  const tables = d.tables.map((t) => `<section class="qd-table" aria-label="${e(t.alias)}"><header><span>${e(t.alias)}${t.alias !== t.name ? ` <span class="dim">${e(t.name)}</span>` : ''}</span>
    <button data-act="remove-table" data-alias="${e(t.alias)}" aria-label="Remove ${e(t.alias)}" title="Remove the table">×</button></header>
    <div class="qd-columns">${['*', ...columnsOfDesigned(t.alias)].map((c) => `<button data-act="add-column" data-alias="${e(t.alias)}" data-column="${e(c)}" title="Add to the grid">${e(c === '*' ? '* (every column)' : c)}</button>`).join('')}</div></section>`).join('');
  const joins = d.joins.map((j, i) => `<span class="qd-join">${e(`${j.left.table}.${j.left.column} = ${j.right.table}.${j.right.column}`)}
    <select data-part="join-type" data-at="${i}" aria-label="Kind of join">${options(JOIN_TYPES, j.type)}</select>
    <button data-act="remove-join" data-at="${i}" aria-label="Remove the join">×</button></span>`).join('');
  const rows = criteriaRows(d);
  const cell = (render) => d.fields.map((f, i) => `<td>${render(f, i)}</td>`).join('');
  const aliases = d.tables.map((t) => [t.alias, t.alias]);
  const grid = d.fields.length ? `<table class="qd-grid"><tbody>
    <tr><th scope="row">Field</th>${cell((f, i) => `<select data-part="column" data-at="${i}" aria-label="Field ${i + 1}">${options(['*', ...columnsOfDesigned(f.table)].map((c) => [c, c]), f.column)}</select>`)}</tr>
    <tr><th scope="row">Alias</th>${cell((f, i) => `<input data-part="alias" data-at="${i}" value="${e(f.alias)}" aria-label="Alias of field ${i + 1}">`)}</tr>
    <tr><th scope="row">Table</th>${cell((f, i) => `<select data-part="table" data-at="${i}" aria-label="Table of field ${i + 1}">${options(aliases, f.table)}</select>`)}</tr>
    <tr><th scope="row">Sort</th>${cell((f, i) => `<select data-part="sort" data-at="${i}" aria-label="Sort of field ${i + 1}">${options([['', '(not sorted)'], ['ASC', 'ascending'], ['DESC', 'descending']], f.sort)}</select>`)}</tr>
    <tr><th scope="row">Visible</th>${cell((f, i) => `<input type="checkbox" data-part="visible" data-at="${i}"${f.visible ? ' checked' : ''} aria-label="Field ${i + 1} visible">`)}</tr>
    <tr><th scope="row">Function</th>${cell((f, i) => `<select data-part="fn" data-at="${i}" aria-label="Function of field ${i + 1}">${options(FUNCTIONS, f.fn)}</select>`)}</tr>
    ${Array.from({ length: rows }, (_, k) => `<tr><th scope="row">${k === 0 ? 'Criterion' : 'Or'}</th>${cell((f, i) => `<input data-part="criteria" data-at="${i}" data-row="${k}" value="${e(f.criteria[k] ?? '')}" aria-label="${k === 0 ? 'Criterion' : `Or ${k}`} of field ${i + 1}">`)}</tr>`).join('')}
    <tr><th scope="row"></th>${cell((f, i) => `<button data-act="left" data-at="${i}" aria-label="Move field ${i + 1} left"${i === 0 ? ' disabled' : ''}>←</button><button data-act="right" data-at="${i}" aria-label="Move field ${i + 1} right"${i === d.fields.length - 1 ? ' disabled' : ''}>→</button><button data-act="remove-field" data-at="${i}" aria-label="Remove field ${i + 1}">×</button>`)}</tr>
    </tbody></table>` : '<p class="hint">Choose a column of a table above to add it to the grid.</p>';
  host.innerHTML = `<div class="qd-tables">${tables}</div>
    <div class="qd-bar"><button data-act="add-table">Add Table or Query…</button><button data-act="add-join"${d.tables.length < 2 ? ' disabled' : ''}>Add Join…</button>
      <label class="inline"><input type="checkbox" data-part="distinct"${d.distinct ? ' checked' : ''}> Distinct Values</label>
      <label class="inline">Limit <input data-part="limit" value="${e(d.limit)}" inputmode="numeric" size="6"></label></div>
    ${joins ? `<div class="qd-joins">${joins}</div>` : ''}
    ${grid}`;
  if (focused !== null) {
    const match = [...host.querySelectorAll('button, input, select')].find((n) => ['act', 'part', 'at', 'row', 'alias', 'column'].map((k) => n.dataset[k] ?? '').join('|') === focused);
    match?.focus();
    if (caret !== null && typeof match?.setSelectionRange === 'function') match.setSelectionRange(caret, caret);
  }
  syncDesignSql();
}

/** The Criterion and Or rows the grid shows: those filled and one more, three at least. */
const criteriaRows = (d) => Math.min(10, Math.max(3, ...d.fields.map((f) => {
  let n = f.criteria.length;
  while (n && !f.criteria[n - 1]) n -= 1;
  return n + 1;
})));

/** A change made in the design, from a control of the pane: the grid is drawn again only when its shape changes, so focus stays. */
function designChanged(node) {
  const d = queryDesign;
  if (!d) return;
  const rowsBefore = criteriaRows(d);
  const at = Number(node.dataset.at);
  const field = d.fields[at];
  switch (node.dataset.part) {
    case 'alias': field.alias = node.value.slice(0, 200); break;
    case 'criteria': field.criteria[Number(node.dataset.row)] = node.value.slice(0, 1000); break;
    case 'limit': d.limit = /^\d{1,9}$/.test(node.value.trim()) ? node.value.trim() : ''; break;
    case 'column': field.column = node.value; break;
    case 'table':
      field.table = node.value;
      if (field.column !== '*' && !columnsOfDesigned(field.table).includes(field.column)) field.column = '*';
      break;
    case 'sort': field.sort = node.value; break;
    case 'visible': field.visible = node.checked; break;
    case 'fn': field.fn = node.value; break;
    case 'distinct': d.distinct = node.checked; break;
    case 'join-type': d.joins[at].type = node.value; break;
    default: return;
  }
  if (node.dataset.part === 'table' || criteriaRows(d) !== rowsBefore) drawQueryDesign();
  else syncDesignSql();
}

async function designAction(button) {
  const d = queryDesign;
  const at = Number(button.dataset.at);
  switch (button.dataset.act) {
    case 'add-table': await addDesignTable(); return;
    case 'add-join': await addDesignJoin(); return;
    case 'remove-table': queryDesign = removeTable(d, button.dataset.alias); break;
    case 'add-column': if (d.fields.length < 100) d.fields.push(newField(button.dataset.alias, button.dataset.column)); break;
    case 'remove-join': d.joins.splice(at, 1); break;
    case 'remove-field': d.fields.splice(at, 1); break;
    case 'left': [d.fields[at - 1], d.fields[at]] = [d.fields[at], d.fields[at - 1]]; break;
    case 'right': [d.fields[at + 1], d.fields[at]] = [d.fields[at], d.fields[at + 1]]; break;
    default: return;
  }
  drawQueryDesign();
}

/** Add Table or Query: a table or view of the database into the design, joined to the others by its relationships. */
async function addDesignTable() {
  const names = sheet.tables.filter((t) => !isOwnTable(t.name));
  if (!names.length) {
    await io.notify('This database has no tables yet.', 'Add Table or Query');
    return;
  }
  if (!await showPanel('Add Table or Query', `<label>Table or view<select data-field="table">${tableOptions(sheet.table)}</select></label>`, 'Add')) return;
  const name = readFields().table;
  if (!names.some((t) => t.name === name)) return;
  if (!designSchemas.has(name)) designSchemas.set(name, await io.tableSchema(name).catch(() => null));
  const keys = new Map([...designSchemas].map(([table, schema]) => [table, schema?.foreignKeys ?? []]));
  queryDesign = addTable(queryDesign, name, keys);
  drawQueryDesign();
}

/** Add Join: two columns of the design's tables, and the kind of join. */
async function addDesignJoin() {
  const d = queryDesign;
  const columns = d.tables.flatMap((t) => columnsOfDesigned(t.alias).map((c) => [`${t.alias}\u0000${c}`, `${t.alias}.${c}`]));
  const options = (chosen) => columns.map(([value, label], i) => `<option value="${i}"${i === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
  const firstOther = columns.findIndex(([value]) => !value.startsWith(`${d.tables[0].alias}\u0000`));
  const confirmed = await showPanel('Add Join', `
    <label>Column<select data-field="left">${options(0)}</select></label>
    <label>Equals the column<select data-field="right">${options(Math.max(0, firstOther))}</select></label>
    <label>Kind<select data-field="type">${JOIN_TYPES.map(([id, label]) => `<option value="${id}">${escapeHtml(label)}</option>`).join('')}</select></label>`, 'Add');
  if (!confirmed) return;
  const fields = readFields();
  const [left, right] = [columns[Number(fields.left)]?.[0], columns[Number(fields.right)]?.[0]].map((v) => v?.split('\u0000'));
  if (!left || !right || left[0] === right[0]) {
    await io.notify('A join goes between two different tables.', 'Add Join');
    return;
  }
  d.joins.push({ left: { table: left[0], column: left[1] }, right: { table: right[0], column: right[1] }, type: JOIN_TYPES.some(([id]) => id === fields.type) ? fields.type : 'INNER' });
  drawQueryDesign();
}

/** The Design View button: the design drawn again, or put away for SQL View. */
async function toggleDesign() {
  if (queryDesign) {
    lastDesign = { design: queryDesign, sql: el('query-input').value };
    queryDesign = null;
    el('query-input').readOnly = false;
    drawQueryDesign();
    return;
  }
  const sql = el('query-input').value.trim();
  if (lastDesign && lastDesign.sql.trim() === sql) {
    await startDesign(lastDesign.design, designFor, { ask: false });
    return;
  }
  if (sql && !await io.confirm('Design View draws only a query made in it, and this one was written by hand. Start a new design in its place?', 'Design View')) return;
  await startDesign(emptyDesign(), designFor);
}

/** Opens a view in View Design when it was drawn there, otherwise its SELECT in SQL View. */
async function editView(name) {
  const kept = (await sheet.objects('viewdesign')).find((v) => v.name === name);
  const described = await io.tableSchema(name).catch(() => null);
  const sql = /\bAS\s+([\s\S]*)$/i.exec(described?.sql ?? '')?.[1]?.trim() ?? '';
  selected = { kind: 'table', name };
  if (kept?.design && String(kept.sql ?? '').trim() === sql.replace(/;\s*$/, '')) {
    await startDesign(kept.design, 'view', { ask: false });
  } else {
    startSql('view');
    el('query-input').value = sql;
  }
}

async function saveFormAs() {
  if (!sheet.table) return;
  const name = await askName('Save form', currentForm?.name ?? sheet.table);
  if (!name || !await mayTake('form', name, currentForm?.name)) return;
  const body = { table: sheet.table, fields: currentForm?.table === sheet.table ? currentForm.fields ?? [] : [] };
  await guarded('Could not save the form', async () => {
    await sheet.saveObject('form', name, body);
    currentForm = { name, ...body };
    selected = { kind: 'form', name };
    toast('Saved');
  });
}

async function saveReport() {
  if (!sheet.table) return;
  const name = await askName('Save report', selected?.kind === 'report' ? selected.name : reportDefinition.title || sheet.table);
  if (!name || !await mayTake('report', name, selected?.kind === 'report' ? selected.name : null)) return;
  await guarded('Could not save the report', async () => {
    await sheet.saveObject('report', name, { ...reportDefinition, table: sheet.table });
    selected = { kind: 'report', name };
    toast('Saved');
  });
}

const tableOptions = (chosen) => sheet.tables.filter((t) => !isOwnTable(t.name))
  .map((t) => `<option value="${escapeHtml(t.name)}"${t.name === chosen ? ' selected' : ''}>${escapeHtml(t.name)}</option>`).join('');

/** File › Wizards › Table: a sample table and the fields wanted of it, then the designer to finish it. */
async function tableWizard() {
  const samples = sampleTables();
  const all = samples.flatMap((g) => g.tables);
  const html = samples.map((g) => `<optgroup label="${escapeHtml(g.category)}">${g.tables.map((t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join('')}</optgroup>`).join('');
  if (!await showPanel('Table Wizard', `<label>Sample table<select data-field="sample">${html}</select></label>
    <p class="hint">The fields come next, then the designer shows the table before it is made.</p>`, 'Next')) return;
  const sample = all.find((t) => t.name === readFields().sample);
  if (!sample) return;
  const confirmed = await showPanel('Table Wizard', `
    <label>Name<input data-field="name" value="${escapeHtml(sample.name)}"></label>
    <p class="hint">${escapeHtml(sample.fields[0].name)} is the key. Untick the fields to leave out.</p>
    ${sample.fields.slice(1).map((f, i) => `<label class="inline"><input type="checkbox" data-field="field_${i}" checked> ${escapeHtml(f.name)}</label>`).join('')}`, 'Design');
  if (!confirmed) return;
  const fields = readFields();
  const chosen = sample.fields.slice(1).filter((_, i) => fields[`field_${i}`]).map((f) => f.name);
  designing = sampleDesign(sample, chosen, String(fields.name ?? '').trim() || sample.name);
  setView('design');
}

/** File › Wizards › Query: a table, its fields, an order and a condition, drawn in Design View. */
async function queryWizard() {
  if (!sheet.tables.some((t) => !isOwnTable(t.name))) {
    await io.notify('Make a table first.', 'Query Wizard');
    return;
  }
  if (!await showPanel('Query Wizard', `<label>Table<select data-field="table">${tableOptions(sheet.table)}</select></label>`, 'Next')) return;
  const table = readFields().table;
  const described = await io.tableSchema(table).catch(() => null);
  if (!described) return;
  const names = described.columns.map((c) => c.name);
  const options = (blank) => `${blank ? `<option value="">${escapeHtml(blank)}</option>` : ''}${names.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('')}`;
  const confirmed = await showPanel('Query Wizard', `
    <p class="hint">The fields it shows. Untick those to leave out.</p>
    ${names.map((n, i) => `<label class="inline"><input type="checkbox" data-field="field_${i}" checked> ${escapeHtml(n)}</label>`).join('')}
    <label>Sort by<select data-field="sortBy">${options('(not sorted)')}</select></label>
    <label class="inline"><input type="checkbox" data-field="descending"> Descending</label>
    <label>Only rows where<select data-field="filterColumn">${options('(every row)')}</select></label>
    <label>is<input data-field="filter" placeholder="= 'Rome', > 10, LIKE 'A*', IS NULL"></label>`, 'Design');
  if (!confirmed) return;
  const fields = readFields();
  const chosen = names.filter((_, i) => fields[`field_${i}`]);
  const design = wizardDesign({ table, fields: chosen.length === names.length ? ['*'] : chosen, sortBy: fields.sortBy, descending: fields.descending, filterColumn: fields.filterColumn, filter: fields.filter ?? '' });
  await startDesign(design, 'query', { ask: false });
  await runQuery();
}

/** The form wizard: a table, the fields it shows and their order, and a name. */
async function formWizard() {
  if (!sheet.tables.some((t) => !isOwnTable(t.name))) {
    await io.notify('Make a table first.', 'New form');
    return;
  }
  if (!await showPanel('New form', `<label>Table<select data-field="table">${tableOptions(sheet.table)}</select></label>`, 'Next')) return;
  const table = readFields().table;
  const described = await io.tableSchema(table);
  const confirmed = await showPanel('New form', `
    <label>Name<input data-field="name" value="${escapeHtml(table)}"></label>
    <p class="hint">The fields it shows, one under the other. Untick those it should leave out.</p>
    ${described.columns.map((c, i) => `<label class="inline"><input type="checkbox" data-field="field_${i}" checked> ${escapeHtml(c.name)}</label>`).join('')}`, 'Create');
  if (!confirmed) return;
  const fields = readFields();
  const name = String(fields.name ?? '').trim() || table;
  const chosen = described.columns.filter((_, i) => fields[`field_${i}`]).map((c) => c.name);
  if (!await mayTake('form', name)) return;
  await guarded('Could not save the form', async () => {
    await sheet.saveObject('form', name, { table, fields: chosen });
    await openObject('form', name);
  });
}

/** The report wizard: a table, how it is grouped and sorted, what is totalled, and a name. */
async function reportWizard() {
  if (!sheet.tables.some((t) => !isOwnTable(t.name))) {
    await io.notify('Make a table first.', 'New report');
    return;
  }
  if (!await showPanel('New report', `<label>Table<select data-field="table">${tableOptions(sheet.table)}</select></label>`, 'Next')) return;
  const table = readFields().table;
  const described = await io.tableSchema(table);
  const names = described.columns.map((c) => c.name);
  const numeric = described.columns.filter((c) => /INT|REAL|FLOA|DOUB|NUM|DEC/i.test(c.type ?? '')).map((c) => c.name);
  const option = (value, label) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`;
  const confirmed = await showPanel('New report', `
    <label>Name<input data-field="name" value="${escapeHtml(table)}"></label>
    <label>Group by<select data-field="groupBy">${option('', '(no groups)')}${names.map((c) => option(c, c)).join('')}</select></label>
    <label>Sort by<select data-field="sortBy">${option('', '(as stored)')}${names.map((c) => option(c, c)).join('')}</select></label>
    ${numeric.map((c, i) => `<label>${escapeHtml(c)}<select data-field="total_${i}">${option('', 'No total')}${Object.entries(TOTALS).map(([k, l]) => option(k, l)).join('')}</select></label>`).join('')}
    <label class="inline"><input type="checkbox" data-field="chart" checked> A chart of the totals by group</label>`, 'Create');
  if (!confirmed) return;
  const fields = readFields();
  const name = String(fields.name ?? '').trim() || table;
  if (!await mayTake('report', name)) return;
  const totals = Object.fromEntries(numeric.map((c, i) => [c, fields[`total_${i}`]]).filter(([, fn]) => fn));
  const body = { table, title: name, groupBy: fields.groupBy ?? '', sortBy: fields.sortBy ?? '', descending: false, columns: [], totals, chart: Boolean(fields.chart) };
  await guarded('Could not save the report', async () => {
    await sheet.saveObject('report', name, body);
    await openObject('report', name);
  });
}

/** The report as an OpenDocument text, ready for Paper. */
async function reportToText() {
  if (!lastReport) {
    await io.notify('Open a report first, in the Report view.', 'Report as a text document');
    return;
  }
  const destination = await io.pickToSave(`${lastReport.title || 'report'}.odt`, io.FILTERS.odt, 'Save the report');
  if (!destination) return;
  await guarded('Could not save the report', async () => {
    const { entries } = writeOdt(reportDocument(lastReport, reportDefinition));
    await writePackage(io.withExtension(destination, 'odt'), entries);
    toast('Saved. It opens in GRT Paper.');
  });
}

/** A table under another name, with its forms, reports and views, and every table pointing at it. */
async function moveTable(from, to) {
  await sheet.runSchema(renameTableSql(from, to));
  for (const kind of ['form', 'report', 'tableview']) {
    for (const { name: own, ...body } of (await sheet.objects(kind)).filter((o) => o.table === from)) await sheet.saveObject(kind, own, { ...body, table: to });
  }
}

/** Whether an object may take a name: asked when another one has it already. */
async function mayTake(kind, name, own = null) {
  if (name === own || !(await sheet.objects(kind)).some((o) => o.name === name)) return true;
  return io.confirm(`There is a ${kind} called ${name} already. Replace it?`, 'Save');
}

async function renameSelected() {
  if (!selected) return;
  if (selected.kind === 'folder') {
    await renameFolder();
    return;
  }
  const foldered = ['form', 'report'].includes(selected.kind);
  const name = await askName(`Rename ${selected.name}`, selected.name, foldered ? 'A folder\'s name and a slash before the name put it in that folder, as Invoices/Monthly.' : '');
  if (!name || name === selected.name) return;
  if (foldered && name.split('/').some((part) => !part.trim())) {
    await io.notify('Each folder of the path needs a name.', 'Rename');
    return;
  }
  await guarded('Could not rename it', async () => {
    if (selected.kind === 'table') {
      await moveTable(selected.name, name);
      await sheet.showTable(name);
    } else {
      await sheet.renameObject(selected.kind, selected.name, name);
    }
    selected = { ...selected, name };
  });
}

/** A folder renamed, and every form or report in it with it. */
async function renameFolder() {
  const [kind, ...rest] = selected.name.split('/');
  const path = rest.join('/');
  const leaf = await askName(`Rename the folder ${path}`, path.split('/').pop());
  if (!leaf || leaf.includes('/')) return;
  const next = [...path.split('/').slice(0, -1), leaf].join('/');
  if (next === path) return;
  await guarded('Could not rename the folder', async () => {
    for (const entry of saved[kind].filter((e) => e.name.startsWith(`${path}/`))) await sheet.renameObject(kind, entry.name, `${next}/${entry.name.slice(path.length + 1)}`);
    for (const f of saved.folder.filter((e) => e.name === selected.name || e.name.startsWith(`${selected.name}/`))) {
      await sheet.renameObject('folder', f.name, `${kind}/${next}${f.name.slice(selected.name.length)}`);
    }
    selected = { kind: 'folder', name: `${kind}/${next}` };
  });
}

/** A folder deleted with everything in it, once confirmed. */
async function removeFolder() {
  const [kind, ...rest] = selected.name.split('/');
  const path = rest.join('/');
  const inside = saved[kind].filter((e) => e.name.startsWith(`${path}/`));
  const what = inside.length ? ` and the ${inside.length} ${kind}(s) in it` : '';
  if (!await io.confirm(`Delete the folder “${path}”${what}?`, 'Delete')) return;
  await guarded('Could not delete the folder', async () => {
    for (const entry of inside) await sheet.deleteObject(kind, entry.name);
    for (const f of saved.folder.filter((e) => e.name === selected.name || e.name.startsWith(`${selected.name}/`))) await sheet.deleteObject('folder', f.name);
    selected = null;
  });
}

/** Insert › Folder: a folder for forms or reports, at the top or inside another. */
async function newFolder() {
  const kind = category === 'reports' || selected?.kind === 'report' || selected?.name?.startsWith?.('report/') ? 'report' : 'form';
  const inside = selected?.kind === 'folder' && selected.name.startsWith(`${kind}/`) ? selected.name.slice(kind.length + 1) : '';
  const confirmed = await showPanel('New Folder', `
    <label class="inline"><input type="radio" name="folder-kind" data-field="kind" value="form"${kind === 'form' ? ' checked' : ''}> For forms</label>
    <label class="inline"><input type="radio" name="folder-kind" data-field="kind" value="report"${kind === 'report' ? ' checked' : ''}> For reports</label>
    <label>Name<input data-field="name"></label>
    ${inside ? `<p class="hint">Inside ${escapeHtml(inside)}.</p>` : ''}`, 'Create');
  if (!confirmed) return;
  const fields = readFields();
  const name = String(fields.name ?? '').trim();
  const problem = checkName(name) ?? (name.includes('/') ? 'A folder\'s name cannot hold a slash' : null);
  if (problem) {
    await io.notify(problem, 'New Folder');
    return;
  }
  const chosen = fields.kind === 'report' ? 'report' : 'form';
  const path = inside && chosen === kind ? `${inside}/${name}` : name;
  await guarded('Could not make the folder', async () => {
    await sheet.saveObject('folder', `${chosen}/${path}`, {});
    selected = { kind: 'folder', name: `${chosen}/${path}` };
    showCategory(chosen === 'report' ? 'reports' : 'forms');
  });
}

async function removeSelected() {
  if (!selected) return;
  if (selected.kind === 'folder') {
    await removeFolder();
    return;
  }
  const what = selected.kind === 'table' ? 'table, with every row in it' : selected.kind;
  if (!await io.confirm(`Delete the ${what} “${selected.name}”?`, 'Delete')) return;
  await guarded('Could not delete it', async () => {
    if (selected.kind === 'table') await sheet.dropTable(selected.name);
    else await sheet.deleteObject(selected.kind, selected.name);
    selected = null;
  });
}

function copyTable(cut) {
  if (!sheet.table) return;
  copied = { name: sheet.table, cut };
  toast(cut ? 'Cut: paste it to move it' : 'Copied');
}

/** Pastes the table on the clipboard as Base's copy-table wizard does: with its rows, empty, as a view, or into a table. */
async function pasteTable() {
  if (!copied) return;
  const source = copied.name;
  const confirmed = await showPanel('Paste table', `
    <label>Name<input data-field="name" value="${escapeHtml(`${source}_copy`)}"></label>
    <label class="inline"><input type="radio" name="how" data-field="how_both" checked> Definition and data</label>
    <label class="inline"><input type="radio" name="how" data-field="how_definition"> Definition only</label>
    <label class="inline"><input type="radio" name="how" data-field="how_view"> As a view</label>
    <label class="inline"><input type="radio" name="how" data-field="how_append"> Append its rows to the table named above</label>`, 'Paste');
  if (!confirmed) return;
  const fields = readFields();
  const name = String(fields.name ?? '').trim();
  const problem = checkName(name);
  if (problem) {
    await io.notify(problem, 'Paste table');
    return;
  }
  await guarded('Could not paste the table', async () => {
    if (fields.how_view) {
      await sheet.runSchema(`CREATE VIEW ${quoteIdent(name)} AS SELECT * FROM ${quoteIdent(source)};`);
    } else if (fields.how_append) {
      const target = await io.tableSchema(name);
      const from = await io.tableSchema(source);
      const common = from.columns.map((c) => c.name).filter((c) => target.columns.some((t) => t.name === c));
      await sheet.runSchema(`INSERT INTO ${quoteIdent(name)} (${common.map(quoteIdent).join(', ')}) SELECT ${common.map(quoteIdent).join(', ')} FROM ${quoteIdent(source)};`);
    } else if (copied.cut && fields.how_both) {
      // Moved, not copied: what points at the table follows it, and nothing is deleted.
      await moveTable(source, name);
    } else {
      const from = await io.tableSchema(source);
      const create = String(from.sql ?? '').replace(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?("(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|[^\s(]+)/i, `CREATE TABLE ${quoteIdent(name)}`);
      if (!/^CREATE TABLE/i.test(create)) throw new Error('That table cannot be copied');
      await sheet.runSchema(`${create};`);
      if (fields.how_both) await sheet.runSchema(`INSERT INTO ${quoteIdent(name)} SELECT * FROM ${quoteIdent(source)};`);
    }
    if (copied.cut && !fields.how_view && !fields.how_both) {
      const pointing = [...new Set((await allKeys()).filter((k) => k.table.toLowerCase() === source.toLowerCase() && k.child !== source).map((k) => k.child))];
      const warning = pointing.length ? ` Rows of ${pointing.join(', ')} point at it, and may be deleted or refused with it.` : '';
      if (await io.confirm(`Delete ${source} now that it has been moved?${warning}`, 'Cut table')) await sheet.dropTable(source);
    }
    copied = null;
    await sheet.showTable(name);
  });
}

function selectAll() {
  if (!sheet.table) return;
  allRowsSelected = true;
  setView('data');
}

/** The rows on show, or the one chosen, as tab-separated text on the clipboard. */
async function copyRows() {
  const page = sheet.page;
  if (!page) return;
  const rows = allRowsSelected ? page.rows : page.rows.filter((row) => row[0] === sheet.selectedRow);
  const text = [sheet.displayColumns, ...rows.map((row) => row.slice(1))].map((row) => row.map((v) => (v === null ? '' : String(v).replace(/[\t\n]/g, ' '))).join('\t')).join('\n');
  toast(await writeClipboard(text) ? `${rows.length} row(s) copied` : 'The rows could not be copied');
}

async function guarded(title, work) {
  try {
    await work();
  } catch (error) {
    await io.notify(String(error?.message ?? error), title);
  }
}

// The Views tab: kanban, gallery, calendar and a form to fill in

/** The views of the table shown now, each checked against its columns. */
async function viewsOfTable() {
  const columns = (sheet.schema?.columns ?? []).map((c) => c.name);
  return (await sheet.objects('tableview'))
    .map((stored) => ({ name: stored.name, view: cleanTableView(stored, columns) }))
    .filter((v) => v.view && v.view.table === sheet.table);
}

async function drawViews() {
  const token = ++viewsToken;
  const pick = el('tableview-pick');
  const host = el('tableview-host');
  const note = (text) => { if (token === viewsToken) el('tableview-note').textContent = text; };
  const editable = Boolean(sheet.table) && !sheet.readOnly;
  el('btn-tableview-new').disabled = !editable;
  if (!sheet.table || !sheet.schema) {
    pick.replaceChildren();
    el('btn-tableview-edit').disabled = el('btn-tableview-delete').disabled = true;
    host.replaceChildren(Object.assign(document.createElement('p'), { className: 'hint', textContent: 'Choose a table first.' }));
    note('');
    return;
  }
  const views = await viewsOfTable();
  if (token !== viewsToken) return;
  if (!views.some((v) => v.name === tableView)) tableView = views[0]?.name ?? null;
  pick.replaceChildren(...views.map((v) => Object.assign(document.createElement('option'), { value: v.name, textContent: `${v.name} (${VIEW_KINDS.find(([id]) => id === v.view.kind)[1]})`, selected: v.name === tableView })));
  el('btn-tableview-edit').disabled = el('btn-tableview-delete').disabled = !tableView || !editable;
  const chosen = views.find((v) => v.name === tableView);
  if (!chosen) {
    host.replaceChildren(Object.assign(document.createElement('p'), { className: 'hint', textContent: `No views of ${sheet.table} yet: New View… makes a board, a gallery, a calendar or a form of it.` }));
    note('');
    return;
  }
  if (!viewStates.has(chosen.name)) viewStates.set(chosen.name, {});
  await drawTableView(host, chosen.view, {
    read: (sql, params) => sheet.read(sql, params),
    change: (rowid, values) => guarded('Could not change that row', () => sheet.changeRow(rowid, values)),
    newRow: (preset) => openRecord(null, preset),
    addForm: (columns, fieldsHost) => addFromForm(columns, fieldsHost),
    openRow: (rowid) => openRecord(rowid),
    readOnly: sheet.readOnly,
    columns: sheet.schema.columns,
    state: viewStates.get(chosen.name),
    note,
    redraw: () => drawViews(),
    stale: () => token !== viewsToken,
    choose: showChoice,
    fields: readFields,
    escape: escapeHtml,
    inputFor,
  });
}

/** A row added from a form view, the required fields checked first as Advanced Settings say. */
async function addFromForm(columns, fieldsHost) {
  const values = valuesFrom(columns, readFormFields(fieldsHost));
  const missing = dbSettings.checkRequired ? missingRequired(columns, values) : [];
  if (missing.length) {
    await io.notify(`Fill in ${missing.join(', ')} first: the table needs ${missing.length === 1 ? 'it' : 'them'}.`, 'A required field is empty');
    return null;
  }
  try {
    return await sheet.addRow(values);
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Could not add that row');
    return null;
  }
}

/** One row of the table in a dialog, every field as the form shows it, saved when changed; with no rowid, a new row with some fields filled in. */
async function openRecord(rowid, preset = {}) {
  let record = { ...preset };
  if (rowid !== null) {
    const read = await sheet.read(`SELECT rowid AS "__rowid", * FROM ${quoteIdent(sheet.table)} WHERE rowid = ?`, [rowid]);
    const row = read?.rows?.[0];
    if (!row) return;
    record = Object.fromEntries(read.columns.map((n, i) => [n, row[i]]));
  }
  // Files show as their size and are changed in the Data view; a counter is left to the database.
  const columns = sheet.schema.columns.filter((c) => !/^«\d+ bytes»$/.test(String(record[c.name] ?? '')) && !(rowid === null && c.primaryKey && /INT/i.test(c.type ?? '')));
  const fields = columns.map((c) => `<label class="form-field"><span>${escapeHtml(c.name)}${c.notNull ? ' *' : ''}</span>${inputFor(c, record[c.name])}</label>`).join('');
  const answer = showPanel(rowid === null ? `New row of ${sheet.table}` : `Row ${rowid} of ${sheet.table}`, fields, sheet.readOnly ? null : rowid === null ? 'Add' : 'Save');
  const shown = readFormFields(el('panel-body'));
  if (!await answer) return;
  if (rowid === null) {
    await addFromForm(columns, el('panel-body'));
    return;
  }
  const now = readFormFields(el('panel-body'));
  const changes = valuesFrom(columns.filter((c) => now[c.name] !== shown[c.name]), now);
  if (Object.keys(changes).length) {
    await guarded('Could not save that row', async () => {
      if (!await sheet.changeRow(rowid, changes)) throw new Error(GONE);
    });
  }
}

/** New View or Edit: the kind of view, and the columns it is drawn by. */
async function editTableView(existing = null) {
  const columns = sheet.schema.columns;
  const options = (chosen, blank) => `${blank ? `<option value="">${escapeHtml(blank)}</option>` : ''}${columns.map((c) => `<option value="${escapeHtml(c.name)}"${c.name === chosen ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}`;
  const view = existing?.view ?? { kind: 'kanban', fields: [], groupBy: '', titleColumn: '', dateColumn: '', cover: '', heading: '', note: '' };
  const files = columns.filter((c) => /BLOB/i.test(c.type ?? ''));
  const dates = columns.filter((c) => /DATE|TIME/i.test(c.type ?? ''));
  const confirmed = await showPanel(existing ? `Edit ${existing.name}` : 'New View', `
    <label>Name<input data-field="name" value="${escapeHtml(existing?.name ?? '')}"></label>
    <label>Kind<select data-field="kind">${VIEW_KINDS.map(([id, label]) => `<option value="${id}"${id === view.kind ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></label>
    <label>Title of each card<select data-field="titleColumn">${options(view.titleColumn, '(the row number)')}</select></label>
    <label>Board: cards grouped by<select data-field="groupBy">${options(view.groupBy, '(choose a column)')}</select></label>
    <label>Calendar: rows placed by<select data-field="dateColumn">${options(view.dateColumn || dates[0]?.name, '(choose a column)')}</select></label>
    <label>Gallery: picture<select data-field="cover">${files.map((c) => `<option value="${escapeHtml(c.name)}"${c.name === view.cover ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}<option value=""${view.cover ? '' : ' selected'}>(none)</option></select></label>
    <label>Form: heading<input data-field="heading" value="${escapeHtml(view.heading)}"></label>
    <label>Form: words under it<input data-field="note" value="${escapeHtml(view.note)}"></label>
    <p class="hint">The fields shown on each card, or in the form:</p>
    <div class="check-list">${columns.map((c, i) => `<label class="inline"><input type="checkbox" data-field="field_${i}"${view.fields.includes(c.name) ? ' checked' : ''}> ${escapeHtml(c.name)}</label>`).join('')}</div>
    <p class="hint">A view changes nothing in the table: it is kept beside it, and in a .odb where LibreOffice leaves it alone.</p>`, existing ? 'Save' : 'Create');
  if (!confirmed) return;
  const fields = readFields();
  const name = String(fields.name ?? '').trim();
  const problem = checkName(name);
  if (problem) {
    await io.notify(problem, 'New View');
    return;
  }
  const body = cleanTableView({
    table: sheet.table, kind: fields.kind, groupBy: fields.groupBy, titleColumn: fields.titleColumn, dateColumn: fields.dateColumn,
    cover: fields.cover, heading: fields.heading, note: fields.note, fields: columns.filter((_, i) => fields[`field_${i}`]).map((c) => c.name),
  }, columns.map((c) => c.name));
  if (!body) return;
  await guarded('Could not keep the view', async () => {
    if (existing && existing.name !== name) await sheet.deleteObject('tableview', existing.name);
    await sheet.saveObject('tableview', name, body);
    viewStates.delete(name);
    tableView = name;
    setView('views');
  });
}

async function deleteTableView() {
  if (!tableView || !await io.confirm(`Delete the view “${tableView}”? The table and its rows stay as they are.`, 'Delete')) return;
  await guarded('Could not delete the view', () => sheet.deleteObject('tableview', tableView));
  viewStates.delete(tableView);
  tableView = null;
  drawViews();
}

// View › Preview

let previewToken = 0;

/** View › Preview: what the chosen object is, or the first of what it holds, under the lists. */
async function drawPreview() {
  const host = el('preview');
  const mode = settings.preview;
  const token = ++previewToken;
  host.hidden = mode === 'none' || !selected || !sheet?.database;
  if (host.hidden) {
    host.replaceChildren();
    return;
  }
  const stale = () => token !== previewToken;
  const e = escapeHtml;
  const line = (label, value) => `<dt>${e(label)}</dt><dd>${e(value)}</dd>`;
  const grid = (result) => (result?.rows?.length ? null : '<p class="hint">Nothing in it.</p>');
  let html = '';
  let table = null;
  const { kind, name } = selected;
  if (kind === 'table') {
    const entry = sheet.tables.find((t) => t.name === name);
    if (!entry) return;
    if (mode === 'info') {
      const described = await io.tableSchema(name).catch(() => null);
      const count = (await sheet.read(`SELECT COUNT(*) FROM ${quoteIdent(name)}`))?.rows?.[0]?.[0];
      html = `<dl class="properties">${line(entry.kind === 'view' ? 'View' : 'Table', name)}${line('Columns', (described?.columns ?? []).map((c) => c.name).join(', '))}${line('Rows', String(count ?? '?'))}
        ${entry.kind === 'view' ? line('Query', /\bAS\s+([\s\S]*)$/i.exec(described?.sql ?? '')?.[1] ?? '') : ''}</dl>`;
    } else {
      table = await sheet.read(`SELECT * FROM ${quoteIdent(name)} LIMIT 20`);
      html = grid(table) ?? '';
    }
  } else if (kind === 'query') {
    const entry = saved.query.find((q) => q.name === name);
    if (!entry) return;
    const sql = String(entry.sql ?? '').trim().replace(/;\s*$/, '');
    if (mode === 'info') html = `<dl class="properties">${line('Query', name)}<dt>SQL</dt><dd><pre>${e(sql)}</pre></dd></dl>`;
    else if (/^(SELECT|WITH)\b/i.test(sql) && !sql.includes(';')) {
      table = await sheet.read(`SELECT * FROM (${sql}) LIMIT 20`);
      html = table ? grid(table) ?? '' : `<p class="hint">${e(sheet.lastError ?? 'It does not run')}</p>`;
    } else html = '<p class="hint">This query changes the database: run it in the Query view to see what it does.</p>';
  } else if (kind === 'form' || kind === 'report') {
    const entry = saved[kind].find((o) => o.name === name);
    if (!entry) return;
    const fields = kind === 'form' ? entry.fields ?? [] : entry.columns ?? [];
    if (mode === 'info') {
      html = `<dl class="properties">${line(kind === 'form' ? 'Form' : 'Report', name)}${line('Table', entry.table ?? '')}${line(kind === 'form' ? 'Fields' : 'Columns', fields.length ? fields.join(', ') : 'every one')}
        ${kind === 'report' && entry.groupBy ? line('Grouped by', entry.groupBy) : ''}</dl>`;
    } else if (sheet.tables.some((t) => t.name === entry.table)) {
      const columns = fields.length ? fields.map(quoteIdent).join(', ') : '*';
      table = await sheet.read(`SELECT ${columns} FROM ${quoteIdent(entry.table)} LIMIT ${kind === 'form' ? 1 : 20}`);
      if (kind === 'form' && table?.rows?.length) {
        html = `<dl class="properties">${table.columns.map((c, i) => line(c, String(table.rows[0][i] ?? ''))).join('')}</dl>`;
        table = null;
      } else html = grid(table) ?? '';
    } else html = `<p class="hint">The table ${e(entry.table ?? '')} it shows is not in this database.</p>`;
  } else if (kind === 'folder') {
    const [of, ...rest] = name.split('/');
    const path = rest.join('/');
    const inside = saved[of]?.filter((o) => o.name.startsWith(`${path}/`)) ?? [];
    html = `<dl class="properties">${line('Folder', path)}${line(of === 'form' ? 'Forms' : 'Reports', inside.length ? inside.map((o) => o.name.slice(path.length + 1)).join(', ') : 'none yet')}</dl>`;
  }
  if (stale()) return;
  host.innerHTML = `<h2>Preview</h2>${html}`;
  if (table?.rows?.length) host.append(gridTable(table.columns, table.rows));
}

function setPreview(mode) {
  settings.preview = mode;
  saveSettings();
  drawPreview();
}

// Tools › Digital Signature

/** The signatures of a Base file: of the document, and of its macros, which Base signs apart. */
async function odbSignatures(pkg, trusted) {
  const out = await packageSignatures(pkg, trusted);
  if (pkg.has('META-INF/macrosignatures.xml')) {
    const read = (name) => pkg.bytes(name === 'META-INF/documentsignatures.xml' ? 'META-INF/macrosignatures.xml' : name);
    // A macro signature covers the macros and dialogs only, so only those are counted as left out.
    const macros = pkg.names.filter((n) => /^(Basic|Dialogs|Scripts)\//.test(n));
    const results = await verifyOdfSignatures(read, macros, trusted)
      .catch((error) => [{ signer: null, intact: false, trusted: false, signingTime: null, problems: [String(error.message ?? error)] }]);
    out.push(...results.map((r) => ({ ...r, signer: `${r.signer ?? 'Someone'}, on the macros`, problems: [...(r.problems ?? []), 'GRT never runs macros, signed or not'] })));
  }
  return out;
}

/** Tools › Digital Signature: the signatures of the Base file this database was read from. */
async function digitalSignature() {
  await showSignatures({
    title: 'Digital Signature',
    check: async (trusted) => (signed ? odbSignatures(signed.pkg, trusted) : []),
    settings: () => settings,
    saveSettings: () => saveSettings(),
    pickCertificate: async () => {
      const chosen = await io.pickToOpen(io.FILTERS.certificate, 'Trust a certificate');
      return chosen ? io.readBytes(chosen) : null;
    },
    toast,
  }).catch((error) => io.notify(String(error.message ?? error), 'Digital Signature'));
}

// Tools › Relationships

/** A table's foreign keys as SQLite keeps them, a key of several columns as one. */
async function keysOfTable(name) {
  const read = await sheet.read(`PRAGMA foreign_key_list(${quoteIdent(name)})`);
  return keysOf(new Map([[name, read?.rows ?? []]]));
}

/** Every foreign key of the database. */
async function allKeys() {
  const out = [];
  for (const t of sheet.tables.filter((each) => each.kind !== 'view' && !isOwnTable(each.name))) out.push(...await keysOfTable(t.name));
  return out;
}

const keyLabel = (k) => `${k.child} (${k.columns.join(', ')}) → ${k.table} (${k.toColumns.filter(Boolean).join(', ') || 'its key'})`;

/** Tools › Relationships: the database's relationships, each one added, changed or taken away. */
async function relationships() {
  for (;;) {
    const keys = await allKeys();
    const list = keys.length
      ? `<div class="check-list" role="radiogroup" aria-label="Relationships">${keys.map((k, i) => `<label class="inline"><input type="radio" name="relation" data-field="relation" value="${i}"${i === 0 ? ' checked' : ''}> ${escapeHtml(keyLabel(k))}
          <span class="dim">on update ${escapeHtml(k.onUpdate)}, on delete ${escapeHtml(k.onDelete)}</span></label>`).join('')}</div>`
      : '<p class="hint">No table points at another yet.</p>';
    const choice = await showChoice('Relationships', list, [
      { id: 'new', label: 'New Relation…', primary: !keys.length },
      ...(keys.length ? [{ id: 'edit', label: 'Edit…' }, { id: 'delete', label: 'Delete' }] : []),
      { id: 'close', label: 'Close', primary: Boolean(keys.length) },
    ]);
    if (!choice || choice === 'close') return;
    // The panel still holds the choice made when it closed.
    const key = keys[Number(readFields().relation ?? 0)];
    if (choice === 'new') await newRelation();
    else if (choice === 'edit' && key) await editRelation(key);
    else if (choice === 'delete' && key && await io.confirm(`Take away the relationship ${keyLabel(key)}? The rows stay as they are.`, 'Relationships')) {
      await changeRelation(key.child, (sql) => withoutForeignKey(sql, key));
    }
  }
}

/** New Relation: a column of one table pointing at the key of another, and what happens when that key changes or goes. */
async function newRelation() {
  const tables = sheet.tables.filter((t) => t.kind !== 'view' && !isOwnTable(t.name));
  const columns = [];
  for (const t of tables) {
    const described = await io.tableSchema(t.name).catch(() => null);
    for (const c of described?.columns ?? []) columns.push([t.name, c.name]);
  }
  if (tables.length < 1 || !columns.length) {
    await io.notify('Make the tables first.', 'New Relation');
    return;
  }
  const options = columns.map(([t, c], i) => `<option value="${i}">${escapeHtml(`${t}.${c}`)}</option>`).join('');
  const actions = (field) => `<select data-field="${field}">${ACTIONS.map((a) => `<option>${a}</option>`).join('')}</select>`;
  const confirmed = await showPanel('New Relation', `
    <label>The column<select data-field="from">${options}</select></label>
    <label>points at the key<select data-field="to">${options}</select></label>
    <label>When the key changes${actions('onUpdate')}</label>
    <label>When its row is deleted${actions('onDelete')}</label>
    <p class="hint">The table with the column is made again with the relationship, its rows kept.</p>`, 'Create');
  if (!confirmed) return;
  const fields = readFields();
  const [child, column] = columns[Number(fields.from)] ?? [];
  const [table, toColumn] = columns[Number(fields.to)] ?? [];
  if (!child || !table) return;
  const key = { child, table, columns: [column], toColumns: [toColumn], onUpdate: fields.onUpdate, onDelete: fields.onDelete };
  const parent = await io.tableSchema(table);
  const keyed = parent.columns.filter((c) => c.primaryKey).map((c) => c.name);
  const unique = (parent.indexes ?? []).some((i) => i.unique && i.columns.length === 1 && i.columns[0] === toColumn);
  if (!(keyed.length === 1 && keyed[0] === toColumn) && !unique) {
    await io.notify(`${table}.${toColumn} is not a key of ${table}: a relationship points at a column whose values are all different, its primary key or a unique one.`, 'New Relation');
    return;
  }
  const orphans = Number((await sheet.read(orphansSql(key)))?.rows?.[0]?.[0] ?? 0);
  if (orphans) {
    await io.notify(`${orphans} row(s) of ${child} have a ${column} that is not in ${table}. Correct or empty them first.`, 'New Relation');
    return;
  }
  await changeRelation(child, (sql) => withForeignKey(sql, key));
}

/** Edit: what happens when the key changes or its row goes. */
async function editRelation(key) {
  const actions = (field, chosen) => `<select data-field="${field}">${ACTIONS.map((a) => `<option${a === chosen ? ' selected' : ''}>${a}</option>`).join('')}</select>`;
  const confirmed = await showPanel('Edit Relation', `<p>${escapeHtml(keyLabel(key))}</p>
    <label>When the key changes${actions('onUpdate', key.onUpdate)}</label>
    <label>When its row is deleted${actions('onDelete', key.onDelete)}</label>`, 'OK');
  if (!confirmed) return;
  const fields = readFields();
  const next = { ...key, toColumns: key.toColumns.filter(Boolean).length ? key.toColumns : await keyColumns(key.table), onUpdate: fields.onUpdate, onDelete: fields.onDelete };
  await changeRelation(key.child, (sql) => withForeignKey(withoutForeignKey(sql, key), next));
}

async function keyColumns(table) {
  return (await io.tableSchema(table)).columns.filter((c) => c.primaryKey).map((c) => c.name);
}

/** A table made again with a new definition, as one step that Undo takes back. */
async function changeRelation(table, rewrite) {
  await guarded('Could not change the relationship', async () => {
    const master = (await sheet.read('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid'))?.rows ?? [];
    const own = master.find(([type, name]) => type === 'table' && name === table);
    if (!own?.[3]) throw new Error(`${table} is not a table of this database`);
    const create = rewrite(own[3]);
    const keys = [];
    for (const [type, name] of master) if (type === 'table' && !/^sqlite_/.test(name)) keys.push(...await keysOfTable(name));
    const children = childrenOf(table, keys);
    if (!children) throw new Error(`${table} and the tables pointing at it point at each other in a ring, which GRT does not make again`);
    const columnsOf = async (name) => ((await sheet.read(`PRAGMA table_info(${quoteIdent(name)})`))?.rows ?? []).map((r) => r[1]);
    const rowid = (name) => !/WITHOUT\s+ROWID/i.test(master.find(([type, n]) => type === 'table' && n === name)?.[3] ?? '');
    const counted = master.some(([, name]) => name === 'sqlite_sequence') && /AUTOINCREMENT/i.test(create)
      ? (await sheet.read('SELECT seq FROM sqlite_sequence WHERE name = ?', [table]))?.rows?.[0]?.[0] ?? null : null;
    const plan = {
      table, create, columns: await columnsOf(table), rowid: rowid(table), sequence: counted,
      indexes: master.filter(([type, , on, sql]) => type === 'index' && on === table && sql).map((r) => r[3]),
      triggers: master.filter(([type, , , sql]) => type === 'trigger' && sql).map(([, name, , sql]) => ({ name, sql })),
      views: master.filter(([type, , , sql]) => type === 'view' && sql).map(([, name, , sql]) => ({ name, sql })),
      children: [],
    };
    // The keys a table has to itself: SQLite will not delete rows held by one that says RESTRICT.
    const selfOf = async (name) => Promise.all(keys.filter((k) => k.child === name && k.table.toLowerCase() === name.toLowerCase())
      .map(async (k) => ({ columns: k.columns, toColumns: k.toColumns.some(Boolean) ? k.toColumns : await keyColumns(name) })));
    plan.self = await selfOf(table);
    for (const name of children) plan.children.push({ name, columns: await columnsOf(name), rowid: rowid(name), self: await selfOf(name) });
    await sheet.runSchema(rebuildSql(plan));
    toast(`${table} has its new relationship`);
  });
}

// Edit › Database and Tools › Table Filter

/** The settings kept inside the database, written as one saved object. */
async function storeDatabaseSettings(next) {
  await sheet.saveObject('setting', 'database', cleanSettings(next));
  dbSettings = cleanSettings(next);
  redraw();
}

/** Edit › Database › Properties: what the database is and where, read from the file itself. */
async function databaseProperties() {
  const one = async (sql) => (await sheet.read(sql))?.rows?.[0]?.[0] ?? null;
  const pages = Number(await one('PRAGMA page_count')) || 0;
  const size = pages * (Number(await one('PRAGMA page_size')) || 0);
  const free = (Number(await one('PRAGMA freelist_count')) || 0) * (Number(await one('PRAGMA page_size')) || 0);
  const version = await one('SELECT sqlite_version()');
  const encoding = await one('PRAGMA encoding');
  // A big file takes long to check, so only a small one is checked at once.
  const check = size <= 200 * 1024 * 1024 ? await one('PRAGMA quick_check') : null;
  const broken = (await sheet.read('PRAGMA foreign_key_check'))?.rows?.length ?? 0;
  const tables = sheet.tables.filter((t) => !isOwnTable(t.name));
  const kb = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`);
  const rows = [
    ['File', sheet.database?.path ?? 'None: this database is in memory only'],
    ['Database type', 'SQLite, one local file'],
    ['Size', `${kb(size)}${free ? `, of which ${kb(free)} free until Prepare for sharing` : ''}`],
    ['Tables', String(tables.filter((t) => t.kind !== 'view').length)],
    ['Views', String(tables.filter((t) => t.kind === 'view').length)],
    ['Queries, forms, reports', `${saved.query.length}, ${saved.form.length}, ${saved.report.length}`],
    ['Text encoding', String(encoding ?? '')],
    ['SQLite', String(version ?? '')],
    ['Integrity', check === null ? 'Not checked at once for a file this large: run PRAGMA quick_check in Tools › SQL' : check === 'ok' ? 'No damage found' : String(check)],
    ['Relationships', broken ? `${broken} row(s) point at rows that are not there` : 'Every row points at a row that is there'],
    ['Opened', sheet.readOnly ? 'For reading only' : 'For changes'],
  ];
  await showPanel('Database Properties', `<dl class="properties">${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>`, null);
}

/** Edit › Database › Advanced Settings: Base's special settings that Tables honours. */
async function advancedSettings() {
  const confirmed = await showPanel('Advanced Settings', `
    ${ADVANCED.map((a) => `<label class="inline" title="${escapeHtml(a.hint)}"><input type="checkbox" data-field="${a.key}"${dbSettings[a.key] ? ' checked' : ''}> ${escapeHtml(a.label)}</label>`).join('')}
    <p class="hint">Kept inside the database, and in a .odb where Base keeps them.</p>`, 'OK');
  if (!confirmed) return;
  const fields = readFields();
  await guarded('Could not keep the settings', () => storeDatabaseSettings({ ...dbSettings, ...Object.fromEntries(ADVANCED.map((a) => [a.key, Boolean(fields[a.key])])) }));
}

/** Tools › Table Filter: the tables the list shows; the others stay in the database as they are. */
async function tableFilter() {
  const names = sheet.tables.filter((t) => !isOwnTable(t.name)).map((t) => t.name);
  if (!names.length) {
    await io.notify('This database has no tables yet.', 'Table Filter');
    return;
  }
  const confirmed = await showPanel('Table Filter', `
    <p class="hint">Ticked tables are shown in the list.</p>
    <div class="check-list">${inObjectOrder(names.map((name) => ({ name }))).map(({ name }) => `<label class="inline"><input type="checkbox" data-field="show:${escapeHtml(name)}"${dbSettings.hiddenTables.includes(name) ? '' : ' checked'}> ${escapeHtml(name)}</label>`).join('')}</div>`, 'OK');
  if (!confirmed) return;
  const fields = readFields();
  const hidden = names.filter((name) => !fields[`show:${name}`]);
  if (hidden.length === names.length) {
    await io.notify('Leave at least one table shown.', 'Table Filter');
    return;
  }
  await guarded('Could not keep the filter', () => storeDatabaseSettings({ ...dbSettings, hiddenTables: hidden }));
}

// Save As and Save All

const SAVE_ALL = 'grt://tables/save-all';
const isDatabaseFile = (path) => /\.(sqlite|sqlite3|db)$/i.test(path);

/** File › Save As: the database copied into a new file the window then works in, or a copy as a Base file. */
async function saveAs() {
  const ephemeral = runtime.ephemeral;
  const confirmed = await showPanel('Save As', `
    <label class="inline"><input type="radio" name="save-as" data-field="as" value="sqlite"${ephemeral ? ' disabled' : ' checked'}> A GRT database (.sqlite), which this window then works in</label>
    <label class="inline"><input type="radio" name="save-as" data-field="as" value="odb"${ephemeral ? ' checked' : ''}> A LibreOffice Base database (.odb), as a copy</label>
    ${ephemeral ? '<p class="hint">In ephemeral mode a database stays in memory, so only a copy can be saved.</p>' : '<p class="hint">Undo starts afresh in the new file.</p>'}`, 'Choose file');
  if (!confirmed) return false;
  if (readFields().as === 'odb') {
    await exportOdb();
    return true;
  }
  return saveAsDatabase();
}

/** The database rebuilt in a file chosen now, from the SQL that makes it. */
async function saveAsDatabase() {
  const name = io.baseName(sheet.database?.path ?? 'database').replace(/\.[^.]+$/, '');
  const chosen = await io.pickToSave(`${name}.sqlite`, io.FILTERS.sqlite, 'Save As');
  if (!chosen) return false;
  const path = isDatabaseFile(chosen) ? chosen : io.withExtension(chosen, 'sqlite');
  if (path === sheet.database?.path) {
    toast('That is the file open now: every change is in it already');
    return true;
  }
  let done = false;
  await guarded('Could not save the database', async () => {
    const listed = await sheet.read("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY rowid");
    if (!listed) throw new Error(sheet.lastError ?? 'The schema cannot be read');
    const objects = listed.rows.map(([type, n, table, sql]) => ({ type, name: n, tbl_name: table, sql }));
    const data = new Map();
    for (const o of objects.filter((each) => each.type === 'table')) {
      const read = await io.allRowsOf(o.name);
      data.set(o.name, { columns: read.columns, rows: fromHexRows(read.rows ?? []) });
    }
    const counters = (await sheet.read('SELECT name, seq FROM sqlite_sequence'))?.rows ?? [];
    const { schema, data: rows, skipped } = dumpSql(objects, data, counters);
    // Made beside the file and put in its place at the end, so one chosen over another is there until then.
    await sheet.importSql(schema, rows, path);
    signed = null;
    designing = null;
    currentForm = null;
    selected = null;
    redraw();
    toast(skipped.length ? `Saved. Left out, as GRT does not run them: ${skipped.join(', ')}` : `Saved as ${io.baseName(path)}`);
    done = true;
  });
  return done;
}

/** One tab's part of Save All: a database only in memory is offered a file, one in a file has every change in it already. */
async function keepThisTab() {
  const content = sheet.tables.some((t) => !isOwnTable(t.name));
  if (!sheet.database?.inMemory || !content) return;
  if (runtime.ephemeral) {
    toast('Ephemeral mode: this database stays in memory');
    return;
  }
  if (await io.confirm('This database is in memory only. Keep it in a file?', 'Save All')) await saveAsDatabase();
}

/** File › Save All: this tab first, then each other tab in turn, each brought to the front when it has something to keep. */
async function saveAll() {
  await keepThisTab();
  const others = (tabs.state.tabs ?? []).map((t) => t.label).filter((label) => label !== tabs.state.me);
  if (others.length) await window.__TAURI__?.event?.emit(SAVE_ALL, { labels: others });
  else if (!sheet.database?.inMemory) toast('Every change is in the file already');
}

/** A Save All coming from another tab, answered when this tab is next. */
async function saveAllArrived(labels) {
  const [first, ...rest] = Array.isArray(labels) ? labels : [];
  if (!first || first !== tabs.state.me) return;
  if (sheet.database?.inMemory && sheet.tables.some((t) => !isOwnTable(t.name))) await io.tabShow(first);
  await keepThisTab();
  if (rest.length) await window.__TAURI__?.event?.emit(SAVE_ALL, { labels: rest });
}

// LibreOffice Base files

/** Opens a .odb: its tables and rows into a GRT database, its queries, forms and reports beside them. */
async function openOdb(path) {
  let opened;
  let signedHere = null;
  try {
    let pkg = null;
    opened = await withPassword(io.baseName(path), async (password) => {
      pkg = await readPackage(path, { password });
      return readOdb(pkg);
    });
    signedHere = pkg && (pkg.has('META-INF/documentsignatures.xml') || pkg.has('META-INF/macrosignatures.xml')) ? { pkg, name: io.baseName(path) } : null;
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Cannot read that Base file');
    return;
  }
  if (!opened) return;
  const database = opened.value;
  const destination = runtime.ephemeral ? null : await io.pickToSave(`${io.baseName(path).replace(/\.odb$/i, '')}.sqlite`, io.FILTERS.sqlite, 'Keep it as a GRT database');
  if (!runtime.ephemeral && !destination) return;
  try {
    const { schema, data } = sqliteImport({ ...database, tables: inKeyOrder(database.tables) });
    await sheet.importSql(schema, data, destination ? io.withExtension(destination, 'sqlite') : null);
    signed = signedHere;
    const made = await restoreViews(database.views ?? []);
    for (const entry of objectsFromOdb(database, made)) await sheet.saveObject(entry.kind, entry.name, entry.body);
    await sheet.saveObject('setting', 'database', settingsFromOdb(database.dataSource, database.tables.map((t) => t.name)));
    for (const { name, ...body } of viewsFromSettings(database.dataSource?.settings)) {
      if (database.tables.some((t) => t.name === body.table)) await sheet.saveObject('tableview', name, body);
    }
    for (const [kind, paths] of [['form', database.folders?.forms ?? []], ['report', database.folders?.reports ?? []]]) {
      for (const path of paths) await sheet.saveObject('folder', `${kind}/${path}`, {});
    }
    designing = null;
    currentForm = null;
    redraw();
    const rows = database.tables.reduce((n, t) => n + t.rows.length, 0);
    const notes = [
      `${database.tables.length} table(s) and ${rows} row(s) read from ${database.engine === 'firebird' ? 'Firebird' : 'HSQLDB'}.`,
      made.size ? `${made.size} view(s) made again as views.` : '',
      database.queries.length || database.views.length > made.size ? `${database.views.length > made.size ? 'Queries, and views SQLite does not read, are' : 'Queries are'} kept as saved queries; their SQL is run only when opened.` : '',
      signed ? `${signed.name} is signed: Tools › Digital Signature shows its signatures, which the GRT database does not carry.` : '',
      ...database.losses,
    ].filter(Boolean);
    await io.notify(notes.join('\n'), 'Base file opened');
  } catch (error) {
    await io.notify(String(error?.message ?? error), 'Cannot open that Base file');
  }
}

/** Base's views made again as SQLite views, those whose SELECT SQLite reads; the names of those made. */
async function restoreViews(views) {
  const made = new Set();
  const statements = [];
  for (const view of views.slice(0, 500)) {
    // Base writes the schema before a table's name; SQLite has no schema of that name.
    const sql = String(view.sql ?? '').trim().replace(/;\s*$/, '').replace(/"PUBLIC"\./g, '');
    // One SELECT and nothing after it: no second statement, no comment to hide one.
    if (!/^(SELECT|WITH)\b/i.test(sql) || /;|--|\/\*/.test(sql) || sql.length > 100_000) continue;
    if (sheet.tables.some((t) => t.name === view.name) || made.has(view.name)) continue;
    if (!await sheet.read(`SELECT * FROM (${sql}) LIMIT 0`)) continue;
    made.add(view.name);
    statements.push(`CREATE VIEW ${quoteIdent(view.name)} AS ${sql};`);
  }
  if (statements.length) await sheet.runSchema(statements.join('\n'));
  return made;
}

/** Writes the whole database as a .odb that LibreOffice Base opens: HSQLDB tables, queries and forms. */
async function exportOdb(password = null) {
  const destination = await io.pickToSave(`${io.baseName(sheet.database?.path ?? 'database').replace(/\.[^.]+$/, '')}.odb`, io.FILTERS.odb, 'Save as a Base database');
  if (!destination) return;
  await guarded('Could not save the Base file', async () => {
    const tables = [];
    const schemas = [];
    const queries = (await sheet.objects('query')).map((q) => ({ name: q.name, sql: q.sql ?? '' }));
    const found = [];
    for (const entry of sheet.tables) {
      if (isOwnTable(entry.name) || /^sqlite_/i.test(entry.name)) continue;
      const described = await io.tableSchema(entry.name);
      if (entry.kind === 'view') {
        const sql = /\bAS\s+([\s\S]*)$/i.exec(described.sql ?? '')?.[1];
        if (sql && !queries.some((q) => q.name === entry.name)) found.push({ name: entry.name, sql: sql.trim().replace(/;\s*$/, '') });
        continue;
      }
      schemas.push(described);
      tables.push(tableModel({ ...described, keys: await keysOfTable(entry.name) }, await io.allRowsOf(entry.name)));
    }
    // A view goes into the database when HSQLDB reads it as SQLite does, and is kept as a query when not.
    const names = new Set(tables.flatMap((t) => [t.name, ...t.columns.map((c) => c.name)]));
    const views = [];
    for (const view of found) {
      const columns = (await sheet.read(`SELECT * FROM ${quoteIdent(view.name)} LIMIT 0`))?.columns ?? [];
      if (columns.length && new Set(columns).size === columns.length && hsqlPortable(view.sql, names)) views.push(view);
      else queries.push(view);
    }
    const forms = (await sheet.objects('form')).filter((f) => tables.some((t) => t.name === f.table))
      .map((f, i) => odbForm(f, tables.find((t) => t.name === f.table).columns, i));
    const savedReports = (await sheet.objects('report')).filter((r) => tables.some((t) => t.name === r.table));
    const reports = savedReports.map((r, i) => odbReport(r, tables.find((t) => t.name === r.table).columns, i));
    const kept = (await sheet.objects('tableview')).map((v) => ({ ...cleanTableView(v), name: v.name })).filter((v) => v.kind && tables.some((t) => t.name === v.table));
    const dataSource = settingsToOdb(dbSettings, tables.map((t) => t.name), kept.length ? [viewsSetting(kept)] : []);
    [saved.form, saved.report, saved.folder] = await Promise.all(['form', 'report', 'folder'].map((kind) => sheet.objects(kind)));
    const folders = { forms: foldersOf('form'), reports: foldersOf('report') };
    const entries = writeOdb({ tables: inKeyOrder(tables), queries, views }, { forms, reports, folders, dataSource });
    await writePackage(io.withExtension(destination, 'odb'), entries, { protection: password ? 'odf' : null, password });
    const totalled = savedReports.some((r) => Object.keys(r.totals ?? {}).length || r.chart);
    const asQueries = found.length - views.length;
    const triggers = (await sheet.read("SELECT count(*) FROM sqlite_schema WHERE type = 'trigger'"))?.rows?.[0]?.[0] ?? 0;
    toast([totalled ? 'Saved. Report totals and charts stay in GRT; Base shows the groups and rows.' : 'Saved.', asQueries ? `${asQueries} view(s) written as queries, as their SQL is SQLite's own.` : '', leftOut(schemas, triggers)].filter(Boolean).join(' '));
  });
}

export { ON_DELETE };

start();
