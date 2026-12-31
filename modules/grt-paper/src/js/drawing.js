/** Drawing objects in Paper, as Writer has them: shapes, text boxes, frames and pictures anchored to the text, the text running round them. */

import { DrawLayer } from './core/draw/layer.js';
import { drawCommands } from './core/draw/commands.js';
import { sizeCheckDialog } from './core/draw/dialogs.js';
import { cleanMedia, mediaType, MEDIA_LIMIT } from './core/draw/media.js';
import { imageMapDialog } from './core/image-map-dialog.js';
import { barcodeDialog } from './core/barcode-dialog.js';
import { areaAt } from './core/draw/image-map.js';
import { showLink } from './core/honest-links.js';
import { fillHolder, drawingHolder, cleanTextDrawing, WRAP_LABELS, flowChains, frameChain, chainHead } from './core/editor/drawings.js';
import { showPanel, readFields, escapeHtml, tabbed } from './core/panel.js';
import { watermarkElement } from './core/editor/watermark.js';
import { makeId } from './core/editor/ids.js';
import { OBJECT, normaliseRuns, runsText, itemsOf } from './core/editor/model.js';
import { fromDom } from './core/editor/selection.js';
import { naturalSize } from './core/images.js';
import { CONTROL_TYPES, CONTROL_SIZES, cleanControl, controlHtml, fitsMask, resetControl } from './core/draw/controls.js';

const shiftAll = (o, dx, dy) => {
  o.x += dx;
  o.y += dy;
  for (const c of o.children ?? []) shiftAll(c, dx, dy);
  return o;
};
const option = (value, label, chosen) => `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;
const CM = 96 / 2.54;

/**
 * @param {Object} app surface, sheet, overlay, pageLayer, model(), editor, images() (resource to URL), toast(message), changed() after an edit,
 *   pickPicture() -> resource, pictureBytes(resource) -> {bytes, type}, putPicture(bytes, type) -> resource, savePicture(resource), refresh()
 */
export function paperDrawing(app) {
  const model = () => app.model();
  /** The drawings as the layer works on them: positions from the top left of the text column, not from their anchors. */
  let view = [];
  /** Where each drawing's anchor puts the top left of its box, and where its holder's own frame starts. */
  const origins = new Map();
  const frames = new Map();
  const placedAt = new Map();

  // The picture in the text a command acts on, and whether one is running.
  let pictureInText = false;
  let picked = null;
  // The frame whose text is to run on into the next frame clicked.
  let linking = null;
  // Form › Design Mode: controls are chosen and moved in design mode, and filled in otherwise; a document opens as it says.
  let designMode = null;
  let wizards = true;
  const isDesign = () => designMode ?? model().formOptions?.openInDesign === true;
  const zoom = () => { const r = app.surface.getBoundingClientRect(); return app.surface.offsetWidth ? r.width / app.surface.offsetWidth : 1; };
  const toPage = (cx, cy) => { const r = app.surface.getBoundingClientRect(); const z = zoom(); return { x: (cx - r.left) / z, y: (cy - r.top) / z }; };
  const rel = (el) => {
    const r = el.getBoundingClientRect();
    const s = app.surface.getBoundingClientRect();
    const z = zoom();
    return { x: (r.left - s.left) / z, y: (r.top - s.top) / z, w: r.width / z, h: r.height / z };
  };
  const column = () => app.surface.clientWidth;

  /** The top of each page's text area, from the page breaks drawn between them. */
  function pageTops() {
    const tops = [0];
    for (const marker of app.surface.querySelectorAll('.page-break')) {
      const r = rel(marker);
      tops.push(r.y + r.h + (parseFloat(getComputedStyle(marker).marginBottom) || 0));
    }
    return tops;
  }

  /** The top paragraphs with the top of each one's area, in order. */
  function paragraphs() {
    const out = [];
    for (const block of model().blocks) {
      const el = app.surface.querySelector(`[data-block="${CSS.escape(block.id)}"], [data-block-container="${CSS.escape(block.id)}"]`);
      if (!el) continue;
      const r = rel(el);
      out.push({ id: block.id, top: r.y - (parseFloat(getComputedStyle(el).marginTop) || 0), bottom: r.y + r.h });
    }
    return out;
  }

  const controlMarkup = (o) => controlHtml(o, { design: isDesign() || app.editor.readOnly, items: o.control?.entries ?? [] });
  const options = () => ({ objects: model().drawings, image: (o) => app.images().get(o.resource) ?? null, control: controlMarkup });

  // Format › Watermark: the words on every page, under the text and over the paper.
  const watermarks = document.createElement('div');
  watermarks.className = 'page-watermarks';
  app.pageLayer.before(watermarks);
  function renderWatermarks(tops) {
    const w = model().page.watermark;
    if (!w) { watermarks.replaceChildren(); return; }
    const box = model().pageBox();
    const m = model().page.margins;
    watermarks.replaceChildren(...tops.map((top) => watermarkElement(w, {
      left: `calc(${box.width / 2 - m.left}mm)`, top: `calc(${top}px + ${box.height / 2 - m.top}mm)`, width: box.width, height: box.height,
    })));
  }

  /** Drawings anchored to a page sit on a layer of their own over the sheet. */
  function renderPageDrawings() {
    const tops = pageTops();
    renderWatermarks(tops);
    const holders = model().drawings.filter((o) => o.anchor.type === 'page').sort((a, b) => (a.z ?? 0) - (b.z ?? 0)).map((o) => {
      const top = tops[Math.min(o.anchor.page, tops.length) - 1];
      const holder = drawingHolder(o, options());
      Object.assign(holder.style, { left: `${o.x}px`, top: `${top + o.y}px` });
      return holder;
    });
    app.pageLayer.replaceChildren(...holders);
  }

  const holderOf = (id) => app.sheet.querySelector(`.text-drawing[data-id="${CSS.escape(id)}"]`);

  /** Works out where every drawing is after the text has been drawn or the pages cut, and gives the layer its copies. */
  function layout() {
    if (layer.gesture) return;
    renderPageDrawings();
    origins.clear();
    frames.clear();
    placedAt.clear();
    const tops = pageTops();
    view = model().drawings.map((o) => {
      const holder = holderOf(o.id);
      let origin = { x: 0, y: 0 };
      let frame = { x: 0, y: 0 };
      if (o.anchor.type === 'page') {
        origin = { x: 0, y: tops[Math.min(o.anchor.page, tops.length) - 1] };
      } else if (o.anchor.type === 'as-char') {
        const at = holder?.parentElement ? rel(holder.parentElement) : { x: 0, y: 0 };
        origin = { x: at.x - o.x, y: at.y - o.y };
        frame = null;
      } else if (holder?.parentElement) {
        const mark = rel(holder.parentElement);
        frame = { x: mark.x, y: mark.y };
        origin = { x: mark.x, y: mark.y + (parseFloat(holder.style.top) || 0) - o.y };
      }
      origins.set(o.id, origin);
      frames.set(o.id, frame);
      const copy = shiftAll(structuredClone(o), origin.x, origin.y);
      placedAt.set(o.id, { x: copy.x, y: copy.y });
      return copy;
    });
    const ids = new Set(view.map((o) => o.id));
    for (const id of [...layer.selection]) if (!ids.has(id)) layer.selection.delete(id);
    flowChains(app.sheet, model().drawings);
    renderOverlay();
  }

  // The handles have a holder of their own, so drawing them again leaves a text being typed into a shape where it is.
  const handles = document.createElement('div');
  handles.className = 'paper-handles';
  app.overlay.append(handles);
  function renderOverlay() {
    handles.replaceChildren(...layer.overlay());
    markPicked();
    app.overlay.classList.toggle('drawing-tool', Boolean(layer.tool || layer.pendingPath));
  }

  /** While the pointer moves an object, its holder follows; the text runs round it again once it is let go. */
  function redraw() {
    for (const v of view) {
      let holder = holderOf(v.id);
      const frame = frames.get(v.id);
      if (!holder) {
        holder = drawingHolder(v, options());
        app.pageLayer.append(holder);
        frames.set(v.id, { x: 0, y: 0 });
      }
      if (holder.classList.contains('editing-text')) continue;
      fillHolder(holder, v, options());
      const at = frames.get(v.id);
      if (at && !holder.classList.contains('as-char')) Object.assign(holder.style, { left: `${v.x - at.x}px`, top: `${v.y - at.y}px` });
      void frame;
    }
    flowChains(app.sheet, view);
    renderOverlay();
  }

  // Whether the pointer is being let go, so a drag rather than a key moved what is chosen; seen before the layer's own handler.
  let dropping = false;
  window.addEventListener('mouseup', () => { dropping = true; setTimeout(() => { dropping = false; }, 0); }, true);

  /** Where in the text a point of the page falls, the drawings looked through. */
  function textPointAt(x, y) {
    const r = app.surface.getBoundingClientRect();
    const z = zoom();
    const drawn = [...app.sheet.querySelectorAll('.text-drawing')];
    const was = drawn.map((h) => h.style.pointerEvents);
    drawn.forEach((h) => { h.style.pointerEvents = 'none'; });
    const range = document.caretRangeFromPoint?.(r.left + x * z, r.top + y * z);
    drawn.forEach((h, i) => { h.style.pointerEvents = was[i]; });
    if (!range || !app.surface.contains(range.startContainer)) return null;
    const node = range.startContainer;
    return fromDom(app.surface, { rangeCount: 1, anchorNode: node, anchorOffset: range.startOffset, focusNode: node, focusOffset: range.startOffset })?.focus ?? null;
  }

  /** Where an as-character drawing's character stands in the text. */
  function characterOf(id) {
    const find = (runs, blockId, itemIndex) => {
      let offset = 0;
      for (const run of runs ?? []) {
        if (run.object?.type === 'drawing' && run.object.id === id) return { blockId, itemIndex, offset };
        offset += run.text.length;
      }
      return null;
    };
    for (const block of model().blocks) {
      const found = find(block.runs, block.id, null) ?? (itemsOf(block) ?? []).reduce((hit, item, i) => hit ?? find(item.runs, block.id, i), null);
      if (found) return found;
    }
    return null;
  }

  /** An as-character drawing let go elsewhere goes into the line there, as Writer moves it; false when it stays. */
  function moveCharacter(id, at) {
    const here = characterOf(id);
    if (!at || !here) return false;
    const same = here.blockId === at.blockId && (here.itemIndex ?? null) === (at.itemIndex ?? null);
    if (same && (at.offset === here.offset || at.offset === here.offset + 1)) return false;
    dropCharacters(new Set([id]));
    insertCharacter(id, at.blockId, same && at.offset > here.offset ? at.offset - 1 : at.offset, at.itemIndex ?? null);
    return true;
  }

  /** The layer's copies back into the document, each moved one anchored again where it now lies. */
  function writeBack() {
    const tops = pageTops();
    const paras = paragraphs();
    const old = new Map(model().drawings.map((o) => [o.id, o]));
    const relocated = [];
    const kept = view.map((v) => {
      const before = old.get(v.id);
      let anchor = structuredClone(v.anchor ?? before?.anchor ?? { type: 'char' });
      const placed = placedAt.get(v.id);
      const moved = !placed || Math.abs(placed.x - v.x) > 0.01 || Math.abs(placed.y - v.y) > 0.01;
      let origin = origins.get(v.id) ?? { x: 0, y: 0 };
      if (anchor.type === 'page') {
        if (moved) {
          let page = 1;
          tops.forEach((top, i) => { if (v.y >= top - 1) page = i + 1; });
          anchor = { type: 'page', page };
          origin = { x: 0, y: tops[page - 1] };
        }
      } else if (anchor.type !== 'as-char' && (moved || !anchor.block)) {
        // Moving a drawing anchors it to the paragraph it now starts in, as Writer does.
        let at = paras[0];
        for (const p of paras) if (v.y >= p.top - 0.5) at = p;
        if (at) { anchor = { ...anchor, block: at.id }; origin = { x: 0, y: at.top }; }
      }
      const out = shiftAll(structuredClone(v), -origin.x, -origin.y);
      if (anchor.type === 'as-char') {
        const stays = before?.anchor?.type === 'as-char';
        out.x = stays ? before.x : 0;
        out.y = stays ? before.y : 0;
        // Dragged by the pointer, not sized and not nudged by the keys, it goes into the line where it is let go.
        if (stays && placed && moved && dropping && v.w === before.w && v.h === before.h) relocated.push({ id: v.id, at: textPointAt(v.x, v.y + v.h / 2) });
      }
      out.anchor = anchor;
      return cleanTextDrawing(out);
    }).filter(Boolean);
    const gone = new Set([...old.keys()].filter((id) => !kept.some((o) => o.id === id)));
    model().drawings = kept;
    if (gone.size) dropCharacters(gone);
    for (const { id, at } of relocated) {
      if (!moveCharacter(id, at)) continue;
      const d = kept.find((o) => o.id === id);
      if (d) d.anchor = { type: 'as-char', block: at.blockId };
    }
  }

  /** Takes out of the text the characters of as-character drawings that are no more. */
  function dropCharacters(ids) {
    const strip = (runs) => normaliseRuns((runs ?? []).filter((r) => !(r.object?.type === 'drawing' && ids.has(r.object.id))));
    for (const block of model().blocks) {
      if (block.runs) block.runs = strip(block.runs);
      for (const item of block.items ?? []) item.runs = strip(item.runs);
      for (const row of block.rows ?? []) for (const cell of row.cells) cell.runs = strip(cell.runs);
    }
  }

  /** One undo step for what the layer did, the text drawn again round the result. */
  function commit(before) {
    writeBack();
    record(before);
  }

  function record(before) {
    const { editor } = app;
    editor.undo.past.push({ ...before, selection: editor.selection });
    if (editor.undo.past.length > editor.undo.limit) editor.undo.past.shift();
    editor.undo.future.length = 0;
    model().dirty = true;
    editor.draw();
    app.changed();
  }

  /** A change to the document's drawings made outside the layer, as one undo step. */
  function change(mutate) {
    const before = model().snapshot();
    if (mutate() === false) return false;
    record(before);
    return true;
  }

  const host = {
    objects: () => view,
    toPage,
    snapshot: () => model().snapshot(),
    commit,
    redraw,
    selectionChanged: () => {
      if (linking && layer.selection.size === 1) finishLink([...layer.selection][0]);
      else if (linking && !layer.selection.size) linking = null;
      if (layer.selection.size) app.sheet.focus({ preventScroll: true });
      app.refresh();
    },
    page: () => ({ w: column(), h: app.surface.offsetHeight }),
    makeId: () => makeId('d'),
    add: (o) => {
      const fresh = { wrap: o.kind === 'image' ? 'optimal' : 'through', anchor: { type: 'char' }, ...o };
      view.push(fresh);
      return fresh;
    },
    remove: (ids) => { const doomed = new Set(ids); view = view.filter((o) => !doomed.has(o.id)); },
    // A read-only document leaves its drawings where they are.
    claims: (event, hit) => !app.editor.readOnly && (hit.kind === 'handle' || Boolean(event.target?.closest?.(isDesign() ? '.text-drawing' : '.text-drawing:not(.control)'))),
    create: (tool, box) => {
      if (tool.kind !== 'text') return null;
      const o = {
        id: makeId('d'), kind: 'shape', shape: 'rectangle', x: box.x, y: box.y, w: Math.max(box.w, 120), h: Math.max(box.h, 40), rotation: 0,
        fillLook: { type: 'none' }, line: tool.frame ? { color: '#000000', width: 1 } : { style: 'none' }, text: '', wrap: tool.frame ? 'optimal' : 'through',
        anchor: { type: 'char' }, ...(tool.frame ? { frame: true } : {}), name: tool.frame ? 'Frame' : 'Text Box',
      };
      setTimeout(() => editText(o.id), 0);
      return o;
    },
    doubleClick: (hit) => { if (hit.kind === 'object') editText(hit.id); },
    announce: (text) => app.toast(text),
    grid: () => app.grid?.() ?? null,
    helplines: () => app.helplines?.() ?? true,
  };
  const layer = new DrawLayer(app.sheet, host);

  // Presses in the text let go of the drawings chosen; Alt and a press chooses one behind the text.
  app.surface.addEventListener('mousedown', (event) => {
    if (event.target.closest('.text-drawing')) return;
    if (layer.selection.size) layer.select([]);
  });
  app.sheet.addEventListener('mousedown', (event) => {
    if (!event.altKey || event.button !== 0) return;
    const under = document.elementsFromPoint(event.clientX, event.clientY).find((n) => n.closest?.('.text-drawing'));
    const id = under?.closest('.text-drawing')?.dataset.id;
    if (!id || !view.some((o) => o.id === id)) return;
    event.preventDefault();
    event.stopPropagation();
    layer.select([id]);
  }, true);

  /** The keys of the chosen drawings: arrows move them, Delete takes them away, Escape gives the cursor back to the text. */
  document.addEventListener('keydown', (event) => {
    if (!layer.selection.size && !layer.tool && !layer.pendingPath) return;
    if (event.target.closest?.('input, textarea, select, .panel, .editing') || event.target.isContentEditable) return;
    if (event.key === 'Escape' && layer.selection.size && !layer.scope.length && !layer.tool) {
      layer.select([]);
      app.surface.focus();
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && layer.selection.size === 1 && !layer.pendingPath) {
      event.preventDefault();
      editText([...layer.selection][0]);
      return;
    }
    if (layer.key(event)) { event.preventDefault(); event.stopPropagation(); }
  }, true);

  /** Typing into a shape or a text box: a box over it, its text saved when the box is left. */
  function editText(clicked) {
    const at = view.find((x) => x.id === clicked);
    // Linked frames hold one text, kept in the first of them: typing in any of them changes it.
    const id = at?.frame ? chainHead(view, clicked) : clicked;
    const o = view.find((x) => x.id === id);
    if (!o || !at || !['shape', 'path'].includes(o.kind)) return;
    const chain = o.chain ? frameChain(view, id).map((x) => holderOf(x.id)) : [holderOf(id)];
    const box = document.createElement('textarea');
    box.className = 'editing drawing-editor';
    box.value = o.text ?? '';
    box.setAttribute('aria-label', 'Text of the shape');
    Object.assign(box.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${Math.max(at.w, 60)}px`, height: `${Math.max(at.h, 30)}px` });
    for (const holder of chain) holder?.classList.add('editing-text');
    app.overlay.append(box);
    box.focus();
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      box.remove();
      for (const holder of chain) holder?.classList.remove('editing-text');
      // The pages may have been laid out again while typing: the layer's copy of the object is looked up afresh.
      const live = view.find((x) => x.id === id);
      if (keep && live && box.value !== (live.text ?? '')) {
        const before = model().snapshot();
        live.text = box.value;
        commit(before);
      } else if (!o.text && !box.value && o.name === 'Text Box' && !o.frame) {
        // A text box drawn and left empty is not kept, as in Writer.
        change(() => { model().drawings = model().drawings.filter((d) => d.id !== id); });
      }
    };
    box.addEventListener('blur', () => finish(true));
    box.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); finish(true); app.sheet.focus(); }
      event.stopPropagation();
    });
  }

  // The commands of drawing objects, with Writer's names.

  const pictures = {
    bytes: (o) => app.pictureBytes(o.resource),
    put: async (bytes, type) => app.putPicture(bytes, type),
    href: (o) => app.images().get(o.resource),
    natural: (o) => { const d = app.pictureBytes(o.resource); return d ? naturalSize(d.bytes) : null; },
    pick: async () => { const resource = await app.pickPicture(); return resource ? app.pictureBytes(resource) : null; },
    save: (o) => app.savePicture(o.resource),
    label: (o) => o.name ?? 'Image',
  };
  // Format › Image on a picture in the text: while one of its commands runs, the picture clicked, or the one the cursor is on, counts as chosen.
  const pictureHere = () => {
    const block = model().block(picked ?? app.editor.selection?.anchor?.blockId);
    return block?.kind === 'image' && block.resource ? block : null;
  };
  /** A click on a picture in the text chooses it, as in Writer; a click anywhere else lets it go. */
  app.surface.addEventListener('mousedown', (event) => {
    const figure = event.target.closest?.('figure.block.image');
    picked = figure && event.target.closest('img') ? figure.dataset.block : null;
    markPicked();
  }, true);
  app.surface.addEventListener('keydown', () => { if (picked) { picked = null; markPicked(); } }, true);
  function markPicked() {
    for (const figure of app.surface.querySelectorAll('figure.picked')) figure.classList.remove('picked');
    if (picked) app.surface.querySelector(`[data-block="${CSS.escape(picked)}"]`)?.classList.add('picked');
  }
  const commands = drawCommands({
    layer,
    host: { snapshot: host.snapshot, commit, redraw, makeId: host.makeId, page: host.page, selectionChanged: host.selectionChanged },
    toast: app.toast,
    unit: { per: CM, label: 'cm', inch: 96 },
    images: pictures,
    shapeText: (o) => o.text ?? '',
    setShapeText: (o, text) => { o.text = text; },
    alsoChosen: () => (pictureInText && !layer.selection.size && pictureHere() ? [pictureHere()] : []),
  });

  /** Runs an image command on the chosen picture, or on the one in the text at the cursor. */
  async function onPicture(run) {
    pictureInText = true;
    try {
      await run();
    } finally {
      pictureInText = false;
    }
  }

  /** Format › Image › Graphic Size Check: every picture, in the text and drawn over it, with the resolution it prints at. */
  async function sizeCheck() {
    const shown = [
      ...model().blocks.filter((b) => b.kind === 'image' && b.resource).map((b) => ({ o: b, name: `Image in the text${b.caption && runsText(b.caption) ? `: ${runsText(b.caption)}` : ''}` })),
      ...view.filter((o) => o.kind === 'image').map((o) => ({ o, name: o.name ?? 'Image' })),
    ];
    const rows = shown.map(({ o, name }) => {
      const n = pictures.natural(o);
      const inches = o.w / 96;
      return n ? { name, pixels: `${n.w} × ${n.h}`, shown: `${(o.w / CM).toFixed(1)} × ${(o.h / CM).toFixed(1)} cm`, dpi: Math.round(n.w / Math.max(inches, 1e-6)) } : null;
    }).filter(Boolean);
    await sizeCheckDialog(rows);
  }

  const chosenIds = () => [...layer.selection];

  /** Format › Align Text › Top, Center or Bottom: where the text sits up and down in the chosen shapes and text boxes. */
  function textAnchor(valign) {
    const ids = new Set(chosenIds());
    if (!ids.size) return false;
    change(() => {
      for (const o of model().drawings) if (ids.has(o.id)) o.textLook = { ...(o.textLook ?? {}), valign };
    });
    return true;
  }
  const needChosen = () => {
    if (layer.selection.size) return true;
    // A picture standing in the text as a paragraph of its own becomes a drawing that can float.
    const id = app.editor.selection?.anchor?.blockId;
    if (model().block(id)?.kind === 'image' && floatImageBlock(id)) return true;
    app.toast('Choose a drawing, a picture or a text box first');
    return false;
  };

  /** Anchor: the chosen drawings anchored again, staying where they are on the page. */
  function anchorTo(type) {
    if (!needChosen()) return;
    const before = model().snapshot();
    const caret = app.editor.selection?.anchor;
    for (const v of view.filter((o) => layer.selection.has(o.id))) {
      const was = v.anchor?.type;
      if (was === type) continue;
      if (type === 'as-char') {
        // As Character puts the drawing in the line where the cursor is, or at the start of its paragraph.
        const block = caret?.blockId ?? v.anchor?.block ?? model().blocks[0].id;
        insertCharacter(v.id, block, caret?.blockId === block ? caret.offset : 0, caret?.blockId === block ? caret.itemIndex : null);
        v.anchor = { type: 'as-char', block };
        v.x = 0; v.y = 0;
        placedAt.delete(v.id);
        continue;
      }
      if (was === 'as-char') dropCharacters(new Set([v.id]));
      v.anchor = type === 'page' ? { type: 'page', page: 1 } : { type, block: v.anchor?.block ?? null };
      // Anchored again, the drawing is placed afresh from where it is now.
      placedAt.delete(v.id);
    }
    writeBack();
    record(before);
  }

  /** The drawing's character put in a paragraph's text. */
  function insertCharacter(id, blockId, offset, itemIndex) {
    const runs = model().runsOf(blockId, itemIndex) ?? [];
    const out = [];
    let seen = 0;
    let done = false;
    for (const run of runs) {
      const length = run.text.length;
      if (!done && seen + length >= offset && !run.object) {
        const cut = offset - seen;
        if (cut > 0) out.push({ ...run, text: run.text.slice(0, cut) });
        out.push({ text: OBJECT, object: { type: 'drawing', id } });
        if (cut < length) out.push({ ...run, text: run.text.slice(cut) });
        done = true;
      } else out.push(run);
      seen += length;
    }
    if (!done) out.push({ text: OBJECT, object: { type: 'drawing', id } });
    model().setRuns(blockId, normaliseRuns(out), itemIndex);
  }

  function wrapAs(wrap) {
    if (!needChosen()) return;
    const before = model().snapshot();
    for (const v of view.filter((o) => layer.selection.has(o.id))) v.wrap = wrap;
    commit(before);
  }
  const wrapOn = (wrap) => view.some((o) => layer.selection.has(o.id) && o.wrap === wrap);
  const anchorOn = (type) => view.some((o) => layer.selection.has(o.id) && o.anchor?.type === type);

  function firstParagraph() {
    if (!needChosen()) return;
    const before = model().snapshot();
    const on = !view.filter((o) => layer.selection.has(o.id)).every((o) => o.wrapFirst);
    for (const v of view.filter((o) => layer.selection.has(o.id))) { if (on) v.wrapFirst = true; else delete v.wrapFirst; }
    commit(before);
  }

  /** Wrap, Edit: the wrap, its spacing and First Paragraph in one dialog, as Writer's Wrap tab. */
  async function wrapDialog() {
    if (!needChosen()) return;
    const o = view.find((x) => layer.selection.has(x.id));
    const html = `<div class="form-grid">
      <label class="field"><span>Settings</span><select data-field="wrap">${Object.entries(WRAP_LABELS).map(([v, l]) => option(v, l.replace(/^Wrap /, ''), o.wrap)).join('')}</select></label>
      <label class="field"><span>Spacing (cm)</span><input type="number" data-field="gap" min="0" max="5" step="0.05" value="${((o.gap ?? 0) / CM).toFixed(2)}"></label>
      <label class="check"><input type="checkbox" data-field="first"${o.wrapFirst ? ' checked' : ''}> First paragraph</label></div>`;
    if (!(await showPanel('Wrap', html, 'OK'))) return;
    const f = readFields();
    const before = model().snapshot();
    for (const v of view.filter((x) => layer.selection.has(x.id))) {
      v.wrap = f.wrap;
      v.gap = Math.max(0, Math.min(5, Number(f.gap) || 0)) * CM;
      if (f.first) v.wrapFirst = true; else delete v.wrapFirst;
    }
    commit(before);
  }

  /** Position and Size of Writer: the anchor and where the drawing stands from it, besides its size. */
  // Format › Frame and Object › Link Frames: the text of one frame runs on into an empty one, as in Writer.
  const allFrames = () => model().drawings.filter((d) => d.frame);
  /** Why a frame's text cannot run on into another, or null when it can. */
  function linkRefusal(from, to) {
    const list = model().drawings;
    if (!from?.frame || !to?.frame) return 'Only frames can be linked';
    if (from.id === to.id) return 'A frame cannot be linked to itself';
    if (from.chain) return `${from.name || 'The frame'} is already linked to another frame`;
    if (to.text) return 'The frame the text runs on into must be empty';
    if (list.some((d) => d.chain === to.id)) return `${to.name || 'That frame'} already has text running into it`;
    if (frameChain(list, to.id).some((d) => d.id === from.id)) return 'The frames would run round in a loop';
    return null;
  }
  function link(fromId, toId) {
    const from = model().drawings.find((d) => d.id === fromId);
    const to = model().drawings.find((d) => d.id === toId);
    const refusal = linkRefusal(from, to);
    if (refusal) { app.toast(refusal); return false; }
    change(() => { from.chain = to.id; });
    app.toast(`${from.name || 'Frame'} now runs on into ${to.name || 'the next frame'}`);
    return true;
  }
  function finishLink(id) {
    const from = linking;
    linking = null;
    if (id !== from) setTimeout(() => link(from, id), 0);
  }
  function linkFrames() {
    const chosen = chosenIds().map((id) => model().drawings.find((d) => d.id === id)).filter((d) => d?.frame);
    if (chosen.length === 2) return link(chosen[0].id, chosen[1].id);
    if (chosen.length !== 1) { app.toast(allFrames().length < 2 ? 'Insert two frames to link' : 'Choose the frame whose text runs on'); return false; }
    if (chosen[0].chain) { app.toast(`${chosen[0].name || 'The frame'} is already linked to another frame`); return false; }
    linking = chosen[0].id;
    app.toast('Click the empty frame the text runs on into');
    return true;
  }
  /** Format › Frame and Object › Unlink Frames: the chosen frame keeps its text to itself, and the frames after it are empty again. */
  function unlinkFrames() {
    const ids = new Set(chosenIds());
    const linked = model().drawings.filter((d) => (ids.has(d.id) && d.chain) || (d.chain && ids.has(d.chain)));
    if (!linked.length) { app.toast('The chosen frame is not linked'); return false; }
    change(() => { for (const d of linked) delete d.chain; });
    return true;
  }

  /** Format › Frame and Object › Properties on a frame: Writer's Frame dialog, its type, options, wrap, borders and area. */
  async function frameDialog(o, stored) {
    const list = model().drawings;
    const from = list.find((d) => d.chain === o.id);
    const targets = list.filter((d) => d.frame && d.id !== o.id && (d.id === stored.chain || !linkRefusal({ ...stored, chain: undefined }, d)));
    const line = stored.line?.style === 'none' ? null : stored.line;
    const fill = stored.fillLook?.type === 'solid' ? stored.fillLook.color : null;
    const html = tabbed(`<h3 class="form-heading">Type</h3><div class="form-grid">
      <label class="field"><span>Anchor</span><select data-field="anchor">${[['page', 'To page'], ['paragraph', 'To paragraph'], ['char', 'To character'], ['as-char', 'As character']].map(([v, l]) => option(v, l, o.anchor?.type)).join('')}</select></label>
      <label class="field"><span>Horizontal (cm)</span><input type="number" data-field="x" step="0.05" value="${((stored.x ?? 0) / CM).toFixed(2)}"></label>
      <label class="field"><span>Vertical (cm)</span><input type="number" data-field="y" step="0.05" value="${((stored.y ?? 0) / CM).toFixed(2)}"></label>
      <label class="field"><span>Width (cm)</span><input type="number" data-field="w" min="0.05" step="0.05" value="${(o.w / CM).toFixed(2)}"></label>
      <label class="field"><span>Height (cm)</span><input type="number" data-field="h" min="0.05" step="0.05" value="${(o.h / CM).toFixed(2)}"></label></div>
      <h3 class="form-heading">Options</h3><div class="form-grid">
      <label class="field"><span>Name</span><input type="text" data-field="name" maxlength="200" value="${escapeHtml(stored.name ?? '')}"></label>
      <label class="field"><span>Previous link</span><input type="text" readonly value="${escapeHtml(from ? from.name || 'Frame' : '')}"></label>
      <label class="field"><span>Next link</span><select data-field="chain"><option value="">None</option>${targets.map((d) => option(d.id, d.name || 'Frame', stored.chain)).join('')}</select></label>
      <label class="field"><span>Vertical alignment</span><select data-field="valign">${[['top', 'Top'], ['middle', 'Center'], ['bottom', 'Bottom']].map(([v, l]) => option(v, l, stored.textLook?.valign ?? 'top')).join('')}</select></label>
      <label class="check"><input type="checkbox" data-field="position"${stored.protect?.position ? ' checked' : ''}> Protect position</label>
      <label class="check"><input type="checkbox" data-field="size"${stored.protect?.size ? ' checked' : ''}> Protect size</label></div>
      <h3 class="form-heading">Wrap</h3><div class="form-grid">
      <label class="field"><span>Wrap</span><select data-field="wrap">${Object.entries(WRAP_LABELS).map(([v, l]) => option(v, l, stored.wrap)).join('')}</select></label></div>
      <h3 class="form-heading">Borders</h3><div class="form-grid">
      <label class="check"><input type="checkbox" data-field="lined"${line ? ' checked' : ''}> Border</label>
      <label class="field"><span>Colour</span><input type="color" data-field="lineColor" value="${escapeHtml(line?.color ?? '#000000')}"></label>
      <label class="field"><span>Width (pt)</span><input type="number" data-field="lineWidth" min="0.25" max="20" step="0.25" value="${((line?.width ?? 1) * 0.75).toFixed(2)}"></label></div>
      <h3 class="form-heading">Area</h3><div class="form-grid">
      <label class="check"><input type="checkbox" data-field="filled"${fill ? ' checked' : ''}> Background colour</label>
      <label class="field"><span>Colour</span><input type="color" data-field="fill" value="${escapeHtml(fill ?? '#ffffff')}"></label></div>`);
    if (!(await showPanel('Frame', html, 'OK'))) return;
    const f = readFields();
    const target = list.find((d) => d.id === f.chain);
    if (target && target.id !== stored.chain && linkRefusal({ ...stored, chain: undefined }, target)) { app.toast(linkRefusal({ ...stored, chain: undefined }, target)); return; }
    change(() => {
      const d = model().drawings.find((x) => x.id === o.id);
      if (!d) return false;
      if (d.anchor.type !== 'as-char') { d.x = (Number(f.x) || 0) * CM; d.y = (Number(f.y) || 0) * CM; }
      d.w = Math.max(0.05, Number(f.w) || 1) * CM;
      d.h = Math.max(0.05, Number(f.h) || 1) * CM;
      d.name = String(f.name ?? '').trim().slice(0, 200) || 'Frame';
      if (target) d.chain = target.id; else delete d.chain;
      d.textLook = { ...(d.textLook ?? {}), valign: ['top', 'middle', 'bottom'].includes(f.valign) ? f.valign : 'top' };
      d.protect = { position: Boolean(f.position), size: Boolean(f.size) };
      if (WRAP_LABELS[f.wrap]) d.wrap = f.wrap;
      d.line = f.lined ? { color: f.lineColor || '#000000', width: Math.min(20, Math.max(0.25, Number(f.lineWidth) || 0.75)) / 0.75 } : { style: 'none' };
      d.fillLook = f.filled ? { type: 'solid', color: f.fill || '#ffffff' } : { type: 'none' };
      return true;
    });
    if (f.anchor !== o.anchor?.type) anchorTo(f.anchor);
  }

  async function anchorDialog() {
    if (!needChosen()) return;
    const o = view.find((x) => layer.selection.has(x.id));
    const stored = model().drawings.find((d) => d.id === o.id);
    if (stored?.frame) return frameDialog(o, stored);
    const html = `<div class="form-grid">
      <label class="field"><span>Anchor</span><select data-field="anchor">${[['page', 'To page'], ['paragraph', 'To paragraph'], ['char', 'To character'], ['as-char', 'As character']].map(([v, l]) => option(v, l, o.anchor?.type)).join('')}</select></label>
      ${o.anchor?.type === 'page' ? `<label class="field"><span>Page</span><input type="number" data-field="page" min="1" max="10000" value="${o.anchor.page ?? 1}"></label>` : ''}
      <label class="field"><span>Horizontal (cm)</span><input type="number" data-field="x" step="0.05" value="${((stored?.x ?? 0) / CM).toFixed(2)}"></label>
      <label class="field"><span>Vertical (cm)</span><input type="number" data-field="y" step="0.05" value="${((stored?.y ?? 0) / CM).toFixed(2)}"></label>
      <label class="field"><span>Width (cm)</span><input type="number" data-field="w" min="0.05" step="0.05" value="${(o.w / CM).toFixed(2)}"></label>
      <label class="field"><span>Height (cm)</span><input type="number" data-field="h" min="0.05" step="0.05" value="${(o.h / CM).toFixed(2)}"></label>
      <label class="check"><input type="checkbox" data-field="position"${o.protect?.position ? ' checked' : ''}> Protect position</label>
      <label class="check"><input type="checkbox" data-field="size"${o.protect?.size ? ' checked' : ''}> Protect size</label></div>
      <p class="hint">Horizontal is from the left of the text area; vertical from the top of the paragraph, or of the page's text area.</p>`;
    if (!(await showPanel('Position and Size', html, 'OK'))) return;
    const f = readFields();
    const type = f.anchor;
    if (type !== o.anchor?.type) { anchorTo(type); return; }
    change(() => {
      const d = model().drawings.find((x) => x.id === o.id);
      if (!d) return false;
      if (d.anchor.type !== 'as-char') { d.x = (Number(f.x) || 0) * CM; d.y = (Number(f.y) || 0) * CM; }
      if (d.anchor.type === 'page' && f.page) d.anchor.page = Math.max(1, Math.round(Number(f.page)));
      d.w = Math.max(0.05, Number(f.w) || 1) * CM;
      d.h = Math.max(0.05, Number(f.h) || 1) * CM;
      d.protect = { position: Boolean(f.position), size: Boolean(f.size) };
      return true;
    });
  }

  /** To Foreground and To Background: a drawing over the text, or under it. */
  const toBackground = (on) => {
    if (!needChosen()) return;
    const before = model().snapshot();
    for (const v of view.filter((o) => layer.selection.has(o.id))) v.wrap = on ? 'background' : 'through';
    commit(before);
  };

  /** A new drawing placed where the cursor's paragraph starts, chosen. */
  function place(o) {
    const block = app.editor.selection?.anchor?.blockId ?? model().blocks[0].id;
    change(() => {
      model().drawings.push(cleanTextDrawing({ wrap: o.kind === 'image' ? 'optimal' : 'through', ...o, anchor: { type: 'char', block } }));
      return true;
    });
    layer.select([o.id]);
  }

  const insert = {
    textBox: () => layer.useTool({ kind: 'text' }),
    frame: () => {
      // Writer's Insert, Frame without a drag: a frame across the text column under the cursor's paragraph.
      const id = makeId('d');
      place({ id, kind: 'shape', shape: 'rectangle', x: 0, y: 0, w: Math.min(column(), 8 * CM), h: 2 * CM, frame: true, name: 'Frame', text: '', fillLook: { type: 'none' }, line: { color: '#000000', width: 1 }, wrap: 'optimal' });
      setTimeout(() => editText(id), 0);
    },
    floatingImage: async () => {
      const resource = await app.pickPicture();
      if (!resource) return;
      const d = app.pictureBytes(resource);
      const size = (d && naturalSize(d.bytes)) ?? { w: 320, h: 240 };
      const scale = Math.min(1, (column() * 0.6) / Math.max(size.w, 1), 400 / Math.max(size.h, 1));
      place({ id: makeId('d'), kind: 'image', resource, x: 0, y: 0, w: size.w * scale, h: size.h * scale, wrap: 'optimal', name: 'Image' });
    },
    // Insert › Media › Audio or Video: the file goes into the document; GRT shows its name and does not play it.
    media: async () => {
      const picked = await app.pickMedia();
      if (!picked) return;
      const mime = mediaType(picked.name);
      if (!mime) { app.toast('That is not a sound or a film GRT knows'); return; }
      if (picked.bytes.length > MEDIA_LIMIT) { app.toast('Sounds and films up to 50 MB go into a document'); return; }
      const audio = mime.startsWith('audio');
      let binary = '';
      for (let i = 0; i < picked.bytes.length; i += 0x8000) binary += String.fromCharCode(...picked.bytes.subarray(i, i + 0x8000));
      place({ id: makeId('d'), kind: 'media', x: 0, y: 0, w: audio ? 200 : 240, h: audio ? 40 : 135, wrap: 'none', name: picked.name, media: cleanMedia({ resource: `data:${mime};base64,${btoa(binary)}`, mime, name: picked.name }) });
      app.toast(`${picked.name} is kept in the document; GRT does not play sounds or films`);
    },
    /** Saves a sound or a film kept in the document as a file of its own. */
    saveMedia: async () => {
      const o = view.find((v) => layer.selection.has(v.id) && v.kind === 'media');
      const data = /^data:([^;,]+);base64,(.*)$/s.exec(o?.media?.resource ?? '');
      if (!data) { app.toast(o?.media?.link ? `This one is only linked, to ${o.media.link}` : 'Choose a sound or a film first'); return; }
      const bytes = Uint8Array.from(atob(data[2]), (c) => c.charCodeAt(0));
      await app.saveBytes(bytes, o.media.name || 'media', [{ name: 'Sound or film', extensions: [o.media.name.split('.').pop() || 'bin'] }]);
    },
    // Insert › OLE Object › QR and Barcode: the code drawn as an SVG picture, its text kept to read it again.
    barcode: async () => {
      const made = await barcodeDialog({ toast: app.toast });
      if (!made) return;
      const resource = await app.putPicture(new TextEncoder().encode(made.svg), 'image/svg+xml');
      place({ id: makeId('d'), kind: 'image', resource, x: 0, y: 0, w: made.width, h: made.height, wrap: 'none', name: made.name, description: made.code.text });
    },
    // Insert › Fontwork: text set along a curve, kept as a shape so it stays editable.
    fontwork: async () => {
      const found = await showPanel('Fontwork', `<label class="field"><span>Text</span><input type="text" data-field="text" maxlength="500" value="Fontwork"></label>
        <label class="field"><span>Along</span><select data-field="shape"><option value="sinusoid">A wave</option><option value="block-arc">An arch</option><option value="circle">A circle</option><option value="rectangle">A straight line</option></select></label>`, 'Insert');
      if (!found) return;
      const f = readFields();
      const text = String(f.text ?? '').trim();
      if (!text) { app.toast('Type the text first'); return; }
      const shape = ['sinusoid', 'block-arc', 'circle', 'rectangle'].includes(f.shape) ? f.shape : 'sinusoid';
      const w = Math.max(160, Math.min(column(), text.length * 22));
      place({ id: makeId('d'), kind: 'shape', shape, x: 0, y: 0, w, h: shape === 'circle' ? w : w / 3, fillLook: { type: 'none' }, line: { color: '#2a6099', width: 2 }, text, textPath: true, wrap: 'none', name: 'Fontwork' });
    },
    /** Signature Line: a line to sign on by hand, with who signs under it; a picture, not a digital signature. */
    signatureLine: async () => {
      const html = `<div class="form-grid"><label class="field"><span>Name</span><input type="text" data-field="name" maxlength="100"></label>
        <label class="field"><span>Title</span><input type="text" data-field="title" maxlength="100"></label>
        <label class="field"><span>Email</span><input type="text" data-field="email" maxlength="100"></label></div>
        <p class="hint">A line to sign on by hand, with these under it. It is a picture: signing digitally is another matter.</p>`;
      if (!(await showPanel('Signature Line', html, 'OK'))) return;
      const f = readFields();
      const esc = (s) => escapeHtml(String(s ?? '').slice(0, 100));
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="110" viewBox="0 0 300 110"><text x="8" y="58" font-family="sans-serif" font-size="28" fill="#555">X</text><line x1="8" y1="64" x2="292" y2="64" stroke="#333" stroke-width="1.5"/><text x="8" y="82" font-family="sans-serif" font-size="13" fill="#222">${esc(f.name)}</text><text x="8" y="97" font-family="sans-serif" font-size="11" fill="#555">${esc(f.title)}</text><text x="8" y="108" font-family="sans-serif" font-size="10" fill="#777">${esc(f.email)}</text></svg>`;
      const resource = await app.putPicture(new TextEncoder().encode(svg), 'image/svg+xml');
      place({ id: makeId('d'), kind: 'image', resource, x: 0, y: 0, w: 300, h: 110, wrap: 'none', name: 'Signature Line' });
    },
  };

  /** An image block made a drawing anchored to the paragraph after it, so it can float and the text run round it. */
  function floatImageBlock(blockId) {
    const block = model().block(blockId);
    if (block?.kind !== 'image' || !block.resource) return false;
    const index = model().indexOf(blockId);
    const next = model().blocks[index + 1] ?? model().blocks[index - 1];
    if (!next) return false;
    const id = makeId('d');
    change(() => {
      model().drawings.push(cleanTextDrawing({ id, kind: 'image', resource: block.resource, x: 0, y: 0, w: block.w, h: block.h, wrap: 'optimal', name: 'Image', anchor: { type: 'char', block: next.id } }));
      model().removeBlock(blockId);
      return true;
    });
    layer.select([id]);
    return true;
  }

  /** The menu items of Writer for drawings: Format, Anchor, Wrap and Arrange, and Insert's shapes. */
  const menus = {
    anchor: () => ({ label: 'Anchor', items: [
      { label: 'To Page', run: () => anchorTo('page'), checked: () => anchorOn('page'), aliases: ['Anchor to page'] },
      { label: 'To Paragraph', run: () => anchorTo('paragraph'), checked: () => anchorOn('paragraph'), aliases: ['Anchor to paragraph'] },
      { label: 'To Character', run: () => anchorTo('char'), checked: () => anchorOn('char'), aliases: ['Anchor to character'] },
      { label: 'As Character', run: () => anchorTo('as-char'), checked: () => anchorOn('as-char'), aliases: ['Anchor as character', 'In line with text'] },
    ] }),
    wrap: () => ({ label: 'Wrap', items: [
      { label: 'Wrap Off', run: () => wrapAs('none'), checked: () => wrapOn('none'), aliases: ['None', 'Top and bottom'] },
      { label: 'Page Wrap', run: () => wrapAs('parallel'), checked: () => wrapOn('parallel'), aliases: ['Parallel', 'Square'] },
      { label: 'Optimal Page Wrap', run: () => wrapAs('optimal'), checked: () => wrapOn('optimal'), aliases: ['Optimal'] },
      { label: 'Wrap Left', run: () => wrapAs('before'), checked: () => wrapOn('before'), aliases: ['Before'] },
      { label: 'Wrap Right', run: () => wrapAs('after'), checked: () => wrapOn('after'), aliases: ['After'] },
      { label: 'Wrap Through', run: () => wrapAs('through'), checked: () => wrapOn('through'), aliases: ['Through', 'In front of text'] },
      { label: 'In Background', run: () => wrapAs('background'), checked: () => wrapOn('background'), aliases: ['Behind text'] },
      'separator',
      { label: 'Contour', run: () => wrapAs('contour'), checked: () => wrapOn('contour'), aliases: ['Tight'] },
      { label: 'Edit Contour…', run: () => { if (needChosen()) { wrapAs('contour'); app.toast('The text follows the drawing\'s outline, turned as it is'); } } },
      { label: 'First Paragraph', run: firstParagraph, checked: () => view.some((o) => layer.selection.has(o.id) && o.wrapFirst) },
      'separator',
      { label: 'Edit…', run: wrapDialog, aliases: ['Wrap settings', 'Text wrap'] },
    ] }),
    arrange: () => {
      const base = commands.menus.arrange('writer');
      const items = base.items.map((item) => (typeof item === 'object' ? { ...item, enabled: () => layer.selection.size > 0 } : item));
      return { ...base, items: [...items, 'separator',
        { label: 'To Foreground', run: () => toBackground(false), aliases: ['In front of text'] },
        { label: 'To Background', run: () => toBackground(true), aliases: ['Behind text'] }] };
    },
  };

  /**
   * Format › Description on a picture or chart in the text: its text alternative, which screen readers and exports give, and a longer description.
   * With a drawing chosen, the drawing's own title and description.
   */
  async function altText(block = null) {
    if (!block && layer.selection.size) { await commands.act.description(); return; }
    const here = block ?? pictureHere() ?? ((b) => (b?.kind === 'chart' ? b : null))(model().block(app.editor.selection?.anchor?.blockId));
    if (!here) { app.toast('Click a picture or chart first'); return; }
    const html = `<label class="field"><span>Text Alternative</span><input type="text" data-field="alt" maxlength="500" value="${escapeHtml(here.alt ?? '')}"></label>`
      + `<label class="field"><span>Description</span><textarea data-field="description" rows="5" maxlength="5000">${escapeHtml(here.description ?? '')}</textarea></label>`
      + '<p class="fp-note">The text alternative is what a screen reader says in place of the picture, and what the other formats keep.</p>';
    if (!(await showPanel('Description', html, 'OK'))) return;
    const f = readFields();
    const before = model().snapshot();
    for (const k of ['alt', 'description']) { const v = String(f[k] ?? '').trim(); if (v) here[k] = v; else delete here[k]; }
    record(before);
  }

  /** Tools › ImageMap: areas of a picture, drawn over the text or in it, that point somewhere. */
  const imageMap = {
    chosen: () => {
      const drawn = layer.selection.size === 1 ? view.find((v) => layer.selection.has(v.id) && v.kind === 'image') : null;
      return drawn ?? (picked ? pictureHere() : null);
    },
    edit: async () => {
      const o = imageMap.chosen();
      if (!o) { app.toast('Click a picture first'); return; }
      const map = await imageMapDialog({ w: o.w, h: o.h, resource: app.images().get(o.resource), imageMap: o.imageMap });
      if (!map) return;
      const before = model().snapshot();
      if (map.length) o.imageMap = map; else delete o.imageMap;
      if (model().block(o.id)) record(before);
      else commit(before);
    },
  };

  // A picture with areas tells where each goes under the pointer, and Ctrl+click asks before following one.
  function mapAreaAt(event) {
    const img = event.target?.closest?.('figure.block.image img');
    const holder = event.target?.closest?.('.text-drawing');
    const o = img ? model().block(img.closest('figure').dataset.block) : holder ? view.find((v) => v.id === holder.dataset.id) : null;
    if (!o?.imageMap?.length) return null;
    const box = (img ?? holder).getBoundingClientRect();
    const x = ((event.clientX - box.left) / Math.max(box.width, 1)) * o.w;
    const y = ((event.clientY - box.top) / Math.max(box.height, 1)) * o.h;
    const area = areaAt(o.imageMap.filter((a) => a.active), x, y);
    return area ? { area, element: img ?? holder } : null;
  }
  app.sheet.addEventListener('mousemove', (event) => {
    const element = event.target?.closest?.('figure.block.image img, .text-drawing');
    if (!element) return;
    const found = mapAreaAt(event);
    element.title = found ? `${found.area.title ? `${found.area.title}\n` : ''}${found.area.href}\nCtrl+click to follow` : '';
  });
  app.sheet.addEventListener('click', (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    const found = mapAreaAt(event);
    if (!found) return;
    event.preventDefault();
    event.stopPropagation();
    showLink(found.area.href, found.area.title ?? '', { toast: app.toast });
  }, true);

  /** The control a form element belongs to, when the document is filled in rather than designed. */
  const controlAt = (target) => {
    if (isDesign() || app.editor.readOnly) return null;
    const id = target?.closest?.('.text-drawing.control')?.dataset.id;
    return id ? model().drawings.find((d) => d.id === id && d.kind === 'control') ?? null : null;
  };

  /** What a control was set to, kept in the control, so the file saves it; the page is not drawn again, so the focus stays where it went. */
  function writeControl(o, input, redraw = false) {
    const c = o.control;
    const quiet = (mutate) => {
      if (redraw) { change(mutate); return; }
      const before = model().snapshot();
      mutate();
      app.editor.undo.past.push({ ...before, selection: app.editor.selection });
      app.editor.undo.future.length = 0;
      model().dirty = true;
      app.refresh();
    };
    quiet(() => {
      if (c.type === 'radio') {
        for (const d of model().drawings) if (d.kind === 'control' && d.control.type === 'radio' && (d.control.group || d.id) === (c.group || o.id)) d.control.state = false;
        c.state = Boolean(input);
      } else if (c.type === 'checkbox') c.state = Boolean(input);
      else if (['spin', 'scroll', 'number', 'currency'].includes(c.type)) {
        const n = Number(input);
        if (!Number.isFinite(n) || input === '') c.value = null;
        else c.value = c.max === undefined ? n : Math.min(c.max, Math.max(c.min, n));
      } else c.value = String(input);
      o.control = cleanControl(c);
      return true;
    });
  }

  const formOf = (d) => d.control.form || 'Form';
  /** The forms in order: those the document names first, then any a control names. */
  const formOrder = () => [...new Set([...(model().forms ?? []).map((f) => f.name), ...model().drawings.filter((d) => d.kind === 'control').map(formOf)])];
  const sortedControls = () => {
    const order = formOrder();
    return model().drawings.filter((d) => d.kind === 'control').sort((a, b) => (order.indexOf(formOf(a)) - order.indexOf(formOf(b))) || (a.control.tabIndex - b.control.tabIndex) || 0);
  };
  const focusable = () => sortedControls().filter((d) => d.control.enabled && !['label', 'group', 'image', 'navigation', 'table'].includes(d.control.type));
  const focusControl = (o) => holderOf(o.id)?.querySelector('input, select, textarea, button')?.focus();
  /** A control drawn again from the document, whatever was typed in it. */
  const redrawControl = (id) => {
    const holder = holderOf(id);
    const o = model().drawings.find((d) => d.id === id);
    if (!holder || !o) return;
    const html = controlMarkup(o);
    holder.innerHTML = html;
    holder.controlHtml = html;
  };
  /** The control Tab goes to from one: the next of the same form when its cycle keeps Tab there, the next of the page otherwise. */
  function nextControl(o, back) {
    const cycle = model().forms?.find((f) => f.name === formOf(o))?.cycle;
    const pool = focusable().filter((d) => d.id === o.id || !['current', 'records'].includes(cycle) || formOf(d) === formOf(o));
    const here = pool.findIndex((d) => d.id === o.id);
    return pool.length > 1 && here !== -1 ? pool[(here + (back ? -1 : 1) + pool.length) % pool.length] : null;
  }

  // A control being filled in keeps its keys: the text around it is not typed into, and Tab goes to the next control.
  for (const type of ['keydown', 'keypress', 'beforeinput', 'input', 'paste', 'cut', 'copy', 'compositionstart', 'compositionend']) {
    app.sheet.addEventListener(type, (event) => {
      const o = controlAt(event.target);
      if (!o) return;
      event.stopPropagation();
      if (type === 'keydown' && event.key === 'Tab') {
        const next = nextControl(o, event.shiftKey);
        if (next) { event.preventDefault(); focusControl(next); }
      }
      // Enter in a one-line field presses the form's default button, once what was typed is kept.
      if (type === 'keydown' && event.key === 'Enter' && event.target.matches?.('input') && !['checkbox', 'radio'].includes(event.target.type)) {
        const button = model().drawings.find((d) => d.kind === 'control' && d.control.type === 'button' && d.control.defaultButton && d.control.enabled && formOf(d) === formOf(o));
        if (button) { event.preventDefault(); event.target.blur(); setTimeout(() => app.press?.(button), 0); }
      }
      if (type === 'keydown' && event.key === 'Escape') { event.preventDefault(); app.surface.focus(); }
      // A pattern field takes only what fits each open place of its mask.
      if (type === 'input' && event.target.dataset.mask !== undefined) {
        const { mask, literal } = o.control;
        const t = event.target;
        const typed = [...t.value].filter((ch, i) => i < mask.length && mask[i] !== 'L' && ch !== (literal[i] ?? '_'));
        let out = '';
        for (let i = 0, k = 0; i < mask.length; i += 1) {
          if (mask[i] === 'L') out += literal[i] ?? ' ';
          else {
            while (k < typed.length && !fitsMask(typed[k], mask[i])) k += 1;
            out += k < typed.length ? typed[k++] : literal[i] ?? '_';
          }
        }
        t.value = out;
      }
    }, true);
  }
  app.sheet.addEventListener('change', (event) => {
    const o = controlAt(event.target);
    if (!o) return;
    const t = event.target;
    if (t.type === 'checkbox') writeControl(o, t.checked);
    else if (t.type === 'radio') { if (t.checked) writeControl(o, true); }
    else if (t.dataset.mask !== undefined) writeControl(o, [...t.value].filter((ch, i) => o.control.mask[i] && o.control.mask[i] !== 'L').join(''));
    else writeControl(o, t.value);
  });
  // A double click on an image control not read-only takes a picture chosen for it, as a filled-in field.
  app.sheet.addEventListener('dblclick', async (event) => {
    const o = controlAt(event.target);
    if (o?.control.type !== 'image' || o.control.readOnly || !o.control.enabled) return;
    event.preventDefault();
    const picture = await app.pickControlPicture?.();
    if (picture) change(() => { o.control = cleanControl({ ...o.control, picture }); });
  });
  app.sheet.addEventListener('click', async (event) => {
    const o = controlAt(event.target);
    const button = o ? event.target.closest('button') : null;
    if (!button) return;
    if (button.dataset.step) writeControl(o, (Number(o.control.value) || 0) + Number(button.dataset.step) * (o.control.step || 1), true);
    else if (button.dataset.pick === 'file') {
      const path = await app.pickPath?.();
      if (path) writeControl(o, path, true);
    } else if (button.dataset.action !== undefined) app.press?.(o);
    else if (button.dataset.record) app.toast('A text document’s form has no database, so it has no records to go through');
  });

  const forms = {
    design: isDesign,
    toggleDesign: () => { designMode = !isDesign(); if (!designMode) layer.select([]); app.editor.draw(); app.refresh(); },
    wizards: () => wizards,
    toggleWizards: () => { wizards = !wizards; },
    /** Form › a control: a new one at the cursor's paragraph, in design mode, chosen. */
    insert: (type) => {
      if (!CONTROL_TYPES[type] || app.editor.readOnly) return null;
      designMode = true;
      const [w, h] = CONTROL_SIZES[type];
      const id = makeId('d');
      const label = ['label', 'checkbox', 'radio', 'group', 'button'].includes(type) ? CONTROL_TYPES[type] : undefined;
      const count = model().drawings.filter((d) => d.kind === 'control').length + 1;
      // A control goes in the line at the cursor, so each one put in stands after the last and moves with the text.
      app.editor.readSelection?.();
      const caret = app.editor.selection?.anchor;
      const block = caret?.blockId ?? model().blocks[0].id;
      change(() => {
        model().drawings.push(cleanTextDrawing({ id, kind: 'control', x: 0, y: 0, w, h, rotation: 0, wrap: 'none', anchor: { type: 'as-char', block },
          control: cleanControl({ type, label, name: `${CONTROL_TYPES[type].replace(/\s/g, '')}${count}` }) }));
        insertCharacter(id, block, caret?.blockId === block ? caret.offset : 0, caret?.blockId === block ? caret.itemIndex : null);
        return true;
      });
      layer.select([id]);
      return id;
    },
    controls: sortedControls,
    chosen: () => (layer.selection.size === 1 ? model().drawings.find((d) => layer.selection.has(d.id) && d.kind === 'control') ?? null : null),
    select: (id) => { designMode = true; app.editor.draw(); layer.select([id]); app.refresh(); },
    /** Changes a control's fields; its type stays. */
    update: (id, changes) => change(() => {
      const stored = model().drawings.find((d) => d.id === id);
      if (!stored || stored.kind !== 'control') return false;
      const was = stored.control;
      stored.control = cleanControl({ ...was, ...changes, type: was.type });
      // A list box made a dropdown is one line high, as a combo box is, and a full list again when it stops being one.
      if (was.type === 'list' && was.dropdown !== stored.control.dropdown) stored.h = stored.control.dropdown ? CONTROL_SIZES.combo[1] : CONTROL_SIZES.list[1];
      return true;
    }),
    /** Form › Control Wizards on a Group Box: the box with its option buttons in it, one group, at the cursor's paragraph. */
    insertGroup: ({ caption, options, chosen = -1, form }) => {
      if (app.editor.readOnly || !options.length) return null;
      designMode = true;
      app.editor.readSelection?.();
      const block = app.editor.selection?.anchor?.blockId ?? model().blocks[0].id;
      const count = model().drawings.filter((d) => d.kind === 'control').length;
      const group = `Group${count + 1}`;
      const box = makeId('d');
      const at = { type: 'paragraph', block };
      change(() => {
        model().drawings.push(cleanTextDrawing({ id: box, kind: 'control', x: 0, y: 0, w: 220, h: 32 + options.length * 24, rotation: 0, wrap: 'none', anchor: at,
          control: cleanControl({ type: 'group', label: caption, name: `GroupBox${count + 1}`, form }) }));
        options.forEach((label, i) => model().drawings.push(cleanTextDrawing({ id: makeId('d'), kind: 'control', x: 12, y: 22 + i * 24, w: 196, h: 22, rotation: 0, wrap: 'through', anchor: at,
          control: cleanControl({ type: 'radio', label, name: group, group, refValue: label, state: i === chosen, defaultState: i === chosen, form }) })));
        return true;
      });
      layer.select([box]);
      return box;
    },
    /** Takes controls away, and their characters from the line when they stood in one; `also` changes the document in the same step. */
    remove: (ids, also = null) => change(() => {
      const doomed = new Set([].concat(ids));
      model().drawings = model().drawings.filter((d) => !doomed.has(d.id));
      dropCharacters(doomed);
      also?.();
    }),
    /** Reset form: every control of a form shows its default again, as one step. */
    reset: (name) => {
      const ids = model().drawings.filter((d) => d.kind === 'control' && formOf(d) === name).map((d) => d.id);
      change(() => { for (const d of model().drawings) if (ids.includes(d.id)) d.control = resetControl(d.control); });
      ids.forEach(redrawControl);
    },
    /** Form › Activation Order: the order Tab goes through the controls. */
    order: (ids) => change(() => { ids.forEach((id, i) => { const d = model().drawings.find((x) => x.id === id); if (d?.control) d.control.tabIndex = i + 1; }); }),
    /** Form › Automatic Control Focus: the first control takes the focus when the document opens. */
    focusFirst: () => {
      const first = focusable()[0];
      if (first && !isDesign() && model().formOptions?.autoFocus) focusControl(first);
    },
    /** A document just opened is filled in or designed as it says. */
    opened: () => { designMode = null; },
    markup: controlMarkup,
  };

  return { forms, altText, layer, commands, insert, menus, layout, redraw: renderOverlay, anchorDialog, linkFrames, unlinkFrames, wrapDialog, floatImageBlock, editText, chosen: chosenIds, view: () => view, textAnchor, onPicture, sizeCheck, imageMap };
}
