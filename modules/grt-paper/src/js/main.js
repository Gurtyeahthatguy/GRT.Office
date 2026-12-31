/** Application wiring. */

import { mergeFields, mergeRecord } from './core/editor/merge.js';
import { readSource, SOURCE_FILTERS } from './core/sources.js';
import { inspect } from './core/inspector.js';
import { textFindings, cleanTextCopy } from './core/editor/inspect.js';
import { toggleRedact, autoRedact, redactedCopy, redactedCount, outsideTexts } from './core/editor/redact.js';
import { SENSITIVE_KINDS } from './core/sensitive.js';
import { searchPattern, replaceInRuns, replacementsIn } from './core/find.js';
import { compareInto } from './core/editor/compare.js';
import { shiftLevel, moveItems, toggleUnnumbered, toggleRestart, addToList, stepInLevel } from './core/editor/lists.js';
import { reviewTools } from './review.js';
import { listChanges, trackedReplaceInRuns } from './core/editor/review.js';
import { showLink } from './core/honest-links.js';
import { writeClipboard } from './core/clipboard.js';
import {
  PaperModel, PAGE_SIZES, SLOT_ALIGNMENTS, pageDimensions, makeBlock, itemIndices, pageNumbers,
} from './core/editor/model.js';
import { Renderer, withPara, MM } from './core/editor/render.js';
import { InputCapture } from './core/editor/input.js';
import { EditorController } from './core/editor/controller.js';
import { Measurer, Deferred, paginate, pageHeightPx } from './pagination.js';
import {
  toMarkdown, toHtml, toPlainText, outline, shownBy,
} from './export.js';
import { point, collapsed, toDom, isCollapsed } from './core/editor/selection.js';
import {
  setBlockKind,
  setBlockStyle,
  setAlign,
  insertBlockAt,
  blocksInRange,
  applyFormat,
  insertObject,
  insertBlocks,
} from './core/editor/commands.js';
import { MARKS, runsText, normaliseRuns, cleanSources, itemsOf } from './core/editor/model.js';
import { makeId } from './core/editor/ids.js';
import { cleanWatermark } from './core/editor/watermark.js';
import { protectionRefusal } from './core/editor/protection.js';
import { recalculate, recogniseCell, cleanCellFormat, formatCellNumber, parseCellNumber, CELL_FORMATS, FORMAT_LABELS, cellName } from './core/editor/table-cells.js';
import { textLines, lineLabels, labelElement } from './core/editor/line-numbers.js';
import { blocksFromHtml } from './core/editor/paste.js';
import { paperNestedTables } from './nested-tables.js';
import { navigatorHtml, navigatorToggle, targetOf } from './navigator.js';
import { accessibilityTools } from './accessibility.js';
import { paperForms } from './forms.js';
import { phoneticGuide } from './phonetic.js';
import { createProperties } from './core/properties.js';
import { showPanel, showChoice, readFields, isDialogOpen, escapeHtml, tabbed } from './core/panel.js';
import { noteSignatures, packageSignatures, showSignatures, trustedOf } from './core/signatures/ui.js';
import { signExistingPdf } from './core/signatures/sign-ui.js';
import { readPackage, writePackage, unzipBytes, zipEntries } from './core/package.js';
import { versionsDialog } from './core/versions.js';
import { cleanVersions } from './core/formats/odf-versions.js';
import { documentConverterDialog } from './core/converter-dialog.js';
import { letterWizard, faxWizard, agendaWizard, envelopeWizard } from './wizards.js';
import { fieldsDialog } from './fields-dialog.js';
import { COLOR_THEMES, THEME_SLOTS, cleanTheme } from './core/color-themes.js';
import { withPassword, passwordFields, wirePasswordFields, passwordFrom, canProtect, PROTECTION } from './core/protection.js';
import { readOdt } from './core/formats/odt-read.js';
import { writeOdt } from './core/formats/odt-write.js';
import { readDocx } from './core/formats/docx-read.js';
import { writeDocx } from './core/formats/docx-write.js';
import { writeEpub, FIXED_DATE } from './core/formats/epub.js';
import { readDoc, writeDoc } from './core/formats/doc.js';
import { readWordml2003, writeWordml2003 } from './core/formats/wordml-2003.js';
import { readRtf } from './core/formats/rtf-read.js';
import { readMarkdown } from './core/formats/markdown-read.js';
import { writeMarkdown } from './core/formats/markdown-write.js';
import { readDocbook, writeDocbook, isDocbook } from './core/formats/docbook.js';
import { readFictionBook } from './core/formats/fictionbook.js';
import { readAbiword } from './core/formats/abiword.js';
import { readPages } from './core/formats/pages.js';
import { readOldText, OLD_TEXT_EXTENSIONS, SHARED_TEXT_EXTENSIONS } from './core/formats/old-text.js';
import { oooAsOdf } from './core/formats/ooo-xml.js';
import { readMathType, writeMathType, MATHTYPE_EXTENSIONS } from './core/formats/mathtype.js';
import { decodeText, encodeText, blocksFromText, documentText, lineEndOf, CHARSETS, WRITABLE_CHARSETS, LINE_ENDS, isCharset } from './core/formats/plain-text.js';
import { openPalette, isPaletteOpen } from './core/palette.js';
import { THEMES, applyTheme, isTheme } from './core/theme.js';
import { printPreview, isPrintPreviewOpen, exportPdf } from './core/print.js';
import { printablePages } from './printing.js';
import { pagePixels, encodePicture, IMAGE_DPI, IMAGE_FORMATS } from './core/page-image.js';
import { paperRulers } from './rulers.js';
import { pageView, LAYOUTS } from './pageview.js';
import { Keeper, MODES, isMode } from './core/keeper.js';
import { stripMetadata, neutralName } from './core/image-metadata.js';
import { readPicture, extensionFor as pictureExtension } from './core/images/picture-file.js';
import {
  pickToOpen, pickToSave, readDocument, readResource, writeDocument, writeText,
  readFileBytes, readText, stagePart, clearStaged, fileExists, runtimeInfo,
  onFilesDropped, baseName, withExtension, toDataUrl, pictureUrl, FILTERS, writeBytes,
} from './io.js';
import { isTemplate, baseFormat, asTemplate, asMacroEnabled } from './core/formats/templates.js';
import { createMenubar, paletteEntries, showContextMenu } from './core/menubar.js';
import { paperMenus } from './menus.js';
import { longDocument, fillPageNumbers, followLink } from './long.js';
import { paperCharts } from './charts.js';
import { paperStyles, paragraphStyles } from './styles.js';
import { whenMathReady } from './core/math.js';
import {
  tableAt, insertRow, deleteRows, insertColumn, deleteColumns, mergeCells, splitCell, setCells, setHeaderRows, setTable, deleteTable,
  setColumnWidths, setColumnWidth, sortRows, splitTable, mergeTables, textToTable, tableToText,
  clipboardGrid, pasteRows, pasteColumns,
} from './core/editor/tables.js';
import { aboutDialog, licencesDialog } from './core/about.js';
import { installHelp, openHelp } from './core/help.js';
import { FORMULA_PAGES } from './core/formula-help.js';
import { PAPER_PAGES } from './help-pages.js';
import { Tabs, withWindowMenu } from './core/tabs.js';
import { templateManager } from './core/template-manager.js';
import { startCenter } from './core/start-center.js';
import { searchEverywhere } from './core/everywhere.js';
import { applyShortcuts, customizeDialog } from './core/customize.js';
import { askLanguage, setLanguage, LANGUAGES, NAMES as LANGUAGE_NAMES } from './core/language.js';
import { wireToolbars } from './core/toolbar.js';
import { livePreview } from './core/live-preview.js';
import { styleCss } from './core/editor/render.js';
import { createStatusBar } from './core/statusbar.js';
import { createSpellChecker } from './core/spelling.js';
import { createProofing } from './core/proofing-ui.js';
import { parsePatterns, hyphenateBlocks } from './core/hyphenate.js';
import { chineseConversion, hangulHanjaConversion } from './core/cjk-conversion.js';
import { applyEdits } from './core/autocorrect.js';
import { autocorrectSettings, cleanAutoText, autocorrectOptions, applyToDocument, autoTextDialog, autoTextBefore, selectedText } from './core/autocorrect-ui.js';
import { runListsOf } from './core/editor/fields.js';
import { readFormulaFile, formulaPackage, mathmlWithTex } from './core/formats/math-ml.js';
import { Losses } from './core/losses.js';
import { OBJECT, normaliseStyle } from './core/editor/model.js';
import { textTools } from './text.js';
import { contextItems, barBox } from './core/toolbar.js';
import { galleryHtml, galleryChoice } from './core/draw/gallery.js';
import { icon } from './core/icons.js';
import { paperDrawing } from './drawing.js';
import { viewOptions } from './view-options.js';
import { writingMode } from './core/writing-mode.js';
import { languageOf } from './core/readability.js';
import { editTools, SELECTION_MODES } from './edit-tools.js';
import { sendCommands } from './send.js';
import { MEDIA_TYPES as SOUND_TYPES } from './core/draw/media.js';
import { documentFields } from './core/editor/fields.js';
import { fieldText, localDay } from './core/editor/doc-fields.js';
import { formulaEditorOptions } from './core/formula-dialog.js';

const el = (id) => document.getElementById(id);
const { invoke } = window.__TAURI__.core;

const surface = el('surface');
const sheet = el('sheet');
const renderer = new Renderer(surface);
const measurer = new Measurer();

let model = new PaperModel();
let images = new Map();

/** Formats a document can be saved back into. */
/** What the document can be written to with nothing lost, so autosave may write it without asking. */
const KEEPS_ALL = new Set(['grt', 'odt', 'fodt', 'ott', 'docx', 'docm', 'dotx']);
const WRITABLE = new Set(['grt', 'odt', 'fodt', 'docx', 'docm', 'ott', 'dotx', 'doc', 'dot', 'xml', 'md', 'txt', 'txt-encoded', 'docbook']);
const OPENABLE = new RegExp(`\\.(grt|odt|odm|fodt|docx|docm|ott|dotx|rtf|md|markdown|dotm|mml|odf|sxm|doc|dot|xml|dbk|txt|fb2|fb2\\.zip|abw|zabw|pages|xxx|mtef|eqn|${[...OLD_TEXT_EXTENSIONS, ...SHARED_TEXT_EXTENSIONS].join('|')})$`, 'i');
/** The extension each format is written with, where it is not the format's own name. */
const EXTENSION = { 'txt-encoded': 'txt', docbook: 'xml' };
const extensionFor = (format) => EXTENSION[format] ?? format;

function formatOf(path) {
  const extension = (/\.([^.\\/]+)$/.exec(path ?? '')?.[1] ?? '').toLowerCase();
  if (/\.fb2\.zip$/i.test(path)) return 'fb2zip';
  return extension === 'markdown' ? 'md' : extension === 'dbk' ? 'docbook' : extension || null;
}

/**
 * What the open file is: its format, what did not come across when it was
 * read, and whether saving over it anyway was agreed to.
 */
let file = { format: 'grt', losses: [], confirmed: false, password: null };
/** The package of a signed file as it was opened, so its signatures can be checked again. */
let signedPackage = null;

/** Everything between a keystroke and the model. */
const editor = new EditorController(surface, renderer, {
  images: () => images,
  serialiseCopy: (blocks) => ({
    text: toPlainText({ blocks }),
    // The copy keeps the model's own methods, as the page's size, so only its blocks differ.
    html: toHtml(Object.assign(Object.create(Object.getPrototypeOf(model)), model, { blocks })),
  }),
  onChange: () => { keepDrawings(); if (recalculate(model.blocks)) draw(); repaginate.schedule(); refresh(); proofing?.schedule(); },
  autocorrect: () => autocorrect,
  // Shift+Enter breaks the line inside the paragraph, as in Writer.
  lineBreaks: true,
  guard: (before, after) => protectionRefusal(before, after),
  onRefused: (message) => toast(message, true),
});

/** Spelling, grammar and synonyms, with Paper's own dictionaries; made once the editor exists. */
let proofing = null;
/** The same pictures as their own bytes. */
let imageBytes = new Map();
let busy = false;
/** Track Changes and comments; made once the editor exists. */
let review = null;

let settings = {
  theme: 'system', showOutline: false, showMargins: true,
  autosave: 'recovery',
  // View: the rulers, the drawing grid and helplines, and how the pages are laid out.
  showRuler: true, showVerticalRuler: false, grid: { show: false, snap: false, step: 5 }, helplines: true, pageLayout: 'single',
};
/** Spelling as you type, grammar with it, and the language of text that names none. */
const SPELLING_DEFAULTS = { auto: true, grammar: true, language: /^it\b/i.test(globalThis.navigator?.language ?? '') ? 'it-IT' : 'en-US' };
const spellingSettings = () => ({ ...SPELLING_DEFAULTS, ...(settings.spelling ?? {}) });
/** AutoCorrect's options and table, and the AutoText entries, as the settings hold them made safe. */
let autocorrect = autocorrectSettings(null);
let autoText = [];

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
  name: () => baseName(model.path) ?? 'Untitled',
  path: () => model.path ?? null,
  canSaveInPlace: () => !!model.path && KEEPS_ALL.has(file.format)
    && (file.losses.length === 0 || file.confirmed),
  writeCopy: (path) => writeDocument(path, documentParts(), file.password ?? null),
  save: (options) => save(false, options),
  openRecovered: (file, meta) => openRecovered(file, meta),
}, { program: 'GRT Paper', extension: 'grt', toast });

async function guard(label, action) {
  if (busy) return;
  busy = true;
  try {
    await action();
  } catch (err) {
    console.error(`[GRT] ${label} failed`, err);
    toast(`${label} failed: ${err.message ?? err}`, true);
  } finally {
    busy = false;
    refresh();
  }
}

// The loop

/**
 * Editing, drawing and the editor.selection all live in the shared controller
 * now.
 */

const draw = () => editor.draw();
const readSelection = () => editor.readSelection();
const edit = (mutate, options) => editor.edit(mutate, options);

// The sidebar, made once the page is ready; refreshes before then pass it by.
let properties = null;

function refresh() {
  properties?.refresh();
  el('btn-undo').disabled = busy || !editor.undo.canUndo;
  el('btn-redo').disabled = busy || !editor.undo.canRedo;

  for (const [id, mark] of [['btn-bold', 'bold'], ['btn-italic', 'italic'],
    ['btn-underline', 'underline'], ['btn-strike', 'strike']]) {
    el(id).setAttribute('aria-pressed', String(editor.markIsOn(mark)));
  }

  const block = model.block(editor.selection.anchor.blockId);
  for (const align of ['left', 'center', 'right', 'justify']) {
    el(`btn-align-${align}`).setAttribute('aria-pressed', String(Boolean(block) && (block.align ?? 'left') === align));
  }
  el('btn-bullets').setAttribute('aria-pressed', String(block?.kind === 'list' && block.listType === 'bullet'));
  el('btn-numbers').setAttribute('aria-pressed', String(block?.kind === 'list' && block.listType === 'number'));
  // The picker lists Paper's styles and the person's own, rebuilt when the list changes.
  const picker = el('style-picker');
  const styles = paragraphStyles(model);
  const signature = styles.map((s) => `${s.key}=${s.label}`).join('|');
  if (picker.dataset.styles !== signature) {
    picker.replaceChildren(...styles.map((s) => Object.assign(document.createElement('option'), { value: s.key, textContent: s.label })));
    picker.dataset.styles = signature;
  }
  if (block) picker.value = block.style ?? 'body';
  stylePreview?.refresh();
  // The text tools are made later in start-up; until then the box keeps its value.
  try {
    const here = text.lookHere();
    // A box is written only when it changes: setting one with a list, even to the same, takes the page's selection in WebKit.
    if (document.activeElement !== el('size-picker') && el('size-picker').value !== String(here.size)) el('size-picker').value = String(here.size);
    if (document.activeElement !== el('font-picker') && el('font-picker').value !== here.font) el('font-picker').value = here.font;
  } catch { /* not ready */ }

  toolbars?.refresh();
  statusbar?.refresh();
  review?.drawMargin();
  rulers?.draw();
  redrawParts();
  writing?.refresh();
}

/** The page the cursor is on: the page breaks drawn before its paragraph, plus one. */
function currentPage() {
  const id = editor.selection?.anchor?.blockId;
  const node = id ? surface.querySelector(`[data-block="${CSS.escape(id)}"]`) : null;
  if (!node) return 1;
  let page = 1;
  for (const marker of surface.querySelectorAll('.page-break')) if (marker.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) page += 1;
  return Math.min(page, pageCount);
}

/** The language of the text at the cursor, or the one text naming none is in. */
function languageHere() {
  const at = editor.selection?.anchor;
  const runs = at ? model.runsOf(at.blockId, at.itemIndex) ?? [] : [];
  let seen = 0;
  const run = runs.find((r) => { seen += r.text.length; return seen >= (at?.offset ?? 0); });
  const tag = run?.lang ?? spellingSettings().language;
  return LANGUAGE_NAMES.get(tag) ?? tag;
}

// Pagination

let pageCount = 1;
/** The blocks on each page, as the last pagination found them. */
let pageBlocks = [[]];
/** The toolbars and the status bar, made once the menus exist. */
let toolbars = null;
let statusbar = null;
/** View › Writing Mode, made once the edit tools exist. */
let writing = null;
/** Adding selection's earlier parts shaded again after the page is drawn; set once the edit tools exist. */
let redrawParts = () => {};
/** The rulers and the page layout, made once the page is ready. */
let rulers = null;
let layoutView = null;
let stylePreview = null;

/** Recalculates the page breaks, after a lull. */
/** Tools › Line Numbering on the page being written: a layer beside the text, out of the way of editing. */
function drawLineNumbers() {
  let layer = el('line-numbers');
  if (!model.lineNumbering || sheet.classList.contains('web-view')) { layer?.remove(); return; }
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'line-numbers';
    layer.className = 'line-numbers screen-line-numbers';
    layer.setAttribute('aria-hidden', 'true');
    sheet.append(layer);
  }
  const box = surface.getBoundingClientRect();
  const scale = surface.offsetWidth ? box.width / surface.offsetWidth || 1 : 1;
  const breaks = [...surface.querySelectorAll('.page-break')].map((m) => (m.getBoundingClientRect().top - box.top) / scale);
  const pageOf = (top) => breaks.filter((b) => b <= top).length;
  layer.replaceChildren(...lineLabels(textLines(surface), model.lineNumbering, pageOf).map((label) => labelElement(label, model.lineNumbering, label.page + 1)));
}

const repaginate = new Deferred(() => {
  for (const marker of surface.querySelectorAll('.page-break')) marker.remove();

  // Text running round a drawing changes the height of the paragraphs after its own.
  if (model.drawings.length) measurer.invalidate();
  const measured = measurer.measure(model, surface);
  const { pages, breakAfter } = paginate(measured, pageHeightPx(model));
  pageCount = pages.length;
  pageBlocks = pages;

  // The number each page shows: a page break may number its pages afresh; a paragraph going on from the page before does not.
  const shown = pageNumbers(pages.map((ids, index) => (index > 0 && pages[index - 1].includes(ids[0]) ? null : ids[0])), model);
  let number = 1;
  for (const id of breakAfter) {
    const element = surface.querySelector(
      `[data-block="${id}"], [data-block-container="${id}"]`,
    );
    if (!element) continue;
    const marker = document.createElement('div');
    marker.className = 'page-break';
    marker.contentEditable = 'false';
    marker.dataset.label = `page ${shown[number] ?? number + 1}`;
    number += 1;
    element.after(marker);
  }

  // The first page each block appears on, for the contents, the index and page references.
  const firstPage = new Map();
  pages.forEach((ids, index) => { for (const id of ids) if (!firstPage.has(id)) firstPage.set(id, shown[index]); });
  fillPageNumbers(surface, (id) => firstPage.get(id) ?? null, pages.length);

  drawing?.layout();
  drawLineNumbers();
  if (a11y.autoOn()) { a11y.changed(); statusbar?.refresh(); }
  if (layoutView && layoutView.mode() !== 'single') layoutView.rebuild();
  refresh();
}, 220);

// Editing

const handlers = editor.handlers;

/** Undo and redo, dropping the cached page measurements. */
function step(direction) {
  measurer.invalidate();
  editor.step(direction);
  // The page may have been what changed: its size and margins are drawn again.
  applyPageToSheet();
  repaginate.schedule();
}

// Blocks and styles

function applyStyle(style) {
  editor.typing.end();
  readSelection();
  const kind = /^h[1-4]$/.test(style) ? 'heading'
    : style === 'quote' ? 'quote'
      : style === 'code' ? 'code' : 'paragraph';

  edit(() => {
    setBlockKind(model, editor.selection, kind, { level: Number(style[1]) || 1, style });
    setBlockStyle(model, editor.selection, style);
    // LibreOffice centres a title and a subtitle.
    if (style === 'title' || style === 'subtitle') setAlign(model, editor.selection, 'center');
    return editor.selection;
  });
  measurer.invalidate();
}

function applyList(listType) {
  editor.typing.end();
  readSelection();
  const block = model.block(editor.selection.anchor.blockId);

  edit(() => (listType === 'none' || (block?.kind === 'list' && block.listType === listType)
    ? setBlockKind(model, editor.selection, 'paragraph')
    : setBlockKind(model, editor.selection, 'list', { listType })));
  measurer.invalidate();
}

function applyAlign(align) {
  readSelection();
  edit(() => setAlign(model, editor.selection, align));
}

/** Changes the chosen paragraphs' own spacing; `change` turns a paragraph's look into a patch. */
function applyPara(change) {
  readSelection();
  edit(() => {
    for (const id of blocksInRange(model, editor.selection)) {
      const block = model.block(id);
      if (block) model.setPara(id, change(withPara(model.styles[block.style] ?? {}, block.para)));
    }
    return editor.selection;
  });
  measurer.invalidate();
}

/** LibreOffice's single spacing is our 1.15, its steps 0.1 cm of spacing and 1.25 cm of indent. */
const SINGLE = 1.15;
const SPACING_STEP = 2.83;
const INDENT_STEP = 35.43;

const paraCommands = {
  lineSpacing: (times) => applyPara(() => ({ lineHeight: times * SINGLE })),
  spacing: (sign) => applyPara((look) => ({
    spaceBefore: Math.max(0, (look.spaceBefore ?? 0) + sign * SPACING_STEP),
    spaceAfter: Math.max(0, (look.spaceAfter ?? 0) + sign * SPACING_STEP),
  })),
  indent: (sign) => applyPara((look) => ({ indent: Math.max(0, (look.indent ?? 0) + sign * INDENT_STEP) })),
};

function insertImage() {
  return guard('Insert image', async () => {
    const path = await pickToOpen(FILTERS.image, 'Choose an image');
    if (!path) return;

    const picture = await openPicture(path);
    const name = await neutralName(picture.bytes, picture.name);
    await stagePart(name, picture.bytes);
    images.set(name, await pictureUrl(picture.bytes, name));
    imageBytes.set(name, picture.bytes);
    // Its own proportions when its file gives them, at most a column wide.
    const w = picture.width && picture.height ? Math.min(400, Math.round(picture.width)) : 400;
    const h = picture.width && picture.height ? Math.round((w * picture.height) / picture.width) : 260;

    readSelection();
    edit(() => insertBlockAt(model, editor.selection, {
      kind: 'image', resource: name, w, h, align: 'center',
    }));
    if (picture.notes.length) toast(picture.notes[0]);
    measurer.invalidate();
    toast(`Inserted ${baseName(path)}`);
  });
}

// Find and replace

async function findReplace() {
  const confirmed = await showPanel('Find and replace', `
    <div class="form-grid">
      <label for="f-find">Find</label>
      <input id="f-find" type="text" data-field="find" />
      <label for="f-replace">Replace with</label>
      <input id="f-replace" type="text" data-field="replace" />
    </div>
    <div class="setting">
      <span class="label">Treat the search as a regular expression</span>
      <input type="checkbox" data-field="regex" />
    </div>
    <div class="setting">
      <span class="label">Match case</span>
      <input type="checkbox" data-field="matchCase" />
    </div>
    <p class="fp-note">
      Replacing changes the document in one undoable step, so Ctrl+Z takes back
      the whole operation rather than one occurrence at a time.
    </p>`, 'Replace all');
  if (!confirmed) return;

  const fields = readFields();
  if (!fields.find) return;

  let pattern;
  try {
    pattern = searchPattern(fields.find, { regex: fields.regex, matchCase: fields.matchCase });
  } catch (err) {
    toast(err.message, true);
    return;
  }

  let count = 0;
  edit(() => {
    const replaceIn = (runs) => {
      // Notes, fields and the like stay where they are, and no match runs across one.
      const out = [];
      let words = [];
      const flush = () => {
        if (!words.length) return;
        if (model.review?.recording) {
          const found = replacementsIn(runsText(words), pattern, fields.replace ?? '', { regex: fields.regex });
          count += found.length;
          out.push(...trackedReplaceInRuns(words, found));
        } else {
          const done = replaceInRuns(words, pattern, fields.replace ?? '', { regex: fields.regex });
          count += done.count;
          out.push(...done.runs);
        }
        words = [];
      };
      for (const run of runs) {
        // Text already taken out is no longer there to find.
        if (run.del && !run.object) { flush(); out.push(run); continue; }
        if (!run.object) { words.push(run); continue; }
        flush();
        const { object } = run;
        out.push(object.type === 'note' ? { ...run, object: { ...object, runs: replaceIn(object.runs ?? []) } }
          : object.type === 'table' ? { ...run, object: { ...object, rows: object.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, runs: replaceIn(cell.runs ?? []) })) })) } }
            : run);
      }
      flush();
      return normaliseRuns(out);
    };
    for (const block of model.blocks) {
      if (Array.isArray(block.runs)) block.runs = replaceIn(block.runs);
      if (Array.isArray(block.caption)) block.caption = replaceIn(block.caption);
      for (const item of itemsOf(block) ?? []) item.runs = replaceIn(item.runs);
    }
    model.dirty = true;
    return editor.selection;
  });

  measurer.invalidate();
  toast(count > 0 ? `Replaced ${count} occurrence(s)` : 'Nothing matched');
}

// Contents

function toggleOutline() {
  settings.showOutline = !settings.showOutline;
  el('outline-panel').classList.toggle('hidden', !settings.showOutline);
  drawOutline();
  saveSettings();
}

function drawOutline() {
  if (!settings.showOutline) return;
  const headings = outline(model);

  const panel = el('outline-panel');
  panel.replaceChildren();

  const title = document.createElement('h3');
  title.textContent = 'Contents';
  panel.append(title);

  if (headings.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted small';
    empty.textContent = 'Headings appear here as you write them.';
    panel.append(empty);
    return;
  }

  for (const heading of headings) {
    const link = document.createElement('a');
    link.dataset.level = String(heading.level);
    link.textContent = heading.text || '(untitled)';
    link.onclick = () => {
      editor.selection = collapsed(point(heading.id, 0));
      toDom(surface, editor.selection);
      surface.querySelector(`[data-block="${heading.id}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    panel.append(link);
  }
}

// Page setup

async function pageSetup() {
  const page = model.page;
  const running = page.running;
  const custom = pageDimensions(page);
  const sizes = [
    ...Object.entries(PAGE_SIZES).map(([id, s]) => [id, `${s.label}, ${s.w}×${s.h} mm`]),
    ['custom', 'Its own size'],
  ];
  const slot = (part, which, label) => {
    const value = running[part][which];
    return `
      <label for="r-${part}-${which}">${label}</label>
      <div class="inline-fields">
        <input id="r-${part}-${which}" type="text" data-field="${part}-${which}"
               value="${escapeHtml(value?.text ?? '')}" />
        <select data-field="${part}-${which}-align" aria-label="${label} alignment">
          ${SLOT_ALIGNMENTS.map((a) => `<option value="${a}"${(value?.align ?? 'center') === a ? ' selected' : ''}>${a}</option>`).join('')}
        </select>
      </div>`;
  };
  const confirmed = await showPanel('Page', tabbed(`
    <h3 class="form-heading">Page</h3>
    <div class="form-grid">
      <label for="p-size">Size</label>
      <select id="p-size" data-field="size">
        ${sizes.map(([id, label]) => `<option value="${id}"${page.size === id ? ' selected' : ''}>${label}</option>`).join('')}
      </select>
      <label for="p-width">Own size (mm)</label>
      <div class="inline-fields">
        <input id="p-width" type="number" data-field="width" min="25" max="1200" step="0.1" value="${custom.w}" aria-label="Width" />
        <input id="p-height" type="number" data-field="height" min="25" max="1200" step="0.1" value="${custom.h}" aria-label="Height" />
      </div>
      <label for="p-orientation">Orientation</label>
      <select id="p-orientation" data-field="orientation">
        <option value="portrait"${page.orientation === 'portrait' ? ' selected' : ''}>Portrait</option>
        <option value="landscape"${page.orientation === 'landscape' ? ' selected' : ''}>Landscape</option>
      </select>
      <label for="p-top">Margins (mm), top</label>
      <input id="p-top" type="number" data-field="top" min="5" max="60" value="${page.margins.top}" />
      <label for="p-right">Right</label>
      <input id="p-right" type="number" data-field="right" min="5" max="60" value="${page.margins.right}" />
      <label for="p-bottom">Bottom</label>
      <input id="p-bottom" type="number" data-field="bottom" min="5" max="60" value="${page.margins.bottom}" />
      <label for="p-left">Left</label>
      <input id="p-left" type="number" data-field="left" min="5" max="60" value="${page.margins.left}" />
    </div>
    <h3 class="form-heading">Header and Footer</h3>
    <div class="form-grid">
      ${slot('header', 'default', 'Header')}
      ${slot('footer', 'default', 'Footer')}
    </div>
    <div class="setting">
      <span class="label">A different first page</span>
      <input type="checkbox" data-field="firstDifferent" ${running.firstDifferent ? 'checked' : ''} />
    </div>
    <div class="form-grid">
      ${slot('header', 'first', 'First header')}
      ${slot('footer', 'first', 'First footer')}
    </div>
    <div class="setting">
      <span class="label">Different even pages</span>
      <input type="checkbox" data-field="evenDifferent" ${running.evenDifferent ? 'checked' : ''} />
    </div>
    <div class="form-grid">
      ${slot('header', 'even', 'Even header')}
      ${slot('footer', 'even', 'Even footer')}
    </div>
    <p class="fp-note">{page} and {pages} in a header or footer become the page
    number and the number of pages. They show on paper and in the PDF.</p>`), 'Apply');
  if (!confirmed) return;

  const f = readFields();
  const slotFrom = (part, which) => ({ text: f[`${part}-${which}`] ?? '', align: f[`${part}-${which}-align`] });
  edit(() => {
    model.setPage({
      size: f.size,
      width: f.width,
      height: f.height,
      orientation: f.orientation,
      margins: { top: f.top, right: f.right, bottom: f.bottom, left: f.left },
      running: {
        firstDifferent: f.firstDifferent,
        evenDifferent: f.evenDifferent,
        header: { default: slotFrom('header', 'default'), first: slotFrom('header', 'first'), even: slotFrom('header', 'even') },
        footer: { default: slotFrom('footer', 'default'), first: slotFrom('footer', 'first'), even: slotFrom('footer', 'even') },
      },
    });
    return editor.selection;
  });

  applyPageToSheet();
  measurer.invalidate();
  repaginate.schedule();
}

/** Publishes the page metrics as custom properties. */
function applyPageToSheet() {
  const box = model.pageBox();
  const m = model.page.margins;

  sheet.style.setProperty('--page-w', `${box.width}mm`);
  sheet.style.setProperty('--page-h', `${box.height}mm`);
  sheet.style.setProperty('--mt', `${m.top}mm`);
  sheet.style.setProperty('--mr', `${m.right}mm`);
  sheet.style.setProperty('--mb', `${m.bottom}mm`);
  sheet.style.setProperty('--ml', `${m.left}mm`);
  sheet.classList.toggle('show-margins', !!settings.showMargins);
}

// Files

function newDocument(json) {
  model = new PaperModel(json);
  // Formulas in tables are worked out afresh, whatever another program last showed for them.
  recalculate(model.blocks);
  file = { format: 'grt', losses: [], confirmed: false, password: null };
  signedPackage = null;
  images = new Map();
  editor.attach(model);
  keeper.watch(model);
  imageBytes = new Map();
  measurer.invalidate();
  clearStaged().catch(() => {});
  document.title = 'GRT Paper';
  applyPageToSheet();
  draw();
}

/** File › Wizards: a new document laid out from the wizard's answers. */
async function fromWizard(wizard) {
  const json = await wizard();
  if (!json || !(await keeper.confirmLeave())) return;
  newDocument(json);
  toast('A new document, from the wizard');
}

/** Any document Paper opens, read without opening it: its document, pictures and losses; null when no password was given. */
async function readAnyDocument(path) {
  const given = formatOf(path);
  if (given === 'grt') {
    const opened = await withPassword(baseName(path), (password) => readDocument(path, password));
    if (!opened) return null;
    const { parts, resources } = opened.value;
    const pictures = new Map();
    for (const part of resources ?? []) pictures.set(part, await readResource(path, part, opened.password));
    return { document: JSON.parse(parts['content/main.json'] ?? '{}'), images: pictures, losses: new Losses() };
  }
  return readOther(path, given === 'odm' ? 'odt' : baseFormat(given), async () => (await withPassword(baseName(path), (password) => readPackage(path, { password })))?.value ?? null);
}

/** Format › Theme: a colour set for the document, its titles, headings, links and charts taking its colours. */
async function themeDialog() {
  const current = model.theme?.name ?? 'LibreOffice';
  const swatch = (color) => `<span class="theme-swatch" style="background:${color}"></span>`;
  const rows = COLOR_THEMES.map((t) => `<label class="inline theme-row"><input type="radio" name="theme" data-field="theme" value="${escapeHtml(t.name)}"${t.name === current ? ' checked' : ''}> <strong>${escapeHtml(t.name)}</strong> ${THEME_SLOTS.slice(0, 10).map((slot) => swatch(t.colors[slot])).join('')}</label>`).join('');
  const choice = await showChoice('Theme', `<div class="theme-list">${rows}</div>
    <p class="hint">Titles and headings with no colour of their own, links and charts' series take the theme's colours.</p>`, [
    { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true },
  ]);
  if (choice !== 'ok') return;
  const picked = COLOR_THEMES.find((t) => t.name === readFields().theme);
  if (!picked) return;
  edit(() => {
    model.theme = picked.name === 'LibreOffice' ? null : cleanTheme(picked);
    model.dirty = true;
    return editor.selection;
  }, { read: false });
  toast(`Theme: ${picked.name}`);
}

/** Format › Watermark: words across every page, behind the text; no words takes the watermark away. */
async function watermarkDialog() {
  const w = model.page.watermark ?? { text: '', angle: 45, transparency: 50, color: '#c0c0c0' };
  const fonts = [...new Set(['Liberation Sans', 'Liberation Serif', 'DejaVu Sans', 'DejaVu Serif', ...model.fonts.map((f) => f.family).filter(Boolean)])];
  const confirmed = await showPanel('Watermark', `<div class="form-grid">
    <label class="field"><span>Text</span><input type="text" data-field="text" maxlength="200" value="${escapeHtml(w.text)}"></label>
    <label class="field"><span>Font</span><input type="text" data-field="font" list="wm-fonts" maxlength="100" value="${escapeHtml(w.font ?? 'Liberation Sans')}"><datalist id="wm-fonts">${fonts.map((f) => `<option value="${escapeHtml(f)}">`).join('')}</datalist></label>
    <label class="field"><span>Angle (degrees)</span><input type="number" data-field="angle" min="0" max="359" value="${w.angle}"></label>
    <label class="field"><span>Transparency (%)</span><input type="number" data-field="transparency" min="0" max="100" value="${w.transparency}"></label>
    <label class="field"><span>Color</span><input type="color" data-field="color" value="${escapeHtml(w.color)}"></label></div>
    <p class="hint">The words stand in the middle of every page, behind the text. Leave the text empty to take the watermark away.</p>`, 'OK');
  if (!confirmed) return;
  const f = readFields();
  const fresh = cleanWatermark({ text: f.text, font: f.font, angle: f.angle, transparency: f.transparency, color: f.color });
  edit(() => {
    if (fresh) model.page.watermark = fresh;
    else delete model.page.watermark;
    model.dirty = true;
    return editor.selection;
  }, { read: false });
  toast(fresh ? `Watermark: ${fresh.text}` : 'Watermark taken away');
}

/** Format › Title Page: pages that take the first page's header and footer, made of pages there are or put in new, numbering going on or afresh. */
async function titlePageDialog() {
  readSelection();
  const running = model.page.running;
  const titles = model.blocks.filter((b, i) => b.titlePage && (i === 0 || b.breakBefore === true)).length;
  const confirmed = await showPanel('Title Page', `
    <fieldset><legend>Make title pages</legend>
      <label class="inline"><input type="radio" name="tp-make" data-field="make" value="convert" checked> Convert existing pages to title pages</label>
      <label class="inline"><input type="radio" name="tp-make" data-field="make" value="insert"> Insert new title pages</label>
      <div class="form-grid"><label class="field"><span>Number of title pages</span><input type="number" data-field="count" min="1" max="50" value="1"></label>
      <label class="field"><span>Place title pages at page</span><input type="number" data-field="at" min="1" max="10000" value="1"></label></div></fieldset>
    <fieldset><legend>Page numbering</legend>
      <label class="inline"><input type="checkbox" data-field="reset"> Reset page numbering after title pages, at</label> <input type="number" data-field="resetAt" min="1" max="9999" value="1" aria-label="Page number after title pages">
      <label class="inline"><input type="checkbox" data-field="setFirst"> Set page number for first title page, at</label> <input type="number" data-field="firstAt" min="1" max="9999" value="1" aria-label="Page number of the first title page"></fieldset>
    <fieldset><legend>Title pages' header and footer</legend><div class="form-grid">
      <label class="field"><span>Header</span><input type="text" data-field="header" maxlength="500" value="${escapeHtml(running.header.first?.text ?? '')}"></label>
      <label class="field"><span>Footer</span><input type="text" data-field="footer" maxlength="500" value="${escapeHtml(running.footer.first?.text ?? '')}"></label></div>
      <p class="hint">{page} and {pages} are filled in. Title pages show no header or footer when these are empty.${titles ? ` The document has ${titles} title page${titles === 1 ? '' : 's'}.` : ''}</p></fieldset>`, 'OK');
  if (!confirmed) return;
  const f = readFields();
  const count = Math.max(1, Math.min(50, Math.trunc(Number(f.count)) || 1));
  const at = Math.max(1, Math.trunc(Number(f.at)) || 1);
  const number = (value) => Math.max(1, Math.min(9999, Math.trunc(Number(value)) || 1));
  // The first block that starts on a page, rather than going on from the page before.
  const startOf = (page) => (pageBlocks[page - 1] ?? []).find((id) => !(pageBlocks[page - 2] ?? []).includes(id)) ?? null;
  if (f.make === 'convert' && at + count - 1 > pageBlocks.length) {
    toast(`The document has ${pageBlocks.length} page${pageBlocks.length === 1 ? '' : 's'}: insert new title pages instead`);
    return;
  }
  if (f.make === 'insert' && at > pageBlocks.length + 1) { toast(`The document has ${pageBlocks.length} pages`); return; }
  edit(() => {
    const blocks = model.blocks;
    const slot = (text, align) => (text.trim() ? { text: text.trim(), align } : null);
    running.header.first = slot(f.header ?? '', running.header.first?.align ?? 'center');
    running.footer.first = slot(f.footer ?? '', running.footer.first?.align ?? 'center');
    let firstTitle;
    let after;
    if (f.make === 'convert') {
      const starts = Array.from({ length: count }, (_, i) => startOf(at + i));
      for (const id of starts) {
        const block = model.block(id);
        if (!block) continue;
        block.titlePage = true;
        if (blocks.indexOf(block) > 0) block.breakBefore = true;
      }
      firstTitle = model.block(starts[0]);
      after = model.block(startOf(at + count));
    } else {
      const before = at > pageBlocks.length ? null : model.block(startOf(at));
      const index = before ? blocks.indexOf(before) : blocks.length;
      const fresh = Array.from({ length: count }, (_, i) => ({
        id: makeId('b'), kind: 'paragraph', style: 'body', align: 'left', runs: [{ text: '' }], titlePage: true,
        ...(index + i > 0 ? { breakBefore: true } : {}),
      }));
      blocks.splice(index, 0, ...fresh);
      firstTitle = fresh[0];
      after = before;
      if (after) after.breakBefore = true;
    }
    // The page after the title pages starts a page of its own, numbered afresh or going on.
    if (after) {
      after.breakBefore = true;
      if (f.reset) after.pageNumber = number(f.resetAt);
    }
    if (firstTitle && f.setFirst) { firstTitle.breakBefore = true; firstTitle.pageNumber = number(f.firstAt); }
    model.dirty = true;
    return firstTitle ? collapsed(point(firstTitle.id, 0)) : editor.selection;
  }, { read: false });
  toast(`${count} title page${count === 1 ? '' : 's'} ${f.make === 'convert' ? 'made' : 'put in'}`);
}

/** Insert › Content from Document: another document's text put in at the cursor, its pictures with it. */
async function insertFromDocument() {
  readSelection();
  const path = await pickToOpen(FILTERS.documents, 'Content from Document');
  if (!path) return;
  const result = await readAnyDocument(path);
  if (!result) return;
  const names = new Map();
  for (const [name, original] of result.images) {
    let bytes = original;
    try { bytes = stripMetadata(original); } catch { /* kept as it came */ }
    names.set(name, await addPicture(bytes, name));
  }
  const blocks = new PaperModel(result.document).toJSON().blocks.map((block) => {
    delete block.id;
    if (block.kind === 'image') block.resource = names.get(block.resource) ?? block.resource;
    return block;
  }).filter((block) => block.kind !== 'image' || images.has(block.resource));
  if (result.document.drawings?.length) result.losses.add('Drawings over the text, which stay in the other document');
  edit(() => insertBlocks(model, editor.selection, blocks));
  measurer.invalidate();
  const lost = result.losses.lines();
  if (lost.length) await showPanel(`Inserted from ${escapeHtml(baseName(path))}`, `<p class="fp-note" style="margin-top:0">What follows did not come across.</p>${result.losses.html()}`);
  else toast(`Inserted ${blocks.length} paragraph(s) from ${baseName(path)}`);
}

/** Document Converter: each file read as it would open, then written as ODT or DOCX beside the others, none overwritten. */
async function convertFile(source, folder, target) {
  const name = baseName(source);
  const out = `${folder.replace(/[\\/]+$/, '')}/${name.replace(/\.[^.]+$/, '')}.${target}`;
  if (await fileExists(out)) return { name, written: false, losses: [], error: `${baseName(out)} is already in that folder, so it was left as it is` };
  const result = await readAnyDocument(source);
  if (!result) return { name, written: false, losses: [], error: 'its password was not given' };
  const json = new PaperModel(result.document).toJSON();
  const { entries, losses } = target === 'docx' ? writeDocx(json, result.images) : writeOdt(json, result.images);
  await writePackage(out, entries, {});
  return { name, written: true, losses: [...result.losses.lines(), ...losses.lines()] };
}

/** File › Versions: each version an ODT of the whole document, made and read in memory, kept in the file as LibreOffice keeps them. */
function versionsHost() {
  const read = async (index) => readOdt(await unzipBytes(model.versions[index].data));
  // A version's pictures come in under their own names, so restoring or comparing shows them.
  const withPictures = async (result) => {
    const names = new Map();
    for (const [name, bytes] of result.images) names.set(name, await addPicture(bytes, name));
    const rename = (b) => { if (b.kind === 'image' && names.has(b.resource)) b.resource = names.get(b.resource); };
    result.document.blocks?.forEach(rename);
    for (const d of result.document.drawings ?? []) if (names.has(d.resource)) d.resource = names.get(d.resource);
    return result.document;
  };
  const changed = () => { model.dirty = true; refresh(); };
  return {
    format: 'ODT',
    list: () => model.versions ?? [],
    kept: () => !model.path || /\.(odt|ott|grt)$/i.test(model.path),
    add: async (comment) => {
      const { versions: _kept, ...now } = model.toJSON();
      const data = await zipEntries(writeOdt(now, imageBytes).entries);
      model.versions = cleanVersions([...(model.versions ?? []), { comment, data }]);
      changed();
      toast(`Version ${model.versions.length} kept, in the file once it is saved`);
    },
    remove: (index) => { model.versions = model.versions.filter((_, i) => i !== index); changed(); },
    restore: async (index) => {
      const doc = await withPictures(await read(index));
      edit(() => {
        const kept = model.versions;
        model.load({ ...doc, versions: [] });
        model.versions = kept;
        return collapsed(point(model.blocks[0].id, 0));
      }, { read: false });
      measurer.invalidate();
      applyPageToSheet();
      toast(`Back to version ${index + 1}; Undo goes back again`);
    },
    compare: async (index) => compareWith(await withPictures(await read(index)), 'compare'),
    saveAs: async (index) => {
      const destination = await pickToSave(`Version ${index + 1}.odt`, FILTERS.odt, 'Save Version As');
      if (!destination) return;
      await writeBytes(destination, model.versions[index].data);
      toast(`Saved ${baseName(destination)}`);
    },
    toast,
  };
}

/** New and Open drop the current document: ask first if it has unsaved work. */
async function newDocumentConfirmed() {
  if (await keeper.confirmLeave()) newDocument();
}

async function openConfirmed(path) {
  if (await keeper.confirmLeave()) await openPath(path);
}

/** Reads a document into the editor, without naming it. */
async function loadDocument(path, password = null) {
  const { parts, resources } = await readDocument(path, password);
  const raw = parts['content/main.json'];
  if (!raw) throw new Error('This document has no text content');

  model = new PaperModel(JSON.parse(raw));
  // Formulas in tables are worked out afresh, whatever another program last showed for them.
  recalculate(model.blocks);
  editor.attach(model);
  keeper.watch(model);
  measurer.invalidate();

  images = new Map();
  imageBytes = new Map();
  await clearStaged();
  for (const name of resources ?? []) {
    const bytes = await readResource(path, name, password);
    images.set(name, await pictureUrl(bytes, name));
    imageBytes.set(name, bytes);
    await stagePart(name, bytes);
  }

  applyPageToSheet();
  // Point the controller at the document before anything is drawn.
  editor.attach(model);
  drawOutline();
}

async function openPath(path) {
  await openPathOnly(path);
  // A document with a form opens filled in, or in design mode when it says so, its first control focused if it asks.
  drawing.forms.opened();
  if (model.drawings?.some((d) => d.kind === 'control')) {
    editor.draw();
    requestAnimationFrame(() => drawing.forms.focusFirst());
  }
}

async function openPathOnly(path) {
  const format = formatOf(path);
  if (format !== 'grt') {
    await importDocument(path, format);
    return;
  }
  const opened = await withPassword(baseName(path), (password) => loadDocument(path, password));
  if (!opened) return;
  model.path = path;
  file = { format: 'grt', losses: [], confirmed: false, password: opened.password };
  signedPackage = null;
  document.title = `${baseName(path)} - GRT Paper`;
  toast(`Opened ${baseName(path)}: ${model.counts().words} words`);
}

/** Reads a file in another format: its document, pictures and losses, and the package when there is one; null when no password was given. */
async function readOther(path, format, unlocked) {
  let result;
  if (format === 'odt' || format === 'docx') {
    const pkg = await unlocked();
    if (!pkg) return null;
    return { ...(format === 'odt' ? readOdt(pkg) : readDocx(pkg)), pkg };
  }
  if (format === 'fodt') result = readOdt(await readText(path));
  else if (format === 'mml' || format === 'odf' || format === 'sxm' || MATHTYPE_EXTENSIONS.includes(format)) {
    // A formula file opens as a document holding the formula, on a line of its own.
    const mathType = MATHTYPE_EXTENSIONS.includes(format);
    const pkg = format === 'odf' ? await unlocked() : format === 'sxm' ? oooAsOdf(await readPackage(path)).pkg : null;
    const text = mathType ? readMathType(await readFileBytes(path)) : format === 'mml' ? await readText(path) : pkg?.text('content.xml');
    const object = text ? readFormulaFile(text, pkg?.text('settings.xml') ?? null) : null;
    if (!object) throw new Error('There is no formula in that file');
    const fresh = new PaperModel();
    fresh.blocks[0].runs = [{ text: OBJECT, object }];
    result = { document: fresh.toJSON(), images: new Map(), losses: new Losses() };
  }
  else if (format === 'txt') {
    const bytes = await readFileBytes(path);
    let read = decodeText(bytes);
    // Bytes that are not UTF-8 could be any of the old sets, so the person chooses, seeing the text.
    if (!read.sure) {
      const charset = await textImportCharset(bytes, read.charset);
      if (!charset) return null;
      read = decodeText(bytes, charset);
    }
    const fresh = new PaperModel();
    fresh.blocks = blocksFromText(read.text, makeBlock);
    const losses = new Losses();
    result = { document: fresh.toJSON(), images: new Map(), losses, text: { charset: read.charset, lineEnd: lineEndOf(read.text) } };
    result.format = ['utf-8', 'utf-8-bom'].includes(read.charset) ? 'txt' : 'txt-encoded';
  }
  else if (format === 'rtf') result = readRtf(await readFileBytes(path));
  else if (OLD_TEXT_EXTENSIONS.includes(format) || SHARED_TEXT_EXTENSIONS.includes(format) || ['doc', 'dot', 'wps', 'wpt'].includes(format)) {
    // An old format is told by its extension, or by its bytes where it shares Word's.
    let bytes = null;
    const file = { bytes: async () => (bytes ??= await readFileBytes(path)), package: () => readPackage(path) };
    result = await readOldText(format, file, { readOdt }) ?? readDoc(await file.bytes());
  }
  else if (format === 'xml' || format === 'docbook') {
    // An .xml file may be Word 2003's or DocBook; its root says which.
    const text = await readText(path);
    if (format === 'docbook' || isDocbook(text)) result = { ...await readDocbook(text, besideFile(path)), format: 'docbook' };
    else result = readWordml2003(text);
  } else if (format === 'md') {
    result = await readMarkdown(await readText(path), besideFile(path));
  } else if (format === 'fb2') {
    result = readFictionBook(await readFileBytes(path));
  } else if (format === 'fb2zip') {
    // A zipped book holds the book alone.
    const pkg = await readPackage(path);
    const name = pkg?.names.find((n) => /\.fb2$/i.test(n));
    if (!name) throw new Error('There is no FictionBook inside that archive');
    result = readFictionBook(pkg.bytes(name));
  } else if (format === 'abw' || format === 'zabw') {
    result = await readAbiword(await readFileBytes(path));
  } else if (format === 'pages') {
    const pkg = await readPackage(path);
    if (!pkg) throw new Error('This Pages file could not be read');
    result = await readPages(pkg);
  } else {
    throw new Error(`GRT Paper does not open .${format} files`);
  }
  return result;
}

/** Reads a picture a file names, beside it or by its full path; null when it is not there. */
const besideFile = (path) => {
  const folder = path.replace(/[^\\/]*$/, '');
  return (src) => (/^([a-z]:)?[\\/]/i.test(src) ? readFileBytes(src) : readFileBytes(`${folder}${src}`)).catch(() => null);
};

/** Text Import: the character set of a text file that is not UTF-8, chosen while seeing its first lines. */
async function textImportCharset(bytes, guess) {
  const preview = (charset) => escapeHtml(decodeText(bytes.subarray(0, 4000), charset).text.split(/\r\n?|\n/).slice(0, 8).join('\n'));
  const answer = showPanel('Text Import', `<div class="form-grid">
    <label for="ti-charset">Character set</label><select id="ti-charset" data-field="charset">${CHARSETS.filter(([id]) => id !== 'utf-8-bom').map(([id, label]) => `<option value="${id}"${id === guess ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></div>
    <pre class="text-preview" id="ti-preview">${preview(guess)}</pre>
    <p class="fp-note">This file is not in Unicode, so which of the older sets it was written in cannot be known for sure.</p>`, 'Open');
  const select = document.getElementById('ti-charset');
  select?.addEventListener('change', () => { document.getElementById('ti-preview').innerHTML = preview(select.value); });
  if (!await answer) return null;
  const chosen = readFields().charset;
  return isCharset(chosen) ? chosen : guess;
}

/** Reads a document in another program's format, and says what did not come across. */
async function importDocument(path, given) {
  const template = isTemplate(given);
  // A master document is read as a text, from the copy of each part it keeps.
  const format = given === 'odm' ? 'odt' : baseFormat(given);
  let password = null;
  let signed = null;
  const result = await readOther(path, format, async () => {
    const opened = await withPassword(baseName(path), (given) => readPackage(path, { password: given }));
    password = opened?.password ?? null;
    return opened?.value ?? null;
  });
  if (!result) return;
  if (result.pkg) signed = await noteSignatures(result.pkg, result.losses, settings);

  model = new PaperModel(result.document);
  // Formulas in tables are worked out afresh, whatever another program last showed for them.
  recalculate(model.blocks);
  signedPackage = template ? null : signed;
  editor.attach(model);
  keeper.watch(model);
  measurer.invalidate();
  images = new Map();
  imageBytes = new Map();
  await clearStaged();
  for (const [name, original] of result.images) {
    // A picture that arrived inside a document loses its metadata too, unless it cannot be read well enough.
    let bytes = original;
    try {
      bytes = stripMetadata(original);
    } catch { /* kept as it came */ }
    images.set(name, await pictureUrl(bytes, name));
    imageBytes.set(name, bytes);
    await stagePart(name, bytes);
  }
  // A template starts a new document: nothing is saved back into it unless asked.
  model.path = template ? null : path;
  // A file is saved back as it came: a .docm stays a .docm, a text file keeps its character set.
  const kept = result.format ?? (WRITABLE.has(given) ? given : format);
  file = template ? { format: 'grt', losses: [], confirmed: false, password: null } : { format: kept, losses: result.losses.lines(), confirmed: false, password, ...(result.text ? { text: result.text } : {}) };
  applyPageToSheet();
  editor.attach(model);
  drawOutline();
  document.title = template ? `Untitled, from ${baseName(path)} - GRT Paper` : `${baseName(path)} - GRT Paper`;

  if (result.losses.empty) {
    toast(`Opened ${baseName(path)}: ${model.counts().words} words`);
    return;
  }
  await showPanel(`Opened ${escapeHtml(baseName(path))}`, `
    <p class="fp-note" style="margin-top:0">${model.counts().words} words. What follows did
    not come across, listed rather than dropped quietly.</p>
    ${result.losses.html()}
    <p class="fp-note">Saving over the file would lose these for good, so it
    asks first; saving as a GRT document keeps everything that did come across.</p>`);
}

/** Opens a recovery copy as the document it was, with its changes unsaved. */
/** File › Digital Signatures: the opened file's signatures, checked again against the trusted authorities. */
async function digitalSignatures() {
  await showSignatures({
    title: 'Digital signatures',
    check: (trusted) => (signedPackage ? packageSignatures(signedPackage, trusted) : []),
    settings: () => settings,
    saveSettings,
    pickCertificate: async () => {
      const path = await pickToOpen(FILTERS.certificate, 'Trust a certificate');
      return path ? readFileBytes(path) : null;
    },
    toast,
  });
}

async function openRecovered(copy, meta) {
  const opened = await withPassword(meta.name || 'Untitled', (password) => loadDocument(copy, password));
  // Without its password the copy stays where it is, offered again next time.
  if (!opened) throw new Error('the copy is kept for next time');
  model.path = meta.path ?? null;
  const format = formatOf(meta.path) ?? 'grt';
  file = {
    format,
    losses: format === 'grt' ? [] : ['Anything the program could not read when the file was first opened'],
    confirmed: false,
    password: opened.password,
  };
  model.dirty = true;
  const name = meta.name || 'Untitled';
  document.title = `${name} (recovered) - GRT Paper`;
  refresh();
  toast(`Recovered ${name}: save it to keep the changes`);
}

/** The text parts of a saved document; images travel as staged parts. */
function documentParts() {
  const manifest = {
    kind: 'paper',
    format_version: 1,
    parts: [{ path: 'content/main.json', media_type: 'application/json' }],
    links: [],
  };
  return {
    'manifest.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'content/main.json': `${JSON.stringify(model.toJSON(), null, 2)}\n`,
  };
}

const FORMAT_NAMES = {
  grt: 'GRT document (.grt)',
  odt: 'OpenDocument text (.odt)',
  docx: 'Word document (.docx)',
  fodt: 'Flat OpenDocument text (.fodt)',
  ott: 'OpenDocument template (.ott)',
  dotx: 'Word template (.dotx)',
  doc: 'Word 97-2003 document (.doc)',
  dot: 'Word 97-2003 template (.dot)',
  xml: 'Word 2003 XML document (.xml)',
  docm: 'Word document with macros, none kept (.docm)',
  md: 'Markdown (.md)',
  txt: 'Text (.txt)',
  'txt-encoded': 'Text, choosing the encoding (.txt)',
  docbook: 'DocBook (.xml)',
};

/** Asks which format to save in, with or without a password, then where. */
async function chooseSaveTarget(preferred = null) {
  let current = preferred ?? (WRITABLE.has(file.format) ? file.format : 'grt');
  let problem = '';
  for (;;) {
    const answer = showPanel('Save as', `
      <div class="form-grid">
        <label for="s-format">Format</label>
        <select id="s-format" data-field="format">
          ${Object.entries(FORMAT_NAMES).map(([id, label]) =>
    `<option value="${id}"${id === current ? ' selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>
      ${passwordFields(file.password ?? null, problem)}
      <p class="fp-note">A GRT document keeps everything this program can do.
      The others open in LibreOffice and Word; what they cannot hold is said
      before anything is written. A flat .fodt cannot carry a password.</p>`, 'Choose file');
    wirePasswordFields();
    if (!await answer) return null;
    const fields = readFields();
    const protection = passwordFrom(fields, fields.format);
    if (protection.error) {
      problem = protection.error;
      current = fields.format;
      continue;
    }
    const chosen = await pickToSave(withExtension(model.path ?? 'document', extensionFor(fields.format)), FILTERS[fields.format] ?? FILTERS[extensionFor(fields.format)], 'Save document');
    return chosen ? { path: withExtension(chosen, extensionFor(fields.format)), format: fields.format, password: protection.password } : null;
  }
}

/** Text Export: the character set and the paragraph break a text file is written with. */
async function textOptions(given = {}) {
  const charset = WRITABLE_CHARSETS.some(([id]) => id === given.charset) ? given.charset : 'utf-8';
  const lineEnd = LINE_ENDS[given.lineEnd] ? given.lineEnd : 'lf';
  const confirmed = await showPanel('Text Export', `<div class="form-grid">
    <label for="tx-charset">Character set</label><select id="tx-charset" data-field="charset">${WRITABLE_CHARSETS.map(([id, label]) => `<option value="${id}"${id === charset ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>
    <label for="tx-end">Paragraph break</label><select id="tx-end" data-field="lineEnd">${[['lf', 'LF, as Linux and macOS'], ['crlf', 'CR and LF, as Windows'], ['cr', 'CR, as old Macs']].map(([id, label]) => `<option value="${id}"${id === lineEnd ? ' selected' : ''}>${label}</option>`).join('')}</select></div>
    <p class="fp-note">A character the set cannot hold is written as a question mark, and counted.</p>`, 'Save');
  if (!confirmed) return null;
  const f = readFields();
  return { charset: WRITABLE_CHARSETS.some(([id]) => id === f.charset) ? f.charset : 'utf-8', lineEnd: LINE_ENDS[f.lineEnd] ? f.lineEnd : 'lf' };
}

/** Writes the document in a format, and says what that format could not hold. */
async function writeAs(path, format, password = null, options = {}) {
  if (format === 'grt') {
    await writeDocument(path, documentParts(), password);
    return [];
  }
  const json = model.toJSON();
  if (format === 'txt' || format === 'txt-encoded') {
    const charset = format === 'txt' ? (options.charset === 'utf-8-bom' ? 'utf-8-bom' : 'utf-8') : options.charset ?? 'utf-8';
    const { bytes, unmapped } = encodeText(documentText(json, options.lineEnd ?? 'lf', { shown: shownBy(model) }), charset);
    await writeBytes(path, bytes);
    return [
      'Formatting, pictures, tables as tables, and the page, which plain text does not have',
      ...(unmapped ? [`${unmapped} character(s) this character set cannot hold, written as question marks`] : []),
    ];
  }
  if (format === 'md') {
    const { text, losses } = writeMarkdown(json, imageBytes, { shown: shownBy(model) });
    await writeText(path, text);
    return losses.lines();
  }
  if (format === 'fodt') {
    const { text, losses } = writeOdt(json, imageBytes, { flat: true });
    await writeText(path, text);
    return losses.lines();
  }
  if (format === 'docbook') {
    const { text, losses } = writeDocbook(json, { shown: shownBy(model) });
    await writeText(path, text);
    return losses.lines();
  }
  if (format === 'xml') {
    const { text, losses } = writeWordml2003(json, imageBytes);
    await writeText(path, text);
    return losses.lines();
  }
  if (format === 'doc' || format === 'dot') {
    // Word 97's own password scheme is too weak to offer, so none is written.
    const { bytes, losses } = writeDoc(json, { template: format === 'dot' });
    await writeBytes(path, bytes);
    return losses.lines();
  }
  const { entries, losses } = baseFormat(format) === 'odt' ? writeOdt(json, imageBytes) : writeDocx(json, imageBytes);
  const written = format === 'docm' ? asMacroEnabled(entries, format) : isTemplate(format) ? asTemplate(entries, format) : entries;
  await writePackage(path, written, { protection: PROTECTION[format], password });
  return losses.lines();
}

/**
 * Saves the document, in its own format when it can be written back. Silent,
 * it asks nothing and reports nothing, which is how autosave writes onto the
 * file. Resolves false when nothing was saved.
 */
async function save(forceDialog, { silent = false } = {}) {
  let path = forceDialog ? null : model.path;
  let format = file.format;
  let password = file.password ?? null;
  if (path && !WRITABLE.has(format)) {
    if (silent) return false;
    path = null;
  }
  if (!path) {
    if (silent) return false;
    const chosen = await chooseSaveTarget();
    if (!chosen) return false;
    ({ path, format, password } = chosen);
  } else if (file.losses.length > 0 && !file.confirmed) {
    if (silent) return false;
    const choice = await showChoice(`Save over “${baseName(path)}”?`, `
      <p>When it was opened, these did not come across. Saving over the file
      drops them from it for good:</p>
      <ul class="problem-list">${file.losses.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`, [
      { id: 'cancel', label: 'Cancel' },
      { id: 'copy', label: 'Save a copy…', primary: true },
      { id: 'over', label: 'Save over it' },
    ]);
    if (choice === 'copy') return save(true);
    if (choice !== 'over') return false;
    file.confirmed = true;
  }

  const revision = keeper.revision;
  if (!canProtect(format)) password = null;
  // A text file chosen with its encoding is asked for it once; saving again keeps it.
  let text = file.text ?? {};
  if (format === 'txt-encoded' && (forceDialog || !file.text)) {
    if (silent) return false;
    const chosen = await textOptions(text);
    if (!chosen) return false;
    text = chosen;
  }
  const lost = await writeAs(path, format, password, text);
  // The file written, which the document now is, carries no signature.
  signedPackage = null;

  const sameFile = path === model.path && format === file.format;
  model.path = path;
  file = sameFile ? { ...file, password, text } : { format, losses: [], confirmed: false, password, ...(format.startsWith('txt') ? { text } : {}) };
  model.dirty = keeper.revision !== revision;
  editor.undo.markSaved();
  document.title = `${baseName(path)} - GRT Paper`;
  refresh();
  if (!silent) toast(lost.length > 0 ? `Saved ${baseName(path)}, without: ${lost.join('; ')}` : `Saved ${baseName(path)}`);
  await keeper.saved();
  return true;
}

/** A copy written elsewhere, the document open staying as it is; a template is one such copy. */
async function saveCopy(preferred = null) {
  const chosen = await chooseSaveTarget(preferred);
  if (!chosen) return;
  const text = chosen.format === 'txt-encoded' ? await textOptions(file.text ?? {}) : {};
  if (!text) return;
  const lost = await writeAs(chosen.path, chosen.format, canProtect(chosen.format) ? chosen.password : null, text);
  toast(lost.length > 0 ? `Saved a copy as ${baseName(chosen.path)}, without: ${lost.join('; ')}` : `Saved a copy as ${baseName(chosen.path)}`);
}

async function printDocument() {
  await printPreview({ title: 'Print', setup: {}, build: () => printablePages(model, images), pdfTo: pickPdfPath });
  surface.focus();
}

const pickPdfPath = () => pickToSave(withExtension(model.path ?? 'document', 'pdf'), FILTERS.pdf, 'Export as PDF')
  .then((path) => (path ? withExtension(path, 'pdf') : null));

/** The pages as a PDF straight away, exactly as they print: tables, charts, notes and formulas included. */
async function exportDirectPdf() {
  const path = await pickPdfPath();
  if (!path) return;
  const pages = await exportPdf({ setup: {}, build: () => printablePages(model, images), path });
  toast(`Exported ${pages} page(s) as ${baseName(path)}`);
}

/** File, Export As, Export as Image: one page as a PNG, JPEG or WebP picture, at the resolution asked. */
async function exportImage() {
  const { pages } = await printablePages(model, images);
  if (!pages.length) return;
  const confirmed = await showPanel('Export as Image', `<div class="form-grid">
    <label for="xi-format">Format</label><select id="xi-format" data-field="format">${Object.entries(IMAGE_FORMATS).map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select>
    <label for="xi-page">Page</label><input id="xi-page" data-field="page" type="number" min="1" max="${pages.length}" value="1">
    <label for="xi-dpi">Resolution</label><select id="xi-dpi" data-field="dpi">${IMAGE_DPI.map((d) => `<option value="${d}"${d === 150 ? ' selected' : ''}>${d} dpi</option>`).join('')}</select>
    <label for="xi-quality">JPEG quality</label><input id="xi-quality" data-field="quality" type="number" min="10" max="100" value="90"></div>
    <p class="fp-note">The page is drawn as it prints. A WebP picture is lossless, as PNG is.</p>`, 'Choose file');
  if (!confirmed) return;
  const fields = readFields();
  const format = IMAGE_FORMATS[fields.format] ? fields.format : 'png';
  const number = Math.max(1, Math.min(pages.length, Math.round(Number(fields.page)) || 1));
  const dpi = IMAGE_DPI.includes(Number(fields.dpi)) ? Number(fields.dpi) : 150;
  const quality = Math.max(10, Math.min(100, Number(fields.quality) || 90)) / 100;
  const ext = format === 'jpeg' ? 'jpg' : format;
  const path = await pickToSave(withExtension(model.path ?? 'page', ext), FILTERS[format], 'Export as Image');
  if (!path) return;
  const pixels = await pagePixels(pages[number - 1], dpi);
  const target = format === 'jpeg' && /\.jpe?g$/i.test(path) ? path : withExtension(path, ext);
  await writeBytes(target, await encodePicture(pixels, format, quality));
  toast(`Exported page ${number} as ${baseName(target)}`);
}

/** File, Export As, EPUB: a book with clean metadata; the author and the date only when asked for. Directly, the title is the first heading and nothing is asked. */
async function exportEpub({ direct = false } = {}) {
  const heading = model.blocks.find((b) => b.kind === 'heading');
  const guess = heading ? runsText(heading.runs).replaceAll('\uFFFC', '').trim() : baseName(model.path ?? 'Book').replace(/\.[^.]+$/, '');
  const language = spellingSettings().language?.slice(0, 2) || 'en';
  const confirmed = direct || await showPanel('Export as EPUB', `
    <div class="form-grid">
      <label class="field"><span>Title</span><input type="text" data-field="title" maxlength="300" value="${escapeHtml(guess)}"></label>
      <label class="field"><span>Author</span><input type="text" data-field="author" maxlength="200" placeholder="Left out"></label>
      <label class="field"><span>Language</span><input type="text" data-field="language" maxlength="12" value="${escapeHtml(language)}"></label>
      <label class="check"><input type="checkbox" data-field="today"> Put today's date in the book</label>
    </div>
    <p class="hint">Nothing else about you or this computer goes in the book. Without today's date it carries a fixed one, so the same text gives the same file.</p>`, 'Export');
  if (!confirmed) return;
  const f = direct ? { title: guess, author: '', language, today: false } : readFields();
  const path = await pickToSave(withExtension(model.path ?? 'book', 'epub'), FILTERS.epub, 'Export as EPUB');
  if (!path) return;
  const { entries, losses } = writeEpub(model.toJSON(), imageBytes, {
    title: f.title, author: f.author, language: /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(f.language.trim()) ? f.language.trim() : 'en',
    date: f.today ? `${localDay()}T00:00:00Z` : FIXED_DATE,
  });
  await writePackage(withExtension(path, 'epub'), entries, {});
  if (losses.empty) toast(`Exported ${baseName(path)}`);
  else await showPanel('Exported as EPUB', `<p>Written. What the book could not carry:</p>${losses.html()}`);
}

async function exportDocument() {
  const confirmed = await showPanel('Export', `
    <div class="form-grid">
      <label for="e-format">Format</label>
      <select id="e-format" data-field="format">
        <option value="pdf">PDF: what the pages look like</option>
        <option value="html">HTML: one file, images inlined</option>
        <option value="md">Markdown</option>
        <option value="txt">Plain text</option>
      </select>
    </div>
    <p class="fp-note">
      The PDF goes through the suite's shared print engine, the same code that
      clears metadata in GRT Read. Markdown will say what it could not carry:
      it has no pages, no margins and no alignment.
    </p>`, 'Choose file');
  if (!confirmed) return;

  const { format } = readFields();
  const path = await pickToSave(withExtension(model.path, format), FILTERS[format], 'Export to');
  if (!path) return;

  if (format === 'pdf') {
    const pages = await exportPdf({ setup: {}, build: () => printablePages(model, images), path });
    toast(`Exported ${pages} page(s)`);
    return;
  }

  if (format === 'html') {
    await writeText(path, toHtml(model, images));
  } else if (format === 'txt') {
    await writeText(path, documentText(model.toJSON(), 'lf', { shown: shownBy(model) }));
  } else {
    const { text, lost } = toMarkdown(model, imageBytes);
    await writeText(path, text);
    await showPanel('Exported as Markdown', `
      <p class="fp-note" style="margin-top:0">
        Written. What follows is what Markdown cannot represent, listed rather
        than dropped quietly, because a conversion that loses things silently is
        discovered at the worst moment.
      </p>
      <ul class="problem-list">${lost.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
      <p class="fp-note">For a document that must not change, export PDF.</p>`);
    return;
  }

  toast(`Exported ${baseName(path)}`);
}

// Settings

async function loadSettings(ephemeral) {
  if (!ephemeral) {
    try {
      const stored = (await invoke('read_settings')) ?? {};
      settings = { ...settings, ...stored };
    } catch { /** first run. */ }
  }
  if (!isTheme(settings.theme)) settings.theme = 'system';
  if (!isMode(settings.autosave)) settings.autosave = 'recovery';
  settings.grid = cleanGrid(settings.grid);
  if (!LAYOUTS[settings.pageLayout]) settings.pageLayout = 'single';
  applyTheme(settings.theme);
  el('outline-panel').classList.toggle('hidden', !settings.showOutline);
  // The webview's own checker would use the system's dictionaries; GRT checks with its own.
  surface.spellcheck = false;
  delete settings.spellcheck;
  proofing?.schedule(0);
  autocorrect = autocorrectSettings(settings.autocorrect);
  autoText = cleanAutoText(settings.autoText);
  settings.keyboard = applyShortcuts(menus, settings.keyboard);
  review?.apply();
  applyView();
  views.apply();
}

async function saveSettings() {
  try {
    await invoke('write_settings', { settings });
  } catch { /** ephemeral, or nowhere to write. */ }
}

async function openSettings() {
  const confirmed = await showPanel('Settings', `
    <div class="setting">
      <span class="label">Theme
        <span class="hint">The window's own colours. The page stays white,
        because that is what it will be on paper; only Sepia tints it, and
        only on screen.</span>
      </span>
      <select data-field="theme">
        ${THEMES.map((t) =>
    `<option value="${t.id}"${settings.theme === t.id ? ' selected' : ''}>${t.label}</option>`)
    .join('')}
      </select>
    </div>
    <div class="setting">
      <span class="label">Show the contents panel</span>
      <input type="checkbox" data-field="showOutline" ${settings.showOutline ? 'checked' : ''} />
    </div>
    <div class="setting">
      <span class="label">Show the margins
        <span class="hint">A faint line where the text column ends.</span>
      </span>
      <input type="checkbox" data-field="showMargins" ${settings.showMargins ? 'checked' : ''} />
    </div>
    <div class="setting">
      <span class="label">Check spelling as you type
        <span class="hint">With GRT's own Italian and English dictionaries. Nothing is sent anywhere.</span>
      </span>
      <input type="checkbox" data-field="spellAuto" ${spellingSettings().auto ? 'checked' : ''} />
    </div>
    <div class="setting">
      <span class="label">Check grammar with spelling
        <span class="hint">A word twice, extra spaces, a space before a mark, a small letter after a full stop, a bracket left open.</span>
      </span>
      <input type="checkbox" data-field="spellGrammar" ${spellingSettings().grammar ? 'checked' : ''} />
    </div>
    <div class="setting">
      <span class="label">Language of text that names none</span>
      <select data-field="spellLanguage">${LANGUAGES.filter(([tag]) => /^(it|en)-/.test(tag)).map(([tag, name]) => `<option value="${tag}"${spellingSettings().language === tag ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select>
    </div>
    <div class="setting">
      <span class="label">Keep unsaved work
        <span class="hint">Every couple of seconds of quiet. A recovery copy
        is offered back if the program closes unexpectedly; onto the file
        saves the document itself, once it has a name.</span>
      </span>
      <select data-field="autosave">
        ${MODES.map((m) =>
    `<option value="${m.id}"${settings.autosave === m.id ? ' selected' : ''}>${m.label}</option>`)
    .join('')}
      </select>
    </div>`, 'Apply');
  if (!confirmed) return;

  const { spellAuto, spellGrammar, spellLanguage, ...rest } = readFields();
  settings = { ...settings, ...rest, spelling: { auto: !!spellAuto, grammar: !!spellGrammar, language: spellLanguage || SPELLING_DEFAULTS.language } };
  proofing?.schedule(0);
  applyTheme(settings.theme);
  keeper.setMode(settings.autosave);
  applyPageToSheet();
  el('outline-panel').classList.toggle('hidden', !settings.showOutline);
  drawOutline();
  await saveSettings();
  toast('Settings saved');
}

// Tables

/** Back to the text after a dialog: the focus to the page, the caret where the edit left it. */
function backToText() {
  surface.focus({ preventScroll: true });
  editor.draw();
}

const inTable = () => {
  readSelection();
  return !!editor.selection && !!tableAt(model, editor.selection);
};

async function insertTable() {
  const confirmed = await showPanel('Insert table', `
    <div class="form-grid">
      <label for="t-cols">Columns</label><input id="t-cols" type="number" min="1" max="64" value="3" data-field="cols" />
      <label for="t-rows">Rows</label><input id="t-rows" type="number" min="1" max="2000" value="3" data-field="rows" />
    </div>
    <div class="setting"><span class="label">The first row is a heading, repeated on every page</span><input type="checkbox" data-field="header" checked /></div>`, 'Insert');
  if (!confirmed) return;
  const f = readFields();
  readSelection();
  edit(() => insertBlockAt(model, editor.selection, makeBlock('table', {
    rows: Math.max(1, Math.min(2000, f.rows || 3)), cols: Math.max(1, Math.min(64, f.cols || 3)), header: f.header,
  }), { enter: true }));
  measurer.invalidate();
  backToText();
}

async function tableProperties() {
  // The cells chosen before the panel opened are the ones it changes, whatever the caret does meanwhile.
  const chosen = editor.selection;
  const at = tableAt(model, chosen);
  if (!at) return;
  const cell = at.block.rows[at.row].cells[at.col];
  const confirmed = await showPanel('Table properties', `
    <div class="form-grid">
      <label for="t-borders">Borders</label>
      <select id="t-borders" data-field="borders">${[['all', 'Every line'], ['outer', 'Around the table'], ['rows', 'Between rows'], ['none', 'None']].map(([v, l]) => `<option value="${v}"${(at.block.borders ?? 'all') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <label for="t-bg">Background of the selected cells</label>
      <input id="t-bg" type="color" data-field="bg" value="${cell.bg ?? '#ffffff'}" />
      <label for="t-align">Text in the selected cells</label>
      <select id="t-align" data-field="align">${[['', 'As the paragraph'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right']].map(([v, l]) => `<option value="${v}"${(cell.align ?? '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <label for="t-widths">Column widths, in parts</label>
      <input id="t-widths" type="text" data-field="widths" value="${at.block.widths.join(' ')}" />
    </div>
    <div class="setting"><span class="label">No background</span><input type="checkbox" data-field="clear"${cell.bg ? '' : ' checked'} /></div>`, 'Apply');
  if (!confirmed) return;
  const f = readFields();
  const widths = f.widths.split(/[\s,;]+/).map(Number).filter((n) => n > 0);
  editor.selection = chosen;
  edit(() => {
    setCells(model, chosen, { bg: f.clear ? null : f.bg, align: f.align || null });
    return setTable(model, chosen, { borders: f.borders, ...(widths.length === at.cols ? { widths } : {}) });
  }, { read: false });
  backToText();
}

// Cells chosen together: WebKit cannot stretch a text selection across cells, so Shift+click marks a range of them.

let cellRange = null;

function paintCellRange() {
  for (const cell of surface.querySelectorAll('.cell-chosen')) cell.classList.remove('cell-chosen');
  if (!cellRange) return;
  const block = model.block(cellRange.blockId);
  if (!block) return;
  const cols = block.rows[0].cells.length;
  const [a, b] = [cellRange.from, cellRange.to].map((i) => ({ row: Math.floor(i / cols), col: i % cols }));
  for (const td of surface.querySelectorAll(`[data-block="${cellRange.blockId}"][data-item]`)) {
    const i = Number(td.dataset.item);
    const row = Math.floor(i / cols);
    const col = i % cols;
    if (row >= Math.min(a.row, b.row) && row <= Math.max(a.row, b.row) && col >= Math.min(a.col, b.col) && col <= Math.max(a.col, b.col)) td.classList.add('cell-chosen');
  }
}

surface.addEventListener('mousedown', (event) => {
  const cell = event.target.closest?.('td[data-item], th[data-item]');
  const anchor = editor.selection?.anchor;
  if (event.shiftKey && cell && anchor && anchor.blockId === cell.dataset.block && anchor.itemIndex !== null && anchor.itemIndex !== undefined) {
    event.preventDefault();
    cellRange = { blockId: cell.dataset.block, from: anchor.itemIndex, to: Number(cell.dataset.item) };
    editor.selection = { anchor: point(cellRange.blockId, 0, cellRange.from), focus: point(cellRange.blockId, 0, cellRange.to) };
    paintCellRange();
    return;
  }
  cellRange = null;
  paintCellRange();
  dragFrom = cell ? { blockId: cell.dataset.block, item: Number(cell.dataset.item) } : null;
}, true);

// Dragging from one cell into another chooses the cells between, as in LibreOffice.
let dragFrom = null;
surface.addEventListener('mousemove', (event) => {
  if (!dragFrom || !(event.buttons & 1)) return;
  const cell = event.target.closest?.('td[data-item], th[data-item]');
  if (!cell || cell.dataset.block !== dragFrom.blockId) return;
  const to = Number(cell.dataset.item);
  if (to === dragFrom.item && !cellRange) return;
  event.preventDefault();
  getSelection().collapseToStart?.();
  cellRange = { blockId: dragFrom.blockId, from: dragFrom.item, to };
  editor.selection = { anchor: point(cellRange.blockId, 0, cellRange.from), focus: point(cellRange.blockId, 0, cellRange.to) };
  paintCellRange();
});
document.addEventListener('mouseup', () => { dragFrom = null; });

/** Bold, italic and the other marks taken off the selected text, which keeps its styles. */
function clearDirect() {
  readSelection();
  edit(() => {
    for (const mark of MARKS) applyFormat(model, editor.selection, mark, false);
    for (const id of blocksInRange(model, editor.selection)) model.setPara(id, { lineHeight: null, spaceBefore: null, spaceAfter: null, indent: null, firstLine: null });
    return editor.selection;
  });
}

/** The marks where the cursor is, given to the text chosen next with the mouse. */
function cloneFormatting() {
  readSelection();
  const marks = Object.fromEntries(MARKS.map((mark) => [mark, editor.markIsOn(mark)]));
  toast('Choose the text to give these marks');
  const apply = () => {
    surface.removeEventListener('mouseup', apply);
    setTimeout(() => {
      readSelection();
      edit(() => {
        for (const [mark, on] of Object.entries(marks)) applyFormat(model, editor.selection, mark, on);
        return editor.selection;
      });
    }, 0);
  };
  setTimeout(() => surface.addEventListener('mouseup', apply), 0);
}

// The properties sidebar: the paragraph and the text where the cursor is, changed without a dialog.

const deckEsc = (t) => escapeHtml(String(t ?? ''));

/** Tools › Accessibility Check: a fix offered for an issue, the dialog or change that mends it. */
async function fixAccessibility(issue) {
  const { at } = issue;
  if (issue.fix === 'alt') {
    if (at.drawing) { goToPart(at); await drawing.commands.act.description(); return; }
    await drawing.altText(model.block(at.block));
    return;
  }
  if (issue.fix === 'heading') {
    const index = model.blocks.findIndex((b) => b.id === at.block);
    const before = model.blocks.slice(0, index).reverse().find((b) => b.kind === 'heading');
    const level = Math.min(4, before ? (before.level ?? 1) + 1 : 1);
    goToPart(at);
    applyStyle(`h${level}`);
    return;
  }
  if (issue.fix === 'link') { goToPart({ ...at, offset: at.offset + 1 }); await long.editLink(); }
}

const a11y = accessibilityTools({
  model: () => model, esc: deckEsc, goTo: (at) => goToPart(at), fix: fixAccessibility, toast,
  showDeck: (id) => { el('properties').classList.remove('hidden'); properties.show(id); },
  deckOn: (id) => !el('properties').classList.contains('hidden') && el('properties').querySelector(`[data-deck="${id}"]`)?.getAttribute('aria-selected') === 'true',
  refreshDeck: () => properties?.refresh(), settings: () => settings, saveSettings: () => saveSettings(), statusChanged: () => statusbar?.refresh(),
});

/** A part the Navigator or the Accessibility Check lists, gone to: the cursor put at it, or the drawing chosen. */
function goToPart(at) {
  if (!at) return;
  if (at.drawing) {
    sheet.querySelector(`.text-drawing[data-id="${CSS.escape(at.drawing)}"]`)?.scrollIntoView({ block: 'center' });
    drawing.layer.select([at.drawing]);
    return;
  }
  const { block, item = null, offset = 0 } = at;
  if (!model.block(block)) return;
  editor.selection = collapsed(point(block, offset, item));
  toDom(surface, editor.selection);
  surface.querySelector(`[data-block="${CSS.escape(block)}"], [data-block-container="${CSS.escape(block)}"]`)?.scrollIntoView({ block: 'center' });
  surface.focus({ preventScroll: true });
}
/** The sidebar's decks beside Properties: Styles to apply, the Navigator's headings, the Gallery's shapes. */
const paperDecks = [
  { id: 'styles', label: 'Styles', html: () => `<ul class="deck-list">${paragraphStyles(model).map((st) => `<li><button type="button" data-deck-style="${deckEsc(st.key)}">${deckEsc(st.label)}</button></li>`).join('')}</ul>`,
    click: (event) => { const b = event.target.closest('[data-deck-style]'); if (b) { applyStyle(b.dataset.deckStyle); surface.focus(); } } },
  { id: 'navigator', label: 'Navigator', html: () => navigatorHtml(model, deckEsc), click: (event) => { navigatorToggle(event); goToPart(targetOf(event.target.closest('[data-nav-block], [data-nav-drawing]'))); } },
  { id: 'accessibility', label: 'Accessibility', html: () => a11y.html(), click: (event) => a11y.click(event) },
  { id: 'gallery', label: 'Gallery', html: () => galleryHtml(), click: (event) => { const type = galleryChoice(event); if (type) { drawing.commands.act.shape(type); toast('Drag on the page to draw it'); } } },
];
properties = createProperties(el('properties'), () => {
  const block = editor.selection ? model.block(editor.selection.anchor.blockId) : null;
  if (!block) return [];
  const styles = paragraphStyles(model).map((st) => [st.key, st.label]);
  return [
    { title: 'Paragraph', fields: [
      { label: 'Style', kind: 'select', value: block.style ?? 'body', options: styles, apply: (v) => applyStyle(v) },
      { label: 'Alignment', kind: 'buttons', value: block.align ?? 'left', options: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['justify', 'Justify']], apply: (v) => applyAlign(v) },
    ] },
    { title: 'Spacing', fields: [
      { label: 'Line spacing', kind: 'buttons', value: String(Math.round((withPara(model.styles[block.style] ?? {}, block.para).lineHeight ?? 1.5) / SINGLE * 100) / 100),
        options: [['1', '1'], ['1.15', '1.15'], ['1.5', '1.5'], ['2', '2']], apply: (v) => paraCommands.lineSpacing(Number(v)) },
      ...[['spaceBefore', 'Above, pt'], ['spaceAfter', 'Below, pt'], ['indent', 'Indent, pt']].map(([field, label]) => ({
        label, kind: 'number', row: 'spacing', min: 0, max: field === 'indent' ? 400 : 200, step: 1,
        value: Math.round((withPara(model.styles[block.style] ?? {}, block.para)[field] ?? 0) * 10) / 10,
        apply: (v) => applyPara(() => ({ [field]: v })),
      })),
    ] },
    { title: 'Text', fields: ['bold', 'italic', 'underline', 'strike'].map((mark) => ({
      label: { bold: 'Bold', italic: 'Italic', underline: 'Underline', strike: 'Strikethrough' }[mark], kind: 'checkbox', row: 'marks',
      value: editor.markIsOn(mark), apply: () => handlers.toggleMark(mark),
    })) },
  ];
}, { decks: paperDecks });

/** The styles of another document or template, read without opening it. */
async function stylesOf(path) {
  const format = baseFormat(formatOf(path));
  if (format === 'grt') {
    const { parts } = await readDocument(path, null);
    return JSON.parse(parts['content/main.json'] ?? '{}');
  }
  if (format === 'fodt') return readOdt(await readText(path)).document;
  if (format !== 'odt' && format !== 'docx') throw new Error(`Styles are read from documents and templates, not .${format} files`);
  const opened = await withPassword(baseName(path), (password) => readPackage(path, { password }));
  if (!opened) return null;
  return (format === 'odt' ? readOdt(opened.value) : readDocx(opened.value)).document;
}

/** Writes a copy of a document's JSON in a format, without touching the open document. */
async function writeCopyAs(json, format, path) {
  if (format === 'pdf') return exportPdf({ setup: {}, build: () => printablePages(new PaperModel(json), images), path });
  if (format === 'grt') {
    const parts = documentParts();
    parts['content/main.json'] = `${JSON.stringify(json, null, 2)}\n`;
    return writeDocument(path, parts, null);
  }
  const { entries } = format === 'odt' ? writeOdt(json, imageBytes) : writeDocx(json, imageBytes);
  return writePackage(path, entries, {});
}

// Mail merge

/** The table last chosen for mail merge, so its columns can be offered as fields. */
let mergeSource = null;

async function chooseMergeSource() {
  const path = await pickToOpen(SOURCE_FILTERS, 'Where the records are');
  if (!path) return null;
  const source = await readSource(path, { readBytes: readFileBytes, readText });
  const tables = source.tables.filter((t) => t.columns.length);
  if (tables.length === 0) throw new Error('That file has no table with named columns');
  let table = tables[0];
  if (tables.length > 1) {
    const confirmed = await showPanel('Mail merge', `<div class="form-grid"><label for="mm-table">${source.kind === 'sheet' ? 'Sheet' : 'Table'}</label>
      <select id="mm-table" data-field="table">${tables.map((t, i) => `<option value="${i}">${escapeHtml(t.name)}</option>`).join('')}</select></div>`, 'Use it');
    if (!confirmed) return null;
    table = tables[Number(readFields().table) || 0];
  }
  mergeSource = { name: baseName(path), table };
  return mergeSource;
}

/** Insert, Field, Mail Merge Field: a column of the chosen table, or a name typed for one to come. */
async function insertMergeField() {
  readSelection();
  const columns = mergeSource?.table.columns ?? [];
  const confirmed = await showPanel('Mail merge field', `
    <div class="form-grid"><label for="mm-name">Column</label><input id="mm-name" data-field="name" list="mm-columns" maxlength="100" />
    <datalist id="mm-columns">${columns.map((c) => `<option value="${escapeHtml(c)}">`).join('')}</datalist></div>
    <p class="fp-note">${mergeSource ? `Columns of ${escapeHtml(mergeSource.table.name)} in ${escapeHtml(mergeSource.name)}.` : 'Tools, Mail Merge chooses the records; a name typed here is matched to a column of the same name.'}</p>`, 'Insert');
  if (!confirmed) return;
  const name = String(readFields().name ?? '').trim();
  if (!name) return;
  edit(() => insertObject(model, editor.selection, { type: 'merge', name, ...(mergeSource ? { database: mergeSource.name, table: mergeSource.table.name } : {}) }));
}

/** Every mail merge field of the document, wherever it stands. */
function mergeObjects() {
  const out = [];
  for (const block of model.blocks) for (const { runs } of runListsOf(block)) for (const run of runs) if (run.object?.type === 'merge') out.push(run.object);
  return out;
}

/** Edit › Exchange Database: the mail merge fields made to name another file and table; the records are read again at the next merge. */
async function exchangeDatabase() {
  const fields = mergeObjects();
  if (!fields.length) return toast('This document has no mail merge fields');
  const inUse = [...new Set(fields.map((f) => `${f.database ?? 'No file named'} › ${f.table ?? 'Data'}`))];
  const choice = await showChoice('Exchange Databases', `
    <p>Databases in use</p><ul>${inUse.map((u) => `<li>${escapeHtml(u)}</li>`).join('')}</ul>
    <p class="fp-note">Choose the file whose records the fields are to take from now on: a spreadsheet, a table or a GRT Tables file. Its columns are matched to the fields by name.</p>`, [
    { id: 'cancel', label: 'Cancel' }, { id: 'browse', label: 'Browse…', primary: true },
  ]);
  if (choice !== 'browse') return;
  const source = await chooseMergeSource();
  if (!source) return;
  const known = new Set(source.table.columns.map((c) => c.trim().toLowerCase()));
  edit(() => {
    for (const f of mergeObjects()) { f.database = source.name; f.table = source.table.name; }
    return editor.selection;
  });
  const missing = [...new Set(fields.map((f) => f.name))].filter((n) => !known.has(n.trim().toLowerCase()));
  toast(missing.length ? `Fields now take ${source.table.name} in ${source.name}; it has no column for ${missing.join(', ')}` : `Fields now take ${source.table.name} in ${source.name}`);
}

/** Tools, Mail Merge: one copy of the document a record, into one PDF or to the printer; nothing is left on disk between. */
async function mailMerge() {
  const fields = mergeFields(model.toJSON());
  if (fields.length === 0) return toast('Put mail merge fields in the document first: Insert, Field, Mail Merge Field');
  const source = await chooseMergeSource();
  if (!source) return;
  const { table } = source;
  const known = new Set(table.columns.map((c) => c.trim().toLowerCase()));
  const missing = fields.filter((f) => !known.has(f.trim().toLowerCase()));
  const rows = table.rows.filter((row) => row.some((v) => v !== null && v !== ''));
  const confirmed = await showPanel('Mail merge', `
    <p>${rows.length} record(s) in ${escapeHtml(table.name)}, one copy of the document each.</p>
    ${missing.length ? `<p class="fp-note">No column for ${missing.map(escapeHtml).join(', ')}: those fields stay empty.</p>` : ''}
    <div class="form-grid"><label for="mm-to">Output</label><select id="mm-to" data-field="to"><option value="pdf">One PDF</option><option value="print">The printer</option></select></div>`, 'Merge');
  if (!confirmed) return;
  if (rows.length === 0) return toast('There are no records to merge');
  const base = model.toJSON();
  const build = async () => {
    let size = null;
    const pages = [];
    for (const row of rows) {
      const printed = await printablePages(new PaperModel(mergeRecord(base, table.columns, row)), images);
      size ??= printed;
      pages.push(...printed.pages);
    }
    return { width: size.width, height: size.height, pages };
  };
  if (readFields().to === 'print') {
    await printPreview({ title: 'Mail merge', setup: {}, build, pdfTo: pickPdfPath });
    return;
  }
  const path = await pickToSave(withExtension(model.path ? model.path.replace(/(\.[^./\\]+)?$/, '-merged') : 'merged', 'pdf'), FILTERS.pdf, 'Write the merged PDF to');
  if (!path) return;
  const pages = await exportPdf({ setup: {}, build, path });
  toast(`Merged ${rows.length} record(s) into ${pages} page(s) of ${baseName(path)}`);
}

/** File, Inspect Document: what the document carries, and a clean copy without what is ticked. */
async function inspectDocument() {
  const out = await inspect(textFindings(model.toJSON()), { toast });
  if (!out) return;
  const confirmed = await showPanel('Clean copy', `
    <div class="form-grid"><label for="ic-format">Format</label>
    <select id="ic-format" data-field="format"><option value="odt">OpenDocument text (.odt)</option><option value="docx">Word (.docx)</option><option value="pdf">PDF</option><option value="grt">GRT document (.grt)</option></select></div>`, 'Choose file');
  if (!confirmed) return;
  const { format } = readFields();
  const base = model.path ? model.path.replace(/(\.[^./\\]+)?$/, '-clean') : 'clean';
  const path = await pickToSave(withExtension(base, format), FILTERS[format], 'Write the clean copy to');
  if (!path) return;
  await writeCopyAs(cleanTextCopy(model.toJSON(), out), format, path);
  toast(`Wrote the clean copy as ${baseName(path)}`);
}

/** Tools, Redact: the chosen text is marked to be covered in a redacted copy. */
function redactSelection() {
  readSelection();
  if (!editor.selection || isCollapsed(editor.selection)) return toast('Select the text to cover first');
  edit(() => toggleRedact(model, editor.selection));
}

/** Tools, Auto-Redact: a local finder marks what the person chooses to look for. */
async function autoRedactDialog() {
  const checks = Object.entries(SENSITIVE_KINDS).map(([key, label]) => `<div class="setting"><span class="label">${escapeHtml(label)}</span><input type="checkbox" data-field="k-${key}" checked /></div>`).join('');
  const confirmed = await showPanel('Auto-Redact', `${checks}
    <div class="form-grid"><label for="ar-words">Words of your own, one a line</label><textarea id="ar-words" data-field="words" rows="3"></textarea></div>
    <p class="fp-note">The finder runs here, on this computer. Tax codes, IBANs and card numbers are checked by their control characters. Look at what it marked before sharing.</p>`, 'Mark');
  if (!confirmed) return;
  const f = readFields();
  const kinds = Object.keys(SENSITIVE_KINDS).filter((key) => f[`k-${key}`]);
  const words = String(f.words ?? '').split('\n').map((w) => w.trim()).filter(Boolean).slice(0, 200);
  const extra = words.length ? [searchPattern(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), { regex: true })] : [];
  let count = 0;
  edit(() => {
    count = autoRedact(model, kinds, extra);
    return editor.selection;
  });
  toast(count ? `${count} stretch(es) marked; File, Export as, Redacted Export makes the copy to share` : 'Nothing found to cover');
}

/** File, Export as, Redacted Export: a copy where the covered text is gone, with tracked deletions and comments. */
async function redactedExport() {
  const count = redactedCount(model);
  const json = model.toJSON();
  const outside = outsideTexts(json);
  if (count === 0 && outside.length === 0) return toast('Nothing is marked to be covered: use Tools, Redact or Auto-Redact first');
  const confirmed = await showPanel('Redacted export', `
    <div class="form-grid"><label for="rx-format">Format</label>
    <select id="rx-format" data-field="format"><option value="pdf">PDF</option><option value="odt">OpenDocument text (.odt)</option><option value="docx">Word (.docx)</option></select></div>
    <p class="fp-note">${count} covered stretch(es) become black blocks of the same length every time. Text taken out by recorded changes, and comments, are left out of the copy. This document is not changed.</p>
    ${outside.length ? `<fieldset><legend>Cover these too, which are not in the text</legend>${outside.map((o, i) => `<label class="inline"><input type="checkbox" data-field="out-${i}"${o.sensitive ? ' checked' : ''}> ${escapeHtml(o.where)}: ${escapeHtml(o.text.length > 80 ? `${o.text.slice(0, 80)}…` : o.text)}</label>`).join('')}</fieldset>
    <p class="fp-note">Words covered in the text are covered here in any case. Pictures are not read: look at them before sharing.</p>` : ''}`, 'Choose file');
  if (!confirmed) return;
  const fields = readFields();
  const { format } = fields;
  const also = outside.filter((_, i) => fields[`out-${i}`]);
  if (count === 0 && also.length === 0) return toast('Nothing was chosen to be covered');
  const base = model.path ? model.path.replace(/(\.[^./\\]+)?$/, '-redacted') : 'redacted';
  const path = await pickToSave(withExtension(base, format), FILTERS[format], 'Export the redacted copy to');
  if (!path) return;
  const copy = redactedCopy(json, also);
  if (format === 'pdf') {
    const pages = await exportPdf({ setup: {}, build: () => printablePages(new PaperModel(copy), images), path });
    toast(`Exported the redacted copy, ${pages} page(s), as ${baseName(path)}`);
    return;
  }
  const { entries } = format === 'odt' ? writeOdt(copy, imageBytes) : writeDocx(copy, imageBytes);
  await writePackage(path, entries, {});
  toast(`Exported the redacted copy as ${baseName(path)}`);
}

/**
 * Compare Document: this document is the newer version, the one chosen the older; what changed shows as recorded changes.
 * Merge Document: the one chosen is a newer copy; its differences come in as changes to accept or reject.
 */
async function compareDocument(mode) {
  const path = await pickToOpen([{ name: 'Documents', extensions: ['grt', 'odt', 'fodt', 'docx'] }], mode === 'compare' ? 'Compare with an older version' : 'Merge a newer copy');
  if (!path) return;
  const other = await stylesOf(path);
  if (other) compareWith(other, mode);
}

/** Shows how another copy differs from this one, as recorded changes to review. */
function compareWith(other, mode) {
  let counts;
  let dropped = 0;
  edit(() => {
    counts = compareInto(model, other, mode);
    // Pictures only the other copy had are not in this one's files, so they cannot come across.
    const before = model.blocks.length;
    model.blocks = model.blocks.filter((block) => block.kind !== 'image' || images.has(block.resource));
    dropped = before - model.blocks.length;
    if (model.blocks.length === 0) model.blocks.push(makeBlock('paragraph'));
    return collapsed(point(model.blocks[0].id, 0));
  }, { read: false });
  measurer.invalidate();
  const changes = listChanges(model).length;
  const parts = [changes ? `${changes} change(s) to review in Edit, Track Changes` : 'No differences in the text'];
  if (counts.untouched) parts.push(`${counts.untouched} table(s), list(s) or object(s) that differ ${mode === 'merge' ? 'kept in both versions, to choose between' : 'kept as they are'}`);
  if (dropped) parts.push(`${dropped} picture(s) only the other copy had left out`);
  toast(parts.join('; '));
}

/** Takes the paragraph and character styles of another document or template, as LibreOffice's Load Styles does. */
async function loadStyles() {
  const path = await pickToOpen([{ name: 'Documents and templates', extensions: ['grt', 'odt', 'fodt', 'ott', 'docx', 'dotx', 'dotm'] }], 'Load styles from');
  if (!path) return;
  let source;
  try {
    source = await stylesOf(path);
  } catch (error) {
    toast(`Cannot read the styles: ${error.message ?? error}`, true);
    return;
  }
  if (!source) return;
  const confirmed = await showPanel('Load styles', `
    <p>From <strong>${escapeHtml(baseName(path))}</strong>:</p>
    <label class="inline"><input type="checkbox" data-field="paragraph" checked> Paragraph styles</label>
    <label class="inline"><input type="checkbox" data-field="character" checked> Character styles</label>
    <label class="inline"><input type="checkbox" data-field="overwrite" checked> Replace styles of the same name</label>`, 'Load');
  if (!confirmed) return;
  const { paragraph, character, overwrite } = readFields();
  let count = 0;
  edit(() => {
    const take = (from, into) => {
      for (const [key, style] of Object.entries(from ?? {}).slice(0, 500)) {
        if (!overwrite && into[key]) continue;
        into[key] = normaliseStyle({ ...(into[key] ?? {}), ...style });
        count += 1;
      }
    };
    if (paragraph) take(source.styles, model.styles);
    if (character) {
      model.charStyles ??= {};
      take(source.charStyles, model.charStyles);
    }
    model.dirty = true;
    return editor.selection;
  });
  measurer.invalidate();
  toast(`${count} style(s) loaded`);
}

/** The formula at the cursor written on its own, as LibreOffice Math's .odf or as MathML. */
async function exportFormula() {
  readSelection();
  const at = editor.selection?.focus;
  const runs = at ? model.runsOf(at.blockId, at.itemIndex) : [];
  let offset = 0;
  let object = null;
  for (const run of runs) {
    if (run.object?.type === 'math' && (offset === at.offset || offset + 1 === at.offset)) object = run.object;
    offset += run.text.length;
  }
  if (!object) {
    toast('Put the cursor beside a formula first');
    return;
  }
  const path = await pickToSave('formula.odf', [{ name: 'LibreOffice Math formula', extensions: ['odf'] }, { name: 'MathML', extensions: ['mml'] }, { name: 'MathType 3', extensions: ['xxx'] }], 'Export formula');
  if (!path) return;
  if (/\.mml$/i.test(path)) await writeText(path, `<?xml version="1.0" encoding="UTF-8"?>\n${mathmlWithTex(object)}\n`);
  else if (/\.(xxx|mtef|eqn)$/i.test(path)) {
    const { bytes, losses } = writeMathType(mathmlWithTex(object));
    await writeBytes(path, bytes);
    const lost = losses.lines().filter((l) => !/^Fonts, sizes/.test(l));
    toast(lost.length ? `Exported ${baseName(path)}, without: ${lost.join('; ')}` : `Exported ${baseName(path)}`);
    return;
  } else await writePackage(withExtension(path, 'odf'), formulaPackage(object));
  toast(`Exported ${baseName(path)}`);
}

/** Cells chosen by a menu: the one the cursor is in, its row, its column or the whole table. */
function chooseCells(name) {
  readSelection();
  const at = tableAt(model, editor.selection);
  if (!at) return null;
  const last = at.block.rows.length - 1;
  const [r0, c0, r1, c1] = { selectCell: [at.row, at.col, at.row, at.col], selectRow: [at.row, 0, at.row, at.cols - 1], selectColumn: [0, at.col, last, at.col], selectTable: [0, 0, last, at.cols - 1] }[name];
  cellRange = { blockId: at.block.id, from: r0 * at.cols + c0, to: r1 * at.cols + c1 };
  editor.selection = { anchor: point(at.block.id, 0, cellRange.from), focus: point(at.block.id, 0, cellRange.to) };
  paintCellRange();
  return null;
}

async function sortTableRows() {
  readSelection();
  const at = tableAt(model, editor.selection);
  if (!at) return;
  const header = at.block.rows[0];
  const names = header.cells.map((cell, i) => (header.header ? (cell.runs ?? []).map((r) => r.text).join('') : '') || `Column ${i + 1}`);
  const confirmed = await showPanel('Sort rows', `
    <label>By<select data-field="column">${names.map((n, i) => `<option value="${i}"${i === at.col ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}</select></label>
    <label class="inline"><input type="checkbox" data-field="descending"> Highest first</label>
    <p class="hint">Heading rows stay at the top. Numbers are sorted as numbers.</p>`, 'Sort');
  if (!confirmed) return;
  const f = readFields();
  edit(() => sortRows(model, editor.selection, { column: Number(f.column), descending: f.descending }));
  measurer.invalidate();
}

async function askColumnWidth() {
  readSelection();
  const at = tableAt(model, editor.selection);
  if (!at) return;
  const total = at.block.widths.reduce((a, b) => a + b, 0);
  const share = Math.round((at.block.widths[at.col] / total) * 100);
  const confirmed = await showPanel('Column width', `<label>Share of the table's width, in per cent<input type="number" data-field="share" min="2" max="98" value="${share}"></label>`, 'Apply');
  if (!confirmed) return;
  const wanted = Number(readFields().share) / 100;
  if (!(wanted > 0 && wanted < 1)) return;
  // The others keep their proportions in what is left.
  const rest = total - at.block.widths[at.col];
  edit(() => setColumnWidth(model, editor.selection, (wanted * rest) / (1 - wanted)));
  measurer.invalidate();
}

/** The selected paragraphs, or the text to its next table, made into a table, cells cut at the separator chosen. */
async function convertTextToTable() {
  readSelection();
  const blocks = blocksInRange(model, editor.selection).map((id) => model.block(id)).filter((b) => b && (b.kind === 'paragraph' || b.kind === 'heading'));
  if (!blocks.length) return;
  const confirmed = await showPanel('Text to table', `
    <label>Cells are cut at<select data-field="separator"><option value="tab">Tabs</option><option value=";">Semicolons</option><option value=",">Commas</option></select></label>
    <p class="hint">${blocks.length} paragraph(s) become as many rows.</p>`, 'Convert');
  if (!confirmed) return;
  const value = readFields().separator;
  edit(() => textToTable(model, blocks, value === 'tab' ? '\t' : value) ?? editor.selection);
  measurer.invalidate();
}

/** Fields that show a page, a date or a time become the text they show now. */
function fieldsToText() {
  readSelection();
  const ids = new Set(blocksInRange(model, editor.selection));
  const context = documentFields(model).context;
  edit(() => {
    for (const block of model.blocks) {
      if (!ids.has(block.id)) continue;
      // Page numbers and chapters are known only to the layout, so they are read off the page.
      const shown = [...(surface.querySelector(`[data-block="${block.id}"]`)?.querySelectorAll('[class^="field-"]:not(.field-value)') ?? [])].map((e) => e.textContent);
      for (const { runs } of runListsOf(block)) {
        for (const run of runs) {
          if (run.object?.type !== 'field') continue;
          const text = fieldText(run.object, context) ?? shown.shift() ?? '';
          delete run.object;
          run.text = text;
        }
      }
    }
    model.dirty = true;
    return editor.selection;
  });
}

/** The selected paragraphs in alphabetical order. */
async function sortParagraphs() {
  readSelection();
  const ids = blocksInRange(model, editor.selection);
  const blocks = ids.map((id) => model.block(id)).filter((b) => b?.kind === 'paragraph');
  if (blocks.length < 2) return;
  const confirmed = await showPanel('Sort paragraphs', '<label class="inline"><input type="checkbox" data-field="descending"> From Z to A</label>', 'Sort');
  if (!confirmed) return;
  const descending = readFields().descending;
  edit(() => {
    const text = (b) => (b.runs ?? []).map((r) => r.text).join('');
    const sorted = [...blocks].sort((a, b) => text(a).localeCompare(text(b), undefined, { numeric: true, sensitivity: 'base' }) * (descending ? -1 : 1));
    const positions = blocks.map((b) => model.indexOf(b.id)).sort((a, b) => a - b);
    positions.forEach((at, i) => { model.blocks[at] = sorted[i]; });
    model.dirty = true;
    return editor.selection;
  });
}

function tableCommand(name) {
  // A range of cells chosen with Shift+click or a drag stands, the text selection inside one cell does not.
  const chosen = !!cellRange;
  if (chosen) editor.selection = { anchor: point(cellRange.blockId, 0, cellRange.from), focus: point(cellRange.blockId, 0, cellRange.to) };
  else readSelection();
  cellRange = null;
  paintCellRange();
  const run = {
    rowAbove: () => insertRow(model, editor.selection, false),
    rowBelow: () => insertRow(model, editor.selection, true),
    colBefore: () => insertColumn(model, editor.selection, false),
    colAfter: () => insertColumn(model, editor.selection, true),
    deleteRows: () => deleteRows(model, editor.selection),
    deleteColumns: () => deleteColumns(model, editor.selection),
    deleteTable: () => deleteTable(model, editor.selection),
    merge: () => mergeCells(model, editor.selection),
    split: () => splitCell(model, editor.selection),
    splitTable: () => splitTable(model, editor.selection),
    mergeTables: () => mergeTables(model, editor.selection),
    widthsEven: () => setColumnWidths(model, editor.selection, 'even'),
    widthsOptimal: () => setColumnWidths(model, editor.selection, 'optimal'),
    widthsMinimal: () => setColumnWidths(model, editor.selection, 'minimal'),
    toText: () => tableToText(model, editor.selection, '\t'),
    header: () => {
      const at = tableAt(model, editor.selection);
      return setHeaderRows(model, editor.selection, !at?.block.rows[at.top]?.header);
    },
    protect: () => setCells(model, editor.selection, { protect: true }),
    unprotect: () => setCells(model, editor.selection, { protect: null }),
  }[name];
  if (name === 'properties') return guard('Table', tableProperties);
  if (name === 'numberFormat') return guard('Number Format', numberFormatDialog);
  if (name === 'formula') return guard('Edit Formula', formulaDialog);
  if (name === 'autoFormat') return guard('AutoFormat Styles', autoFormatDialog);
  if (['selectCell', 'selectRow', 'selectColumn', 'selectTable'].includes(name)) return chooseCells(name);
  if (name === 'sort') return guard('Sort', sortTableRows);
  if (name === 'columnWidth') return guard('Table', askColumnWidth);
  if (run && tableAt(model, editor.selection)) edit(run, { read: !chosen });
  measurer.invalidate();
  return null;
}

/** The cells chosen in a table, row by row. */
function chosenCells(at) {
  const out = [];
  for (let r = at.top; r <= at.bottom; r += 1) for (let c = at.left; c <= at.right; c += 1) if (!at.block.rows[r].cells[c].covered) out.push(at.block.rows[r].cells[c]);
  return out;
}

/** Table › Number Format: how the numbers of the chosen cells are shown; a cell already holding a number shows it so at once. */
async function numberFormatDialog() {
  const chosen = editor.selection;
  const at = tableAt(model, chosen);
  if (!at) return;
  const first = at.block.rows[at.row].cells[at.col];
  const f = first.format ?? { kind: 'general' };
  const sample = Number.isFinite(first.value) ? first.value : parseCellNumber(runsText(first.runs)) ?? -1234.5;
  const confirmed = await showPanel('Number Format', `<div class="form-grid">
    <label class="field"><span>Category</span><select data-field="kind">${CELL_FORMATS.map((k) => `<option value="${k}"${k === f.kind ? ' selected' : ''}>${FORMAT_LABELS[k]}</option>`).join('')}</select></label>
    <label class="field"><span>Decimal places</span><input type="number" data-field="decimals" min="0" max="10" value="${f.decimals ?? 2}"></label>
    <label class="check"><input type="checkbox" data-field="thousands"${f.thousands ? ' checked' : ''}> Thousands separator</label>
    <label class="check"><input type="checkbox" data-field="negativeRed"${f.negativeRed ? ' checked' : ''}> Negative numbers red</label>
    <label class="field"><span>Currency symbol</span><input type="text" data-field="symbol" maxlength="5" value="${escapeHtml(f.symbol ?? '€')}"></label></div>
    <p class="hint">Preview: <output class="nf-preview">${escapeHtml(formatCellNumber(sample, cleanCellFormat(f)))}</output></p>`, 'OK');
  if (!confirmed) return;
  const v = readFields();
  const format = cleanCellFormat({ kind: v.kind, decimals: v.decimals, thousands: v.thousands, negativeRed: v.negativeRed, symbol: v.symbol });
  edit(() => {
    for (const cell of chosenCells(tableAt(model, chosen))) {
      if (format) cell.format = format; else delete cell.format;
      const value = cell.formula ? cell.value : parseCellNumber(runsText(cell.runs)) ?? cell.value;
      if (!Number.isFinite(value) || format?.kind === 'text') continue;
      const look = { ...(cell.runs[0] ?? {}) };
      delete look.text; delete look.object;
      cell.value = value;
      cell.runs = [{ ...look, text: formatCellNumber(value, format) }];
      if (cell.formula) cell.shown = cell.runs[0].text;
    }
    model.dirty = true;
    return chosen;
  }, { read: false });
}

/** Table › Edit Formula: the chosen cell worked out from a formula of Writer's, `sum <A1:A3>` and the like. */
async function formulaDialog() {
  const chosen = editor.selection;
  const at = tableAt(model, chosen);
  if (!at) return;
  const cell = at.block.rows[at.row].cells[at.col];
  const above = at.row > 0 ? `sum <${cellName(0, at.col)}:${cellName(at.row - 1, at.col)}>` : `sum <${cellName(at.row, 0)}:${cellName(at.row, Math.max(0, at.col - 1))}>`;
  const confirmed = await showPanel('Edit Formula', `<div class="form-grid">
    <label class="field"><span>Cell ${escapeHtml(cellName(at.row, at.col))}</span><input type="text" data-field="formula" maxlength="1000" spellcheck="false" value="=${escapeHtml(cell.formula ?? above)}"></label></div>
    <p class="hint">Cells are named in angle brackets, &lt;A1&gt; or &lt;A1:B3&gt;, and &lt;Table2.A1&gt; in another table. Functions: sum, mean, min, max, product, count, round, abs, sqrt; operators + - * / ^ % and comparisons. An empty formula leaves the cell's text.</p>`, 'Apply');
  if (!confirmed) return;
  const text = String(readFields().formula ?? '').trim().replace(/^=/, '').trim();
  edit(() => {
    const target = tableAt(model, chosen).block.rows[at.row].cells[at.col];
    if (text) { target.formula = text; delete target.shown; } else { delete target.formula; delete target.shown; }
    recalculate(model.blocks);
    model.dirty = true;
    return chosen;
  }, { read: false });
}

/** Table › AutoFormat Styles: Writer's table styles, laid over the table's cells. */
const AUTO_FORMATS = {
  'Default Table Style': { borders: 'all', header: '#dddddd', bold: true },
  Academic: { borders: 'rows', header: null, bold: true, italicFirst: true },
  'Box List Blue': { borders: 'all', header: '#729fcf', body: '#dee6ef', bold: true, headerInk: '#ffffff' },
  'Box List Green': { borders: 'all', header: '#77bc65', body: '#dde8cb', bold: true, headerInk: '#ffffff' },
  'Box List Red': { borders: 'all', header: '#ff4000', body: '#ffd7d7', bold: true, headerInk: '#ffffff' },
  'Box List Yellow': { borders: 'all', header: '#ffbf00', body: '#ffffd7', bold: true },
  Elegant: { borders: 'rows', header: '#333333', bold: true, headerInk: '#ffffff' },
  Financial: { borders: 'rows', header: '#e6e6e6', bold: true, numbersRight: true },
  'Simple Grid Columns': { borders: 'all', header: null, bold: true, stripeColumns: '#eeeeee' },
  'Simple Grid Rows': { borders: 'all', header: null, bold: true, stripeRows: '#eeeeee' },
  'Simple List Shaded': { borders: 'none', header: '#cccccc', bold: true, stripeRows: '#eeeeee' },
};
async function autoFormatDialog() {
  const chosen = editor.selection;
  const at = tableAt(model, chosen);
  if (!at) return;
  const confirmed = await showPanel('AutoFormat Styles', `<div class="form-grid">
    <label class="field"><span>Format</span><select data-field="name" size="8">${Object.keys(AUTO_FORMATS).map((n, i) => `<option value="${escapeHtml(n)}"${i === 0 ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}</select></label></div>
    <fieldset><legend>Formatting</legend>
      <label class="check"><input type="checkbox" data-field="font" checked> Font</label>
      <label class="check"><input type="checkbox" data-field="pattern" checked> Pattern</label>
      <label class="check"><input type="checkbox" data-field="lines" checked> Borders</label>
      <label class="check"><input type="checkbox" data-field="alignment" checked> Alignment</label></fieldset>`, 'OK');
  if (!confirmed) return;
  const f = readFields();
  const look = AUTO_FORMATS[f.name];
  if (!look) return;
  edit(() => {
    const table = tableAt(model, chosen).block;
    if (f.lines) table.borders = look.borders;
    table.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
      if (cell.covered) return;
      const head = r === 0;
      if (f.pattern) {
        const bg = head ? look.header : look.stripeRows && r % 2 === 0 ? look.stripeRows : look.stripeColumns && c % 2 === 1 ? look.stripeColumns : look.body ?? null;
        if (bg) cell.bg = bg; else delete cell.bg;
      }
      if (f.font) {
        cell.runs = cell.runs.map((run) => {
          const out = { ...run };
          if (head && look.bold) out.bold = true; else delete out.bold;
          if (head && look.headerInk) out.color = look.headerInk; else if (out.color === look.headerInk) delete out.color;
          if (look.italicFirst && c === 0 && !head) out.italic = true;
          return out;
        });
      }
      if (f.alignment) {
        if (head) cell.align = 'center';
        else if (look.numbersRight || Number.isFinite(cell.value) || parseCellNumber(runsText(cell.runs)) !== null) cell.align = 'right';
      }
    }));
    if (look.header !== undefined) table.rows[0].header = true;
    model.dirty = true;
    return chosen;
  }, { read: false });
  toast(`Table formatted as ${f.name}`);
}

/** Table › Number Recognition: a number typed in a cell is taken as one when the cursor leaves the cell. */
function numberRecognition() {
  settings.numberRecognition = !settings.numberRecognition;
  saveSettings();
  toast(settings.numberRecognition ? 'Numbers typed in tables are recognised' : 'Numbers typed in tables stay text');
}
let lastCell = null;
/** When the cursor leaves a cell, Number Recognition reads the number typed in it. */
function leaveCell() {
  const at = editor.selection?.focus;
  const here = at && model.block(at.blockId)?.kind === 'table' ? `${at.blockId}|${at.itemIndex}` : null;
  if (here === lastCell) return;
  const left = lastCell;
  lastCell = here;
  if (!left || !settings.numberRecognition) return;
  const [blockId, index] = left.split('|');
  const block = model.block(blockId);
  const cell = block?.kind === 'table' ? block.rows.flatMap((r) => r.cells)[Number(index)] : null;
  if (!cell || cell.protect) return;
  const probe = structuredClone(cell);
  if (!recogniseCell(probe)) return;
  edit(() => { Object.assign(cell, probe); if (probe.value === undefined) delete cell.value; recalculate(model.blocks); return editor.selection; }, { read: false });
}

/** Tools › Protect Document › Protect Fields and Protect Bookmarks: edits may not take them away while on. */
function toggleProtection(kind) {
  edit(() => {
    const now = { ...(model.protection ?? {}) };
    if (now[kind]) delete now[kind]; else now[kind] = true;
    model.protection = Object.keys(now).length ? now : null;
    model.dirty = true;
    return editor.selection;
  }, { read: false });
  toast(`${kind === 'fields' ? 'Fields' : 'Bookmarks'} ${model.protection?.[kind] ? 'protected' : 'no longer protected'}`);
}

/** Text from here on in columns, until the next mark; one column goes back to the page's width. */
async function insertColumns() {
  const confirmed = await showPanel('Columns', `
    <div class="form-grid">
      <label for="c-n">Columns from here on</label>
      <select id="c-n" data-field="columns"><option value="1">One</option><option value="2" selected>Two</option><option value="3">Three</option><option value="4">Four</option></select>
      <label for="c-gap">Space between, mm</label><input id="c-gap" type="number" min="0" max="30" value="6" data-field="gap" />
    </div>`, 'Insert');
  if (!confirmed) return;
  const f = readFields();
  readSelection();
  edit(() => insertBlockAt(model, editor.selection, makeBlock('section', { columns: Number(f.columns), gap: Number(f.gap) || 6 })));
  measurer.invalidate();
  backToText();
}

// Menus and the command palette

// AutoCorrect and AutoText.

async function storeAutocorrect() {
  settings.autocorrect = autocorrect;
  settings.autoText = autoText;
  await saveSettings();
}

function toggleAutocorrect() {
  autocorrect = { ...autocorrect, options: { ...autocorrect.options, whileTyping: !autocorrect.options.whileTyping } };
  storeAutocorrect();
  toast(autocorrect.options.whileTyping ? 'AutoCorrect while typing is on' : 'AutoCorrect while typing is off');
}

async function editAutocorrect() {
  const next = await autocorrectOptions(autocorrect);
  if (!next) return;
  autocorrect = next;
  await storeAutocorrect();
}

/** AutoCorrect over the selected paragraphs or the whole document; with `track`, as changes to look over. */
function applyAutocorrect(track) {
  editor.readSelection();
  let result = { changed: 0, skipped: 0 };
  editor.edit(() => {
    result = applyToDocument(model, editor.selection, autocorrect, { track });
    return editor.selection;
  });
  toast(result.changed
    ? `${result.changed} paragraph(s) corrected${track ? ', as changes to accept or reject' : ''}${result.skipped ? `; ${result.skipped} with changes not yet settled were left` : ''}`
    : `Nothing to correct${result.skipped ? `; ${result.skipped} paragraph(s) with changes not yet settled were left` : ''}`);
}

/** Tools › Language: the language of the selection, its paragraphs, or all the text. */
async function chooseLanguage(scope) {
  const at = editor.selection;
  if (scope === 'selection' && (!at || isCollapsed(at))) {
    toast('Select the text first');
    return;
  }
  const here = at ? model.runsOf(at.anchor.blockId, at.anchor.itemIndex)?.find((r) => r.lang)?.lang ?? '' : '';
  const lang = await askLanguage(scope, here);
  if (lang === null) return;
  let done = false;
  editor.edit(() => {
    done = setLanguage(model, at, scope, lang);
    return at;
  }, { read: false });
  if (!done) toast('There is no text there to mark');
}

/** Each language's hyphenation patterns, read once. */
const hyphenationPatterns = new Map();

/** Tools › Language › Hyphenation: soft hyphens put into long words, or taken out, in the selection or all the text. */
async function hyphenation() {
  const at = editor.selection;
  const selected = at && !isCollapsed(at);
  const confirmed = await showPanel('Hyphenation', `
    <label>Do<select data-field="action">
      <option value="add">Mark where words may break</option>
      <option value="remove">Take the marks away</option>
    </select></label>
    <label>In<select data-field="scope">
      ${selected ? '<option value="selection">The selected paragraphs</option>' : ''}
      <option value="all">All the text</option>
    </select></label>
    <label>Words of at least<input type="number" data-field="minLength" min="4" max="30" value="6"> letters</label>
    <p class="hint">A soft hyphen shows only where a line breaks. Italian and English have patterns; other languages are left as they are.</p>`, 'OK');
  if (!confirmed) return;
  const { action, scope, minLength } = readFields();
  const blocks = scope === 'selection' && selected ? model.blocks.filter((b) => blocksInRange(model, at).includes(b.id)) : model.blocks;
  const fallback = spellingSettings().language;
  // The patterns of every language in the text, read before the change, which is made at once.
  const langs = new Set([fallback]);
  for (const block of blocks) for (const i of itemIndices(block)) for (const run of model.runsOf(block.id, i) ?? []) if (run.lang) langs.add(run.lang);
  for (const lang of langs) {
    const key = lang.split('-')[0];
    if (!hyphenationPatterns.has(key)) {
      const text = await invoke('hyphenation_patterns', { lang }).catch(() => null);
      hyphenationPatterns.set(key, text ? parsePatterns(text) : null);
    }
  }
  let result = { changed: 0, hyphens: 0, skipped: 0 };
  editor.edit(() => {
    result = hyphenateBlocks(model, blocks, (lang) => hyphenationPatterns.get(String(lang).split('-')[0]) ?? null, fallback, {
      minLength: Math.max(4, Math.min(30, Number(minLength) || 6)), remove: action === 'remove', applyEdits, normaliseRuns, itemIndices,
    });
    return editor.selection;
  }, { read: false });
  toast(result.hyphens
    ? `${result.hyphens} soft hyphen(s) ${action === 'remove' ? 'taken away' : 'put in'}${result.skipped ? `; ${result.skipped} paragraph(s) with changes not yet settled were left` : ''}`
    : 'Nothing to change');
}

/** Puts an AutoText entry over the selection, or over its short form just typed. */
function insertAutoText(entry, range = null) {
  if (range) toDom(surface, range);
  editor.handlers.paste({ text: entry.text });
}

async function autoTextEntries() {
  const kept = editor.selection;
  const result = await autoTextDialog({ entries: autoText, selectedText: selectedText(model, kept) });
  if (!result) return;
  if (result.insert) {
    if (kept) toDom(surface, kept);
    insertAutoText(result.insert);
    return;
  }
  autoText = result.entries;
  await storeAutocorrect();
  if (result.added === false) toast('That short form is taken already');
}

/** F3: the short form before the caret becomes its AutoText. */
function runAutoText() {
  editor.readSelection();
  const at = editor.selection;
  if (!at || !isCollapsed(at)) return;
  const before = runsText(model.runsOf(at.anchor.blockId, at.anchor.itemIndex)).slice(0, at.anchor.offset);
  const entry = autoTextBefore(before, autoText);
  if (!entry) {
    toast('No AutoText has the short form before the cursor');
    return;
  }
  const from = { ...at.anchor, offset: at.anchor.offset - entry.short.length };
  insertAutoText(entry, { anchor: from, focus: at.anchor });
}

function wordCount() {
  const c = model.counts();
  showPanel('Count', `
    <table class="fp-table"><tbody>
      <tr><th>Words</th><td>${c.words}</td></tr>
      <tr><th>Characters</th><td>${c.characters}</td></tr>
      <tr><th>Characters without spaces</th><td>${c.charactersNoSpaces}</td></tr>
      <tr><th>Paragraphs</th><td>${c.blocks}</td></tr>
      <tr><th>Pages</th><td>${pageCount}</td></tr>
    </tbody></table>`);
}

/** The formula editor's settings kept with Paper's, and Tools › Import Formula reading a .mml or .odf file. */
const formulaOptions = () => formulaEditorOptions({
  get: () => settings.formulaEditor, set: (prefs) => { settings.formulaEditor = prefs; saveSettings(); }, pickToOpen, readText, readBytes: readFileBytes,
  openPackage: async (path) => (await withPassword(baseName(path), (password) => readPackage(path, { password })))?.value ?? null,
});

const long = longDocument({
  formulaOptions,
  showChoice,
  sources: () => cleanSources(settings.bibliography),
  setSources: (list) => { settings.bibliography = cleanSources(list); saveSettings(); },
  model: () => model, editor, edit, showPanel, readFields, toast,
  done: () => {
    measurer.invalidate();
    backToText();
  },
});

const phoneticTool = phoneticGuide({ model: () => model, editor, toast });
const fieldTools = fieldsDialog({
  model: () => model, editor, edit, showPanel, readFields, toast,
  done: () => {
    measurer.invalidate();
    backToText();
  },
});

const charts = paperCharts({
  model: () => model, editor, edit, showPanel, showChoice, readFields, toast, pickToOpen, readText, baseName,
  done: () => {
    measurer.invalidate();
    backToText();
  },
});

const styleTools = paperStyles({
  model: () => model, editor, edit, showPanel, showChoice, readFields, applyStyle,
  done: () => {
    measurer.invalidate();
    backToText();
  },
});

// Formulas drawn as their source before the engine loaded are drawn again once it has.
whenMathReady(() => {
  editor.draw();
  measurer.invalidate();
});

/** Writer's list commands, on the items the selection covers. */
function listCommand(what, value, withSub) {
  if (what === 'step') {
    editor.selection = stepInLevel(model, editor.selection, value);
    editor.draw();
    surface.focus();
    return;
  }
  let missed = false;
  edit(() => {
    const before = editor.selection;
    const after = what === 'level' ? shiftLevel(model, before, value, { withSub })
      : what === 'move' ? moveItems(model, before, value, { withSub })
        : what === 'unnumbered' ? toggleUnnumbered(model, before)
          : what === 'restart' ? toggleRestart(model, before)
            : addToList(model, before);
    if (after === null) missed = true;
    return after ?? before;
  });
  if (missed) toast('There is no list just above to add this to');
  else if (!model.block(editor.selection?.anchor?.blockId) || model.block(editor.selection.anchor.blockId).kind !== 'list') toast('Put the caret in a list item first');
}

/** What the document holds, counted; GRT writes no author, dates or editing time, so there are none to show. */
function documentProperties() {
  const c = model.counts();
  const all = model.blocks.flatMap((block) => [...runListsOf(block)].flatMap(({ runs }) => runs));
  const rows = [
    ['Name', model.path ? baseName(model.path) : 'Untitled'],
    ['Location', model.path ? model.path.replace(/[/\\][^/\\]*$/, '') : 'Not saved yet'],
    ['Format', file.format.toUpperCase()],
    ['Pages', pageCount], ['Words', c.words], ['Characters', c.characters], ['Paragraphs', c.blocks],
    ['Tables', model.blocks.filter((b) => b.kind === 'table').length], ['Images', model.blocks.filter((b) => b.kind === 'image').length],
    ['Comments', all.filter((r) => r.object?.type === 'comment').length],
    ['Recorded changes', listChanges(model).length],
  ];
  showChoice('Properties', `<div class="form-grid">${rows.map(([k, v]) => `<span class="label">${escapeHtml(k)}</span><span>${escapeHtml(String(v))}</span>`).join('')}</div>
    <p class="hint">GRT writes no author, dates or editing time into the file.</p>`, [{ id: 'ok', label: 'Close', primary: true }]);
}

review = reviewTools({
  editor, model: () => model, edit, settings: () => settings, saveSettings: () => saveSettings(), toast,
  surface, scroll: el('scroll'), sheet: el('sheet'), refresh: () => refresh(),
});

const text = textTools({
  editor, model: () => model, edit, readSelection, refresh: () => refresh(), invalidate: () => {
    measurer.invalidate();
    // A new zoom shows on the status bar and the rulers, and the laid-out pages are drawn at it.
    refresh();
    if (layoutView && layoutView.mode() !== 'single') layoutView.rebuild();
  },
  settings: () => settings, saveSettings: () => saveSettings(), toast,
  // Adding and Block selection's parts, which the Formatting bar's font, size and colours reach too.
  parts: () => tools.chosenParts(),
});

/** The text's drawings: shapes, text boxes, frames and pictures anchored to it. */
const drawing = paperDrawing({
  surface, sheet, overlay: el('draw-overlay'), pageLayer: el('page-drawings'), model: () => model, editor, images: () => images, toast,
  grid: () => ({ step: settings.grid.step * MM, snap: settings.grid.snap }),
  helplines: () => settings.helplines !== false,
  changed: () => { measurer.invalidate(); repaginate.schedule(); refresh(); },
  refresh: () => refresh(),
  pickPicture: async () => {
    const path = await pickToOpen(FILTERS.image, 'Choose an image');
    if (!path) return null;
    return addPicture(stripMetadata(await readFileBytes(path)), path);
  },
  pictureBytes: (resource) => (imageBytes.has(resource) ? { bytes: imageBytes.get(resource), type: mediaTypeOf(resource) } : null),
  // A File Selection control keeps the name chosen; the file itself is not read.
  pickPath: () => pickToOpen([{ name: 'All files', extensions: ['*'] }], 'File Selection'),
  pickControlPicture: () => pickControlPicture(),
  // A button pressed does what its action says, through the Form menu's tools, made just after.
  press: (o) => guard('Push button', () => formTools.press(o)),
  pickMedia: async () => {
    const path = await pickToOpen([{ name: 'Sounds and films', extensions: Object.keys(SOUND_TYPES) }], 'Insert Audio or Video');
    return path ? { bytes: await readFileBytes(path), name: baseName(path) } : null;
  },
  saveBytes: async (bytes, name, filters) => {
    const path = await pickToSave(name, filters, 'Save Audio or Video');
    if (path) { await writeBytes(path, bytes); toast(`Saved ${baseName(path)}`); }
  },
  putPicture: (bytes, type) => addPicture(bytes, `picture.${{ 'image/svg+xml': 'svg', 'image/jpeg': 'jpg' }[type] ?? type.split('/')[1] ?? 'png'}`),
  savePicture: (resource) => guard('Save image', async () => {
    const bytes = imageBytes.get(resource);
    if (!bytes) return;
    const path = await pickToSave(resource.split('/').pop(), FILTERS.image, 'Save image');
    if (path) { await writeBytes(path, bytes); toast(`Saved ${baseName(path)}`); }
  }),
});
/** A picture for an image control or an image button, kept in the control itself, its metadata taken out. */
async function pickControlPicture() {
  const path = await pickToOpen(FILTERS.image, 'Choose an image');
  if (!path) return null;
  const picture = await openPicture(path);
  return toDataUrl(picture.bytes, picture.name);
}
// Form controls are drawn live, or still in design mode, as the Form menu says.
renderer.control = (o) => drawing.forms.markup(o);
const nestedTables = paperNestedTables({ model: () => model, editor, edit, done: () => { measurer.invalidate(); backToText(); }, toast });
const formTools = paperForms({
  model: () => model, forms: drawing.forms, editor, edit, toast,
  pickPicture: async () => {
    const path = await pickToOpen(FILTERS.image, 'Choose an image');
    return path ? addPicture(stripMetadata(await readFileBytes(path)), path) : null;
  },
  pickControlPicture: () => pickControlPicture(),
  // A button's address is shown before anything is done with it; one inside the document can be followed.
  showLink: (href, label) => showLink(href, label, { follow: () => followLink(surface, { dataset: { href } }), toast }),
  copy: (text) => writeClipboard(text),
  done: () => {
    measurer.invalidate();
    backToText();
  },
});
// A click on a content control fills it in.
surface.addEventListener('click', (event) => {
  const holder = event.target.closest?.('.object-content');
  if (!holder || editor.readOnly) return;
  const object = formTools.clicked(holder);
  if (object) guard('Content control', () => formTools.fill(object));
});

// View: rulers, the drawing grid and the page layout

/** The grid as the settings hold it made safe: shown, snapped to, and its step in millimetres. */
function cleanGrid(grid) {
  const step = Number(grid?.step);
  return { show: grid?.show === true, snap: grid?.snap === true, step: Number.isFinite(step) && step >= 1 && step <= 50 ? step : 5 };
}

rulers = paperRulers({
  scroll: el('scroll'), sheet, surface, model: () => model,
  shown: () => {
    const paged = (layoutView?.mode() ?? 'single') !== 'single';
    return { h: settings.showRuler !== false && !paged, v: settings.showVerticalRuler === true && !paged };
  },
  indentHere: () => {
    const block = model.block(editor.selection?.anchor?.blockId);
    return block ? (withPara(model.styles[block.style] ?? {}, block.para).indent ?? 0) : 0;
  },
  setIndent: (points) => applyPara(() => ({ indent: points })),
  setMargins: (margins) => {
    edit(() => { model.setPage({ margins }); return editor.selection; });
    applyPageToSheet();
    measurer.invalidate();
    repaginate.schedule();
  },
});

layoutView = pageView({
  scroll: el('scroll'), sheet,
  build: () => printablePages(model, images),
  zoom: () => Number(sheet.style.zoom || 1),
  goTo: (id) => {
    const node = surface.querySelector(`[data-block="${CSS.escape(id)}"], [data-block-container="${CSS.escape(id)}"]`);
    if (model.block(id)) {
      editor.selection = collapsed(point(id, 0));
      toDom(surface, editor.selection);
    }
    node?.scrollIntoView({ block: 'center' });
    surface.focus({ preventScroll: true });
    settings.pageLayout = 'single';
    saveSettings();
    applyView();
  },
});

/** Shows the rulers, the grid and the page layout as the settings say. */
function applyView() {
  if (!layoutView) return;
  sheet.classList.toggle('show-grid', settings.grid.show);
  sheet.style.setProperty('--grid-step', `${settings.grid.step}mm`);
  if (layoutView.mode() !== settings.pageLayout) layoutView.set(settings.pageLayout);
  rulers.draw();
}

/** Turns a View setting on or off, keeping it for next time. */
function toggleView(change) {
  change();
  saveSettings();
  applyView();
}

const viewCommands = {
  margins: () => { settings.showMargins = !settings.showMargins; saveSettings(); applyPageToSheet(); },
  marginsShown: () => Boolean(settings.showMargins),
  ruler: () => toggleView(() => { settings.showRuler = settings.showRuler === false; }),
  rulerShown: () => settings.showRuler !== false,
  verticalRuler: () => toggleView(() => { settings.showVerticalRuler = settings.showVerticalRuler !== true; }),
  verticalRulerShown: () => settings.showVerticalRuler === true,
  grid: () => toggleView(() => { settings.grid.show = !settings.grid.show; }),
  gridShown: () => settings.grid.show,
  snap: () => toggleView(() => { settings.grid.snap = !settings.grid.snap; }),
  snapOn: () => settings.grid.snap,
  helplines: () => toggleView(() => { settings.helplines = settings.helplines === false; }),
  helplinesOn: () => settings.helplines !== false,
  layout: (mode) => toggleView(() => { settings.pageLayout = mode; }),
  layoutIs: (mode) => settings.pageLayout === mode,
  /** Format › Align Text › Top, Center or Bottom: in the chosen text boxes and shapes, or in the chosen table cells. */
  textAnchor: (valign) => {
    if (drawing.textAnchor(valign)) return;
    readSelection();
    if (!tableAt(model, editor.selection)) { toast('Choose a text box or shape, or put the cursor in a table'); return; }
    edit(() => setCells(model, editor.selection, { valign: valign === 'top' ? null : valign }));
  },
};

// Every drawing of the text is laid out again whenever the text is drawn.
const drawText = renderer.draw.bind(renderer);
renderer.draw = (...args) => { drawText(...args); drawing.layout(); };

/** A picture added to the document's resources, its metadata already gone. */
async function addPicture(bytes, original) {
  const name = await neutralName(bytes, original);
  await stagePart(name, bytes);
  images.set(name, await pictureUrl(bytes, name));
  imageBytes.set(name, bytes);
  return name;
}

/** A picture file of any kind GRT opens, as bytes the document keeps: the file itself, its metadata taken out, or GRT's PNG or SVG of it. */
async function openPicture(path) {
  const read = await readPicture(await readFileBytes(path), path);
  if (read.converted) return { ...read, name: `picture.${pictureExtension(read.type)}` };
  let bytes = read.bytes;
  try { bytes = stripMetadata(read.bytes); } catch { /* kept as it came */ }
  return { ...read, bytes, name: path };
}
const mediaTypeOf = (name) => ({ svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[name.split('.').pop().toLowerCase()] ?? 'image/png');

/** The paragraphs as last seen, so a drawing whose paragraph goes can be anchored to the one before. */
let lastOrder = [];
function keepDrawings() {
  const drawings = model.drawings;
  if (!drawings.length) { lastOrder = []; return; }
  const ids = new Set(model.blocks.map((b) => b.id));
  let changed = false;
  for (const o of drawings) {
    if (o.anchor.type === 'page' || ids.has(o.anchor.block)) continue;
    const at = lastOrder.indexOf(o.anchor.block);
    const before = lastOrder.slice(0, Math.max(at, 0)).reverse().find((id) => ids.has(id));
    o.anchor.block = before ?? model.blocks[0].id;
    changed = true;
  }
  // A drawing in the line goes with its character: when that is deleted, so is the drawing.
  const inLine = new Set();
  const visit = (runs) => { for (const r of runs ?? []) if (r.object?.type === 'drawing') inLine.add(r.object.id); };
  for (const block of model.blocks) { visit(block.runs); for (const item of block.items ?? []) visit(item.runs); for (const row of block.rows ?? []) for (const cell of row.cells) visit(cell.runs); }
  const kept = drawings.filter((o) => o.anchor.type !== 'as-char' || inLine.has(o.id));
  if (kept.length !== drawings.length) { model.drawings = kept; changed = true; }
  lastOrder = model.blocks.map((b) => b.id);
  if (changed) editor.draw();
}

/** View's switches that only change how the document shows. */
const views = viewOptions({
  settings: () => settings, save: saveSettings, sheet, scroll: el('scroll'), renderer,
  redraw: () => { if (!editor.model) return; measurer.invalidate(); editor.draw(); repaginate.schedule(); },
  layoutChanged: () => { measurer.invalidate(); repaginate.schedule(); rulers?.draw(); },
  toast,
});
/** Go to Page, Edit Mode, the breaks, Calculate and Outline to Clipboard. */
const tools = editTools({
  model: () => model, editor, edit, showPanel, readFields, toast, surface,
  pageCount: () => pageCount,
  layout: () => (views.on('web') ? 'single' : layoutView?.mode() ?? 'single'),
  numberOf: (id) => documentFields(model).headingIndex?.get(id)?.number ?? null,
  invalidate: () => { measurer.invalidate(); repaginate.schedule(); },
  readOnlyChanged: () => { refresh(); statusbar?.refresh(); },
  clipboard: (text, html) => writeClipboard(text, html),
  modeChanged: () => statusbar?.refresh(),
});
redrawParts = () => tools.showParts();

writing = writingMode({
  surface, scroll: () => el('scroll'),
  settings: () => settings, save: saveSettings,
  document: () => model,
  words: () => model.counts().words,
  blocks: () => model.blocks,
  language: () => languageOf(model.blocks, spellingSettings().language),
  // Escape that lets go of a selection mode or of chosen drawings is theirs first.
  escapeFree: () => tools.selectionMode() === 'standard' && !drawing.layer.selection.size,
  busy: () => isPrintPreviewOpen(),
  changed: () => refresh(),
  toast,
});

// Bold, italic, underline and the rest reach every part of an Adding or Block selection.
const toggleOneMark = handlers.toggleMark;
handlers.toggleMark = (mark) => {
  editor.typing.end();
  if (!tools.markParts(mark)) toggleOneMark(mark);
};

/** Insert and Overwrite, as the Insert key and the status bar switch them. */
function toggleOverwrite() {
  editor.overwrite = !editor.overwrite;
  surface.classList.toggle('overwrite', editor.overwrite);
  statusbar?.refresh();
}

/** The status bar's selection field: Writer's four selection modes, the one in use ticked. */
function selectionModeMenu() {
  const node = el('statusbar').querySelector('[data-status="selection-mode"]');
  const box = node.getBoundingClientRect();
  showContextMenu({ preventDefault() {}, target: node, clientX: box.left, clientY: box.top }, Object.entries(SELECTION_MODES).map(([mode, label]) => ({
    label: `${tools.selectionMode() === mode ? '✓ ' : ''}${label}`, run: () => tools.setSelectionMode(mode),
  })));
}

/** File › Send. */
const send = sendCommands({
  model: () => model, images: () => images, imageBytes: () => imageBytes, showPanel, readFields, toast,
  pickToSave, withExtension, FILTERS, writeText, writePackage, fileExists,
  openInTab: (path) => tabs.open(path),
  confirm: async (title, text) => (await showChoice(title, `<p>${escapeHtml(text)}</p>`, [{ id: 'cancel', label: 'Cancel' }, { id: 'yes', label: 'Write over', primary: true }])) === 'yes',
});

/** The clipboard as the program reads it, only when asked. */
async function clipboardNow() {
  try {
    return await invoke('clipboard_read');
  } catch (error) {
    toast(String(error?.message ?? error), true);
    return null;
  }
}

/** Edit › Paste Special › Paste Unformatted Text: the clipboard's text alone. */
async function pasteUnformatted() {
  const held = await clipboardNow();
  if (!held) return;
  if (!held.text) { toast('The clipboard holds no text'); return; }
  surface.focus({ preventScroll: true });
  handlers.paste({ text: held.text });
}

/** Edit › Paste Special: the clipboard as formatted text, or as its text alone. */
async function pasteSpecial() {
  const held = await clipboardNow();
  if (!held) return;
  if (!held.text && !held.html) { toast('The clipboard is empty'); return; }
  const choices = [
    ...(held.html ? [['html', 'HTML (formatted text)']] : []),
    ...(held.text ? [['text', 'Unformatted text']] : []),
  ];
  const html = `<fieldset><legend>Paste the clipboard as</legend>${choices.map(([value, label], i) => `<label class="inline"><input type="radio" name="ps-as" data-field="as" value="${value}"${i === 0 ? ' checked' : ''}> ${label}</label>`).join('')}</fieldset>`;
  if (!(await showPanel('Paste Special', html, 'OK'))) return;
  const as = readFields().as;
  surface.focus({ preventScroll: true });
  handlers.paste(as === 'html' ? { html: held.html, text: held.text } : { text: held.text });
}

/** Edit › Paste Special › Paste as Rows Above, Columns Before or Nested Table: a copied table's cells put into the table the cursor is in, or the table inside its cell. */
async function pasteIntoTable(how) {
  readSelection();
  if (!inTable()) { toast('Put the cursor in a table first'); return; }
  const held = await clipboardNow();
  if (!held) return;
  const blocks = held.html ? blocksFromHtml(held.html, document).blocks : [];
  const grid = clipboardGrid(blocks, held.text);
  if (!grid?.length) { toast('The clipboard holds no table'); return; }
  if (how === 'nested') { nestedTables.paste(blocks, grid); return; }
  edit(() => (how === 'rows' ? pasteRows : pasteColumns)(model, editor.selection, grid));
}

/** The last command of the Insert, Format, Styles and Table menus, for Edit › Repeat. */
let lastCommand = null;

const tabs = new Tabs({ pickFile: () => pickToOpen(FILTERS.documents, 'Open in a new tab'), currentPath: () => model.path ?? null, toast });
const menus = withWindowMenu(paperMenus({
  inTable,
  actions: {
    views,
    writing,
    tools,
    send,
    pasteUnformatted: () => guard('Paste', pasteUnformatted),
    pasteSpecial: () => guard('Paste', pasteSpecial),
    pasteRows: () => guard('Paste', () => pasteIntoTable('rows')),
    pasteColumns: () => guard('Paste', () => pasteIntoTable('columns')),
    pasteNested: () => guard('Paste', () => pasteIntoTable('nested')),
    repeat: () => (lastCommand ? lastCommand.run() : toast('Nothing to repeat yet')),
    // View › Gallery: the sidebar opened at its deck, or closed when it already shows it.
    deck: (id) => {
      const bar = el('properties');
      const open = !bar.classList.contains('hidden') && bar.querySelector(`[data-deck="${id}"]`)?.getAttribute('aria-selected') === 'true';
      bar.classList.toggle('hidden', open);
      if (!open) properties.show(id);
    },
    deckOn: (id) => !el('properties').classList.contains('hidden') && el('properties').querySelector(`[data-deck="${id}"]`)?.getAttribute('aria-selected') === 'true',
    newFile: () => el('btn-new').click(),
    open: () => el('btn-open').click(),
    save: () => guard('Save', () => save(false)),
    saveAs: () => guard('Save', () => save(true)),
    exportDocument: () => guard('Export', exportDocument),
    exportPdf: () => guard('Export', exportDirectPdf),
    exportEpub: (options) => guard('Export', () => exportEpub(options)),
    exportImage: () => guard('Export', exportImage),
    print: () => guard('Print', printDocument),
    pageSetup: () => guard('Page', pageSetup),
    settings: () => guard('Settings', openSettings),
    undo: () => step(-1),
    redo: () => step(1),
    find: () => guard('Find', findReplace),
    outline: () => toggleOutline(),
    wordCount,
    autocorrectWhileTyping: () => autocorrect.options.whileTyping,
    toggleAutocorrect,
    applyAutocorrect: () => applyAutocorrect(false),
    applyAutocorrectTracked: () => applyAutocorrect(true),
    editAutocorrect,
    autoText: () => autoTextEntries(),
    runAutoText,
    language: (scope) => chooseLanguage(scope),
    hyphenation,
    chinese: () => chineseConversion({ editor, model: () => model, toast }),
    hanja: () => hangulHanjaConversion({ editor, model: () => model, toast }),
    spelling: () => proofing.spellingDialog(),
    thesaurus: () => proofing.thesaurusDialog(),
    autoSpelling: () => spellingSettings().auto,
    toggleAutoSpelling: () => {
      settings.spelling = { ...spellingSettings(), auto: !spellingSettings().auto };
      saveSettings();
      proofing.schedule(0);
    },
    customize: async () => {
      const next = await customizeDialog(menus, settings.keyboard ?? {});
      if (!next) return;
      settings.keyboard = applyShortcuts(menus, next);
      await saveSettings();
      toast('Shortcuts saved');
    },
    insertImage: () => insertImage(),
    drawing,
    formTools,
    formOption: (name) => {
      edit(() => {
        const next = { ...(model.formOptions ?? {}) };
        if (next[name]) delete next[name]; else next[name] = true;
        model.formOptions = Object.keys(next).length ? next : null;
        return editor.selection;
      });
      backToText();
    },
    formOptionOn: (name) => model.formOptions?.[name] === true,
    floatImage: () => {
      const id = editor.selection?.anchor?.blockId;
      if (!drawing.floatImageBlock(id)) toast('Choose a picture, or put the cursor on one');
    },
    insertTable: () => guard('Table', insertTable),
    mark: (mark) => handlers.toggleMark(mark),
    markOn: (mark) => editor.markIsOn(mark),
    align: (align) => applyAlign(align),
    list: (type) => applyList(type),
    lists: (what, value, withSub = false) => listCommand(what, value, withSub),
    compare: () => guard('Compare', () => compareDocument('compare')),
    redact: () => redactSelection(),
    inspect: () => guard('Inspect', inspectDocument),
    signatures: () => guard('Digital signatures', digitalSignatures),
    signPdf: () => guard('Sign Existing PDF', () => signExistingPdf({
      pickToOpen, pickToSave, readBytes: readFileBytes, writeBytes, trusted: () => trustedOf(settings), toast,
    })),
    mailMerge: () => guard('Mail merge', mailMerge),
    mergeField: () => guard('Mail merge field', insertMergeField),
    exchangeDatabase: () => guard('Exchange Database', exchangeDatabase),
    autoRedact: () => guard('Auto-Redact', autoRedactDialog),
    redactedExport: () => guard('Export', redactedExport),
    merge: () => guard('Merge', () => compareDocument('merge')),
    style: (style) => applyStyle(style),
    styles: [['body', 'Body text'], ['title', 'Title'], ['subtitle', 'Subtitle'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['h4', 'Heading 4'], ['quote', 'Quotations'], ['code', 'Preformatted text'], ['hr', 'Horizontal line']],
    table: tableCommand,
    columns: () => guard('Columns', insertColumns),
    long,
    a11y,
    textToTable: () => guard('Table', convertTextToTable),
    clearDirect: () => clearDirect(),
    loadStyles: () => guard('Load styles', loadStyles),
    para: paraCommands,
    saveCopy: () => guard('Save', () => saveCopy()),
    saveTemplate: () => guard('Save', () => saveCopy('ott')),
    templates: () => templateManager({ extensions: ['ott', 'dotx', 'dotm', 'dot'], open: openConfirmed, toast }),
    startCenter: () => startCenter({ kind: 'document', extensions: ['ott', 'dotx', 'dotm'], newDocument: () => el('btn-new').click(), openFile: () => el('btn-open').click(), open: openConfirmed, templates: () => templateManager({ extensions: ['ott', 'dotx', 'dotm', 'dot'], open: openConfirmed, toast }) }),
    everywhere: () => searchEverywhere({ kind: 'paper', open: openConfirmed, toast }),
    reload: () => { if (model.path) guard('Reload', () => openConfirmed(model.path)); else toast('This document has not been saved yet'); },
    versions: () => guard('Versions', () => versionsDialog(versionsHost())),
    fields: { insert: () => guard('Fields', fieldTools.insert), edit: () => guard('Edit Fields', fieldTools.edit) },
    contentFromDocument: () => guard('Content from Document', insertFromDocument),
    theme: () => guard('Theme', themeDialog),
    titlePage: () => guard('Title Page', titlePageDialog),
    numberRecognition,
    numberRecognitionOn: () => Boolean(settings.numberRecognition),
    protectFields: () => toggleProtection('fields'),
    protectBookmarks: () => toggleProtection('bookmarks'),
    fieldsProtected: () => Boolean(model.protection?.fields),
    bookmarksProtected: () => Boolean(model.protection?.bookmarks),
    watermark: () => guard('Watermark', watermarkDialog),
    phonetic: () => guard('Asian Phonetic Guide', phoneticTool),
    envelope: () => guard('Envelope', () => fromWizard(envelopeWizard)),
    wizards: {
      letter: () => guard('Letter Wizard', () => fromWizard(letterWizard)),
      fax: () => guard('Fax Wizard', () => fromWizard(faxWizard)),
      agenda: () => guard('Agenda Wizard', () => fromWizard(agendaWizard)),
      converter: () => guard('Document Converter', () => documentConverterDialog({
        what: 'Documents',
        formats: [{ value: 'odt', label: 'OpenDocument text (.odt)' }, { value: 'docx', label: 'Word document (.docx)' }],
        pickFiles: async () => {
          const picked = await invoke('plugin:dialog|open', { options: { title: 'Document Converter', multiple: true, directory: false, filters: FILTERS.documents } });
          return (Array.isArray(picked) ? picked : picked ? [picked] : []).map((x) => (typeof x === 'string' ? x : x?.path)).filter(Boolean);
        },
        pickFolder: async () => {
          const picked = await invoke('plugin:dialog|open', { options: { title: 'Target Folder', multiple: false, directory: true } });
          return typeof picked === 'string' ? picked : picked?.path ?? null;
        },
        convert: convertFile,
      })),
    },
    cloneFormatting: () => cloneFormatting(),
    toggleSidebar: () => { el('properties').classList.toggle('hidden'); properties.refresh(); },
    view: viewCommands,
    updateAll: () => { measurer.invalidate(); editor.draw(); repaginate.schedule(); repaginate.flush(); toast('Fields, contents and indexes brought up to date'); },
    fieldsToText,
    sortParagraphs: () => guard('Sort', sortParagraphs),
    exportFormula: () => guard('Export', exportFormula),
    about: async () => aboutDialog({ name: 'GRT Paper', version: (await runtimeInfo()).version }),
    licences: () => licencesDialog({ name: 'GRT Paper' }),
    help: () => openHelp(),
    charts,
    styleTools,
    palette: () => openPalette(commands()),
    text,
    review,
    properties: () => documentProperties(),
  },
}), tabs);
// Edit › Repeat runs again the last command that changed the text's look or added to it, as Writer's does.
(function recordRepeats() {
  const wrap = (items) => {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (item.items) { wrap(item.items); continue; }
      if (!item.run || item.label.endsWith('…')) continue;
      const run = item.run;
      item.run = (...args) => {
        lastCommand = { label: item.label, run: () => run(...args) };
        return run(...args);
      };
    }
  };
  for (const menu of menus) if (['Insert', 'Format', 'Styles', 'Table'].includes(menu.label)) wrap(menu.items);
}());
createMenubar(el('menubar'), menus);
tabs.install().catch(() => {});
installHelp({ name: 'GRT Paper', about: 'word processing', pages: [...PAPER_PAGES, ...FORMULA_PAGES], menus });
toolbars = wireToolbars(document.querySelector('.toolbars'), menus);
// The paragraph style list shows each style as it looks, and the paragraphs take it while it is pointed at.
const previewed = new Map();
const restorePreview = () => {
  for (const [node, css] of previewed) node.style.cssText = css;
  previewed.clear();
};
stylePreview = livePreview(el('style-picker'), {
  look: (key) => {
    const css = styleCss(model.styles[key] ?? {}, model);
    const size = parseFloat(css.fontSize);
    return { fontFamily: css.fontFamily, fontWeight: css.fontWeight, fontStyle: css.fontStyle, color: css.color, fontSize: Number.isFinite(size) ? `${Math.min(size, 22)}px` : '' };
  },
  preview: (key) => {
    restorePreview();
    const style = model.styles[key];
    if (!style || !editor.selection) return;
    for (const id of blocksInRange(model, editor.selection)) {
      const node = surface.querySelector(`[data-block="${CSS.escape(id)}"]`);
      if (!node) continue;
      previewed.set(node, node.style.cssText);
      Object.assign(node.style, styleCss(style, model));
    }
  },
  restore: restorePreview,
});
const zoomNow = () => Number(document.getElementById('sheet').style.zoom || 1);
statusbar = createStatusBar(el('statusbar'), [
  { key: 'page', title: 'The page the cursor is on; a click shows the Navigator', text: () => `Page ${currentPage()} of ${pageCount}`, run: () => toggleOutline() },
  { key: 'words', title: 'Word Count', text: () => { const c = model.counts(); return `${c.words} words, ${c.characters} characters`; }, run: () => wordCount() },
  { key: 'goal', title: 'The word goal; a click sets it', text: () => writing.status(), run: () => writing.goalDialog() },
  { key: 'style', title: 'Page Style', text: () => 'Default Page Style', run: () => guard('Page', pageSetup) },
  { key: 'language', title: 'The language of the text at the cursor; a click sets it for the paragraph', text: languageHere, run: () => chooseLanguage('paragraph') },
  { key: 'insert-mode', title: 'Insert or Overwrite; a click or the Insert key switches between them', text: () => (editor.overwrite ? 'Overwrite' : 'Insert'), run: () => toggleOverwrite() },
  { key: 'selection-mode', title: 'The selection mode; a click chooses Standard, Extending (F8), Adding (Shift+F8) or Block (Ctrl+Shift+F8)', text: () => tools.selectionLabel(), run: () => selectionModeMenu() },
  { key: 'accessibility', title: 'Accessibility issues; a click lists them', text: () => a11y.status(), run: () => a11y.check() },
  { key: 'changes', title: 'Changes are being recorded', text: () => (model.review?.recording ? 'Recording changes' : '') },
  { key: 'signature', title: 'The file was opened with digital signatures; a click shows them', text: () => (signedPackage ? 'Signed' : ''), run: () => guard('Digital signatures', digitalSignatures) },
  { key: 'modified', title: 'The document has changes not yet saved', text: () => (model.dirty ? 'Unsaved changes' : ''), grow: true },
  { key: 'zoom-out', title: 'Zoom Out', text: () => '−', run: () => { text.setZoom(zoomNow() - 0.1); statusbar.refresh(); } },
  { key: 'zoom', title: 'Zoom & View Layout', text: () => `${Math.round(zoomNow() * 100)}%`, run: () => text.zoomDialog() },
  { key: 'zoom-in', title: 'Zoom In', text: () => '+', run: () => { text.setZoom(zoomNow() + 0.1); statusbar.refresh(); } },
]);

function commands() {
  return paletteEntries(menus).filter((entry) => entry.enabled());
}

// Events

new InputCapture(surface, handlers);
// The Insert key switches Insert and Overwrite, as in Writer; with Shift or Ctrl it is the clipboard's.
surface.addEventListener('keydown', (event) => {
  if (event.key !== 'Insert' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  toggleOverwrite();
});

proofing = createProofing({
  editor, surface, toast,
  model: () => model,
  checker: createSpellChecker(),
  language: () => spellingSettings().language,
  settings: spellingSettings,
});
// A right click on a word underlined offers what it could be.
// The right click: the spelling suggestions over a word underlined, otherwise Writer's own items, the words chosen kept chosen.
surface.addEventListener('contextmenu', async (event) => {
  if (event.target.closest('.text-drawing')) return;
  event.preventDefault();
  const sel = document.getSelection();
  const kept = sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0).cloneRange() : null;
  const inside = kept && (() => { const r = document.caretRangeFromPoint?.(event.clientX, event.clientY); return r && kept.isPointInRange(r.startContainer, r.startOffset); })();
  if (!inside && await proofing.contextMenu(event)) return;
  if (inside) { sel.removeAllRanges(); sel.addRange(kept); readSelection(); }
  const items = contextItems(menus, ['Edit/Cut', 'Edit/Copy', 'Edit/Paste', 'separator', 'Format/Character…', 'Format/Paragraph…', 'Format/Bullets and Numbering…', 'separator', 'Insert/Comment', 'Insert/Hyperlink…', 'separator', 'Format/Clear Direct Formatting']);
  if (items.length) showContextMenu(event, items);
});

document.addEventListener('selectionchange', () => {
  if (document.activeElement === surface) {
    readSelection();
    refresh();
    if (settings.numberRecognition) setTimeout(leaveCell, 0);
  }
});

// Toolbar buttons leave the caret in the text.
// A note's number opens its text; a line of the contents or the index, and a link with Ctrl, go where they point.
surface.addEventListener('click', (event) => {
  const formula = event.target.closest('[data-math]');
  if (formula) {
    event.preventDefault();
    long.editFormula(formula);
    return;
  }
  const note = event.target.closest('[data-note]');
  if (note) {
    event.preventDefault();
    long.editNote(note);
    return;
  }
  const line = event.target.closest('.generated-line');
  if (line) {
    event.preventDefault();
    followLink(surface, line);
    return;
  }
  const link = event.target.closest('.text-link');
  if (link && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    // A link inside the document goes there; any other shows where it leads first, and is only copied.
    if (!followLink(surface, link)) showLink(link.dataset.href ?? '', link.textContent, { follow: () => followLink(surface, link), toast });
  }
});

// A chart opens its dialog when double-clicked, and so does a table inside a cell.
surface.addEventListener('dblclick', (event) => {
  const holder = event.target.closest('.object-table');
  if (holder && !editor.readOnly) {
    const object = nestedTables.clicked(holder);
    if (object) guard('Table', () => nestedTables.change(object));
    return;
  }
  const figure = event.target.closest('.block.chart');
  const block = figure ? model.block(figure.dataset.block) : null;
  if (block) guard('Chart', () => charts.chartDialog(block));
});

document.querySelector('.toolbars').addEventListener('mousedown', (event) => {
  if (event.target.closest('button')) event.preventDefault();
});
el('btn-new').onclick = () => guard('New', newDocumentConfirmed);
el('btn-open').onclick = () => guard('Open', async () => {
  const path = await pickToOpen(FILTERS.documents, 'Open document');
  if (path) await openConfirmed(path);
});
el('btn-save').onclick = () => guard('Save', () => save(false));
el('btn-save-as').onclick = () => guard('Save', () => save(true));
el('btn-export').onclick = () => guard('Export', exportDocument);
el('btn-pdf').onclick = () => guard('Export', exportDirectPdf);
el('btn-print').onclick = () => guard('Print', printDocument);
el('btn-undo').onclick = () => step(-1);
el('btn-redo').onclick = () => step(1);
el('btn-bold').onclick = () => handlers.toggleMark('bold');
el('btn-italic').onclick = () => handlers.toggleMark('italic');
el('btn-underline').onclick = () => handlers.toggleMark('underline');
el('btn-strike').onclick = () => handlers.toggleMark('strike');
el('btn-align-left').onclick = () => applyAlign('left');
el('btn-align-center').onclick = () => applyAlign('center');
el('btn-align-right').onclick = () => applyAlign('right');
el('btn-align-justify').onclick = () => applyAlign('justify');
el('btn-bullets').onclick = () => applyList('bullet');
el('btn-numbers').onclick = () => applyList('number');
el('btn-image').onclick = () => insertImage();
el('btn-break').onclick = () => tools.breakHere('page');
el('btn-find').onclick = () => guard('Find', findReplace);
el('btn-outline').onclick = () => toggleOutline();
el('btn-page-setup').onclick = () => guard('Page', pageSetup);
el('btn-settings').onclick = () => guard('Settings', openSettings);
el('btn-commands').onclick = () => openPalette(commands());
el('style-picker').onchange = (event) => applyStyle(event.target.value);
// The Formatting bar's font size and colours act on the text chosen, as their menu commands do.
barBox(el('font-picker'), (value) => text.setLook('font', value.trim()), backToText);
barBox(el('size-picker'), (value) => { const size = Number(value); if (size >= 2 && size <= 999) text.setLook('size', size); }, backToText);
el('color-picker').onchange = (event) => { text.setLook('color', event.target.value); backToText(); };
el('highlight-picker').onchange = (event) => { text.setLook('highlight', event.target.value); backToText(); };
for (const id of ['font-picker', 'size-picker', 'color-picker', 'highlight-picker']) el(id).addEventListener('mousedown', () => readSelection());
for (const holder of document.querySelectorAll('[data-icon-static]')) holder.innerHTML = icon(holder.dataset.iconStatic) ?? '';

document.addEventListener('keydown', (event) => {
  if (isDialogOpen() || isPaletteOpen() || isPrintPreviewOpen()) return;

  if (event.key === 'F11') {
    event.preventDefault();
    guard('Styles', () => styleTools.stylesDialog());
    return;
  }
  const ctrl = event.ctrlKey || event.metaKey;
  // Ctrl with Alt is a different shortcut, such as Ctrl+Alt+F for a footnote, answered by the menu.
  if (!ctrl || event.altKey) return;

  const key = event.key.toLowerCase();
  // Ctrl+1 to Ctrl+3 make headings and Ctrl+0 body text, as in LibreOffice and Word.
  if (!event.shiftKey && !event.altKey && /^[0-3]$/.test(event.key)) {
    event.preventDefault();
    applyStyle(event.key === '0' ? 'body' : `h${event.key}`);
    return;
  }
  // With Shift these keys are other commands of the menus: small capitals, superscript.
  if (key === 'k' && !event.shiftKey) {
    event.preventDefault();
    openPalette(commands());
  } else if (key === 's') {
    event.preventDefault();
    guard('Save', () => save(event.shiftKey));
  } else if (key === 'o') {
    event.preventDefault();
    el('btn-open').click();
  } else if (key === 'n' && !event.shiftKey) {
    event.preventDefault();
    el('btn-new').click();
  } else if (key === 'f') {
    event.preventDefault();
    guard('Find', findReplace);
  } else if (key === 'p' && !event.shiftKey) {
    event.preventDefault();
    guard('Print', printDocument);
  } else if (event.key === ',') {
    event.preventDefault();
    guard('Settings', openSettings);
  }
});

onFilesDropped((paths) => guard('Open', async () => {
  const found = paths.find((p) => OPENABLE.test(p));
  if (found) await openConfirmed(found);
}));

// Startup

(async function start() {
  const info = await runtimeInfo();
  await loadSettings(info.ephemeral);
  text.restoreZoom();
  if (info.ephemeral) el('ephemeral-note').classList.remove('hidden');

  applyPageToSheet();
  // Point the controller at the document before anything is drawn.
  editor.attach(model);
  keeper.watch(model);
  drawOutline();
  surface.focus();

  const initial = info.initialFile && OPENABLE.test(info.initialFile) && await fileExists(info.initialFile)
    ? info.initialFile : null;
  const recovered = await keeper.start({
    ephemeral: info.ephemeral, mode: settings.autosave, initialFile: initial,
  });
  if (initial && !recovered) {
    await guard('Open', () => openPath(initial));
  }
}());
