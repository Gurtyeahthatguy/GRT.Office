/** Drawing objects on Grid's sheets, as Calc has them: shapes, pictures, text boxes and formulas anchored to a cell or to the page. */

import { cleanMedia, mediaType, MEDIA_LIMIT } from './core/draw/media.js';
import { areaAt } from './core/draw/image-map.js';
import { imageMapDialog } from './core/image-map-dialog.js';
import { controlHtml, cleanControl, CONTROL_SIZES, CONTROL_TYPES, fitsMask } from './core/draw/controls.js';
import { controlState, valueFor, targetOf, recordCount } from './forms.js';
import { breach, REFUSALS } from './protect.js';
import { DrawLayer } from './core/draw/layer.js';
import { drawCommands } from './core/draw/commands.js';
import { drawingHolder, fillHolder } from './core/editor/drawings.js';
import { cleanSheetDrawings, fromDataUrl } from './core/formats/sheet-drawings.js';
import { showPanel, readFields, escapeHtml } from './core/panel.js';
import { naturalSize } from './core/images.js';
import { stripMetadata } from './core/image-metadata.js';
import { toBase64 } from './core/formats/odf.js';
import { barcodeDialog } from './core/barcode-dialog.js';

const shiftAll = (o, dx, dy) => {
  o.x += dx;
  o.y += dy;
  for (const c of o.children ?? []) shiftAll(c, dx, dy);
  return o;
};
const dataUrl = (bytes, type) => `data:${type};base64,${toBase64(bytes)}`;
const makeId = () => `d${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const CM = 96 / 2.54;

/**
 * @param {Object} app view() GridView, sheet() SheetController, model(), toast(message), pickImage() -> {bytes, type, name}|null,
 *   saveBytes(bytes, name), refresh()
 */
export function gridDrawing(app) {
  const model = () => app.model();
  let view = [];
  const origins = new Map();
  const placedAt = new Map();
  let body = null;
  let holders = null;
  let overlay = null;
  let handles = null;
  let gridLayer = null;

  // Form › Design Mode: controls are moved and changed in it, and used out of it; the record each form shows.
  let designMode = null;
  const isDesign = () => designMode ?? model().formOptions?.openInDesign === true;
  const records = new Map();
  const recordOf = (o) => records.get(o.control?.form || 'Form') ?? 0;
  const holderOptions = () => ({ objects: view, image: pictureOf, control: (o) => controlHtml(o, controlState(model(), o, { design: isDesign(), record: recordOf(o) })) });

  /** Tools › ImageMap: the area of a picture under the pointer, its point taken back through the picture's turn. */
  function mapAreaAt(event) {
    const holder = event.target?.closest?.('.sheet-drawing');
    const o = holder && view.find((v) => v.id === holder.dataset.id && v.imageMap?.length);
    if (!o) return null;
    const p = toPage(event.clientX, event.clientY);
    const cx = o.x + o.w / 2; const cy = o.y + o.h / 2;
    const t = (-(o.rotation ?? 0) * Math.PI) / 180;
    const x = cx + (p.x - cx) * Math.cos(t) - (p.y - cy) * Math.sin(t) - o.x;
    const y = cy + (p.x - cx) * Math.sin(t) + (p.y - cy) * Math.cos(t) - o.y;
    const area = areaAt(o.imageMap.filter((a) => a.active), x, y);
    return area ? { o, area, holder } : null;
  }

  function onMapHover(event) {
    const found = mapAreaAt(event);
    const holder = event.target?.closest?.('.sheet-drawing');
    if (!holder) return;
    holder.title = found ? `${found.area.title ? `${found.area.title}\n` : ''}${found.area.href}\nCtrl+click to follow` : '';
    holder.classList.toggle('on-area', Boolean(found));
  }

  // Ctrl+click follows an area, through the panel that shows where it really goes; a plain click still chooses the picture.
  function onMapPress(event) {
    if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return;
    const found = mapAreaAt(event);
    if (!found) return;
    event.preventDefault();
    event.stopPropagation();
    app.followLink?.(found.area.href, found.area.title ?? '');
  }

  /** The control a form element belongs to, when the document is in use. */
  const controlAt = (target) => {
    if (isDesign()) return null;
    const id = target?.closest?.('.sheet-drawing.control')?.dataset.id;
    return id ? view.find((v) => v.id === id && v.kind === 'control') ?? null : null;
  };

  /** What a control was set to goes into its cell, or into the control when it has none. */
  function writeControl(o, input) {
    const target = targetOf(model(), o, recordOf(o));
    if (!target) {
      const stored = model().drawings.find((d) => d.id === o.id);
      if (!stored) return;
      change(() => {
        if (['checkbox', 'radio'].includes(o.control.type)) {
          if (o.control.type === 'radio') for (const d of model().drawings) if (d.kind === 'control' && d.control.type === 'radio' && d.sheet === o.sheet && d.control.group === o.control.group) d.control.state = false;
          stored.control.state = Boolean(input);
        } else stored.control.value = ['spin', 'scroll', 'number', 'currency'].includes(o.control.type) ? Number(valueFor(model(), o, input)) : String(input);
      });
      return;
    }
    const value = valueFor(model(), o, input);
    if (value === undefined) return;
    app.sheet().setCellOn(target.sheet.id, target.row, target.col, value);
    app.refresh();
  }

  function onControlChange(event) {
    const o = controlAt(event.target);
    if (!o) return;
    const t = event.target;
    if (t.type === 'checkbox') writeControl(o, t.checked);
    else if (t.type === 'radio') { if (t.checked) writeControl(o, true); }
    else if (t.dataset.mask !== undefined) writeControl(o, [...t.value].filter((ch, i) => o.control.mask[i] && o.control.mask[i] !== 'L').join(''));
    else writeControl(o, t.value);
  }

  // A pattern field takes only what fits each open place of its mask.
  function onControlInput(event) {
    const o = controlAt(event.target);
    const t = event.target;
    if (!o || t.dataset.mask === undefined) return;
    const mask = o.control.mask;
    const typed = [...t.value].filter((ch, i) => i < mask.length && mask[i] !== 'L' && ch !== (o.control.literal[i] ?? '_'));
    let out = '';
    for (let i = 0, k = 0; i < mask.length; i += 1) {
      if (mask[i] === 'L') out += o.control.literal[i] ?? ' ';
      else {
        while (k < typed.length && !fitsMask(typed[k], mask[i])) k += 1;
        out += k < typed.length ? typed[k++] : o.control.literal[i] ?? '_';
      }
    }
    t.value = out;
  }

  async function onControlClick(event) {
    const o = controlAt(event.target);
    if (!o) return;
    const button = event.target.closest('button');
    if (!button) return;
    const c = o.control;
    if (button.dataset.step) {
      const now = Number(controlState(model(), o, { record: recordOf(o) }).value) || 0;
      writeControl(o, now + Number(button.dataset.step) * (c.step || 1));
    } else if (button.dataset.pick === 'file') {
      const path = await app.pickPath?.();
      if (path) writeControl(o, path);
    } else if (button.dataset.record) {
      const form = c.form || 'Form';
      const count = recordCount(model(), o);
      const at = recordOf(o);
      const next = { first: 0, previous: Math.max(0, at - 1), next: Math.min(Math.max(0, count - 1), at + 1), last: Math.max(0, count - 1) }[button.dataset.record];
      if (button.dataset.record === 'new') {
        // A new record is one more row at the bottom of the form's cells.
        const sheet = model().sheets.find((x) => x.id === o.sheet);
        const f = sheet?.forms?.find((x) => x.name === form);
        const m = f?.source && /^(.*?)([A-Z]{1,3})(\d+)$/.exec(f.source);
        if (m) { app.sheet().setForms(sheet.forms.map((x) => (x === f ? { ...x, source: `${m[1]}${m[2]}${Number(m[3]) + 1}` } : x))); records.set(form, count); }
      } else records.set(form, next);
      app.refresh();
    }
  }

  /** The drawing grid over the cells, shown as the View menu says. */
  function showGrid() {
    const grid = app.gridOptions?.() ?? { show: false };
    gridLayer.hidden = !grid.show;
    if (grid.show) Object.assign(gridLayer.style, { backgroundSize: `${grid.step}mm ${grid.step}mm`, backgroundPosition: `-${grid.step / 2}mm -${grid.step / 2}mm` });
  }

  /** The layers drawings live in, made in the sheet's body once. */
  function ensureLayers() {
    const current = app.view().body;
    if (body === current && holders?.isConnected) return;
    body = current;
    holders = document.createElement('div');
    holders.className = 'sheet-drawings';
    overlay = document.createElement('div');
    overlay.className = 'draw-overlay sheet-draw-overlay';
    handles = document.createElement('div');
    handles.className = 'sheet-handles';
    overlay.append(handles);
    gridLayer = document.createElement('div');
    gridLayer.className = 'sheet-draw-grid';
    body.append(gridLayer, holders, overlay);
    holders.addEventListener('mousemove', onMapHover);
    holders.addEventListener('mousedown', onMapPress, true);
    holders.addEventListener('change', onControlChange);
    holders.addEventListener('click', onControlClick);
    holders.addEventListener('input', onControlInput);
    layer.surface?.removeEventListener?.('mousedown', layer.onDown);
    layer.attach(body);
  }

  const zoom = () => { const r = body.getBoundingClientRect(); return body.offsetWidth ? r.width / body.offsetWidth : 1; };
  // A right-to-left sheet is drawn mirrored, so its x runs from the right edge.
  const toPage = (cx, cy) => { const r = body.getBoundingClientRect(); const z = zoom(); return { x: (app.sheet().sheet.rightToLeft ? r.right - cx : cx - r.left) / z, y: (cy - r.top) / z }; };
  const cellOrigin = (anchor) => ({ x: app.view().offsetAt('cols', anchor.col), y: app.view().offsetAt('rows', anchor.row) });
  const sheetId = () => app.sheet().sheetId;
  const pictureOf = (o) => o.resource ?? null;

  /** The drawings of the sheet in view, placed where their anchors put them, and drawn. */
  function layout() {
    ensureLayers();
    showGrid();
    if (layer.gesture) return;
    origins.clear();
    placedAt.clear();
    view = model().drawings.filter((o) => o.sheet === sheetId()).map((o) => {
      const origin = o.anchor.type === 'cell' ? cellOrigin(o.anchor) : { x: 0, y: 0 };
      origins.set(o.id, origin);
      const copy = shiftAll(structuredClone(o), origin.x, origin.y);
      if (o.anchor.type === 'cell' && o.anchor.resize && o.anchor.end) {
        // Resized with its cells: its far corner stays where it was in the cell it ends in.
        const end = cellOrigin(o.anchor.end);
        copy.w = Math.max(1, end.x + o.anchor.end.dx - copy.x);
        copy.h = Math.max(1, end.y + o.anchor.end.dy - copy.y);
      }
      placedAt.set(o.id, { x: copy.x, y: copy.y });
      return copy;
    });
    const ids = new Set(view.map((o) => o.id));
    for (const id of [...layer.selection]) if (!ids.has(id)) layer.selection.delete(id);
    // A control's holder is kept from one layout to the next, so the one in use keeps its focus.
    const kept = new Map([...holders.children].filter((h) => h.classList.contains('control')).map((h) => [h.dataset.id, h]));
    holders.replaceChildren(...[...view].sort((a, b) => (a.z ?? 0) - (b.z ?? 0)).map((o) => {
      const reuse = o.kind === 'control' ? kept.get(o.id) : null;
      if (reuse) fillHolder(reuse, o, holderOptions());
      const holder = reuse ?? drawingHolder(o, holderOptions());
      holder.classList.add('sheet-drawing');
      holder.classList.toggle('control', o.kind === 'control');
      holder.classList.toggle('background', Boolean(o.background));
      Object.assign(holder.style, { left: `${o.x}px`, top: `${o.y}px` });
      return holder;
    }));
    renderOverlay();
  }

  function renderOverlay() {
    if (!handles) return;
    handles.replaceChildren(...layer.overlay());
    overlay.classList.toggle('drawing-tool', Boolean(layer.tool || layer.pendingPath));
  }

  const holderOf = (id) => holders?.querySelector(`.sheet-drawing[data-id="${CSS.escape(id)}"]`);

  function redraw() {
    for (const v of view) {
      let holder = holderOf(v.id);
      if (!holder) {
        holder = drawingHolder(v, holderOptions());
        holder.classList.add('sheet-drawing');
        holder.classList.toggle('control', v.kind === 'control');
        holders.append(holder);
      }
      if (holder.classList.contains('editing-text')) continue;
      fillHolder(holder, v, holderOptions());
      Object.assign(holder.style, { left: `${v.x}px`, top: `${v.y}px` });
    }
    for (const holder of [...holders.children]) if (!view.some((v) => v.id === holder.dataset.id)) holder.remove();
    renderOverlay();
  }

  /** The layer's copies back into the workbook, each moved one anchored to the cell it now starts in. */
  function writeBack() {
    const others = model().drawings.filter((o) => o.sheet !== sheetId());
    const old = new Map(model().drawings.map((o) => [o.id, o]));
    const mine = view.map((v) => {
      const before = old.get(v.id);
      let anchor = structuredClone(v.anchor ?? before?.anchor ?? { type: 'cell' });
      let origin = origins.get(v.id) ?? { x: 0, y: 0 };
      const placed = placedAt.get(v.id);
      const moved = !placed || Math.abs(placed.x - v.x) > 0.01 || Math.abs(placed.y - v.y) > 0.01;
      if (anchor.type === 'cell' && (moved || anchor.row === undefined)) {
        const at = app.view().anchorAt(v.x, v.y);
        anchor = { ...anchor, row: at.row, col: at.col };
        origin = cellOrigin(anchor);
      }
      if (anchor.type === 'page') origin = { x: 0, y: 0 };
      if (anchor.type === 'cell' && anchor.resize) {
        const end = app.view().anchorAt(v.x + v.w, v.y + v.h);
        anchor.end = { row: end.row, col: end.col, dx: end.dx, dy: end.dy };
      } else delete anchor.end;
      const out = shiftAll(structuredClone(v), -origin.x, -origin.y);
      out.anchor = anchor;
      out.sheet = sheetId();
      return out;
    });
    model().drawings = cleanSheetDrawings([...others, ...mine], model().sheets);
  }

  /** One undo step around what the layer did, the sheet drawn again. */
  function commit(before) {
    writeBack();
    record(before);
  }

  function record(before) {
    const sheet = app.sheet();
    // A protected sheet keeps its objects as they are, and a read-only document keeps everything.
    const why = sheet.readOnly ? 'readOnly' : sheet.protected ? breach(before, model().snapshot()) : null;
    if (why) {
      sheet.revert(before);
      layout();
      sheet.onChange({ refused: REFUSALS[why] });
      return false;
    }
    sheet.undo.past.push({ ...before, selection: { active: { ...sheet.active }, anchor: { ...sheet.anchor } } });
    if (sheet.undo.past.length > sheet.undo.limit) sheet.undo.past.shift();
    sheet.undo.future.length = 0;
    model().dirty = true;
    sheet.onChange({ edited: true });
  }

  function change(mutate) {
    const before = model().snapshot();
    if (mutate() === false) return false;
    return record(before) !== false;
  }

  const host = {
    objects: () => view,
    toPage,
    snapshot: () => model().snapshot(),
    commit,
    redraw,
    selectionChanged: () => { if (layer.selection.size) document.activeElement?.blur?.(); app.refresh(); },
    page: () => ({ w: body?.offsetWidth ?? 2000, h: body?.offsetHeight ?? 2000 }),
    makeId,
    add: (o) => { const fresh = { anchor: { type: 'cell' }, sheet: sheetId(), ...o }; view.push(fresh); return fresh; },
    remove: (ids) => { const doomed = new Set(ids); view = view.filter((o) => !doomed.has(o.id)); },
    // Out of design mode a press on a form control is the control's own.
    claims: (event, hit) => hit.kind === 'handle' || Boolean(event.target?.closest?.(isDesign() ? '.sheet-drawing' : '.sheet-drawing:not(.control)')),
    grid: () => { const g = app.gridOptions?.(); return g ? { step: g.step * (96 / 25.4), snap: g.snap } : null; },
    helplines: () => app.helplines?.() ?? true,
    create: (tool, box) => {
      if (tool.kind !== 'text') return null;
      const o = { id: makeId(), kind: 'shape', shape: 'rectangle', ...box, w: Math.max(box.w, 120), h: Math.max(box.h, 40), rotation: 0, fillLook: { type: 'none' }, line: { style: 'none' }, text: '', name: 'Text Box', anchor: { type: 'cell' } };
      setTimeout(() => editText(o.id), 0);
      return o;
    },
    doubleClick: (hit) => {
      if (hit.kind !== 'object') return;
      editText(hit.id);
    },
    announce: (text) => app.toast(text),
  };
  const layer = new DrawLayer(document.createElement('div'), host);
  // The layer listens on the sheet's body, which a new sheet view replaces.
  layer.attach = (surface) => {
    layer.surface?.removeEventListener('mousedown', layer.onDown);
    layer.surface = surface;
    layer.onDown ??= (e) => layer.down(e);
    surface.addEventListener('mousedown', layer.onDown);
  };

  /** Typing into a shape or a text box: a box over it, its text kept when the box is left. */
  function editText(id) {
    const o = view.find((x) => x.id === id);
    if (!o || !['shape', 'path'].includes(o.kind)) return;
    const holder = holderOf(id);
    const box = document.createElement('textarea');
    box.className = 'editing drawing-editor';
    box.value = o.text ?? '';
    box.setAttribute('aria-label', 'Text of the shape');
    Object.assign(box.style, { left: `${o.x}px`, top: `${o.y}px`, width: `${Math.max(o.w, 60)}px`, height: `${Math.max(o.h, 30)}px` });
    holder?.classList.add('editing-text');
    overlay.append(box);
    box.focus();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      box.remove();
      holder?.classList.remove('editing-text');
      const live = view.find((x) => x.id === id);
      if (live && box.value !== (live.text ?? '')) {
        const before = model().snapshot();
        live.text = box.value;
        commit(before);
      } else if (live && !live.text && !box.value && live.name === 'Text Box') {
        change(() => { model().drawings = model().drawings.filter((d) => d.id !== id); });
      }
    };
    box.addEventListener('blur', finish);
    box.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); finish(); }
      event.stopPropagation();
    });
  }

  /** The keys of chosen drawings, before the sheet's own. */
  function handleKey(event) {
    if (!layer.selection.size && !layer.tool && !layer.pendingPath) return false;
    if (event.target.closest?.('input, textarea, select, .panel, .editing')) return false;
    if (event.key === 'Enter' && layer.selection.size === 1 && !layer.pendingPath) {
      event.preventDefault();
      editText([...layer.selection][0]);
      return true;
    }
    if (layer.key(event)) { event.preventDefault(); event.stopPropagation(); return true; }
    return false;
  }

  // Commands, by Calc's names

  const pictures = {
    bytes: (o) => fromDataUrl(o.resource),
    put: async (bytes, type) => dataUrl(bytes, type),
    href: (o) => o.resource,
    natural: (o) => { const d = fromDataUrl(o.resource); return d ? naturalSize(d.bytes) : null; },
    pick: () => app.pickImage(),
    save: async (o) => { const d = fromDataUrl(o.resource); if (d) await app.saveBytes(d.bytes, `picture.${d.type.split('/')[1]?.replace('svg+xml', 'svg') ?? 'png'}`); },
    label: (o) => o.name ?? 'Image',
  };
  const commands = drawCommands({
    layer,
    host: { snapshot: host.snapshot, commit, redraw, makeId, page: host.page, selectionChanged: host.selectionChanged },
    toast: app.toast,
    unit: { per: CM, label: 'cm', inch: 96 },
    images: pictures,
    // Fit to Cell Size: the box of the cell the picture is anchored to.
    cell: (o) => {
      const at = app.view().anchorAt(o.x + 1, o.y + 1);
      const origin = cellOrigin(at);
      const sheet = app.sheet().sheet;
      return { x: origin.x, y: origin.y, w: sheet.columnWidth(at.col), h: sheet.rowHeight(at.row) };
    },
  });

  const need = () => { if (layer.selection.size) return true; app.toast('Choose a drawing, a picture or a text box first'); return false; };
  const chosen = () => view.filter((o) => layer.selection.has(o.id));

  /** Anchor: the chosen drawings anchored again where they stand. */
  function anchorTo(type, resize = false) {
    if (!need()) return;
    const before = model().snapshot();
    for (const v of chosen()) {
      v.anchor = type === 'page' ? { type: 'page' } : { type: 'cell', ...(resize ? { resize: true } : {}) };
      placedAt.delete(v.id);
    }
    commit(before);
  }
  const anchorOn = (type, resize = false) => chosen().some((o) => o.anchor?.type === type && Boolean(o.anchor?.resize) === resize);

  const toBackground = (on) => {
    if (!need()) return;
    const before = model().snapshot();
    for (const v of chosen()) { if (on) v.background = true; else delete v.background; }
    commit(before);
  };

  /** A new drawing at the cell the cursor is on, chosen. */
  function place(o) {
    const sheet = app.sheet();
    const at = { row: sheet.active.row, col: sheet.active.col };
    change(() => {
      model().drawings = cleanSheetDrawings([...model().drawings, { ...o, x: 0, y: 0, sheet: sheetId(), anchor: { type: 'cell', ...at } }], model().sheets);
    });
    layer.select([o.id]);
  }

  const insert = {
    image: async () => {
      const picked = await app.pickImage();
      if (!picked) return;
      const bytes = stripMetadata(picked.bytes);
      const size = naturalSize(bytes) ?? { w: 320, h: 240 };
      const scale = Math.min(1, 480 / Math.max(size.w, size.h, 1));
      place({ id: makeId(), kind: 'image', resource: dataUrl(bytes, picked.type), w: size.w * scale, h: size.h * scale, rotation: 0, name: picked.name ?? 'Image' });
    },
    // Insert › Media › Audio or Video: the file goes into the document; GRT shows its name and does not play it.
    media: async () => {
      const picked = await app.pickMedia?.();
      if (!picked) return;
      const mime = mediaType(picked.name);
      if (!mime) { app.toast('That is not a sound or a film GRT knows'); return; }
      if (picked.bytes.length > MEDIA_LIMIT) { app.toast('Sounds and films up to 50 MB go into a document'); return; }
      const audio = mime.startsWith('audio');
      place({ id: makeId(), kind: 'media', w: audio ? 200 : 240, h: audio ? 40 : 135, rotation: 0, name: picked.name, media: cleanMedia({ resource: dataUrl(picked.bytes, mime), mime, name: picked.name }) });
      app.toast(`${picked.name} is kept in the document; GRT does not play sounds or films`);
    },
    /** Saves a sound or a film kept in the document as a file of its own. */
    saveMedia: async () => {
      const o = chosen().find((v) => v.kind === 'media');
      const d = o && fromDataUrl(o.media?.resource);
      if (!d) { app.toast(o?.media?.link ? `This one is only linked, to ${o.media.link}` : 'Choose a sound or a film first'); return; }
      await app.saveBytes(d.bytes, o.media.name || 'media', [{ name: 'Sound or film', extensions: [o.media.name.split('.').pop() || 'bin'] }]);
    },
    textBox: () => layer.useTool({ kind: 'text' }),
    // Insert, OLE Object, QR and Barcode: the code drawn here as an SVG picture, the text kept to edit it again.
    barcode: async () => {
      const made = await barcodeDialog({ toast: app.toast });
      if (!made) return;
      place({ id: makeId(), kind: 'image', resource: dataUrl(new TextEncoder().encode(made.svg), 'image/svg+xml'), w: made.width, h: made.height, rotation: 0, name: made.name, description: made.code.text });
    },
    // Insert, Fontwork: text set along a curve, kept as a shape so it stays editable.
    fontwork: async () => {
      const found = await showPanel('Fontwork', `<label class="field"><span>Text</span><input type="text" data-field="text" maxlength="500" value="Fontwork"></label>
        <label class="field"><span>Along</span><select data-field="shape"><option value="sinusoid">A wave</option><option value="block-arc">An arch</option><option value="circle">A circle</option><option value="rectangle">A straight line</option></select></label>`, 'Insert');
      if (!found) return;
      const f = readFields();
      const text = String(f.text ?? '').trim();
      if (!text) { app.toast('Type the text first'); return; }
      const shape = ['sinusoid', 'block-arc', 'circle', 'rectangle'].includes(f.shape) ? f.shape : 'sinusoid';
      const w = Math.max(160, Math.min(900, text.length * 22));
      place({ id: makeId(), kind: 'shape', shape, w, h: shape === 'circle' ? w : w / 3, rotation: 0, fillLook: { type: 'none' }, line: { color: '#2a6099', width: 2 }, text, textPath: true, name: 'Fontwork' });
    },
    signatureLine: async () => {
      const html = `<div class="form-grid"><label class="field"><span>Name</span><input type="text" data-field="name" maxlength="100"></label>
        <label class="field"><span>Title</span><input type="text" data-field="title" maxlength="100"></label>
        <label class="field"><span>Email</span><input type="text" data-field="email" maxlength="100"></label></div>
        <p class="hint">A line to sign on by hand, with these under it. It is a picture: signing digitally is another matter.</p>`;
      if (!(await showPanel('Signature Line', html, 'OK'))) return;
      const f = readFields();
      const esc = (s) => escapeHtml(String(s ?? '').slice(0, 100));
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="110" viewBox="0 0 300 110"><text x="8" y="58" font-family="sans-serif" font-size="28" fill="#555">X</text><line x1="8" y1="64" x2="292" y2="64" stroke="#333" stroke-width="1.5"/><text x="8" y="82" font-family="sans-serif" font-size="13" fill="#222">${esc(f.name)}</text><text x="8" y="97" font-family="sans-serif" font-size="11" fill="#555">${esc(f.title)}</text><text x="8" y="108" font-family="sans-serif" font-size="10" fill="#777">${esc(f.email)}</text></svg>`;
      place({ id: makeId(), kind: 'image', resource: dataUrl(new TextEncoder().encode(svg), 'image/svg+xml'), w: 300, h: 110, rotation: 0, name: 'Signature Line' });
    },
  };

  const menus = {
    anchor: () => ({ label: 'Anchor', items: [
      { label: 'To Page', run: () => anchorTo('page'), checked: () => anchorOn('page'), aliases: ['Anchor to page'] },
      { label: 'To Cell', run: () => anchorTo('cell'), checked: () => anchorOn('cell'), aliases: ['Anchor to cell', 'Move with cells'] },
      { label: 'To Cell (resize with cell)', run: () => anchorTo('cell', true), checked: () => anchorOn('cell', true), aliases: ['Move and size with cells'] },
    ] }),
    arrange: () => {
      const base = commands.menus.arrange('calc');
      return { ...base, items: [...base.items, 'separator',
        { label: 'To Foreground', run: () => toBackground(false), aliases: ['In front of cells'] },
        { label: 'To Background', run: () => toBackground(true), aliases: ['Behind cells'] }] };
    },
  };

  let wizards = true;
  const sheetControls = () => view.filter((v) => v.kind === 'control').sort((a, b) => (a.control.tabIndex - b.control.tabIndex) || (a.y - b.y) || (a.x - b.x));
  const forms = {
    design: isDesign,
    toggleDesign: () => { designMode = !isDesign(); if (designMode === false) layer.select([]); layout(); app.refresh(); },
    wizards: () => wizards,
    toggleWizards: () => { wizards = !wizards; },
    /** Insert › Form Control: a new control at the cursor's cell, in design mode, chosen. */
    insert: (type) => {
      if (!CONTROL_TYPES[type]) return null;
      designMode = true;
      const [w, h] = CONTROL_SIZES[type];
      const id = makeId();
      const label = ['label', 'checkbox', 'radio', 'group'].includes(type) ? CONTROL_TYPES[type] : undefined;
      place({ id, kind: 'control', w, h, rotation: 0, control: cleanControl({ type, label, name: `${CONTROL_TYPES[type].replace(/\s/g, '')}${view.filter((v) => v.kind === 'control').length + 1}` }) });
      return id;
    },
    controls: sheetControls,
    chosen: () => (layer.selection.size === 1 ? view.find((v) => layer.selection.has(v.id) && v.kind === 'control') ?? null : null),
    select: (id) => { designMode = true; layer.select([id]); layout(); app.refresh(); },
    /** Changes a control's fields; its kind stays. */
    update: (id, changes) => change(() => {
      const stored = model().drawings.find((d) => d.id === id);
      if (!stored || stored.kind !== 'control') return false;
      stored.control = cleanControl({ ...stored.control, ...changes, type: stored.control.type });
      return true;
    }),
    remove: (id) => change(() => { model().drawings = model().drawings.filter((d) => d.id !== id); }),
    /** Form › Activation Order: the order Tab goes through the controls. */
    order: (ids) => change(() => { ids.forEach((id, i) => { const d = model().drawings.find((x) => x.id === id); if (d?.control) d.control.tabIndex = i + 1; }); }),
    /** Tab and Shift+Tab move between the controls in their order. */
    tab: (event) => {
      const list = sheetControls().filter((v) => v.control.enabled && !['label', 'group'].includes(v.control.type));
      if (!list.length) return;
      event.preventDefault();
      const here = list.findIndex((v) => v.id === event.target.closest('.sheet-drawing')?.dataset.id);
      const next = list[(here + (event.shiftKey ? -1 : 1) + list.length) % list.length];
      holderOf(next.id)?.querySelector('input, select, textarea, button')?.focus();
    },
    /** Form › Automatic Control Focus: the first control takes the focus when the sheet is shown. */
    focusFirst: () => {
      const first = sheetControls().find((v) => v.control.enabled && !['label', 'group'].includes(v.control.type));
      if (first && !isDesign()) holderOf(first.id)?.querySelector('input, select, textarea, button')?.focus();
    },
  };

  const imageMap = {
    chosen: () => (layer.selection.size === 1 ? view.find((v) => layer.selection.has(v.id) && v.kind === 'image') ?? null : null),
    edit: async () => {
      const o = imageMap.chosen();
      if (!o) { app.toast('Choose a picture first'); return; }
      const map = await imageMapDialog({ w: o.w, h: o.h, resource: pictureOf(o) ?? o.resource, imageMap: o.imageMap });
      if (!map) return;
      change(() => {
        const stored = model().drawings.find((d) => d.id === o.id);
        if (!stored) return false;
        if (map.length) stored.imageMap = map; else delete stored.imageMap;
        return true;
      });
    },
  };

  return { layer, commands, insert, menus, layout, handleKey, chosen: () => layer.selection.size, editText, forms, imageMap };
}
