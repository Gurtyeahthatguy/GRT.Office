/** Edit, Insert and Tools commands of Writer's that need little of their own: Go to Page, Edit Mode, the manual breaks, Calculate, Outline to Clipboard and pasting without formatting. */

import { insertText, splitBlock, blocksInRange, deleteRange, applyFormat, hasFormat } from './core/editor/commands.js';
import { collapsed, point, isCollapsed, containersInRange, fromDom, domPositionFor } from './core/editor/selection.js';
import { textLines } from './core/editor/line-numbers.js';
import { runsText, sliceRuns, makeBlock } from './core/editor/model.js';
import { calculate, formatResult } from './core/editor/calculate.js';
import { escapeHtml } from './core/panel.js';
import { writeClipboard } from './core/clipboard.js';

/** Writer's selection modes, as its status bar names them. */
export const SELECTION_MODES = { standard: 'Standard selection', extend: 'Extending selection', add: 'Adding selection', block: 'Block selection' };

/** The headings as an outline: their text, indented by level, numbered as the document numbers them. */
export function outlineOf(model, numberOf = () => null) {
  return model.blocks.filter((b) => b.kind === 'heading').map((b) => ({
    level: Math.max(1, Math.min(b.level ?? 1, 9)),
    text: [numberOf(b.id), runsText(b.runs ?? []).replaceAll('\uFFFC', '').trim()].filter(Boolean).join(' '),
  }));
}

/** The outline as plain text and as nested HTML lists. */
export function outlineClipboard(outline) {
  const text = outline.map((h) => `${'\t'.repeat(h.level - 1)}${h.text}`).join('\n');
  let html = '';
  let depth = 0;
  for (const h of outline) {
    while (depth < h.level) { html += '<ul>'; depth += 1; }
    while (depth > h.level) { html += '</ul>'; depth -= 1; }
    html += `<li>${escapeHtml(h.text)}</li>`;
  }
  while (depth > 0) { html += '</ul>'; depth -= 1; }
  return { text, html };
}

/** The text chosen, objects left out, lines joined as they stand. */
export function selectedPlainText(model, selection) {
  if (!selection || isCollapsed(selection)) return '';
  return containersInRange(selection, model).map((c) => {
    const runs = sliceRuns(model.runsOf(c.blockId, c.itemIndex) ?? [], c.from, c.to);
    return runs.filter((r) => !r.object).map((r) => r.text).join('');
  }).join('\n');
}

/**
 * @param {{model: () => Object, editor: Object, edit: Function, showPanel: Function, readFields: Function, toast: Function, surface: HTMLElement, pageCount: () => number, layout: () => string, numberOf: (id: string) => ?string, invalidate: () => void, readOnlyChanged: () => void}} app
 */
export function editTools(app) {
  const model = () => app.model();
  const sel = () => {
    app.editor.readSelection();
    return app.editor.selection;
  };
  let selectText = true;
  const toClipboard = (text, html = null) => (app.clipboard ?? writeClipboard)(text, html);

  /** Edit › Go to Page: the cursor to the first paragraph of a page. */
  async function goToPage() {
    const total = app.pageCount();
    const html = `<label class="field"><span>Go to page (1 to ${total})</span><input type="number" data-field="page" min="1" max="${total}" value="1" autofocus></label>`;
    if (!(await app.showPanel('Go to Page', html, 'Go'))) return;
    const page = Math.trunc(Number(app.readFields().page));
    if (!(page >= 1 && page <= total)) { app.toast(`There are ${total} pages`); return; }
    if (app.layout() !== 'single') {
      document.querySelector(`.page-view-frame[data-page="${page}"]`)?.scrollIntoView({ block: 'start' });
      return;
    }
    const markers = app.surface.querySelectorAll('.page-break');
    const marker = page === 1 ? null : markers[page - 2];
    let target = marker ? marker.nextElementSibling : app.surface.firstElementChild;
    while (target && !target.matches('[data-block], [data-block-container]') && !target.querySelector('[data-block]')) target = target.nextElementSibling;
    const host = target?.matches('[data-block]') ? target : target?.querySelector('[data-block]');
    if (host) {
      const item = host.dataset.item === undefined ? null : Number(host.dataset.item);
      app.editor.selection = collapsed(point(host.dataset.block, 0, item));
      app.editor.draw();
    }
    (marker ?? app.surface.firstElementChild)?.scrollIntoView({ block: 'start' });
    app.surface.focus({ preventScroll: true });
  }

  /** Edit › Edit Mode: off, the document can be read and not changed. */
  function toggleEditMode() {
    app.editor.readOnly = !app.editor.readOnly;
    applyEditMode();
    app.toast(app.editor.readOnly ? 'Read-only: Edit, Edit Mode makes the document editable again' : 'The document can be edited');
  }

  /**
   * Edit › Direct Cursor Mode: a click in the empty page under the text puts the cursor there, as Writer's does:
   * empty paragraphs fill the gap, and the last is centred, set right or indented to where the click fell.
   */
  let directCursor = false;
  function toggleDirectCursor() {
    directCursor = !directCursor;
    app.surface.classList.toggle('direct-cursor', directCursor);
    app.toast(directCursor ? 'Direct Cursor: click anywhere under the text to write there' : 'Direct Cursor is off');
  }
  const page = app.surface.parentElement ?? app.surface;
  page.addEventListener('mousedown', (event) => {
    if (!directCursor || app.editor.readOnly || event.button !== 0 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.target.closest?.('[data-block], [data-block-container], .text-drawing, .draw-anchor')) return;
    const blocks = model().blocks;
    const last = blocks[blocks.length - 1];
    const lastEl = last && app.surface.querySelector(`[data-block="${CSS.escape(last.id)}"], [data-block-container="${CSS.escape(last.id)}"]`);
    if (!lastEl) return;
    const box = app.surface.getBoundingClientRect();
    const zoom = app.surface.offsetWidth ? box.width / app.surface.offsetWidth : 1;
    const end = lastEl.getBoundingClientRect().bottom;
    if (event.clientY <= end || event.clientX < box.left || event.clientX > box.right) return;
    event.preventDefault();
    const look = getComputedStyle(lastEl);
    const line = (parseFloat(look.lineHeight) || parseFloat(look.fontSize) * 1.5 || 20) + (parseFloat(look.marginBottom) || 0);
    const count = Math.max(1, Math.min(200, Math.round((event.clientY - end) / zoom / line)));
    const x = (event.clientX - box.left) / zoom;
    const width = app.surface.clientWidth;
    const align = Math.abs(x - width / 2) < width * 0.1 ? 'center' : x > width * 0.85 ? 'right' : 'left';
    app.edit(() => {
      let block = null;
      for (let i = 0; i < count; i += 1) {
        block = makeBlock('paragraph');
        block.runs = [{ text: '' }];
        model().insertBlock(block);
      }
      if (align === 'left') model().setPara(block.id, { indent: Math.round(x * 72 / 96) });
      else model().setAlign(block.id, align);
      return collapsed(point(block.id, 0));
    });
    app.invalidate();
  });

  /**
   * Edit › Selection Mode and the status bar's selection field, as in Writer: Standard; Extending (F8), where moving the cursor or a click extends the selection;
   * Adding (Shift+F8), where a new selection joins those made before; Block (Alt+Shift+F8 or Ctrl+Shift+F8), where a rectangle across the lines chooses the part of each line inside it.
   */
  let mode = 'standard';
  // The parts chosen besides the selection itself: a block's part of each line, or the selections made before in Adding; each keeps the text it was made on.
  let parts = [];
  let drag = null;
  const host = app.surface.parentElement ?? app.surface;
  const mark = document.createElement('div');
  mark.className = 'block-area hidden';
  mark.setAttribute('aria-hidden', 'true');
  const shades = document.createElement('div');
  shades.className = 'selection-parts';
  shades.setAttribute('aria-hidden', 'true');
  host.append(mark, shades);
  const NAVIGATION = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
  const textOf = (p) => runsText(model().runsOf(p.blockId, p.itemIndex) ?? []);
  const part = (blockId, itemIndex, from, to) => ({ blockId, itemIndex: itemIndex ?? null, from, to, was: textOf({ blockId, itemIndex: itemIndex ?? null }) });

  function setSelectionMode(next) {
    mode = SELECTION_MODES[next] ? next : 'standard';
    clearBlock();
    app.surface.classList.toggle('block-mode', mode === 'block');
    app.modeChanged?.();
    app.toast(mode === 'block' ? 'Block selection: drag across the lines, or Shift and the arrows, to choose a rectangle of text' : SELECTION_MODES[mode]);
  }
  function clearBlock() {
    parts = [];
    mark.classList.add('hidden');
    shades.replaceChildren();
    app.surface.classList.remove('block-chosen');
  }
  const caretAt = (x, y) => { const r = document.caretRangeFromPoint?.(x, y); return r && app.surface.contains(r.startContainer) ? { node: r.startContainer, offset: r.startOffset } : null; };
  const toModel = (a, b) => fromDom(app.surface, { rangeCount: 1, anchorNode: a.node, anchorOffset: a.offset, focusNode: b.node, focusOffset: b.offset });

  /** The part of each line between two points on the screen. */
  function partsIn(x1, y1, x2, y2) {
    const box = app.surface.getBoundingClientRect();
    const scale = app.surface.offsetWidth ? box.width / app.surface.offsetWidth || 1 : 1;
    const left = Math.max(box.left + 1, Math.min(x1, x2));
    const right = Math.min(box.right - 1, Math.max(x1, x2));
    const top = Math.min(y1, y2);
    const bottom = Math.max(y1, y2);
    const out = [];
    for (const line of textLines(app.surface)) {
      const mid = box.top + (line.top + line.height / 2) * scale;
      if (line.blank || mid < top || mid > bottom) continue;
      const a = caretAt(left, mid);
      const b = caretAt(right, mid);
      const p = a && b ? toModel(a, b) : null;
      if (!p || p.anchor.blockId !== p.focus.blockId || (p.anchor.itemIndex ?? null) !== (p.focus.itemIndex ?? null)) continue;
      const from = Math.min(p.anchor.offset, p.focus.offset);
      const to = Math.max(p.anchor.offset, p.focus.offset);
      if (to > from) out.push(part(p.anchor.blockId, p.anchor.itemIndex, from, to));
    }
    return out;
  }

  /** A selection as the part of each paragraph or cell it covers. */
  const partsOf = (selection) => (selection && !isCollapsed(selection)
    ? containersInRange(selection, model()).filter((c) => c.to > c.from).map((c) => part(c.blockId, c.itemIndex, c.from, c.to)) : []);

  /**
   * The parts Copy, Cut, Delete and character formatting act on, in the document's order, those that overlap made one, those whose text has changed since left out;
   * null when the selection is only the editor's own.
   */
  function chosenParts() {
    parts = parts.filter((p) => textOf(p) === p.was);
    if (!parts.length || (mode !== 'add' && mode !== 'block')) return null;
    if (mode === 'add') app.editor.readSelection();
    const list = [...parts, ...(mode === 'add' ? partsOf(app.editor.selection) : [])];
    const order = (p) => [model().indexOf(p.blockId), p.itemIndex ?? -1, p.from];
    list.sort((a, b) => { const x = order(a); const y = order(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
    const out = [];
    for (const p of list) {
      const last = out[out.length - 1];
      if (last && last.blockId === p.blockId && last.itemIndex === p.itemIndex && p.from <= last.to) last.to = Math.max(last.to, p.to);
      else out.push({ ...p });
    }
    return out;
  }

  /** The chosen parts as text, a line each, objects left out. */
  const blockText = (list = chosenParts() ?? []) => list.map((p) => textOf(p).slice(p.from, p.to).replaceAll('\uFFFC', '')).join('\n');

  function deleteBlock(list = chosenParts() ?? []) {
    if (!list.length) return;
    const first = list[0];
    app.edit(() => {
      for (const p of [...list].reverse()) deleteRange(model(), { anchor: point(p.blockId, p.from, p.itemIndex), focus: point(p.blockId, p.to, p.itemIndex) });
      return collapsed(point(first.blockId, first.from, first.itemIndex));
    });
    clearBlock();
    app.invalidate();
  }

  /** Bold, italic and the other marks on every part at once, set or taken off for all of them alike; false when there are no parts. */
  function markParts(name, value) {
    const list = chosenParts();
    if (!list) return false;
    const ranges = list.map((p) => ({ anchor: point(p.blockId, p.from, p.itemIndex), focus: point(p.blockId, p.to, p.itemIndex) }));
    const on = value ?? !ranges.every((range) => hasFormat(model(), range, name));
    app.edit(() => {
      for (const range of ranges) applyFormat(model(), range, name, on);
      return app.editor.selection;
    }, { read: false });
    // Every part formatted stays chosen, the one being made included, so Delete or Copy after it reaches them all.
    parts = list.map((p) => ({ ...p, was: textOf(p) }));
    app.invalidate();
    return true;
  }

  function showMark(x1, y1, x2, y2) {
    const box = host.getBoundingClientRect();
    const scale = host.offsetWidth ? box.width / host.offsetWidth || 1 : 1;
    Object.assign(mark.style, {
      left: `${(Math.min(x1, x2) - box.left) / scale}px`, top: `${(Math.min(y1, y2) - box.top) / scale}px`,
      width: `${Math.abs(x2 - x1) / scale}px`, height: `${Math.abs(y2 - y1) / scale}px`,
    });
    mark.classList.remove('hidden');
  }

  /** Adding selection's earlier selections shaded where they now stand, the page drawn again since. */
  function showParts() {
    if (mode !== 'add') { if (shades.childElementCount) shades.replaceChildren(); return; }
    parts = parts.filter((p) => textOf(p) === p.was);
    const box = host.getBoundingClientRect();
    const scale = host.offsetWidth ? box.width / host.offsetWidth || 1 : 1;
    const rects = [];
    for (const p of parts) {
      const a = domPositionFor(app.surface, point(p.blockId, p.from, p.itemIndex));
      const b = domPositionFor(app.surface, point(p.blockId, p.to, p.itemIndex));
      if (!a || !b) continue;
      const range = document.createRange();
      try { range.setStart(a.node, a.offset); range.setEnd(b.node, b.offset); } catch { continue; }
      rects.push(...(range.getClientRects?.() ?? []));
    }
    shades.replaceChildren(...rects.map((r) => {
      const shade = document.createElement('div');
      shade.className = 'selection-part';
      Object.assign(shade.style, { left: `${(r.left - box.left) / scale}px`, top: `${(r.top - box.top) / scale}px`, width: `${r.width / scale}px`, height: `${r.height / scale}px` });
      return shade;
    }));
  }

  /** In Adding selection the selection made so far joins the others before the cursor goes elsewhere. */
  function keepCurrent() {
    app.editor.readSelection();
    const more = partsOf(app.editor.selection);
    if (!more.length) return;
    parts = [...parts, ...more];
    showParts();
  }

  // WebKit on Wayland can drop a selection a script made after a key a moment later; it is put back, unless the person did something else since.
  let held = null;
  function hold() {
    const s = document.getSelection();
    held = s?.rangeCount && !s.isCollapsed ? { at: performance.now(), points: [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset], left: 3 } : null;
  }
  function restoreHeld() {
    const s = document.getSelection();
    if (!held || !s?.isCollapsed) return;
    const [anchor, anchorOffset, focus, focusOffset] = held.points;
    const fresh = performance.now() - held.at <= 400;
    held.left -= 1;
    if (held.left <= 0 || !fresh) held = null;
    if (!fresh || !anchor.isConnected || !focus.isConnected || !app.surface.contains(anchor) || !app.surface.contains(focus)) return;
    s.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset);
    app.editor.readSelection();
  }
  const extending = (event) => mode === 'extend' && NAVIGATION.has(event.key) && !event.shiftKey && !event.altKey;
  document.addEventListener('keydown', (event) => { if (!extending(event)) held = null; }, true);
  for (const kind of ['mousedown', 'pointerdown']) document.addEventListener(kind, () => { held = null; }, true);
  document.addEventListener('selectionchange', restoreHeld);

  /** In Extending selection a key that moves the cursor extends the selection instead, as Shift with it would. */
  function extendBy(key, ctrl) {
    restoreHeld();
    const sel = document.getSelection();
    if (!sel?.rangeCount || typeof sel.modify !== 'function') return;
    const step = {
      ArrowLeft: ['backward', ctrl ? 'word' : 'character'], ArrowRight: ['forward', ctrl ? 'word' : 'character'],
      ArrowUp: ['backward', ctrl ? 'paragraph' : 'line'], ArrowDown: ['forward', ctrl ? 'paragraph' : 'line'],
      Home: ['backward', ctrl ? 'documentboundary' : 'lineboundary'], End: ['forward', ctrl ? 'documentboundary' : 'lineboundary'],
    }[key];
    if (step) sel.modify('extend', ...step);
    else for (let i = Math.max(1, Math.round((host.clientHeight || 600) / 20)); i > 0; i -= 1) sel.modify('extend', key === 'PageUp' ? 'backward' : 'forward', 'line');
    app.editor.readSelection();
    hold();
  }

  /** In Block selection the rectangle follows the selection Shift and the arrows make: from where it started to where the cursor is. */
  function blockFromSelection() {
    const sel = document.getSelection();
    if (mode !== 'block' || !sel?.rangeCount || sel.isCollapsed || !app.surface.contains(sel.focusNode)) { clearBlock(); return; }
    const caret = (node, offset) => {
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      return range.getClientRects()[0] ?? range.getBoundingClientRect();
    };
    const a = caret(sel.anchorNode, sel.anchorOffset);
    const f = caret(sel.focusNode, sel.focusOffset);
    const top = Math.min(a.top, f.top);
    const bottom = Math.max(a.bottom, f.bottom);
    parts = partsIn(a.left, top + 1, f.left, bottom - 1);
    if (!parts.length) { clearBlock(); return; }
    showMark(a.left, top, f.left, bottom);
    app.surface.classList.add('block-chosen');
  }

  app.surface.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || event.target.closest?.('.text-drawing')) return;
    if (mode === 'extend' && !event.shiftKey) {
      // A click extends the selection to where it lands, as Shift and a click would.
      const at = caretAt(event.clientX, event.clientY);
      const sel = document.getSelection();
      if (!at || !sel?.rangeCount || !app.surface.contains(sel.anchorNode)) return;
      event.preventDefault();
      sel.extend(at.node, at.offset);
      app.editor.readSelection();
      hold();
      return;
    }
    if (mode === 'add') { if (!event.shiftKey) keepCurrent(); return; }
    if (mode !== 'block') return;
    event.preventDefault();
    clearBlock();
    drag = { x: event.clientX, y: event.clientY, moved: false };
    app.surface.focus({ preventScroll: true });
  });
  window.addEventListener('mousemove', (event) => {
    if (!drag) return;
    if (Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) > 4) drag.moved = true;
    if (drag.moved) showMark(drag.x, drag.y, event.clientX, event.clientY);
  });
  window.addEventListener('mouseup', (event) => {
    if (!drag) return;
    const started = drag;
    drag = null;
    if (!started.moved) {
      // A click without a drag puts the cursor there, as in Standard.
      const at = caretAt(event.clientX, event.clientY);
      const p = at ? toModel(at, at) : null;
      if (p) { app.editor.selection = collapsed(p.focus); app.editor.draw(); }
      return;
    }
    parts = partsIn(started.x, started.y, event.clientX, event.clientY);
    if (!parts.length) clearBlock();
    else document.getSelection()?.removeAllRanges();
  });
  // Ctrl+Shift+F8 is Block selection, as on Writer's status bar, wherever the keyboard is.
  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.key !== 'F8' || event.target.closest?.('input, textarea, select, .panel')) return;
    event.preventDefault();
    setSelectionMode(mode === 'block' ? 'standard' : 'block');
  });
  app.surface.addEventListener('keydown', async (event) => {
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (event.key === 'Escape' && mode !== 'standard') {
      // Escape lets go of the parts chosen, and ends Extending selection.
      clearBlock();
      if (mode === 'extend') setSelectionMode('standard');
      return;
    }
    if (mode === 'extend' && NAVIGATION.has(event.key) && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      extendBy(event.key, ctrl);
      return;
    }
    if (mode === 'block' && event.shiftKey && NAVIGATION.has(event.key)) { setTimeout(blockFromSelection, 0); return; }
    if (mode === 'add' && NAVIGATION.has(event.key) && !event.shiftKey) { keepCurrent(); return; }
    const list = chosenParts();
    if (!list) return;
    if (ctrl && (key === 'c' || key === 'x')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      await toClipboard(blockText(list));
      if (key === 'x' && !app.editor.readOnly) deleteBlock(list);
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && !app.editor.readOnly) {
      event.preventDefault();
      event.stopImmediatePropagation();
      deleteBlock(list);
      return;
    }
    // Bold, italic and underline reach every part, through the editor's own keys.
    if (ctrl && ['b', 'i', 'u'].includes(key)) return;
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    // Anything else typed goes to the cursor alone, and the parts are let go.
    if (mode === 'block') document.getSelection()?.collapseToEnd?.();
    clearBlock();
  }, true);

  /** Read-only, the caret shows only when Select Text is on, as in Writer. */
  function applyEditMode() {
    app.surface.contentEditable = app.editor.readOnly && !selectText ? 'false' : 'true';
    app.surface.classList.toggle('read-only', app.editor.readOnly);
    app.readOnlyChanged();
  }

  function toggleSelectText() {
    selectText = !selectText;
    applyEditMode();
  }

  /** Insert › More Breaks: a break before the paragraph the cursor is in, or the paragraph split at the cursor first. */
  function breakHere(kind, pageNumber = null) {
    const at = sel();
    if (!at) return;
    if (kind === 'line') {
      app.edit(() => insertText(model(), at, '\n'));
      return;
    }
    const block = model().block(at.focus.blockId);
    if (block?.kind === 'table' || block?.kind === 'list') {
      // In a table or a list the break goes before the whole of it.
      app.edit(() => { setBreak(block, kind, pageNumber); return app.editor.selection; });
    } else {
      app.edit(() => {
        const length = runsText(model().runsOf(at.focus.blockId, at.focus.itemIndex) ?? []).length;
        const middle = isCollapsed(at) && at.focus.offset > 0 && at.focus.offset < length;
        const after = middle ? splitBlock(model(), at) : at;
        for (const id of blocksInRange(model(), middle ? after : at).slice(0, 1)) setBreak(model().block(id), kind, pageNumber);
        return after;
      });
    }
    app.invalidate();
  }

  function setBreak(block, kind, pageNumber) {
    if (!block) return;
    block.breakBefore = kind === 'column' ? 'column' : true;
    if (kind === 'page' && pageNumber) block.pageNumber = pageNumber;
    else delete block.pageNumber;
    model().dirty = true;
  }

  /** Insert › More Breaks › Manual Break: a line, a column or a page, the page perhaps numbered afresh. */
  async function manualBreak() {
    const html = `<fieldset><legend>Type</legend>
      <label class="inline"><input type="radio" name="mb-type" data-field="type" value="line"> Line break</label>
      <label class="inline"><input type="radio" name="mb-type" data-field="type" value="column"> Column break</label>
      <label class="inline"><input type="radio" name="mb-type" data-field="type" value="page" checked> Page break</label>
    </fieldset>
    <label class="field"><span>Page style</span><select data-field="style"><option>Default Page Style</option></select></label>
    <label class="inline"><input type="checkbox" data-field="change"> Change page number</label>
    <label class="field"><span>Number of the new page</span><input type="number" data-field="number" min="1" max="9999" value="1"></label>`;
    if (!(await app.showPanel('Insert Break', html, 'OK'))) return;
    const f = app.readFields();
    const kind = ['line', 'column', 'page'].includes(f.type) ? f.type : 'page';
    const number = Math.trunc(Number(f.number));
    breakHere(kind, kind === 'page' && f.change && number >= 1 && number <= 9999 ? number : null);
  }

  /** Tools › Calculate: the formula chosen worked out, its result put on the clipboard. */
  async function calculateSelection() {
    const text = selectedPlainText(model(), sel());
    if (!text.trim()) { app.toast('Choose a formula in the text first, such as 12*3+4'); return null; }
    const value = calculate(text);
    if (value === null) { app.toast(`${text.trim().slice(0, 40)} is not a formula Writer reads`); return null; }
    const result = formatResult(value);
    app.toast(await toClipboard(result) ? `= ${result}, copied` : `= ${result}`);
    return result;
  }

  /** File › Send › Outline to Clipboard: the headings, indented by level. */
  async function outlineToClipboard() {
    const outline = outlineOf(model(), app.numberOf);
    if (!outline.length) { app.toast('The document has no headings'); return; }
    const { text, html } = outlineClipboard(outline);
    app.toast(await toClipboard(text, html) ? `${outline.length === 1 ? 'One heading' : `${outline.length} headings`} copied` : 'The outline could not be copied');
  }

  return {
    goToPage, toggleEditMode, toggleSelectText, toggleDirectCursor, directCursorOn: () => directCursor,
    setSelectionMode, selectionMode: () => mode, selectionLabel: () => SELECTION_MODES[mode], chosenParts, markParts, showParts, blockParts: () => parts, blockText,
    readOnly: () => app.editor.readOnly, selectTextOn: () => selectText,
    breakHere, manualBreak, calculateSelection, outlineToClipboard, applyEditMode,
  };
}
