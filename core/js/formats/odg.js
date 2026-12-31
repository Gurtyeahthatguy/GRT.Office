/** OpenDocument drawings to and from Graphs' document: pages of nodes, connectors and drawing objects. */

import { NS, kids, kid, attr, is, tag, xmlDocument, parseXml } from '../xml.js';
import { parseLength, formatLength } from '../units.js';
import { Losses } from '../losses.js';
import {
  odfDocuments, OdfStyles, MIMETYPES, ODF_VERSION, ROOT_NAMESPACES, odfPackage, odfText, internalHref, extensionOf, MEDIA_TYPES, KEPT_PICTURES, toBase64, fromBase64,
} from './odf.js';
import { declareExternal } from './external.js';
import { presetDefinition } from '../draw/geometry.js';
import {
  readOdfDrawing, writeOdfDrawing, graphicProperties, odfBox, lookFromProperties, imageLookFromProperties, namedFills, linkConnectors, geometryFromFile,
} from './draw-odf.js';
import { connectorPoints } from '../draw/render.js';
import { redacts } from '../draw/objects.js';
import { fieldParts, fieldXml, fieldFromXml, hasTextFields } from './text-fields.js';
import { naturalSize } from '../images.js';
import { readOdfForms, writeOdfForms, FORMX } from './odf-forms.js';
import { MEDIA_LIMIT, MEDIA_TYPES as SOUND_TYPES, cleanMedia } from '../draw/media.js';
import { TABLE_LIMITS, normaliseTable, colShares, rowShares, mergeAt } from '../draw/tables.js';
import { versionFiles, readVersions } from './odf-versions.js';

const PX_PER_MM = 96 / 25.4;
const MARGIN = 20;

const px = (text) => {
  const mm = parseLength(text);
  return mm === null ? null : mm * PX_PER_MM;
};
const cm = (pixels) => formatLength(pixels / PX_PER_MM, 'cm');

// A preset shape's first four glue points sit on the middle of each side.
const GLUE = ['top', 'right', 'bottom', 'left'];
const ROUTING = { standard: 'orthogonal', line: 'straight', lines: 'straight', curve: 'curved' };
const CONNECTOR = { orthogonal: 'standard', straight: 'line', curved: 'curve' };
const OFFICEOOO = 'http://openoffice.org/2009/office';
const CONFIG = 'urn:oasis:names:tc:opendocument:xmlns:config:1.0';
/** Pixels in a hundredth of a millimetre, the unit of Draw's view settings. */
const PX_PER_HMM = PX_PER_MM / 100;
/** The options of View that Draw keeps with a drawing, by Graphs' name and the name in settings.xml. */
const VIEW_ITEMS = [
  ['showGrid', 'GridIsVisible'], ['gridFront', 'GridIsFront'], ['snapToGrid', 'IsSnapToGrid'], ['snapMargins', 'IsSnapToPageMargins'],
  ['snapGuides', 'IsSnapToSnapLines'], ['snapBorders', 'IsSnapToObjectFrame'], ['snapPoints', 'IsSnapToObjectPoints'], ['rulers', 'RulerIsVisible'],
];

/** Draw's own layers, in the order it writes them; a shape on none of the others is on layout. */
const DRAW_LAYERS = ['layout', 'background', 'backgroundobjects', 'controls', 'measurelines'];
/** How a layer shows and prints, as draw:display says. */
const DISPLAY = { always: [false, false], screen: [false, true], printer: [true, false], none: [true, true] };

const DEFAULT_STYLES = {
  default: { fill: '#ffffff', stroke: '#333333', strokeWidth: 2 },
  accent: { fill: '#e8f0fe', stroke: '#1f6feb', strokeWidth: 2 },
  warn: { fill: '#fff4e5', stroke: '#b26a00', strokeWidth: 2 },
  text: { fill: 'none', stroke: 'none', strokeWidth: 0 },
};

// Reading

/**
 * @param {import('../package.js').Package|string} source
 * @returns {{document: object, losses: Losses}}
 */
export function readOdg(source) {
  const docs = odfDocuments(source);
  if (docs.mimetype && !docs.mimetype.startsWith(MIMETYPES.graphics)) {
    throw new Error('This OpenDocument file is not a drawing');
  }
  const body = kid(kid(docs.content.documentElement, NS.office, 'body'), NS.office, 'drawing');
  if (!body) throw new Error('This document has no drawing in it');
  const styles = new OdfStyles([docs.styles, docs.content].filter(Boolean), docs.content);
  const losses = new Losses();
  if (typeof source !== 'string' && source.damage) losses.add('The file was damaged, and only what could still be read was opened');
  declareExternal(source, losses);
  const fills = namedFills(docs.styles?.documentElement ?? docs.content.documentElement);
  const pkg = typeof source === 'string' ? null : source;

  const looks = new Map();
  let ids = 0;
  let formOptions = null;
  const pageNodes = kids(body, NS.draw, 'page').slice(0, 1000);

  // Master pages: their shapes are styled from styles.xml's automatic styles, the pages' from content.xml's.
  const stylesDoc = docs.styles ?? docs.content;
  const masterScope = new OdfStyles([docs.styles, docs.content].filter(Boolean), stylesDoc);
  const masterNodes = kids(kid(stylesDoc.documentElement, NS.office, 'master-styles'), NS.style, 'master-page').slice(0, 100);
  const masterNames = new Map(masterNodes.map((m) => [attr(m, NS.style, 'name'), (attr(m, NS.style, 'display-name') ?? attr(m, NS.style, 'name') ?? '').slice(0, 200)]));
  const fillImages = [...stylesDoc.getElementsByTagNameNS(NS.draw, 'fill-image')].slice(0, 1000);
  const backgroundOf = (scope, name, reader) => {
    if (!name) return null;
    const props = scope.resolve('drawing-page', name, 'page');
    if (props.fill === 'solid' && /^#[0-9a-f]{6}$/i.test(props['fill-color'] ?? '')) return { type: 'solid', color: props['fill-color'].toLowerCase() };
    if (props.fill === 'bitmap') {
      const image = fillImages.find((n) => attr(n, NS.draw, 'name') === props['fill-image-name']);
      const resource = image ? pictureData(attr(image, NS.xlink, 'href'), reader) : null;
      if (resource) return { type: 'image', resource };
      losses.add('Page background pictures that could not be read, left out');
    } else if (['gradient', 'hatch'].includes(props.fill)) losses.add('Gradient and hatched page backgrounds, left out');
    return null;
  };
  const masters = masterNodes.map((master) => {
    const reader = { styles: masterScope, losses, fills, pkg, looks, nodes: [], edges: [], objects: [], comments: [], byName: new Map(), controls: new Map(), id: () => `x${(ids += 1)}` };
    const connectors = [];
    collect(master, reader, connectors);
    for (const connector of connectors) readConnector(connector, reader);
    linkConnectors(reader.objects);
    // Draw puts what a master holds on its own layer, which Graphs does not offer.
    for (const item of [...reader.nodes, ...reader.objects]) if (['background', 'backgroundobjects'].includes(item.layer)) delete item.layer;
    const background = backgroundOf(masterScope, attr(master, NS.draw, 'style-name'), reader);
    return { name: masterNames.get(attr(master, NS.style, 'name')) || 'Default', nodes: reader.nodes, edges: reader.edges, objects: reader.objects, comments: [], ...(background ? { background } : {}) };
  });

  // The page size of the first page's master; GRT names a page that fits the drawing PMfit.
  const firstMaster = masterNodes.find((m) => attr(m, NS.style, 'name') === attr(pageNodes[0], NS.draw, 'master-page-name')) ?? masterNodes[0];
  const layoutName = firstMaster ? attr(firstMaster, NS.style, 'page-layout-name') : null;
  const layoutProps = layoutName && layoutName !== 'PMfit' ? kid(masterScope.layouts.get(layoutName), NS.style, 'page-layout-properties') : null;
  const length = (name) => Math.max(0, px(attr(layoutProps, NS.fo, name)) ?? 0);
  const page = layoutProps && length('page-width') >= 10 && length('page-height') >= 10 ? {
    w: length('page-width'), h: length('page-height'),
    margins: { l: length('margin-left'), t: length('margin-top'), r: length('margin-right'), b: length('margin-bottom') },
  } : null;

  const pages = pageNodes.map((page, n) => {
    const reader = { styles, losses, fills, pkg, looks, nodes: [], edges: [], objects: [], comments: [], byName: new Map(), id: () => `x${(ids += 1)}` };
    // Form controls: the page's forms are read first, so each draw:control finds the control it places.
    const forms = readOdfForms(page, '', { losses, picture: (href) => pictureData(href, reader) });
    reader.controls = forms.controls;
    const formsNode = kid(page, NS.office, 'forms');
    if (formsNode && !formOptions && forms.controls.size) formOptions = { openInDesign: attr(formsNode, NS.form, 'apply-design-mode') !== 'false', autoFocus: attr(formsNode, NS.form, 'automatic-focus') === 'true' };
    const connectors = [];
    collect(page, reader, connectors);
    for (const connector of connectors) readConnector(connector, reader);
    linkConnectors(reader.objects);
    const kept = forms.forms.filter((f) => f.hidden?.length || [...forms.controls.values()].some((c) => (c.form || 'Form') === f.name)).map(({ source, ...f }) => f);
    const master = masterNames.get(attr(page, NS.draw, 'master-page-name'));
    const background = backgroundOf(styles, attr(page, NS.draw, 'style-name'), reader);
    return {
      name: attr(page, NS.draw, 'name') ?? `Page ${n + 1}`, nodes: reader.nodes, edges: reader.edges, objects: reader.objects, comments: reader.comments,
      ...(master && master !== masters[0]?.name ? { master } : {}), ...(background ? { background } : {}), ...(kept.length ? { forms: kept } : {}),
    };
  });
  if (!pages.length) pages.push({ name: 'Page 1', nodes: [], edges: [], objects: [], comments: [] });

  const graphStyles = {};
  for (const [name, look] of looks) graphStyles[name] = look;
  return {
    document: {
      version: 1, type: 'graphs', nodes: pages[0].nodes, edges: pages[0].edges, pages,
      styles: { ...DEFAULT_STYLES, ...graphStyles },
      ...readLayers(docs),
      ...(masters.length ? { masters } : {}),
      ...(() => { const versions = readVersions(pkg, losses); return versions.length ? { versions } : {}; })(),
      meta: { gridSize: 10, snapToGrid: true, ...readViewSettings(source, docs, losses), ...(formOptions ? { formOptions } : {}), ...(page ? { page } : {}), ...readLanguage(docs) },
    },
    losses,
  };
}

/** The drawing's layers from draw:layer-set: each one's name, title, description, and whether it shows, prints and is locked. */
function readLayers(docs) {
  const masters = [docs.styles, docs.content].filter(Boolean).map((d) => kid(d.documentElement, NS.office, 'master-styles')).find(Boolean);
  const set = masters && kid(masters, NS.draw, 'layer-set');
  if (!set) return {};
  const layers = kids(set, NS.draw, 'layer').slice(0, 100).map((l) => {
    const [hidden, noPrint] = DISPLAY[attr(l, NS.draw, 'display') ?? 'always'] ?? DISPLAY.always;
    const title = kid(l, NS.svg, 'title')?.textContent;
    const description = kid(l, NS.svg, 'desc')?.textContent;
    return {
      name: String(attr(l, NS.draw, 'name') ?? '').slice(0, 100), ...(title ? { title: title.slice(0, 200) } : {}), ...(description ? { description: description.slice(0, 2000) } : {}),
      ...(hidden ? { hidden: true } : {}), ...(noPrint ? { noPrint: true } : {}), ...(attr(l, NS.draw, 'protected') === 'true' ? { locked: true } : {}),
    };
  }).filter((l) => l.name && !['background', 'backgroundobjects'].includes(l.name));
  return layers.length ? { layers } : {};
}

/** The view settings Draw keeps with a drawing: the grid, what moves snap to, the rulers and the snap guides. */
function readViewSettings(source, docs, losses) {
  let root = null;
  if (docs.flat) root = kid(docs.content.documentElement, NS.office, 'settings');
  else {
    const text = typeof source.text === 'function' && source.has?.('settings.xml') !== false ? source.text('settings.xml') : null;
    if (text && text.length < 4 * 1024 * 1024) {
      try { root = parseXml(text, 'settings.xml').documentElement; } catch { root = null; }
    }
  }
  if (!root) return {};
  const set = [...root.getElementsByTagNameNS(CONFIG, 'config-item-set')].find((e) => e.getAttributeNS(CONFIG, 'name') === 'ooo:view-settings');
  const views = set && [...set.getElementsByTagNameNS(CONFIG, 'config-item-map-indexed')].find((e) => e.getAttributeNS(CONFIG, 'name') === 'Views');
  const entry = views && kid(views, CONFIG, 'config-item-map-entry');
  if (!entry) return {};
  const items = new Map(kids(entry, CONFIG, 'config-item').slice(0, 500).map((item) => [item.getAttributeNS(CONFIG, 'name'), item.textContent.slice(0, 20000)]));
  const meta = {};
  const view = {};
  for (const [key, name] of VIEW_ITEMS) {
    const value = items.get(name);
    if (value !== 'true' && value !== 'false') continue;
    if (key === 'snapToGrid') meta.snapToGrid = value === 'true'; else view[key] = value === 'true';
  }
  if (Object.keys(view).length) meta.view = view;
  // A move snaps by the snap width, the fine grid's where that is all there is.
  const numerator = Number(items.get('GridSnapWidthXNumerator'));
  const denominator = Number(items.get('GridSnapWidthXDenominator'));
  const step = numerator > 0 && denominator > 0 ? numerator / denominator : Number(items.get('GridFineWidth'));
  if (Number.isFinite(step) && step > 0) {
    const size = step * PX_PER_HMM;
    meta.gridSize = Math.min(100, Math.max(2, Math.abs(size - Math.round(size)) < 0.05 ? Math.round(size) : Math.round(size * 100) / 100));
  }
  const lines = items.get('SnapLinesDrawing') ?? '';
  const guides = [];
  let points = 0;
  for (const m of lines.matchAll(/([VHP])(-?\d+)(?:,(-?\d+))?/g)) {
    if (guides.length >= 100) break;
    if (m[1] === 'P') { points += 1; continue; }
    guides.push({ vertical: m[1] === 'V', at: Math.round(Number(m[2]) * PX_PER_HMM * 100) / 100 });
  }
  if (points) losses.add('Snap points, which Graphs does not have, left out');
  if (guides.length) meta.guides = guides;
  return meta;
}

/** The view settings to write: the options of View the drawing shows with, its grid and its snap guides, placed as the page is. */
function viewSettings(meta, dx, dy) {
  const item = (name, type, value) => tag('config:config-item', { 'config:name': name, 'config:type': type }, String(value));
  const view = { ...(meta?.view ?? {}), snapToGrid: meta?.snapToGrid };
  const items = [item('ViewId', 'string', 'view1')];
  for (const [key, name] of VIEW_ITEMS) if (typeof view[key] === 'boolean') items.push(item(name, 'boolean', view[key]));
  const grid = Number(meta?.gridSize);
  if (grid > 0) {
    const step = Math.round(grid / PX_PER_HMM);
    items.push(item('GridCoarseWidth', 'int', step * 4), item('GridCoarseHeight', 'int', step * 4), item('GridFineWidth', 'int', step), item('GridFineHeight', 'int', step));
    for (const axis of ['X', 'Y']) items.push(item(`GridSnapWidth${axis}Numerator`, 'int', step), item(`GridSnapWidth${axis}Denominator`, 'int', 1));
  }
  const lines = (meta?.guides ?? []).filter((g) => Number.isFinite(g?.at)).slice(0, 100)
    .map((g) => (g.vertical ? `V${Math.round((g.at + dx) / PX_PER_HMM)}` : `H${Math.round((g.at + dy) / PX_PER_HMM)}`)).join('');
  if (lines) items.push(item('SnapLinesDrawing', 'string', lines));
  return tag('config:config-item-set', { 'config:name': 'ooo:view-settings' },
    tag('config:config-item-map-indexed', { 'config:name': 'Views' }, tag('config:config-item-map-entry', {}, items)));
}

/** What the drawing reader needs from this file: boxes, looks with their named fills, pictures as data. */
function drawingContext(reader) {
  return {
    box: boxOf,
    toPx: px,
    id: reader.id,
    losses: reader.losses,
    picture: (href) => pictureData(href, reader),
    media: (href, mime) => mediaData(href, mime, reader),
    // A picture's crop, colours and flip, from its style; the crop is a share of the size the picture says it has.
    imageLook: (n) => {
      const props = reader.styles.resolve('graphic', attr(n, NS.draw, 'style-name'), 'graphic');
      const size = naturalSize(pictureBytes(pictureData(attr(kid(n, NS.draw, 'image'), NS.xlink, 'href'), reader)));
      return {
        ...imageLookFromProperties(props, size?.w > 0 && size?.h > 0 ? { ...size, px } : null),
      };
    },
    // Within a group, tables, controls and redactions are read as they are on the page.
    child: (n) => {
      const found = is(n, NS.draw, 'control') || (is(n, NS.draw, 'frame') && kid(n, NS.table, 'table'))
        ? readHeld(n, reader) : readOdfDrawing(n, drawingContext(reader));
      return found && REDACTION_NAME.test(found.name ?? '') ? { ...found, redaction: true } : found;
    },
    // Text along a path keeps its words as the shape's own.
    text: (n) => { const words = plain(n, reader); return words ? { text: words.slice(0, 20000) } : {}; },
    look: (n) => {
      const props = { ...reader.styles.resolve('graphic', attr(n, NS.draw, 'style-name'), 'graphic') };
      if (props['fill-gradient-name']) props.gradient = reader.fills.gradients[props['fill-gradient-name']];
      if (props['fill-hatch-name']) props.hatch = reader.fills.hatches[props['fill-hatch-name']];
      return lookFromProperties(props, px);
    },
  };
}

/** The names LibreOffice gives Tools › Redact's shapes, by which a file keeps them as such. */
const REDACTION_NAME = /^(Rectangle|Freeform)RedactionShape$/;

/** A form control or a table where it stands. */
function readHeld(node, reader) {
  const box = boxOf(node);
  const name = attr(node, NS.draw, 'name');
  if (node.localName === 'frame') return box ? { ...readTable(kid(node, NS.table, 'table'), box, reader), ...(name ? { name: name.slice(0, 200) } : {}) } : null;
  const control = reader.controls?.get(attr(node, NS.draw, 'control') ?? '');
  if (!control || !box) { reader.losses.add('Form controls whose control is missing, left out'); return null; }
  return { id: reader.id(), kind: 'control', ...box, control, ...(name ? { name: name.slice(0, 200) } : {}) };
}

/** A picture of the package as a data address, which Graphs keeps inside its own document. */
function pictureData(href, reader) {
  const path = internalHref(href);
  if (!path || !reader.pkg) return null;
  const bytes = reader.pkg.bytes(path);
  const extension = extensionOf(path);
  if (!bytes || !KEPT_PICTURES.has(extension) || bytes.length > 20 * 1024 * 1024) return null;
  return `data:${MEDIA_TYPES[extension] ?? 'application/octet-stream'};base64,${toBase64(bytes)}`;
}

/** A sound or a film of the package as a data address; one outside the file stays a link GRT never follows. */
function mediaData(href, mime, reader) {
  if (/^(\.\.\/|\/|[a-z][a-z0-9+.-]*:)/i.test(href)) return { link: href };
  const path = internalHref(href);
  const bytes = path && reader.pkg?.has?.(path) !== false ? reader.pkg?.bytes(path) : null;
  if (!bytes || bytes.length > MEDIA_LIMIT) { reader.losses.add('Sounds and films that could not be read, or larger than 50 MB, left out'); return null; }
  return { resource: `data:${mime};base64,${toBase64(bytes)}` };
}

/** A table in a frame: its cells' text, the shares of its rows and columns, its merged cells and its header row. */
function readTable(table, box, reader) {
  const rows = kids(table, NS.table, 'table-row').slice(0, 1000);
  const widths = [];
  for (const column of kids(table, NS.table, 'table-column')) {
    const width = px(reader.styles.resolve('table-column', attr(column, NS.table, 'style-name'), 'column')['column-width']);
    const repeat = Math.min(Number(attr(column, NS.table, 'number-columns-repeated') ?? 1) || 1, 64);
    for (let i = 0; i < repeat && widths.length < 64; i += 1) widths.push(width);
  }
  const heights = rows.map((row) => {
    const props = reader.styles.resolve('table-row', attr(row, NS.table, 'style-name'), 'row');
    return px(props['row-height'] ?? props['min-row-height']);
  });
  const merges = [];
  let cols = 0;
  const cells = rows.map((row, r) => kids(row).filter((c) => is(c, NS.table, 'table-cell') || is(c, NS.table, 'covered-table-cell')).slice(0, 64).map((cell, c) => {
    if (cell.localName === 'covered-table-cell') return '';
    const across = Math.min(Number(attr(cell, NS.table, 'number-columns-spanned') ?? 1) || 1, 64);
    const down = Math.min(Number(attr(cell, NS.table, 'number-rows-spanned') ?? 1) || 1, 1000);
    if (across > 1 || down > 1) merges.push({ top: r, left: c, bottom: r + down - 1, right: c + across - 1 });
    return plain(cell, reader);
  }));
  for (const row of cells) cols = Math.max(cols, row.length);
  if (rows.length > TABLE_LIMITS.rows || cols > TABLE_LIMITS.cols) reader.losses.add(`Tables larger than ${TABLE_LIMITS.rows} rows or ${TABLE_LIMITS.cols} columns, cut to that size`);
  const rowCount = Math.min(Math.max(rows.length, 1), TABLE_LIMITS.rows);
  const colCount = Math.min(Math.max(cols, 1), TABLE_LIMITS.cols);
  const fits = (list, count) => (list.length >= count && list.slice(0, count).every((v) => v > 0) ? list.slice(0, count) : null);
  const yes = (name) => attr(table, NS.table, name) === 'true';
  return normaliseTable({
    id: reader.id(), kind: 'table', ...box, rows: rowCount, cols: colCount,
    header: yes('use-first-row-styles'), ...(yes('use-banding-rows-styles') ? { banded: true } : {}), ...(yes('use-first-column-styles') ? { firstCol: true } : {}),
    cells: cells.slice(0, rowCount).map((row) => Array.from({ length: colCount }, (_, c) => row[c] ?? '')),
    ...(fits(widths, colCount) ? { colW: fits(widths, colCount) } : {}), ...(fits(heights, rowCount) ? { rowH: fits(heights, rowCount) } : {}),
    merges,
  });
}

/** A shape's box, with its turn read from draw:transform. */
const boxOf = (node) => odfBox(node, px);

function collect(container, reader, connectors, link = null) {
  for (const node of kids(container)) {
    const before = [reader.nodes.length, reader.objects.length];
    collectOne(node, reader, connectors, link);
    // The layer a shape is on, when it is not Draw's own layout.
    const layer = node.namespaceURI === NS.draw ? attr(node, NS.draw, 'layer') : null;
    if (layer && layer !== 'layout' && node.localName !== 'g' && node.localName !== 'a') {
      for (const item of [...reader.nodes.slice(before[0]), ...reader.objects.slice(before[1])]) item.layer = layer.slice(0, 100);
    }
  }
}

function collectOne(node, reader, connectors, link) {
  // A comment on the page: its place and its text; who wrote it and when are not kept.
  if (node.namespaceURI === OFFICEOOO && node.localName === 'annotation') {
    readAnnotation(node, reader);
    return;
  }
  if (node.namespaceURI !== NS.draw) return;
  const kind = node.localName;
  const geometry = kind === 'custom-shape' ? kid(node, NS.draw, 'enhanced-geometry') : null;
  if (kind === 'a') {
    const href = node.getAttributeNS(NS.xlink, 'href');
    collect(node, reader, connectors, href ? href.slice(0, 2048) : null);
  } else if (kind === 'g') {
    // A group of plain drawings stays one; a group holding text is opened up into nodes.
    const texty = [...node.getElementsByTagNameNS(NS.text, 'p')].some((p) => p.textContent.trim());
    const group = texty ? null : readOdfDrawing(node, drawingContext(reader));
    if (group) {
      // Draw keeps a group's layer on what it holds.
      const layer = [node, ...node.getElementsByTagNameNS(NS.draw, '*')].map((n) => attr(n, NS.draw, 'layer')).find(Boolean);
      reader.objects.push({ ...group, ...(layer && layer !== 'layout' ? { layer: layer.slice(0, 100) } : {}) });
    } else collect(node, reader, connectors, link);
  } else if (kind === 'connector') {
    connectors.push(node);
  } else if (kind === 'line' || kind === 'path' || kind === 'polygon' || kind === 'polyline') {
    const drawn = readOdfDrawing(node, drawingContext(reader));
    if (drawn) reader.objects.push(drawn);
  } else if (kind === 'control') {
    const control = readHeld(node, reader);
    if (control) reader.objects.push(control);
  } else if (kind === 'frame' && kid(node, NS.table, 'table')) {
    const table = readHeld(node, reader);
    if (table) reader.objects.push(table);
  } else if (kind === 'frame' && kid(node, NS.draw, 'plugin')) {
    const drawn = readOdfDrawing(node, drawingContext(reader));
    if (drawn) reader.objects.push(drawn);
    else reader.losses.add('Sounds and films that could not be read, left out');
  } else if (kind === 'frame' && !kid(node, NS.draw, 'text-box')) {
    const drawn = kid(node, NS.draw, 'image') ? readOdfDrawing(node, drawingContext(reader)) : null;
    if (drawn) reader.objects.push(drawn);
    else reader.losses.add(kid(node, NS.draw, 'image') ? 'Pictures that could not be read' : 'Charts and embedded objects');
  } else if (geometry && attr(geometry, NS.draw, 'text-path') === 'true') {
    // Fontwork: the text along the shape's outline stays a drawing, its words its own.
    const drawn = readOdfDrawing(node, drawingContext(reader));
    if (drawn) reader.objects.push(drawn);
  } else if (REDACTION_NAME.test(attr(node, NS.draw, 'name') ?? '')) {
    // Tools › Redact's shapes, by the names LibreOffice gives them, stay redactions rather than becoming boxes.
    const drawn = readOdfDrawing(node, drawingContext(reader));
    if (drawn) reader.objects.push({ ...drawn, redaction: true });
  } else {
    const before = reader.nodes.length;
    readShape(node, reader);
    if (link && reader.nodes.length > before) reader.nodes[reader.nodes.length - 1].link = link;
  }
}

function readAnnotation(node, reader) {
  if (reader.comments.length >= 500) return;
  if (kids(node).some((k) => k.localName === 'creator' || k.localName === 'date')) reader.losses.add('Names and dates on comments, left out');
  const text = kids(node, NS.text, 'p').map((p) => p.textContent).join('\n').slice(0, 100_000);
  if (text.trim() === '') return;
  reader.comments.push({ id: `c${reader.comments.length + 1}`, x: Math.round(px(attr(node, NS.svg, 'x')) ?? 0), y: Math.round(px(attr(node, NS.svg, 'y')) ?? 0), text });
}

/** A shape as a node: its shape, place, turn, look and text, the text's look over the whole of it. */
function readShape(element, reader) {
  const { losses } = reader;
  const kind = element.localName;
  let shape = null;
  let geometry = null;
  let mods = null;
  const flips = {};
  if (kind === 'custom-shape') {
    const node = kid(element, NS.draw, 'enhanced-geometry');
    const type = attr(node, NS.draw, 'type') ?? '';
    if (presetDefinition(type) && type !== 'non-primitive' && !/^mso-spt/.test(type)) {
      shape = type;
      const m = String(attr(node, NS.draw, 'modifiers') ?? '').trim();
      if (m) mods = m.split(/\s+/).map(Number).filter(Number.isFinite).slice(0, 20);
    } else {
      shape = 'custom';
      geometry = geometryFromFile(node);
      if (!geometry.path) { losses.add('Shapes whose outline could not be read, drawn as rectangles'); shape = 'rectangle'; geometry = null; }
    }
    if (attr(node, NS.draw, 'mirror-horizontal') === 'true') flips.flipH = true;
    if (attr(node, NS.draw, 'mirror-vertical') === 'true') flips.flipV = true;
  } else if (kind === 'rect') {
    shape = parseLength(attr(element, NS.draw, 'corner-radius')) > 0 ? 'round-rectangle' : 'rectangle';
  } else if (kind === 'ellipse' || kind === 'circle') {
    shape = 'ellipse';
  } else if (kind === 'frame') {
    shape = 'rectangle';
  } else {
    if (['measure', 'caption'].includes(kind)) losses.add('Callouts and dimension lines');
    return;
  }
  const box = boxOf(element);
  if (!box) return;
  const holder = kind === 'frame' ? kid(element, NS.draw, 'text-box') : element;
  const text = plain(holder, reader);
  const id = reader.id();
  const name = attr(element, NS.draw, 'id') ?? attr(element, 'http://www.w3.org/XML/1998/namespace', 'id');
  if (name) reader.byName.set(name, id);
  const look = kind === 'frame' ? { fill: 'none', stroke: 'none', strokeWidth: 0 } : null;
  const props = reader.styles.resolve('graphic', attr(element, NS.draw, 'style-name'), 'graphic');
  const node = {
    id, shape, x: Math.round(box.x), y: Math.round(box.y), w: Math.max(20, Math.round(box.w)), h: Math.max(20, Math.round(box.h)),
    ...(box.rotation ? { rotation: Math.round(box.rotation * 100) / 100 } : {}), ...flips,
    ...(geometry ? { geometry } : {}), ...(mods ? { mods } : {}),
    text, style: look ? styleFor(look, reader) : lookFor(element, reader), data: readData(element),
  };
  // What a style of fill and outline cannot say, the node keeps itself.
  if (!look && (['gradient', 'hatch'].includes(props.fill) || props.stroke === 'dash' || props['marker-start'] || props['marker-end'] || props.shadow === 'visible')) {
    Object.assign(node, drawingContext(reader).look(element));
  }
  const textLook = readTextLook(holder, props, reader);
  if (textLook) node.textLook = textLook;
  const title = kid(element, NS.svg, 'title')?.textContent;
  const desc = kid(element, NS.svg, 'desc')?.textContent;
  const objectName = attr(element, NS.draw, 'name');
  if (objectName) node.name = objectName.slice(0, 200);
  if (title) node.title = title.slice(0, 200);
  if (desc) node.description = desc.slice(0, 5000);
  reader.nodes.push(node);
}

/** The node style a shape's fill and outline match, made when none does. */
function lookFor(element, reader) {
  const props = reader.styles.resolve('graphic', attr(element, NS.draw, 'style-name'), 'graphic');
  return styleFor({
    fill: props.fill === 'none' ? 'none' : (props['fill-color'] ?? '#729fcf').toLowerCase(),
    stroke: props.stroke === 'none' ? 'none' : (props['stroke-color'] ?? '#3465a4').toLowerCase(),
    strokeWidth: Math.max(1, Math.round(px(props['stroke-width']) ?? 1)),
  }, reader);
}

function styleFor(look, reader) {
  const same = (a) => a.fill === look.fill && a.stroke === look.stroke && (a.strokeWidth === look.strokeWidth || look.stroke === 'none');
  for (const [name, existing] of [...Object.entries(DEFAULT_STYLES), ...reader.looks]) if (same(existing)) return name;
  const name = `imported-${reader.looks.size + 1}`;
  reader.looks.set(name, look);
  return name;
}

/** Whether a list's first level is numbered, by the list style it names in its own document. */
function isNumbered(list) {
  const name = attr(list, NS.text, 'style-name');
  const style = name && [...list.ownerDocument.getElementsByTagNameNS(NS.text, 'list-style')].find((s) => attr(s, NS.style, 'name') === name);
  return Boolean(style && kids(style).find((l) => attr(l, NS.text, 'level') === '1')?.localName === 'list-level-style-number');
}

/** A node's text look from the first paragraph and span of its text, and its anchor; mixed looks keep the first. */
function readTextLook(holder, graphicProps, reader) {
  const p = holder && [...holder.getElementsByTagNameNS(NS.text, 'p')][0];
  const span = p && [...p.getElementsByTagNameNS(NS.text, 'span')][0];
  const para = p ? reader.styles.resolve('paragraph', attr(p, NS.text, 'style-name'), 'paragraph') : {};
  const text = {
    ...(p ? reader.styles.resolve('paragraph', attr(p, NS.text, 'style-name'), 'text') : {}),
    ...(span ? reader.styles.resolve('text', attr(span, NS.text, 'style-name'), 'text') : {}),
  };
  const look = {};
  if (text['font-weight'] === 'bold' || Number(text['font-weight']) >= 600) look.bold = true;
  if (text['font-style'] === 'italic') look.italic = true;
  if (text['text-underline-style'] && text['text-underline-style'] !== 'none') look[text['text-underline-type'] === 'double' ? 'double' : 'underline'] = true;
  if (text['text-line-through-style'] && text['text-line-through-style'] !== 'none') look.strike = true;
  if (text['text-overline-style'] && text['text-overline-style'] !== 'none') look.overline = true;
  if (/^super|^\d/.test(text['text-position'] ?? '') && !/^-/.test(text['text-position'])) look.sup = true;
  if (/^sub|^-/.test(text['text-position'] ?? '')) look.sub = true;
  if (text['text-shadow'] && text['text-shadow'] !== 'none') look.shadow = true;
  if (text['text-outline'] === 'true') look.outline = true;
  if (text['font-variant'] === 'small-caps') look.smallcaps = true;
  if (text.hyphenate === 'true') look.hyphenate = true;
  const size = parseLength(text['font-size']);
  if (size) look.size = Math.round((size / 25.4) * 72 * (96 / 72) * 100) / 100;
  if (text.color) look.color = text.color.toLowerCase();
  const font = text['font-family'] ?? text['font-name'];
  if (font) look.font = font.replace(/^'|'$/g, '');
  const align = { start: 'left', left: 'left', center: 'center', end: 'right', right: 'right', justify: 'justify' }[para['text-align']];
  if (align && align !== 'center') look.align = align;
  const valign = { top: 'top', middle: 'middle', bottom: 'bottom' }[graphicProps['textarea-vertical-align']];
  if (valign && valign !== 'middle') look.valign = valign;
  if (/%$/.test(para['line-height'] ?? '')) look.lineSpacing = Number(para['line-height'].replace('%', '')) / 100;
  const below = px(para['margin-bottom']);
  if (below) look.paraSpacing = Math.round(below);
  const indent = px(para['margin-left']);
  if (indent) look.indent = Math.round(indent);
  const list = holder && [...holder.getElementsByTagNameNS(NS.text, 'list')][0];
  if (list) look.list = isNumbered(list) ? 'number' : 'bullet';
  // Two spans that differ, as a word in bold among plain ones, are kept as the first; it is said.
  const spans = holder ? [...holder.getElementsByTagNameNS(NS.text, 'span')] : [];
  if (new Set(spans.map((s) => attr(s, NS.text, 'style-name'))).size > 1) reader.losses.add('Text formatting that changes within a shape, kept as its start');
  return Object.keys(look).length ? look : null;
}

function plain(holder, reader) {
  const lines = [];
  const visit = (parent) => {
    for (const child of kids(parent)) {
      if (is(child, NS.text, 'p') || is(child, NS.text, 'h')) lines.push(paragraphText(child));
      else if (is(child, NS.text, 'list') || is(child, NS.text, 'list-item')) visit(child);
    }
  };
  if (holder) visit(holder);
  return lines.join('\n').trim();
}

function paragraphText(p) {
  let out = '';
  for (const child of p.childNodes) {
    if (child.nodeType === 3) out += child.nodeValue.replace(/[\t\n\r ]+/g, ' ');
    else if (is(child, NS.text, 's')) out += ' '.repeat(Math.min(Number(attr(child, NS.text, 'c') ?? 1), 1000));
    else if (is(child, NS.text, 'line-break')) out += '\n';
    else if (is(child, NS.text, 'tab')) out += '\t';
    else if (child.nodeType === 1 && fieldFromXml(child)) out += fieldFromXml(child);
    else if (child.nodeType === 1) out += paragraphText(child);
  }
  return out;
}

/** GRT's own attribute for the data of a node or a connector; other programs pass over it. */
const GRT = 'urn:grt:graphs';
const dataText = (data) => (Object.keys(data ?? {}).length ? JSON.stringify(data) : null);
function readData(element) {
  try {
    const data = JSON.parse((attr(element, GRT, 'data') ?? '{}').slice(0, 100_000));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch { return {}; }
}

function readConnector(element, reader) {
  const from = reader.byName.get(attr(element, NS.draw, 'start-shape'));
  const to = reader.byName.get(attr(element, NS.draw, 'end-shape'));
  if (!from || !to) {
    // A line not joined to two nodes is a drawing of its own.
    const drawn = readOdfDrawing(element, drawingContext(reader));
    if (drawn) reader.objects.push(drawn);
    return;
  }
  const port = (name) => {
    const value = attr(element, NS.draw, name);
    return value === null ? 'auto' : GLUE[Number(value)] ?? 'auto';
  };
  const props = reader.styles.resolve('graphic', attr(element, NS.draw, 'style-name'), 'graphic');
  const reversed = !!props['marker-start'] && !props['marker-end'];
  if (!props['marker-start'] && !props['marker-end']) reader.losses.add('Lines without arrowheads, drawn with one');
  reader.edges.push({
    id: reader.id(),
    from: reversed ? to : from,
    to: reversed ? from : to,
    fromPort: port(reversed ? 'end-glue-point' : 'start-glue-point'),
    toPort: port(reversed ? 'start-glue-point' : 'end-glue-point'),
    routing: ROUTING[attr(element, NS.draw, 'type') ?? 'standard'] ?? 'orthogonal',
    label: plain(element, reader),
    style: 'arrow',
    waypoints: [],
    data: readData(element),
  });
}

// Writing

/** Placement attributes: coordinates, or a transform when turned. */
function placementAt(o, dx, dy) {
  const w = Math.max(0, o.w);
  const h = Math.max(0, o.h);
  if (!o.rotation) return { 'svg:x': cm(o.x + dx), 'svg:y': cm(o.y + dy), 'svg:width': cm(w), 'svg:height': cm(h) };
  const angle = (o.rotation * Math.PI) / 180;
  const cx = o.x + dx + w / 2;
  const cy = o.y + dy + h / 2;
  const tx = cx - (Math.cos(angle) * (w / 2) - Math.sin(angle) * (h / 2));
  const ty = cy - (Math.sin(angle) * (w / 2) + Math.cos(angle) * (h / 2));
  return { 'svg:width': cm(w), 'svg:height': cm(h), 'draw:transform': `rotate (${Number((-angle).toFixed(12))}) translate (${cm(tx)} ${cm(ty)})` };
}

/** The text and paragraph properties of a node's text look. */
function lookProperties(given) {
  const look = given ?? {};
  const pt = (look.size ?? 13) * 0.75;
  return {
    paragraph: {
      'fo:text-align': { left: 'start', right: 'end', justify: 'justify' }[look.align] ?? 'center',
      ...(look.lineSpacing ? { 'fo:line-height': `${Math.round(look.lineSpacing * 100)}%` } : {}),
      ...(look.paraSpacing ? { 'fo:margin-bottom': cm(look.paraSpacing) } : {}),
      ...(look.indent ? { 'fo:margin-left': cm(look.indent) } : {}),
    },
    text: {
      'fo:font-size': `${Math.round(pt * 10) / 10}pt`, 'fo:color': look.color ?? '#222222', 'fo:font-family': look.font ?? 'Liberation Sans',
      ...(look.bold ? { 'fo:font-weight': 'bold' } : {}), ...(look.italic ? { 'fo:font-style': 'italic' } : {}),
      ...(look.underline || look.double ? { 'style:text-underline-style': 'solid', 'style:text-underline-type': look.double ? 'double' : 'single', 'style:text-underline-color': 'font-color' } : {}),
      ...(look.strike ? { 'style:text-line-through-style': 'solid' } : {}),
      ...(look.overline ? { 'style:text-overline-style': 'solid', 'style:text-overline-color': 'font-color' } : {}),
      ...(look.sup ? { 'style:text-position': 'super 58%' } : look.sub ? { 'style:text-position': 'sub 58%' } : {}),
      ...(look.shadow ? { 'fo:text-shadow': '1pt 1pt' } : {}), ...(look.outline ? { 'style:text-outline': 'true' } : {}),
      ...(look.smallcaps ? { 'fo:font-variant': 'small-caps' } : {}),
      ...(look.hyphenate ? { 'fo:hyphenate': 'true' } : {}),
    },
  };
}

/** The drawing's language as Draw keeps it, on the default style of its shapes: a language and a country, none for no checking. */
function languageStyle(language) {
  const m = /^([a-z]{2,3}|zxx)(?:-([A-Z]{2}))?$/.exec(language ?? '');
  if (!m) return null;
  return tag('style:default-style', { 'style:family': 'graphic' }, tag('style:text-properties', { 'fo:language': m[1], 'fo:country': m[2] ?? 'none' }));
}

function readLanguage(docs) {
  const root = (docs.styles ?? docs.content).documentElement;
  const style = kids(kid(root, NS.office, 'styles'), NS.style, 'default-style').find((d) => attr(d, NS.style, 'family') === 'graphic');
  const props = kid(style, NS.style, 'text-properties');
  const language = attr(props, NS.fo, 'language');
  const country = attr(props, NS.fo, 'country');
  if (!language || !/^([a-z]{2,3}|zxx)$/.test(language)) return {};
  return { language: country && /^[A-Z]{2}$/.test(country) ? `${language}-${country}` : language };
}

/**
 * @param {object} document Graphs' toJSON()
 * @param {{flat?: boolean}} options
 * @returns {{entries?: object[], text?: string, losses: Losses}}
 */
export function writeOdg(document, { flat = false, fileName = '' } = {}) {
  const losses = new Losses();
  const pages = Array.isArray(document.pages) && document.pages.length ? document.pages : [{ name: 'page1', nodes: document.nodes ?? [], edges: document.edges ?? [], objects: [], comments: document.meta?.comments ?? [] }];
  const styles = { ...DEFAULT_STYLES, ...(document.styles ?? {}) };
  const masterList = Array.isArray(document.masters) && document.masters.length ? document.masters : [{ name: 'Default', nodes: [], edges: [], objects: [] }];
  const all = [...pages, ...masterList].flatMap((p) => [...(p.nodes ?? []), ...(p.objects ?? [])]);

  // One page size for every page: the one Page Properties gave, or one holding the largest drawing.
  const fixed = Number(document.meta?.page?.w) >= 10 && Number(document.meta?.page?.h) >= 10 ? document.meta.page : null;
  const dx = fixed ? 0 : -Math.min(0, ...all.map((n) => n.x - MARGIN));
  const dy = fixed ? 0 : -Math.min(0, ...all.map((n) => n.y - MARGIN));
  const width = fixed ? Number(fixed.w) : Math.max(200, ...all.map((n) => n.x + n.w + dx + MARGIN));
  const height = fixed ? Number(fixed.h) : Math.max(200, ...all.map((n) => n.y + n.h + dy + MARGIN));
  const margins = fixed ? { l: 0, t: 0, r: 0, b: 0, ...fixed.margins } : { l: 0, t: 0, r: 0, b: 0 };

  // Styles of the pages go in content.xml, those of the masters in styles.xml, named apart.
  const automatic = new Map();
  const masterAutomatic = new Map();
  let sink = automatic;
  const style = (family, prefix, properties) => {
    const key = JSON.stringify([family, properties]);
    const name = sink === automatic ? prefix : `M${prefix}`;
    if (!sink.has(key)) {
      const count = [...sink.values()].filter((s) => s.attrs['style:name'].replace(/\d+$/, '') === name).length + 1;
      sink.set(key, tag('style:style', { 'style:name': `${name}${count}`, 'style:family': family }, properties));
    }
    return sink.get(key).attrs['style:name'];
  };
  const named = new Map();
  const pictures = new Map();
  const pictureHref = (resource) => {
    const m = /^data:([\w/+.-]+);base64,(.*)$/.exec(String(resource ?? ''));
    if (!m) return null;
    if (!pictures.has(resource)) {
      const extension = Object.entries(MEDIA_TYPES).find(([ext, type]) => type === m[1] && KEPT_PICTURES.has(ext))?.[0] ?? 'png';
      pictures.set(resource, { name: `Pictures/image${pictures.size + 1}.${extension}`, data: fromBase64(m[2]), mediaType: m[1] });
    }
    return pictures.get(resource).name;
  };
  const paragraphFor = (look) => {
    const p = lookProperties(look);
    return style('paragraph', 'P', [tag('style:paragraph-properties', p.paragraph), tag('style:text-properties', p.text)]);
  };
  const listStyle = (kind) => {
    const key = `list:${kind}`;
    if (!sink.has(key)) {
      const place = tag('style:list-level-properties', { 'text:min-label-width': cm(20) });
      const level = kind === 'number' ? tag('text:list-level-style-number', { 'text:level': '1', 'style:num-format': '1', 'style:num-suffix': '.' }, place)
        : tag('text:list-level-style-bullet', { 'text:level': '1', 'text:bullet-char': '\u2022' }, place);
      sink.set(key, tag('text:list-style', { 'style:name': `${sink === automatic ? '' : 'M'}L${kind === 'number' ? 1 : 2}` }, level));
    }
    return sink.get(key).attrs['style:name'];
  };
  // A field goes as LibreOffice's field element, showing its value on the page it is on.
  const lineXml = (line, at) => (hasTextFields(line)
    ? fieldParts(line).map((p, i) => (p.field ? fieldXml(p, at) : odfText(p.text, i === 0)))
    : odfText(line));
  const textOf = (text, look, at = {}) => {
    const paragraph = paragraphFor(look);
    const lines = String(text ?? '').split('\n').map((line) => tag('text:p', { 'text:style-name': paragraph }, lineXml(line, at)));
    if (!look?.list || !text) return lines;
    return tag('text:list', { 'text:style-name': listStyle(look.list) }, lines.map((p) => tag('text:list-item', {}, p)));
  };
  // Sounds and films go into the package as they are; a link stays a link.
  const media = new Map();
  const mediaHref = (o) => {
    const m = cleanMedia(o.media);
    if (m.link) return m.link;
    const data = pictureBytes(m.resource);
    if (!data) { losses.add('Sounds and films whose file was missing'); return null; }
    if (flat) { losses.add('Sounds and films, which a flat file cannot hold'); return null; }
    if (!media.has(m.resource)) media.set(m.resource, { name: `Media/media${media.size + 1}.${Object.entries(SOUND_TYPES).find(([, t]) => t === m.mime)?.[0] ?? 'bin'}`, data, mediaType: m.mime });
    return media.get(m.resource).name;
  };
  // A table as Draw keeps it: a frame holding table:table, its columns and rows sized, merged cells spanned, each cell's text.
  const tableXml = (o, at) => {
    const columnStyle = (share) => style('table-column', 'co', [tag('style:table-column-properties', { 'style:column-width': cm(o.w * share) })]);
    const rowStyle = (share) => style('table-row', 'ro', [tag('style:table-row-properties', { 'style:row-height': cm(o.h * share) })]);
    const line = o.line?.style === 'none' ? 'none' : `${cm(o.line?.width ?? 1)} solid ${o.line?.color ?? '#333333'}`;
    const cell = style('table-cell', 'ce', [tag('style:graphic-properties', o.fillLook?.type === 'solid' ? { 'draw:fill': 'solid', 'draw:fill-color': o.fillLook.color } : { 'draw:fill': 'none' }),
      tag('style:table-cell-properties', { 'fo:border': line, 'fo:padding': '0.1cm' })]);
    const look = { ...(o.textLook ?? {}), align: 'left' };
    return tag('table:table', {
      'table:use-first-row-styles': o.header ? 'true' : null, 'table:use-banding-rows-styles': o.banded ? 'true' : null, 'table:use-first-column-styles': o.firstCol ? 'true' : null,
    },
    colShares(o).map((share) => tag('table:table-column', { 'table:style-name': columnStyle(share) })),
    rowShares(o).map((share, r) => tag('table:table-row', { 'table:style-name': rowStyle(share), 'table:default-cell-style-name': cell },
      Array.from({ length: o.cols }, (_, c) => {
        const merge = mergeAt(o, r, c);
        if (merge && (merge.top !== r || merge.left !== c)) return tag('table:covered-table-cell', {});
        return tag('table:table-cell', {
          'table:number-columns-spanned': merge ? String(merge.right - merge.left + 1) : null,
          'table:number-rows-spanned': merge ? String(merge.bottom - merge.top + 1) : null,
        }, textOf(o.cells[r]?.[c] ?? '', (o.header && r === 0) || (o.firstCol && c === 0) ? { ...look, bold: true } : look, at));
      }))));
  };
  // Connector ids name shapes across one page; numbered in writing order, so the same drawing gives the same bytes.
  const odfIds = new Map();
  const odfId = (id) => { if (!odfIds.has(id)) odfIds.set(id, `shape${odfIds.size + 1}`); return odfIds.get(id); };

  // A background as Draw keeps it: the page's area filled with a colour, or with a picture stretched over it.
  const fillImages = new Map();
  const backgroundStyle = (background) => {
    if (background?.type === 'solid' && /^#[0-9a-f]{6}$/i.test(background.color ?? '')) {
      return style('drawing-page', 'dp', [tag('style:drawing-page-properties', { 'draw:fill': 'solid', 'draw:fill-color': background.color, 'draw:background-size': 'full' })]);
    }
    if (background?.type === 'image') {
      const href = pictureHref(background.resource);
      if (!href) return null;
      if (!fillImages.has(href)) {
        const name = `Background_${fillImages.size + 1}`;
        fillImages.set(href, name);
        named.set(`fill-image:${name}`, tag('draw:fill-image', { 'draw:name': name, 'xlink:href': href, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad' }));
      }
      return style('drawing-page', 'dp', [tag('style:drawing-page-properties', { 'draw:fill': 'bitmap', 'draw:fill-image-name': fillImages.get(href), 'style:repeat': 'stretch', 'draw:background-size': 'full' })]);
    }
    return null;
  };
  const masterName = (page) => masterNameOf(masterList.find((m) => m.name === page.master)?.name ?? masterList[0].name);

  /** What a page or a master holds, as the elements of its draw:page or style:master-page. */
  const sheet = (page, at, onMaster) => {
    const nodes = page.nodes ?? [];
    const edges = page.edges ?? [];
    const objects = page.objects ?? [];
    const shapes = nodes.map((node) => {
      if (node.container) losses.add('Containers, written as plain shapes');
      const look = styles[node.style] ?? styles.default;
      const o = {
        id: node.id, kind: 'shape', shape: node.shape === 'custom' && node.geometry ? 'custom' : node.shape, geometry: node.geometry, mods: node.mods,
        // A closed container is written open, round the shapes it holds, as Draw closes none.
        x: node.x, y: node.y, w: (node.collapsed && node.expandedSize?.w) || node.w, h: (node.collapsed && node.expandedSize?.h) || node.h, rotation: node.rotation ?? 0, flipH: node.flipH, flipV: node.flipV,
        name: node.name, title: node.title, description: node.description,
        fillLook: node.fillLook ?? (look.fill === 'none' ? { type: 'none' } : { type: 'solid', color: look.fill }),
        line: node.line ?? (look.stroke === 'none' ? { style: 'none' } : { color: look.stroke, width: look.strokeWidth ?? 2 }),
        shadow: node.shadow, textLook: { anchor: node.textLook?.valign ?? 'middle', padding: 4 },
      };
      const shape = writeOdfDrawing(o, {
        style: (x) => style('graphic', 'gr', [tag('style:graphic-properties', { ...graphicProperties(x, { len: cm, named: (k, n, xml) => named.set(`${k}:${n}`, xml) }), 'draw:auto-grow-height': 'false' })]),
        placement: (x) => placementAt(x, dx, dy), len: cm, picture: pictureHref, odfId,
        text: () => textOf(node.text, node.textLook, at),
      });
      if (!shape) { losses.add('Shapes that could not be written, left out'); return null; }
      shape.attrs['draw:text-style-name'] = paragraphFor(node.textLook);
      shape.attrs['draw:layer'] = node.layer ?? 'layout';
      shape.attrs['grt:data'] = dataText(node.data);
      // A node's link wraps it, as ODF links a shape.
      return typeof node.link === 'string' && node.link !== '' ? tag('draw:a', { 'xlink:type': 'simple', 'xlink:href': node.link }, shape) : shape;
    });
    const controls = [];
    const hiding = new Set();
    const elementOf = (object, among) => {
      const o = { ...object, ...(object.kind === 'image' && pictureBytes(object.resource) ? { natural: naturalSize(pictureBytes(object.resource)) } : {}),
        // A redaction keeps the name a file knows it by, whatever it was called since.
        ...(object.redaction && !REDACTION_NAME.test(object.name ?? '') ? { name: `${object.kind === 'path' ? 'Freeform' : 'Rectangle'}RedactionShape` } : {}) };
      if (object.kind === 'image' && object.crop && !o.natural) losses.add('Crops of pictures that do not say their size, such as SVG');
      const graphic = (x) => style('graphic', 'gr', [tag('style:graphic-properties', { ...graphicProperties(x, { len: cm, named: (k, n, xml) => named.set(`${k}:${n}`, xml) }, { line: { color: '#333333', width: 2 }, fill: { type: 'solid', color: '#729fcf' } }) })]);
      let element;
      if (o.kind === 'table') {
        element = tag('draw:frame', { 'draw:style-name': style('graphic', 'gr', [tag('style:graphic-properties', { 'draw:stroke': 'none', 'draw:fill': 'none', 'draw:shadow': 'hidden' })]), ...placementAt(o, dx, dy), 'draw:name': o.name ?? null }, tableXml(o, at),
          o.title ? tag('svg:title', {}, o.title) : null, o.description ? tag('svg:desc', {}, o.description) : null);
      } else if (o.kind === 'control' && onMaster) {
        losses.add('Form controls on a master page, which Draw keeps on pages only');
      } else if (o.kind === 'control') {
        const id = `control${controls.length + 1}`;
        controls.push({ id, control: o.control });
        element = tag('draw:control', { 'draw:style-name': style('graphic', 'gr', [tag('style:graphic-properties', { 'draw:fill': 'none', 'draw:stroke': 'none' })]), 'draw:name': o.name ?? null, ...placementAt(o, dx, dy), 'draw:control': id });
      } else {
        element = writeOdfDrawing(o, {
          style: graphic, placement: (x) => placementAt(x, dx, dy), len: cm, picture: pictureHref, odfId, media: mediaHref,
          child: (c, group) => elementOf(c, group.children),
          connectorPoints: (c) => connectorPoints(c, among).map((q) => ({ x: q.x + dx, y: q.y + dy })),
          // Text along a path, and any other drawing's text, is written with its fields.
          text: (x) => (typeof x.text === 'string' && x.text ? textOf(x.text, x.textLook, at) : null),
        });
        if (!element) losses.add(['chart', 'formula'].includes(o.kind) ? 'Charts and formulas, which Graphs writes to ODG only as their pictures in an export' : 'Drawings that could not be written, left out');
      }
      return element;
    };
    const drawn = [...objects].sort((a, b) => (a.z ?? 0) - (b.z ?? 0)).map((o) => {
      const element = elementOf(o, objects);
      if (element) element.attrs['draw:layer'] = o.layer ?? (o.kind === 'control' ? 'controls' : 'layout');
      if (element && redacts(o)) hiding.add(element);
      return element;
    });
    const forms = writeOdfForms(page.forms ?? [], controls, '', { picture: pictureHref, design: document.meta?.formOptions?.openInDesign !== false, autoFocus: document.meta?.formOptions?.autoFocus === true });
    const comments = (page.comments ?? []).filter((c) => typeof c?.text === 'string' && c.text !== '').map((c) => tag('officeooo:annotation', {
      'svg:x': cm((c.x ?? 0) + dx), 'svg:y': cm((c.y ?? 0) + dy), 'svg:width': cm(160), 'svg:height': cm(80),
    }, String(c.text).split('\n').map((line) => tag('text:p', {}, odfText(line)))));
    const byId = new Map(nodes.map((node) => [node.id, node]));
    // Made when a connector needs it, so a page or master without one gets no style it does not use.
    const connectorStyle = () => style('graphic', 'gr', [tag('style:graphic-properties', {
      'draw:stroke': 'solid', 'svg:stroke-color': '#333333', 'svg:stroke-width': cm(2),
      'draw:marker-end': 'Arrow', 'draw:marker-end-width': cm(10), 'draw:fill': 'none', 'draw:shadow': 'hidden',
    })]);
    const connectors = edges.map((edge) => {
      const from = byId.get(edge.from);
      const to = byId.get(edge.to);
      if (!from || !to) {
        losses.add('Lines whose ends are missing, left out');
        return null;
      }
      if ((edge.waypoints ?? []).length > 0) losses.add('Bends placed by hand, routed again');
      const glue = (port) => (GLUE.includes(port) ? String(GLUE.indexOf(port)) : null);
      return tag('draw:connector', {
        'grt:data': dataText(edge.data), 'draw:style-name': connectorStyle(), 'draw:text-style-name': paragraphFor(null), 'draw:type': CONNECTOR[edge.routing] ?? 'standard',
        'svg:x1': cm(from.x + from.w / 2 + dx), 'svg:y1': cm(from.y + from.h / 2 + dy),
        'svg:x2': cm(to.x + to.w / 2 + dx), 'svg:y2': cm(to.y + to.h / 2 + dy),
        'draw:start-shape': odfId(edge.from), 'draw:start-glue-point': glue(edge.fromPort),
        'draw:end-shape': odfId(edge.to), 'draw:end-glue-point': glue(edge.toPort),
      }, edge.label ? textOf(edge.label, null) : null);
    });
    for (const c of connectors) if (c) c.attrs['draw:layer'] = 'layout';
    // What a master holds is on Draw's layer for it.
    if (onMaster) for (const e of [...drawn, ...shapes, ...connectors]) if (e) e.attrs['draw:layer'] = 'backgroundobjects';
    // Redactions come last, over the shapes and connectors they hide.
    const over = drawn.filter((e) => hiding.has(e));
    const under = drawn.filter((e) => !hiding.has(e));
    return onMaster ? [under, shapes, connectors, over] : [forms, under, shapes, connectors, over, comments];
  };

  const drawPages = pages.map((page, pageIndex) => tag('draw:page', {
    'draw:name': page.name ?? `page${pageIndex + 1}`, 'draw:style-name': backgroundStyle(page.background), 'draw:master-page-name': masterName(page),
  }, sheet(page, { number: pageIndex + 1, count: pages.length, name: page.name ?? `Page ${pageIndex + 1}`, fileName }, false)));
  sink = masterAutomatic;
  const masterPages = masterList.map((m) => {
    const name = masterNameOf(m.name);
    return tag('style:master-page', {
      'style:name': name, 'style:display-name': name === m.name ? null : m.name, 'style:page-layout-name': fixed ? 'PM1' : 'PMfit', 'draw:style-name': backgroundStyle(m.background),
    }, sheet(m, { number: null, count: pages.length, fileName }, true));
  });
  sink = automatic;

  const namespaces = { ...ROOT_NAMESPACES, 'xmlns:officeooo': OFFICEOOO, 'xmlns:form': NS.form, 'xmlns:formx': FORMX, 'xmlns:grt': GRT, 'office:version': ODF_VERSION };
  const settings = viewSettings(document.meta, dx, dy);
  const markers = tag('office:styles', {}, languageStyle(document.meta?.language),
    named.has('marker:Arrow') ? null : tag('draw:marker', { 'draw:name': 'Arrow', 'svg:viewBox': '0 0 20 30', 'svg:d': 'M10 0l-10 30h20z' }),
    [...named.values()]);
  // A page that fits the drawing is named so, to be read back as one; LibreOffice keeps it at the size it has.
  const layout = tag('style:page-layout', { 'style:name': fixed ? 'PM1' : 'PMfit' }, tag('style:page-layout-properties', {
    'fo:margin-top': cm(margins.t), 'fo:margin-bottom': cm(margins.b), 'fo:margin-left': cm(margins.l), 'fo:margin-right': cm(margins.r),
    'fo:page-width': cm(width), 'fo:page-height': cm(height), 'style:print-orientation': width >= height ? 'landscape' : 'portrait',
  }));
  const masters = tag('office:master-styles', {}, layerSet(document.layers), masterPages);
  const body = tag('office:body', {}, tag('office:drawing', {}, drawPages));

  if (flat) {
    if (pictures.size) losses.add('Pictures, which a flat file does not carry');
    if (document.versions?.length) losses.add('Versions, which a flat file cannot hold');
    // LibreOffice reads the set's name as a prefixed name, so the ooo namespace is declared.
    const root = tag('office:document', { ...namespaces, 'xmlns:config': CONFIG, 'xmlns:ooo': 'http://openoffice.org/2004/office', 'office:mimetype': MIMETYPES.graphics },
      tag('office:settings', {}, settings), markers, tag('office:automatic-styles', {}, layout, [...masterAutomatic.values()], [...automatic.values()]), masters, body);
    return { text: xmlDocument(root), losses };
  }
  const styleDoc = tag('office:document-styles', namespaces, markers, tag('office:automatic-styles', {}, layout, [...masterAutomatic.values()]), masters);
  const content = tag('office:document-content', namespaces, tag('office:automatic-styles', {}, [...automatic.values()]), body);
  return {
    entries: odfPackage(MIMETYPES.graphics, [
      { name: 'content.xml', data: xmlDocument(content), mediaType: 'text/xml' },
      { name: 'styles.xml', data: xmlDocument(styleDoc), mediaType: 'text/xml' },
      {
        name: 'settings.xml',
        data: xmlDocument(tag('office:document-settings', {
          'xmlns:office': NS.office, 'xmlns:config': CONFIG, 'xmlns:ooo': 'http://openoffice.org/2004/office', 'office:version': ODF_VERSION,
        }, tag('office:settings', {}, settings))),
        mediaType: 'text/xml',
      },
      ...[...pictures.values()].map((p) => ({ name: p.name, data: p.data, mediaType: p.mediaType })),
      ...[...media.values()].map((m) => ({ name: m.name, data: m.data, mediaType: m.mediaType, store: true })),
      ...versionFiles(document.versions),
    ]),
    losses,
  };
}

/** A master's name as a style name, as LibreOffice writes one: what is not a letter, a digit or one of _.- in its hex code between underscores. */
const masterNameOf = (name) => String(name).replace(/[^A-Za-z0-9_.-]/g, (c) => `_${c.codePointAt(0).toString(16)}_`);

/** draw:layer-set: Draw's own layers first, then the drawing's, each with how it shows and prints and whether it is locked. */
function layerSet(list) {
  const layers = Array.isArray(list) ? list : [];
  const own = (name) => layers.find((l) => l?.name === name) ?? { name };
  return tag('draw:layer-set', {}, [...DRAW_LAYERS.map(own), ...layers.filter((l) => l?.name && !DRAW_LAYERS.includes(l.name))].map((l) => {
    const display = Object.entries(DISPLAY).find(([, [hidden, noPrint]]) => hidden === Boolean(l.hidden) && noPrint === Boolean(l.noPrint))[0];
    return tag('draw:layer', { 'draw:name': l.name, 'draw:display': display === 'always' ? null : display, 'draw:protected': l.locked ? 'true' : null },
      l.title ? tag('svg:title', {}, l.title) : null, l.description ? tag('svg:desc', {}, l.description) : null);
  }));
}

/** The bytes of a picture kept as a data address. */
function pictureBytes(resource) {
  const m = /^data:[\w/+.-]+;base64,(.*)$/.exec(String(resource ?? ''));
  return m ? fromBase64(m[1]) : null;
}

export { DEFAULT_STYLES as ODG_STYLES };
