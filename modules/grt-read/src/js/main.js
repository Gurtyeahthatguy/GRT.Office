/** Application wiring. */

import { comparePdfs } from './compare.js';
import { DocumentModel } from './document-model.js';
import { Viewer } from './viewer.js';
import { Thumbnails } from './thumbnails.js';
import { UndoStack } from './core/undo.js';
import { unwritable } from './operations.js';
import { buildBytesFromPlan } from './save.js';
import { LEVELS } from './compress.js';
import { encodeSession, decodeSession } from './session.js';
import { Keeper } from './core/keeper.js';
import { inspectBytes, renderReport } from './fingerprint.js';
import {
  loadSettings, updateSettings, settings, canPersist, forgetSettings,
} from './settings.js';
import { openPalette, isPaletteOpen } from './core/palette.js';
import { installHelp, openHelp } from './core/help.js';
import { Tabs } from './core/tabs.js';
import { printPreview, isPrintPreviewOpen } from './core/print.js';
import { PAGE_SIZES } from './core/editor/model.js';
import { pageRenderer, printablePages, pagePictures, boxOf } from './printing.js';
import { picturePdf, recognisedWords } from './clean.js';
import { escapeHtml, showChoice } from './core/panel.js';
import { readPackage, writePackage } from './core/package.js';
import { withPassword, passwordFields, wirePasswordFields, passwordFrom } from './core/protection.js';
import {
  showPanel, readFields, isDialogOpen,
  stampForm, cropForm, metadataForm, splitForm, settingsForm,
} from './dialogs.js';
import {
  pickPdfToOpen, pickDocumentToOpen, pickPdfToSave, pickDirectory, readFileBytes, writeFileBytes, readPdf, writePdf, fileExists,
  runtimeInfo, onFilesDropped, baseName, withSuffix, joinPath, pickImageToOpen, pickCertificateToOpen,
} from './io.js';
import { formFields } from './forms.js';
import { isSignedPdf, verifyPdfSignatures } from './core/signatures/pdf.js';
import { showSignatures, signatureLine, trustedOf } from './core/signatures/ui.js';
import { recogniser, wordsOf, OCR_LANGUAGES } from './ocr.js';
import { stripMetadata as stripPictureMetadata } from './core/image-metadata.js';
import { BookView } from './books/view.js';
import { openBook, isBookPath } from './books/open.js';

const el = (id) => document.getElementById(id);

const ui = {
  pages: el('pages'),
  thumbs: el('thumbnails'),
  workspace: document.querySelector('.workspace'),
  empty: el('empty-state'),
  toast: el('toast'),
  zoomLabel: el('zoom-label'),
  pageIndicator: el('page-indicator'),
  searchInput: el('search-input'),
  searchStatus: el('search-status'),
  book: el('book'),
  bookContents: el('book-contents'),
};

const viewer = new Viewer(ui.pages);
const thumbs = new Thumbnails(ui.thumbs, viewer);
/** An EPUB, XPS or CBZ open to read; while one is, there is no PDF model. */
const bookView = new BookView({
  area: ui.book,
  contents: ui.bookContents,
  onChange: () => { updatePageIndicator(); refreshControls(); },
  onError: (error) => toast(String(error?.message ?? error), true),
});

let model = null;
/** The password the document is saved with, or null. */
let password = null;
/** The opened PDF as stored, kept when it is signed so the signatures can be checked again. */
let signedBytes = null;
let undo = null;
let busy = false;
let searchHits = [];
let searchCursor = -1;
/** The pages searched, in their order: once they change, the results are looked for again. */
let searchedPages = '';

/** Decorations and metadata that get applied when bytes are produced. */
let exportOptions = { watermark: null, pageNumbers: null, metadata: null };

// Notifications

let toastTimer = null;
function toast(message, isError = false) {
  ui.toast.textContent = message;
  ui.toast.classList.toggle('error', isError);
  ui.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.add('hidden'), 3600);
}

/** Autosave, recovery copies, and asking before unsaved work is dropped. */
const keeper = new Keeper({
  name: () => baseName(model?.path) ?? 'Untitled',
  path: () => model?.path ?? null,
  canSaveInPlace: () => !!model?.path && /\.pdf$/i.test(model.path),
  writeCopy: (path) => (password
    ? writePackage(path, [{ name: 'session', data: encodeSession(model, exportOptions) }], { protection: 'grt', password })
    : writeFileBytes(encodeSession(model, exportOptions), path)),
  save: (options) => saveDocument(false, options),
  openRecovered: (file, meta) => openRecovered(file, meta),
}, { program: 'GRT Read', extension: 'session', toast });

/** Wraps anything that can fail against a real file. */
async function guard(label, action) {
  if (busy) return;
  busy = true;
  notices.length = 0;
  try {
    await action();
  } catch (err) {
    console.error(`[GRT] ${label} failed`, err);
    // PDF.js may refuse a damaged file without a word.
    const why = err?.name === 'InvalidPDFException' ? 'the file is damaged or is not a PDF' : err?.message || err?.name || String(err);
    toast(`${label} failed: ${why}`, true);
  } finally {
    busy = false;
    refreshControls();
  }
}

// Opening

async function openPath(path) {
  if (isBookPath(path)) {
    await openBookPath(path);
    return;
  }
  const opened = await withPassword(baseName(path), (given) => readPdf(path, given));
  if (!opened) return;
  const bytes = opened.value;
  // Read before anything of the document open is given up: a damaged file leaves it as it was.
  const doc = await viewer.load(bytes);
  await leaveBook();
  password = opened.password;
  signedBytes = null;

  await viewer.reset();
  // The page count comes from PDF.js, so the model is built already knowing
  // its size rather than being resized afterwards.
  const pageCount = viewer.adopt(0, doc);
  model = new DocumentModel(bytes, pageCount, path);
  await showDocument({ watermark: null, pageNumbers: null, metadata: null });

  document.title = `${baseName(path)} - GRT Read`;
  const stored = await signedOnDisk(path, password ? null : bytes);
  if (stored) {
    signedBytes = stored;
    const results = await verifyPdfSignatures(stored, trustedOf(settings())).catch(() => []);
    const ok = results.length > 0 && results.every((r) => r.intact && r.whole !== false);
    toast(`${results.map(signatureLine).join('; ') || 'A signature that could not be read'}. Saving writes a copy without signatures.`, !ok);
    return;
  }
  toast(`Opened ${baseName(path)}: ${pageCount} page${pageCount === 1 ? '' : 's'}`);
}

/** The file as stored when it is signed, or null: signatures are over the sealed form, whether or not it asks for a password to open. */
async function signedOnDisk(path, clear = null) {
  if (clear && !isSignedPdf(clear)) return null;
  const stored = await readFileBytes(path).catch(() => null);
  return stored && isSignedPdf(stored) ? stored : null;
}

/** Opens an EPUB, XPS or CBZ to read: it is shown cleaned, and nothing of it can be edited or saved. */
async function openBookPath(path) {
  const book = await openBook(await readFileBytes(path));
  forgetPdf();
  await viewer.reset();
  document.body.classList.add('reading-book');
  await bookView.show(book);
  if (bookView.paged) await bookView.setScale(settings().openZoom === 'actual' ? 1 : bookView.fitWidth());
  ui.empty.classList.add('hidden');
  document.title = `${baseName(path)} - GRT Read`;
  refreshControls();
  updatePageIndicator();
  const what = book.kind === 'epub' ? 'chapter' : 'page';
  toast(`Opened ${baseName(path)}: ${book.count} ${what}${book.count === 1 ? '' : 's'}, to read only`);
}

/** Drops the PDF and everything that belongs to it, so a book takes its place. */
function forgetPdf() {
  model = null;
  undo = null;
  password = null;
  signedBytes = null;
  exportOptions = { watermark: null, pageNumbers: null, metadata: null };
  // The keeper follows a document with nothing to keep.
  keeper.watch({ dirty: false });
  if (viewer.markMode !== 'select') setMarkMode(viewer.markMode);
  clearSearch();
  thumbs.observer.disconnect();
  thumbs.clearSelection();
  thumbs.elements = [];
  ui.thumbs.replaceChildren();
}

/** Closes the book on screen, if there is one, and gives the space back to PDF pages. */
async function leaveBook() {
  if (!bookView.open) return;
  await bookView.close();
  document.body.classList.remove('reading-book');
}

/** Digital Signatures: the opened PDF's signatures, checked again against the trusted authorities. */
async function digitalSignatures() {
  await showSignatures({
    title: 'Digital signatures',
    check: (trusted) => (signedBytes ? verifyPdfSignatures(signedBytes, trusted) : []),
    settings,
    saveSettings: () => updateSettings({ trustedCertificates: settings().trustedCertificates }),
    pickCertificate: async () => {
      const chosen = await pickCertificateToOpen();
      return chosen ? readFileBytes(chosen) : null;
    },
    toast,
  });
}

/** Opening another PDF drops the current one: ask first if it has unsaved work. */
async function openConfirmed(path) {
  if (await keeper.confirmLeave()) await openPath(path);
}

/** Opens a recovery copy as the document it was, with its changes unsaved. */
async function openRecovered(file, meta) {
  let raw = await readFileBytes(file);
  let sealedWith = null;
  // A copy of a document with a password is sealed with it.
  if (raw[0] === 0x50 && raw[1] === 0x4B) {
    const opened = await withPassword(meta.name || 'Untitled', (given) => readPackage(file, { password: given }));
    if (!opened) throw new Error('the copy is kept for next time');
    raw = opened.value.bytes('session');
    sealedWith = opened.password;
  }
  const session = decodeSession(raw);
  const docs = [];
  for (const source of session.sources) docs.push(await viewer.load(source));
  const counts = docs.map((doc) => doc.numPages);
  if (session.pages.some((page) => page.originalIndex >= counts[page.sourceId])) {
    throw new Error('The recovery copy does not match its own pages');
  }
  // The file it came from may still be signed: it is not saved over without asking.
  signedBytes = meta.path && await fileExists(meta.path).catch(() => false) ? await signedOnDisk(meta.path) : null;
  await leaveBook();
  await viewer.reset();
  docs.forEach((doc, id) => viewer.adopt(id, doc));

  model = new DocumentModel(session.sources[0], counts[0], meta.path ?? null);
  password = sealedWith;
  for (let id = 1; id < session.sources.length; id += 1) {
    model.appendSource(session.sources[id], counts[id]);
  }
  model.restore({ pages: session.pages, sourceCount: session.sources.length, forms: session.forms, dirty: true });
  await showDocument(session.exportOptions);

  const name = meta.name || 'Untitled';
  document.title = `${name} (recovered) - GRT Read`;
  toast(`Recovered ${name}: save it to keep the changes`);
}

/** Puts a freshly built model on screen. */
async function showDocument(options) {
  // The watermark, the numbers and the metadata are undone with the pages.
  undo = new UndoStack({
    snapshot: () => ({ ...model.snapshot(), exportOptions: structuredClone(exportOptions) }),
    restore: (state) => { model.restore(state); exportOptions = state.exportOptions; },
  });
  keeper.watch(model);
  exportOptions = options;
  if (viewer.markMode !== 'select') setMarkMode(viewer.markMode);
  thumbs.clearSelection();
  clearSearch();

  await rebuild();
  await applyOpenZoom();

  ui.empty.classList.add('hidden');
}

async function appendPath(path) {
  const opened = await withPassword(baseName(path), (given) => readPdf(path, given));
  if (!opened) return;
  const bytes = opened.value;
  const sourceId = model.sources.length;
  const pageCount = await viewer.addSource(sourceId, bytes);

  // Pages that came sealed are not written in the clear, to the recovery copy or to the file.
  const sealed = opened.password && !password;
  if (sealed) password = opened.password;
  undo.do(() => model.appendSource(bytes, pageCount));
  await rebuild();
  toast(`Appended ${pageCount} page${pageCount === 1 ? '' : 's'} from ${baseName(path)}${sealed ? '; this document now has its password, Save as… changes it' : ''}`);
}

// View refresh

async function rebuild() {
  await viewer.layout(model);
  if (settings().showThumbnails) await thumbs.layout(model);
  else if (thumbs.selected.length) thumbs.clearSelection();
  refreshControls();
  updatePageIndicator();
}

function refreshControls() {
  const hasDoc = model !== null;
  for (const node of document.querySelectorAll('.needs-doc')) {
    node.disabled = !hasDoc || busy;
  }
  el('btn-undo').disabled = !hasDoc || busy || !undo?.canUndo;
  el('btn-redo').disabled = !hasDoc || busy || !undo?.canRedo;
  el('btn-extract').disabled = !hasDoc || busy || thumbs.selected.length === 0;
  ui.zoomLabel.textContent = `${Math.round((bookView.open ? bookView.scale : viewer.scale) * 100)}%`;
}

function updatePageIndicator() {
  if (bookView.open) {
    ui.pageIndicator.textContent = `${bookView.label()} • to read only`;
    return;
  }
  if (!model) {
    ui.pageIndicator.textContent = '';
    return;
  }
  const notes = [];
  if (model.dirty) notes.push('unsaved changes');
  if (exportOptions.watermark?.text) notes.push('watermark');
  if (exportOptions.pageNumbers) notes.push('numbers');
  const redactions = model.countMarks('redact');
  if (redactions > 0) notes.push(`${redactions} redaction${redactions === 1 ? '' : 's'}`);
  const highlights = model.countMarks('highlight');
  if (highlights > 0) notes.push(`${highlights} highlight${highlights === 1 ? '' : 's'}`);
  const suffix = notes.length ? ` • ${notes.join(' • ')}` : '';
  ui.pageIndicator.textContent =
    `Page ${viewer.currentPage + 1} of ${model.visibleCount}${suffix}`;
}

// A click on the page number asks for a page, as LibreOffice's status bar does.
ui.pageIndicator.addEventListener('click', () => guard('Go to page', goToPage));
ui.pageIndicator.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); guard('Go to page', goToPage); }
});

// Ctrl and the wheel zoom, as in every viewer; the plain wheel still scrolls.
for (const area of [ui.pages, ui.book]) {
  area.addEventListener('wheel', (event) => {
    if (!(event.ctrlKey || event.metaKey) || !(model || bookView.open)) return;
    event.preventDefault();
    guard('Zoom', () => zoomBy(event.deltaY < 0 ? 1.1 : 1 / 1.1));
  }, { passive: false });
}

viewer.onPageChange = (viewIndex) => {
  thumbs.setCurrent(viewIndex);
  updatePageIndicator();
};

thumbs.onActivate = (viewIndex) => viewer.scrollToPage(viewIndex);
thumbs.onSelect = () => refreshControls();
thumbs.onReorder = (from, to) => guard('Reorder', async () => {
  undo.do(() => model.movePage(from, to));
  thumbs.clearSelection();
  await rebuild();
});

// Page operations

/** Pages an action applies to: the selection, or the page on screen. */
function targetPages() {
  const selected = thumbs.selected;
  return selected.length > 0 ? selected : [viewer.currentPage];
}

function rotate(degrees) {
  return guard('Rotate', async () => {
    const targets = targetPages();
    undo.do(() => {
      for (const viewIndex of targets) model.rotatePage(viewIndex, degrees);
    });
    await rebuild();
  });
}

function deletePages() {
  return guard('Delete', async () => {
    const targets = targetPages();
    undo.do(() => model.deletePages(targets));
    thumbs.clearSelection();
    await rebuild();
    toast(`Deleted ${targets.length} page${targets.length === 1 ? '' : 's'}`);
  });
}

function step(direction) {
  return guard(direction > 0 ? 'Redo' : 'Undo', async () => {
    const moved = direction > 0 ? undo.redo() : undo.undo();
    if (!moved) return;
    thumbs.clearSelection();
    await rebuild();
  });
}

// Marking

/**
 * Highlight and redact share one interaction: pick a mode, drag a rectangle.
 */
function setMarkMode(mode) {
  viewer.markMode = viewer.markMode === mode ? 'select' : mode;
  ui.pages.classList.toggle('marking', viewer.markMode !== 'select');
  el('btn-highlight').setAttribute('aria-pressed', String(viewer.markMode === 'highlight'));
  el('btn-redact').setAttribute('aria-pressed', String(viewer.markMode === 'redact'));
  for (const [id, kind] of [['btn-note', 'note'], ['btn-text', 'text'], ['btn-picture', 'image']]) el(id).setAttribute('aria-pressed', String(viewer.markMode === kind));

  if (viewer.markMode === 'redact') {
    toast('Redact: what you cover is deleted from the file, not hidden');
  } else if (viewer.markMode === 'highlight') {
    toast('Highlight: drag over the page. Nothing is removed');
  } else if (viewer.markMode === 'note') {
    toast('Note: drag where it goes, then write it');
  } else if (viewer.markMode === 'text') {
    toast('Text: drag the box it goes in, then write it');
  } else if (viewer.markMode === 'image') {
    toast('Signature: drag the box the picture goes in');
  }
}

/** What a note or a text says, asked for once its place is drawn. */
async function askWords(type) {
  const text = type === 'note' ? 'Note' : 'Text';
  const extra = type === 'text' ? `<div class="form-grid"><label>Size<input type="number" data-field="size" min="4" max="200" value="12"></label>
    <label>Colour<input type="color" data-field="color" value="#000000"></label></div>` : '';
  if (!(await showPanel(text, `<label>${text}<textarea data-field="text" rows="5" maxlength="10000"></textarea></label>${extra}`, 'Add'))) return null;
  const fields = readFields();
  if (!fields.text.trim()) return null;
  return type === 'text' ? { text: fields.text, size: Number(fields.size), color: fields.color } : { text: fields.text };
}

viewer.onMarkDrawn = (viewIndex, type, rect) => guard('Mark', async () => {
  let extra = {};
  if (type === 'note' || type === 'text') {
    extra = await askWords(type);
    if (!extra) return;
  } else if (type === 'image') {
    const path = await pickImageToOpen('Choose the picture of a signature, or any picture');
    if (!path) return;
    const raw = await readFileBytes(path);
    const png = raw[0] === 0x89 && raw[1] === 0x50;
    const jpg = raw[0] === 0xff && raw[1] === 0xd8;
    if (!png && !jpg) { toast('Choose a PNG or a JPEG picture'); return; }
    // The picture goes in without what its camera or its program wrote into it.
    let bytes = raw;
    try { bytes = stripPictureMetadata(raw); } catch { /* kept as it came */ }
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    extra = { image: `data:image/${png ? 'png' : 'jpeg'};base64,${btoa(binary)}` };
    setMarkMode('image');
  }
  undo.do(() => model.addMark(viewIndex, type, rect, extra));
  await rebuild();
  updatePageIndicator();
});

/**
 * Recognise Text: the pictures of pages read by Tesseract, here, and their words laid invisibly over them when saved,
 * so a scanned document can be searched and copied from.
 */
async function recogniseText() {
  const ok = await showPanel('Recognise Text (OCR)', `
    <fieldset><legend>Languages</legend>${Object.entries(OCR_LANGUAGES).map(([code, name]) => `<label class="check"><input type="checkbox" data-field="lang-${code}"${code === 'ita' || code === 'eng' ? ' checked' : ''}> ${name}</label>`).join('')}</fieldset>
    <label>Pages<select data-field="scope"><option value="all">Every page</option><option value="chosen">The chosen pages</option></select></label>
    <p class="hint">The recognition runs on this computer; nothing is sent anywhere and nothing is kept once it is done.</p>`, 'Recognise');
  if (!ok) return;
  const fields = readFields();
  const languages = Object.keys(OCR_LANGUAGES).filter((code) => fields[`lang-${code}`]);
  if (!languages.length) { toast('Choose a language'); return; }
  const pages = fields.scope === 'all' ? model.visiblePages.map((_, i) => i) : targetPages();
  const results = [];
  let done = 0;
  const worker = await recogniser(languages, (progress) => toast(`Recognising page ${done + 1} of ${pages.length}: ${Math.round(progress * 100)}%`));
  try {
    for (const viewIndex of pages) {
      const step = model.visiblePages[viewIndex];
      const doc = step ? viewer.docs.get(step.sourceId) : null;
      if (!doc) continue;
      const page = await doc.getPage(step.originalIndex + 1);
      // About 200 dots an inch, the resolution Tesseract reads best, within a size the webview can draw.
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(200 / 72, 5000 / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport }).promise;
      results.push({ viewIndex, words: await wordsOf(worker, canvas) });
      canvas.width = 0;
      canvas.height = 0;
      // pdf.js keeps a page's decoded pictures until told otherwise: a long scan would hold every one of them.
      page.cleanup();
      done += 1;
    }
  } finally {
    await worker.terminate();
  }
  undo.do(() => {
    for (const { viewIndex, words } of results) {
      const page = model.visiblePages[viewIndex];
      // Recognised again, a page's old words give way to the new.
      page.marks = page.marks.filter((m) => m.type !== 'ocr');
      if (words.length) model.addMark(viewIndex, 'ocr', { x: 0, y: 0, width: 1, height: 1 }, { words });
    }
  });
  await rebuild();
  const total = results.reduce((n, r) => n + r.words.length, 0);
  toast(`${total} word(s) recognised on ${results.length} page(s); save to keep them in the file`);
}

/** Fill Form: the fields of every PDF in the document, their answers written in for good when the file is saved. */
async function fillForm() {
  const all = [];
  for (const [id, source] of model.sources.entries()) {
    for (const field of await formFields(source.bytes)) all.push({ ...field, source: id, value: model.forms[id]?.[field.name] ?? field.value });
  }
  if (!all.length) { toast('This PDF has no form to fill'); return; }
  const input = (f, i) => {
    const key = `f${i}`;
    if (f.kind === 'check') return `<label class="check"><input type="checkbox" data-field="${key}"${f.value ? ' checked' : ''}> ${escapeHtml(f.name)}</label>`;
    if (f.kind === 'choice' || f.kind === 'radio') {
      return `<label>${escapeHtml(f.name)}<select data-field="${key}"><option value=""></option>${f.options.map((o) => `<option${o === f.value ? ' selected' : ''}>${escapeHtml(o)}</option>`).join('')}</select></label>`;
    }
    return f.multiline
      ? `<label>${escapeHtml(f.name)}<textarea data-field="${key}" rows="3"${f.max ? ` maxlength="${f.max}"` : ''}>${escapeHtml(f.value)}</textarea></label>`
      : `<label>${escapeHtml(f.name)}<input type="text" data-field="${key}" value="${escapeHtml(f.value)}"${f.max ? ` maxlength="${f.max}"` : ''}></label>`;
  };
  const ok = await showPanel('Fill Form', `<div class="form-fields">${all.map(input).join('')}</div>
    <p class="hint">The answers become part of the pages when the file is saved, so every reader shows them the same and they cannot be changed by mistake.</p>`, 'OK');
  if (!ok) return;
  const fields = readFields();
  undo.do(() => {
    const forms = {};
    all.forEach((f, i) => {
      forms[f.source] ??= {};
      forms[f.source][f.name] = f.kind === 'check' ? Boolean(fields[`f${i}`]) : String(fields[`f${i}`] ?? '');
    });
    model.forms = forms;
    model.dirty = true;
  });
  toast(`${all.length} field(s) filled; they are written in when you save`);
}

function clearMarks() {
  return guard('Clear marks', async () => {
    const targets = targetPages();
    undo.do(() => model.clearMarks(targets));
    await rebuild();
    toast('Marks removed');
  });
}

function cropPages() {
  return guard('Crop', async () => {
    const targets = targetPages();
    const confirmed = await showPanel('Crop pages', cropForm(targets.length), 'Apply');
    if (!confirmed) return;

    const f = readFields();
    const crop = {
      top: (f.top ?? 0) / 100,
      bottom: (f.bottom ?? 0) / 100,
      left: (f.left ?? 0) / 100,
      right: (f.right ?? 0) / 100,
    };

    if (Object.values(crop).every((v) => v === 0)) {
      undo.do(() => model.clearCrop(targets));
      await rebuild();
      toast('Cropping removed');
      return;
    }

    undo.do(() => model.cropPages(targets, crop));
    await rebuild();
    toast(`Cropped ${targets.length} page${targets.length === 1 ? '' : 's'}`);
  });
}

// Zoom

/** Shows a page by its number, as Ctrl+G does in LibreOffice. */
async function goToPage() {
  if (bookView.open) {
    await goToPlace();
    return;
  }
  if (!model) return;
  const count = model.visibleCount;
  const form = `<div class="form-grid">
      <label for="goto-page">Page (1 to ${count})</label>
      <input id="goto-page" type="number" data-field="page" min="1" max="${count}" step="1" value="${viewer.currentPage + 1}" />
    </div>`;
  if (!(await showPanel('Go to page', form, 'Go'))) return;
  const page = Math.round(readFields().page);
  if (!Number.isFinite(page) || page < 1 || page > count) {
    toast(`There is no page ${page}; this document has ${count}`);
    return;
  }
  viewer.scrollToPage(page - 1);
}

/** Go to page in a book: a page of XPS or a comic, a chapter of EPUB. */
async function goToPlace() {
  const count = bookView.count;
  const what = bookView.paged ? 'Page' : 'Chapter';
  const form = `<div class="form-grid">
      <label for="goto-page">${what} (1 to ${count})</label>
      <input id="goto-page" type="number" data-field="page" min="1" max="${count}" step="1" value="${bookView.index + 1}" />
    </div>`;
  if (!(await showPanel(`Go to ${what.toLowerCase()}`, form, 'Go'))) return;
  const number = Math.round(readFields().page);
  if (!Number.isFinite(number) || number < 1 || number > count) {
    toast(`There is no ${what.toLowerCase()} ${number}; this book has ${count}`);
    return;
  }
  await bookView.go(number - 1);
}

/** Moves to another page: by a step, or to the first or the last. */
function turnPage(to) {
  if (bookView.open) {
    const turn = to === 'first' ? bookView.first() : to === 'last' ? bookView.last() : bookView.go(bookView.index + to);
    turn.catch((error) => toast(String(error?.message ?? error), true));
    return;
  }
  if (!model) return;
  const last = model.visibleCount - 1;
  const target = to === 'first' ? 0 : to === 'last' ? last : Math.max(0, Math.min(last, viewer.currentPage + to));
  viewer.scrollToPage(target);
}

// Zoom steps wait for the page to be drawn, so a fast wheel does not queue a long line of them.
let zooming = false;
async function zoomBy(factor) {
  if (!(model || bookView.open) || zooming) return;
  zooming = true;
  try {
    const scale = bookView.open ? bookView.scale : viewer.scale;
    await setZoom(Math.max(0.25, Math.min(6, scale * factor)));
  } finally {
    zooming = false;
  }
}

async function setZoom(scale) {
  if (bookView.open) {
    await bookView.setScale(scale);
    refreshControls();
    return;
  }
  if (!model) return;
  await viewer.setScale(scale, model);
  if (settings().showThumbnails) await thumbs.layout(model);
  refreshControls();
}

async function applyOpenZoom() {
  if (!model) return;
  await setZoom(settings().openZoom === 'actual' ? 1 : viewer.fitWidth(model));
}

// Search

function clearSearch() {
  searchHits = [];
  searchCursor = -1;
  ui.searchStatus.textContent = '';
  delete ui.searchInput.dataset.lastQuery;
}

function runSearch() {
  return guard('Search', async () => {
    const query = ui.searchInput.value;
    if (!query.trim()) {
      clearSearch();
      return;
    }

    // Repeating the same query steps through the results instead of searching
    // again, which on a long document is the difference between instant and
    // several seconds.
    const pages = model.visiblePages.map((p) => `${p.sourceId}:${p.originalIndex}`).join();
    if (searchHits.length > 0 && ui.searchInput.dataset.lastQuery === query && searchedPages === pages) {
      searchCursor = (searchCursor + 1) % searchHits.length;
    } else {
      ui.searchStatus.textContent = 'Searching…';
      searchHits = await viewer.findText(query, model);
      searchCursor = 0;
      ui.searchInput.dataset.lastQuery = query;
      searchedPages = pages;
    }

    if (searchHits.length === 0) {
      ui.searchStatus.textContent = 'No matches';
      return;
    }

    ui.searchStatus.textContent =
      `${searchCursor + 1} of ${searchHits.length} page${searchHits.length === 1 ? '' : 's'}`;
    viewer.scrollToPage(searchHits[searchCursor]);
  });
}

// Producing bytes

function buildOptions(audit = true) {
  lostPictures = [];
  return {
    audit, ...exportOptions, forms: model?.forms ?? {},
    onDropped: (count) => { notices.push(`${count} character(s) the standard font cannot write were left out`); },
    onRefused: (names) => { notices.push(`fields that could not be written: ${names.slice(0, 5).join(', ')}`); },
    onLeftBehind: ({ bookmarks, files }) => {
      const what = [bookmarks && 'bookmarks', files && `${files} attached file${files === 1 ? '' : 's'}`].filter(Boolean);
      if (what.length) notices.push(`${what.join(' and ')} left out, as they may repeat what is covered`);
    },
    onPictures: (list) => { lostPictures = list; },
  };
}

/** The pages where the last bytes made lost a whole picture to a box over part of it. */
let lostPictures = [];

/** Asks before such pictures are lost, since GRT cannot take out only the part covered; false when the person cancels. */
async function acceptLostPictures() {
  if (!lostPictures.length) return true;
  const pages = lostPictures.map((each) => each.page);
  const count = lostPictures.reduce((n, each) => n + each.count, 0);
  const choice = await showChoice('Take out the whole picture?', `<p>A box covers part of ${count === 1 ? 'a picture' : `${count} pictures`} on page${pages.length === 1 ? '' : 's'}
    ${pages.slice(0, 10).join(', ')}${pages.length > 10 ? '…' : ''}. So that nothing under the box stays in the file, the whole picture is taken out: a scanned page would be left blank.</p>`, [
    { id: 'cancel', label: 'Cancel', primary: true }, { id: 'save', label: 'Take it out and save' }]);
  return choice === 'save';
}

/** What the last bytes made left out, to be said with the outcome rather than under it. */
const notices = [];
const withNotices = (message) => [message, ...notices.splice(0)].join('; ');

/** Counts the panel needs, which the bytes alone cannot reveal. */
function reportContext() {
  return {
    redactions: model.countMarks('redact'),
    highlights: model.countMarks('highlight'),
    cropped: model.visiblePages.filter((p) => p.crop).length,
  };
}

/** The path every write goes through. */
async function writeWithConfirmation(bytes, path, title, sealWith = password) {
  if (!await acceptLostPictures()) return false;
  if (settings().fingerprintBeforeSave) {
    const report = await inspectBytes(bytes);
    const approved = await showPanel(title, renderReport(report, reportContext()), 'Save');
    if (!approved) return false;
  }
  await writePdf(bytes, path, sealWith);
  return true;
}

/** Asks whether the copy gets a password; undefined when the person cancels. */
async function askSavePassword() {
  let problem = '';
  for (;;) {
    const answer = showPanel('Save as', `
      ${passwordFields(password, problem)}
      <p class="hint">A PDF with a password is sealed with AES-256 and opens in any PDF reader that asks for it.</p>`, 'Choose file');
    wirePasswordFields();
    if (!await answer) return undefined;
    const chosen = passwordFrom(readFields());
    if (!chosen.error) return chosen.password;
    problem = chosen.error;
  }
}

/** Saves the document; silent, it asks and reports nothing. Resolves false when nothing was saved. */
async function saveDocument(forceDialog, { silent = false } = {}) {
  let path = forceDialog ? null : model.path;
  let sealWith = password;
  if (!path) {
    if (silent) return false;
    sealWith = await askSavePassword();
    if (sealWith === undefined) return false;
    path = await pickPdfToSave(model.path ?? 'document.pdf', 'Save PDF');
    if (!path) return false;
  }
  if (silent && settings().fingerprintBeforeSave) return false;
  // A signed file is never overwritten unasked: the copy written carries no signature.
  if (signedBytes && path === model.path) {
    if (silent) return false;
    const choice = await showChoice(`Save over “${baseName(path)}”?`, `<p>This PDF is signed. GRT checks digital signatures and does
      not make them, so the file written in its place carries none.</p>`, [
      { id: 'cancel', label: 'Cancel' },
      { id: 'copy', label: 'Save a copy…', primary: true },
      { id: 'over', label: 'Save over it' },
    ]);
    if (choice === 'copy') return saveDocument(true);
    if (choice !== 'over') return false;
  }

  const revision = keeper.revision;
  const bytes = await buildBytesFromPlan(model, model.buildPlan(), buildOptions());
  if (silent && lostPictures.length) return false;
  if (silent) {
    await writePdf(bytes, path, sealWith);
  } else if (!await writeWithConfirmation(bytes, path, `Fingerprint: ${baseName(path)}`, sealWith)) {
    return false;
  }

  password = sealWith;
  // The file written, which the document now is, carries no signature.
  signedBytes = null;
  model.path = path;
  model.dirty = keeper.revision !== revision;
  undo.markSaved();
  document.title = `${baseName(path)} - GRT Read`;
  updatePageIndicator();
  if (!silent) toast(withNotices(`Saved ${baseName(path)}`));
  await keeper.saved();
  return true;
}

function save(forceDialog) {
  return guard('Save', () => saveDocument(forceDialog));
}

function extract() {
  return guard('Extract', async () => {
    const targets = thumbs.selected;
    if (targets.length === 0) return;

    const path = await pickPdfToSave(withSuffix(model.path, '-extract'), 'Extract pages to');
    if (!path) return;

    const bytes = await buildBytesFromPlan(
      model, model.buildPlanFor(targets), buildOptions(),
    );
    const written = await writeWithConfirmation(
      bytes, path, `Fingerprint: ${targets.length} extracted page(s)`,
    );
    if (written) toast(withNotices(`Extracted ${targets.length} page(s)${password ? ', with the password of the document' : ''}`));
  });
}

/** A copy with its pictures encoded again, smaller; the document open stays as it is. */
function saveSmaller() {
  return guard('Compress', async () => {
    const confirmed = await showPanel('Save a smaller copy', `
      ${Object.entries(LEVELS).map(([key, level], i) => `<label class="inline"><input type="radio" name="level" data-field="level_${key}"${i === 1 ? ' checked' : ''}> ${escapeHtml(level.label)}</label>`).join('')}
      <p class="hint">Pictures are drawn again at the size chosen and kept only where that makes them smaller. Text and drawings are not touched.</p>`, 'Choose file');
    if (!confirmed) return;
    const fields = readFields();
    const level = LEVELS[Object.keys(LEVELS).find((key) => fields[`level_${key}`]) ?? 'medium'];
    const path = await pickPdfToSave(withSuffix(model.path, '-smaller'), 'Save the smaller copy');
    if (!path) return;
    const bytes = await buildBytesFromPlan(model, model.buildPlan(), { ...buildOptions(), compress: level });
    const before = model.sources.reduce((n, source) => n + (source?.bytes?.length ?? 0), 0);
    const written = await writeWithConfirmation(bytes, path, `Fingerprint: ${baseName(path)}`);
    const size = (n) => `${(n / 1048576).toFixed(n < 1048576 ? 2 : 1)} MB`;
    if (written) toast(withNotices(`Saved ${baseName(path)}: ${size(before)} became ${size(bytes.length)}`));
  });
}

/** A copy to share safely: scripts, attached files and links outside taken out, or every page made a picture. */
function saveClean() {
  return guard('Clean copy', async () => {
    const plan = model.buildPlan();
    const recognised = plan.some((step) => step.marks?.some((m) => m.type === 'ocr'));
    const confirmed = await showPanel('Save a clean copy', `
      <p>Scripts, programs to start, attached files and links that lead outside the file are taken out; links to its own pages stay.</p>
      <label class="check"><input type="checkbox" data-field="pictures"> Make every page a picture</label>
      <p class="hint">A copy made of pictures keeps only what is seen: no hidden text, layers or data survive.
      ${recognised ? 'The words recognised by OCR are laid over the pictures, so the copy can still be searched.' : 'Its text can no longer be searched or copied unless Recognise Text is run first.'}</p>`, 'Choose file');
    if (!confirmed) return;
    const { pictures } = readFields();
    const path = await pickPdfToSave(withSuffix(model.path, '-clean'), 'Save the clean copy');
    if (!path) return;
    let removed = { scripts: 0, links: 0, files: 0 };
    let bytes = await buildBytesFromPlan(model, plan, { ...buildOptions(), clean: true, onRemoved: (r) => { removed = r; } });
    if (pictures) {
      const drawn = await pagePictures(bytes, 150, (n, total) => toast(`Drawing page ${n} of ${total}`));
      // Words were read off each page as the viewer shows its source, so they carry that page's box and turn.
      const seen = await Promise.all(plan.map(async (step) => {
        const page = await viewer.docs.get(step.sourceId)?.getPage(step.originalIndex + 1);
        return page ? { box: boxOf(page.view), rotation: page.rotate } : null;
      }));
      bytes = await picturePdf(drawn.map((page, i) => ({
        ...page, words: recognisedWords(plan[i], seen[i]), seen: seen[i], onto: { box: page.box, rotation: page.rotation },
      })));
    }
    if (!await writeWithConfirmation(bytes, path, `Fingerprint: ${baseName(path)}`)) return;
    const taken = [[removed.scripts, 'script'], [removed.links, 'outside link'], [removed.files, 'attached file']]
      .filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}${n === 1 ? '' : 's'}`);
    toast(withNotices(`Saved ${baseName(path)}${pictures ? ' as pictures' : ''}${taken.length ? `; taken out: ${taken.join(', ')}` : ''}`));
  });
}

function split() {
  return guard('Split', async () => {
    const confirmed = await showPanel('Split document', splitForm(model.visibleCount), 'Choose folder');
    if (!confirmed) return;

    const fields = readFields();
    const size = Math.max(1, Math.floor(fields.size || 1));
    const prefix = (fields.prefix || 'part').replace(/[\\/:*?"<>|]/g, '_');

    const directory = await pickDirectory('Where to write the pieces');
    if (!directory) return;

    const total = model.visibleCount;
    const chunks = Math.ceil(total / size);
    // Zero-padded so the pieces sort correctly in a file manager.
    const width = String(chunks).length;
    const pathOf = (chunk) => joinPath(directory, `${prefix}-${String(chunk + 1).padStart(width, '0')}.pdf`);

    // Every name is looked at before anything is written.
    const there = [];
    for (let chunk = 0; chunk < chunks; chunk += 1) if (await fileExists(pathOf(chunk))) there.push(pathOf(chunk));
    if (there.includes(model.path)) throw new Error(`“${baseName(model.path)}” is the PDF open now; choose another name or folder`);
    if (there.length) {
      const names = there.slice(0, 5).map(baseName).join(', ');
      const choice = await showChoice('Replace files?', `<p>${there.length} of the ${chunks} files are already in this folder: ${escapeHtml(names)}${there.length > 5 ? '…' : ''}</p>`, [
        { id: 'cancel', label: 'Cancel', primary: true }, { id: 'over', label: 'Replace them' }]);
      if (choice !== 'over') return;
    }

    if (model.countMarks('redact')) {
      // Asked once, for all the pieces, before the first is written.
      await buildBytesFromPlan(model, model.buildPlan(), buildOptions(false));
      notices.length = 0;
      if (!await acceptLostPictures()) return;
    }

    for (let chunk = 0; chunk < chunks; chunk += 1) {
      const indices = [];
      for (let i = chunk * size; i < Math.min((chunk + 1) * size, total); i += 1) {
        indices.push(i);
      }
      const bytes = await buildBytesFromPlan(
        model, model.buildPlanFor(indices), buildOptions(false),
      );
      await writePdf(bytes, pathOf(chunk), password);
    }

    toast([...new Set([`Wrote ${chunks} file${chunks === 1 ? '' : 's'} into ${baseName(directory)}${password ? ', with the password of the document' : ''}`, ...notices.splice(0)])].join('; '));
  });
}

function showFingerprint() {
  return guard('Fingerprint', async () => {
    const bytes = await buildBytesFromPlan(model, model.buildPlan(), buildOptions());
    await showPanel(
      'Fingerprint of the unsaved output',
      renderReport(await inspectBytes(bytes), reportContext()),
    );
  });
}

// Output options

function editStamp() {
  return guard('Stamp', async () => {
    const confirmed = await showPanel('Watermark and page numbers',
      stampForm({
        watermark: exportOptions.watermark ?? {},
        pageNumbers: exportOptions.pageNumbers
          ? { ...exportOptions.pageNumbers, enabled: true }
          : {},
      }), 'Apply');
    if (!confirmed) return;

    const f = readFields();
    undo.do(() => {
      exportOptions = {
        ...exportOptions,
        watermark: f.watermarkText?.trim() ? { text: f.watermarkText.trim(), opacity: f.watermarkOpacity } : null,
        pageNumbers: f.numbersOn ? { start: f.numbersStart, format: f.numbersFormat || '{n}', position: f.numbersPosition } : null,
      };
      model.dirty = true;
    });
    updatePageIndicator();
    const missing = await unwritable(`${exportOptions.watermark?.text ?? ''}${exportOptions.pageNumbers?.format ?? ''}`);
    toast(`Applied to the next save; the pages on screen are unchanged${missing.length ? `. The standard font cannot write ${missing.slice(0, 12).join(' ')}${missing.length > 12 ? ' …' : ''}, which will be left out` : ''}`);
  });
}

function editMetadata() {
  return guard('Metadata', async () => {
    const confirmed = await showPanel('Metadata to write',
      metadataForm(exportOptions.metadata ?? {}), 'Apply');
    if (!confirmed) return;

    const f = readFields();
    const any = ['title', 'author', 'subject', 'keywords', 'creator', 'producer']
      .some((key) => f[key]?.trim());
    undo.do(() => {
      exportOptions = { ...exportOptions, metadata: any ? f : null };
      model.dirty = true;
    });
    updatePageIndicator();
    toast(any ? 'Metadata will be written on save' : 'Metadata will stay cleared');
  });
}

// Settings

function applySettingsToUi() {
  ui.workspace.classList.toggle('no-thumbs', !settings().showThumbnails);
}

function openSettings() {
  return guard('Settings', async () => {
    const before = { ...settings() };
    const confirmed = await showPanel('Settings',
      settingsForm(before, canPersist()), 'Apply');
    if (!confirmed) return;

    const f = readFields();
    const stored = await updateSettings({
      theme: f.theme,
      showThumbnails: f.showThumbnails,
      openZoom: f.openZoom,
      fingerprintBeforeSave: f.fingerprintBeforeSave,
      autosave: f.autosave,
    });
    keeper.setMode(settings().autosave);

    applySettingsToUi();
    if (model && before.showThumbnails !== settings().showThumbnails) {
      await rebuild();
    }

    toast(stored ? 'Settings saved' : 'Settings applied for this session only');
  });
}

// Command palette

/** Every command, in one list. */
// Printing

let printSetup = { size: 'document', orientation: 'portrait', pages: '' };

/** Prints the document as it would be saved: rotations, crops, marks and stamps included. */
async function printDocument() {
  if (!model) return;
  const bytes = await buildBytesFromPlan(model, model.buildPlan(), buildOptions(false));
  const renderer = await pageRenderer(bytes);
  try {
    const chosen = await printPreview({
      title: 'Print',
      setup: { ...printSetup, current: viewer.currentPage ?? 0 },
      controls: (s) => `
        <label>Pages<input type="text" data-print-field="pages" value="${escapeHtml(s.pages ?? '')}" placeholder="All ${renderer.count}" size="10"></label>
        <label>Paper<select data-print-field="size">
          <option value="document"${s.size === 'document' ? ' selected' : ''}>As the document</option>
          ${Object.entries(PAGE_SIZES).map(([id, size]) => `<option value="${id}"${s.size === id ? ' selected' : ''}>${size.label}</option>`).join('')}
        </select></label>
        ${s.size === 'document' ? '' : `<label>Orientation<select data-print-field="orientation">
          <option value="portrait"${s.orientation !== 'landscape' ? ' selected' : ''}>Portrait</option>
          <option value="landscape"${s.orientation === 'landscape' ? ' selected' : ''}>Landscape</option>
        </select></label>`}`,
      build: (s) => printablePages(renderer, s),
    });
    printSetup = { size: chosen.size, orientation: chosen.orientation, pages: chosen.pages };
  } finally {
    renderer.close();
  }
}

/** Compares the PDF open with another, page by page: words gained and lost, and how much of each drawing differs. */
async function compareWithPdf() {
  const path = await pickPdfToOpen('Compare with another PDF');
  if (!path) return;
  const opened = await withPassword(baseName(path), (given) => readPdf(path, given));
  if (!opened) return;
  toast('Comparing…');
  // The document as it is now, not as it was opened.
  const mine = await buildBytesFromPlan(model, model.buildPlan(), buildOptions(false));
  const { pages, truncated } = await comparePdfs(mine, opened.value);
  const differing = pages.filter((p) => p.only || p.added || p.removed || p.drawn > 0.002);
  const context = (list) => {
    // Each change with a few words around it, the rest left out.
    const keep = new Set();
    list.forEach((w, i) => { if (w.kind !== 'same') for (let k = i - 4; k <= i + 4; k += 1) keep.add(k); });
    let html = '';
    let gap = false;
    list.forEach((w, i) => {
      if (!keep.has(i)) { gap = true; return; }
      if (gap && html) html += ' … ';
      gap = false;
      const word = escapeHtml(w.word);
      html += w.kind === 'added' ? ` <ins>${word}</ins>` : w.kind === 'removed' ? ` <del>${word}</del>` : ` ${word}`;
    });
    return html;
  };
  const rows = differing.slice(0, 200).map((p) => `<div class="compare-page"><strong>Page ${p.number}</strong>: ${
    p.only === 'first' ? 'only in this PDF' : p.only === 'second' ? `only in ${escapeHtml(baseName(path))}`
      : `${p.added} word(s) added, ${p.removed} taken away${p.drawn > 0.002 ? `, ${(p.drawn * 100).toFixed(1)}% of the drawing differs` : ''}`}
    ${p.words && (p.added || p.removed) ? `<p class="compare-words">${context(p.words)}</p>` : ''}</div>`).join('');
  await showChoice('Compare PDFs', differing.length
    ? `<p>${pages.length - differing.length} page(s) the same, ${differing.length} different${truncated ? '; only the first 2000 pages were compared' : ''}.</p><div class="compare-list">${rows}</div>`
    : `<p>The ${pages.length} page(s) are the same, in their words and their drawing.</p>`, [{ id: 'ok', label: 'Close', primary: true }]);
}

const tabs = new Tabs({ pickFile: () => pickDocumentToOpen('Open in a new tab'), toast });
tabs.install().catch(() => {});
/** What the guide says about books, which open beside PDFs. */
const BOOK_PAGES = [{
  id: 'books',
  title: 'EPUB, XPS and comics',
  body: [
    'Open (Ctrl+O) or a drop opens an EPUB book, an XPS or OpenXPS document, or a CBZ comic, to read only. The side panel lists the contents or the pages.',
    'The arrow keys, Page Up and Page Down turn the pages or the chapters; Home and End go to the first and the last. Zoom makes the words of a book larger, or its pages.',
    'Each chapter or page is rebuilt from a short list of what may be shown: no script runs, no form can be filled, no film or sound plays, nothing outside the file is fetched and no link out of the book is followed; it is shown with its address.',
    'The fonts an XPS document carries are not loaded: its text is set in a font of this computer, at the places the document gives. TIFF and JPEG XR pictures are shown as grey boxes, and CBR and CB7 comics do not open.',
  ],
}];

installHelp({ name: 'GRT Read', about: 'PDF', pages: BOOK_PAGES, commands });

function commands() {
  const entry = (label, hint, run) => ({ id: label, label, hint, run });
  const needsDoc = (label, hint, run) => entry(label, hint, () => {
    if (!model) {
      toast(bookView.open ? 'A book is open to read only: this works on a PDF' : 'Open a PDF first');
      return;
    }
    run();
  });
  // Moving about and zooming work in a book as in a PDF.
  const viewable = (label, hint, run, aliases = []) => ({ ...entry(label, hint, () => {
    if (!model && !bookView.open) {
      toast('Open a PDF or a book first');
      return;
    }
    run();
  }), aliases });
  const fitWidth = () => setZoom(bookView.open ? bookView.fitWidth() : viewer.fitWidth(model));

  return [
    ...tabs.commands(),
    entry('Help', 'F1', () => openHelp()),
    entry('Open…', 'Ctrl+O', () => el('btn-open').click()),
    entry('Settings…', 'Ctrl+,', () => openSettings()),

    needsDoc('Save', 'Ctrl+S', () => save(false)),
    needsDoc('Save as…', 'Ctrl+Shift+S', () => save(true)),
    needsDoc('Append another PDF…', '', () => el('btn-merge').click()),
    needsDoc('Split into several files…', '', () => split()),
    needsDoc('Extract selected pages…', '', () => extract()),
    needsDoc('Save a smaller copy…', 'Compress', () => saveSmaller()),
    needsDoc('Save a clean copy…', 'Sanitize', () => saveClean()),
    needsDoc('Fingerprint', '', () => showFingerprint()),
    needsDoc('Compare with another PDF…', 'Compare', () => guard('Compare', compareWithPdf)),
    needsDoc('Print…', 'Ctrl+P', () => guard('Print', printDocument)),

    needsDoc('Rotate left', '', () => rotate(-90)),
    needsDoc('Rotate right', '', () => rotate(90)),
    needsDoc('Rotate 180', '', () => rotate(180)),
    needsDoc('Delete pages', 'Del', () => deletePages()),
    needsDoc('Crop pages…', '', () => cropPages()),

    needsDoc('Highlight mode', 'H', () => setMarkMode('highlight')),
    needsDoc('Redact mode', 'R', () => setMarkMode('redact')),
    needsDoc('Add a note', 'N', () => setMarkMode('note')),
    needsDoc('Add text', 'T', () => setMarkMode('text')),
    needsDoc('Place a signature image or picture…', '', () => setMarkMode('image')),
    needsDoc('Fill form…', '', () => guard('Fill form', fillForm)),
    needsDoc('Recognise text (OCR)…', 'OCR', () => guard('Recognise text', recogniseText)),
    needsDoc('Digital signatures…', '', () => guard('Digital signatures', digitalSignatures)),
    needsDoc('Clear marks on the selection', '', () => clearMarks()),

    needsDoc('Watermark and page numbers…', '', () => editStamp()),
    needsDoc('Metadata to write…', '', () => editMetadata()),

    viewable('Go to page…', 'Ctrl+G', () => guard('Go to page', goToPage), ['Go to chapter']),
    viewable('Next page', '→', () => turnPage(1), ['Next chapter', 'Turn the page']),
    viewable('Previous page', '←', () => turnPage(-1), ['Previous chapter']),
    viewable('First page', 'Home', () => turnPage('first'), ['First chapter', 'Beginning of the book']),
    viewable('Last page', 'End', () => turnPage('last'), ['Last chapter', 'End of the book']),
    viewable('Zoom in', 'Ctrl++', () => guard('Zoom', () => zoomBy(1.25)), ['Larger text']),
    viewable('Zoom out', 'Ctrl+-', () => guard('Zoom', () => zoomBy(1 / 1.25)), ['Smaller text']),
    viewable('Fit page width', 'Ctrl+0', () => fitWidth()),
    viewable('Actual size', '', () => setZoom(1)),
    needsDoc('Undo', 'Ctrl+Z', () => step(-1)),
    needsDoc('Redo', 'Ctrl+Y', () => step(1)),
  ];
}

// Events

el('btn-open').onclick = () => guard('Open', async () => {
  const path = await pickDocumentToOpen();
  if (path) await openConfirmed(path);
});

el('btn-merge').onclick = () => guard('Append', async () => {
  const path = await pickPdfToOpen('Append PDF');
  if (path) await appendPath(path);
});

el('btn-save').onclick = () => save(false);
el('btn-save-as').onclick = () => save(true);
el('btn-extract').onclick = () => extract();
el('btn-split').onclick = () => split();
el('btn-stamp').onclick = () => editStamp();
el('btn-crop').onclick = () => cropPages();
el('btn-highlight').onclick = () => setMarkMode('highlight');
el('btn-redact').onclick = () => setMarkMode('redact');
el('btn-clear-marks').onclick = () => clearMarks();
el('btn-note').onclick = () => setMarkMode('note');
el('btn-text').onclick = () => setMarkMode('text');
el('btn-picture').onclick = () => setMarkMode('image');
el('btn-form').onclick = () => guard('Fill form', fillForm);
el('btn-ocr').onclick = () => guard('Recognise text', recogniseText);
el('btn-metadata').onclick = () => editMetadata();
el('btn-fingerprint').onclick = () => showFingerprint();
el('btn-print').onclick = () => guard('Print', printDocument);
el('btn-settings').onclick = () => openSettings();
el('btn-commands').onclick = () => openPalette(commands());
el('btn-undo').onclick = () => step(-1);
el('btn-redo').onclick = () => step(1);
el('btn-rotate-left').onclick = () => rotate(-90);
el('btn-rotate-right').onclick = () => rotate(90);
el('btn-delete').onclick = () => deletePages();
el('btn-zoom-in').onclick = () => guard('Zoom', () => zoomBy(1.25));
el('btn-zoom-out').onclick = () => guard('Zoom', () => zoomBy(1 / 1.25));
el('btn-zoom-fit').onclick = () => guard('Zoom', () => setZoom(bookView.open ? bookView.fitWidth() : viewer.fitWidth(model)));
el('btn-search').onclick = () => runSearch();

ui.searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') runSearch();
});

document.addEventListener('keydown', (event) => {
  // While a dialog or the palette is open it owns the keyboard; each has its
  // own handler for Escape and Enter.
  if (isDialogOpen() || isPaletteOpen() || isPrintPreviewOpen()) return;

  const typing = event.target instanceof HTMLInputElement;
  const ctrl = event.ctrlKey || event.metaKey;

  if (ctrl && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openPalette(commands());
  } else if (ctrl && event.key.toLowerCase() === 'o') {
    event.preventDefault();
    el('btn-open').click();
  } else if (ctrl && event.key.toLowerCase() === 'p') {
    event.preventDefault();
    if (model) guard('Print', printDocument);
  } else if (ctrl && event.key.toLowerCase() === 's') {
    event.preventDefault();
    if (model) save(event.shiftKey);
  } else if (ctrl && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    ui.searchInput.focus();
    ui.searchInput.select();
  } else if (ctrl && event.key === ',') {
    event.preventDefault();
    openSettings();
  } else if (ctrl && event.key.toLowerCase() === 'g') {
    event.preventDefault();
    guard('Go to page', goToPage);
  } else if (ctrl && (event.key === '+' || event.key === '=') && (model || bookView.open)) {
    event.preventDefault();
    guard('Zoom', () => zoomBy(1.25));
  } else if (ctrl && event.key === '-' && (model || bookView.open)) {
    event.preventDefault();
    guard('Zoom', () => zoomBy(1 / 1.25));
  } else if (ctrl && event.key === '0' && (model || bookView.open)) {
    event.preventDefault();
    guard('Zoom', () => setZoom(bookView.open ? bookView.fitWidth() : viewer.fitWidth(model)));
  } else if (!typing && bookView.open && (['ArrowRight', 'ArrowLeft'].includes(event.key) || (ctrl && ['PageDown', 'PageUp'].includes(event.key)))) {
    event.preventDefault();
    turnPage(['ArrowRight', 'PageDown'].includes(event.key) ? 1 : -1);
  } else if (!typing && !ctrl && bookView.open && ['PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    readOn(event.key);
  } else if (!typing && !ctrl && model && ['PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    turnPage({ PageDown: 1, PageUp: -1, Home: 'first', End: 'last' }[event.key]);
  } else if (ctrl && event.key.toLowerCase() === 'z' && !typing) {
    event.preventDefault();
    step(event.shiftKey ? 1 : -1);
  } else if (ctrl && event.key.toLowerCase() === 'y' && !typing) {
    event.preventDefault();
    step(1);
  } else if (event.key === 'Delete' && !typing && model) {
    event.preventDefault();
    deletePages();
  } else if (event.key.toLowerCase() === 'h' && !typing && !ctrl && model) {
    setMarkMode('highlight');
  } else if (event.key.toLowerCase() === 'r' && !typing && !ctrl && model) {
    setMarkMode('redact');
  } else if (event.key.toLowerCase() === 'n' && !typing && !ctrl && model) {
    setMarkMode('note');
  } else if (event.key.toLowerCase() === 't' && !typing && !ctrl && model) {
    setMarkMode('text');
  } else if (event.key === 'Escape') {
    // Escape leaves marking first, and only clears the selection once there
    // is no mode to leave.
    if (viewer.markMode !== 'select') setMarkMode(viewer.markMode);
    else thumbs.clearSelection();
  }
});

/** Page Down and Page Up in a book: the next screen of a chapter, the next chapter at its end; a page of XPS or a comic. */
function readOn(key) {
  if (key === 'Home' || key === 'End' || bookView.paged) {
    turnPage({ PageDown: 1, PageUp: -1, Home: 'first', End: 'last' }[key]);
    return;
  }
  const area = ui.book;
  const atEnd = area.scrollTop + area.clientHeight >= area.scrollHeight - 2;
  const atStart = area.scrollTop <= 0;
  if (key === 'PageDown' && atEnd) turnPage(1);
  else if (key === 'PageUp' && atStart) turnPage(-1);
  else area.scrollBy({ top: (key === 'PageDown' ? 1 : -1) * area.clientHeight * 0.9 });
}

// Dropping a file opens it; dropping onto an open document appends it, which
// is the gesture people expect from a viewer that can merge. A book is opened in place of what is shown.
onFilesDropped((paths) => guard('Open', async () => {
  const book = paths.find(isBookPath);
  if (book) {
    if (await keeper.confirmLeave()) await openPath(book);
    if (paths.length > 1) toast('A book opens alone: the other files were not opened');
    return;
  }
  if (!model) {
    await openPath(paths[0]);
    for (const path of paths.slice(1)) await appendPath(path);
  } else {
    for (const path of paths) await appendPath(path);
  }
}));

window.addEventListener('resize', () => {
  if (model) thumbs.setCurrent(viewer.currentPage);
});

// Startup

(async function start() {
  const info = await runtimeInfo();
  await loadSettings(info.ephemeral);
  applySettingsToUi();

  if (info.ephemeral) el('ephemeral-note').classList.remove('hidden');
  refreshControls();

  // A file named on the command line opens straight away.
  const named = info.initialFile
    ?? new URLSearchParams(window.location.search).get('open');
  const initial = named && await fileExists(named) ? named : null;
  const recovered = await keeper.start({
    ephemeral: info.ephemeral, mode: settings().autosave, initialFile: initial,
  });
  if (initial && !recovered) {
    await guard('Open', () => openPath(initial));
  }
}());

// Exposed for the settings panel's "forget everything" affordance and for
// anyone poking at the program from the webview console.
window.GRT = { forgetSettings };
