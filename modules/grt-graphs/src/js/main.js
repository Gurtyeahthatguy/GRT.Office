/** Application wiring. */

import { toMermaid, applyMermaid } from './diagram-text.js';
import { compareDiagrams, isSame } from './compare.js';
import { inspect } from './core/inspector.js';
import { graphFindings, cleanGraphCopy } from './inspect.js';
import { createMenubar, paletteEntries } from './core/menubar.js';
import { graphsMenus } from './menus.js';
import { drawTools } from './draw-tools.js';
import { GraphModel } from './model.js';
import { Renderer } from './render.js';
import { Interaction } from './interaction.js';
import { graphsDrawing } from './drawing.js';
import { graphsView, paintItems } from './view.js';
import { treeLayout } from './layout.js';
import { createProperties } from './core/properties.js';
import { aboutDialog, licencesDialog } from './core/about.js';
import { installHelp, openHelp } from './core/help.js';
import { Tabs, addWindowMenu } from './core/tabs.js';
import { templateManager } from './core/template-manager.js';
import { startCenter } from './core/start-center.js';
import { searchEverywhere } from './core/everywhere.js';
import { applyShortcuts, customizeDialog } from './core/customize.js';
import { wireToolbars } from './core/toolbar.js';
import { NAMES as LANGUAGE_NAMES } from './core/language.js';
import { createSpellChecker } from './core/spelling.js';
import { spellingOverItems } from './core/spelling-items.js';
import { SHAPES, ROUTINGS, PORTS, DOCUMENT_VIEW } from './model.js';
import { toSvg, toJson, toPng, toPrintPage, unreadPictures, readPictures } from './export.js';
import { printPreview, pageControls, isPrintPreviewOpen } from './core/print.js';
import { printablePages, onPaper, PX_TO_PT } from './printing.js';
import { UndoStack } from './core/undo.js';
import { showPanel, showChoice, readFields, isDialogOpen, escapeHtml } from './core/panel.js';
import { installObjectClipboard } from './core/draw/object-clipboard.js';
import { noteSignatures, packageSignatures, showSignatures, trustedOf } from './core/signatures/ui.js';
import { signExistingPdf } from './core/signatures/sign-ui.js';
import { readPackage, writePackage } from './core/package.js';
import { withPassword, passwordFields, wirePasswordFields, passwordFrom, canProtect, PROTECTION } from './core/protection.js';
import { readOdg, writeOdg } from './core/formats/odg.js';
import { readOldDrawing, OLD_DRAWING_EXTENSIONS } from './core/formats/old-drawings.js';
import { showFields, editableText, storedText } from './core/formats/text-fields.js';
import { MEDIA_TYPES } from './core/draw/media.js';
import { opaqueRedactions, redacts } from './core/draw/objects.js';
import { readCanvas, writeCanvas } from './core/formats/canvas.js';
import { THEMES } from './core/theme.js';
import { openPalette, isPaletteOpen } from './core/palette.js';
import { Keeper, MODES } from './core/keeper.js';
import { parseMermaid } from './core/mermaid.js';
import { loadSettings, updateSettings, settings, canPersist } from './settings.js';
import { linkGraph, around, forceLayout } from './core/link-graph.js';
import { startNode, choicesAt, arrive, take, explore } from './testmode.js';
import { addChild, addSibling, mindMapLayout, listToMap, mapToList } from './mindmap.js';
import { makeContainer, toggleContainer, isContainer } from './containers.js';
import {
  pickFolder, readMarkdownLinks,
  pickToOpen, pickToSave, readDocument, writeDocument, writeText, writeBytes,
  readText, readBytes, fileExists, runtimeInfo, onFilesDropped, baseName, withExtension, FILTERS,
} from './io.js';
import {
  SOURCE_FILTERS, readSource, liveValue, liveText, liveForm, treeFromTable, planPanel, deadlinesIcs, criticalPath,
  dataTableHtml, dataFromTable,
} from './tools.js';
import { isTemplate, baseFormat, asTemplate } from './core/formats/templates.js';
import { graphTools, xmlFilterSettings } from './graph-tools.js';
import { versionsDialog } from './core/versions.js';
import { documentConverterDialog } from './core/converter-dialog.js';
import { unzipBytes, zipEntries } from './core/package.js';
import { correctOnType } from './core/autocorrect.js';
import { autocorrectSettings, autocorrectOptions } from './core/autocorrect-ui.js';
import { parsePatterns, breakPoints } from './core/hyphenate.js';
import { useBreaks } from './export.js';
import { controlProperties, formProperties, formNavigator, activationOrder } from './core/draw/form-dialogs.js';
import { readPicture, pictureDrawing, PICTURE_EXTENSIONS } from './core/images/picture-file.js';
import { exportPicture, PICTURE_EXPORTS, RASTER_EXPORTS } from './core/images/picture-export.js';
import { decodePixels } from './core/draw/image-filters.js';
import { cleanMedia, MEDIA_LIMIT } from './core/draw/media.js';
import { Losses } from './core/losses.js';
import { toBase64 } from './core/formats/odf.js';

// The PDF writer, half a megabyte with pdf-lib, is loaded the first time a PDF is made rather than when the window opens.
const renderToPdf = async (...args) => (await import('./core/pdf.js')).renderToPdf(...args);
const mergePdfPages = async (...args) => (await import('./core/pdf.js')).mergePdfPages(...args);

const el = (id) => document.getElementById(id);

const canvas = el('canvas');
const renderer = new Renderer(canvas);
const interaction = new Interaction(canvas, renderer);

let model = new GraphModel();
let undo = new UndoStack(model);
let busy = false;
// Edit › Edit Mode: a drawing read-only shows and prints, and nothing in it changes.
let readOnly = false;
const READ_ONLY = 'The drawing is read-only: Edit › Edit Mode makes it editable';

// Drawing objects beside the nodes, with Draw's commands; the layer and Graphs' own interaction share the canvas.
const drawing = graphsDrawing({
  canvas, renderer, interaction,
  view: () => view,
  settings: () => settings(),
  model: () => model,
  change: (mutate) => change(mutate),
  draw: () => draw(),
  refresh: () => refresh(),
  toast: (message) => toast(message),
  snapshot: () => model.snapshot(),
  commit: (before) => interaction.onCommit(before),
  editText: (id) => editText(id),
  fitPage: () => { renderer.fit(model); draw(); },
  pickImage: async () => {
    const path = await pickToOpen(FILTERS.image, 'Choose an image');
    if (!path) return null;
    // Every picture GRT opens: the window's own kinds as they are, the rest as GRT's PNG or SVG of them.
    const picture = await readPicture(await readBytes(path), path);
    if (picture.notes.length) toast(picture.notes[0]);
    return { bytes: picture.bytes, type: picture.type === 'image/apng' ? 'image/png' : picture.type, name: baseName(path) };
  },
  saveBytes: async (bytes, name, filters = FILTERS.savedImage) => {
    const path = await pickToSave(name, filters, filters === FILTERS.savedImage ? 'Save Image' : 'Save Media');
    if (path) { await writeBytes(path, bytes); toast(`Saved ${baseName(path)}`); }
  },
  pickDrawing: async () => {
    const path = await pickToOpen(FILTERS.diagrams, 'Insert Page from File');
    return path ? { document: await readDrawingAt(path), name: baseName(path) } : null;
  },
  pickMedia: async () => {
    const path = await pickToOpen([{ name: 'Sounds and films', extensions: Object.keys(MEDIA_TYPES) }], 'Insert Audio or Video');
    return path ? { bytes: await readBytes(path), name: baseName(path) } : null;
  },
  insertField: (kind, mark) => insertFieldTyped(kind, mark),
});
interaction.locked = (node) => model.locks(node);

/** What fields show on a page of the drawing: its number, the count, its name and the file's name. */
const fieldsAt = (i) => ({ number: i + 1, count: model.pages.length, name: model.pages[i]?.name, fileName: model.path ? baseName(model.path) : '' });
const shownText = (text, i = model.current) => showFields(text, fieldsAt(i));
// A master shows what each page fills in, as Draw's masters do.
const masterText = (text) => showFields(text, { count: model.pages.length, fileName: model.path ? baseName(model.path) : '' });
/** The drawing as it is exported or printed: each field its value, and only what shows, or prints, on its layer. */
const exported = (print = false) => model.shownCopy({ print, fields: shownText });
interaction.ignore = (event) => Boolean(drawing.layer.tool || drawing.layer.pendingPath || event.target?.closest?.('[data-object], #draw-overlay [data-handle]'));

/** The nodes and drawing objects chosen. */
const chosenItems = () => [...[...interaction.selection].map((id) => model.node(id)).filter(Boolean), ...drawing.layer.chosen()];

/** A colour of the Color Bar given to the area, or with a right click the line, of what is chosen. */
function colourChosen(colour, line) {
  const nodes = [...interaction.selection].map((id) => model.node(id)).filter(Boolean);
  const objects = drawing.layer.chosen();
  if (!nodes.length && !objects.length) { toast('Choose a node or an object first'); return; }
  change(() => paintItems([...nodes, ...objects], colour, line));
}

const view = graphsView({
  workspace: canvas.parentElement,
  canvas,
  renderer,
  model: () => model,
  draw: () => draw(),
  toast: (message) => toast(message),
  settings: () => settings(),
  updateSettings: (patch) => updateSettings(patch),
  chosen: chosenItems,
  colour: colourChosen,
  applyStyle: (key) => applyToSelection('style', key),
  drawShape: (type) => drawing.commands.act.shape(type),
  goToPage: (index) => drawing.pages.go(index),
  // Snapping to the grid is the drawing's, as the sidebar's box has it, so Undo takes it back.
  setSnapToGrid: (on) => change(() => { model.meta.snapToGrid = on; }),
  select: (ids) => {
    interaction.selection = new Set(ids.filter((id) => model.node(id)));
    drawing.layer.selection = new Set(ids.filter((id) => drawing.layer.find(id)));
    draw();
  },
});
interaction.snapMove = (box, ids) => view.snapMove(box, ids);
interaction.helplines = () => settings().helplines !== false;

/** Formats a diagram can be saved back into. */
const WRITABLE = new Set(['grt', 'odg', 'fodg', 'canvas', 'otg']);
const OPENABLE = new RegExp(`\\.(grt|odg|fodg|otg|canvas|json|mov|${[...OLD_DRAWING_EXTENSIONS, ...PICTURE_EXTENSIONS].join('|')})$`, 'i');

function formatOf(path) {
  return (/\.([^.\\/]+)$/.exec(path ?? '')?.[1] ?? '').toLowerCase() || null;
}

/**
 * What the open file is: its format, what did not come across when it was
 * read, and whether saving over it anyway was agreed to.
 */
let file = { format: 'grt', losses: [], confirmed: false, password: null };
/** The package of a signed file as it was opened, so its signatures can be checked again. */
let signedPackage = null;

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
  canSaveInPlace: () => !!model.path && WRITABLE.has(file.format) && (file.losses.length === 0 || file.confirmed),
  writeCopy: (path) => writeDocument(path, documentParts(), file.password),
  save: (options) => save(false, options),
  openRecovered: (file, meta) => openRecovered(file, meta),
  // Leaving the label being typed commits it.
  settle: () => document.activeElement?.blur?.(),
}, { program: 'GRT Graphs', extension: 'grt', toast });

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

// Drawing

let commentsHidden = false;
/** The comparison shown, if one is. */
let comparison = null;

/** What the canvas shows beside the drawing: fields as their values, layers that show, table cells chosen, controls in use. */
function drawExtras() {
  // The paper shows when it has a size or a background of its own; the master under the page's drawing.
  const frame = model.pageFrame();
  const background = model.masterView ? model.page.background ?? null : model.backgroundOf();
  return {
    ...interaction.extras, hideComments: commentsHidden, diff: comparison, snapLines: view.snapLines(),
    text: model.masterView ? masterText : shownText, shown: (item) => model.shows(item), cells: (o) => drawing.tables.cells(o), control: (o) => drawing.forms.live(o),
    misspelt: settings().autoSpelling ? (text) => misspeltWords(model.masterView ? masterText(text) : shownText(text)) : null,
    frame: frame.fixed || background ? frame : null, background,
    master: model.masterView ? null : { ...model.masterOf(), styles: model.styles, text: shownText },
  };
}

/** Windows metafiles in the drawing, read as GRT draws them and drawn once read. */
let readingPictures = false;
function ensurePictures() {
  if (readingPictures) return;
  const waiting = unreadPictures(model);
  if (!waiting.length) return;
  readingPictures = true;
  readPictures(waiting).finally(() => { readingPictures = false; draw(); });
}

function draw() {
  ensureHyphenation();
  ensurePictures();
  renderer.draw(model, interaction.selection, drawExtras());
  drawing.layers.render(el('layer-tabs'));
  drawing.renderOverlay(el('draw-overlay'));
  drawing.renderPages(el('pages-pane'));
  el('page-count').textContent = model.masterView ? `Master: ${model.page.name}` : `${model.page.name} (${model.current + 1} of ${model.pages.length})`;
  syncText();
  el('empty-state').classList.toggle('hidden', model.nodes.length > 0 || model.objects.length > 0);
  view.drawRulers();
  refresh();
}

function refresh() {
  el('btn-undo').disabled = busy || !undo.canUndo;
  el('btn-redo').disabled = busy || !undo.canRedo;
  el('zoom-label').textContent = `${Math.round(renderer.view.scale * 100)}%`;

  const selected = interaction.selection.size;
  el('btn-delete').disabled = selected === 0;

  const parts = [];
  parts.push(`${model.nodes.length} node${model.nodes.length === 1 ? '' : 's'}`);
  parts.push(`${model.edges.length} link${model.edges.length === 1 ? '' : 's'}`);
  if (selected > 0) parts.push(`${selected} selected`);
  if (model.dirty) parts.push('unsaved changes');
  el('status').textContent = parts.join(' • ');
  el('status-language').textContent = LANGUAGE_NAMES.get(settings().spellLanguage) ?? settings().spellLanguage ?? '';
  toolbars?.refresh();
  properties?.refresh();
}

/** The toolbars, wired once the menus exist. */
let toolbars = null;

// The properties sidebar

let properties = null;

/** What the sidebar shows: the node, the nodes, the connector or, with nothing selected, the diagram. */
function describeSelection() {
  const nodes = [...interaction.selection].map((id) => model.node(id)).filter(Boolean);
  const edges = [...interaction.selection].map((id) => model.edge(id)).filter(Boolean);
  const styles = Object.keys(model.styles).map((k) => [k, k]);
  const set = (mutate) => (value) => change(() => mutate(value));
  if (nodes.length === 1) {
    const node = nodes[0];
    const number = (label, key, row) => ({ label, kind: 'number', value: Math.round(node[key]), row, apply: set((v) => { if (Number.isFinite(v)) model.setNodeBounds(node.id, { ...node, [key]: v }); }) });
    return [
      { title: 'Node', fields: [
        { label: 'Text', kind: 'textarea', value: node.text, apply: set((v) => model.setText(node.id, v)) },
        { label: 'Shape', kind: 'select', value: node.shape, options: SHAPES.map((x) => [x, x]), apply: set((v) => model.setShape([node.id], v)) },
        { label: 'Style', kind: 'select', value: node.style, options: styles, apply: set((v) => model.setStyle([node.id], v)) },
      ] },
      { title: 'Place and size', fields: [number('X', 'x', 'xy'), number('Y', 'y', 'xy'), number('Width', 'w', 'wh'), number('Height', 'h', 'wh')] },
      { title: 'Data', fields: [
        ...Object.entries(node.data ?? {}).slice(0, 30).map(([key, value]) => ({ label: key, value: String(value), apply: set((v) => { node.data = { ...node.data, [key]: v }; model.dirty = true; }) })),
        { label: 'Duration in days', kind: 'number', value: node.data?.duration ?? '', min: 0, step: 0.5, apply: set((v) => { node.data = { ...node.data }; if (v === null) delete node.data.duration; else node.data.duration = String(v); model.dirty = true; }) },
      ] },
      { title: 'Test mode', fields: [
        { label: 'Start here', kind: 'checkbox', value: Boolean(node.data?.start), apply: set((v) => { node.data = { ...node.data }; if (v) node.data.start = 'yes'; else delete node.data.start; model.dirty = true; }) },
        { label: 'On arrival, set', value: node.data?.set ?? '', apply: set((v) => { node.data = { ...node.data }; if (v) node.data.set = v; else delete node.data.set; model.dirty = true; }) },
      ] },
    ];
  }
  if (nodes.length > 1) {
    const ids = nodes.map((n) => n.id);
    const same = (key) => (nodes.every((n) => n[key] === nodes[0][key]) ? nodes[0][key] : '');
    return [{ title: `${nodes.length} nodes`, fields: [
      { label: 'Shape', kind: 'select', value: same('shape'), options: [['', '(mixed)'], ...SHAPES.map((x) => [x, x])], apply: set((v) => v && model.setShape(ids, v)) },
      { label: 'Style', kind: 'select', value: same('style'), options: [['', '(mixed)'], ...styles], apply: set((v) => v && model.setStyle(ids, v)) },
    ] }];
  }
  if (edges.length) {
    const edge = edges[0];
    const ports = PORTS.map((p) => [p, p]);
    return [{ title: edges.length === 1 ? 'Connector' : `${edges.length} connectors`, fields: [
      ...(edges.length === 1 ? [{ label: 'Label', value: edge.label, apply: set((v) => model.setEdgeLabel(edge.id, v)) }] : []),
      { label: 'Routing', kind: 'select', value: edge.routing, options: ROUTINGS.map((r) => [r, r]), apply: set((v) => model.setEdgeRouting(edges.map((e) => e.id), v)) },
      ...(edges.length === 1 ? [
        { label: 'Leaves from', kind: 'select', value: edge.fromPort, options: ports, row: 'ports', apply: set((v) => { edge.fromPort = v; model.dirty = true; }) },
        { label: 'Arrives at', kind: 'select', value: edge.toPort, options: ports, row: 'ports', apply: set((v) => { edge.toPort = v; model.dirty = true; }) },
        // Test mode: a condition and values, written as Grid's formulas, such as coins >= 3 and coins = coins - 3.
        { label: 'Only if', value: edge.data?.if ?? '', apply: set((v) => { edge.data = { ...edge.data }; if (v) edge.data.if = v; else delete edge.data.if; model.dirty = true; }) },
        { label: 'Then set', value: edge.data?.set ?? '', apply: set((v) => { edge.data = { ...edge.data }; if (v) edge.data.set = v; else delete edge.data.set; model.dirty = true; }) },
      ] : []),
    ] }];
  }
  return [{ title: 'Diagram', fields: [
    { label: 'Grid size', kind: 'number', value: model.meta.gridSize, min: 2, max: 100, apply: set((v) => { if (v >= 2) model.meta.gridSize = v; }) },
    { label: 'Snap to the grid', kind: 'checkbox', value: model.meta.snapToGrid, apply: set((v) => { model.meta.snapToGrid = v; }) },
    { label: 'Project starts', value: model.meta.start ?? '', apply: set((v) => { model.meta.start = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; }) },
  ] }];
}

interaction.onChange = () => draw();
interaction.onSelectionChange = () => refresh();
interaction.newRouting = () => settings().defaultRouting;

/** One undo entry per gesture. */
interaction.onCommit = (before) => {
  // A read-only drawing takes back whatever a drag, a key or a command did to it.
  if (readOnly) {
    model.restore(before);
    draw();
    toast(READ_ONLY);
    return;
  }
  // What changed nothing leaves no step to undo.
  const plain = ({ dirty, ...rest }) => JSON.stringify(rest);
  if (plain(before) === plain(model.snapshot())) { model.dirty = before.dirty; refresh(); return; }
  undo.past.push(before);
  if (undo.past.length > undo.limit) undo.past.shift();
  undo.future.length = 0;
  refresh();
};

interaction.onEditText = (id) => (readOnly ? toast(READ_ONLY) : editText(id));

// A press on a container's mark opens or closes it.
canvas.addEventListener('click', (event) => {
  const mark = event.target.closest?.('[data-toggle]');
  if (mark && model.node(mark.dataset.toggle)) change(() => toggleContainer(model, mark.dataset.toggle));
});

// Text editing

function editText(id) {
  const node = model.node(id);
  if (!node) return;

  const input = el('text-editor');
  const scale = renderer.view.scale;

  // Positioned inside .workspace, which the canvas fills exactly; a field is typed around as a word in brackets.
  const typed = editableText(node.text);
  input.value = typed.text;
  const fit = () => { input.rows = input.value.split('\n').length; };
  fit();
  input.oninput = fit;
  input.dataset.node = id;
  input.style.left = `${(node.x - renderer.view.x) * scale}px`;
  input.style.top = `${(node.y + node.h / 2 - 14 - renderer.view.y) * scale}px`;
  input.style.width = `${node.w * scale}px`;
  input.classList.remove('hidden');
  input.focus();
  input.select();

  const before = model.snapshot();

  const finish = (keep) => {
    input.classList.add('hidden');
    input.onblur = null;
    input.onkeydown = null;
    const text = storedText(input.value, typed.marks);
    if (keep && text !== node.text) {
      model.setText(id, text);
      interaction.onCommit(before);
    }
    draw();
  };

  input.onblur = () => finish(true);
  input.onkeydown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); finish(true); }
    else if (event.key === 'Escape') finish(false);
    else if (!event.ctrlKey && !event.metaKey && !event.altKey && [...event.key].length === 1) autocorrectTyped(input, event);
    event.stopPropagation();
  };
}

/** AutoCorrect while a node's text is typed: the word just ended put right, as Tools › AutoCorrect Options sets it. */
function autocorrectTyped(input, event) {
  const at = input.selectionStart ?? input.value.length;
  if (at !== (input.selectionEnd ?? at)) return;
  const { options, table } = autocorrectSettings(settings().autocorrect);
  if (!options.whileTyping) return;
  const fix = correctOnType(input.value.slice(0, at), event.key, options, table);
  if (!fix) return;
  event.preventDefault();
  input.value = input.value.slice(0, at - fix.remove) + fix.insert + input.value.slice(at);
  const caret = at - fix.remove + fix.insert.length;
  input.setSelectionRange?.(caret, caret);
}

// Tools › Automatic Spell Checking: what the dictionary said about each node's text, asked for a few at a time.
const spellingFound = new Map();
const spellingWanted = new Set();
let spellingTimer = null;
/** The language spelling goes by: the drawing's when the program has its dictionary, else the program's own. */
function spellLanguage() {
  const own = model.meta.language;
  if (own === 'zxx') return null;
  if (own && /^(it|en)\b/.test(own)) return own.includes('-') ? own : { it: 'it-IT', en: 'en-US' }[own];
  return settings().spellLanguage;
}
function misspeltWords(text) {
  if (!settings().autoSpelling || typeof text !== 'string' || !text.trim()) return null;
  const lang = spellLanguage();
  if (!lang) return null;
  const key = `${lang}|${text}`;
  if (spellingFound.has(key)) return spellingFound.get(key);
  if (text.length <= 4000 && spellingWanted.size < 5000) {
    spellingWanted.add(text);
    clearTimeout(spellingTimer);
    spellingTimer = setTimeout(checkSpellingNow, 120);
  }
  return null;
}
async function checkSpellingNow() {
  const lang = spellLanguage();
  if (spellingFound.size > 100_000) spellingFound.clear();
  for (const text of [...spellingWanted].slice(0, 400)) {
    spellingWanted.delete(text);
    const wrong = await spellChecker.misspelled(text, lang).catch(() => []);
    spellingFound.set(`${lang}|${text}`, new Set(wrong.map((w) => w.word)));
  }
  if (settings().autoSpelling) draw();
  if (spellingWanted.size) spellingTimer = setTimeout(checkSpellingNow, 0);
}

// Tools › Language › Hyphenation: the patterns of the drawing's language, read once from the program.
const hyphenationPatterns = new Map();
let hyphenationLang = null;
const hyphenationLanguage = () => (model.meta.language && model.meta.language !== 'zxx' ? model.meta.language : settings().spellLanguage);
/** Reads the patterns once a shape asks for hyphenation, and again when the drawing's language changes. */
function ensureHyphenation() {
  if (hyphenationLang === hyphenationLanguage() || !model.nodes.some((n) => n.textLook?.hyphenate)) return;
  loadHyphenation().then(() => draw());
}
async function loadHyphenation() {
  const lang = hyphenationLanguage();
  hyphenationLang = lang;
  if (!hyphenationPatterns.has(lang)) {
    const text = await window.__TAURI__?.core.invoke('hyphenation_patterns', { lang }).catch(() => null);
    hyphenationPatterns.set(lang, typeof text === 'string' && text.length < 2_000_000 ? parsePatterns(text) : null);
  }
  const compiled = hyphenationPatterns.get(lang);
  useBreaks(compiled ? (word) => breakPoints(word, compiled) : null);
}

/** Insert › Field while a node's text is typed: the field goes in at the caret, as a word in brackets until the text is kept. */
function insertFieldTyped(kind, mark) {
  const input = el('text-editor');
  if (input.classList.contains('hidden')) return false;
  const { text } = editableText(mark);
  const at = input.selectionStart ?? input.value.length;
  input.value = `${input.value.slice(0, at)}${text}${input.value.slice(input.selectionEnd ?? at)}`;
  input.setSelectionRange?.(at + text.length, at + text.length);
  input.focus();
  return true;
}

// Editing commands

/** A change as one step to undo; a change that says false made none, and leaves no step. */
function change(mutate) {
  if (readOnly) { toast(READ_ONLY); return; }
  const before = model.snapshot();
  if (mutate() === false) {
    model.restore(before);
    return;
  }
  interaction.onCommit(before);
  draw();
}

function addNode() {
  change(() => {
    let x = Math.round(renderer.view.x + 80);
    let y = Math.round(renderer.view.y + 80);
    // A node already there would hide the new one.
    while (model.nodes.some((n) => n.x === x && n.y === y)) {
      x += 24;
      y += 24;
    }
    const node = model.addNode({ x, y });
    interaction.selection = new Set([node.id]);
  });
}

function deleteSelection() {
  const ids = [...interaction.selection];
  if (ids.length === 0) return;

  change(() => {
    const nodeIds = ids.filter((id) => model.node(id));
    const edgeIds = ids.filter((id) => model.edge(id));
    if (nodeIds.length > 0) model.deleteNodes(nodeIds);
    if (edgeIds.length > 0) model.deleteEdges(edgeIds);
    interaction.selection.clear();
  });
}

function step(direction) {
  if (readOnly) { toast(READ_ONLY); return; }
  if (direction > 0 ? undo.redo() : undo.undo()) {
    interaction.selection.clear();
    draw();
  }
}

function applyToSelection(kind, value) {
  if (!value) return;
  const ids = [...interaction.selection];
  if (ids.length === 0) {
    toast('Select something first');
    return;
  }

  change(() => {
    if (kind === 'shape') model.setShape(ids, value);
    else if (kind === 'style') model.setStyle(ids, value);
    else if (kind === 'routing') model.setEdgeRouting(ids, value);
  });
}

function runLayout() {
  change(() => {
    for (const [id, point] of treeLayout(model)) {
      const node = model.node(id);
      if (node) { node.x = point.x; node.y = point.y; }
    }
  });
  renderer.fit(model);
  draw();
  toast('Arranged as a tree');
}

function runValidation() {
  const { dangling, unreachable, cyclic } = model.validate();
  const problems = [];

  if (dangling.length > 0) {
    problems.push(`${dangling.length} connector(s) point at a node that no longer exists`);
  }
  if (unreachable.length > 0) {
    problems.push(`${unreachable.length} node(s) cannot be reached from any starting point`);
  }
  if (cyclic) {
    problems.push('Every node is part of a cycle; normal for a state machine, '
      + 'unusual for a flowchart');
  }

  showPanel('Check', problems.length === 0
    ? '<p class="fp-note" style="margin-top:0">Nothing to report.</p>'
    : `<ul class="problem-list">${problems.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
       <p class="fp-note">Reported, not enforced: a half-built diagram is a normal
       thing to have.</p>`);
}

// Files

function newDocument() {
  model = new GraphModel();
  file = { format: 'grt', losses: [], confirmed: false, password: null };
  signedPackage = null;
  undo = new UndoStack(model);
  keeper.watch(model);
  interaction.attach(model);
  view.apply();
  renderer.view = { x: 0, y: 0, scale: 1 };
  renderer.applyView();
  document.title = 'GRT Graphs';
  draw();
}

/** New and Open drop the current document: ask first if it has unsaved work. */
async function newDocumentConfirmed() {
  if (await keeper.confirmLeave()) newDocument();
}

async function openConfirmed(path) {
  if (await keeper.confirmLeave()) await openPath(path);
}

/** Reads a diagram into the program, without naming it. */
async function loadGraph(path, password = null) {
  const parts = await readDocument(path, password);
  const raw = parts['content/main.json'];
  if (!raw) throw new Error('This document has no graph content');

  model = new GraphModel(JSON.parse(raw));
  undo = new UndoStack(model);
  keeper.watch(model);
  interaction.attach(model);
  view.apply();
  renderer.fit(model);
  draw();
}

async function openPath(path) {
  const format = formatOf(path);
  // A graph generated or transformed by a script comes back in as JSON.
  if (format === 'json') {
    await importJsonFrom(path);
    return;
  }
  if (format !== 'grt') {
    await importDocument(path, format);
    return;
  }

  const opened = await withPassword(baseName(path), (password) => loadGraph(path, password));
  if (!opened) return;
  model.path = path;
  file = { format: 'grt', losses: [], confirmed: false, password: opened.password };
  signedPackage = null;
  document.title = `${baseName(path)} - GRT Graphs`;
  toast(`Opened ${baseName(path)}`);
}

/** Reads a drawing in another program's format, and says what did not come across. */
async function importDocument(path, given) {
  const template = isTemplate(given);
  const format = baseFormat(given);
  if (!['odg', 'fodg', 'canvas', 'mov', ...OLD_DRAWING_EXTENSIONS, ...PICTURE_EXTENSIONS].includes(format)) throw new Error(`GRT Graphs does not open .${format} files`);
  let signed = null;
  const opened = await withPassword(baseName(path), async (password) => {
    if (format === 'odg') {
      const pkg = await readPackage(path, { password });
      const read = readOdg(pkg);
      signed = await noteSignatures(pkg, read.losses, settings());
      return read;
    }
    if (format === 'fodg') return readOdg(await readText(path));
    if (OLD_DRAWING_EXTENSIONS.includes(format)) return readOldDrawing(format, { bytes: () => readBytes(path), package: () => readPackage(path) }, { readOdg });
    if (format === 'mov' || PICTURE_EXTENSIONS.includes(format)) return readPictureOrFilm(path, format);
    return readCanvas(await readText(path));
  });
  if (!opened) return;
  const result = opened.value;

  model = new GraphModel(result.document);
  signedPackage = template ? null : signed;
  // A template starts a new drawing: nothing is saved back into it unless asked.
  model.path = template ? null : path;
  file = template ? { format: 'grt', losses: [], confirmed: false, password: null } : { format, losses: result.losses.lines(), confirmed: false, password: opened.password };
  undo = new UndoStack(model);
  keeper.watch(model);
  interaction.attach(model);
  view.apply();
  renderer.fit(model);
  draw();
  document.title = template ? `Untitled, from ${baseName(path)} - GRT Graphs` : `${baseName(path)} - GRT Graphs`;

  if (result.losses.empty) {
    toast(`Opened ${baseName(path)}`);
    return;
  }
  await showPanel(`Opened ${escapeHtml(baseName(path))}`, `
    <p class="fp-note" style="margin-top:0">${model.nodes.length} node(s), ${model.edges.length} connector(s).
    What follows did not come across, listed rather than dropped quietly.</p>
    ${result.losses.html()}
    <p class="fp-note">Saving over the file would lose these for good, so it
    asks first; saving as a GRT document keeps everything that did come across.</p>`);
}

/** Opens a recovery copy as the document it was, with its changes unsaved. */
async function openRecovered(copy, meta) {
  const opened = await withPassword(meta.name || 'Untitled', (password) => loadGraph(copy, password));
  // Without its password the copy stays where it is, offered again next time.
  if (!opened) throw new Error('the copy is kept for next time');
  signedPackage = null;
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
  document.title = `${name} (recovered) - GRT Graphs`;
  refresh();
  toast(`Recovered ${name}: save it to keep the changes`);
}

function documentParts() {
  const manifest = {
    kind: 'graphs',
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
  odg: 'OpenDocument drawing (.odg)',
  canvas: 'JSON Canvas (.canvas)',
  fodg: 'Flat OpenDocument drawing (.fodg)',
  otg: 'OpenDocument drawing template (.otg)',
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
      ${passwordFields(file.password, problem)}
      <p class="fp-note">A GRT document keeps everything this program can do.
      OpenDocument drawings open in LibreOffice Draw, canvases in Obsidian; what
      they cannot hold is said before anything is written. Canvases and flat
      .fodg files cannot carry a password.</p>`, 'Choose file');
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
    const chosen = await pickToSave(withExtension(model.path ?? 'diagram', format), FILTERS[format], 'Save diagram');
    return chosen ? { path: withExtension(chosen, format), format, password: protection.password } : null;
  }
}

/** Writes the diagram in a format, and says what that format could not hold. */
async function writeAs(path, format, password = null, agree = null) {
  if (format === 'grt') {
    await writeDocument(path, documentParts(), password);
    return [];
  }
  const json = model.toJSON();
  // The options of View the drawing shows with, as Draw writes them with every drawing.
  json.meta.view = Object.fromEntries(DOCUMENT_VIEW.map((key) => [key, view.option(key)]));
  if (format === 'odg' || format === 'otg') {
    const { entries, losses } = writeOdg(json, { fileName: baseName(path) });
    if (agree && !await agree(losses)) return null;
    await writePackage(path, format === 'otg' ? asTemplate(entries, format) : entries, { protection: PROTECTION[format], password });
    return losses.lines();
  }
  const { text, losses } = format === 'fodg' ? writeOdg(json, { flat: true, fileName: baseName(path) }) : writeCanvas(model.shownCopy({ every: true, masters: true, fields: shownText }).toJSON());
  if (agree && !await agree(losses)) return null;
  await writeText(path, text);
  return losses.lines();
}

// The diagram as text, kept in step with the drawing both ways.

let textTimer = null;
function syncText() {
  const panel = el('diagram-text');
  const area = el('diagram-source');
  if (panel.hidden || document.activeElement === area) return;
  const text = toMermaid(model);
  if (area.value !== text) area.value = text;
}

function toggleDiagramText() {
  const panel = el('diagram-text');
  panel.hidden = !panel.hidden;
  syncText();
  if (!panel.hidden) el('diagram-source').focus();
}

el('diagram-source').addEventListener('input', () => {
  clearTimeout(textTimer);
  textTimer = setTimeout(() => {
    try {
      const before = model.snapshot();
      const { added, removed } = applyMermaid(model, el('diagram-source').value);
      interaction.onCommit(before);
      renderer.draw(model, interaction.selection, drawExtras());
      refresh();
      el('diagram-status').textContent = `${model.nodes.length} node(s), ${model.edges.length} line(s)${added ? `; ${added} new` : ''}${removed ? `; ${removed} taken out` : ''}`;
    } catch (error) {
      el('diagram-status').textContent = error.message;
    }
  }, 500);
});
el('diagram-source').addEventListener('blur', () => syncText());

/** Another drawing as a document, for comparing with it or taking its pages; null when its password is not given. */
async function readDrawingAt(path) {
  const format = formatOf(path);
  if (format === 'grt') {
    const opened = await withPassword(baseName(path), (password) => readDocument(path, password));
    return opened ? JSON.parse(opened.value['content/main.json'] ?? '{}') : null;
  }
  if (format === 'fodg') return readOdg(await readText(path)).document;
  if (format === 'odg' || format === 'otg') return readOdg(await readPackage(path)).document;
  if (format === 'canvas') return readCanvas(await readText(path)).document;
  if (OLD_DRAWING_EXTENSIONS.includes(format)) return (await readOldDrawing(format, { bytes: () => readBytes(path), package: () => readPackage(path) }, { readOdg })).document;
  if (format === 'mov' || PICTURE_EXTENSIONS.includes(format)) return (await readPictureOrFilm(path, format)).document;
  throw new Error(`Drawings are read from .grt, .odg and .canvas files here, not .${format}`);
}

/** A picture file as a drawing of one page holding it, or a QuickTime film kept in one and never played, as Draw opens them. */
async function readPictureOrFilm(path, format) {
  const losses = new Losses();
  const bytes = await readBytes(path);
  if (format === 'mov') {
    // A film past the size a drawing holds is linked by its path, which GRT never follows.
    const media = cleanMedia(bytes.length > MEDIA_LIMIT ? { link: path, mime: 'video/quicktime', name: baseName(path) } : { resource: `data:video/quicktime;base64,${toBase64(bytes)}`, mime: 'video/quicktime', name: baseName(path) });
    const object = { id: 'o1', kind: 'media', x: 0, y: 0, w: 480, h: 270, rotation: 0, z: 1, name: baseName(path), media };
    losses.add('Films, kept in the drawing and never played by GRT');
    return { document: { version: 1, type: 'graphs', nodes: [], edges: [], pages: [{ name: 'Page 1', nodes: [], edges: [], objects: [object], comments: [] }], meta: { gridSize: 10, snapToGrid: true } }, losses };
  }
  const picture = await readPicture(bytes, path);
  for (const note of picture.notes) losses.add(note);
  return { document: pictureDrawing(picture), losses };
}

/** Tools, Compare Diagram: what changed from an older version, marked on the drawing until cleared. */
async function compareDiagram() {
  const path = await pickToOpen(FILTERS.diagrams, 'Compare with an older version');
  if (!path) return;
  const other = await readDrawingAt(path);
  if (!other) return;
  comparison = compareDiagrams(model, other);
  draw();
  if (isSame(comparison)) {
    comparison = null;
    draw();
    toast('No differences: the two diagrams are the same');
    return;
  }
  const c = comparison;
  toast(`${c.added.size} added, ${c.changed.size} changed, ${c.moved.size} moved, ${c.removed.length} taken away; ${c.addedEdges.size + c.changedEdges.size + c.removedEdges.length} line(s) differ. Tools, Clear Comparison removes the marks.`);
}

/** File, Inspect Document: what the diagram carries, and a clean copy without what is ticked. */
async function inspectDiagram() {
  const out = await inspect(graphFindings(model), { toast });
  if (!out) return;
  const confirmed = await showPanel('Clean copy', `
    <div class="form-grid"><label for="ic-format">Format</label>
    <select id="ic-format" data-field="format"><option value="odg">OpenDocument drawing (.odg)</option><option value="grt">GRT diagram (.grt)</option></select></div>`, 'Choose file');
  if (!confirmed) return;
  const { format } = readFields();
  const base = model.path ? model.path.replace(/(\.[^./\\]+)?$/, '-clean') : 'diagram-clean';
  const path = await pickToSave(withExtension(base, format), FILTERS[format], 'Write the clean copy to');
  if (!path) return;
  const copy = cleanGraphCopy(model, out);
  if (format === 'grt') {
    const parts = documentParts();
    parts['content/main.json'] = `${JSON.stringify(copy, null, 2)}\n`;
    await writeDocument(path, parts, null);
  } else await writePackage(path, writeOdg(copy).entries, {});
  toast(`Wrote the clean copy as ${baseName(path)}`);
}

/** Saves the diagram; silent, it asks and reports nothing. Resolves false when nothing was saved. */
/** A copy written elsewhere, the diagram open staying as it is; a template is one such copy. */
/** Asks about what a format cannot hold before the file is touched, once for each kind of thing; those agreed to are added to the set. */
function agreeing(format, { agreed = new Set(), silent = false } = {}) {
  return async (losses) => {
    const fresh = losses.list().filter((l) => !agreed.has(l.what));
    if (!fresh.length) return true;
    if (silent) return false;
    const choice = await showChoice(`Save as ${FORMAT_NAMES[format] ?? format}?`, `<p>This format cannot hold these; they would stay out of the file:</p>${losses.html()}`, [
      { id: 'cancel', label: 'Cancel', primary: true }, { id: 'save', label: 'Save without them' },
    ]);
    if (choice !== 'save') return false;
    for (const l of fresh) agreed.add(l.what);
    return true;
  };
}

async function saveCopy(preferred = null) {
  const chosen = await chooseSaveTarget(preferred);
  if (!chosen) return;
  const lost = await writeAs(chosen.path, chosen.format, canProtect(chosen.format) ? chosen.password : null, agreeing(chosen.format));
  if (lost === null) return;
  toast(lost.length > 0 ? `Saved a copy as ${baseName(chosen.path)}, without: ${lost.join('; ')}` : `Saved a copy as ${baseName(chosen.path)}`);
}

async function save(forceDialog, { silent = false } = {}) {
  let path = forceDialog ? null : model.path;
  let format = file.format;
  let password = file.password;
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
  const agreed = new Set(path === model.path && format === file.format ? file.agreed ?? [] : []);
  const lost = await writeAs(path, format, password, agreeing(format, { agreed, silent }));
  if (lost === null) return false;
  // The file written, which the drawing now is, carries no signature.
  signedPackage = null;

  const sameFile = path === model.path && format === file.format;
  model.path = path;
  file = sameFile ? { ...file, password, agreed } : { format, losses: [], confirmed: false, password, agreed };
  model.dirty = keeper.revision !== revision;
  undo.markSaved();
  document.title = `${baseName(path)} - GRT Graphs`;
  refresh();
  if (!silent) toast(lost.length > 0 ? `Saved ${baseName(path)}, without: ${lost.join('; ')}` : `Saved ${baseName(path)}`);
  await keeper.saved();
  return true;
}

/**
 * Replaces the open document, laying it out when it arrives without
 * positions.
 */
function loadDocument(imported, path) {
  const positionless = imported.nodes.every((n) => n.x === undefined);

  model = new GraphModel(imported);
  model.path = path;
  file = { format: 'grt', losses: [], confirmed: false, password: null };
  undo = new UndoStack(model);
  interaction.attach(model);
  view.apply();

  if (positionless) {
    for (const [id, point] of treeLayout(model)) {
      const node = model.node(id);
      if (node) { node.x = point.x; node.y = point.y; }
    }
  }
  model.dirty = true;
  keeper.watch(model);

  renderer.fit(model);
  draw();
  return positionless;
}

async function importJsonFrom(path) {
  // Not named `document`: that would shadow the page's own document object,
  // and the title assignment below would land on the parsed JSON instead.
  const imported = JSON.parse(await readText(path));
  if (!imported || !Array.isArray(imported.nodes)) {
    throw new Error('That JSON does not describe a graph');
  }

  // Imported, not opened: Save asks where to put it.
  const positionless = loadDocument(imported, null);

  document.title = `${baseName(path)} - GRT Graphs`;
  toast(positionless
    ? `Imported ${imported.nodes.length} node(s) and arranged them`
    : `Imported ${baseName(path)}`);
}

/** How the diagram was last printed, kept while the program runs. */
let printSetup = { mode: 'fit', size: 'A4', orientation: 'landscape', margin: 10 };

async function printDiagram() {
  document.activeElement?.blur?.();
  printSetup = await printPreview({
    title: 'Print',
    setup: printSetup,
    controls: (s) => `
      <label>Print<select data-print-field="mode">
        <option value="fit"${s.mode !== 'tiled' ? ' selected' : ''}>On one page</option>
        <option value="tiled"${s.mode === 'tiled' ? ' selected' : ''}>At full size, across pages</option>
      </select></label>
      ${pageControls(s, { margins: true })}`,
    build: (s) => printablePages(exported(true), s),
  });
}

async function exportDocument() {
  const pictures = Object.entries(PICTURE_EXPORTS).filter(([ext]) => !['svg', 'png'].includes(ext))
    .map(([ext, name]) => `<option value="${ext}">${name}: ${RASTER_EXPORTS.has(ext) ? 'image' : ext === 'eps' ? 'vector, for print shops' : ext === 'svgz' ? 'vector, compressed SVG' : 'vector, for Windows programs'}</option>`).join('');
  const confirmed = await showPanel('Export', `
    <div class="form-grid">
      <label for="ex-format">Format</label>
      <select id="ex-format" data-field="format">
        <option value="svg">SVG: vector, opens anywhere</option>
        <option value="png">PNG: image</option>
        <option value="pdf">PDF: vector, for printing</option>
        ${pictures}
        <option value="json">JSON: the full document</option>
        <option value="json-logic">JSON: logic only, for a game</option>
      </select>
      <label for="ex-scale">Image scale</label>
      <input id="ex-scale" type="number" data-field="scale" min="1" max="8" step="1" value="2" />
    </div>
    <p class="fp-note">
      The SVG is built from the document rather than from what is on screen, so
      it carries no selection state, no editing attributes, no software name and
      no date. The PDF puts each page of the drawing on the paper Print uses,
      fitted inside its margins, through the suite's shared print engine, which is
      the same code that clears metadata in GRT Read. Images and the vector formats
      other than PDF hold the page on screen; the scale sets an image's pixels.
      Logic-only JSON drops coordinates and colours, so a game does not have to
      read presentation to find the data on a node.
    </p>`, 'Choose file');
  if (!confirmed) return;

  const { format, scale } = readFields();
  const extension = format.startsWith('json') ? 'json' : format;
  const path = await pickToSave(
    withExtension(model.path, extension), FILTERS[extension], 'Export to',
  );
  if (!path) return;

  if (format === 'svg') {
    await writeText(path, toSvg(exported()));
  } else if (format === 'pdf') {
    // Through the shared engine, so the metadata clearing is the same code
    // GRT Read uses.
    const report = { replaced: 0 };
    // A page of the PDF for each page of the drawing.
    const printed = exported(true);
    const files = [];
    const frame = printed.pageFrame();
    for (let i = 0; i < printed.pages.length; i += 1) {
      printed.goToPage(i);
      files.push(await renderToPdf(onPaper(toPrintPage(printed, { page: true }), printSetup, frame), { report }));
    }
    await writeBytes(path, files.length === 1 ? files[0] : await mergePdfPages(files));
    if (report.replaced > 0) {
      toast(`Exported ${baseName(path)}, ${report.replaced} character(s) the PDF font cannot draw, replaced; printing to PDF keeps them`, true);
      return;
    }
  } else if (format === 'png') {
    await writeBytes(path, await toPng(toSvg(exported()), Math.max(1, scale || 2)));
  } else if (PICTURE_EXPORTS[format]) {
    // The page on screen, as pixels at the scale asked or as the print engine's shapes.
    const { bytes, losses } = await exportPicture(format, {
      svg: () => toSvg(exported()),
      page: () => toPrintPage(exported(true)),
      pixels: async (dpi) => decodePixels(await toPng(toSvg(exported()), dpi / 96), 'image/png'),
      decode: (picture) => decodePixels(picture, picture[0] === 0xFF ? 'image/jpeg' : 'image/png'),
    }, { dpi: 96 * Math.max(1, scale || 2) });
    await writeBytes(path, bytes);
    if (losses.length) {
      toast(`Exported ${baseName(path)}; ${losses.join('; ')}`, true);
      return;
    }
  } else {
    await writeText(path, toJson(model, { logicOnly: format === 'json-logic' }));
  }

  toast(`Exported ${baseName(path)}`);
}

// Test mode

const shown = (value) => (value === null || value === undefined ? '' : typeof value === 'object' ? String(value.first ?? '') : String(value));

/** Walks the diagram from the node chosen, or the start, offering the answers whose condition holds. */
async function testMode() {
  const start = startNode(model, [...interaction.selection].find((id) => model.node(id)));
  if (!start) { toast('There is nothing to walk yet'); return; }
  let state = { node: start, variables: arrive(model, start, new Map()) };
  const trail = [];
  for (let n = 0; n < 10000; n += 1) {
    interaction.selection = new Set([state.node]);
    draw();
    const node = model.node(state.node);
    const choices = choicesAt(model, state.node, state.variables);
    const open = choices.filter((c) => c.open);
    const values = [...state.variables].map(([k, v]) => `<li><code>${escapeHtml(k.toLowerCase())}</code> = ${escapeHtml(shown(v))}</li>`).join('');
    const mistakes = choices.filter((c) => c.error).map((c) => `<li>The condition of “${escapeHtml(c.label)}” is a mistake: ${escapeHtml(c.error)}</li>`).join('');
    const picked = await showChoice('Test mode', `<p class="test-words">${escapeHtml(node?.text || '(no words)')}</p>
      ${!choices.length ? '<p class="hint">The end: nothing leads on from here.</p>' : !open.length ? '<p class="hint">Stuck: no answer is open here.</p>' : ''}
      ${mistakes ? `<ul class="problem-list">${mistakes}</ul>` : ''}${values ? `<ul class="test-values">${values}</ul>` : ''}`, [
      ...open.map((c, i) => ({ id: `c${i}`, label: c.label, primary: i === 0 })),
      ...(trail.length ? [{ id: 'back', label: 'Back' }] : []),
      { id: 'stop', label: open.length ? 'Stop' : 'Close', primary: !open.length },
    ]);
    if (!picked || picked === 'stop') break;
    if (picked === 'back') { state = trail.pop(); continue; }
    trail.push(state);
    state = take(model, open[Number(picked.slice(1))].edge, state.variables);
  }
  draw();
}

/** Every way through, each answer taken in turn: where the walks end, where they get stuck, and conditions that are mistakes. */
async function checkWays() {
  const start = startNode(model, [...interaction.selection].find((id) => model.node(id)));
  if (!start) { toast('There is nothing to walk yet'); return; }
  const report = explore(model, start);
  const name = (id) => escapeHtml(model.node(id)?.text || id);
  const list = (map) => [...map].map(([id, times]) => `<li>${name(id)}${times > 1 ? ` (${times} ways)` : ''}</li>`).join('');
  interaction.selection = new Set([...report.stuck.keys()]);
  draw();
  await showPanel('Every way through', `<p>${report.paths} way(s) walked from “${name(start)}”${report.cut ? ', and more not walked: the diagram has too many' : ''}.</p>
    <h3>Endings</h3>${report.endings.size ? `<ul>${list(report.endings)}</ul>` : '<p class="hint">None.</p>'}
    <h3>Stuck, with no answer open</h3>${report.stuck.size ? `<ul class="problem-list">${list(report.stuck)}</ul>` : '<p class="hint">Nowhere.</p>'}
    ${report.mistakes.size ? `<h3>Conditions that are mistakes</h3><p>${report.mistakes.size} connector(s).</p>` : ''}
    ${report.loops ? `<p class="hint">${report.loops} time(s) a walk came back to a node it had passed, and went no further round.</p>` : ''}`);
}

// Mind maps

/** Tab: a child of the node chosen, the map laid out again, its words to type. */
function mindChild() {
  const id = [...interaction.selection].find((x) => model.node(x));
  if (!id) return false;
  let made = null;
  change(() => { made = addChild(model, id); mindMapLayout(model, made); interaction.selection = new Set([made]); });
  if (made) editText(made);
  return true;
}

/** Enter: a sibling after the node chosen, the map laid out again. */
function mindSibling() {
  const id = [...interaction.selection].find((x) => model.node(x));
  if (!id) return false;
  let made = null;
  change(() => { made = addSibling(model, id); mindMapLayout(model, made); interaction.selection = new Set([made]); });
  if (made) editText(made);
  return true;
}

/** A list, as Notes writes one, turned into a mind map. */
async function mapFromList() {
  if (!await showPanel('Mind map from a list', `<p class="fp-note" style="margin-top:0">One item a line; indent with spaces or tabs, or start with - or *, to make children.</p>
    <textarea data-field="list" rows="12" spellcheck="false" style="width:100%;font:12px ui-monospace,monospace"></textarea>`, 'Make the map')) return;
  const { list } = readFields();
  if (!list?.trim()) return;
  if (!await keeper.confirmLeave()) return;
  loadDocument(listToMap(list), null);
  toast(`A map of ${model.nodes.length} node(s)`);
}

/** The map from the node chosen, or from its root, as a list Notes and any Markdown editor take. */
async function listFromMap() {
  const id = [...interaction.selection].find((x) => model.node(x)) ?? startNode(model);
  if (!id) { toast('There is no map to write'); return; }
  const text = mapToList(model, id);
  await showPanel('The map as a list', `<p class="fp-note" style="margin-top:0">Copy it into a note.</p>
    <textarea data-field="list" rows="14" readonly style="width:100%;font:12px ui-monospace,monospace">${escapeHtml(text)}</textarea>`);
}

// The graph of a vault

const GRAPH_LIMIT = 3000;

/** A vault's notes and their links as a diagram: all of them, or those around one note. */
async function openNotesGraph() {
  const root = await pickFolder('Choose a vault, a folder of Markdown notes');
  if (!root) return;
  const { notes } = await readMarkdownLinks(root);
  if (!notes.length) { toast('There are no Markdown notes in that folder'); return; }
  const titles = [...new Set(notes.map((n) => n.title))].sort((a, b) => a.localeCompare(b));
  const confirmed = await showPanel('Graph of the notes', `
    <p class="fp-note" style="margin-top:0">${notes.length} note(s). Leave the note empty for all of them.</p>
    <label>Around the note<input type="text" data-field="center" list="graph-titles" autocomplete="off" /></label>
    <datalist id="graph-titles">${titles.slice(0, 5000).map((t) => `<option value="${escapeHtml(t)}"></option>`).join('')}</datalist>
    <label>Links away<select data-field="depth"><option value="1">1</option><option value="2" selected>2</option><option value="3">3</option></select></label>`, 'Draw');
  if (!confirmed) return;
  const { center, depth } = readFields();
  const index = new Map(notes.map((n) => [n.title.toLowerCase(), n.path]));
  let graph = linkGraph(notes, (title) => index.get(title.toLowerCase()) ?? null);
  const start = center?.trim() ? index.get(center.trim().toLowerCase()) : null;
  if (center?.trim() && !start) { toast(`There is no note called ${center.trim()}`); return; }
  if (start) graph = around(graph, start, Number(depth) || 2);
  if (graph.nodes.length > GRAPH_LIMIT) {
    // The most linked notes are kept, so what is drawn is still the vault's shape.
    const degree = new Map();
    for (const e of graph.edges) { degree.set(e.from, (degree.get(e.from) ?? 0) + 1); degree.set(e.to, (degree.get(e.to) ?? 0) + 1); }
    const kept = new Set([...graph.nodes].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0)).slice(0, GRAPH_LIMIT).map((n) => n.id));
    graph = { nodes: graph.nodes.filter((n) => kept.has(n.id)), edges: graph.edges.filter((e) => kept.has(e.from) && kept.has(e.to)) };
    toast(`The ${GRAPH_LIMIT} most linked notes are drawn`);
  }
  const positions = forceLayout(graph, { spacing: 110 });
  const ids = new Map(graph.nodes.map((n, i) => [n.id, `n${i + 1}`]));
  // Only titles go into the diagram: the folder's path, which names the person, stays out.
  const doc = {
    version: 1, type: 'graphs',
    nodes: graph.nodes.map((n) => {
      const w = Math.min(220, Math.max(60, [...n.title].length * 7 + 24));
      const p = positions.get(n.id);
      return { id: ids.get(n.id), text: n.title, shape: n.id === start ? 'round-rectangle' : 'ellipse', x: Math.round(p.x - w / 2), y: Math.round(p.y - 18), w, h: 36, data: {} };
    }),
    edges: graph.edges.map((e, i) => ({ id: `e${i + 1}`, from: ids.get(e.from), to: ids.get(e.to), fromPort: 'auto', toPort: 'auto', routing: 'straight', label: '', waypoints: [], data: {} })),
    meta: { gridSize: 10, snapToGrid: false },
  };
  if (!await keeper.confirmLeave()) return;
  loadDocument(doc, null);
  toast(`${doc.nodes.length} note(s) and ${doc.edges.length} link(s)`);
}

// Import from Mermaid

/** Mermaid arrives as text far more often than as a file. */
async function importMermaid(initialText = '') {
  const confirmed = await showPanel('Import Mermaid', `
    <p class="fp-note" style="margin-top:0">
      Paste a <code>graph</code> or <code>flowchart</code> diagram. Mermaid text
      carries no positions, so the result is arranged with the tree layout on
      arrival.
    </p>
    <textarea data-field="source" rows="10" spellcheck="false"
      style="width:100%;font:12px ui-monospace,monospace;background:var(--bg-sunken);
             color:var(--text);border:1px solid var(--border);border-radius:5px;padding:8px"
      placeholder="graph TD&#10;  A[Start] --> B{Choice}&#10;  B --&gt;|yes| C[Done]"
    >${escapeHtml(initialText)}</textarea>
    <p class="fp-note">
      Subgraphs come in as ordinary nodes: container nodes are deferred by
      design, so the grouping is lost but nothing else is.
    </p>`, 'Import');
  if (!confirmed) return;

  const { source } = readFields();
  if (!source?.trim()) return;

  const parsed = parseMermaid(source);
  if (!await keeper.confirmLeave()) return;
  loadDocument(parsed, null);
  toast(`Imported ${model.nodes.length} node(s) from Mermaid`);
}

// Settings

async function openSettings() {
  const current = settings();
  const option = (value, label, selected) =>
    `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`;

  const confirmed = await showPanel('Settings', `
    <div class="setting">
      <span class="label">Theme
        <span class="hint">System follows the desktop, live.</span>
      </span>
      <select data-field="theme">
        ${THEMES.map((t) => option(t.id, t.label, current.theme)).join('')}
      </select>
    </div>
    <div class="setting">
      <span class="label">Snap to grid</span>
      <input type="checkbox" data-field="snapToGrid" ${current.snapToGrid ? 'checked' : ''} />
    </div>
    <div class="setting">
      <span class="label">Show the grid</span>
      <input type="checkbox" data-field="showGrid" ${current.showGrid ? 'checked' : ''} />
    </div>
    <div class="setting">
      <span class="label">Routing for new connectors</span>
      <select data-field="defaultRouting">
        ${option('orthogonal', 'Orthogonal', current.defaultRouting)}
        ${option('straight', 'Straight', current.defaultRouting)}
        ${option('curved', 'Curved', current.defaultRouting)}
      </select>
    </div>
    <div class="setting">
      <span class="label">Keep unsaved work
        <span class="hint">Every couple of seconds of quiet. A recovery copy
        is offered back if the program closes unexpectedly; onto the file
        saves the diagram itself, once it has a name.</span>
      </span>
      <select data-field="autosave">
        ${MODES.map((m) => option(m.id, m.label, current.autosave)).join('')}
      </select>
    </div>
    <p class="fp-note">${canPersist()
    ? 'Stored as a settings.json holding these values, your shortcuts and the authorities you trust for signatures. No record of which documents were opened.'
    : '<strong>Ephemeral mode:</strong> changes apply now but are not written to disk.'}</p>`,
  'Apply');
  if (!confirmed) return;

  const fields = readFields();
  const stored = await updateSettings(fields);
  keeper.setMode(settings().autosave);

  model.meta.snapToGrid = fields.snapToGrid;
  canvas.style.setProperty('--grid-visible', fields.showGrid ? '1' : '0');
  model.view.showGrid = fields.showGrid;
  view.apply();
  draw();

  toast(stored ? 'Settings saved' : 'Settings applied for this session only');
}

// Command palette

/** Every command the program has, in one list. */
function commands() {
  return paletteEntries(menus).filter((entry) => entry.enabled());
}

// Live values, diagrams from tables, plans, data

const sourceIo = { readBytes, readText };

/** Sets the value the selected node shows, from a spreadsheet's cell or a value out of a table. */
async function liveValueDialog() {
  const id = [...interaction.selection].find((s) => model.node(s));
  if (!id) {
    toast('Select a node first');
    return;
  }
  const node = model.node(id);
  const path = node.live?.path ?? await pickToOpen(SOURCE_FILTERS, 'Where the value is');
  if (!path) return;
  const source = await readSource(path, sourceIo);
  if (!source.tables.length) {
    toast('There is no table in that file', true);
    return;
  }
  if (!await showPanel('Live value', liveForm(source, node.live ?? {}), 'Show it')) return;
  const fields = readFields();
  const live = { path, cell: fields.cell?.trim() || null, table: fields.table, column: fields.column, aggregate: fields.aggregate, where: fields.where, equals: fields.equals ?? '', template: fields.template || '{value}' };
  change(() => {
    node.live = live;
    model.setText(id, liveText(live, liveValue(source, live)));
  });
}

/** Reads every live node's value again, each source once. */
async function refreshValues() {
  const live = model.nodes.filter((n) => n.live?.path);
  if (!live.length) {
    toast('No node shows a live value');
    return;
  }
  const sources = new Map();
  const failed = [];
  for (const node of live) {
    if (!sources.has(node.live.path)) {
      sources.set(node.live.path, await readSource(node.live.path, sourceIo).catch(() => null));
    }
  }
  change(() => {
    for (const node of live) {
      const source = sources.get(node.live.path);
      if (!source) failed.push(baseName(node.live.path));
      else model.setText(node.id, liveText(node.live, liveValue(source, node.live)));
    }
  });
  toast(failed.length ? `Could not read ${[...new Set(failed)].join(', ')}` : `${live.length} value(s) read again`, failed.length > 0);
}

/** A tree of nodes from a table whose rows name their parent, laid out on arrival. */
async function diagramFromTable() {
  const path = await pickToOpen(SOURCE_FILTERS, 'The table to draw');
  if (!path) return;
  const source = await readSource(path, sourceIo);
  const tables = source.tables.filter((t) => t.columns.length);
  if (!tables.length) {
    toast('There is no table in that file', true);
    return;
  }
  if (!await showPanel('Diagram from a table', `<label>Table<select data-field="table">${tables.map((t) => `<option>${escapeHtml(t.name)}</option>`).join('')}</select></label>`, 'Next')) return;
  const table = tables.find((t) => t.name === readFields().table) ?? tables[0];
  const options = (chosen) => table.columns.map((c, i) => `<option${i === chosen ? ' selected' : ''}>${escapeHtml(c)}</option>`).join('');
  if (!await showPanel('Diagram from a table', `
    <p class="fp-note" style="margin-top:0">Each row becomes a node, joined to the row its parent column names.</p>
    <label>Each row's own key<select data-field="id">${options(0)}</select></label>
    <label>The key of its parent<select data-field="parent">${options(Math.min(2, table.columns.length - 1))}</select></label>
    <label>The text shown<select data-field="label">${options(Math.min(1, table.columns.length - 1))}</select></label>`, 'Draw')) return;
  const tree = treeFromTable(table, readFields());
  if (!tree.nodes.length) {
    toast('No rows to draw', true);
    return;
  }
  change(() => {
    const made = new Map();
    for (const item of tree.nodes) made.set(item.key, model.addNode({ x: 0, y: 0, text: item.text, data: item.data }));
    for (const [from, to] of tree.links) model.addEdge({ from: made.get(from).id, to: made.get(to).id, fromPort: 'bottom', toPort: 'top' });
    for (const [nodeId, point] of treeLayout(model)) {
      const node = model.node(nodeId);
      if (node && [...made.values()].includes(node)) { node.x = point.x; node.y = point.y; }
    }
  });
  renderer.fit(model);
  draw();
  toast(`${tree.nodes.length} node(s) drawn`);
}

/** Every node's data in one editable grid. */
async function dataTable() {
  if (!model.nodes.length) {
    toast('There are no nodes yet');
    return;
  }
  const { keys, html } = dataTableHtml(model);
  if (!await showPanel('Data table', html, 'Apply')) return;
  const updated = dataFromTable(model, keys, readFields());
  change(() => {
    for (const [nodeId, data] of updated) {
      const node = model.node(nodeId);
      if (node) node.data = data;
    }
  });
}

/** The critical path, highlighted on the diagram, and the Gantt chart beside the dates. */
async function showPlan() {
  const { plan, html } = planPanel(model);
  if (!plan.cycle) {
    interaction.selection = new Set([...plan.tasks.filter((t) => t.critical).map((t) => t.id), ...plan.edges]);
    draw();
  }
  const confirmed = await showPanel('Plan', html, plan.tasks.length ? 'Apply' : null);
  if (!confirmed) return;
  const start = readFields().start || null;
  if (start !== (model.meta.start ?? null)) change(() => { model.meta.start = start; });
}

/** The tasks' deadlines as a calendar file of to-dos, which Dates opens. */
async function sendDeadlines() {
  const plan = criticalPath(model, { start: model.meta.start ?? null });
  if (plan.cycle || !plan.tasks.length) {
    await showPlan();
    return;
  }
  if (!model.meta.start) {
    toast('Choose when the project starts, in Plan', true);
    await showPlan();
    return;
  }
  const name = baseName(model.path)?.replace(/\.[^.]+$/, '') ?? 'Project';
  const path = await pickToSave(`${name} deadlines.ics`, [{ name: 'Calendar', extensions: ['ics'] }], 'Deadlines for Dates');
  if (!path) return;
  await writeText(withExtension(path, 'ics'), deadlinesIcs(plan, { title: name }));
  toast('Saved. Open it in GRT Dates, or put it in the Dates folder.');
}

function align(how) {
  const ids = [...interaction.selection].filter((id) => model.node(id));
  if (ids.length < 2) {
    toast('Select two or more nodes first');
    return;
  }
  change(() => model.alignNodes(ids, how));
}

function distribute(axis) {
  const ids = [...interaction.selection].filter((id) => model.node(id));
  if (ids.length < 3) {
    toast('Select three or more nodes first');
    return;
  }
  change(() => model.distributeNodes(ids, axis));
}

// Events

properties = createProperties(el('properties'), describeSelection, { decks: view.decks });

/** Spelling with GRT's own dictionaries. */
const spellChecker = createSpellChecker();

const graphText = graphTools({
  model: () => model,
  change: (mutate) => change(mutate),
  commit: (before) => interaction.onCommit(before),
  draw: () => draw(),
  toast,
  chosen: () => ({ nodes: [...interaction.selection].filter((id) => model.node(id)), objects: [...drawing.layer.selection] }),
  editor: () => (el('text-editor').classList.contains('hidden') ? null : el('text-editor')),
  language: () => spellLanguage() ?? settings().spellLanguage,
  // Reading the clipboard from a menu needs the program's clipboard command; Ctrl+V needs none.
  clipboard: () => window.__TAURI__.core.invoke('clipboard_read').catch(() => { toast('The clipboard could not be read from the menu; Ctrl+V pastes text into a shape being typed in'); return null; }),
  addText: (text) => {
    if (!model.styles.text) model.styles.text = { fill: 'none', stroke: 'none', strokeWidth: 0 };
    const lines = text.split('\n');
    const w = Math.min(600, Math.max(160, Math.max(...lines.map((l) => l.length)) * 7.5));
    const node = model.addNode({ x: Math.round(renderer.view.x + 80), y: Math.round(renderer.view.y + 80), w, h: Math.max(30, lines.length * 18 + 12), text, style: 'text' });
    interaction.selection = new Set([node.id]);
  },
});

/** File › Versions: each version an .odg of the whole drawing, made and read in memory, kept in the file as Draw keeps them. */
function versionsHost() {
  return {
    format: 'ODG',
    list: () => model.versions,
    kept: () => !model.path || /\.(odg|otg|grt)$/i.test(model.path),
    add: async (comment) => {
      const { versions: _kept, ...now } = model.toJSON();
      const data = await zipEntries(writeOdg(now, { fileName: model.path ? baseName(model.path) : '' }).entries);
      model.versions = [...model.versions, { comment, data }].slice(0, 100);
      model.dirty = true;
      refresh();
      toast(`Version ${model.versions.length} kept, in the file once it is saved`);
    },
    remove: (index) => {
      model.versions = model.versions.filter((_, i) => i !== index);
      model.dirty = true;
      refresh();
    },
    restore: async (index) => {
      const read = readOdg(await unzipBytes(model.versions[index].data)).document;
      change(() => {
        const { versions, path } = model;
        model.load({ ...read, versions: [] });
        Object.assign(model, { versions, path, dirty: true });
      });
      renderer.fit(model);
      draw();
      toast(`Back to version ${index + 1}; Undo goes back again`);
    },
    compare: async (index) => {
      comparison = compareDiagrams(model, readOdg(await unzipBytes(model.versions[index].data)).document);
      draw();
      toast(isSame(comparison) ? 'No differences from that version' : 'What changed since that version is marked; Tools › Clear Comparison takes the marks away');
      if (isSame(comparison)) comparison = null;
    },
    saveAs: async (index) => {
      const destination = await pickToSave(`Version ${index + 1}.odg`, FILTERS.diagrams, 'Save Version As');
      if (!destination) return;
      await writeBytes(destination, model.versions[index].data);
      toast(`Saved ${baseName(destination)}`);
    },
    toast,
  };
}

/** File › Wizards › Document Converter: a drawing written again as ODG or flat ODG, beside nothing it would overwrite. */
async function convertDrawing(source, folder, target) {
  const name = baseName(source);
  const out = `${folder.replace(/[\\/]+$/, '')}/${name.replace(/\.[^.]+$/, '')}.${target}`;
  if (await fileExists(out)) return { name, written: false, losses: [], error: `${baseName(out)} is already in that folder, so it was left as it is` };
  const read = await readDrawingAt(source);
  if (!read) return { name, written: false, losses: [], error: 'its password was not given' };
  const json = new GraphModel(read).toJSON();
  if (target === 'fodg') {
    const { text, losses } = writeOdg(json, { flat: true, fileName: baseName(out) });
    await writeText(out, text);
    return { name, written: true, losses: losses.lines() };
  }
  const { entries, losses } = writeOdg(json, { fileName: baseName(out) });
  await writePackage(out, entries, {});
  return { name, written: true, losses: losses.lines() };
}

/**
 * Tools › Redact › Export Redacted PDF: each page made a picture with its redactions opaque, black or white, so nothing under them
 * is left in the file; Export Preview PDF keeps them see-through, to check what goes before it does.
 */
async function redactedPdf(mode) {
  if (!drawing.redact.count()) { toast('Draw over what to hide first, with Tools › Redact › Rectangle or Freeform'); return; }
  const base = model.path ? model.path.replace(/(\.[^./\\]+)?$/, mode === 'preview' ? '-redaction-preview' : '-redacted') : mode === 'preview' ? 'drawing-redaction-preview' : 'drawing-redacted';
  const path = await pickToSave(withExtension(base, 'pdf'), FILTERS.pdf, mode === 'preview' ? 'Export the preview to' : 'Export the redacted copy to');
  if (!path) return;
  const copy = exported(true);
  const files = [];
  for (let i = 0; i < copy.pages.length; i += 1) {
    copy.goToPage(i);
    if (mode !== 'preview') {
      // One on a layer hidden or not printed still hides what is under it, and one inside a group as well.
      const kept = new Set(copy.objects.map((o) => o.id));
      copy.objects.push(...structuredClone(model.pages[i].objects.filter((o) => redacts(o) && !kept.has(o.id))));
      opaqueRedactions(copy.objects, mode === 'white' ? '#ffffff' : '#000000');
    }
    const svg = toSvg(copy, { page: true });
    const width = Number(/<svg[^>]*\swidth="([\d.]+)"/.exec(svg)?.[1]) || 800;
    const height = Number(/<svg[^>]*\sheight="([\d.]+)"/.exec(svg)?.[1]) || 600;
    const png = await toPng(svg, 2);
    files.push(await renderToPdf({
      width: width * PX_TO_PT, height: height * PX_TO_PT, primitives: [{ type: 'image', bytes: png, x: 0, y: 0, w: width * PX_TO_PT, h: height * PX_TO_PT, stretch: true }],
    }));
  }
  await writeBytes(path, files.length === 1 ? files[0] : await mergePdfPages(files));
  toast(mode === 'preview' ? `Exported the preview as ${baseName(path)}; the redactions are see-through in it` : `Exported the redacted copy as ${baseName(path)}, each page a picture`);
}

/** The forms of the page and its controls, as Tools › Forms' panels use them. */
const formsHost = () => drawing.forms;

const tools = drawTools({
  model: () => model,
  selected: () => [...interaction.selection].filter((id) => model.node(id) || model.edges.some((e) => e.id === id)),
  select: (ids) => { interaction.selection = new Set(ids); draw(); },
  change: (mutate) => change(mutate),
  toast: (message) => toast(message),
  reveal: (box) => {
    const area = canvas.getBoundingClientRect();
    renderer.view.x = box.x + box.w / 2 - area.width / renderer.view.scale / 2;
    renderer.view.y = box.y + box.h / 2 - area.height / renderer.view.scale / 2;
    renderer.applyView();
    draw();
  },
  centre: () => {
    const area = canvas.getBoundingClientRect();
    return renderer.toDiagram(area.left + area.width / 2, area.top + area.height / 2);
  },
  editText: (id) => editText(id),
  file: () => ({
    name: model.path ? baseName(model.path) : 'Untitled',
    location: model.path ? model.path.replace(/[/\\][^/\\]*$/, '') : 'Not saved yet',
    format: file.format,
  }),
  draw: () => draw(),
});

const tabs = new Tabs({ pickFile: () => pickToOpen(FILTERS.diagrams, 'Open in a new tab'), currentPath: () => model.path ?? null, toast });

const menus = graphsMenus({
  tools,
  drawing,
  newFile: () => el('btn-new').click(),
  open: () => el('btn-open').click(),
  templates: () => templateManager({ extensions: ['otg'], open: openConfirmed, toast }),
  startCenter: () => startCenter({ kind: 'drawing', extensions: ['otg'], newDocument: () => el('btn-new').click(), openFile: () => el('btn-open').click(), open: openConfirmed, templates: () => templateManager({ extensions: ['otg'], open: openConfirmed, toast }) }),
  everywhere: () => searchEverywhere({ kind: 'graphs', open: openConfirmed, toast }),
  // The text of nodes and the labels of lines, as Find goes through them.
  spelling: () => spellingOverItems({
    checker: spellChecker,
    toast,
    language: () => spellLanguage() ?? settings().spellLanguage,
    setLanguage: (tag) => updateSettings({ spellLanguage: tag }),
    grammar: () => false,
    // The text of nodes, lines, drawings and the cells of tables, page by page as Draw goes through them.
    items: () => [
      ...model.nodes.map((n) => ({ key: `node|${n.id}`, label: 'Shape', text: n.text ?? '' })),
      ...model.edges.map((e) => ({ key: `edge|${e.id}`, label: 'Line', text: e.label ?? '' })),
      ...model.objects.flatMap((o) => (o.kind === 'table'
        ? o.cells.flatMap((row, r) => row.map((t, c) => ({ key: `cell|${o.id}|${r}|${c}`, label: 'Cell', text: t ?? '' })))
        : typeof o.text === 'string' ? [{ key: `object|${o.id}`, label: o.name || 'Drawing', text: o.text }] : [])),
    ],
    show: (issue) => {
      const [kind, id] = issue.item.key.split('|');
      if (kind === 'object' || kind === 'cell') { drawing.layer.select([id]); draw(); } else tools.show({ kind, id });
    },
    replace: (key, from, to, text) => {
      const [kind, id, r, c] = key.split('|');
      change(() => {
        if (kind === 'node') { const node = model.node(id); if (node) model.setText(id, node.text.slice(0, from) + text + node.text.slice(to)); }
        else if (kind === 'edge') { const edge = model.edges.find((e) => e.id === id); if (edge) model.setEdgeLabel(id, edge.label.slice(0, from) + text + edge.label.slice(to)); }
        else if (kind === 'object') { const o = model.objects.find((x) => x.id === id); if (o) o.text = o.text.slice(0, from) + text + o.text.slice(to); }
        else { const o = model.objects.find((x) => x.id === id); const cell = o?.cells?.[Number(r)]?.[Number(c)]; if (typeof cell === 'string') o.cells[Number(r)][Number(c)] = cell.slice(0, from) + text + cell.slice(to); }
      });
    },
  }),
  // Edit
  pasteUnformatted: () => guard('Paste', graphText.pasteUnformatted),
  pasteSpecial: () => guard('Paste', graphText.pasteSpecial),
  editFields: () => guard('Fields', graphText.editFields),
  toggleEditMode: () => {
    if (!el('text-editor').classList.contains('hidden')) el('text-editor').blur();
    readOnly = !readOnly;
    toast(readOnly ? 'Read-only: the drawing is shown and printed, and nothing in it changes' : 'The drawing can be edited again');
    refresh();
  },
  readOnly: () => readOnly,
  // File
  versions: () => guard('Versions', () => versionsDialog(versionsHost())),
  converter: () => guard('Document Converter', () => documentConverterDialog({
    what: 'Drawings',
    formats: [{ value: 'odg', label: 'OpenDocument drawing (.odg)' }, { value: 'fodg', label: 'Flat OpenDocument drawing (.fodg)' }],
    pickFiles: async () => {
      const picked = await window.__TAURI__.core.invoke('plugin:dialog|open', { options: { title: 'Document Converter', multiple: true, directory: false, filters: FILTERS.diagrams } });
      return (Array.isArray(picked) ? picked : picked ? [picked] : []).map((x) => (typeof x === 'string' ? x : x?.path)).filter(Boolean);
    },
    pickFolder: async () => (await pickFolder('Target Folder')) ?? null,
    convert: convertDrawing,
  })),
  // Tools
  toggleAutoSpelling: async () => {
    await updateSettings({ autoSpelling: !settings().autoSpelling });
    draw();
  },
  autoSpellingOn: () => Boolean(settings().autoSpelling),
  thesaurus: () => guard('Thesaurus', graphText.thesaurus),
  hanja: () => guard('Hangul/Hanja Conversion', graphText.hanja),
  languageForAll: () => guard('Language', async () => { await graphText.languageForAll(); spellingFound.clear(); await loadHyphenation(); draw(); }),
  hyphenation: () => guard('Hyphenation', async () => { graphText.hyphenation(); await loadHyphenation(); draw(); }),
  hyphenationOn: () => graphText.hyphenationOn(),
  autocorrectOptions: () => guard('AutoCorrect', async () => {
    const next = await autocorrectOptions(autocorrectSettings(settings().autocorrect));
    if (next) await updateSettings({ autocorrect: next });
  }),
  formsDialog: (which) => guard('Forms', () => ({
    control: () => controlProperties(formsHost(), toast),
    form: () => formProperties(formsHost()),
    navigator: () => formNavigator(formsHost()),
    order: () => activationOrder(formsHost(), toast),
  })[which]()),
  developmentTools: () => guard('Development Tools', graphText.developmentTools),
  redactedPdf: (mode) => guard('Export', () => redactedPdf(mode)),
  xmlFilters: () => guard('XML Filter Settings', xmlFilterSettings),
  customize: async () => {
    const next = await customizeDialog(menus, settings().keyboard);
    if (!next) return;
    const stored = await updateSettings({ keyboard: applyShortcuts(menus, next) });
    toast(stored ? 'Shortcuts saved' : 'Shortcuts changed for this session only');
  },
  saveTemplate: () => guard('Save', () => saveCopy('otg')),
  reload: () => (model.path ? guard('Reload', () => openConfirmed(model.path)) : toast('This diagram has not been saved yet')),
  save: () => guard('Save', () => save(false)),
  saveAs: () => guard('Save', () => save(true)),
  saveCopy: () => guard('Save', () => saveCopy()),
  importJson: () => el('btn-import').click(),
  importMermaid: () => guard('Import', () => importMermaid()),
  notesGraph: () => guard('Graph of the notes', () => openNotesGraph()),
  testMode: () => guard('Test mode', testMode),
  makeContainer: () => {
    let made = null;
    change(() => { made = makeContainer(model, [...interaction.selection].filter((id) => model.node(id)), { x: Math.round(renderer.view.x + 60), y: Math.round(renderer.view.y + 60) }); interaction.selection = new Set([made]); });
  },
  toggleContainer: () => {
    const id = [...interaction.selection].find((x) => isContainer(model.node(x)));
    if (!id) { toast('Choose a container first'); return; }
    change(() => toggleContainer(model, id));
  },
  checkWays: () => guard('Every way through', checkWays),
  mindChild: () => { if (!mindChild()) toast('Choose a node first'); },
  mindSibling: () => { if (!mindSibling()) toast('Choose a node first'); },
  mindLayout: () => { const id = [...interaction.selection].find((x) => model.node(x)) ?? startNode(model); if (id) change(() => { mindMapLayout(model, id); }); },
  mapFromList: () => guard('Mind map', mapFromList),
  listFromMap: () => guard('Mind map', listFromMap),
  exportDocument: () => guard('Export', exportDocument),
  print: () => guard('Print', printDiagram),
  undo: () => step(-1),
  redo: () => step(1),
  selectAll: () => { interaction.selection = new Set(model.nodes.map((n) => n.id)); drawing.layer.selection = new Set(model.objects.map((o) => o.id)); draw(); },
  bar: (which) => view.bars.toggle(which),
  userInterface: () => guard('User Interface', view.bars.choose),
  barShown: (which) => view.bars.shown(which),
  quality: (value) => view.quality.set(value),
  qualityIs: (value) => view.quality.is(value),
  viewMode: (m) => view.mode(m),
  viewModeIs: (m) => view.modeIs(m),
  zoomTo: (how) => (typeof how === 'number' ? view.zoom.percent(how) : view.zoom[how]()),
  zoomIs: (n) => view.zoom.is(n),
  viewOn: (key) => view.option(key),
  viewToggle: (key) => view.toggle(key),
  deck: (id) => view.deck(id, properties),
  deckOn: (id) => view.deckIs(id),
  togglePages: () => view.bars.toggle('pages'),
  pagesShown: () => view.bars.shown('pages'),
  deleteSelection: () => deleteSelection(),
  toggleComments: () => { commentsHidden = !commentsHidden; draw(); },
  commentsShown: () => !commentsHidden,
  zoomIn: () => { renderer.zoomCentre(1.25); draw(); },
  zoomOut: () => { renderer.zoomCentre(1 / 1.25); draw(); },
  fit: () => view.zoom.optimal(),
  addNode: () => addNode(),
  diagramFromTable: () => guard('Diagram from a table', diagramFromTable),
  liveValue: () => guard('Live value', liveValueDialog),
  apply: (kind, value) => applyToSelection(kind, value),
  align: (how) => align(how),
  distribute: (axis) => distribute(axis),
  layout: () => runLayout(),
  validate: () => guard('Check', runValidation),
  plan: () => guard('Plan', showPlan),
  deadlines: () => guard('Deadlines', sendDeadlines),
  dataTable: () => guard('Data table', dataTable),
  refreshValues: () => guard('Refresh', refreshValues),
  settings: () => guard('Settings', openSettings),
  about: async () => aboutDialog({ name: 'GRT Graphs', version: (await runtimeInfo()).version }),
  licences: () => licencesDialog({ name: 'GRT Graphs' }),
  help: () => openHelp(),
  inspect: () => guard('Inspect', inspectDiagram),
  signPdf: () => guard('Sign Existing PDF', () => signExistingPdf({
    pickToOpen, pickToSave, readBytes, writeBytes, trusted: () => trustedOf(settings()), toast,
  })),
  signatures: () => guard('Digital signatures', () => showSignatures({
    title: 'Digital signatures',
    check: (trusted) => (signedPackage ? packageSignatures(signedPackage, trusted) : []),
    settings,
    saveSettings: () => updateSettings({ trustedCertificates: settings().trustedCertificates }),
    pickCertificate: async () => {
      const chosen = await pickToOpen(FILTERS.certificate, 'Trust a certificate');
      return chosen ? readBytes(chosen) : null;
    },
    toast,
  })),
  compare: () => guard('Compare', compareDiagram),
  clearComparison: () => { comparison = null; draw(); },
  comparing: () => Boolean(comparison),
  diagramText: () => toggleDiagramText(),
  diagramTextShown: () => !el('diagram-text').hidden,
});
addWindowMenu(menus, tabs);
createMenubar(el('menubar'), menus);
tabs.install().catch(() => {});
installHelp({ name: 'GRT Graphs', about: 'diagram', menus });
toolbars = wireToolbars(document.querySelector('.toolbars'), menus);

// A comment's mark opens it; Ctrl and a click on a linked node shows where the link goes.
canvas.addEventListener('mousedown', (event) => {
  // A form control in use takes its own presses, to be filled in.
  if (drawing.forms.inUse() && event.target.closest?.('.control-live')) {
    event.stopImmediatePropagation();
    return;
  }
  const mark = event.target.closest?.('.comment-mark');
  if (mark) {
    event.preventDefault();
    event.stopImmediatePropagation();
    guard('Comment', () => tools.openComment(mark.dataset.comment));
    return;
  }
  const linked = event.target.closest?.('.node[data-href]');
  if (linked && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    event.stopImmediatePropagation();
    tools.followLink(linked.dataset.id);
  }
}, true);
el('btn-align-left').onclick = () => align('left');
el('btn-align-centre').onclick = () => align('centre-x');
el('btn-align-top').onclick = () => align('top');
el('btn-distribute').onclick = () => distribute('horizontal');

el('btn-new').onclick = () => guard('New', newDocumentConfirmed);
el('btn-open').onclick = () => guard('Open', async () => {
  const path = await pickToOpen(FILTERS.diagrams, 'Open diagram');
  if (path) await openConfirmed(path);
});
el('btn-import').onclick = () => guard('Import', async () => {
  const path = await pickToOpen(FILTERS.json, 'Import JSON');
  if (path && await keeper.confirmLeave()) await importJsonFrom(path);
});
el('btn-commands').onclick = () => openPalette(commands());
el('btn-save').onclick = () => guard('Save', () => save(false));
el('btn-save-as').onclick = () => guard('Save', () => save(true));
el('btn-export').onclick = () => guard('Export', exportDocument);
el('btn-print').onclick = () => guard('Print', printDiagram);
el('btn-settings').onclick = () => guard('Settings', openSettings);
el('btn-undo').onclick = () => step(-1);
el('btn-redo').onclick = () => step(1);
el('btn-add').onclick = () => addNode();
el('btn-delete').onclick = () => deleteSelection();
el('btn-layout').onclick = () => runLayout();
el('btn-validate').onclick = () => guard('Check', runValidation);
el('btn-fit').onclick = () => { renderer.fit(model); draw(); };
el('btn-zoom-in').onclick = () => { renderer.zoomCentre(1.25); draw(); };
el('btn-zoom-out').onclick = () => { renderer.zoomCentre(1 / 1.25); draw(); };

for (const [id, kind] of [['shape-picker', 'shape'], ['style-picker', 'style'], ['routing-picker', 'routing']]) {
  el(id).onchange = (event) => {
    applyToSelection(kind, event.target.value);
    event.target.value = '';
  };
}

const copied = () => model.copyOf(interaction.selection, drawing.layer.selection);

installObjectClipboard({
  kind: 'graphs',
  busy: () => isDialogOpen() || isPaletteOpen() || isPrintPreviewOpen(),
  chosen: () => { const { nodes, objects } = copied(); return nodes.length + objects.length > 0; },
  collect: () => { const payload = copied(); return { payload, text: [...payload.nodes, ...payload.objects].map((x) => x.text).filter((t) => typeof t === 'string' && t).join('\n') }; },
  remove: () => change(() => {
    const { nodes, objects } = copied();
    model.deleteNodes(nodes.map((n) => n.id));
    model.deleteObjects(objects.map((o) => o.id));
    interaction.selection.clear();
    drawing.layer.selection = new Set();
  }),
  put: (payload) => change(() => {
    const made = model.paste(payload);
    interaction.selection = new Set(made.nodes);
    drawing.layer.selection = new Set(made.objects);
  }),
  putText: (held) => graphText.pasteText(held),
  putPicture: (bytes, type) => drawing.insert.picture({ bytes, type }),
  run: (fn) => guard('Paste', fn),
});

document.addEventListener('keydown', (event) => {
  if (isDialogOpen() || isPaletteOpen() || isPrintPreviewOpen()) return;
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;

  const ctrl = event.ctrlKey || event.metaKey;

  // With drawing objects chosen or a tool in hand, arrows, Tab, Delete and Escape are the drawing layer's.
  const layer = drawing.layer;
  if (!ctrl && (layer.selection.size || layer.tool || layer.pendingPath || layer.mode !== 'select') && layer.key(event)) {
    event.preventDefault();
    return;
  }

  if (ctrl && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openPalette(commands());
  } else if (ctrl && event.shiftKey && event.key.toLowerCase() === 'n') {
    event.preventDefault();
    templateManager({ extensions: ['otg'], open: openConfirmed, toast });
  } else if (ctrl && event.key.toLowerCase() === 'n') {
    event.preventDefault();
    el('btn-new').click();
  } else if (ctrl && event.key.toLowerCase() === 's') {
    event.preventDefault();
    guard('Save', () => save(event.shiftKey));
  } else if (ctrl && event.key.toLowerCase() === 'o') {
    event.preventDefault();
    el('btn-open').click();
  } else if (ctrl && event.key.toLowerCase() === 'p') {
    event.preventDefault();
    guard('Print', printDiagram);
  } else if (ctrl && event.key === ',') {
    event.preventDefault();
    guard('Settings', openSettings);
  } else if (ctrl && event.key === '0') {
    event.preventDefault();
    renderer.fit(model);
    draw();
  } else if (ctrl && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    interaction.selection = new Set(model.nodes.map((n) => n.id));
    drawing.layer.selection = new Set(model.objects.map((o) => o.id));
    draw();
  } else if (ctrl && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    step(event.shiftKey ? 1 : -1);
  } else if (ctrl && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    step(1);
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    deleteSelection();
  } else if (event.key === 'Insert') {
    addNode();
  } else if (event.key === 'Escape') {
    interaction.selection.clear();
    draw();
  } else if (event.key === 'F2' && interaction.selection.size === 1) {
    editText([...interaction.selection][0]);
  } else if ((event.key === 'Tab' || event.key === 'Enter') && !event.shiftKey && !event.altKey && interaction.selection.size === 1 && model.node([...interaction.selection][0])) {
    // A mind map grows from the keyboard: Tab a child, Enter a sibling.
    event.preventDefault();
    if (event.key === 'Tab') mindChild(); else mindSibling();
  }
});

onFilesDropped((paths) => guard('Open', async () => {
  const found = paths.find((p) => OPENABLE.test(p));
  if (found) await openConfirmed(found);
}));

window.addEventListener('resize', () => draw());

// Startup

(async function start() {
  const info = await runtimeInfo();
  const prefs = await loadSettings(info.ephemeral);
  applyShortcuts(menus, settings().keyboard);

  if (info.ephemeral) el('ephemeral-note').classList.remove('hidden');
  model.meta.snapToGrid = prefs.snapToGrid;

  interaction.attach(model);
  view.apply();
  keeper.watch(model);
  draw();

  const initial = info.initialFile && OPENABLE.test(info.initialFile) && await fileExists(info.initialFile)
    ? info.initialFile : null;
  const recovered = await keeper.start({
    ephemeral: info.ephemeral, mode: prefs.autosave, initialFile: initial,
  });
  if (initial && !recovered) {
    await guard('Open', () => openPath(initial));
  }
}());
