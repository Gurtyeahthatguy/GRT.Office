/** Wiring. */

import { scenarioChoice } from './scenario-dialog.js';
import { inspect } from './core/inspector.js';
import { gridFindings, cleanGridCopy } from './inspect.js';
import { autoRedactCells, redactedDocument } from './redact.js';
import { SENSITIVE_KINDS } from './core/sensitive.js';
import { searchPattern } from './core/find.js';
import { GridModel } from './model.js';
import { SheetController } from './controller.js';
import { shownText } from './data.js';
import { GridView } from './grid.js';
import { showPanel, showChoice, readFields, escapeHtml, isDialogOpen } from './core/panel.js';
import { contextItems, barBox } from './core/toolbar.js';
import { icon } from './core/icons.js';
import { galleryHtml, galleryChoice } from './core/draw/gallery.js';
import { noteSignatures, packageSignatures, showSignatures, trustedOf } from './core/signatures/ui.js';
import { signExistingPdf } from './core/signatures/sign-ui.js';
import { readPackage, writePackage, unzipBytes, zipEntries } from './core/package.js';
import { versionsDialog } from './core/versions.js';
import { euroConverterDialog, documentConverterDialog } from './wizards.js';
import { withPassword, passwordFields, wirePasswordFields, passwordFrom, canProtect, PROTECTION } from './core/protection.js';
import { readOds, writeOds } from './core/formats/ods.js';
import { readXlsx, writeXlsx } from './core/formats/xlsx.js';
import { readXls, writeXls } from './core/formats/xls.js';
import { readSpreadsheet2003, writeSpreadsheet2003 } from './core/formats/spreadsheet-2003.js';
import { readDif, writeDif } from './core/formats/dif.js';
import { readSylk, writeSylk } from './core/formats/sylk.js';
import { readDbase, writeDbase } from './core/formats/dbase.js';
import { readGnumeric } from './core/formats/gnumeric.js';
import { readJsonDocument, readXmlDocument, readAdoRowset, xmlKind } from './core/formats/data-documents.js';
import { readParquet } from './core/formats/parquet.js';
import { readXlsb } from './core/formats/xlsb.js';
import { readNumbers } from './core/formats/numbers.js';
import { readOldSheet, OLD_SHEET_EXTENSIONS } from './core/formats/old-sheets.js';
import { rasterizeSvg, decodePixels, encodePixels } from './core/draw/image-filters.js';
import { encodeWebp } from './core/draw/webp.js';
import { openPalette, isPaletteOpen } from './core/palette.js';
import { THEMES, applyTheme, isTheme } from './core/theme.js';
import { Keeper, MODES, isMode } from './core/keeper.js';
import { a1, cycleReference } from './references.js';
import { formatValue, parseInput, currencyFormat } from './format.js';
import { printPreview, pageControls, isPrintPreviewOpen } from './core/print.js';
import {
  planPages, pageElements, pdfPages, parseArea, formatArea, parseRows, formatRows, printedArea, areaSvg,
} from './printing.js';
import * as io from './io.js';
import { dataProviderDialog, refreshRange, xmlSourceDialog } from './provider-dialogs.js';
import { isTemplate, baseFormat, asTemplate, asMacroEnabled } from './core/formats/templates.js';
import { createMenubar, paletteEntries, showContextMenu } from './core/menubar.js';
import * as sheets from './sheets.js';
import { templateManager } from './core/template-manager.js';
import { startCenter } from './core/start-center.js';
import { searchEverywhere } from './core/everywhere.js';
import { applyShortcuts, customizeDialog } from './core/customize.js';
import { wireToolbars } from './core/toolbar.js';
import { livePreview } from './core/live-preview.js';
import { applyLook } from './grid.js';
import { NAMES as LANGUAGE_NAMES, askLanguage } from './core/language.js';
import { autocorrectSettings, autocorrectOptions } from './core/autocorrect-ui.js';
import { DEFAULT_OPTIONS, correctText } from './core/autocorrect.js';
import { createSpellChecker } from './core/spelling.js';
import { spellingOverItems } from './core/spelling-items.js';
import { gridMenus } from './menus.js';
import * as dialogs from './dialogs.js';
import { chartSvg } from './core/charts.js';
import { chartSpec, chartFromArea } from './charts.js';
import { createProperties } from './core/properties.js';
import { aboutDialog, licencesDialog } from './core/about.js';
import { installHelp, openHelp } from './core/help.js';
import { GRID_PAGES } from './help-pages.js';
import { slicerItems, slicerChoice, timelinePeriods, timelineChoice, slicerFields } from './slicers.js';
import { sheetViewsDialog } from './sheet-view-dialog.js';
import { gridThesaurus, gridChinese, gridHanja } from './language-tools.js';
import { Tabs, addWindowMenu } from './core/tabs.js';
import { FUNCTIONS } from './functions/index.js';
import { cellText } from './cell-text.js';
import { showLink } from './core/honest-links.js';
import { printedControl } from './forms.js';
import { MEDIA_TYPES } from './core/draw/media.js';
import { gridDrawing } from './drawing.js';

// The PDF writer, half a megabyte with pdf-lib, is loaded the first time a PDF is made rather than when the window opens.
const renderToPdf = async (...args) => (await import('./core/pdf.js')).renderToPdf(...args);
const mergePdfPages = async (...args) => (await import('./core/pdf.js')).mergePdfPages(...args);

const el = (id) => document.getElementById(id);

let model = new GridModel();
let sheet = null;
let view = null;
let path = null;
let runtime = { ephemeral: false, version: '0.0.0', initialFile: null };
let settings = { theme: 'system', autosave: 'recovery' };
/** The package of a signed file as it was opened, so its signatures can be checked again. */
let signedPackage = null;
/** Spelling with GRT's own dictionaries. */
const spellChecker = createSpellChecker();

/** Formats a spreadsheet can be saved back into. */
const WRITABLE = new Set(['grt', 'ods', 'fods', 'xlsx', 'xlsm', 'ots', 'xltx', 'xls', 'xlt', 'xml', 'dif', 'slk', 'dbf']);
const OPENABLE = new RegExp(`\\.(grt|ods|fods|xlsx|xlsm|ots|xltx|xltm|xls|xlt|xlw|xml|dif|slk|sylk|dbf|gnumeric|json|parquet|xlsb|numbers|${OLD_SHEET_EXTENSIONS.join('|')})$`, 'i');

const tabs = new Tabs({ pickFile: () => io.pickToOpen(io.FILTERS.spreadsheets, 'Open in a new tab'), currentPath: () => path, toast });

function formatOf(file) {
  return (/\.([^.\\/]+)$/.exec(file ?? '')?.[1] ?? '').toLowerCase() || null;
}

/**
 * What the open file is: its format, what did not come across when it was
 * read, and whether saving over it anyway was agreed to.
 */
let file = { format: 'grt', losses: [], confirmed: false, password: null };

/** The file named at launch, its package already being read while the window is set up. */
let early = null;

function readEarly(target) {
  if (!target || !OPENABLE.test(target) || !['ods', 'xlsx', 'xlsb'].includes(baseFormat(formatOf(target)))) return null;
  return { target, read: readPackage(target).then((pkg) => ({ pkg }), (error) => ({ error })) };
}

/** A spreadsheet's package: the one read at launch when it is that file, without a password, else read now. */
async function packageOf(target, password) {
  const ready = early;
  early = null;
  if (!ready || ready.target !== target || password !== null) return readPackage(target, { password });
  const { pkg, error } = await ready.read;
  if (error) throw error;
  return pkg;
}

// Notifications

let toastTimer = null;
function toast(message, isError = false) {
  const node = el('toast');
  node.textContent = message;
  node.classList.toggle('error', isError);
  node.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.add('hidden'), 3400);
}

/** Autosave, recovery copies, and asking before unsaved work is dropped. */
const keeper = new Keeper({
  name: () => (path ? io.baseName(path) : 'Untitled'),
  path: () => path,
  canSaveInPlace: () => !!path && WRITABLE.has(file.format) && (file.losses.length === 0 || file.confirmed),
  writeCopy: (target) => io.writeDocument(target, model.toJSON(), file.password),
  save: (options) => save(options),
  openRecovered: (file, meta) => openRecovered(file, meta),
  settle: () => {
    sheet.commitEdit();
    el('formula-input').blur();
  },
}, { program: 'GRT Grid', extension: 'grt', toast });

// Startup

async function start() {
  runtime = await io.runtimeInfo();
  // Reading a large file takes about as long as setting up the window, so the two go side by side.
  early = readEarly(runtime.initialFile);
  const named = runtime.initialFile && OPENABLE.test(runtime.initialFile) ? io.fileExists(runtime.initialFile).catch(() => false) : Promise.resolve(false);
  settings = normaliseSettings(await io.readSettings());
  applyTheme(settings.theme);

  el('version').textContent = runtime.version;
  el('ephemeral').classList.toggle('hidden', !runtime.ephemeral);

  attach(new GridModel());
  wire();
  text.restoreZoom();
  redraw();

  const initial = runtime.initialFile && OPENABLE.test(runtime.initialFile) && await named
    ? runtime.initialFile : null;
  const recovered = await keeper.start({
    ephemeral: runtime.ephemeral, mode: settings.autosave, initialFile: initial,
  });
  if (initial && !recovered) await open(initial);
  if (!recovered && /\.(csv|tsv)$/i.test(runtime.initialFile ?? '')) {
    importCsv(runtime.initialFile).catch((error) => io.notify(`Cannot open that file.\n\n${error}`, 'Open failed'));
  }
  early = null;
}

function normaliseSettings(raw) {
  return {
    theme: isTheme(raw?.theme) ? raw.theme : 'system',
    autosave: isMode(raw?.autosave) ? raw.autosave : 'recovery',
    zoom: Number.isFinite(raw?.zoom) && raw.zoom >= 0.2 && raw.zoom <= 4 ? raw.zoom : 1,
    // Checked against the menus once they exist.
    keyboard: raw?.keyboard && typeof raw.keyboard === 'object' ? raw.keyboard : {},
    spellLanguage: /^(it|en)-[A-Z]{2}$/.test(raw?.spellLanguage ?? '') ? raw.spellLanguage : (/^it\b/i.test(globalThis.navigator?.language ?? '') ? 'it-IT' : 'en-US'),
    drawGrid: {
      show: raw?.drawGrid?.show === true, snap: raw?.drawGrid?.snap === true,
      step: Number.isFinite(raw?.drawGrid?.step) && raw.drawGrid.step >= 1 && raw.drawGrid.step <= 50 ? raw.drawGrid.step : 5,
    },
    helplines: raw?.helplines !== false,
    trustedCertificates: Array.isArray(raw?.trustedCertificates) ? raw.trustedCertificates.filter((c) => typeof c === 'string').slice(0, 200) : [],
    autoSpelling: raw?.autoSpelling === true,
    // Grid's own default leaves first letters as typed, since cells hold names and codes more than sentences.
    autocorrect: autocorrectSettings(raw?.autocorrect ?? { options: { ...DEFAULT_OPTIONS, capitalise: false } }),
  };
}

/** The language spelling uses: the document's when the program has its dictionary, else the program's own. */
function spellLanguage() {
  const own = model?.language;
  if (own === 'zxx') return null;
  if (own && /^(it|en)\b/.test(own)) return own.includes('-') ? own : { it: 'it-IT', en: 'en-US' }[own];
  return settings.spellLanguage;
}

// Tools › Automatic Spell Checking: what the dictionary said about each text drawn, asked for a few at a time.
const spellingFound = new Map();
const spellingWanted = new Set();
let spellingTimer = null;
const spellingHost = {
  language: () => spellLanguage(),
  ranges: (text) => spellingFound.get(`${spellLanguage()}|${text}`),
  want: (text) => {
    if (text.length > 4000 || spellingWanted.size > 5000 || !spellLanguage()) return;
    spellingWanted.add(text);
    clearTimeout(spellingTimer);
    spellingTimer = setTimeout(checkSpellingNow, 120);
  },
};

async function checkSpellingNow() {
  const lang = spellLanguage();
  if (spellingFound.size > 100_000) spellingFound.clear();
  for (const text of [...spellingWanted].slice(0, 400)) {
    spellingWanted.delete(text);
    spellingFound.set(`${lang}|${text}`, await spellChecker.misspelled(text, lang).catch(() => []));
  }
  if (view?.spelling) view.draw();
  if (spellingWanted.size) spellingTimer = setTimeout(checkSpellingNow, 0);
}

/** Tools › AutoCorrect: text typed into a cell corrected as Calc does, numbers, dates and formulas left alone. */
function correctTyping(text) {
  const { options, table } = settings.autocorrect;
  if (!options.whileTyping || /^[='+\-@]/.test(text) || typeof parseInput(text).value !== 'string') return text;
  return correctText(text, options, table);
}

/** Points the program at a document. */
function attach(next) {
  model = next;
  sheet = new SheetController(model, { onChange: onControllerChange });
  view?.dispose();
  // The view lays out its rows and columns as it is made.
  view = new GridView(el('grid'), sheet);
  view.spelling = settings.autoSpelling ? spellingHost : null;
  sheet.correct = correctTyping;
  keeper.watch(model);
  // Form › Automatic Control Focus: the first control takes the focus once the sheet is drawn.
  if (model.formOptions?.autoFocus) setTimeout(() => drawing.forms.focusFirst(), 0);
}

function onControllerChange(info) {
  if (info.edited || info.sheet || info.layout) view?.rebuildOffsets();
  redraw();
  properties?.refresh();
  if (info.refused) refusedValue(info.refused, info.written);
}

/** What a rule on the cell says about a value it does not accept: refuse, ask, or only tell. */
async function refusedValue(error, written) {
  const message = error.message || 'This value is not one the cell accepts.';
  const title = error.title || 'Not accepted';
  if (!written) {
    await showPanel(title, `<p>${escapeHtml(message)}</p>`);
  } else if (error.style === 'warning') {
    const choice = await showChoice(title, `<p>${escapeHtml(message)}</p><p>Keep it anyway?</p>`, [
      { id: 'undo', label: 'Take it back' }, { id: 'keep', label: 'Keep', primary: true },
    ]);
    if (choice !== 'keep') sheet.step(-1);
  } else {
    toast(message);
  }
}

// Drawing

/** The drawings of the sheets: shapes, pictures and text boxes over the cells. */
const drawing = gridDrawing({
  view: () => view, sheet: () => sheet, model: () => model, toast, refresh: () => redraw(),
  gridOptions: () => settings.drawGrid ?? { show: false, snap: false, step: 5 },
  helplines: () => settings.helplines !== false,
  pickImage: async () => {
    const path = await io.pickToOpen(io.FILTERS.image, 'Choose an image');
    if (!path) return null;
    const extension = (/\.(\w+)$/.exec(path)?.[1] ?? 'png').toLowerCase();
    return { bytes: await io.readBytes(path), type: { jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }[extension] ?? 'image/png', name: io.baseName(path) };
  },
  // Form › File Selection: only the path chosen is kept; nothing is read from the file.
  pickPath: () => io.pickToOpen([{ name: 'All files', extensions: ['*'] }], 'Choose a File'),
  followLink: (href, text) => showLink(href, text, { follow: goToPlace, toast }),
  pickMedia: async () => {
    const path = await io.pickToOpen([{ name: 'Sounds and films', extensions: Object.keys(MEDIA_TYPES) }], 'Insert Audio or Video');
    return path ? { bytes: await io.readBytes(path), name: io.baseName(path) } : null;
  },
  saveBytes: async (bytes, name, filters = io.FILTERS.image) => {
    const path = await io.pickToSave(name, filters, filters === io.FILTERS.image ? 'Save Image' : 'Save Media');
    if (path) { await io.writeBytes(path, bytes); toast(`Saved ${io.baseName(path)}`); }
  },
});

function redraw() {
  view.draw();
  drawing.layout();
  drawFormulaBar();
  drawSheetTabs();
  drawSummary();

  el('btn-undo').disabled = !sheet.undo.canUndo;
  el('btn-redo').disabled = !sheet.undo.canRedo;
  drawStylePicker();
  const look = sheet.styleAt(sheet.active.row, sheet.active.col);
  for (const [id, on] of [['btn-bold', look.bold], ['btn-italic', look.italic], ['btn-underline', look.underline || look.double],
    ['btn-align-left', look.align === 'left'], ['btn-align-center', look.align === 'center'], ['btn-align-right', look.align === 'right'], ['btn-wrap', look.wrap]]) {
    el(id).setAttribute('aria-pressed', String(Boolean(on)));
  }
  toolbars?.refresh();
  const sheets = model.sheets ?? [];
  el('sheet-count').textContent = `Sheet ${Math.max(1, sheets.findIndex((x) => x.id === sheet.sheetId) + 1)} of ${Math.max(1, sheets.length)}`;
  el('status-language').textContent = LANGUAGE_NAMES.get(settings.spellLanguage) ?? settings.spellLanguage ?? '';
  // A named view shown says so, as others opening the file see Default.
  const named = sheet.sheet.sheetViews.find((v) => v.id === sheet.sheet.activeSheetView?.id);
  el('sheet-view-badge').classList.toggle('hidden', !named);
  el('sheet-view-badge').textContent = named ? `View: ${named.name}` : '';
}

/** The toolbars, wired once the menus exist. */
let toolbars = null;
let cellStylePreview = null;

/** Changes the drawn selected cells for a moment, as a preview; the next draw puts them back. */
function previewCells(change) {
  view.draw();
  const { top, bottom, left, right } = sheet.selection;
  for (const node of el('grid').querySelectorAll('.cell[data-row][data-col]')) {
    const row = Number(node.dataset.row);
    const col = Number(node.dataset.col);
    if (row >= top && row <= bottom && col >= left && col <= right) change(node, row, col);
  }
}

/** The toolbar's list of named styles, showing the one under the active cell. */
function drawStylePicker() {
  const picker = el('style-picker');
  const styles = sheet.namedStyles;
  const signature = styles.map((s) => `${s.id}=${s.name}`).join('|');
  if (picker.dataset.styles !== signature) {
    picker.replaceChildren(...styles.map(({ id, name }) => {
      const choice = document.createElement('option');
      choice.value = id;
      choice.textContent = name;
      return choice;
    }));
    picker.dataset.styles = signature;
  }
  picker.value = sheet.namedStyleAt(sheet.active.row, sheet.active.col);
  const look = sheet.styleAt(sheet.active.row, sheet.active.col);
  if (document.activeElement !== el('font-picker') && el('font-picker').value !== (look.font ?? '')) el('font-picker').value = look.font ?? '';
  if (document.activeElement !== el('size-picker') && el('size-picker').value !== String(look.size ?? '')) el('size-picker').value = look.size ?? '';
  cellStylePreview?.refresh();
}

function drawFormulaBar() {
  el('name-box').textContent = sheet.selectionLabel;
  el('cell-help').textContent = sheet.validationAt(sheet.active.row, sheet.active.col)?.input?.message ?? '';
  const input = el('formula-input');
  if (document.activeElement !== input) input.value = sheet.activeText;
  sayCell();
}

/** The cell the selection reached, for a screen reader: its content first, then where it is. */
function sayCell() {
  const { row, col } = sheet.active;
  const text = shownText(sheet.sheet, row, col, model.styles) || 'empty';
  const said = [text, sheet.selectionLabel, sheet.activeText.startsWith('=') ? 'formula' : null].filter(Boolean).join(', ');
  const voice = el('cell-voice');
  if (voice.textContent !== said) voice.textContent = said;
}

function drawSheetTabs() {
  const tabs = el('sheet-tabs');
  tabs.replaceChildren(...model.sheets.filter((each) => !each.hidden).map((each) => {
    const button = document.createElement('button');
    button.className = 'sheet-tab';
    button.textContent = each.name;
    button.dataset.sheet = each.id;
    button.classList.toggle('active', each.id === model.activeSheetId);
    button.classList.toggle('grouped', sheet.grouped.has(each.id) && each.id !== model.activeSheetId);
    button.setAttribute('aria-selected', String(each.id === model.activeSheetId || sheet.grouped.has(each.id)));
    button.classList.toggle('coloured', Boolean(each.tab));
    if (each.tab) button.style.setProperty('--tab', each.tab);
    return button;
  }));
}

/** What the status bar says about the selection. */
function drawSummary() {
  const { top, bottom, left, right } = sheet.selection;
  const numbers = [];

  for (let row = top; row <= bottom; row += 1) {
    for (let col = left; col <= right; col += 1) {
      const value = sheet.sheet.valueAt(row, col);
      if (typeof value === 'number') numbers.push(value);
    }
  }

  // As in Calc, the sum shows even when nothing summed is selected.
  if (numbers.length === 0) { el('summary').textContent = 'Sum 0'; return; }

  const total = numbers.reduce((a, b) => a + b, 0);
  el('summary').textContent =
    `Count ${numbers.length} · Sum ${formatValue(total)} · Average ${formatValue(total / numbers.length)}`;
}

// Files

/** A spreadsheet file read into a document, asking for its password when it has one; `onPackage` sees a package before it is read. */
function readSpreadsheetFile(target, onPackage = null) {
  const format = baseFormat(formatOf(target));
  return withPassword(io.baseName(target), async (password) => {
    if (format === 'ods' || format === 'xlsx' || format === 'xlsb') {
      const pkg = await packageOf(target, password);
      const result = format === 'ods' ? readOds(pkg) : format === 'xlsb' ? readXlsb(pkg) : readXlsx(pkg);
      if (onPackage) await onPackage(pkg, result);
      return result;
    }
    if (format === 'numbers') return readNumbers(await readPackage(target));
    if (format === 'fods') return readOds(await io.readText(target));
    if (['xls', 'xlt', 'xlw', 'ett'].includes(format)) return readXls(await io.readBytes(target));
    const stem = io.baseName(target).replace(/\.[^.]+$/, '');
    if (format === 'xml') {
      // An .xml file may be an Excel 2003 workbook, a flat OpenDocument one, an ADO rowset or records of any kind.
      const text = await io.readText(target);
      const kind = xmlKind(text);
      if (kind === 'excel2003') return readSpreadsheet2003(text);
      if (kind === 'odf') return { ...readOds(text), format: 'fods' };
      // Records read from XML are not saved back over it as a workbook.
      return { ...(kind === 'ado' ? readAdoRowset(text, { name: stem }) : readXmlDocument(text, { name: stem })), format: 'xml-data' };
    }
    if (format === 'gnumeric') return readGnumeric(await io.readBytes(target));
    if (format === 'json') return readJsonDocument(await io.readText(target), { name: stem });
    if (format === 'parquet') return readParquet(await io.readBytes(target), { name: stem });
    if (format === 'dif') return readDif(await io.readBytes(target));
    if (format === 'slk' || format === 'sylk') return readSylk(await io.readBytes(target), { name: stem });
    if (format === 'dbf') return readDbase(await io.readBytes(target), { name: stem });
    if (OLD_SHEET_EXTENSIONS.includes(format)) {
      return readOldSheet(format, { bytes: () => io.readBytes(target), package: () => readPackage(target), name: stem }, { readOds });
    }
    return { document: await io.readDocument(target, password), losses: null };
  });
}

/** File › Wizards › Document Converter: one spreadsheet read and written again in the folder, never over a file already there. */
async function convertFile(source, folder, format) {
  const name = io.baseName(source);
  const target = `${folder.replace(/[\\/]+$/, '')}/${name.replace(/\.[^.]+$/, '')}.${format}`;
  if (await io.fileExists(target)) return { name, written: false, losses: [], error: `${io.baseName(target)} is already in that folder, so it was left as it is` };
  const opened = (await readSpreadsheetFile(source))?.value;
  if (!opened) return { name, written: false, losses: [], error: 'its password was not given' };
  const json = new GridModel(opened.document).exportJSON();
  const { entries, losses } = format === 'xlsx' ? writeXlsx(json) : writeOds(json);
  await writePackage(target, entries);
  return { name, written: true, losses: [...(opened.losses?.lines() ?? []), ...(losses?.lines() ?? [])] };
}

/** Edit › Track Changes › Compare Document and Merge Document: another copy of the spreadsheet, read for its cells or its changes. */
async function changesFromFile(what) {
  const title = what === 'compare' ? 'Compare Document' : 'Merge Document';
  const target = await io.pickToOpen(io.FILTERS.spreadsheets, title);
  if (!target) return;
  let opened;
  try {
    opened = await readSpreadsheetFile(target);
  } catch (error) {
    await io.notify(`Cannot read that file.\n\n${error.message ?? error}`, title);
    return;
  }
  if (!opened) return;
  const doc = opened.value.document;
  const count = what === 'compare' ? sheet.compareWith(doc) : sheet.mergeFrom(doc);
  redraw();
  if (what === 'compare') toast(count ? `${count === 1 ? 'One cell differs' : `${count} cells differ`}: Edit, Track Changes, Manage lists them` : 'The two copies have the same cells');
  else toast(count ? `${count === 1 ? 'One change' : `${count} changes`} merged, to accept or reject` : 'That copy recorded no change to its cells');
}

/** File › Versions: each version an ODS of the whole document, made and read in memory. */
function versionsHost() {
  const read = async (index) => readOds(await unzipBytes(model.versions[index].data)).document;
  return {
    list: () => model.versions,
    kept: () => !path || /\.(ods|ots)$/i.test(path),
    add: async (comment) => {
      sheet.commitEdit();
      const { versions: _kept, ...now } = sheet.documentJSON();
      sheet.addVersion(comment, await zipEntries(writeOds(now).entries));
      toast(`Version ${model.versions.length} kept, in the file once it is saved`);
    },
    remove: (index) => sheet.removeVersion(index),
    restore: async (index) => { sheet.restoreVersion(await read(index)); redraw(); toast(`Back to version ${index + 1}; Undo goes back again`); },
    compare: async (index) => {
      const count = sheet.compareWith(await read(index));
      redraw();
      toast(count ? `${count === 1 ? 'One cell differs' : `${count} cells differ`} from version ${index + 1}: Edit, Track Changes, Manage lists them` : `Version ${index + 1} has the same cells`);
    },
    saveAs: async (index) => {
      const destination = await io.pickToSave(`Version ${index + 1}.ods`, io.FILTERS.ods, 'Save Version As');
      if (!destination) return;
      await io.writeBytes(destination, model.versions[index].data);
      toast(`Saved ${io.baseName(destination)}`);
    },
    toast,
  };
}

/** Sheet › Insert Sheet from File: some of another file's sheets, copied in before or after this one. */
async function insertSheetFromFile() {
  const target = await io.pickToOpen(io.FILTERS.spreadsheets, 'Insert Sheet from File');
  if (!target) return;
  let opened;
  try {
    opened = await readSpreadsheetFile(target);
  } catch (error) {
    await io.notify(`Cannot read that file.\n\n${error.message ?? error}`, 'Insert Sheet from File');
    return;
  }
  if (!opened) return;
  const doc = opened.value.document;
  const names = (doc.sheets ?? []).map((x) => x.name);
  if (!names.length) { toast('That file has no sheets'); return; }
  const confirmed = await showPanel(`Insert Sheets from ${escapeHtml(io.baseName(target))}`, `
    ${names.map((n, i) => `<label class="inline"><input type="checkbox" data-field="sheet-${i}"${i === 0 ? ' checked' : ''}> ${escapeHtml(n)}</label>`).join('')}
    <label>Position<select data-field="where"><option value="after">After the current sheet</option><option value="before">Before the current sheet</option><option value="end">At the end</option></select></label>
    <p class="hint">The sheets are copied with their values, formulas and looks; charts and pictures stay in the other file, and nothing links back to it.</p>`, 'Insert');
  if (!confirmed) return;
  const fields = readFields();
  const chosen = names.filter((_, i) => fields[`sheet-${i}`]);
  const here = model.sheets.findIndex((x) => x.id === model.activeSheetId);
  const at = fields.where === 'before' ? here : fields.where === 'end' ? model.sheets.length : here + 1;
  const count = sheet.importSheets(doc, chosen, at);
  if (count) toast(count === 1 ? 'One sheet inserted' : `${count} sheets inserted`);
  redraw();
}

async function open(target) {
  const format = baseFormat(formatOf(target));
  const template = isTemplate(formatOf(target));
  let opened;
  let signed = null;
  try {
    opened = await readSpreadsheetFile(target, async (pkg, result) => { signed = await noteSignatures(pkg, result.losses, settings); });
  } catch (error) {
    await io.notify(`Cannot open that file.\n\n${error.message ?? error}`, 'Open failed');
    return;
  }
  if (!opened) return;
  const result = opened.value;
  attach(new GridModel(result.document));
  signedPackage = template ? null : signed;
  // A template starts a new document: nothing is saved back into it unless asked.
  path = template ? null : target;
  file = template ? { format: 'grt', losses: [], confirmed: false, password: null }
    : { format: result.format ?? format ?? 'grt', losses: result.losses?.lines() ?? [], confirmed: false, password: opened.password };
  document.title = template ? `Untitled, from ${io.baseName(target)} - GRT Grid` : `${io.baseName(target)} - GRT Grid`;
  redraw();
  if (result.losses && !result.losses.empty) {
    await showPanel(`Opened ${escapeHtml(io.baseName(target))}`, `
      <p class="hint">What follows did not come across, listed rather than dropped quietly.</p>
      ${result.losses.html()}
      <p class="hint">Saving over the file would lose these for good, so it asks
      first; saving as a GRT spreadsheet keeps everything that did come across.</p>`);
  }
}

/** New and Open drop the current document: ask first if it has unsaved work. */
async function newConfirmed() {
  if (!await keeper.confirmLeave()) return;
  attach(new GridModel());
  path = null;
  signedPackage = null;
  file = { format: 'grt', losses: [], confirmed: false, password: null };
  document.title = 'GRT Grid';
  redraw();
}

async function openConfirmed(target) {
  if (await keeper.confirmLeave()) await open(target);
}

/** Opens a recovery copy as the document it was, with its changes unsaved. */
async function openRecovered(copy, meta) {
  const opened = await withPassword(meta.name || 'Untitled', (password) => io.readDocument(copy, password));
  // Without its password the copy stays where it is, offered again next time.
  if (!opened) throw new Error('the copy is kept for next time');
  attach(new GridModel(opened.value));
  signedPackage = null;
  path = meta.path ?? null;
  const format = formatOf(path) ?? 'grt';
  file = {
    format,
    losses: format === 'grt' ? [] : ['Anything the program could not read when the file was first opened'],
    confirmed: false,
    password: opened.password,
  };
  model.dirty = true;
  redraw();
  toast(`Recovered ${meta.name || 'Untitled'}: save it to keep the changes`);
}

/** Saves the spreadsheet; silent, it asks and reports nothing. Resolves false when nothing was saved. */
const FORMAT_NAMES = {
  grt: 'GRT spreadsheet (.grt)',
  ods: 'OpenDocument spreadsheet (.ods)',
  xlsx: 'Excel workbook (.xlsx)',
  fods: 'Flat OpenDocument spreadsheet (.fods)',
  ots: 'OpenDocument template (.ots)',
  xltx: 'Excel template (.xltx)',
  xls: 'Excel 97-2003 workbook (.xls)',
  xlt: 'Excel 97-2003 template (.xlt)',
  xml: 'Excel 2003 XML workbook (.xml)',
  xlsm: 'Excel workbook with macros, none kept (.xlsm)',
  dif: 'Data Interchange Format (.dif)',
  slk: 'SYLK (.slk)',
  dbf: 'dBASE table (.dbf)',
};

/** Asks which format to save in, with or without a password, then where. */
async function chooseSaveTarget(preferred = null) {
  let current = preferred ?? (WRITABLE.has(file.format) ? file.format : 'grt');
  let problem = '';
  for (;;) {
    const answer = showPanel('Save as', `
      <label>Format<select data-field="format">
        ${Object.entries(FORMAT_NAMES).map(([id, label]) =>
    `<option value="${id}"${id === current ? ' selected' : ''}>${label}</option>`).join('')}
      </select></label>
      ${passwordFields(file.password, problem)}
      <p class="hint">A GRT spreadsheet keeps everything this program can do. The
      others open in LibreOffice and Excel, formulas included. A flat .fods cannot
      carry a password. DIF, SYLK and dBASE hold the first sheet only, and DIF and
      dBASE its values without formulas.</p>`, 'Choose file');
    wirePasswordFields();
    if (!await answer) return null;
    const fields = readFields();
    const protection = passwordFrom(fields, fields.format);
    if (protection.error) {
      problem = protection.error;
      current = fields.format;
      continue;
    }
    const { format } = fields;
    const base = (path ?? 'spreadsheet').replace(/\.[^.\\/]*$/, '');
    const chosen = await io.pickToSave(io.baseName(`${base}.${format}`), io.FILTERS[format]);
    return chosen ? { destination: io.withExtension(chosen, format), format, password: protection.password } : null;
  }
}

/** Writes the spreadsheet in a format; gives back what that format could not hold. */
async function writeAs(destination, format, password = null) {
  // Others open the sheets as Default shows them, whatever view is shown here.
  const json = sheet.documentJSON(format === 'grt' ? 'grt' : 'export');
  if (format === 'grt') {
    await io.writeDocument(destination, json, password);
    return [];
  }
  if (format === 'fods') {
    const { text, losses } = writeOds(json, { flat: true });
    await io.writeText(destination, text);
    return losses?.lines() ?? [];
  }
  if (format === 'xml') {
    const { text, losses } = writeSpreadsheet2003(json);
    await io.writeText(destination, text);
    return losses.lines();
  }
  if (format === 'dif' || format === 'dbf') {
    const { bytes, losses } = format === 'dif' ? writeDif(json) : writeDbase(json);
    await io.writeBytes(destination, bytes);
    return losses.lines();
  }
  if (format === 'slk') {
    const { text, losses } = writeSylk(json);
    await io.writeText(destination, text);
    return losses.lines();
  }
  if (format === 'xls' || format === 'xlt') {
    // Excel 97's own format has a password scheme too weak to offer, so none is written.
    const { bytes, losses } = writeXls(json);
    await io.writeBytes(destination, bytes);
    return losses.lines();
  }
  const base = baseFormat(format);
  const { entries, losses } = base === 'ods' ? writeOds(json) : writeXlsx(json);
  const marked = isTemplate(format) ? asTemplate(entries, format) : asMacroEnabled(entries, format);
  await writePackage(destination, marked, { protection: PROTECTION[format], password });
  return losses?.lines() ?? [];
}

async function save({ as = false, silent = false } = {}) {
  if (!silent) sheet.commitEdit();

  let destination = path;
  let format = file.format;
  let password = file.password;
  if (as || !destination || !WRITABLE.has(format)) {
    if (silent) return false;
    const chosen = await chooseSaveTarget();
    if (!chosen) return false;
    ({ destination, format, password } = chosen);
  } else if (file.losses.length > 0 && !file.confirmed) {
    if (silent) return false;
    const choice = await showChoice(`Save over “${io.baseName(destination)}”?`, `
      <p>When it was opened, these did not come across. Saving over the file
      drops them from it for good:</p>
      <ul class="problem-list">${file.losses.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`, [
      { id: 'cancel', label: 'Cancel' },
      { id: 'copy', label: 'Save a copy…', primary: true },
      { id: 'over', label: 'Save over it' },
    ]);
    if (choice === 'copy') return save({ as: true });
    if (choice !== 'over') return false;
    file.confirmed = true;
  }

  const revision = keeper.revision;
  if (!canProtect(format)) password = null;
  let lost;
  try {
    lost = await writeAs(destination, format, password);
  } catch (error) {
    if (silent) throw error;
    await io.notify(`Cannot save.\n\n${error.message ?? error}`, 'Save failed');
    return false;
  }
  // The file written, which the workbook now is, carries no signature.
  signedPackage = null;
  if (destination !== path || format !== file.format) file = { format, losses: [], confirmed: false, password };
  else file.password = password;
  path = destination;
  document.title = `${io.baseName(destination)} - GRT Grid`;
  model.dirty = keeper.revision !== revision;
  sheet.undo.markSaved();
  redraw();
  if (!silent && lost.length > 0) toast(`Saved ${io.baseName(destination)}, without: ${lost.join('; ')}`);
  await keeper.saved();
  return true;
}

/** A copy written elsewhere, in any format, the spreadsheet open staying as it is; a template is one such copy. */
async function saveCopy(preferred = null) {
  sheet.commitEdit();
  const chosen = await chooseSaveTarget(preferred);
  if (!chosen) return;
  try {
    const lost = await writeAs(chosen.destination, chosen.format, canProtect(chosen.format) ? chosen.password : null);
    toast(lost.length > 0 ? `Saved a copy as ${io.baseName(chosen.destination)}, without: ${lost.join('; ')}` : `Saved a copy as ${io.baseName(chosen.destination)}`);
  } catch (error) {
    await io.notify(`Cannot save.\n\n${error.message ?? error}`, 'Save failed');
  }
}

/** The chosen chart as an SVG picture, as it is drawn on the sheet. */
async function exportChart() {
  const chart = model.charts.find((c) => c.id === sheet.chosenChart);
  if (!chart) return;
  const target = await io.pickToSave(`${chart.title || 'chart'}.svg`, [{ name: 'SVG picture', extensions: ['svg'] }], 'Export chart as image');
  if (!target) return;
  const svg = chartSvg(chartSpec(chart, sheet.engine, model), { width: chart.width ?? 480, height: chart.height ?? 300, background: '#ffffff' });
  await io.writeText(io.withExtension(target, 'svg'), `<?xml version="1.0" encoding="UTF-8"?>\n${svg}\n`);
  toast(`Saved ${io.baseName(target)}`);
}

/** Every function Grid knows, found by typing part of its name; choosing one starts it in the formula bar. */
async function functionList() {
  const names = Object.keys(FUNCTIONS).sort();
  const answer = showPanel('Function', `
    <label>Find<input data-field="find" placeholder="SUM, VLOOKUP, DATE…" autocomplete="off"></label>
    <div class="function-list" id="function-list" role="listbox">${names.map((n) => `<button type="button" data-function="${n}">${n}</button>`).join('')}</div>
    <p class="hint">${names.length} functions. The one chosen goes into the formula bar with its bracket open.</p>`);
  const host = document.getElementById('function-list');
  const find = document.querySelector('#panel-body [data-field="find"]');
  find.addEventListener('input', () => {
    const wanted = find.value.trim().toUpperCase();
    for (const button of host.children) button.hidden = !button.dataset.function.includes(wanted);
  });
  host.addEventListener('click', (event) => {
    const button = event.target.closest('[data-function]');
    if (!button) return;
    document.getElementById('panel-cancel')?.click();
    const input = el('formula-input');
    input.focus();
    input.value = `=${button.dataset.function}(`;
    sheet.updateEdit(input.value);
  });
  await answer;
}

/** Today's date, or the time now, in the active cell, as a value that stays put. */
function insertNow(kind) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const text = kind === 'date'
    ? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    : `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  sheet.setCell(sheet.active.row, sheet.active.col, text);
}

/** Insert, Field: the sheet's name or the document's title written into the active cell. */
function insertField(kind) {
  if (kind === 'date') { insertNow('date'); return; }
  const text = kind === 'sheet' ? sheet.sheet.name : (path ? io.baseName(path).replace(/\.[^.]+$/, '') : 'Untitled');
  sheet.setCell(sheet.active.row, sheet.active.col, parseInput(text).value === text ? text : `'${text}`);
}

/** The look of the active cell, given to the cells chosen next with the mouse. */
function cloneFormatting() {
  const look = { ...sheet.styleAt(sheet.active.row, sheet.active.col) };
  toast('Choose the cells to give this look');
  document.body.classList.add('cloning');
  const apply = () => {
    document.removeEventListener('mouseup', apply, true);
    document.body.classList.remove('cloning');
    // After the grid has taken the new selection.
    setTimeout(() => sheet.formatCells(() => ({ ...look })), 0);
  };
  setTimeout(() => document.addEventListener('mouseup', apply, true), 0);
}

async function askSize(axis) {
  const current = axis === 'row' ? sheet.sheet.rowHeight(sheet.active.row) : sheet.sheet.columnWidth(sheet.active.col);
  const confirmed = await showPanel(axis === 'row' ? 'Row height' : 'Column width', `
    <label>${axis === 'row' ? 'Height' : 'Width'} in pixels<input type="number" data-field="size" min="${axis === 'row' ? 14 : 24}" max="1000" value="${Math.round(current)}"></label>`, 'Apply');
  if (!confirmed) return;
  const size = Number(readFields().size);
  if (Number.isFinite(size) && size > 0) sheet.setSize(axis, size);
}

/** Each row or column as large as what it holds needs. */
function bestSize(axis) {
  const measure = document.createElement('canvas').getContext('2d');
  const shownText = (row, col) => document.querySelector(`.cell[data-row="${row}"][data-col="${col}"]`)?.textContent ?? '';
  sheet.setSize(axis, null, (index) => {
    if (axis === 'row') {
      let lines = 1;
      let size = 13;
      for (let col = 0; col < 60; col += 1) {
        const look = sheet.styleAt(index, col);
        size = Math.max(size, look.size ? look.size * 96 / 72 : 13);
        lines = Math.max(lines, String(sheet.sheet.cell(index, col)?.v ?? '').split('\n').length);
      }
      return Math.round(lines * size * 1.45 + 6);
    }
    let widest = 24;
    for (let row = 0; row < 2000; row += 1) {
      const text = shownText(row, index) || String(sheet.sheet.cell(row, index)?.v ?? '');
      if (!text) continue;
      const look = sheet.styleAt(row, index);
      measure.font = `${look.bold ? 'bold ' : ''}${look.size ? look.size * 96 / 72 : 13}px system-ui, sans-serif`;
      widest = Math.max(widest, measure.measureText(text).width + 12);
    }
    return Math.min(800, Math.round(widest));
  });
}

/** Imports a CSV file, picked or named on the command line, having asked how it is punctuated. */
async function importCsv(named = null) {
  const source = named ?? await io.pickToOpen(io.FILTERS.csv, 'Import CSV');
  if (!source) return;

  const text = await io.readText(source);
  const guess = SheetController.inspectCsv(text);

  const confirmed = await showPanel('Import CSV', `
    <p class="hint">${escapeHtml(guess.reason)}</p>
    <label>Separator<select data-field="separator">
      <option value=","${guess.separator === ',' ? ' selected' : ''}>Comma</option>
      <option value=";"${guess.separator === ';' ? ' selected' : ''}>Semicolon</option>
      <option value="&#9;"${guess.separator === '\t' ? ' selected' : ''}>Tab</option>
    </select></label>
    <label>Decimal point<select data-field="decimal">
      <option value="."${guess.decimal === '.' ? ' selected' : ''}>Full stop, 1.5</option>
      <option value=","${guess.decimal === ',' ? ' selected' : ''}>Comma, 1,5</option>
    </select></label>
    <p class="hint">This replaces everything on the current sheet.</p>
  `, 'Import');

  if (!confirmed) return;

  const fields = readFields();
  const result = sheet.importCsv(text, { separator: fields.separator, decimal: fields.decimal });
  redraw();
  await io.notify(`${result.rows} row(s), ${result.columns} column(s).`, 'Imported');
}

async function exportCsv() {
  const destination = await io.pickToSave('sheet.csv', io.FILTERS.csv, 'Export CSV');
  if (!destination) return;
  await io.writeText(io.withExtension(destination, 'csv'), sheet.exportCsv());
  await io.notify('Saved. Formulas were exported as their calculated values.', 'Exported');
}

// Printing

function printControls(s) {
  const option = (value, label) => `<option value="${value}"${s.what === value ? ' selected' : ''}>${label}</option>`;
  const check = (field, label) => `<label><input type="checkbox" data-print-field="${field}"${s[field] ? ' checked' : ''} />${label}</label>`;
  return `
    <label>Print<select data-print-field="what">
      ${option('sheet', 'This sheet')}${option('all', 'All sheets')}${option('selection', 'The selection')}
    </select></label>
    ${pageControls(s, { margins: true })}
    ${check('fitWidth', 'Fit to width')}
    ${check('gridlines', 'Gridlines')}
    ${check('labels', 'Header and footer')}
    <label>Header<input type="text" data-print-field="header" value="${escapeHtml(s.header ?? '&A')}" size="12" title="&amp;A the sheet, &amp;P the page, &amp;N the pages, &amp;F the file, &amp;D the date" /></label>
    <label>Footer<input type="text" data-print-field="footer" value="${escapeHtml(s.footer ?? 'Page &P of &N')}" size="14" title="&amp;A the sheet, &amp;P the page, &amp;N the pages, &amp;F the file, &amp;D the date" /></label>
    <label>Print area<input type="text" data-print-field="area" value="${escapeHtml(s.area)}" placeholder="Everything" size="9" /></label>
    <label>Rows to repeat<input type="text" data-print-field="repeat" value="${escapeHtml(s.repeat)}" placeholder="None" size="5" /></label>`;
}

/** The active sheet's print settings as the preview's fields, and back. */
function fieldsFromPrint(print) {
  return { ...print, what: 'sheet', area: formatArea(print.area), repeat: formatRows(print.repeatRows) };
}

function printFromFields(s, before) {
  const area = s.area.trim() === '' ? null : parseArea(s.area) ?? before.area;
  const repeatRows = s.repeat.trim() === '' ? null : parseRows(s.repeat) ?? before.repeatRows;
  return {
    size: s.size, width: s.width, height: s.height, orientation: s.orientation, margin: s.margin,
    fitWidth: s.fitWidth, gridlines: s.gridlines, labels: s.labels, header: String(s.header ?? '').slice(0, 200), footer: String(s.footer ?? '').slice(0, 200), area, repeatRows,
  };
}

function printJobs(s) {
  const active = sheet.sheet;
  const printedObjects = printedCharts();
  const own = { ...active.print, ...printFromFields(s, active.print) };
  const paper = { size: own.size, width: own.width, height: own.height, orientation: own.orientation, margin: own.margin };
  if (s.what === 'selection') return [{ sheet: active, setup: own, area: sheet.selection }];
  if (s.what === 'all') {
    return model.sheets.map((each) => (each === active
      ? { sheet: active, setup: own, area: own.area ?? printedArea(active, printedObjects) }
      : { sheet: each, setup: { ...each.print, ...paper }, area: printedArea(each, printedObjects) }));
  }
  return [{ sheet: active, setup: own, area: own.area ?? printedArea(active, printedObjects) }];
}

/** Insert, Headers and Footers: the lines printed above and below each page of this sheet. */
async function headersFooters() {
  const print = sheet.sheet.print ?? {};
  const codes = '&amp;A the sheet, &amp;P the page, &amp;N the pages, &amp;F the file, &amp;D the date';
  if (!await showPanel('Headers and Footers', `
    <label class="inline"><input type="checkbox" data-field="labels"${print.labels ? ' checked' : ''}> Print a header and a footer</label>
    <label>Header<input type="text" data-field="header" maxlength="200" value="${escapeHtml(print.header ?? '&A')}"></label>
    <label>Footer<input type="text" data-field="footer" maxlength="200" value="${escapeHtml(print.footer ?? 'Page &P of &N')}"></label>
    <p class="hint">${codes}.</p>`, 'OK')) return;
  const f = readFields();
  sheet.sheet.print = { ...print, labels: Boolean(f.labels), header: String(f.header ?? '').slice(0, 200), footer: String(f.footer ?? '').slice(0, 200) };
  model.dirty = true;
  redraw();
}

async function printSheets() {
  sheet.commitEdit();
  const active = sheet.sheet;
  const before = active.print;
  const final = await printPreview({
    title: 'Print',
    setup: fieldsFromPrint(before),
    controls: printControls,
    build: (s) => {
      const planned = planPages(printJobs(s));
      const { paper } = planned[0].layout;
      return { width: paper.width, height: paper.height, pages: pageElements(planned, model.styles, printedCharts()) };
    },
  });
  // What was chosen for the sheet stays with it, and is saved with the file.
  sheet.setPrint(active.id, printFromFields(final, before));
}

/** File, Inspect Document: what the workbook carries, and a clean copy without what is ticked. */
async function inspectWorkbook() {
  sheet.commitEdit();
  const out = await inspect(gridFindings(sheet), { toast });
  if (!out) return;
  const confirmed = await showPanel('Clean copy', `
    <label>Format<select data-field="format"><option value="ods">OpenDocument spreadsheet (.ods)</option><option value="xlsx">Excel (.xlsx)</option></select></label>`, 'Choose file');
  if (!confirmed) return;
  const { format } = readFields();
  const base = path ? path.replace(/(\.[^./\\]+)?$/, '-clean') : 'spreadsheet-clean';
  const destination = await io.pickToSave(io.withExtension(base, format), io.FILTERS[format], 'Write the clean copy to');
  if (!destination) return;
  const copy = cleanGridCopy(sheet, out);
  const { entries } = format === 'ods' ? writeOds(copy) : writeXlsx(copy);
  await writePackage(io.withExtension(destination, format), entries, {});
  toast(`Wrote the clean copy as ${io.baseName(io.withExtension(destination, format))}`);
}

/** Tools, Auto-Redact: the local finder marks the cells whose values it flags. */
async function autoRedactDialog() {
  const checks = Object.entries(SENSITIVE_KINDS).map(([key, label]) => `<div class="setting"><span class="label">${escapeHtml(label)}</span><input type="checkbox" data-field="k-${key}" checked /></div>`).join('');
  const confirmed = await showPanel('Auto-Redact', `${checks}
    <label>Words of your own, one a line<textarea data-field="words" rows="3"></textarea></label>
    <p class="hint">The finder runs here, on this computer, over every sheet. Look at the cells it marked before sharing.</p>`, 'Mark');
  if (!confirmed) return;
  const f = readFields();
  const kinds = Object.keys(SENSITIVE_KINDS).filter((key) => f[`k-${key}`]);
  const words = String(f.words ?? '').split('\n').map((w) => w.trim()).filter(Boolean).slice(0, 200);
  const extra = words.length ? [searchPattern(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), { regex: true })] : [];
  let count = 0;
  sheet.record(() => { count = autoRedactCells(sheet, kinds, extra); });
  toast(count ? `${count} cell(s) marked; File, Export As, Redacted Export makes the copy to share` : 'Nothing found to cover');
}

/** File, Export As, Redacted Export: a copy where covered cells, and every cell drawn from them, are gone. */
async function redactedExport() {
  sheet.commitEdit();
  const marked = model.sheets.reduce((sum, each) => sum + [...each.cells.values()].filter((cell) => cell.rd).length, 0);
  if (marked === 0) return toast('No cell is marked to be covered: use Tools, Redact or Auto-Redact first');
  const confirmed = await showPanel('Redacted export', `
    <label>Format<select data-field="format"><option value="pdf">PDF</option><option value="ods">OpenDocument spreadsheet (.ods)</option><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV, the active sheet</option></select></label>
    <p class="hint">${marked} cell(s) are covered, and so is every cell whose formula draws on them. In the copy formulas become their values; comments, links, charts, pivot tables' settings and rules on what cells accept are left out. This spreadsheet is not changed.</p>`, 'Choose file');
  if (!confirmed) return;
  const { format } = readFields();
  const base = path ? path.replace(/(\.[^./\\]+)?$/, '-redacted') : 'spreadsheet-redacted';
  const destination = await io.pickToSave(io.withExtension(base, format), io.FILTERS[format], 'Export the redacted copy to');
  if (!destination) return;
  const { document: copy, covered } = redactedDocument(sheet);
  const target = io.withExtension(destination, format);
  if (format === 'pdf') {
    const shared = new GridModel(copy);
    const planned = planPages(shared.sheets.map((each) => ({ sheet: each, setup: each.print, area: printedArea(each) })));
    const rendered = [];
    for (const page of pdfPages(planned, shared.styles, [])) rendered.push(await renderToPdf(page, { audit: false, report: { replaced: 0 } }));
    await io.writeBytes(target, await mergePdfPages(rendered));
  } else if (format === 'csv') {
    const shared = new GridModel(copy);
    const index = Math.max(0, model.sheets.findIndex((each) => each.id === sheet.sheetId));
    await io.writeText(target, csvOf(shared.sheets[index]));
  } else {
    const { entries } = format === 'ods' ? writeOds(copy) : writeXlsx(copy);
    await writePackage(target, entries, {});
  }
  toast(`Exported the redacted copy, ${covered} cell(s) covered, as ${io.baseName(target)}`);
}

/** A sheet's values as CSV, for the redacted copy. */
function csvOf(each) {
  const bounds = each.usedBounds();
  if (!bounds) return '';
  const lines = [];
  for (let row = 0; row <= bounds.bottom; row += 1) {
    const cells = [];
    for (let col = 0; col <= bounds.right; col += 1) {
      const value = each.valueAt(row, col);
      const text = value === null || value === undefined ? '' : String(value);
      cells.push(/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
    }
    lines.push(cells.join(','));
  }
  return `${lines.join('\n')}\n`;
}

async function exportPdf() {
  sheet.commitEdit();
  const destination = await io.pickToSave(io.withExtension(path ?? 'spreadsheet.grt', 'pdf'), io.FILTERS.pdf, 'Export PDF');
  if (!destination) return;
  // Every sheet, each on its own paper as its print settings say.
  const objects = printedCharts();
  const planned = planPages(model.sheets.map((each) => ({ sheet: each, setup: each.print, area: printedArea(each, objects) })));
  const report = { replaced: 0 };
  const rendered = [];
  for (const page of pdfPages(planned, model.styles, objects)) rendered.push(await renderToPdf(page, { audit: false, report }));
  await io.writeBytes(io.withExtension(destination, 'pdf'), await mergePdfPages(rendered));
  toast(report.replaced > 0
    ? `Exported ${planned.length} page(s), ${report.replaced} character(s) the PDF font cannot draw, replaced; printing to PDF keeps them`
    : `Exported ${planned.length} page(s)`, report.replaced > 0);
}

/** File › Export as Image: the selected cells, or all a sheet holds, as a PNG, JPEG, WebP or SVG picture. */
async function exportImage() {
  sheet.commitEdit();
  const chosen = sheet.selection;
  const single = chosen.top === chosen.bottom && chosen.left === chosen.right;
  const confirmed = await showPanel('Export as Image', `
    <label>Format<select data-field="format">
      <option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP, without loss</option><option value="svg">SVG</option>
    </select></label>
    <label>Cells<select data-field="what">
      <option value="selection"${single ? '' : ' selected'}>The selected cells</option>
      <option value="sheet"${single ? ' selected' : ''}>All this sheet holds</option>
    </select></label>
    <label>Fineness<select data-field="scale">
      <option value="1">As on screen</option><option value="2" selected>Twice as fine</option><option value="3">Three times as fine</option>
    </select></label>
    <label>JPEG quality<input type="number" data-field="quality" min="10" max="100" value="90" /></label>`, 'Export');
  if (!confirmed) return;
  const fields = readFields();
  const format = ['png', 'jpeg', 'webp', 'svg'].includes(fields.format) ? fields.format : 'png';
  const objects = printedCharts();
  const area = fields.what === 'selection' ? chosen : printedArea(sheet.sheet, objects);
  if (!area) {
    toast('This sheet holds nothing to export');
    return;
  }
  const picture = areaSvg(sheet.sheet, model.styles, area, objects);
  const extension = format === 'jpeg' ? 'jpg' : format;
  const picked = await io.pickToSave(io.withExtension((path ?? 'spreadsheet').replace(/\.[^.\\/]*$/, ''), extension), io.FILTERS[format], 'Export as Image');
  if (!picked) return;
  const destination = format === 'jpeg' && /\.jpe?g$/i.test(picked) ? picked : io.withExtension(picked, extension);
  let bytes;
  try {
    if (format === 'svg') {
      bytes = new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>\n${picture.svg}\n`);
    } else {
      const scale = [1, 2, 3].includes(Number(fields.scale)) ? Number(fields.scale) : 2;
      const png = await rasterizeSvg(picture.svg, picture.width, picture.height, scale);
      if (format === 'png') bytes = png;
      else {
        const pixels = await decodePixels(png);
        const quality = Math.min(100, Math.max(10, Number(fields.quality) || 90)) / 100;
        bytes = format === 'webp' ? encodeWebp(pixels) : (await encodePixels(pixels, { format: 'jpeg', quality })).bytes;
      }
    }
  } catch (error) {
    await io.notify(`Cannot make the picture.\n\n${error.message ?? error}`, 'Export as Image');
    return;
  }
  await io.writeBytes(destination, bytes);
  toast(`Exported ${io.baseName(destination)}`);
}

// Settings

async function openSettings() {
  const themes = THEMES.map((theme) => (
    `<option value="${theme.id}"${theme.id === settings.theme ? ' selected' : ''}>${theme.label}</option>`
  )).join('');

  const modes = MODES.map((mode) => (
    `<option value="${mode.id}"${mode.id === settings.autosave ? ' selected' : ''}>${mode.label}</option>`
  )).join('');

  const confirmed = await showPanel('Settings', `
    <label>Theme<select data-field="theme">${themes}</select></label>
    <label>Keep unsaved work<select data-field="autosave">${modes}</select></label>
    <p class="hint">Every couple of seconds of quiet. A recovery copy is offered
    back if the program closes unexpectedly; onto the file saves the
    spreadsheet itself, once it has a name.</p>
    <p class="hint">There is no scripting engine in this program and there will
    not be one. Macros are the historical infection vector for spreadsheets, and
    a spreadsheet that cannot run code cannot carry one.</p>
  `, 'Apply');

  if (!confirmed) return;
  settings = normaliseSettings({ ...settings, ...readFields() });
  applyTheme(settings.theme);
  keeper.setMode(settings.autosave);
  io.writeSettings(settings);
}

// Wiring

function wire() {
  el('grid').addEventListener('scroll', () => view.draw(), { passive: true });
  el('grid').addEventListener('mousedown', onGridMouseDown);
  el('grid').addEventListener('click', onSlicerClick);
  el('sheet-view-badge').addEventListener('click', () => sheetViewsDialog(sheet, toast));
  el('grid').addEventListener('change', (event) => {
    const select = event.target.closest?.('.timeline-level');
    const id = select?.closest('.slicer-frame')?.dataset.slicer;
    if (!id) return;
    sheet.updateSlicer(id, { level: select.value });
    redraw();
  });
  el('grid').addEventListener('dblclick', onGridDoubleClick);
  // The wheel over a split's top or left pane turns that pane on its own, three lines a notch.
  el('grid').addEventListener('wheel', (event) => {
    const pane = event.target.closest?.('[data-pane]')?.dataset.pane;
    if (!pane) return;
    const sideways = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
    const amount = Math.sign(sideways ? event.deltaX || event.deltaY : event.deltaY) * 3;
    if (view.scrollPane(pane, sideways ? 0 : amount, sideways ? amount : 0)) event.preventDefault();
  }, { passive: false });
  // The comment of the cell under the pointer is shown while it stays there.
  el('grid').addEventListener('mouseover', (event) => {
    const node = event.target.closest?.('.cell.has-note');
    const next = node ? { row: Number(node.dataset.row), col: Number(node.dataset.col) } : null;
    const was = view.hoverNote;
    if (was?.row === next?.row && was?.col === next?.col) return;
    view.hoverNote = next;
    view.draw();
  });
  el('grid').addEventListener('mouseleave', () => {
    if (!view.hoverNote) return;
    view.hoverNote = null;
    view.draw();
  });

  el('formula-input').addEventListener('focus', () => sheet.beginEdit());
  el('formula-input').addEventListener('input', (event) => {
    autoInput(event);
    sheet.updateEdit(event.target.value);
  });
  el('formula-input').addEventListener('keydown', onFormulaKey);

  el('btn-new').onclick = () => newConfirmed();
  el('btn-open').onclick = async () => {
    const chosen = await io.pickToOpen(io.FILTERS.spreadsheets, 'Open spreadsheet');
    if (chosen) await openConfirmed(chosen);
  };
  el('btn-save').onclick = () => save();
  el('btn-undo').onclick = () => sheet.step(-1);
  el('btn-redo').onclick = () => sheet.step(1);
  el('btn-settings').onclick = () => openSettings();
  el('btn-import-csv').onclick = () => importCsv();
  el('btn-export-csv').onclick = () => exportCsv();
  el('btn-print').onclick = () => printSheets();

  el('style-picker').onchange = (event) => {
    sheet.applyStyle(event.target.value);
  };
  // The Formatting bar's font name, size and colours, over the cells chosen, as Calc's bar sets them.
  const backToGrid = () => { redraw(); el('grid').focus(); };
  barBox(el('font-picker'), (value) => sheet.formatCells({ font: value.trim() || null }), backToGrid);
  barBox(el('size-picker'), (value) => { const size = Number(value); sheet.formatCells({ size: size >= 4 && size <= 96 ? size : null }); }, backToGrid);
  el('color-picker').onchange = (event) => { sheet.formatCells({ color: event.target.value }); backToGrid(); };
  el('bg-picker').onchange = (event) => { sheet.formatCells({ bg: event.target.value }); backToGrid(); };
  for (const holder of document.querySelectorAll('[data-icon-static]')) holder.innerHTML = icon(holder.dataset.iconStatic) ?? '';

  el('btn-insert-row').onclick = () => sheet.insertRows(sheet.selection.top, rowsSelected());
  el('btn-insert-col').onclick = () => sheet.insertColumns(sheet.selection.left, colsSelected());
  el('btn-delete-row').onclick = () => sheet.deleteRows(sheet.selection.top, rowsSelected());
  el('btn-delete-col').onclick = () => sheet.deleteColumns(sheet.selection.left, colsSelected());

  el('btn-add-sheet').onclick = () => sheet.addSheet();
  el('sheet-tabs').addEventListener('click', (event) => {
    const tab = event.target.closest('[data-sheet]');
    if (!tab) return;
    // Ctrl adds a sheet to those selected, Shift selects every sheet from the active one to it, as in Calc.
    if (event.ctrlKey || event.metaKey) sheet.toggleGrouped(tab.dataset.sheet);
    else if (event.shiftKey) {
      const shown = model.sheets.filter((x) => !x.hidden).map((x) => x.id);
      const [a, b] = [shown.indexOf(sheet.sheetId), shown.indexOf(tab.dataset.sheet)].sort((x, y) => x - y);
      sheet.selectSheets(shown.slice(a, b + 1));
    } else sheet.switchSheet(tab.dataset.sheet, { keepGroup: true });
  });
  el('sheet-tabs').addEventListener('dblclick', (event) => {
    const tab = event.target.closest('[data-sheet]');
    if (tab) sheets.renameSheetDialog(sheet, tab.dataset.sheet, toast);
  });
  // The right click over cells, row and column headers, with Calc's own items for each.
  el('grid').addEventListener('contextmenu', (event) => {
    const colHead = event.target.closest('.grid-column-header [data-col]');
    const rowHead = event.target.closest('.grid-row-header [data-row]');
    const cellNode = event.target.closest('.cell[data-row][data-col]');
    if (!colHead && !rowHead && !cellNode) return;
    const within = (r, c) => r >= sheet.selection.top && r <= sheet.selection.bottom && c >= sheet.selection.left && c <= sheet.selection.right;
    let paths;
    if (colHead) {
      const col = Number(colHead.dataset.col);
      if (!(col >= sheet.selection.left && col <= sheet.selection.right && sheet.selection.top === 0)) sheet.selectColumn(col);
      paths = ['Edit/Cut', 'Edit/Copy', 'Edit/Paste', 'separator', 'Sheet/Insert Columns/Columns Before', 'Sheet/Insert Columns/Columns After', 'Sheet/Delete Columns', 'Sheet/Delete Contents', 'separator', 'Format/Columns/Width…', 'Format/Columns/Optimal Width', 'separator', 'Format/Columns/Hide', 'Format/Columns/Show', 'separator', 'Format/Cells…'];
    } else if (rowHead) {
      const row = Number(rowHead.dataset.row);
      if (!(row >= sheet.selection.top && row <= sheet.selection.bottom && sheet.selection.left === 0)) sheet.selectRow(row);
      paths = ['Edit/Cut', 'Edit/Copy', 'Edit/Paste', 'separator', 'Sheet/Insert Rows/Rows Above', 'Sheet/Insert Rows/Rows Below', 'Sheet/Delete Rows', 'Sheet/Delete Contents', 'separator', 'Format/Rows/Height…', 'Format/Rows/Optimal Height', 'separator', 'Format/Rows/Hide', 'Format/Rows/Show', 'separator', 'Format/Cells…'];
    } else {
      const row = Number(cellNode.dataset.row);
      const col = Number(cellNode.dataset.col);
      if (!within(row, col)) sheet.select(row, col);
      paths = ['Edit/Cut', 'Edit/Copy', 'Edit/Paste', 'Edit/Paste Special/Paste Special…', 'separator', 'Sheet/Insert Rows/Rows Above', 'Sheet/Insert Columns/Columns Before', 'Sheet/Delete Rows', 'Sheet/Delete Columns', 'Sheet/Delete Contents', 'separator', 'Insert/Comment', 'Sheet/Cell Comments/Edit Comment', 'separator', 'Format/Merge and Unmerge Cells/Merge Cells', 'Format/Cells…'];
    }
    redraw();
    const items = contextItems(menus, paths);
    if (items.length) showContextMenu(event, items);
  });
  el('sheet-tabs').addEventListener('contextmenu', (event) => {
    const tab = event.target.closest('[data-sheet]');
    if (!tab) return;
    sheet.switchSheet(tab.dataset.sheet, { keepGroup: true });
    showContextMenu(event, sheets.tabMenuItems(sheet, tab.dataset.sheet, toast));
  });

  menus = gridMenus({
    sheet: () => sheet,
    toast,
    actions: {
      newFile: () => el('btn-new').click(),
      open: () => el('btn-open').click(),
      save: () => save(),
      saveAs: () => save({ as: true }),
      importCsv: () => importCsv(),
      exportCsv: () => exportCsv(),
      exportPdf: () => exportPdf(),
      exportImage: () => exportImage(),
      autoRedact: () => autoRedactDialog(),
      inspect: () => inspectWorkbook(),
      signatures: () => showSignatures({
        title: 'Digital signatures',
        check: (trusted) => (signedPackage ? packageSignatures(signedPackage, trusted) : []),
        settings: () => settings,
        saveSettings: () => io.writeSettings(settings),
        pickCertificate: async () => {
          const chosen = await io.pickToOpen(io.FILTERS.certificate, 'Trust a certificate');
          return chosen ? io.readBytes(chosen) : null;
        },
        toast,
      }).catch((error) => io.notify(String(error.message ?? error), 'Digital signatures')),
      signPdf: () => signExistingPdf({
        pickToOpen: io.pickToOpen, pickToSave: io.pickToSave, readBytes: io.readBytes, writeBytes: io.writeBytes,
        trusted: () => trustedOf(settings), toast,
      }).catch((error) => io.notify(String(error.message ?? error), 'Sign Existing PDF')),
      redactedExport: () => redactedExport(),
      print: () => printSheets(),
      headersFooters: () => headersFooters(),
      settings: () => openSettings(),
      setPrintArea: () => {
        const { top, left, bottom, right } = sheet.selection;
        sheet.setPrint(sheet.sheetId, { area: { top, left, bottom, right } });
      },
      clearPrintArea: () => sheet.setPrint(sheet.sheetId, { area: null }),
      repeatRows: () => {
        const { top, bottom } = sheet.selection;
        sheet.setPrint(sheet.sheetId, { repeatRows: { top, bottom } });
      },
      removeBreaks: () => sheet.setPrint(sheet.sheetId, { rowBreaks: [], colBreaks: [] }),
      saveCopy: () => saveCopy(),
      saveTemplate: () => saveCopy('ots'),
      templates: () => templateManager({ extensions: ['ots', 'xltx', 'xltm', 'xlt'], open: openConfirmed, toast }),
      startCenter: () => startCenter({ kind: 'spreadsheet', extensions: ['ots', 'xltx', 'xltm'], newDocument: () => el('btn-new').click(), openFile: () => el('btn-open').click(), open: openConfirmed, templates: () => templateManager({ extensions: ['ots', 'xltx', 'xltm', 'xlt'], open: openConfirmed, toast }) }),
      everywhere: () => searchEverywhere({ kind: 'grid', open: openConfirmed, toast }),
      // The text of this sheet's cells, row by row; numbers and formulas are not checked.
      spelling: () => spellingOverItems({
        checker: spellChecker,
        toast,
        language: () => spellLanguage() ?? settings.spellLanguage,
        setLanguage: (tag) => { settings.spellLanguage = tag; io.writeSettings(settings); },
        grammar: () => false,
        items: () => [...sheet.sheet.cells]
          .filter(([, cell]) => !cell.f && typeof cell.v === 'string')
          .map(([at, cell]) => ({ key: at, label: `Cell ${a1(...at.split(',').map(Number))}`, text: cell.v }))
          .sort((x, y) => { const [ar, ac] = x.key.split(',').map(Number); const [br, bc] = y.key.split(',').map(Number); return ar - br || ac - bc; }),
        show: (issue) => { const [row, col] = issue.item.key.split(',').map(Number); sheet.select(row, col); redraw(); },
        replace: (key, from, to, text) => {
          const [row, col] = key.split(',').map(Number);
          const value = String(sheet.sheet.cells.get(key)?.v ?? '');
          sheet.record(() => sheet.setCellQuietly(row, col, value.slice(0, from) + text + value.slice(to)));
          redraw();
        },
      }),
      customize: async () => {
        const next = await customizeDialog(menus, settings.keyboard);
        if (!next) return;
        settings.keyboard = applyShortcuts(menus, next);
        io.writeSettings(settings);
        toast('Shortcuts saved');
      },
      reload: () => { if (path) openConfirmed(path); else toast('This spreadsheet has not been saved yet'); },
      versions: () => versionsDialog(versionsHost()),
      euroConverter: () => euroConverterDialog(sheet, toast),
      documentConverter: () => documentConverterDialog({
        pickFiles: () => io.pickManyToOpen(io.FILTERS.spreadsheets, 'Document Converter'),
        pickFolder: () => io.pickFolder('Target Folder'),
        convert: convertFile,
      }),
      toggleSidebar: () => el('properties').classList.toggle('hidden'),
      drawGrid: (key) => {
        if (key === 'helplines') settings.helplines = settings.helplines === false;
        else settings.drawGrid[key] = !settings.drawGrid[key];
        io.writeSettings(settings);
        redraw();
      },
      drawGridOn: (key) => (key === 'helplines' ? settings.helplines !== false : Boolean(settings.drawGrid?.[key])),
      functionList: () => functionList(),
      // View › Navigator and Gallery: the sidebar opened at its deck, or closed when it already shows it.
      deck: (id) => {
        const bar = el('properties');
        const open = !bar.classList.contains('hidden') && bar.querySelector(`[data-deck="${id}"]`)?.getAttribute('aria-selected') === 'true';
        bar.classList.toggle('hidden', open);
        if (!open) properties.show(id);
      },
      deckOn: (id) => !el('properties').classList.contains('hidden') && el('properties').querySelector(`[data-deck="${id}"]`)?.getAttribute('aria-selected') === 'true',
      fullScreen: async () => {
        try {
          if (document.fullscreenElement) await document.exitFullscreen();
          else await document.documentElement.requestFullscreen();
        } catch {
          toast('The window cannot go full screen here');
        }
      },
      fullScreenOn: () => Boolean(document.fullscreenElement),
      splitWindow: () => splitWindow(),
      insertSlicer: (kind) => insertSlicer(kind),
      insertDate: () => insertNow('date'),
      insertField: (kind) => insertField(kind),
      insertSheetFromFile: () => insertSheetFromFile(),
      compareDocument: () => changesFromFile('compare'),
      mergeDocument: () => changesFromFile('merge'),
      fillSheets: async () => {
        const labels = [['text', 'Text'], ['numbers', 'Numbers, dates and times'], ['formulas', 'Formulas'], ['comments', 'Comments'], ['formats', 'Formats']];
        const ok = await showPanel('Fill Sheets', `
          ${labels.map(([k, l]) => `<label class="inline"><input type="checkbox" data-field="${k}"${k === 'comments' ? '' : ' checked'}> ${l}</label>`).join('')}
          <label class="inline"><input type="checkbox" data-field="skipEmpty"> Skip empty cells</label>
          <p class="hint">The selected cells go to the same place on ${sheet.groupedSheets.length - 1 === 1 ? 'the other sheet' : `the other ${sheet.groupedSheets.length - 1} sheets`} selected.</p>`, 'OK');
        if (!ok) return;
        const f = readFields();
        sheet.fillSheets(Object.fromEntries([...labels.map(([k]) => k), 'skipEmpty'].map((k) => [k, Boolean(f[k])])));
        redraw();
      },
      toggleAutoSpelling: () => {
        settings.autoSpelling = !settings.autoSpelling;
        view.spelling = settings.autoSpelling ? spellingHost : null;
        io.writeSettings(settings);
        redraw();
      },
      autoSpellingOn: () => Boolean(settings.autoSpelling),
      thesaurus: () => gridThesaurus({ sheet, input: el('formula-input'), lang: spellLanguage() ?? settings.spellLanguage, toast }).then((changed) => changed && redraw()),
      chinese: () => gridChinese({ sheet, toast }).then((changed) => changed && redraw()),
      hanja: () => gridHanja({ sheet, toast }).then((changed) => changed && redraw()),
      languageForAll: async () => {
        const tag = await askLanguage('all', model.language ?? '');
        if (tag === null) return;
        sheet.setLanguage(tag);
        toast(tag ? `The document is in ${LANGUAGE_NAMES.get(tag) ?? tag}` : 'The document uses the program\'s language again');
        redraw();
      },
      hyphenation: () => sheet.toggleLook('hyphenate'),
      hyphenationOn: () => Boolean(sheet.styleAt(sheet.active.row, sheet.active.col).hyphenate),
      autocorrectOptions: async () => {
        const next = await autocorrectOptions(settings.autocorrect);
        if (!next) return;
        settings.autocorrect = next;
        io.writeSettings(settings);
      },
      dataProvider: () => dataProviderDialog(sheet, toast, io),
      refreshRange: () => refreshRange(sheet, toast, io),
      xmlSource: () => xmlSourceDialog(sheet, toast, io),
      insertTime: () => insertNow('time'),
      cloneFormatting: () => cloneFormatting(),
      pasteSome: (options) => pasteSome(options),
      pasteUnformatted: () => pasteUnformatted(),
      pasteSpecial: () => pasteSpecialDialog(),
      exportChart: () => exportChart(),
      drawing,
      askSize: (axis) => askSize(axis),
      bestSize: (axis) => bestSize(axis),
      about: () => aboutDialog({ name: 'GRT Grid', version: runtime.version }),
      toggleAutoInput: () => { autoInputOn = !autoInputOn; toast(autoInputOn ? 'AutoInput on' : 'AutoInput off'); },
      autoInputOn: () => autoInputOn,
      cycleReference: () => {
        const input = el('formula-input');
        if (!String(sheet.sheet.cell(sheet.active.row, sheet.active.col)?.f ?? '').length) return;
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
        const cycled = cycleReference(input.value, input.value.length);
        if (cycled) { input.value = cycled.text; sheet.updateEdit(cycled.text); }
      },
      licences: () => licencesDialog({ name: 'GRT Grid' }),
      help: () => openHelp(),
      text,
      properties: () => propertiesDialog(),
    },
  });
  settings.keyboard = applyShortcuts(menus, settings.keyboard);
  addWindowMenu(menus, tabs);
  createMenubar(el('menubar'), menus);
  tabs.install().catch(() => {});
  installHelp({ name: 'GRT Grid', about: 'spreadsheet', pages: GRID_PAGES, menus });
  toolbars = wireToolbars(document.querySelector('.toolbars'), menus);
  // The cell style list shows each style as it looks, and the selected cells take it while it is pointed at.
  cellStylePreview = livePreview(el('style-picker'), {
    look: (id) => {
      const style = model.styles[id] ?? {};
      return { fontWeight: style.bold ? '700' : '', fontStyle: style.italic ? 'italic' : '', color: style.color ?? '', backgroundColor: style.bg ?? '' };
    },
    preview: (id) => previewCells((node, row, col) => {
      const style = model.styles[id] ?? {};
      const value = sheet.sheet.valueAt(row, col);
      applyLook(node, style, value);
      if (style.format) node.textContent = formatValue(value, style.format);
    }),
    restore: () => view.draw(),
  });
  el('zoom-out').onclick = () => { text.setZoom(text.zoom() / 1.25); redraw(); };
  el('zoom-in').onclick = () => { text.setZoom(text.zoom() * 1.25); redraw(); };
  el('zoom-label').onclick = () => text.zoomDialog();
  wireFormatBar();

  document.addEventListener('keydown', onKey);
  document.addEventListener('copy', onCopy);
  document.addEventListener('paste', onPaste);
  document.addEventListener('cut', onCut);
}

const rowsSelected = () => sheet.selection.bottom - sheet.selection.top + 1;
const colsSelected = () => sheet.selection.right - sheet.selection.left + 1;

function onGridMouseDown(event) {
  // Presses on drawings, their handles, or with a drawing tool in hand are the drawing layer's.
  if (event.target.closest('.sheet-drawing, .sheet-draw-overlay [data-handle], .sheet-draw-overlay.drawing-tool, .drawing-editor')) return;
  const frame = event.target.closest('.chart-frame');
  if (frame) {
    event.preventDefault();
    dragChart(event, frame);
    return;
  }
  const slicerNode = event.target.closest('.slicer-frame');
  if (slicerNode) {
    onSlicerMouseDown(event, slicerNode);
    return;
  }
  if (sheet.chosenSlicer) sheet.chooseSlicer(null);
  if (sheet.chosenChart) sheet.chooseChart(null);
  const bar = event.target.closest('.split-bar');
  if (bar) {
    event.preventDefault();
    dragSplit(event, bar.dataset.split);
    return;
  }
  const button = event.target.closest('.filter-button, .list-button');
  if (button) {
    event.preventDefault();
    if (button.classList.contains('filter-button')) dialogs.filterValuesDialog(sheet, Number(button.dataset.col));
    else dropChoices();
    return;
  }
  const scenario = event.target.closest('.scenario-button');
  if (scenario) {
    event.preventDefault();
    scenarioChoice(sheet, scenario.dataset.scenario, toast).then(() => redraw());
    return;
  }
  const toggle = event.target.closest('.outline-toggle');
  if (toggle) {
    event.preventDefault();
    const group = { start: Number(toggle.dataset.start), end: Number(toggle.dataset.end) };
    sheet.setGroupHidden(toggle.dataset.axis, group, toggle.textContent !== '+');
    return;
  }
  const head = event.target.closest('.column-head, .row-head');
  if (head) {
    if (head.dataset.col !== undefined) sheet.selectColumn(Number(head.dataset.col));
    else sheet.selectRow(Number(head.dataset.row));
    return;
  }

  const cell = event.target.closest('.cell');
  if (!cell) return;
  sheet.select(Number(cell.dataset.row), Number(cell.dataset.col), { extend: event.shiftKey });
  // In the Detective's Fill Mode each cell clicked shows what its formula reads, until Esc.
  if (sheet.fillMode) sheet.trace('precedents', Number(cell.dataset.row), Number(cell.dataset.col));
  // Ctrl and a click on a linked cell shows where the link goes, and follows it only inside the workbook.
  if ((event.ctrlKey || event.metaKey) && cell.classList.contains('has-link')) {
    const href = sheet.linkAt(Number(cell.dataset.row), Number(cell.dataset.col));
    if (href) showLink(href, cell.textContent, { follow: goToPlace, toast });
  }
}

/** Goes to a place a link inside the workbook names: Sheet2.A1, Sheet2!A1, 'My sheet'.B4 or a cell of this sheet. */
function goToPlace(target) {
  const match = /^(?:'?(.+?)'?[.!])?\$?([A-Za-z]{1,3})\$?(\d{1,7})(?::.*)?$/.exec(target);
  if (!match) return toast(`There is no place called ${target} in this workbook`);
  const [, name, letters, digits] = match;
  if (name) {
    const found = model.sheets.find((each) => each.name === name);
    if (!found) return toast(`There is no sheet called ${name}`);
    sheet.switchSheet(found.id);
  }
  const col = [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  sheet.select(Number(digits) - 1, col);
  view.revealActive();
}

function onGridDoubleClick(event) {
  const bar = event.target.closest('.split-bar');
  if (bar) {
    removeSplitLine(bar.dataset.split);
    return;
  }
  const frame = event.target.closest('.chart-frame');
  if (frame) {
    const chart = model.charts.find((c) => c.id === frame.dataset.chart);
    if (chart) dialogs.chartDialog(sheet, chart);
    return;
  }
  const cell = event.target.closest('.cell');
  if (!cell) return;
  sheet.select(Number(cell.dataset.row), Number(cell.dataset.col));
  el('formula-input').focus();
}

/**
 * View › Split Window: splits the window above and left of the active cell, or takes the split away.
 * The window scrolls by the panes' size, so what it showed stays where it was.
 */
function splitWindow() {
  const grid = el('grid');
  const before = sheet.sheet.split;
  if (before) {
    sheet.setSplit(null);
    if (sheet.sheet.split) return;
    grid.scrollTop = Math.max(0, grid.scrollTop - before.y);
    grid.scrollLeft = Math.max(0, grid.scrollLeft - before.x);
  } else {
    const split = view.splitHere();
    sheet.setSplit(split);
    if (!sheet.sheet.split) return;
    grid.scrollTop += split.y;
    grid.scrollLeft += split.x;
  }
  view.draw();
}

/** Drags the line between a split's panes; a line dragged to the edge, or double-clicked, goes. */
function dragSplit(event, kind) {
  const start = { x: event.clientX, y: event.clientY, split: { ...sheet.sheet.split } };
  const across = kind === 'across';
  const sizeAt = (e) => Math.max(0, Math.round((across ? start.split.y + (e.clientY - start.y) / text.zoom()
    : start.split.x + (e.clientX - start.x) / text.zoom() * (sheet.sheet.rightToLeft ? -1 : 1))));
  const live = (size) => {
    sheet.sheet.split = { ...start.split, [across ? 'y' : 'x']: Math.max(1, size) };
    view.rebuildOffsets();
    view.draw();
  };
  const onMove = (e) => live(sizeAt(e));
  const onUp = (e) => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    const size = sizeAt(e);
    if (size === (across ? start.split.y : start.split.x)) {
      sheet.sheet.split = start.split;
      view.rebuildOffsets();
      view.draw();
      return;
    }
    // Put back as it was, so the step to undo starts from there.
    sheet.sheet.split = start.split;
    if (size < 8) removeSplitLine(kind);
    else {
      sheet.setSplit({ ...start.split, [across ? 'y' : 'x']: size });
      view.draw();
    }
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

/** Takes away one line of a split, the window scrolled back so what the main pane showed stays put. */
function removeSplitLine(kind) {
  const split = sheet.sheet.split;
  if (!split) return;
  const across = kind === 'across';
  sheet.setSplit({ ...split, [across ? 'y' : 'x']: 0 });
  if (sheet.sheet.split === split) return;
  const grid = el('grid');
  if (across) grid.scrollTop = Math.max(0, grid.scrollTop - split.y);
  else grid.scrollLeft = Math.max(0, grid.scrollLeft - split.x);
  view.draw();
}

/** A press in a slicer: its buttons are clicked, its title moves it, its corner resizes it, and anywhere else chooses it. */
function onSlicerMouseDown(event, node) {
  const id = node.dataset.slicer;
  if (sheet.chosenChart) sheet.chooseChart(null);
  if (sheet.chosenSlicer !== id) sheet.chooseSlicer(id);
  if (event.target.closest('button, select')) return;
  event.preventDefault();
  const slicer = sheet.slicerById(id);
  if (!slicer) return;
  const resizing = event.target.classList.contains('slicer-handle');
  if (!resizing && !event.target.closest('.slicer-head')) return;
  const start = { x: event.clientX, y: event.clientY, box: view.slicerBox(slicer) };
  let moved = false;
  const delta = (e) => ({ dx: (e.clientX - start.x) / text.zoom() * (sheet.sheet.rightToLeft ? -1 : 1), dy: (e.clientY - start.y) / text.zoom() });
  const onMove = (e) => {
    const { dx, dy } = delta(e);
    if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    moved = true;
    if (resizing) {
      node.style.width = `${Math.max(100, start.box.width + dx)}px`;
      node.style.height = `${Math.max(70, start.box.height + dy)}px`;
    } else {
      node.style.transform = `translate(${Math.max(0, start.box.x + dx)}px, ${Math.max(0, start.box.y + dy)}px)${view.flip}`;
    }
  };
  const onUp = (e) => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    if (!moved) return;
    const { dx, dy } = delta(e);
    if (resizing) sheet.updateSlicer(id, { width: Math.round(Math.max(100, start.box.width + dx)), height: Math.round(Math.max(70, start.box.height + dy)) });
    else sheet.updateSlicer(id, { anchor: view.anchorAt(Math.max(0, start.box.x + dx), Math.max(0, start.box.y + dy)) });
    redraw();
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

/** A click on a slicer's item or a timeline's period filters by it; with Ctrl it adds or takes away, with Shift a timeline's span grows. */
function onSlicerClick(event) {
  const button = event.target.closest?.('.slicer-item, .timeline-period, .slicer-clear');
  const id = button?.closest('.slicer-frame')?.dataset.slicer;
  const slicer = id ? sheet.slicerById(id) : null;
  if (!slicer) return;
  event.preventDefault();
  if (button.classList.contains('slicer-clear')) {
    if (slicer.kind === 'timeline') sheet.setTimelineSpan(id, null); else sheet.setSlicerChoice(id, null);
  } else if (button.classList.contains('slicer-item')) {
    const { items } = slicerItems(sheet, sheet.sheet, slicer);
    sheet.setSlicerChoice(id, slicerChoice(items, button.dataset.key, { add: event.ctrlKey || event.metaKey }));
  } else {
    const { span } = timelinePeriods(sheet, sheet.sheet, slicer);
    const period = { start: Number(button.dataset.start), end: Number(button.dataset.end) };
    sheet.setTimelineSpan(id, timelineChoice(span, period, { extend: event.shiftKey }));
  }
  redraw();
  // The same button keeps the focus once the slicer is drawn again, for the keyboard.
  const again = el('grid').querySelector(`.slicer-frame[data-slicer="${id}"] ${button.dataset.key !== undefined ? `[data-key="${CSS.escape(button.dataset.key)}"]` : button.dataset.start ? `[data-start="${button.dataset.start}"]` : '.slicer-clear'}`);
  again?.focus();
}

/**
 * Insert › Slicer and Insert › Timeline: a box filtering the pivot table at the active cell, or the table around it.
 * A timeline offers only the fields that hold dates.
 */
async function insertSlicer(kind) {
  sheet.commitEdit();
  const pivot = sheet.pivotAt(sheet.active.row, sheet.active.col)?.id ?? null;
  let fields;
  if (pivot) fields = slicerFields(sheet, sheet.sheet, { pivot, kind });
  else if (sheet.sheet.filter) fields = slicerFields(sheet, sheet.sheet, { kind });
  else {
    // Read the table around the active cell as if it had an AutoFilter, without giving it one yet.
    const area = sheet.dataArea();
    fields = slicerFields(sheet, Object.create(sheet.sheet, { filter: { value: { area, columns: {} } } }), { kind });
  }
  const name = kind === 'timeline' ? 'Timeline' : 'Slicer';
  if (!fields.length) {
    toast(kind === 'timeline' ? 'No column of dates here: a timeline needs a table or a pivot table with dates' : 'No table here: a slicer needs a table with headings, or a pivot table');
    return;
  }
  const answer = await showPanel(`Insert ${name}`, `
    <label>${pivot ? 'Field of the pivot table' : 'Column of the table'}<select data-field="field">
      ${fields.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('')}
    </select></label>
    <p class="hint">${kind === 'timeline'
    ? 'A timeline keeps the rows whose date falls in the periods you choose. Shift+click chooses a span.'
    : 'A slicer keeps the rows with the values you choose. Ctrl+click chooses more than one.'}</p>`, 'Insert');
  if (!answer) return;
  const { field } = readFields();
  if (!sheet.insertSlicer(kind, field, { pivot })) return;
  redraw();
  el('grid').querySelector(`.slicer-frame.chosen button`)?.focus();
}

/** Moves a chart, or resizes it from its corner; the change is one step to undo, made when the mouse is let go. */
function dragChart(event, frame) {
  const id = frame.dataset.chart;
  const chart = model.charts.find((c) => c.id === id);
  if (!chart) return;
  if (sheet.chosenChart !== id) sheet.chooseChart(id);
  const resizing = event.target.classList.contains('chart-handle');
  const start = { x: event.clientX, y: event.clientY, box: view.chartBox(chart) };
  let moved = false;
  const onMove = (e) => {
    const dx = (e.clientX - start.x) / text.zoom() * (sheet.sheet.rightToLeft ? -1 : 1);
    const dy = (e.clientY - start.y) / text.zoom();
    if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    moved = true;
    const node = view.chartNodes.get(id);
    if (resizing) {
      node.style.width = `${Math.max(120, start.box.width + dx)}px`;
      node.style.height = `${Math.max(90, start.box.height + dy)}px`;
    } else {
      node.style.transform = `translate(${Math.max(0, start.box.x + dx)}px, ${Math.max(0, start.box.y + dy)}px)${view.flip}`;
    }
  };
  const onUp = (e) => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    if (!moved) return;
    const dx = (e.clientX - start.x) / text.zoom() * (sheet.sheet.rightToLeft ? -1 : 1);
    const dy = (e.clientY - start.y) / text.zoom();
    if (resizing) sheet.updateChart(id, { width: Math.round(Math.max(120, start.box.width + dx)), height: Math.round(Math.max(90, start.box.height + dy)) });
    else sheet.updateChart(id, { anchor: view.anchorAt(start.box.x + dx, start.box.y + dy) });
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

/**
 * AutoInput, as in LibreOffice: text typed in a cell is completed from what the column above and below already holds,
 * the completion selected so typing on replaces it and Enter takes it.
 */
let autoInputOn = true;

function autoInput(event) {
  const input = event.target;
  if (!autoInputOn) return;
  if (!event.inputType?.startsWith('insert') || input.selectionStart !== input.value.length) return;
  const typed = input.value;
  if (!typed || typed.startsWith('=') || /^[-+\d.,\s%€$]*$/.test(typed)) return;
  const { row, col } = sheet.active;
  const lower = typed.toLowerCase();
  const found = new Set();
  for (let r = Math.max(0, row - 2000); r < row + 2000; r += 1) {
    if (r === row) continue;
    const value = sheet.sheet.cell(r, col)?.v;
    if (typeof value === 'string' && value.length > typed.length && value.toLowerCase().startsWith(lower)) found.add(value);
    if (found.size > 1) break;
  }
  if (found.size !== 1) return;
  const [whole] = found;
  input.value = typed + whole.slice(typed.length);
  input.setSelectionRange(typed.length, input.value.length);
}

/** Keys pressed in the formula bar. */
function onFormulaKey(event) {
  if (event.key === 'F4' && event.target.value.startsWith('=')) {
    event.preventDefault();
    const cycled = cycleReference(event.target.value, event.target.selectionStart);
    if (cycled) {
      event.target.value = cycled.text;
      event.target.setSelectionRange(cycled.caret, cycled.caret);
      sheet.updateEdit(cycled.text);
    }
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    event.stopPropagation();
    sheet.updateEdit(event.target.value);
    sheet.commitEdit();
    sheet.move(1, 0);
    view.revealActive();
    el('formula-input').blur();
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    event.stopPropagation();
    sheet.updateEdit(event.target.value);
    sheet.commitEdit();
    sheet.move(0, event.shiftKey ? -1 : 1);
    view.revealActive();
    el('formula-input').blur();
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    sheet.cancelEdit();
    el('formula-input').value = sheet.activeText;
    el('formula-input').blur();
  }
}

// The currency of the place the machine is set to; the euro where it cannot tell.
// The properties sidebar: how the selected cells look, changed without a dialog.

let properties = null;

const FORMATS = [['', 'General'], ['0', 'Number, no decimals'], ['#,##0.00', 'Number, two decimals'], ['0.00%', 'Percent'], ['yyyy-mm-dd', 'Date'], ['hh:mm', 'Time'], ['@', 'Text']];

function describeCells() {
  if (!sheet) return [];
  const look = sheet.styleAt(sheet.active.row, sheet.active.col);
  const set = (field) => (value) => sheet.formatCells((l) => ({ ...l, [field]: value === '' ? undefined : value }));
  const currency = currencyFormat();
  const formats = [...FORMATS, [currency, 'Currency'], ...(look.format && ![...FORMATS.map(([f]) => f), currency].includes(look.format) ? [[look.format, look.format]] : [])];
  const { top, bottom, left, right } = sheet.selection;
  const title = top === bottom && left === right ? `Cell ${a1(top, left)}` : `Cells ${a1(top, left)}:${a1(bottom, right)}`;
  return [
    { title, fields: [
      { label: 'Number format', kind: 'select', value: look.format ?? '', options: formats, apply: (v) => sheet.setNumberFormat(v || null),
        // The selected cells show their values in a format while it is pointed at.
        preview: (format) => previewCells((node, row, col) => { node.textContent = formatValue(sheet.sheet.valueAt(row, col), format || null); }),
        restore: () => view.draw() },
    ] },
    { title: 'Text', fields: [
      { label: 'Bold', kind: 'checkbox', value: Boolean(look.bold), apply: set('bold'), row: 'marks' },
      { label: 'Italic', kind: 'checkbox', value: Boolean(look.italic), apply: set('italic'), row: 'marks' },
      { label: 'Size', kind: 'number', value: look.size ?? '', min: 6, max: 96, apply: (v) => sheet.formatCells((l) => ({ ...l, size: v || undefined })), row: 'font' },
      { label: 'Colour', kind: 'color', value: look.color ?? '#000000', apply: set('color'), row: 'font' },
      { label: 'Fill', kind: 'color', value: look.bg ?? '#ffffff', apply: set('bg') },
    ] },
    { title: 'Alignment', fields: [
      { label: 'Across', kind: 'select', value: look.align ?? '', options: [['', 'Automatic'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], apply: set('align'), row: 'align' },
      { label: 'Up and down', kind: 'select', value: look.valign ?? '', options: [['', 'Bottom'], ['middle', 'Middle'], ['top', 'Top']], apply: set('valign'), row: 'align' },
      { label: 'Wrap text', kind: 'checkbox', value: Boolean(look.wrap), apply: set('wrap') },
    ] },
  ];
}

function wireFormatBar() {
  const esc = (t) => escapeHtml(String(t ?? ''));
  // The sidebar's decks beside Properties: cell Styles, the Navigator's sheets and names, the Functions, the Gallery's shapes.
  properties = createProperties(el('properties'), describeCells, { decks: [
    { id: 'styles', label: 'Styles', html: () => `<ul class="deck-list">${sheet.namedStyles.map(({ id, name }) => `<li><button type="button" data-deck-style="${esc(id)}">${esc(name)}</button></li>`).join('')}</ul>`,
      click: (event) => { const b = event.target.closest('[data-deck-style]'); if (b) { sheet.applyStyle(b.dataset.deckStyle); el('grid').focus(); } } },
    { id: 'navigator', label: 'Navigator', html: () => `<div class="deck-group">Sheets</div><ul class="deck-list">${model.sheets.map((x) => `<li><button type="button" data-deck-sheet="${esc(x.id)}">${esc(x.name)}${x.hidden ? ' (hidden)' : ''}</button></li>`).join('')}</ul>`
      + (sheet.sheet.scenarios.length ? `<div class="deck-group">Scenarios</div><ul class="deck-list">${sheet.sheet.scenarios.map((x) => `<li><button type="button" data-deck-scenario="${esc(x.name)}">${esc(x.name)}${x.active ? ' (shown)' : ''}</button></li>`).join('')}</ul>` : '')
            + `<div class="deck-group">Names</div><ul class="deck-list">${Object.keys(model.names ?? {}).sort().map((n) => `<li><button type="button" data-deck-name="${esc(n)}">${esc(n)}</button></li>`).join('') || '<li class="empty">None</li>'}</ul>`,
      click: (event) => {
        const tab = event.target.closest('[data-deck-sheet]');
        if (tab) { sheet.switchSheet(tab.dataset.deckSheet); redraw(); return; }
        const scenario = event.target.closest('[data-deck-scenario]');
        if (scenario) { sheet.showScenario(scenario.dataset.deckScenario); redraw(); return; }
        const name = event.target.closest('[data-deck-name]');
        if (name) goToPlace(String(model.names?.[name.dataset.deckName] ?? '').replace(/^=/, '').replace(/\$/g, ''));
      } },
    { id: 'functions', label: 'Functions', html: () => `<ul class="deck-list">${Object.keys(FUNCTIONS).sort().map((n) => `<li><button type="button" data-deck-function="${esc(n)}">${esc(n)}</button></li>`).join('')}</ul>`,
      click: (event) => { const b = event.target.closest('[data-deck-function]'); if (!b) return; const input = el('formula-input'); input.focus(); input.value = `=${b.dataset.deckFunction}(`; sheet.updateEdit(input.value); } },
    { id: 'gallery', label: 'Gallery', html: () => galleryHtml(), click: (event) => { const type = galleryChoice(event); if (type) { drawing.commands.act.shape(type); toast('Drag on the sheet to draw it'); } } },
  ] });
  const on = (id, run) => { el(id).onclick = () => { run(); el('grid').focus(); }; };
  on('btn-bold', () => sheet.toggleLook('bold'));
  on('btn-italic', () => sheet.toggleLook('italic'));
  on('btn-underline', () => sheet.toggleLook('underline'));
  for (const align of ['left', 'center', 'right']) on(`btn-align-${align}`, () => sheet.formatCells((look) => ({ ...look, align })));
  on('btn-merge', () => dialogs.mergeCells(sheet));
  on('btn-wrap', () => sheet.toggleLook('wrap'));
  on('btn-currency', () => sheet.setNumberFormat(currencyFormat()));
  on('btn-percent', () => sheet.setNumberFormat('0.00%'));
  on('btn-sort-up', () => sortAscending(1));
  on('btn-sort-down', () => sortAscending(-1));
  on('btn-filter', () => dialogs.toggleAutoFilter(sheet));
  on('btn-sum', () => { if (!sheet.autoSum()) toast('No numbers above or to the left to sum'); });
  on('btn-chart', () => {
    const area = sheet.dataArea();
    sheet.insertChart(chartFromArea(sheet.sheet, area));
    toast('Chart added; its menu changes the kind and the titles');
  });
}

/** Sorts the data around the active cell by its column. */
function sortAscending(order) {
  const area = sheet.dataArea();
  sheet.sort({ area, keys: [{ index: sheet.active.col - area.left, order }] });
}

function onKey(event) {
  if (isDialogOpen() || isPaletteOpen() || isPrintPreviewOpen()) return;
  if (document.activeElement === el('formula-input')) return;
  // Keys typed into a form control are the control's, Tab aside, which moves between controls.
  if (event.target?.closest?.('.form-control')) { if (event.key === 'Tab') drawing.forms.tab(event); return; }
  // In a slicer, Enter and Space press its buttons and Tab moves between them; Escape goes back to the cells.
  if (event.target?.closest?.('.slicer-frame')) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.target.blur?.();
      sheet.chooseSlicer(null);
    }
    return;
  }
  if (sheet.chosenSlicer && (event.key === 'Delete' || event.key === 'Backspace')) {
    event.preventDefault();
    sheet.deleteSlicer(sheet.chosenSlicer);
    redraw();
    return;
  }
  if (sheet.chosenSlicer && event.key === 'Escape') {
    sheet.chooseSlicer(null);
    return;
  }
  if (drawing.handleKey(event)) return;

  const control = event.ctrlKey || event.metaKey;

  if (control) {
    switch (event.key.toLowerCase()) {
      case 'z': event.preventDefault(); sheet.step(-1); return;
      case 'y': event.preventDefault(); sheet.step(1); return;
      case 's': event.preventDefault(); save({ as: event.shiftKey }); return;
      case 'o': event.preventDefault(); el('btn-open').click(); return;
      case 'n': if (event.shiftKey) break; event.preventDefault(); el('btn-new').click(); return;
      case 'd': event.preventDefault(); sheet.fillDown(); return;
      case 'k': event.preventDefault(); openPalette(commands()); return;
      case 'p': event.preventDefault(); printSheets(); return;
      case 'h': case 'f': event.preventDefault(); dialogs.findReplaceDialog(sheet, toast); return;
      case 'b': event.preventDefault(); sheet.toggleLook('bold'); return;
      case 'i': event.preventDefault(); sheet.toggleLook('italic'); return;
      case 'u': event.preventDefault(); sheet.toggleLook('underline'); return;
      case 'm': event.preventDefault(); sheet.clearDirectFormatting(); return;
      case '1': event.preventDefault(); dialogs.formatCellsDialog(sheet); return;
      case 'l': if (event.shiftKey) { event.preventDefault(); dialogs.toggleAutoFilter(sheet); return; } break;
      default: break;
    }
    // Ctrl+Shift+4, 5 and 6: currency, percent and the general format, as in LibreOffice; read by key position.
    if (event.shiftKey && ['Digit4', 'Digit5', 'Digit6'].includes(event.code)) {
      event.preventDefault();
      sheet.setNumberFormat({ Digit4: currencyFormat(), Digit5: '0.00%', Digit6: null }[event.code]);
      return;
    }
    switch (event.key.toLowerCase()) {
      case '+': case '=': if (event.key === '+' || event.shiftKey) { event.preventDefault(); dialogs.insertCellsDialog(sheet); return; } break;
      case '-': event.preventDefault(); dialogs.deleteCellsDialog(sheet); return;
      case 'f3': event.preventDefault(); dialogs.namesDialog(sheet); return;
      default: break;
    }
  }

  if (event.key === 'F11') {
    event.preventDefault();
    dialogs.stylesDialog(sheet);
    return;
  }

  if (control && !event.altKey && (event.key === ']' || event.key === '[')) {
    event.preventDefault();
    text.resize(event.key === ']' ? 1 : -1);
    return;
  }

  if (event.shiftKey && !control && event.key === 'F3') {
    event.preventDefault();
    text.textCase('cycle');
    return;
  }

  if (event.altKey && (event.key === '=' || event.code === 'Equal')) {
    event.preventDefault();
    if (!sheet.autoSum()) toast('No numbers above or to the left to sum');
    return;
  }

  if (event.altKey && event.key === 'ArrowDown') {
    event.preventDefault();
    dropChoices();
    return;
  }

  const moves = {
    ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
  };

  if (moves[event.key]) {
    event.preventDefault();
    const [rowDelta, colDelta] = moves[event.key];
    sheet.move(rowDelta, colDelta, { extend: event.shiftKey, jump: control });
    view.revealActive();
    return;
  }

  if (event.key === 'Enter') {
    event.preventDefault();
    sheet.move(event.shiftKey ? -1 : 1, 0);
    view.revealActive();
    return;
  }

  if (event.key === 'Tab') {
    event.preventDefault();
    sheet.move(0, event.shiftKey ? -1 : 1);
    view.revealActive();
    return;
  }

  if (sheet.chosenChart && (event.key === 'Delete' || event.key === 'Backspace')) {
    event.preventDefault();
    sheet.deleteChart(sheet.chosenChart);
    return;
  }

  if (sheet.fillMode && event.key === 'Escape') {
    event.preventDefault();
    sheet.fillMode = false;
    redraw();
    return;
  }
  if (sheet.chosenChart && event.key === 'Escape') {
    sheet.chooseChart(null);
    return;
  }

  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    sheet.clearSelection();
    return;
  }

  if (event.key === 'F2') {
    event.preventDefault();
    el('formula-input').focus();
    return;
  }

  // A printable character starts an edit, replacing what was there.
  if (event.key.length === 1 && !control && !event.altKey) {
    event.preventDefault();
    sheet.beginEdit(event.key);
    const input = el('formula-input');
    input.value = event.key;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

// Clipboard

let held = null;

function onCopy(event) {
  if (document.activeElement === el('formula-input')) return;
  held = sheet.copy();
  event.clipboardData?.setData('text/plain', held.text);
  event.preventDefault();
}

function onCut(event) {
  if (document.activeElement === el('formula-input')) return;
  const taken = sheet.cut();
  event.preventDefault();
  if (!taken) return;
  held = taken;
  event.clipboardData?.setData('text/plain', held.text);
}

function onPaste(event) {
  if (document.activeElement === el('formula-input')) return;
  event.preventDefault();

  const text = event.clipboardData?.getData('text/plain') ?? '';

  // Something copied inside this program keeps its formulas, which then
  // translate.
  if (held && held.text === text) sheet.paste(held);
  else sheet.paste({ text });
}

/** Pastes part of what was last copied in Grid, as the options say. */
function pasteSome(options) {
  if (!held) {
    toast('Copy cells in Grid first');
    return;
  }
  sheet.pasteSpecial(held, options);
}

/** The clipboard's text, as plain values without formats or formulas carried over. */
async function pasteUnformatted() {
  let text = null;
  try {
    ({ text } = await window.__TAURI__.core.invoke('clipboard_read'));
  } catch {
    text = held?.text ?? null;
  }
  if (text) sheet.paste({ text });
  else toast('The clipboard holds no text');
}

async function pasteSpecialDialog() {
  if (!held) {
    toast('Copy cells in Grid first');
    return;
  }
  const confirmed = await showPanel('Paste special', `
    <fieldset><legend>Paste</legend>
      <label class="inline"><input type="checkbox" data-field="text" checked> Text</label>
      <label class="inline"><input type="checkbox" data-field="numbers" checked> Numbers</label>
      <label class="inline"><input type="checkbox" data-field="formulas" checked> Formulas</label>
      <label class="inline"><input type="checkbox" data-field="formats" checked> Formats</label>
    </fieldset>
    <label>Operation with what is there<select data-field="operation">
      <option value="">None</option><option value="add">Add</option><option value="subtract">Subtract</option>
      <option value="multiply">Multiply</option><option value="divide">Divide</option>
    </select></label>
    <label class="inline"><input type="checkbox" data-field="skipEmpty"> Skip empty cells</label>
    <label class="inline"><input type="checkbox" data-field="transpose"> Transpose</label>`, 'Paste');
  if (!confirmed) return;
  const fields = readFields();
  sheet.pasteSpecial(held, { ...fields, operation: fields.operation || null });
}

/** Every chart and drawing of the document as print draws it: in its sheet's pixels, on white paper. */
function printedCharts() {
  // A form control prints as its cell now stands; one marked not printable is left off the paper.
  const drawings = model.drawings.filter((o) => o.kind !== 'control' || o.control.printable).map((o) => (o.kind === 'control' ? printedControl(model, o) : o)).map((o) => {
    const owner = model.sheetById(o.sheet) ?? model.sheets[0];
    const at = { x: 0, y: 0 };
    if (o.anchor.type === 'cell') {
      for (let c = 0; c < o.anchor.col; c += 1) at.x += owner.columnWidth(c);
      for (let r = 0; r < o.anchor.row; r += 1) at.y += owner.rowHeight(r);
    }
    const shift = (x) => ({ ...x, x: x.x + at.x, y: x.y + at.y, ...(x.children ? { children: x.children.map(shift) } : {}) });
    const object = shift(o);
    return { sheetId: owner.id, x: object.x, y: object.y, width: o.w, height: o.h, object };
  });
  return [...drawings, ...model.charts.map((chart) => {
    const owner = model.sheetById(chart.sheet) ?? model.sheets[0];
    const at = { x: 0, y: 0 };
    for (let c = 0; c < (chart.anchor?.col ?? 0); c += 1) at.x += owner.columnWidth(c);
    for (let r = 0; r < (chart.anchor?.row ?? 0); r += 1) at.y += owner.rowHeight(r);
    const width = chart.width ?? 480;
    const height = chart.height ?? 300;
    return {
      sheetId: owner.id, x: at.x + (chart.anchor?.dx ?? 0), y: at.y + (chart.anchor?.dy ?? 0), width, height,
      svg: chartSvg(chartSpec(chart, sheet.engine, model), { width, height, background: '#ffffff' }),
    };
  })];
}

/** Drops down the choices of the active cell's list rule, and writes the one picked. */
async function dropChoices() {
  const { row, col } = sheet.active;
  const choices = sheet.choicesAt(row, col);
  const node = el('grid').querySelector(`.cell.active`);
  if (!choices?.length || !node) return;
  const picked = await dialogs.chooseFromList(node, choices);
  if (picked !== null) sheet.setCell(row, col, String(picked));
}

let menus = [];

const text = cellText({
  sheet: () => sheet,
  settings: () => settings,
  saveSettings: () => io.writeSettings(settings),
  redraw: () => view?.draw(),
  toast: (message) => toast(message),
});

/** What the document holds, counted; GRT keeps no author or dates in it, so there are none to show. */
async function propertiesDialog() {
  let cells = 0;
  let formulas = 0;
  for (const s of model.sheets) {
    for (const cell of s.cells.values()) {
      if (cell.v !== undefined || cell.f) cells += 1;
      if (cell.f) formulas += 1;
    }
  }
  const rowsOf = [
    ['Name', path ? io.baseName(path) : 'Untitled'],
    ['Location', path ? path.replace(/[/\\][^/\\]*$/, '') : 'Not saved yet'],
    ['Format', file.format.toUpperCase()],
    ['Sheets', model.sheets.length],
    ['Cells with content', cells],
    ['Formulas', formulas],
    ['Charts', model.charts.length],
    ['Pivot tables', model.sheets.reduce((sum, each) => sum + (each.pivots?.length ?? 0), 0)],
  ];
  await showChoice('Properties', `<div class="form-grid">${rowsOf.map(([k, v]) => `<span class="label">${escapeHtml(k)}</span><span>${escapeHtml(String(v))}</span>`).join('')}</div>
    <p class="hint">GRT writes no author, dates or editing time into the file.</p>`, [{ id: 'ok', label: 'Close', primary: true }]);
}

function commands() {
  return paletteEntries(menus).filter((entry) => entry.enabled());
}

export { a1 };

start();
