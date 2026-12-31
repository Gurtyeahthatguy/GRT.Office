/** The graph, independent of how it is drawn. */

import { withMembers } from './containers.js';
import { makeId } from './ids.js';
import { cleanComments, newComment, COMMENT_LIMITS } from './core/comments.js';
import { presetDefinition } from './core/draw/geometry.js';
import { cleanDrawing } from './core/draw/objects.js';
import { pasteOffset } from './core/draw/object-clipboard.js';
import { cleanImageMap } from './core/draw/image-map.js';
import { normaliseTable } from './core/draw/tables.js';
import { cleanControl } from './core/draw/controls.js';
import { cleanMedia } from './core/draw/media.js';
import { cleanVersions } from './core/formats/odf-versions.js';
import { toBase64 } from './core/formats/odf.js';

export const FORMAT_VERSION = 1;
export const PORTS = ['auto', 'top', 'right', 'bottom', 'left'];
export const ROUTINGS = ['orthogonal', 'straight', 'curved'];
/** The shape palette of the toolbar; every shape of LibreOffice's menus can be a node's too. */
export const SHAPES = [
  'rectangle', 'round-rectangle', 'ellipse', 'diamond', 'parallelogram', 'hexagon', 'isosceles-triangle',
];

/** Graphs' first shape names, read from older files as LibreOffice's. */
const LEGACY = { rect: 'rectangle', rounded: 'round-rectangle', triangle: 'isosceles-triangle' };

/** A node's shape as LibreOffice names it; anything unknown is a rectangle. */
export const nodeShape = (name) => LEGACY[name] ?? (presetDefinition(name) ? name : 'rectangle');

/** The text looks a node or text box can carry, as Format, Text sets them on the whole of its text. */
export const TEXT_MARKS = ['bold', 'italic', 'underline', 'double', 'strike', 'overline', 'sup', 'sub', 'shadow', 'outline', 'smallcaps'];

/** A node's text look, cleaned: marks, size, colour, font, alignment, spacing, list. */
export function cleanTextLook(look) {
  if (!look || typeof look !== 'object') return undefined;
  const out = {};
  for (const mark of TEXT_MARKS) if (look[mark]) out[mark] = true;
  if (Number.isFinite(look.size) && look.size >= 4 && look.size <= 400) out.size = look.size;
  if (typeof look.color === 'string' && /^#[0-9a-f]{6}$/i.test(look.color)) out.color = look.color.toLowerCase();
  if (typeof look.font === 'string' && look.font.length <= 100) out.font = look.font;
  if (['left', 'center', 'right', 'justify'].includes(look.align)) out.align = look.align;
  if (['top', 'middle', 'bottom'].includes(look.valign)) out.valign = look.valign;
  if (Number.isFinite(look.lineSpacing) && look.lineSpacing >= 0.5 && look.lineSpacing <= 5) out.lineSpacing = look.lineSpacing;
  if (Number.isFinite(look.paraSpacing) && look.paraSpacing >= 0 && look.paraSpacing <= 200) out.paraSpacing = look.paraSpacing;
  if (Number.isFinite(look.indent) && look.indent >= 0 && look.indent <= 500) out.indent = look.indent;
  if (['bullet', 'number'].includes(look.list)) out.list = look.list;
  if (look.hyphenate === true) out.hyphenate = true;
  return Object.keys(out).length ? out : undefined;
}

const MM = 96 / 25.4;
/** The room the page leaves round a drawing that sets no page size, as the drawing is saved. */
export const AUTO_MARGIN = 20;

/** The paper sizes Page Properties offers, portrait, in millimetres. */
export const PAPER = {
  A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [250, 353], B5: [176, 250], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8],
};

/** A page format as kept, its size and margins in pixels, or null for a page that fits the drawing. */
export function cleanPageFormat(p) {
  if (!p || typeof p !== 'object') return null;
  const w = Number(p.w);
  const h = Number(p.h);
  if (!(w >= 10 && w <= 30000 && h >= 10 && h <= 30000)) return null;
  const side = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(Number(v), Math.min(w, h) / 2)) : 0);
  const m = p.margins ?? {};
  return { w, h, margins: { l: side(m.l), t: side(m.t), r: side(m.r), b: side(m.b) } };
}

/** The paper a size is, by name and turn, or Custom. */
export function paperOf(format) {
  if (!format) return { name: 'Custom', landscape: false };
  const landscape = format.w > format.h;
  const [a, b] = landscape ? [format.h, format.w] : [format.w, format.h];
  const name = Object.entries(PAPER).find(([, [pw, ph]]) => Math.abs(pw * MM - a) < 2 && Math.abs(ph * MM - b) < 2)?.[0] ?? 'Custom';
  return { name, landscape };
}

/** Draw's own layers, which every drawing has: what is drawn, form controls and dimension lines, by their names in the file. */
export const DRAW_LAYERS = [['layout', 'Layout'], ['controls', 'Controls'], ['measurelines', 'Dimension Lines']];
/** Layers Draw keeps for its masters and backgrounds, written back but never offered. */
export const HIDDEN_LAYERS = ['background', 'backgroundobjects'];

/** A drawing's layers as kept: Draw's own first, then the drawing's, each shown, printed and locked or not. */
export function cleanLayers(list) {
  const out = [];
  const seen = new Set();
  const clip = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').slice(0, n) : '');
  for (const l of [...DRAW_LAYERS.map(([name]) => ({ name })), ...(Array.isArray(list) ? list.slice(0, 100) : [])]) {
    const name = clip(l?.name, 100).trim();
    if (!name || HIDDEN_LAYERS.includes(name)) continue;
    const layer = { name, ...(clip(l.title, 200) ? { title: clip(l.title, 200) } : {}), ...(clip(l.description, 2000) ? { description: clip(l.description, 2000) } : {}) };
    if (l.hidden) layer.hidden = true;
    if (l.noPrint) layer.noPrint = true;
    if (l.locked) layer.locked = true;
    if (seen.has(name)) { Object.assign(out.find((x) => x.name === name), layer); continue; }
    seen.add(name);
    out.push(layer);
  }
  return out;
}

/** A drawing object as kept: its place and look, and what its kind holds made safe. */
export function cleanObject(o) {
  const out = { ...o, ...cleanDrawing(o) };
  if (o.kind === 'table') normaliseTable(out);
  if (o.kind === 'control') out.control = cleanControl(o.control);
  if (o.kind === 'media') out.media = cleanMedia(o.media);
  if (o.kind === 'image' && o.imageMap) { const map = cleanImageMap(o.imageMap); if (map.length) out.imageMap = map; else delete out.imageMap; }
  if (typeof o.layer !== 'string' || !o.layer || o.layer === 'layout') delete out.layer;
  // Tools › Redact's shapes, by the names LibreOffice gives them.
  if (o.redaction === true || /^(Rectangle|Freeform)RedactionShape$/.test(o.name ?? '')) out.redaction = true; else delete out.redaction;
  return out;
}

/** A page or a master with ids of its own, its connectors joined to the same shapes as before. */
function freshIds(sheet, prefix = 'p') {
  const ids = new Map();
  sheet.id = makeId(prefix);
  for (const node of sheet.nodes) { const id = makeId('n'); ids.set(node.id, id); node.id = id; }
  for (const node of sheet.nodes) if (Array.isArray(node.members)) node.members = node.members.map((id) => ids.get(id)).filter(Boolean);
  for (const edge of sheet.edges) { edge.id = makeId('e'); edge.from = ids.get(edge.from) ?? edge.from; edge.to = ids.get(edge.to) ?? edge.to; }
  for (const object of sheet.objects) { const id = makeId('o'); ids.set(object.id, id); object.id = id; }
  for (const object of sheet.objects) for (const end of ['from', 'to']) if (object[end]?.id && ids.has(object[end].id)) object[end] = { ...object[end], id: ids.get(object[end].id) };
  return sheet;
}

/** What a page or a master holds, its lists made lists and its background made safe. */
function cleanSheet(p) {
  const background = cleanBackground(p?.background);
  return {
    nodes: Array.isArray(p?.nodes) ? p.nodes : [],
    edges: Array.isArray(p?.edges) ? p.edges : [],
    objects: (Array.isArray(p?.objects) ? p.objects : []).map((o) => ({ ...cleanObject(o), id: typeof o.id === 'string' ? o.id : makeId('o') })),
    comments: cleanComments(p?.comments),
    ...(background ? { background } : {}),
    ...(Array.isArray(p?.forms) ? { forms: p.forms.slice(0, 100).filter((f) => f && typeof f.name === 'string') } : {}),
  };
}

/** The options of View a drawing keeps for itself, as Draw keeps them in its settings.xml. */
export const DOCUMENT_VIEW = ['showGrid', 'gridFront', 'snapGuides', 'snapBorders', 'snapPoints', 'snapMargins', 'rulers'];

/** Snap guides as kept: a hundred at most, each across or down at a place. */
export function cleanGuides(list) {
  return (Array.isArray(list) ? list : []).filter((g) => g && Number.isFinite(Number(g.at)) && Math.abs(Number(g.at)) < 1e6)
    .slice(0, 100).map((g) => ({ vertical: Boolean(g.vertical), at: Number(g.at) }));
}

/** A page of the drawing: its nodes, edges, drawing objects and comments. */
const newPage = (name, n) => ({ id: makeId('p'), name: name || `Page ${n}`, nodes: [], edges: [], objects: [], comments: [] });
const newMaster = (name) => ({ id: makeId('m'), name, nodes: [], edges: [], objects: [], comments: [] });

const PICTURE_URL = /^data:image\/(png|jpeg|gif|webp|svg\+xml|bmp|x-emf|x-wmf|x-emz|x-wmz);base64,[A-Za-z0-9+/]*={0,2}$/;
/** A page's background as kept: a colour, or a picture stretched over the page; anything else none. */
export function cleanBackground(b) {
  if (b?.type === 'solid' && /^#[0-9a-f]{6}$/i.test(b.color ?? '')) return { type: 'solid', color: b.color.toLowerCase() };
  if (b?.type === 'image' && typeof b.resource === 'string' && b.resource.length < 28 * 1024 * 1024 && PICTURE_URL.test(b.resource)) return { type: 'image', resource: b.resource };
  return null;
}

const DEFAULT_STYLES = {
  default: { fill: '#ffffff', stroke: '#333333', strokeWidth: 2 },
  accent: { fill: '#e8f0fe', stroke: '#1f6feb', strokeWidth: 2 },
  warn: { fill: '#fff4e5', stroke: '#b26a00', strokeWidth: 2 },
};

export class GraphModel {
  constructor(document = null) {
    this.pages = [newPage('', 1)];
    this.current = 0;
    // Master pages: what each page shows under its own drawing, as Draw's masters; Default is always there.
    this.masters = [newMaster('Default')];
    // View › Master: the master being edited, or null for the pages.
    this.masterView = null;
    this.versions = [];
    this.styles = structuredClone(DEFAULT_STYLES);
    this.meta = { gridSize: 10, snapToGrid: true };
    this.layers = cleanLayers([]);
    // The layer new nodes and objects go on, as Draw's layer tabs choose it.
    this.currentLayer = 'layout';
    // Kept with the drawing, but outside what Undo takes back, as View's options are.
    this.view = {};
    this.path = null;
    this.dirty = false;

    if (document) this.load(document);
  }

  // Pages: what the program shows is the current page; nodes, edges, objects and comments are that page's.

  get page() {
    if (this.masterView) { const master = this.masters.find((m) => m.name === this.masterView); if (master) return master; }
    return this.pages[this.current] ?? this.pages[0];
  }

  // Master pages

  /** The master a page uses: its own by name, or the first. */
  masterOf(page = this.pages[this.current]) { return this.masters.find((m) => m.name === page?.master) ?? this.masters[0]; }

  /** New Master: a master of its own name, which View › Master then edits. */
  addMaster() {
    const taken = new Set(this.masters.map((m) => m.name));
    let n = 1;
    while (taken.has(`Default ${n}`)) n += 1;
    const master = newMaster(`Default ${n}`);
    this.masters.push(master);
    this.dirty = true;
    return master;
  }

  /** Delete Master: never the last one, nor one a page uses, as in Draw. */
  deleteMaster(name) {
    if (this.masters.length <= 1 || this.pages.some((p) => this.masterOf(p).name === name)) return false;
    this.masters = this.masters.filter((m) => m.name !== name);
    if (this.masterView === name) this.masterView = this.masters[0].name;
    this.dirty = true;
    return true;
  }

  renameMaster(from, to) {
    const name = String(to ?? '').trim().slice(0, 200);
    const master = this.masters.find((m) => m.name === from);
    if (!master || !name || this.masters.some((m) => m.name === name && m !== master)) return false;
    for (const page of this.pages) if (page.master === from) page.master = name;
    master.name = name;
    if (this.masterView === from) this.masterView = name;
    this.dirty = true;
    return true;
  }

  /** Change Master Page: the master the current page, or every page, uses. */
  useMaster(name, all = false) {
    if (!this.masters.some((m) => m.name === name)) return false;
    for (const page of all ? this.pages : [this.pages[this.current]]) {
      if (name === this.masters[0].name) delete page.master; else page.master = name;
    }
    this.dirty = true;
    return true;
  }

  /** The background a page shows: its own, or its master's. */
  backgroundOf(page = this.pages[this.current]) { return page?.background ?? this.masterOf(page)?.background ?? null; }

  get nodes() { return this.page.nodes; }

  set nodes(list) { this.page.nodes = list; }

  get edges() { return this.page.edges; }

  set edges(list) { this.page.edges = list; }

  get objects() { return this.page.objects; }

  set objects(list) { this.page.objects = list; }

  /** Page, New Page: after the current one, which it becomes. */
  addPage(name = '') {
    this.pages.splice(this.current + 1, 0, newPage(name, this.pages.length + 1));
    this.current += 1;
    this.dirty = true;
    return this.page;
  }

  /** Page, Duplicate Page: a copy with new ids after the current one. */
  duplicatePage() {
    const page = this.pages[this.current];
    const copy = freshIds(structuredClone(page));
    copy.name = `${page.name} (copy)`;
    this.pages.splice(this.current + 1, 0, copy);
    this.current += 1;
    this.dirty = true;
    return copy;
  }

  /** Page, Delete Page: never the last one. */
  deletePage() {
    if (this.pages.length <= 1) return false;
    this.pages.splice(this.current, 1);
    this.current = Math.min(this.current, this.pages.length - 1);
    this.dirty = true;
    return true;
  }

  renamePage(name) {
    const clean = String(name ?? '').trim().slice(0, 200);
    if (!clean) return;
    this.pages[this.current].name = clean;
    this.dirty = true;
  }

  /** Moves the current page by a step, or to the start or the end. */
  movePage(to) {
    const from = this.current;
    const target = to === 'first' ? 0 : to === 'last' ? this.pages.length - 1 : Math.max(0, Math.min(this.pages.length - 1, from + to));
    if (target === from) return;
    const [page] = this.pages.splice(from, 1);
    this.pages.splice(target, 0, page);
    this.current = target;
    this.dirty = true;
  }

  goToPage(index) {
    if (index >= 0 && index < this.pages.length) this.current = index;
  }

  /**
   * Insert Page from File: another drawing's pages after the current one, each with ids of its own;
   * the masters, layers and styles they use come along where this drawing has none of that name.
   */
  insertPages(document, only = null) {
    const other = new GraphModel(document);
    const chosen = other.pages.filter((_, i) => !only || only.includes(i)).slice(0, Math.max(0, 1000 - this.pages.length));
    if (!chosen.length) return 0;
    this.adoptStyles(other.styles, [...chosen, ...other.masters]);
    for (const l of other.layers) if (!this.layers.some((x) => x.name === l.name) && this.layers.length < 100) this.layers.push(l);
    for (const page of chosen) {
      const master = other.masterOf(page);
      if (!this.masters.some((m) => m.name === master.name) && this.masters.length < 100) this.masters.push(freshIds(structuredClone(master), 'm'));
      if (master.name === this.masters[0].name) delete page.master; else page.master = master.name;
    }
    this.pages.splice(this.current + 1, 0, ...chosen.map((p) => freshIds(p)));
    this.current += 1;
    this.dirty = true;
    return chosen.length;
  }

  /** Another drawing's styles taken in: one of a name already here and of another look gets a name of its own, and its nodes with it. */
  adoptStyles(styles, sheets) {
    const same = (a, b) => ['fill', 'stroke', 'strokeWidth'].every((k) => a?.[k] === b?.[k]);
    const names = new Map();
    for (const [name, look] of Object.entries(styles)) {
      let to = name;
      for (let n = 2; this.styles[to] && !same(this.styles[to], look); n += 1) to = `${name} ${n}`;
      this.styles[to] ??= look;
      names.set(name, to);
    }
    for (const sheet of sheets) for (const node of sheet.nodes) node.style = names.get(node.style) ?? node.style;
  }

  /** What Copy takes: the nodes and objects chosen, the edges chosen or between two of the nodes, and the styles they use. */
  copyOf(nodeIds, objectIds) {
    const taken = new Set([...nodeIds].flatMap((id) => (this.node(id)?.collapsed ? withMembers(this, [id]) : [id])));
    const nodes = this.nodes.filter((n) => taken.has(n.id));
    const kept = new Set(nodes.map((n) => n.id));
    return structuredClone({
      nodes,
      edges: this.edges.filter((e) => kept.has(e.from) && kept.has(e.to)),
      objects: this.objects.filter((o) => objectIds.has(o.id)),
      styles: Object.fromEntries(Object.entries(this.styles).filter(([name]) => nodes.some((n) => n.style === name))),
    });
  }

  /** Paste: what a copy took, made safe as a file's is, with ids of its own, on the current layer and clear of what it was copied from. */
  paste(copied) {
    const other = new GraphModel({ pages: [{ nodes: copied?.nodes, edges: copied?.edges, objects: copied?.objects }], ...(copied?.styles && typeof copied.styles === 'object' ? { styles: copied.styles } : {}) });
    const sheet = other.pages[0];
    const inside = new Set([...sheet.nodes, ...sheet.objects].map((x) => x.id));
    for (const o of sheet.objects) for (const end of ['from', 'to']) if (o[end]?.id && !inside.has(o[end].id)) o[end] = null;
    freshIds(sheet);
    const by = pasteOffset([...sheet.nodes, ...sheet.objects], [...this.nodes, ...this.objects]);
    for (const x of [...sheet.nodes, ...sheet.objects]) {
      x.x += by;
      x.y += by;
      if (this.currentLayer === 'layout') delete x.layer; else x.layer = this.currentLayer;
    }
    for (const edge of sheet.edges) for (const point of edge.waypoints ?? []) { point.x += by; point.y += by; }
    this.adoptStyles(other.styles, [sheet]);
    const top = this.objects.reduce((z, o) => Math.max(z, o.z ?? 0), 0);
    sheet.objects.sort((a, b) => (a.z ?? 0) - (b.z ?? 0)).forEach((o, i) => { o.z = top + 1 + i; });
    this.nodes.push(...sheet.nodes);
    this.edges.push(...sheet.edges);
    this.objects.push(...sheet.objects);
    this.dirty = true;
    return { nodes: sheet.nodes.filter((n) => !n.hidden).map((n) => n.id), objects: sheet.objects.map((o) => o.id) };
  }

  /** Set Background Image and Page Properties' Background: the current page's, or every page's through its master. */
  setBackground(background, all = false) {
    const clean = cleanBackground(background);
    if (this.masterView) {
      const master = this.page;
      if (clean) master.background = clean; else delete master.background;
    } else if (all) {
      for (const page of this.pages) delete page.background;
      for (const master of this.masters) { if (clean) master.background = clean; else delete master.background; }
    } else {
      const page = this.pages[this.current];
      if (clean) page.background = clean; else delete page.background;
    }
    this.dirty = true;
  }

  /** Page Properties' Page: a size and margins in pixels, or null for a page that fits the drawing. */
  setPageFormat(format) {
    const clean = cleanPageFormat(format);
    if (clean) this.meta.page = clean; else delete this.meta.page;
    this.dirty = true;
  }

  /**
   * The page as it is drawn and saved: the size Page Properties gives it, or one round every page's drawing,
   * as the saved file's page holds them.
   */
  pageFrame() {
    const format = cleanPageFormat(this.meta.page);
    if (format) return { x: 0, y: 0, w: format.w, h: format.h, margins: format.margins, fixed: true };
    const all = [...this.pages, ...this.masters].flatMap((p) => [...p.nodes, ...(p.objects ?? [])]).filter((n) => [n.x, n.y, n.w, n.h].every(Number.isFinite));
    const x = Math.min(0, ...all.map((n) => n.x - AUTO_MARGIN));
    const y = Math.min(0, ...all.map((n) => n.y - AUTO_MARGIN));
    return {
      x, y, w: Math.max(200, ...all.map((n) => n.x + n.w - x + AUTO_MARGIN)), h: Math.max(200, ...all.map((n) => n.y + n.h - y + AUTO_MARGIN)),
      margins: { l: 0, t: 0, r: 0, b: 0 }, fixed: false,
    };
  }

  // Layers: every page has the same ones, as in Draw.

  layer(name) { return this.layers.find((l) => l.name === (name || 'layout')) ?? null; }

  /** Whether a node or an object shows: its layer is not hidden. */
  shows(item) { return !this.layer(item?.layer)?.hidden; }

  /** Whether a node or an object prints: its layer is printable, shown on screen or not, as Draw prints it. */
  prints(item) { return !this.layer(item?.layer)?.noPrint; }

  /**
   * A copy of the drawing as it is shown, or printed: each page over its master and background, what is on layers that do not show,
   * or print, left out, and each field its value.
   * @param {{print?: boolean, every?: boolean, masters?: boolean, fields?: (text: string, pageIndex: number) => string}} options every keeps all layers and, unless masters says otherwise, the masters apart
   */
  shownCopy({ print = false, every = false, masters = !every, fields = (text) => text } = {}) {
    const copy = new GraphModel();
    copy.load(structuredClone(this.toJSON()));
    copy.current = this.current;
    copy.view = { ...this.view };
    const keep = (item) => every || (print ? copy.prints(item) : copy.shows(item));
    const frame = copy.pageFrame();
    copy.pages.forEach((page, i) => {
      if (masters) {
        // What the master holds goes under the page's own drawing, the background under all, as a page shows them.
        const master = structuredClone(copy.masterOf(page));
        const ids = new Map(master.nodes.map((n) => [n.id, `m${i}-${n.id}`]));
        for (const n of master.nodes) n.id = ids.get(n.id);
        for (const e of master.edges) { e.id = `m${i}-${e.id}`; e.from = ids.get(e.from) ?? e.from; e.to = ids.get(e.to) ?? e.to; }
        for (const n of master.nodes) if (Array.isArray(n.members)) n.members = n.members.map((id) => ids.get(id) ?? id);
        for (const o of master.objects) ids.set(o.id, `m${i}-${o.id}`);
        const end = (e) => (e?.id ? { ...e, id: ids.get(e.id) ?? e.id } : e);
        const under = master.objects.map((o) => ({ ...o, id: ids.get(o.id), z: (o.z ?? 0) - 1e6, ...(o.from ? { from: end(o.from) } : {}), ...(o.to ? { to: end(o.to) } : {}) }));
        const background = copy.backgroundOf(page);
        if (background) {
          const box = { x: frame.x, y: frame.y, w: frame.w, h: frame.h, rotation: 0, z: -2e6, id: `bg${i}` };
          under.unshift(background.type === 'image' ? { ...box, kind: 'image', resource: background.resource }
            : { ...box, kind: 'shape', shape: 'rectangle', fillLook: { type: 'solid', color: background.color }, line: { style: 'none' } });
        }
        page.nodes = [...master.nodes, ...page.nodes];
        page.edges = [...master.edges, ...page.edges];
        page.objects = [...under, ...page.objects];
      }
      const gone = new Set(page.nodes.filter((n) => !keep(n)).map((n) => n.id));
      page.nodes = page.nodes.filter((n) => !gone.has(n.id));
      page.edges = page.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
      page.objects = page.objects.filter(keep);
      for (const item of [...page.nodes, ...page.objects]) if (typeof item.text === 'string') item.text = fields(item.text, i);
      for (const o of page.objects) if (o.kind === 'table') o.cells = o.cells.map((row) => row.map((t) => fields(t, i)));
      for (const e of page.edges) if (e.label) e.label = fields(e.label, i);
    });
    return copy;
  }

  /** Whether a node or an object is locked by its layer, so it cannot be chosen. */
  locks(item) { return Boolean(this.layer(item?.layer)?.locked); }

  // Drawing objects

  addObject(object) {
    const layer = object.layer ?? (object.kind === 'control' && this.currentLayer === 'layout' ? 'controls' : this.currentLayer);
    const created = { ...cleanObject({ ...object, layer }), id: object.id ?? makeId('o'), rotation: object.rotation ?? 0, z: object.z ?? this.objects.reduce((top, o) => Math.max(top, o.z ?? 0), 0) + 1 };
    this.objects.push(created);
    this.dirty = true;
    return created;
  }

  deleteObjects(ids) {
    const doomed = new Set(ids);
    this.objects = this.objects.filter((o) => !doomed.has(o.id));
    this.dirty = true;
  }

  // Nodes

  addNode({ x, y, w = 160, h = 60, text = '', shape = 'rectangle', style = 'default', data = {} }) {
    const node = {
      id: makeId('n'),
      shape: nodeShape(shape),
      x, y, w, h,
      text,
      style,
      data,
      ...(this.currentLayer && this.currentLayer !== 'layout' ? { layer: this.currentLayer } : {}),
    };
    this.nodes.push(node);
    this.dirty = true;
    return node;
  }

  node(id) {
    return this.nodes.find((n) => n.id === id) ?? null;
  }

  /** Removes nodes and every edge touching them. */
  deleteNodes(ids) {
    const doomed = new Set(ids.flatMap((id) => (this.node(id)?.collapsed ? withMembers(this, [id]) : [id])));
    this.nodes = this.nodes.filter((n) => !doomed.has(n.id));
    this.edges = this.edges.filter((e) => !doomed.has(e.from) && !doomed.has(e.to));
    this.dirty = true;
  }

  moveNodes(ids, dx, dy) {
    const moving = new Set(ids);
    for (const node of this.nodes) {
      if (!moving.has(node.id)) continue;
      node.x += dx;
      node.y += dy;
    }
    for (const edge of this.edges) if (moving.has(edge.from) && moving.has(edge.to)) for (const point of edge.waypoints ?? []) { point.x += dx; point.y += dy; }
    this.dirty = true;
  }

  setNodeBounds(id, bounds) {
    const node = this.node(id);
    if (!node) return;
    // A node small enough to be invisible cannot be grabbed again.
    node.x = bounds.x;
    node.y = bounds.y;
    node.w = Math.max(bounds.w, 20);
    node.h = Math.max(bounds.h, 20);
    this.dirty = true;
  }

  setText(id, text) {
    const node = this.node(id);
    if (!node) return;
    node.text = text;
    this.dirty = true;
  }

  setStyle(ids, style) {
    const chosen = new Set(ids);
    for (const node of this.nodes) {
      if (chosen.has(node.id)) node.style = style;
    }
    this.dirty = true;
  }

  setShape(ids, name) {
    const shape = nodeShape(name);
    const chosen = new Set(ids);
    for (const node of this.nodes) {
      if (chosen.has(node.id)) node.shape = shape;
    }
    this.dirty = true;
  }

  /**
   * Lines up the given nodes on one edge or through their centres.
   * @param {string[]} ids
   * @param {'left'|'right'|'top'|'bottom'|'centre-x'|'centre-y'} how
   */
  alignNodes(ids, how) {
    const chosen = this.nodes.filter((n) => ids.includes(n.id));
    if (chosen.length < 2) return;

    const lefts = chosen.map((n) => n.x);
    const rights = chosen.map((n) => n.x + n.w);
    const tops = chosen.map((n) => n.y);
    const bottoms = chosen.map((n) => n.y + n.h);

    for (const node of chosen) {
      switch (how) {
        case 'left': node.x = Math.min(...lefts); break;
        case 'right': node.x = Math.max(...rights) - node.w; break;
        case 'top': node.y = Math.min(...tops); break;
        case 'bottom': node.y = Math.max(...bottoms) - node.h; break;
        case 'centre-x': {
          const middle = (Math.min(...lefts) + Math.max(...rights)) / 2;
          node.x = middle - node.w / 2;
          break;
        }
        case 'centre-y': {
          const middle = (Math.min(...tops) + Math.max(...bottoms)) / 2;
          node.y = middle - node.h / 2;
          break;
        }
        default: return;
      }
    }

    this.dirty = true;
  }

  /**
   * Spreads nodes so the gaps between them are equal.
   * @param {string[]} ids
   * @param {'horizontal'|'vertical'} axis
   */
  distributeNodes(ids, axis) {
    const chosen = this.nodes.filter((n) => ids.includes(n.id));
    if (chosen.length < 3) return;

    const horizontal = axis === 'horizontal';
    const size = (n) => (horizontal ? n.w : n.h);
    const get = (n) => (horizontal ? n.x : n.y);
    const set = (n, v) => { if (horizontal) n.x = v; else n.y = v; };

    const sorted = [...chosen].sort((a, b) => get(a) - get(b));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];

    const span = (get(last) + size(last)) - get(first);
    const occupied = sorted.reduce((total, n) => total + size(n), 0);
    const gap = (span - occupied) / (sorted.length - 1);

    let cursor = get(first);
    for (const node of sorted) {
      set(node, cursor);
      cursor += size(node) + gap;
    }

    this.dirty = true;
  }

  // Edges

  /** Edges reference nodes by id, never by position. */
  addEdge({ from, to, fromPort = 'auto', toPort = 'auto', label = '', routing = 'orthogonal', data = {} }) {
    if (!this.node(from) || !this.node(to)) return null;

    const edge = {
      id: makeId('e'),
      from,
      to,
      fromPort,
      toPort,
      routing: ROUTINGS.includes(routing) ? routing : 'orthogonal',
      label,
      style: 'arrow',
      waypoints: [],
      data,
    };
    this.edges.push(edge);
    this.dirty = true;
    return edge;
  }

  edge(id) {
    return this.edges.find((e) => e.id === id) ?? null;
  }

  deleteEdges(ids) {
    const doomed = new Set(ids);
    this.edges = this.edges.filter((e) => !doomed.has(e.id));
    this.dirty = true;
  }

  /** Manual control always wins over the automatic router. */
  setWaypoints(id, waypoints) {
    const edge = this.edge(id);
    if (!edge) return;
    edge.waypoints = waypoints.map((p) => ({ x: p.x, y: p.y }));
    this.dirty = true;
  }

  setEdgeRouting(ids, routing) {
    if (!ROUTINGS.includes(routing)) return;
    const chosen = new Set(ids);
    for (const edge of this.edges) {
      if (chosen.has(edge.id)) {
        edge.routing = routing;
        // Switching mode discards hand-drawn points.
        edge.waypoints = [];
      }
    }
    this.dirty = true;
  }

  setEdgeLabel(id, label) {
    const edge = this.edge(id);
    if (!edge) return;
    edge.label = label;
    this.dirty = true;
  }

  // Whole document

  /** The document as it is stored. */
  toJSON() {
    return {
      version: FORMAT_VERSION,
      type: 'graphs',
      // The first page's nodes and edges stay where older versions look for them.
      nodes: structuredClone(this.pages[0].nodes),
      edges: structuredClone(this.pages[0].edges),
      pages: structuredClone(this.pages),
      styles: structuredClone(this.styles),
      ...(this.layers.length > DRAW_LAYERS.length || this.layers.some((l) => Object.keys(l).length > 1) ? { layers: structuredClone(this.layers) } : {}),
      ...(this.masters.length > 1 || this.masters.some((m) => m.name !== 'Default' || m.nodes.length || m.objects.length || m.background) ? { masters: structuredClone(this.masters) } : {}),
      meta: { ...structuredClone(this.meta), ...(Object.keys(this.view).length ? { view: { ...this.view } } : {}) },
      // File › Versions: each a whole drawing as it was, kept as base64 in a GRT file, being JSON.
      ...(this.versions.length ? { versions: this.versions.map((v) => ({ comment: v.comment, data: toBase64(v.data) })) } : {}),
    };
  }

  load(document) {
    if (!document || typeof document !== 'object') {
      throw new Error('Not a graph document');
    }

    this.styles = document.styles ? structuredClone(document.styles) : structuredClone(DEFAULT_STYLES);
    this.meta = { gridSize: 10, snapToGrid: true, ...(document.meta ?? {}) };
    const format = cleanPageFormat(this.meta.page);
    if (format) this.meta.page = format; else delete this.meta.page;
    this.view = Object.fromEntries(DOCUMENT_VIEW.filter((key) => typeof this.meta.view?.[key] === 'boolean').map((key) => [key, this.meta.view[key]]));
    delete this.meta.view;
    if (typeof this.meta.language !== 'string' || !/^([a-z]{2,3}|zxx)(-[A-Z]{2})?$/.test(this.meta.language)) delete this.meta.language;
    const forms = this.meta.formOptions;
    if (forms && typeof forms === 'object') this.meta.formOptions = { openInDesign: forms.openInDesign !== false, autoFocus: forms.autoFocus === true }; else delete this.meta.formOptions;
    this.versions = cleanVersions(document.versions);
    // Draw keeps its snap guides once for the whole drawing; Graphs once kept them by page.
    this.meta.guides = cleanGuides([...(this.meta.guides ?? []), ...(Array.isArray(document.pages) ? document.pages.flatMap((p) => p?.guides ?? []) : [])]);
    if (!this.meta.guides.length) delete this.meta.guides;
    const gridSize = Number(this.meta.gridSize);
    this.meta.gridSize = Number.isFinite(gridSize) ? Math.min(Math.max(gridSize, 2), 100) : 10;
    const pages = Array.isArray(document.pages) && document.pages.length
      ? structuredClone(document.pages.slice(0, 1000))
      : [{ nodes: Array.isArray(document.nodes) ? structuredClone(document.nodes) : [], edges: Array.isArray(document.edges) ? structuredClone(document.edges) : [], comments: this.meta.comments }];
    delete this.meta.comments;
    const seen = new Set();
    this.masters = (Array.isArray(document.masters) ? structuredClone(document.masters.slice(0, 100)) : []).map((m, i) => {
      let name = typeof m?.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 200) : `Default ${i + 1}`;
      while (seen.has(name)) name = `${name} (${i + 1})`;
      seen.add(name);
      return { ...cleanSheet(m), id: typeof m.id === 'string' ? m.id : makeId('m'), name };
    });
    if (!this.masters.length) this.masters = [newMaster('Default')];
    this.masterView = null;
    this.pages = pages.map((p, i) => ({
      ...cleanSheet(p),
      id: typeof p.id === 'string' ? p.id : makeId('p'),
      name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 200) : `Page ${i + 1}`,
      ...(seen.has(p.master) && p.master !== this.masters[0].name ? { master: p.master } : {}),
    }));
    this.current = 0;
    this.layers = cleanLayers(document.layers);
    this.currentLayer = 'layout';
    for (const page of [...this.pages, ...this.masters]) this.cleanPage(page);
    this.dirty = false;
  }

  /** Fills in what a page's nodes and edges lack, rather than refusing them; what must be text is made text. */
  cleanPage(page) {
    for (const node of page.nodes) {
      node.shape = node.shape === 'custom' && node.geometry?.path ? 'custom' : nodeShape(node.shape);
      if (node.shape !== 'custom') delete node.geometry;
      const look = cleanTextLook(node.textLook);
      if (look) node.textLook = look; else delete node.textLook;
      node.id ??= makeId('n');
      node.style ??= 'default';
      node.text = typeof node.text === 'string' ? node.text : String(node.text ?? '');
      if (typeof node.link !== 'string' || node.link === '') delete node.link;
      else node.link = node.link.slice(0, 2048);
      node.data ??= {};
      if (typeof node.layer !== 'string' || !node.layer || node.layer === 'layout') delete node.layer;
      else node.layer = node.layer.slice(0, 100);
      // A place and size from a file are numbers, so nothing else reaches the drawing's markup through them.
      for (const [key, fallback] of [['x', 0], ['y', 0], ['w', 160], ['h', 60], ['rotation', 0]]) {
        if (key === 'rotation' && !('rotation' in node)) continue;
        const value = Number(node[key] ?? fallback);
        node[key] = Number.isFinite(value) ? value : fallback;
      }
      const { shape: _shape, ...drawn } = cleanDrawing({ ...node, kind: 'shape' });
      Object.assign(node, drawn);
    }
    for (const edge of page.edges) {
      edge.id ??= makeId('e');
      edge.fromPort ??= 'auto';
      edge.toPort ??= 'auto';
      edge.routing ??= 'orthogonal';
      edge.label = typeof edge.label === 'string' ? edge.label : String(edge.label ?? '');
      edge.waypoints = (Array.isArray(edge.waypoints) ? edge.waypoints : []).slice(0, 1000)
        .filter((p) => Number.isFinite(Number(p?.x)) && Number.isFinite(Number(p?.y))).map((p) => ({ x: Number(p.x), y: Number(p.y) }));
      edge.data ??= {};
    }
  }

  // Links and comments

  /** Gives nodes a link; an empty address takes it away. */
  setLink(ids, href) {
    const clean = String(href ?? '').trim().slice(0, 2048);
    for (const node of this.nodes) {
      if (!ids.includes(node.id)) continue;
      if (clean) node.link = clean;
      else delete node.link;
    }
    this.dirty = true;
  }

  get comments() {
    return this.page.comments ?? [];
  }

  /** A comment on the page, at a place; who wrote it is not kept. */
  addComment({ x, y, text }) {
    const comment = newComment({ x, y, text });
    this.page.comments = [...this.comments, comment].slice(-COMMENT_LIMITS.count);
    this.dirty = true;
    return comment;
  }

  setComment(id, text) {
    const comment = this.comments.find((c) => c.id === id);
    if (!comment) return;
    if (String(text ?? '').trim() === '') return this.deleteComment(id);
    comment.text = String(text).slice(0, COMMENT_LIMITS.text);
    this.dirty = true;
  }

  deleteComment(id) {
    this.page.comments = this.comments.filter((c) => c.id !== id);
    this.dirty = true;
  }

  // Undo

  snapshot() {
    return {
      masters: structuredClone(this.masters),
      layers: structuredClone(this.layers),
      pages: structuredClone(this.pages),
      current: this.current,
      styles: structuredClone(this.styles),
      meta: structuredClone(this.meta),
      dirty: this.dirty,
    };
  }

  restore(snapshot) {
    if (snapshot.layers) this.layers = structuredClone(snapshot.layers);
    if (!this.layers.some((l) => l.name === this.currentLayer)) this.currentLayer = 'layout';
    this.pages = structuredClone(snapshot.pages);
    if (snapshot.masters) this.masters = structuredClone(snapshot.masters);
    if (this.masterView && !this.masters.some((m) => m.name === this.masterView)) this.masterView = this.masters[0].name;
    this.current = Math.min(snapshot.current ?? 0, this.pages.length - 1);
    this.styles = structuredClone(snapshot.styles);
    this.meta = structuredClone(snapshot.meta);
    this.dirty = snapshot.dirty;
  }

  // Validation

  /** Reports problems without refusing anything. */
  validate() {
    const ids = new Set(this.nodes.map((n) => n.id));

    const dangling = this.edges
      .filter((e) => !ids.has(e.from) || !ids.has(e.to))
      .map((e) => e.id);

    const reached = new Set();
    const targets = new Set(this.edges.map((e) => e.to));
    const roots = this.nodes.filter((n) => !targets.has(n.id)).map((n) => n.id);

    const queue = [...roots];
    while (queue.length > 0) {
      const current = queue.pop();
      if (reached.has(current)) continue;
      reached.add(current);
      for (const edge of this.edges) {
        if (edge.from === current && !reached.has(edge.to)) queue.push(edge.to);
      }
    }

    const unreachable = this.nodes
      .filter((n) => !reached.has(n.id))
      .map((n) => n.id);

    return {
      dangling,
      unreachable,
      // Every node being unreachable means every node is in a cycle, which is
      // perfectly valid for a state machine and worth naming rather than
      // reporting as a fault.
      cyclic: roots.length === 0 && this.nodes.length > 0,
    };
  }
}
