/** Graphs as LibreOffice Draw: pages, drawing objects beside the nodes, and the Format and Shape commands of Draw. */

import { DrawLayer, hitTarget } from './core/draw/layer.js';
import { drawCommands } from './core/draw/commands.js';
import { changeCase, stepSize } from './core/text-case.js';
import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { tabs, wireTabs } from './core/draw/dialogs.js';
import { chartDialog } from './core/chart-dialog.js';
import { naturalSize } from './core/images.js';
import { stripMetadata } from './core/image-metadata.js';
import { toBase64, fromBase64 } from './core/formats/odf.js';
import { normaliseChartData } from './core/formats/chart-object.js';
import { TEXT_MARKS, cleanTextLook, DRAW_LAYERS, PAPER, paperOf } from './model.js';
import {
  TABLE_LIMITS, widen, insertRows, deleteRows, insertCols, deleteCols, mergeCells, unmergeCells, distribute, fitToText, cellAt,
} from './core/draw/tables.js';
import { fontworkDialog, fontworkObject } from './core/draw/fontwork.js';
import { barcodeDialog } from './core/barcode-dialog.js';
import { MEDIA_LIMIT, mediaType, cleanMedia } from './core/draw/media.js';
import { CONTROL_TYPES, CONTROL_SIZES, cleanControl, controlHtml } from './core/draw/controls.js';
import { fieldMark } from './core/formats/text-fields.js';
import { combine, split, connect, breakApart, booleanOf, crossFade, transformed } from './core/draw/shape-ops.js';
import { convertTo3d } from './core/draw/objects.js';
import { makeId } from './ids.js';
import { imageMapDialog } from './core/image-map-dialog.js';
import { areaAt, cleanImageMap } from './core/draw/image-map.js';
import { showLink } from './core/honest-links.js';

/** Colour themes, as Format, Theme offers them: each gives the three node styles their fill and outline. */
export const THEMES = {
  LibreOffice: { default: ['#ffffff', '#333333'], accent: ['#e8f0fe', '#1f6feb'], warn: ['#fff4e5', '#b26a00'] },
  Rainbow: { default: ['#fff5f5', '#c9211e'], accent: ['#f0fff0', '#2a6099'], warn: ['#fffbe6', '#ff8000'] },
  Beach: { default: ['#fdf6e3', '#8b6914'], accent: ['#e0f7fa', '#00838f'], warn: ['#fff3e0', '#e65100'] },
  Sunset: { default: ['#fff3e0', '#bf360c'], accent: ['#fce4ec', '#ad1457'], warn: ['#fff8e1', '#ff6f00'] },
  Ocean: { default: ['#e3f2fd', '#0d47a1'], accent: ['#e0f2f1', '#00695c'], warn: ['#ede7f6', '#4527a0'] },
  Forest: { default: ['#f1f8e9', '#33691e'], accent: ['#e8f5e9', '#1b5e20'], warn: ['#fff8e1', '#795548'] },
  Breeze: { default: ['#f5f5f5', '#424242'], accent: ['#e1f5fe', '#0277bd'], warn: ['#fbe9e7', '#d84315'] },
};

const dataUrl = (bytes, type) => `data:${type};base64,${toBase64(bytes)}`;
const fromDataUrl = (url) => {
  const m = /^data:([\w/+.-]+);base64,(.*)$/.exec(String(url ?? ''));
  return m ? { bytes: fromBase64(m[2]), type: m[1] } : null;
};
const option = (value, label, chosen) => `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;

/**
 * @param {Object} app canvas, renderer, interaction (Graphs' own), model(), change(mutate), draw(), refresh(), toast(message),
 *   snapshot(), commit(before), pickImage() -> {bytes, type, name}|null, saveBytes(bytes, name)
 */
export function graphsDrawing(app) {
  const model = () => app.model();
  const nodesChosen = () => [...app.interaction.selection].map((id) => model().node(id)).filter(Boolean);

  const host = {
    objects: () => model().objects,
    toPage: (x, y) => app.renderer.toDiagram(x, y),
    snapshot: () => app.snapshot(),
    commit: (before) => app.commit(before),
    redraw: () => app.draw(),
    selectionChanged: () => app.refresh(),
    page: () => ({ w: 1600, h: 1200 }),
    makeId: () => makeId('o'),
    add: (o) => model().addObject(o),
    remove: (ids) => model().deleteObjects(ids),
    grid: () => ({ step: model().meta.gridSize ?? 10, snap: Boolean(model().meta.snapToGrid) }),
    snapLines: () => model().meta.guides ?? [],
    // Graphs draws the snap guides on its canvas, in front or behind; a move of objects snaps to its nodes too.
    snapLinesShown: () => false,
    snapTo: () => app.view?.()?.snapWanted() ?? null,
    snapBoxes: () => model().nodes.filter((n) => !n.hidden),
    snapPage: () => app.view?.()?.snapPage() ?? null,
    helplines: () => app.settings?.().helplines !== false,
    // An object on a locked layer cannot be chosen, as in Draw.
    locked: (o) => model().locks(o),
    doubleClick: (hit, point) => {
      const o = hit.kind === 'object' ? model().objects.find((x) => x.id === hit.id) : null;
      if (o?.kind === 'table') tables.editCell(o, cellAt(o, point.x - o.x, point.y - o.y));
    },
    // The layer takes presses on its own handles and objects, and what a drawing tool draws.
    claims: (event, hit) => hit.kind === 'handle' && Boolean(event.target?.closest?.('#draw-overlay'))
      || Boolean(event.target?.closest?.('[data-object]') && !(forms.inUse() && event.target.closest('.control-live'))),
    create: (tool, box) => {
      if (tool.kind !== 'text') return null;
      // A text box is a node with no fill or outline, typed into at once.
      const node = model().addNode({ ...box, w: Math.max(box.w, 60), h: Math.max(box.h, 30), style: 'text' });
      if (!model().styles.text) model().styles.text = { fill: 'none', stroke: 'none', strokeWidth: 0 };
      app.interaction.selection = new Set([node.id]);
      setTimeout(() => app.editText(node.id), 0);
      return null;
    },
  };
  const layer = new DrawLayer(app.canvas, host);
  // The handles lie over the canvas and not inside it, so their presses are passed on.
  document.getElementById('draw-host')?.addEventListener('mousedown', (event) => layer.down(event));

  const images = {
    bytes: (o) => fromDataUrl(o.resource),
    put: async (bytes, type) => dataUrl(bytes, type),
    href: (o) => o.resource,
    natural: (o) => { const d = fromDataUrl(o.resource); return d ? naturalSize(d.bytes) : null; },
    pick: () => app.pickImage(),
    save: async (o) => { const d = fromDataUrl(o.resource); if (d) await app.saveBytes(d.bytes, `picture.${d.type.split('/')[1] ?? 'png'}`); },
    label: (o) => o.name ?? 'Picture',
  };
  const commands = drawCommands({
    layer,
    host: { snapshot: host.snapshot, commit: host.commit, redraw: host.redraw, makeId: host.makeId, page: host.page, selectionChanged: host.selectionChanged },
    toast: app.toast,
    unit: { per: 1, label: 'px', inch: 96 },
    images,
    // Snap guides belong to the whole drawing, as in Draw.
    guides: { add: (g) => { model().meta.guides = [...(model().meta.guides ?? []), g].slice(0, 100); } },
    // Shape and place commands act on the chosen nodes as on drawings.
    alsoChosen: nodesChosen,
    // Duplicate on a node: its copies are nodes, chosen.
    addOwn: (copies) => {
      for (const { z, collapsed, members, expandedSize, ...node } of copies) model().nodes.push({ ...node, ...(expandedSize ?? {}) });
      app.interaction.selection = new Set(copies.map((c) => c.id));
      model().dirty = true;
    },
  });

  // Text of nodes: Format, Text and Spacing over the whole of each chosen node's text, as Draw does with a shape chosen.

  const onNodes = (mutate) => {
    const nodes = nodesChosen();
    if (!nodes.length) { app.toast('Choose a shape with text first'); return; }
    app.change(() => { for (const node of nodes) { const look = { ...(node.textLook ?? {}) }; mutate(look, node); const clean = cleanTextLook(look); if (clean) node.textLook = clean; else delete node.textLook; } });
  };
  const markOn = (mark) => nodesChosen().length > 0 && nodesChosen().every((n) => n.textLook?.[mark]);
  const text = {
    mark: (mark) => onNodes((look) => {
      const on = !nodesChosen().every((n) => n.textLook?.[mark]);
      look[mark] = on;
      const partner = { sup: 'sub', sub: 'sup', underline: 'double', double: 'underline' }[mark];
      if (on && partner) delete look[partner];
    }),
    markOn,
    resize: (direction) => onNodes((look) => { look.size = stepSize(look.size ?? 13, direction); }),
    textCase: (mode) => { const nodes = nodesChosen(); if (!nodes.length) { app.toast('Choose a shape with text first'); return; } app.change(() => { for (const n of nodes) n.text = changeCase(n.text, mode); }); },
    lineSpacing: (v) => onNodes((look) => { look.lineSpacing = v; }),
    paragraphSpacing: (step) => onNodes((look) => { look.paraSpacing = Math.max(0, (look.paraSpacing ?? 0) + step * 4); }),
    indent: (step) => onNodes((look) => { look.indent = Math.max(0, (look.indent ?? 0) + step * 12); }),
    align: (a) => onNodes((look) => { look.align = a; }),
    valign: (v) => onNodes((look) => { look.valign = v; }),
    list: (kind) => onNodes((look) => { look.list = look.list === kind ? undefined : kind; }),
    listOn: (kind) => nodesChosen().length > 0 && nodesChosen().every((n) => n.textLook?.list === kind),
    moveLine: (by) => {
      // Move Up and Move Down take the node's last line, the one being written, up or down among the others.
      const nodes = nodesChosen();
      if (nodes.length !== 1) { app.toast('Choose one shape first'); return; }
      app.change(() => {
        const lines = nodes[0].text.split('\n');
        const from = by < 0 ? lines.length - 1 : 0;
        const to = Math.max(0, Math.min(lines.length - 1, from + by));
        const [line] = lines.splice(from, 1);
        lines.splice(to, 0, line);
        nodes[0].text = lines.join('\n');
      });
    },
    clear: () => onNodes((look) => { for (const key of Object.keys(look)) delete look[key]; }),
    character: async () => {
      const node = nodesChosen()[0];
      if (!node) { app.toast('Choose a shape with text first'); return; }
      const look = node.textLook ?? {};
      const html = tabs([
        { label: 'Font', html: `<div class="form-grid"><label class="field"><span>Family</span><input type="text" data-field="font" value="${escapeHtml(look.font ?? '')}" placeholder="Liberation Sans"></label>
          <label class="field"><span>Size</span><input type="number" data-field="size" min="4" max="400" value="${look.size ?? 13}"></label>
          <label class="check"><input type="checkbox" data-field="bold"${look.bold ? ' checked' : ''}> Bold</label><label class="check"><input type="checkbox" data-field="italic"${look.italic ? ' checked' : ''}> Italic</label></div>` },
        { label: 'Font Effects', html: `<div class="form-grid"><label class="field"><span>Font color</span><input type="color" data-field="color" value="${look.color ?? '#222222'}"></label>
          ${['underline', 'double', 'strike', 'overline', 'shadow', 'outline', 'smallcaps'].map((m) => `<label class="check"><input type="checkbox" data-field="${m}"${look[m] ? ' checked' : ''}> ${{ underline: 'Underline', double: 'Double underline', strike: 'Strikethrough', overline: 'Overline', shadow: 'Shadow', outline: 'Outline', smallcaps: 'Small capitals' }[m]}</label>`).join('')}</div>` },
        { label: 'Position', html: `<label class="field"><span>Position</span><select data-field="position">${option('normal', 'Normal', look.sup ? 'sup' : look.sub ? 'sub' : 'normal')}${option('sup', 'Superscript', look.sup ? 'sup' : '')}${option('sub', 'Subscript', look.sub ? 'sub' : '')}</select></label>` },
      ]);
      const shown = showPanel('Character', html, 'OK');
      wireTabs();
      if (!(await shown)) return;
      const f = readFields();
      onNodes((l) => {
        for (const m of [...TEXT_MARKS]) l[m] = Boolean(f[m]);
        l.sup = f.position === 'sup';
        l.sub = f.position === 'sub';
        l.size = Number(f.size) || 13;
        l.color = f.color;
        if (f.font.trim()) l.font = f.font.trim(); else delete l.font;
      });
    },
    paragraph: async () => {
      const node = nodesChosen()[0];
      if (!node) { app.toast('Choose a shape with text first'); return; }
      const look = node.textLook ?? {};
      const html = tabs([
        { label: 'Indents & Spacing', html: `<div class="form-grid"><label class="field"><span>Before text</span><input type="number" data-field="indent" min="0" max="500" value="${look.indent ?? 0}"></label>
          <label class="field"><span>Below paragraph</span><input type="number" data-field="paraSpacing" min="0" max="200" value="${look.paraSpacing ?? 0}"></label>
          <label class="field"><span>Line spacing</span><input type="number" data-field="lineSpacing" min="0.5" max="5" step="0.05" value="${look.lineSpacing ?? 1}"></label></div>` },
        { label: 'Alignment', html: `<label class="field"><span>Text</span><select data-field="align">${[['left', 'Left'], ['center', 'Center'], ['right', 'Right'], ['justify', 'Justified']].map(([v, l]) => option(v, l, look.align ?? 'center')).join('')}</select></label>
          <label class="field"><span>In the shape</span><select data-field="valign">${[['top', 'Top'], ['middle', 'Center'], ['bottom', 'Bottom']].map(([v, l]) => option(v, l, look.valign ?? 'middle')).join('')}</select></label>` },
      ]);
      const shown = showPanel('Paragraph', html, 'OK');
      wireTabs();
      if (!(await shown)) return;
      const f = readFields();
      onNodes((l) => { l.indent = Number(f.indent) || 0; l.paraSpacing = Number(f.paraSpacing) || 0; l.lineSpacing = Number(f.lineSpacing) || 1; l.align = f.align; l.valign = f.valign; });
    },
    bullets: async () => {
      const node = nodesChosen()[0];
      if (!node) { app.toast('Choose a shape with text first'); return; }
      const choice = await showChoice('Bullets and Numbering', '<p>Each line of the shape\'s text is an item.</p>', [
        { id: 'none', label: 'None' }, { id: 'bullet', label: 'Bullets', primary: node.textLook?.list !== 'number' }, { id: 'number', label: 'Numbers' },
      ]);
      if (choice) onNodes((l) => { l.list = choice === 'none' ? undefined : choice; });
    },
  };

  // Styles and themes

  const styles = {
    edit: async (name = nodesChosen()[0]?.style ?? 'default') => {
      const style = model().styles[name];
      if (!style) { app.toast('Choose a shape first'); return; }
      const html = `<p class="hint">Every shape of the style “${escapeHtml(name)}” changes with it.</p><div class="form-grid">
        <label class="check"><input type="checkbox" data-field="noFill"${style.fill === 'none' ? ' checked' : ''}> No fill</label>
        <label class="field"><span>Fill</span><input type="color" data-field="fill" value="${style.fill === 'none' ? '#ffffff' : style.fill}"></label>
        <label class="check"><input type="checkbox" data-field="noStroke"${style.stroke === 'none' ? ' checked' : ''}> No line</label>
        <label class="field"><span>Line</span><input type="color" data-field="stroke" value="${style.stroke === 'none' ? '#333333' : style.stroke}"></label>
        <label class="field"><span>Line width</span><input type="number" data-field="width" min="0" max="40" value="${style.strokeWidth ?? 2}"></label></div>`;
      if (!(await showPanel(`Edit Style: ${escapeHtml(name)}`, html, 'OK'))) return;
      const f = readFields();
      app.change(() => { model().styles[name] = { fill: f.noFill ? 'none' : f.fill, stroke: f.noStroke ? 'none' : f.stroke, strokeWidth: Math.max(0, Number(f.width) || 0) }; });
    },
    /** Update Selected Style: the chosen shape's own fill and line become its style's. */
    update: () => {
      const node = nodesChosen()[0];
      if (!node) { app.toast('Choose a shape first'); return; }
      app.change(() => {
        const style = model().styles[node.style] ?? {};
        model().styles[node.style] = {
          fill: node.fillLook ? (node.fillLook.type === 'none' ? 'none' : node.fillLook.color) : style.fill,
          stroke: node.line ? (node.line.style === 'none' ? 'none' : node.line.color) : style.stroke,
          strokeWidth: node.line?.width ?? style.strokeWidth ?? 2,
        };
        for (const n of model().nodes) if (n.style === node.style) { delete n.fillLook; delete n.line; }
      });
    },
    /** New Style from Selection: a style made of the chosen shape's look, given to it. */
    fromSelection: async () => {
      const node = nodesChosen()[0];
      if (!node) { app.toast('Choose a shape first'); return; }
      if (!(await showPanel('New Style from Selection', '<label class="field"><span>Style name</span><input type="text" data-field="name" maxlength="60" value=""></label>', 'OK'))) return;
      const name = readFields().name.trim().replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 60);
      if (!name) return;
      if (model().styles[name]) { app.toast(`There is a style called ${name} already`); return; }
      app.change(() => {
        const base = model().styles[node.style] ?? {};
        model().styles[name] = {
          fill: node.fillLook ? (node.fillLook.type === 'none' ? 'none' : node.fillLook.color) : base.fill ?? '#ffffff',
          stroke: node.line ? (node.line.style === 'none' ? 'none' : node.line.color) : base.stroke ?? '#333333',
          strokeWidth: node.line?.width ?? base.strokeWidth ?? 2,
        };
        node.style = name;
        delete node.fillLook;
        delete node.line;
      });
    },
    manage: async () => {
      const names = Object.keys(model().styles);
      const used = (n) => model().pages.reduce((c, p) => c + p.nodes.filter((x) => x.style === n).length, 0);
      const choice = await showChoice('Manage Styles', `<label class="field"><span>Style</span><select data-field="style">${names.map((n) => option(n, `${n} (${used(n)} shapes)`, nodesChosen()[0]?.style ?? 'default')).join('')}</select></label>
        <label class="field"><span>New name</span><input type="text" data-field="name" maxlength="60"></label>`, [
        { id: 'delete', label: 'Delete' }, { id: 'rename', label: 'Rename' }, { id: 'apply', label: 'Apply to the chosen' }, { id: 'edit', label: 'Edit…', primary: true }, { id: 'close', label: 'Close' },
      ]);
      const f = readFields();
      if (choice === 'edit') await styles.edit(f.style);
      if (choice === 'apply') app.change(() => { for (const n of nodesChosen()) n.style = f.style; });
      if (choice === 'rename') {
        const name = String(f.name ?? '').trim().replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 60);
        if (!name || model().styles[name] || ['default'].includes(f.style)) { app.toast('Choose a new name; the default style keeps its own'); return; }
        app.change(() => { model().styles[name] = model().styles[f.style]; delete model().styles[f.style]; for (const p of [...model().pages, ...model().masters]) for (const n of p.nodes) if (n.style === f.style) n.style = name; });
      }
      if (choice === 'delete') {
        if (f.style === 'default') { app.toast('The default style stays'); return; }
        app.change(() => { delete model().styles[f.style]; for (const p of [...model().pages, ...model().masters]) for (const n of p.nodes) if (n.style === f.style) n.style = 'default'; });
      }
    },
    theme: async () => {
      const choice = await showChoice('Theme', `<div class="theme-swatches">${Object.entries(THEMES).map(([name, t]) => `<div><strong>${escapeHtml(name)}</strong> ${Object.values(t).map(([f, s]) => `<span style="display:inline-block;width:18px;height:14px;background:${f};border:2px solid ${s};vertical-align:middle"></span>`).join(' ')}</div>`).join('')}</div>`,
        [...Object.keys(THEMES).map((name) => ({ id: name, label: name })), { id: 'close', label: 'Close' }]);
      if (!THEMES[choice]) return;
      app.change(() => { for (const [style, [fill, stroke]] of Object.entries(THEMES[choice])) model().styles[style] = { ...(model().styles[style] ?? {}), fill, stroke, strokeWidth: model().styles[style]?.strokeWidth ?? 2 }; });
    },
  };

  // Inserting what Draw's Insert menu has

  const centre = () => {
    const box = app.canvas.getBoundingClientRect();
    return app.renderer.toDiagram(box.left + box.width / 2, box.top + box.height / 2);
  };
  const place = (o) => {
    app.change(() => {
      const created = model().addObject(o);
      layer.selection = new Set([created.id]);
    });
  };
  const insert = {
    image: async () => {
      const picked = await app.pickImage();
      if (picked) insert.picture(picked);
    },
    picture: (picked) => {
      const bytes = stripMetadata(picked.bytes);
      const size = naturalSize(bytes) ?? { w: 320, h: 240 };
      const scale = Math.min(1, 480 / Math.max(size.w, size.h));
      const c = centre();
      place({ kind: 'image', resource: dataUrl(bytes, picked.type), x: c.x - (size.w * scale) / 2, y: c.y - (size.h * scale) / 2, w: size.w * scale, h: size.h * scale });
    },
    chart: async () => {
      const chart = await chartDialog();
      if (!chart) return;
      const c = centre();
      place({ kind: 'chart', ...chart, data: normaliseChartData(chart.data), x: c.x - 200, y: c.y - 130, w: 400, h: 260 });
    },
    textBox: () => layer.useTool({ kind: 'text' }),
    /** Insert › Table…: a table of the columns and rows asked for, as Draw puts one in. */
    table: async () => {
      const html = `<div class="form-grid"><label class="field"><span>Number of columns</span><input type="number" data-field="cols" min="1" max="${TABLE_LIMITS.cols}" value="5"></label>
        <label class="field"><span>Number of rows</span><input type="number" data-field="rows" min="1" max="${TABLE_LIMITS.rows}" value="2"></label></div>`;
      if (!(await showPanel('Insert Table', html, 'Insert'))) return;
      const f = readFields();
      const cols = Math.max(1, Math.min(TABLE_LIMITS.cols, Math.round(f.cols) || 5));
      const rows = Math.max(1, Math.min(TABLE_LIMITS.rows, Math.round(f.rows) || 2));
      const c = centre();
      const w = Math.min(960, cols * 96);
      const h = rows * 30;
      place({ kind: 'table', rows, cols, header: true, cells: [], x: c.x - w / 2, y: c.y - h / 2, w, h, name: '' });
    },
    /** Insert › Media › Audio or Video…: the file kept in the drawing, shown by its name; GRT never plays it. */
    media: async () => {
      const picked = await app.pickMedia?.();
      if (!picked) return;
      const mime = mediaType(picked.name);
      if (!mime) { app.toast('That is not a sound or a film GRT knows'); return; }
      if (picked.bytes.length > MEDIA_LIMIT) { app.toast('Sounds and films up to 50 MB go into a drawing'); return; }
      const audio = mime.startsWith('audio');
      const c = centre();
      const [w, h] = audio ? [200, 40] : [240, 135];
      place({ kind: 'media', x: c.x - w / 2, y: c.y - h / 2, w, h, name: picked.name, media: cleanMedia({ resource: dataUrl(picked.bytes, mime), mime, name: picked.name }) });
      app.toast(`${picked.name} is kept in the drawing; GRT does not play sounds or films`);
    },
    /** Saves a sound or a film kept in the drawing as a file of its own. */
    saveMedia: async () => {
      const o = [...layer.selection].map((id) => model().objects.find((x) => x.id === id)).find((x) => x?.kind === 'media');
      const d = o && fromDataUrl(o.media?.resource);
      if (!d) { app.toast(o?.media?.link ? `This one is only linked, to ${o.media.link}` : 'Choose a sound or a film first'); return; }
      await app.saveBytes(d.bytes, o.media.name || 'media', [{ name: 'Sound or film', extensions: [o.media.name.split('.').pop() || 'bin'] }]);
    },
    /** Insert › OLE Object › QR and Barcode…: the code drawn as an SVG picture, its text kept as the picture's description. */
    barcode: async () => {
      const made = await barcodeDialog({ toast: app.toast });
      if (!made) return;
      const c = centre();
      place({ kind: 'image', resource: dataUrl(new TextEncoder().encode(made.svg), 'image/svg+xml'), x: c.x - made.width / 2, y: c.y - made.height / 2, w: made.width, h: made.height, name: made.name, description: made.code.text });
    },
    /** Insert › Fontwork…: text along a curve, kept as a shape with its text. */
    fontwork: async () => {
      const found = await fontworkDialog({ toast: app.toast });
      if (!found) return;
      const o = fontworkObject(found);
      const c = centre();
      place({ ...o, x: c.x - o.w / 2, y: c.y - o.h / 2 });
    },
    /** Insert › Field and Page Number: a field in the chosen shape's text, or in the text being typed. */
    field: (kind, options = {}) => {
      const mark = fieldMark(kind, options);
      if (!mark) return;
      if (app.insertField?.(kind, mark)) return;
      const nodes = nodesChosen();
      const objects = [...layer.selection].map((id) => model().objects.find((x) => x.id === id)).filter((o) => typeof o?.text === 'string');
      if (!nodes.length && !objects.length) {
        // With nothing chosen, Draw puts the field in a text box of its own.
        const c = centre();
        app.change(() => {
          if (!model().styles.text) model().styles.text = { fill: 'none', stroke: 'none', strokeWidth: 0 };
          const node = model().addNode({ x: c.x - 80, y: c.y - 15, w: 160, h: 30, text: mark, style: 'text' });
          app.interaction.selection = new Set([node.id]);
        });
        return;
      }
      app.change(() => { for (const n of [...nodes, ...objects]) n.text = `${n.text}${mark}`; });
    },
    /** Insert › Field › Author: the name is typed, as GRT writes no name on its own. */
    author: async () => {
      if (!(await showPanel('Author', '<label class="field"><span>Name</span><input type="text" data-field="name" maxlength="200"></label><p class="hint">GRT writes no name into a file on its own: the field shows the name typed here.</p>', 'Insert'))) return;
      const name = String(readFields().name ?? '').trim();
      if (!name) { app.toast('Type a name first'); return; }
      insert.field('author', { name });
    },
    /** Insert › Signature Line: a line to sign on, with who signs under it; a picture, not a digital signature. */
    signatureLine: async () => {
      const html = `<div class="form-grid"><label class="field"><span>Name</span><input type="text" data-field="name" maxlength="100"></label>
        <label class="field"><span>Title</span><input type="text" data-field="title" maxlength="100"></label>
        <label class="field"><span>Email</span><input type="text" data-field="email" maxlength="100"></label></div>
        <p class="hint">A line to sign on by hand, with these under it. It is a picture: signing digitally is another matter.</p>`;
      if (!(await showPanel('Signature Line', html, 'OK'))) return;
      const f = readFields();
      const esc = (s) => escapeHtml(String(s ?? '').slice(0, 100));
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="110" viewBox="0 0 300 110"><text x="8" y="58" font-family="sans-serif" font-size="28" fill="#555">X</text><line x1="8" y1="64" x2="292" y2="64" stroke="#333" stroke-width="1.5"/><text x="8" y="82" font-family="sans-serif" font-size="13" fill="#222">${esc(f.name)}</text><text x="8" y="97" font-family="sans-serif" font-size="11" fill="#555">${esc(f.title)}</text><text x="8" y="108" font-family="sans-serif" font-size="10" fill="#777">${esc(f.email)}</text></svg>`;
      const c = centre();
      place({ kind: 'image', resource: dataUrl(new TextEncoder().encode(svg), 'image/svg+xml'), x: c.x - 150, y: c.y - 55, w: 300, h: 110, name: 'Signature Line' });
    },
  };

  // Tables: the cells chosen in the chosen table, as Draw's cell cursor; with none, the whole table.

  let cells = null;
  const tableChosen = () => {
    const ids = [...layer.selection];
    return ids.length === 1 ? model().objects.find((o) => o.id === ids[0] && o.kind === 'table') ?? null : null;
  };
  const areaOf = (o) => (cells?.id === o.id ? widen(o, cells) : { top: 0, left: 0, bottom: o.rows - 1, right: o.cols - 1 });
  // A text's size in a cell, from its characters and the table's text size.
  const measure = (o) => (text, width) => {
    const size = o.textLook?.size ?? 13;
    const lines = String(text ?? '').split('\n');
    const across = Math.max(...lines.map((l) => l.length), 1) * size * 0.55;
    const perLine = Number.isFinite(width) ? Math.max(1, Math.floor(width / (size * 0.55))) : Infinity;
    const count = lines.reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
    return { width: across, height: count * size * 1.15 };
  };
  const onTable = (mutate) => {
    const o = tableChosen();
    if (!o) { app.toast('Choose a table first'); return; }
    app.change(() => mutate(o, areaOf(o)));
  };
  const tables = {
    chosen: tableChosen,
    cells: (o) => { if (cells?.id !== o.id) return null; const { top, left, bottom, right } = widen(o, cells); return { top, left, bottom, right }; },
    /** A press in a chosen table chooses a cell; with Shift, the cells from the first one to it. */
    press: (o, at, extend) => {
      if (!at) return;
      cells = extend && cells?.id === o.id ? { ...cells, bottom: at.row, right: at.col } : { id: o.id, top: at.row, left: at.col, bottom: at.row, right: at.col };
      const block = widen(o, { top: Math.min(cells.top, cells.bottom), left: Math.min(cells.left, cells.right), bottom: Math.max(cells.top, cells.bottom), right: Math.max(cells.left, cells.right) });
      if (!extend) Object.assign(cells, block);
      else Object.assign(cells, { top: Math.min(cells.top, block.top), left: Math.min(cells.left, block.left), bottom: Math.max(cells.bottom, block.bottom), right: Math.max(cells.right, block.right) });
      app.draw();
    },
    editCell: async (o, at) => {
      if (!at) return;
      const text = o.cells[at.row]?.[at.col] ?? '';
      if (!(await showPanel('Cell', `<label class="field"><span>Text</span><textarea data-field="text" rows="4" maxlength="10000">${escapeHtml(text)}</textarea></label>`, 'OK'))) return;
      const typed = String(readFields().text ?? '');
      app.change(() => {
        const stored = model().objects.find((x) => x.id === o.id);
        if (!stored || typed === text) return false;
        stored.cells[at.row][at.col] = typed.slice(0, 10000);
        return true;
      });
    },
    minimalRows: () => onTable((o, a) => fitToText(o, 'row', 'minimal', a.top, a.bottom, measure(o))),
    optimalRows: async () => {
      const o = tableChosen();
      if (!o) { app.toast('Choose a table first'); return; }
      if (!(await showPanel('Optimal Row Height', '<p>The rows chosen take the height their text needs, sharing out the table\'s height.</p>', 'OK'))) return;
      onTable((t, a) => fitToText(t, 'row', 'optimal', a.top, a.bottom, measure(t)));
    },
    distributeRows: () => onTable((o, a) => (a.bottom > a.top ? distribute(o, 'row', a.top, a.bottom) : distribute(o, 'row', 0, o.rows - 1))),
    selectRow: () => { const o = tableChosen(); if (!o) { app.toast('Choose a table first'); return; } const a = areaOf(o); cells = { id: o.id, top: a.top, bottom: a.bottom, left: 0, right: o.cols - 1 }; app.draw(); },
    insertRows: () => onTable((o, a) => insertRows(o, a.bottom + 1, a.bottom - a.top + 1 || 1)),
    deleteRows: () => onTable((o, a) => {
      if (a.top === 0 && a.bottom === o.rows - 1) { app.toast('A table keeps one row at least; Delete Table takes it away'); return false; }
      cells = null;
      return deleteRows(o, a.top, a.bottom - a.top + 1);
    }),
    minimalCols: () => onTable((o, a) => fitToText(o, 'col', 'minimal', a.left, a.right, measure(o))),
    optimalCols: async () => {
      const o = tableChosen();
      if (!o) { app.toast('Choose a table first'); return; }
      if (!(await showPanel('Optimal Column Width', '<p>The columns chosen take the width their text needs, sharing out the table\'s width.</p>', 'OK'))) return;
      onTable((t, a) => fitToText(t, 'col', 'optimal', a.left, a.right, measure(t)));
    },
    distributeCols: () => onTable((o, a) => (a.right > a.left ? distribute(o, 'col', a.left, a.right) : distribute(o, 'col', 0, o.cols - 1))),
    selectCol: () => { const o = tableChosen(); if (!o) { app.toast('Choose a table first'); return; } const a = areaOf(o); cells = { id: o.id, top: 0, bottom: o.rows - 1, left: a.left, right: a.right }; app.draw(); },
    insertCols: () => onTable((o, a) => insertCols(o, a.right + 1, a.right - a.left + 1 || 1)),
    deleteCols: () => onTable((o, a) => {
      if (a.left === 0 && a.right === o.cols - 1) { app.toast('A table keeps one column at least; Delete Table takes it away'); return false; }
      cells = null;
      return deleteCols(o, a.left, a.right - a.left + 1);
    }),
    merge: () => onTable((o, a) => { const done = mergeCells(o, a); if (done) cells = { id: o.id, ...widen(o, a) }; return done; }),
    unmerge: () => onTable((o, a) => unmergeCells(o, a)),
    remove: () => onTable((o) => { cells = null; model().deleteObjects([o.id]); layer.select([]); }),
    /** Select…: the whole table's cells. */
    selectAll: () => { const o = tableChosen(); if (!o) { app.toast('Choose a table first'); return; } cells = { id: o.id, top: 0, left: 0, bottom: o.rows - 1, right: o.cols - 1 }; app.draw(); },
    /** Properties…: the table's look, its header row, banded rows and first column, and its text size. */
    properties: async () => {
      const o = tableChosen();
      if (!o) { app.toast('Choose a table first'); return; }
      const check = (field, label, on) => `<label class="check"><input type="checkbox" data-field="${field}"${on ? ' checked' : ''}> ${label}</label>`;
      const html = `${check('header', 'Header row', o.header)}${check('firstCol', 'First column', o.firstCol)}${check('banded', 'Banded rows', o.banded)}
        <div class="form-grid"><label class="field"><span>Border colour</span><input type="color" data-field="line" value="${escapeHtml(o.line?.color ?? '#333333')}"></label>
        <label class="field"><span>Border width</span><input type="number" data-field="width" min="0" max="20" step="0.5" value="${o.line?.style === 'none' ? 0 : o.line?.width ?? 1}"></label>
        <label class="field"><span>Cell colour</span><input type="color" data-field="fill" value="${escapeHtml(o.fillLook?.type === 'solid' ? o.fillLook.color : '#ffffff')}"></label>
        <label class="field"><span>Text size</span><input type="number" data-field="size" min="6" max="96" value="${o.textLook?.size ?? 13}"></label></div>
        ${check('noFill', 'No cell colour', o.fillLook?.type !== 'solid')}`;
      if (!(await showPanel('Table Properties', html, 'OK'))) return;
      const f = readFields();
      app.change(() => {
        const t = model().objects.find((x) => x.id === o.id);
        if (!t) return false;
        t.header = f.header; t.firstCol = f.firstCol; t.banded = f.banded;
        t.line = f.width > 0 ? { color: f.line, width: f.width } : { style: 'none' };
        t.fillLook = f.noFill ? { type: 'none' } : { type: 'solid', color: f.fill };
        t.textLook = { ...(t.textLook ?? {}), size: Math.max(6, Math.min(96, f.size || 13)) };
        return true;
      });
    },
  };
  app.canvas.addEventListener?.('click', (event) => {
    const holder = event.target?.closest?.('[data-object]');
    const o = holder && tableChosen();
    if (!o || holder.dataset.object !== o.id) return;
    const p = app.renderer.toDiagram(event.clientX, event.clientY);
    tables.press(o, cellAt(o, p.x - o.x, p.y - o.y), event.shiftKey);
  });

  // Form controls: Design Mode, in which they are drawn and moved; out of it they are used, never running a macro.

  // Control Wizards, on as in Draw.
  let wizards = true;
  let designMode = null;
  const forms = {
    design: () => designMode ?? model().meta.formOptions?.openInDesign !== false,
    /** Whether the controls are in use, to be filled in: out of design mode. */
    inUse: () => !forms.design(),
    toggleDesign: () => { designMode = !forms.design(); if (!designMode) layer.select([]); app.draw(); app.refresh(); },
    /** Insert › Form Control: a new control in the middle of the view, in design mode, chosen. */
    insert: (type) => {
      if (!CONTROL_TYPES[type] || type === 'button' || type === 'imagebutton') return null;
      designMode = true;
      const [w, h] = CONTROL_SIZES[type];
      const c = centre();
      const count = model().objects.filter((o) => o.kind === 'control').length + 1;
      const label = ['label', 'checkbox', 'radio', 'group'].includes(type) ? CONTROL_TYPES[type] : undefined;
      let id = null;
      app.change(() => {
        const created = model().addObject({ kind: 'control', x: c.x - w / 2, y: c.y - h / 2, w, h, control: cleanControl({ type, label, name: `${CONTROL_TYPES[type].replace(/\s/g, '')}${count}` }) });
        layer.selection = new Set([created.id]);
        id = created.id;
      });
      if (id && wizards && ['list', 'combo', 'group'].includes(type)) forms.wizard(id);
      return id;
    },
    wizards: () => wizards,
    toggleWizards: () => { wizards = !wizards; },
    /** Control Wizards: a list's entries asked for as it is put in, and a group box filled with the option buttons named. */
    wizard: async (id) => {
      const o = model().objects.find((x) => x.id === id);
      if (!o) return;
      const group = o.control.type === 'group';
      const ok = await showPanel(group ? 'Group Element Wizard' : `${CONTROL_TYPES[o.control.type]} Wizard`, `${group ? `<label class="field"><span>Caption</span><input type="text" data-field="label" maxlength="200" value="${escapeHtml(o.control.label ?? '')}"></label>` : ''}
        <label class="field"><span>${group ? 'Option buttons, one a line' : 'Entries, one a line'}</span><textarea data-field="entries" rows="5" maxlength="20000"></textarea></label>`, 'Create');
      if (!ok) return;
      const f = readFields();
      const lines = String(f.entries ?? '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, group ? 20 : 500);
      app.change(() => {
        const box = model().objects.find((x) => x.id === id);
        if (!box) return false;
        if (!group) { box.control = cleanControl({ ...box.control, entries: lines }); return true; }
        box.control = cleanControl({ ...box.control, label: f.label || box.control.label });
        box.h = Math.max(box.h, 34 + lines.length * 26);
        lines.forEach((text, i) => model().addObject({ kind: 'control', x: box.x + 12, y: box.y + 26 + i * 26, w: Math.min(box.w - 24, 180), h: 22, control: cleanControl({ type: 'radio', label: text, group: box.control.name, name: `${box.control.name}Option${i + 1}` }) }));
        return true;
      });
    },
    /** Tools › Forms › Add Field: a text box bound to a field of the form's data by its name, with a label; GRT opens no database. */
    addField: async () => {
      const page = model().pages[model().current];
      const names = [...new Set([...(page.forms ?? []).map((f) => f.name), ...forms.controls().map((o) => o.control.form || 'Form')])];
      if (!names.length) names.push('Form');
      const known = [...new Set(forms.controls().map((o) => o.control.field).filter(Boolean))].slice(0, 500);
      const data = (page.forms ?? []).find((f) => f.data)?.data;
      const from = data ? `This page's form takes its data from ${escapeHtml(data.source ?? '')}${data.command ? `, ${escapeHtml(data.command)}` : ''}. ` : '';
      const ok = await showPanel('Add Field', `<label class="field"><span>Form</span><select data-field="form">${names.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('')}</select></label>
        <label class="field"><span>Field</span><input type="text" data-field="field" maxlength="200" list="add-field-known" spellcheck="false"></label>
        <datalist id="add-field-known">${known.map((f) => `<option value="${escapeHtml(f)}"></option>`).join('')}</datalist>
        <label class="check"><input type="checkbox" data-field="label" checked> Add a label with its name</label>
        <p class="hint">${from}GRT opens no database: the field is kept in the drawing, for a program that does, as Draw keeps it.</p>`, 'Add');
      if (!ok) return null;
      const f = readFields();
      const field = String(f.field ?? '').trim();
      if (!field) { app.toast('Type the name of a field'); return null; }
      const form = names.includes(f.form) ? f.form : names[0];
      const id = forms.insert('text');
      forms.update(id, { form, field, name: field.replace(/\W+/g, '') || 'Field' });
      if (f.label) {
        const labelId = forms.insert('label');
        forms.update(labelId, { label: field, form });
        app.change(() => {
          const box = model().objects.find((o) => o.id === id);
          const label = model().objects.find((o) => o.id === labelId);
          if (!box || !label) return false;
          // The label stands to the left of its box, as Draw puts them.
          Object.assign(label, { x: box.x - label.w - 8, y: box.y + (box.h - label.h) / 2 });
          layer.selection = new Set([id]);
          return true;
        });
      }
      return id;
    },
    controls: () => model().objects.filter((o) => o.kind === 'control'),
    chosen: () => (layer.selection.size === 1 ? forms.controls().find((o) => layer.selection.has(o.id)) ?? null : null),
    update: (id, fields) => app.change(() => {
      const o = model().objects.find((x) => x.id === id && x.kind === 'control');
      if (!o) return false;
      o.control = cleanControl({ ...o.control, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) });
      return true;
    }),
    select: (id) => { designMode = true; layer.select([id]); app.draw(); },
    remove: (id) => app.change(() => { model().deleteObjects([id]); layer.select([]); }),
    order: (ids) => app.change(() => { ids.forEach((id, i) => { const o = model().objects.find((x) => x.id === id); if (o) o.control = cleanControl({ ...o.control, tabIndex: i + 1 }); }); }),
    /** The forms of the page, each a name and its settings, as Form Properties lists them. */
    forms: () => (model().pages[model().current]?.forms ?? []),
    setForms: (list, before = []) => app.change(() => {
      const page = model().pages[model().current];
      const renamed = new Map(before.map((name, i) => [name, list[i]?.name]).filter(([a, b]) => b && a !== b));
      page.forms = list.slice(0, 100).map((f) => ({ ...f }));
      for (const o of forms.controls()) if (renamed.has(o.control.form || 'Form')) o.control = cleanControl({ ...o.control, form: renamed.get(o.control.form || 'Form') });
    }),
    /** Tools › Forms › Open in Design Mode and Automatic Control Focus, kept with the drawing as Draw keeps them. */
    option: (key) => app.change(() => {
      const options = { openInDesign: true, autoFocus: false, ...model().meta.formOptions };
      options[key] = !options[key];
      model().meta.formOptions = options;
    }),
    optionOn: (key) => ({ openInDesign: true, autoFocus: false, ...model().meta.formOptions })[key] === true,
    /** The control as it is used: live inputs out of design mode, none in it. */
    live: (o) => (forms.inUse() ? controlHtml(o, {}) : null),
    /** What was filled into a control in use is kept in the drawing. */
    filled: (id, value) => app.change(() => {
      const o = model().objects.find((x) => x.id === id && x.kind === 'control');
      if (!o) return false;
      const c = o.control;
      if (c.type === 'checkbox') c.state = Boolean(value);
      else if (c.type === 'radio') {
        // One option of a group is on at a time.
        for (const other of model().objects) if (other.kind === 'control' && other.control.type === 'radio' && other.id !== id && c.group && other.control.group === c.group) other.control.state = false;
        c.state = true;
      } else if (['number', 'currency', 'formatted'].includes(c.type)) c.value = value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
      else c.value = String(value ?? '');
      o.control = cleanControl(c);
      return true;
    }),
  };
  app.canvas.addEventListener?.('change', (event) => {
    const holder = event.target?.closest?.('.form-control[data-control]');
    if (!holder || !forms.inUse()) return;
    const input = event.target;
    forms.filled(holder.dataset.control, input.type === 'checkbox' || input.type === 'radio' ? input.checked : input.value);
  });

  // Layers: Layout, Controls and Dimension Lines, and the drawing's own; each page has them all, as in Draw.

  const layerDialog = async (title, given, own) => {
    const check = (field, label, on) => `<label class="check"><input type="checkbox" data-field="${field}"${on ? ' checked' : ''}> ${label}</label>`;
    const html = `<label class="field"><span>Name</span><input type="text" data-field="name" maxlength="100" value="${escapeHtml(given.name)}"${own ? ' disabled' : ''}></label>
      <label class="field"><span>Title</span><input type="text" data-field="title" maxlength="200" value="${escapeHtml(given.title ?? '')}"></label>
      <label class="field"><span>Description</span><textarea data-field="description" rows="3" maxlength="2000">${escapeHtml(given.description ?? '')}</textarea></label>
      ${check('visible', 'Visible', !given.hidden)}${check('printable', 'Printable', !given.noPrint)}${check('locked', 'Locked', given.locked)}`;
    if (!(await showPanel(title, html, 'OK'))) return null;
    const f = readFields();
    return { name: own ? given.name : String(f.name ?? '').trim().slice(0, 100), title: f.title, description: f.description, hidden: !f.visible, noPrint: !f.printable, locked: f.locked };
  };
  const layerOf = (l) => ({ name: l.name, ...(l.title ? { title: l.title } : {}), ...(l.description ? { description: l.description } : {}), ...(l.hidden ? { hidden: true } : {}), ...(l.noPrint ? { noPrint: true } : {}), ...(l.locked ? { locked: true } : {}) });
  const layers = {
    label: (l) => DRAW_LAYERS.find(([name]) => name === l.name)?.[1] ?? l.name,
    /** Insert › Layer…: a new layer, which new shapes then go on. */
    add: async () => {
      const taken = new Set(model().layers.map((l) => l.name));
      let n = 1;
      while (taken.has(`Layer${n}`)) n += 1;
      const made = await layerDialog('Insert Layer', { name: `Layer${n}` }, false);
      if (!made) return;
      if (!made.name || taken.has(made.name) || ['background', 'backgroundobjects'].includes(made.name)) { app.toast('A layer needs a name of its own'); return; }
      app.change(() => { model().layers.push(layerOf(made)); model().currentLayer = made.name; });
    },
    /** Format › Layer…: the current layer's name, title, description, and whether it shows, prints and is locked. */
    modify: async () => {
      const current = model().layer(model().currentLayer) ?? model().layers[0];
      const own = DRAW_LAYERS.some(([name]) => name === current.name);
      const made = await layerDialog('Modify Layer', current, own);
      if (!made) return;
      if (!made.name || (made.name !== current.name && model().layers.some((l) => l.name === made.name))) { app.toast('A layer needs a name of its own'); return; }
      app.change(() => {
        const at = model().layers.findIndex((l) => l.name === current.name);
        if (made.name !== current.name) {
          for (const page of model().pages) for (const item of [...page.nodes, ...page.objects]) if (item.layer === current.name) item.layer = made.name;
          model().currentLayer = made.name;
        }
        model().layers[at] = layerOf(made);
        layer.select([...layer.selection].filter((id) => !model().locks(model().objects.find((o) => o.id === id))));
      });
    },
    /** Delete Layer: the layer and what is on it, on every page; Draw's own layers stay. */
    remove: async (name) => {
      if (DRAW_LAYERS.some(([own]) => own === name)) { app.toast('Draw\'s own layers stay'); return; }
      const choice = await showChoice('Delete Layer', `<p>Delete the layer “${escapeHtml(name)}” and everything on it, on every page?</p>`, [{ id: 'cancel', label: 'Cancel' }, { id: 'delete', label: 'Delete', primary: true }]);
      if (choice !== 'delete') return;
      app.change(() => {
        model().layers = model().layers.filter((l) => l.name !== name);
        for (const page of model().pages) {
          const gone = new Set(page.nodes.filter((n) => n.layer === name).map((n) => n.id));
          page.nodes = page.nodes.filter((n) => !gone.has(n.id));
          page.edges = page.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
          page.objects = page.objects.filter((o) => o.layer !== name);
        }
        if (model().currentLayer === name) model().currentLayer = 'layout';
        layer.select([]);
        app.interaction.selection.clear();
      });
    },
    /** A layer tab chosen: new shapes go on it. */
    choose: (name) => { if (model().layer(name)) { model().currentLayer = name; app.draw(); app.refresh(); } },
    /** The layer tabs at the foot of the drawing, as Draw shows them. */
    render: (bar) => {
      if (!bar) return;
      bar.replaceChildren(...model().layers.map((l) => {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.className = `layer-tab${l.name === model().currentLayer ? ' current' : ''}${l.hidden ? ' hidden-layer' : ''}${l.locked ? ' locked-layer' : ''}`;
        tab.setAttribute('aria-pressed', String(l.name === model().currentLayer));
        tab.textContent = layers.label(l);
        tab.title = `${[l.title, l.description].filter(Boolean).join(': ') || layers.label(l)}${l.hidden ? ', hidden' : ''}${l.locked ? ', locked' : ''}`;
        tab.onclick = () => layers.choose(l.name);
        tab.ondblclick = () => { layers.choose(l.name); layers.modify(); };
        tab.oncontextmenu = (e) => { e.preventDefault(); layers.remove(l.name); };
        return tab;
      }));
    },
  };

  // Shape's commands that make new outlines: nodes take part as the shapes they are drawn as.

  const asShape = (node) => {
    const look = model().styles[node.style] ?? model().styles.default ?? {};
    return {
      kind: 'shape', shape: node.shape, geometry: node.geometry, mods: node.mods, x: node.x, y: node.y, w: node.w, h: node.h,
      rotation: node.rotation ?? 0, flipH: node.flipH, flipV: node.flipV, ...(node.shadow ? { shadow: true } : {}),
      fillLook: node.fillLook ?? (look.fill === 'none' ? { type: 'none' } : { type: 'solid', color: look.fill ?? '#ffffff' }),
      line: node.line ?? (look.stroke === 'none' ? { style: 'none' } : { color: look.stroke ?? '#333333', width: look.strokeWidth ?? 2 }),
      ...(node.layer ? { layer: node.layer } : {}), source: node.id,
    };
  };
  /** What is chosen, lowest first: drawing objects by their stacking, then nodes, which Graphs draws over them. */
  const stack = () => [...[...layer.chosen()].sort((a, b) => (a.z ?? 0) - (b.z ?? 0)), ...model().nodes.filter((n) => app.interaction.selection.has(n.id)).map(asShape)];
  /** Puts results in the place of what made them, and chooses them. */
  const replace = (used, made) => {
    const nodes = used.filter((u) => u.source).map((u) => u.source);
    if (nodes.length) model().deleteNodes(nodes);
    model().deleteObjects(used.filter((u) => !u.source).map((u) => u.id));
    const z = Math.min(...used.map((u) => u.z ?? Infinity));
    const created = made.map((m, i) => model().addObject({ ...m, ...(Number.isFinite(z) ? { z: z + i } : {}), layer: used[0].layer ?? 'layout' }));
    app.interaction.selection.clear();
    layer.selection = new Set(created.map((c) => c.id));
    return created;
  };
  const many = (need, run) => {
    const list = stack();
    if (list.length < need) { app.toast(need > 1 ? 'Choose two shapes or more first' : 'Choose a shape first'); return; }
    app.change(() => {
      const made = run(list);
      if (!made || (Array.isArray(made) && !made.length)) { app.toast('There is nothing to make of these'); return false; }
      replace(list, Array.isArray(made) ? made : [made]);
      return true;
    });
  };
  const shapes = {
    combine: () => many(2, (list) => combine(list)),
    split: () => many(1, (list) => { const parts = list.flatMap((o) => split(o) ?? []); return parts.length ? parts : null; }),
    merge: () => many(2, (list) => booleanOf(list, 'merge')),
    subtract: () => many(2, (list) => booleanOf(list, 'subtract')),
    intersect: () => many(2, (list) => booleanOf(list, 'intersect')),
    connect: () => many(2, (list) => connect(list)),
    breakApart: () => many(1, (list) => { const parts = list.flatMap((o) => breakApart(o) ?? []); return parts.length ? parts : null; }),
    /** Consolidate Text: the texts of the chosen shapes, in reading order, in one text box over all of them. */
    consolidate: () => {
      const nodes = nodesChosen().filter((n) => n.text);
      if (nodes.length < 2) { app.toast('Choose two text boxes or more first'); return; }
      app.change(() => {
        const order = [...nodes].sort((a, b) => (Math.abs(a.y - b.y) < Math.min(a.h, b.h) / 2 ? a.x - b.x : a.y - b.y));
        const x = Math.min(...nodes.map((n) => n.x)); const y = Math.min(...nodes.map((n) => n.y));
        const w = Math.max(...nodes.map((n) => n.x + n.w)) - x; const h = Math.max(...nodes.map((n) => n.y + n.h)) - y;
        model().deleteNodes(nodes.map((n) => n.id));
        if (!model().styles.text) model().styles.text = { fill: 'none', stroke: 'none', strokeWidth: 0 };
        const made = model().addNode({ x, y, w, h, text: order.map((n) => n.text).join('\n'), style: 'text' });
        if (order[0].textLook) made.textLook = { ...order[0].textLook };
        app.interaction.selection = new Set([made.id]);
      });
    },
    /** Cross-fading…: the steps between two shapes, grouped with them. */
    crossFade: async () => {
      const list = stack();
      if (list.length !== 2) { app.toast('Choose two shapes first'); return; }
      const html = `<label class="field"><span>Increments</span><input type="number" data-field="increments" min="1" max="256" value="16"></label>
        <label class="check"><input type="checkbox" data-field="attributes" checked> Cross-fade attributes</label>
        <label class="check"><input type="checkbox" data-field="orientation" checked> Same orientation</label>`;
      if (!(await showPanel('Cross-fading', html, 'OK'))) return;
      const f = readFields();
      many(2, (chosen) => crossFade(chosen[0], chosen[1], { increments: f.increments, attributes: f.attributes, orientation: f.orientation, makeId: host.makeId }));
    },
    /** Transformations: turned, flipped, slanted, set in perspective or on a circle, made see-through, or turned into a 3D rotation object. */
    transformations: async () => {
      const list = stack();
      if (!list.length) { app.toast('Choose a shape first'); return; }
      const num = (field, label, value, min, max) => `<label class="field"><span>${label}</span><input type="number" data-field="${field}" min="${min}" max="${max}" value="${value}"></label>`;
      const html = `<div class="form-grid">${num('rotate', 'Rotate (°)', Math.round(list[0].rotation ?? 0), -360, 360)}${num('slant', 'Slant (°)', 0, -80, 80)}
        ${num('distort', 'Distort, top narrower (%)', 0, -90, 90)}${num('bend', 'Set in Circle (%)', 0, -100, 100)}${num('transparency', 'Transparency (%)', list[0].fillLook?.transparency ?? 0, 0, 100)}</div>
        <label class="check"><input type="checkbox" data-field="flipH"> Flip horizontally</label><label class="check"><input type="checkbox" data-field="flipV"> Flip vertically</label>
        <label class="check"><input type="checkbox" data-field="lathe"> In 3D Rotation Object</label>`;
      if (!(await showPanel('Transformations', html, 'OK'))) return;
      const f = readFields();
      app.change(() => {
        const out = [];
        for (const item of list) {
          const node = item.source ? model().node(item.source) : null;
          const target = node ?? model().objects.find((o) => o.id === item.id);
          if (!target) continue;
          if (Number.isFinite(f.rotate)) target.rotation = ((f.rotate % 360) + 360) % 360;
          if (f.flipH) target.flipH = !target.flipH;
          if (f.flipV) target.flipV = !target.flipV;
          if (Number.isFinite(f.transparency) && f.transparency > 0) target.fillLook = { ...(target.fillLook ?? (node ? asShape(node).fillLook : { type: 'solid', color: '#729fcf' })), transparency: Math.min(100, f.transparency) };
          const look = node ? { ...asShape(node), fillLook: target.fillLook ?? asShape(node).fillLook } : target;
          if (f.slant || f.distort || f.bend) {
            const made = transformed(look, { slant: f.slant, distort: f.distort, bend: f.bend });
            if (made) out.push([item, made]);
          } else if (f.lathe && !node) convertTo3d(target, 'lathe');
        }
        for (const [item, made] of out) replace([item], [made]);
        return true;
      });
    },
    /** Format › Shadow: a shadow on what is chosen, or off when all have one. */
    shadow: () => {
      const items = [...nodesChosen(), ...layer.chosen()];
      if (!items.length) { app.toast('Choose a shape first'); return; }
      const on = !items.every((i) => i.shadow);
      app.change(() => { for (const i of items) { if (on) i.shadow = true; else delete i.shadow; } });
    },
    shadowOn: () => { const items = [...nodesChosen(), ...layer.chosen()]; return items.length > 0 && items.every((i) => i.shadow); },
  };

  /** Connector: how the chosen lines run, and whether bends placed by hand are kept. */
  const connectorDialog = async () => {
    const edges = [...app.interaction.selection].map((id) => model().edge(id)).filter(Boolean);
    if (!edges.length) { app.toast('Choose a connector first'); return; }
    const html = `<label class="field"><span>Type</span><select data-field="routing">${[['orthogonal', 'Standard Connector'], ['straight', 'Straight Connector'], ['curved', 'Curved Connector']].map(([v, l]) => option(v, l, edges[0].routing)).join('')}</select></label>
      <label class="check"><input type="checkbox" data-field="straighten"> Take away bends placed by hand</label>`;
    if (!(await showPanel('Connector', html, 'OK'))) return;
    const f = readFields();
    app.change(() => { model().setEdgeRouting(edges.map((e) => e.id), f.routing); if (f.straighten) for (const e of edges) e.waypoints = []; });
  };

  // Tools › ImageMap: areas of a picture, each an address shown and followed only through the panel that says where it goes.
  const imageMap = {
    chosen: () => (layer.selection.size === 1 ? model().objects.find((o) => layer.selection.has(o.id) && o.kind === 'image') ?? null : null),
    edit: async () => {
      const o = imageMap.chosen();
      if (!o) { app.toast('Choose a picture first'); return; }
      const map = await imageMapDialog({ w: o.w, h: o.h, resource: o.resource, imageMap: o.imageMap });
      if (!map) return;
      app.change(() => {
        const kept = cleanImageMap(map);
        if (kept.length) o.imageMap = kept; else delete o.imageMap;
      });
    },
    /** The area under a point of the drawing, the point taken back through the picture's turn. */
    at: (p) => {
      for (const o of [...model().objects].filter((x) => x.kind === 'image' && x.imageMap?.length).sort((a, b) => (b.z ?? 0) - (a.z ?? 0))) {
        const cx = o.x + o.w / 2; const cy = o.y + o.h / 2;
        const t = (-(o.rotation ?? 0) * Math.PI) / 180;
        const x = cx + (p.x - cx) * Math.cos(t) - (p.y - cy) * Math.sin(t) - o.x;
        const y = cy + (p.x - cx) * Math.sin(t) + (p.y - cy) * Math.cos(t) - o.y;
        if (x < 0 || y < 0 || x > o.w || y > o.h) continue;
        const area = areaAt(o.imageMap.filter((a) => a.active !== false), x, y);
        if (area) return { o, area };
      }
      return null;
    },
  };
  // Ctrl and a click on an area shows where it goes; the pointer over one names it.
  app.canvas.addEventListener('mousedown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return;
    const found = imageMap.at(app.renderer.toDiagram(event.clientX, event.clientY));
    if (!found) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    showLink(found.area.href, found.area.title ?? '', { toast: app.toast });
  }, true);
  app.canvas.addEventListener('mousemove', (event) => {
    const found = model().objects.some((o) => o.imageMap?.length) ? imageMap.at(app.renderer.toDiagram(event.clientX, event.clientY)) : null;
    const title = found ? `${found.area.title ? `${found.area.title}\n` : ''}${found.area.href}\nCtrl+click to follow` : '';
    if (app.canvas.getAttribute('title') !== title) { if (title) app.canvas.setAttribute('title', title); else app.canvas.removeAttribute('title'); }
  });

  /** Tools › Redact: shapes over what is to be hidden, grey and see-through until a redacted copy is exported. */
  // Named as LibreOffice names its redaction shapes, so a file keeps them as such both ways.
  const REDACTION = { redaction: true, fillLook: { type: 'solid', color: '#000000', transparency: 50 }, line: { style: 'none' } };
  const redact = {
    rectangle: () => commands.act.tool({ kind: 'shape', type: 'rectangle', with: { ...REDACTION, name: 'RectangleRedactionShape' } }),
    freeform: () => commands.act.tool({ kind: 'freeform', filled: true, with: { ...REDACTION, name: 'FreeformRedactionShape' } }),
    count: () => model().pages.reduce((n, p) => n + (p.objects ?? []).filter((o) => o.redaction).length, 0),
  };

  /** Tools › Media Player: the sound or film chosen, what it is and where it is kept; GRT plays none. */
  const mediaPlayer = async () => {
    const o = [...layer.selection].map((id) => model().objects.find((x) => x.id === id)).find((x) => x?.kind === 'media');
    if (!o) {
      const choice = await showChoice('Media Player', '<p>Choose a sound or a film in the drawing to see it here. GRT keeps sounds and films in the drawing and never plays them.</p>', [{ id: 'close', label: 'Close' }, { id: 'insert', label: 'Insert Audio or Video…', primary: true }]);
      if (choice === 'insert') await insert.media();
      return;
    }
    const m = o.media ?? {};
    const d = fromDataUrl(m.resource);
    const rows = [['Name', m.name || 'Untitled'], ['Kind', m.mime ?? 'unknown'], ['Kept', d ? `in the drawing, ${Math.round(d.bytes.length / 1024)} KB` : m.link ? `as a link to ${m.link}, never followed` : 'nothing']];
    const choice = await showChoice('Media Player', `<dl class="media-facts">${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>
      <label class="check"><input type="checkbox" data-field="loop"${m.loop ? ' checked' : ''}> Repeat</label>
      <label class="check"><input type="checkbox" data-field="mute"${m.mute ? ' checked' : ''}> Mute</label>
      <label class="field"><span>Volume (dB)</span><input type="number" data-field="volume" min="-100" max="20" value="${m.volume ?? 0}"></label>
      <p class="hint">GRT does not play sounds or films; it keeps these settings for a player that does, and Save… writes the file out.</p>`,
    [{ id: 'close', label: 'Close' }, ...(d ? [{ id: 'save', label: 'Save…' }] : []), { id: 'apply', label: 'Apply', primary: true }]);
    if (choice === 'save') { await insert.saveMedia(); return; }
    if (choice !== 'apply') return;
    const f = readFields();
    app.change(() => { o.media = cleanMedia({ ...o.media, loop: Boolean(f.loop), mute: Boolean(f.mute), volume: f.volume }); });
  };

  // Pages

  const MM = 96 / 25.4;
  const mm = (v) => Math.round((v / MM) * 100) / 100;
  const unchoose = () => { app.interaction.selection.clear(); layer.select([]); };
  const pages = {
    // In View › Master the Page menu works on the masters, as Draw's does.
    add: () => (model().masterView ? pages.newMaster() : app.change(() => { model().addPage(); layer.select([]); })),
    duplicate: () => {
      if (model().masterView) { app.toast('Duplicate Page copies a page; View › Normal shows the pages'); return; }
      app.change(() => { model().duplicatePage(); });
    },
    remove: async () => {
      if (model().masterView) { pages.deleteMaster(); return; }
      if (model().pages.length <= 1) { app.toast('A drawing keeps at least one page'); return; }
      const choice = await showChoice('Delete Page', `<p>Delete “${escapeHtml(model().page.name)}” and everything on it?</p>`, [{ id: 'cancel', label: 'Cancel' }, { id: 'delete', label: 'Delete', primary: true }]);
      if (choice === 'delete') app.change(() => model().deletePage());
    },
    rename: async () => {
      const master = model().masterView;
      if (!(await showPanel(master ? 'Rename Master' : 'Rename Page', `<label class="field"><span>Name</span><input type="text" data-field="name" maxlength="200" value="${escapeHtml(model().page.name)}"></label>`, 'OK'))) return;
      const name = readFields().name;
      if (master) {
        const before = model().snapshot();
        if (!model().renameMaster(master, name)) { app.toast('Another master has that name'); return; }
        app.commit(before);
        return;
      }
      app.change(() => model().renamePage(name));
    },
    move: (to) => {
      if (model().masterView) { app.toast('Masters keep no order; View › Normal moves the pages'); return; }
      app.change(() => model().movePage(to));
    },
    go: (index) => {
      if (model().masterView) model().masterView = null;
      model().goToPage(index); unchoose(); app.fitPage();
    },
    step: (by) => pages.go(Math.max(0, Math.min(model().pages.length - 1, model().current + by))),
    /** Navigate › Go to Page…: a page by its number or its name. */
    goTo: async () => {
      const m = model();
      const html = `<label class="field"><span>Page</span><input type="text" data-field="page" maxlength="200" value="${m.current + 1}" aria-label="Page number or name"></label>
        <p class="hint">A number from 1 to ${m.pages.length}, or a page's name.</p>`;
      if (!(await showPanel('Go to Page', html, 'Go'))) return;
      const typed = String(readFields().page ?? '').trim();
      const n = /^\d+$/.test(typed) ? Number(typed) - 1 : m.pages.findIndex((p) => p.name.toLowerCase() === typed.toLowerCase());
      if (!(n >= 0 && n < m.pages.length)) { app.toast(`There is no page “${typed}”`); return; }
      pages.go(n);
    },
    /** Insert Page from File…: the pages of another drawing, chosen, after the current one. */
    insertFromFile: async () => {
      const picked = await app.pickDrawing?.();
      if (!picked?.document) return;
      const list = Array.isArray(picked.document.pages) && picked.document.pages.length ? picked.document.pages : [{ name: 'Page 1' }];
      const html = `<p>The pages of ${escapeHtml(picked.name)} to put after “${escapeHtml(model().pages[model().current].name)}”:</p>
        ${list.slice(0, 1000).map((p, i) => `<label class="check"><input type="checkbox" data-field="page${i}" checked> ${escapeHtml(p.name ?? `Page ${i + 1}`)}</label>`).join('')}`;
      if (!(await showPanel('Insert Page from File', html, 'Insert'))) return;
      const f = readFields();
      const only = list.map((_, i) => i).filter((i) => f[`page${i}`]);
      if (!only.length) return;
      if (model().masterView) model().masterView = null;
      app.change(() => { model().insertPages(picked.document, only); unchoose(); });
      app.toast(`${only.length} page(s) inserted from ${picked.name}`);
    },
    /** Set Background Image…: a picture stretched over the page, as Draw sets it. */
    setBackground: async () => {
      const picked = await app.pickImage();
      if (!picked) return;
      const resource = dataUrl(stripMetadata(picked.bytes), picked.type);
      let all = false;
      if (!model().masterView && model().pages.length > 1) {
        const choice = await showChoice('Page Settings', '<p>Set the background for every page?</p>', [{ id: 'one', label: 'No' }, { id: 'all', label: 'Yes', primary: true }]);
        if (!choice) return;
        all = choice === 'all';
      }
      app.change(() => model().setBackground({ type: 'image', resource }, all));
    },
    /** Save Background Image…: the picture the page shows behind its drawing. */
    saveBackground: async () => {
      const m = model();
      const background = m.masterView ? m.page.background : m.backgroundOf();
      const d = background?.type === 'image' ? fromDataUrl(background.resource) : null;
      if (!d) { app.toast('This page has no background picture'); return; }
      await app.saveBytes(d.bytes, `Background.${{ 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' }[d.type] ?? d.type.split('/')[1] ?? 'png'}`);
    },
    /** Page Properties…: the paper and its margins for every page, and the current page's background. */
    properties: async () => {
      const m = model();
      const frame = m.pageFrame();
      const paper = frame.fixed ? paperOf(frame) : { name: 'fit', landscape: frame.w > frame.h };
      const background = m.masterView ? m.page.background : m.backgroundOf();
      const field = (name, label, value) => `<label class="field"><span>${label}</span><input type="number" data-field="${name}" min="0" max="8000" step="0.1" value="${mm(value)}"></label>`;
      const formats = [['fit', 'Fit to the drawing'], ...Object.keys(PAPER).map((k) => [k, k]), ['Custom', 'User']];
      const shown = showPanel('Page Properties', tabs([
        { label: 'Page', html: `<label class="field"><span>Format</span><select data-field="paper">${formats.map(([v, l]) => option(v, l, paper.name)).join('')}</select></label>
          ${field('width', 'Width (mm)', frame.w)}${field('height', 'Height (mm)', frame.h)}
          <label class="field"><span>Orientation</span><select data-field="orientation">${option('portrait', 'Portrait', paper.landscape ? '' : 'portrait')}${option('landscape', 'Landscape', paper.landscape ? 'landscape' : '')}</select></label>
          ${field('left', 'Left margin (mm)', frame.margins.l)}${field('right', 'Right margin (mm)', frame.margins.r)}${field('top', 'Top margin (mm)', frame.margins.t)}${field('bottom', 'Bottom margin (mm)', frame.margins.b)}
          <p class="hint">Fit to the drawing makes the page as large as what is drawn on every page.</p>` },
        { label: 'Background', html: `<label class="field"><span>Fill</span><select data-field="fill">${option('none', 'None', background?.type ?? 'none')}${option('solid', 'Color', background?.type)}${option('image', 'Image', background?.type)}</select></label>
          <label class="field"><span>Color</span><input type="color" data-field="color" value="${background?.type === 'solid' ? background.color : '#ffffff'}"></label>
          ${m.masterView ? '' : '<label class="check"><input type="checkbox" data-field="all"> For all pages</label>'}
          <p class="hint">Page › Set Background Image… chooses the picture.</p>` },
      ]), 'OK');
      wireTabs();
      if (!(await shown)) return;
      const f = readFields();
      const number = (v) => Math.max(0, Number(v) || 0) * MM;
      let format = null;
      if (f.paper !== 'fit') {
        let [w, h] = PAPER[f.paper] ? PAPER[f.paper].map((v) => v * MM) : [number(f.width), number(f.height)];
        if ((f.orientation === 'landscape') !== (w > h)) [w, h] = [h, w];
        format = { w, h, margins: { l: number(f.left), r: number(f.right), t: number(f.top), b: number(f.bottom) } };
      }
      if (format && !(format.w >= 10 && format.h >= 10)) { app.toast('A page is 3 mm across at least'); return; }
      const fill = f.fill === 'solid' ? { type: 'solid', color: f.color } : f.fill === 'image' ? (background?.type === 'image' ? background : null) : null;
      if (f.fill === 'image' && !fill) app.toast('Page › Set Background Image… chooses the picture');
      app.change(() => {
        model().setPageFormat(format);
        if (f.fill !== 'image' || fill) model().setBackground(fill, Boolean(f.all));
      });
    },
    /** View › Master and View › Normal: editing what every page with that master shows, or the pages. */
    masterView: (on) => {
      const m = model();
      m.masterView = on ? (typeof on === 'string' ? on : m.masterOf().name) : null;
      unchoose();
      app.draw();
    },
    inMaster: () => Boolean(model().masterView),
    /** New Master: a master of its own, shown to be drawn on. */
    newMaster: () => {
      let made = null;
      app.change(() => { made = model().addMaster(); });
      if (made) pages.masterView(made.name);
    },
    /** Delete Master: one no page uses; the last one stays, as in Draw. */
    deleteMaster: async () => {
      const m = model();
      const unused = m.masters.filter((x) => !m.pages.some((p) => m.masterOf(p) === x));
      if (m.masters.length <= 1 || !unused.length) { app.toast('Every master is used by a page; a master in use stays'); return; }
      let name = m.masterView;
      if (!name || !unused.some((x) => x.name === name)) {
        if (name) { app.toast('A page uses this master, so it stays'); return; }
        const html = `<label class="field"><span>Master</span><select data-field="master">${unused.map((x) => option(x.name, x.name, unused[0].name)).join('')}</select></label>`;
        if (!(await showPanel('Delete Master', html, 'Delete'))) return;
        name = readFields().master;
      }
      app.change(() => { model().deleteMaster(name); unchoose(); });
    },
    /** Change Master Page…: the master the current page, or every page, shows. */
    changeMaster: async () => {
      const m = model();
      const html = `<label class="field"><span>Master</span><select data-field="master">${m.masters.map((x) => option(x.name, x.name, m.masterOf().name)).join('')}</select></label>
        <label class="check"><input type="checkbox" data-field="all"> For all pages</label>`;
      if (!(await showPanel('Available Master Pages', html, 'OK'))) return;
      const f = readFields();
      app.change(() => model().useMaster(f.master, Boolean(f.all)));
    },
  };

  /** The pages pane: each page a button with a small drawing of its shapes, the current one marked. */
  function renderPages(pane) {
    const m = model();
    // In View › Master the pane lists the masters.
    const list = m.masterView ? m.masters : m.pages;
    const at = m.masterView ? m.masters.findIndex((x) => x.name === m.masterView) : m.current;
    pane.replaceChildren(...list.map((page, i) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `page-item${i === at ? ' current' : ''}`;
      item.setAttribute('aria-current', i === at ? 'page' : 'false');
      item.title = page.name;
      const things = [...page.nodes, ...page.objects];
      const xs = things.flatMap((t) => [t.x, t.x + t.w]);
      const ys = things.flatMap((t) => [t.y, t.y + t.h]);
      const box = things.length ? [Math.min(...xs) - 10, Math.min(...ys) - 10, Math.max(...xs) - Math.min(...xs) + 20, Math.max(...ys) - Math.min(...ys) + 20] : [0, 0, 100, 60];
      item.innerHTML = `<span class="page-thumb"><svg viewBox="${box.join(' ')}" preserveAspectRatio="xMidYMid meet">${things.map((t) => `<rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="3" fill="#e8f0fe" stroke="#1f6feb" stroke-width="${Math.max(box[2], box[3]) / 80}"/>`).join('')}</svg></span><span>${escapeHtml(page.name)}</span>`;
      item.onclick = () => (m.masterView ? pages.masterView(page.name) : pages.go(i));
      return item;
    }));
  }

  /** The layer's handles over the canvas, in the drawing's coordinates as the view shows them. */
  function renderOverlay(holder) {
    const { x, y, scale } = app.renderer.view;
    holder.style.transform = `scale(${scale}) translate(${-x}px, ${-y}px)`;
    holder.style.setProperty('--unscale', String(1 / scale));
    holder.replaceChildren(...layer.overlay());
  }

  /** Arrange for nodes: their order on the page is their stacking, last on top; drawing objects arrange among themselves. */
  const arrange = (how) => {
    const nodes = nodesChosen();
    if (nodes.length) {
      app.change(() => {
        const list = model().nodes;
        const chosen = new Set(nodes.map((n) => n.id));
        const rest = list.filter((n) => !chosen.has(n.id));
        if (how === 'front') model().nodes = [...rest, ...nodes];
        else if (how === 'back') model().nodes = [...nodes, ...rest];
        else {
          const step = how === 'forward' ? 1 : -1;
          const order = [...list];
          const at = order.map((n, i) => (chosen.has(n.id) ? i : -1)).filter((i) => i >= 0);
          for (const i of step > 0 ? at.reverse() : at) { const j = i + step; if (j >= 0 && j < order.length && !chosen.has(order[j].id)) [order[i], order[j]] = [order[j], order[i]]; }
          model().nodes = order;
        }
      });
    }
    if (layer.selection.size) commands.act.arrange(how);
  };

  return { layer, commands, text, styles, insert, tables, forms, layers, shapes, imageMap, mediaPlayer, redact, connectorDialog, pages, renderPages, renderOverlay, hitTarget, arrange };
}
