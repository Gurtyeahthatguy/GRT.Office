/** SVG, JSON and PNG. */

import { shownEnds } from './containers.js';
import { routeEdge, pathData, edgePorts, labelPoint, drawnPoints } from './routing.js';
import { pagePaths, drawingSvg } from './core/draw/render.js';
import { redacts } from './core/draw/objects.js';
import { chartSvg } from './core/charts.js';
import { ownChartSpec } from './core/formats/chart-object.js';
import { mathSvg } from './core/math.js';
import { svgToPrimitives } from './core/svg-primitives.js';
import { svgPrimitives } from './core/images/svg-print.js';
import { fromBase64, toBase64 } from './core/formats/odf.js';
import { readPicture } from './core/images/picture-file.js';

const METAFILE_URL = /^data:image\/x-(emf|wmf|emz|wmz);base64,(.*)$/;
const shownPictures = new Map();

/** What the window draws for a picture: a Windows metafile as GRT's SVG of it once read, null until then, others as they are. */
export function pictureShown(resource) {
  return METAFILE_URL.test(resource ?? '') ? shownPictures.get(resource) || null : resource;
}

/** The metafiles of a drawing's pages and masters not read yet. */
export function unreadPictures(model) {
  const out = new Set();
  const visit = (objects, depth) => {
    for (const o of objects ?? []) {
      if (o?.kind === 'image' && METAFILE_URL.test(o.resource ?? '') && !shownPictures.has(o.resource)) out.add(o.resource);
      if (o?.children && depth < 32) visit(o.children, depth + 1);
    }
  };
  for (const page of [...(model.pages ?? []), ...(model.masters ?? [])]) {
    visit(page.objects, 0);
    visit([{ kind: page.background?.type, resource: page.background?.resource }], 0);
  }
  return [...out];
}

/** Reads metafiles as GRT draws them, kept for drawing; one that cannot be read stays a grey frame. */
export async function readPictures(resources) {
  for (const resource of resources) {
    if (shownPictures.has(resource)) continue;
    shownPictures.set(resource, '');
    const [, extension, data] = METAFILE_URL.exec(resource);
    try {
      const picture = await readPicture(fromBase64(data), `picture.${extension}`);
      if (picture.type === 'image/svg+xml') shownPictures.set(resource, `data:image/svg+xml;base64,${toBase64(picture.bytes)}`);
    } catch { /* Left as a frame. */ }
  }
}

/** What Graphs draws itself among its drawing objects: charts and formulas, filling their boxes. */
export function customKind(o) {
  const fill = (svg) => svg.replace(/<svg ([^>]*?)width="[^"]*" height="[^"]*"/, `<svg $1width="${o.w}" height="${o.h}" preserveAspectRatio="xMidYMid meet"`);
  if (o.kind === 'chart') return { defs: '', content: fill(chartSvg(ownChartSpec(o), { width: o.w, height: o.h, background: '#ffffff', text: '#222222' })) };
  if (o.kind === 'formula') {
    const svg = mathSvg({ tex: o.tex ?? '', mathml: o.mathml, display: true, format: o.format });
    return { defs: '', content: svg ? fill(svg) : `<text x="4" y="20" font-size="14">${String(o.tex ?? '').replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))}</text>` };
  }
  return null;
}


const escape = (value) => String(value ?? '')
  .replace(/[<>&"']/g, (c) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
  }[c]));

const round = (value) => Math.round(value * 100) / 100;

/** What a drawing object of Graphs looks like with no line or area of its own. */
const OBJECT_DEFAULTS = { line: { color: '#333333', width: 2 }, fill: { type: 'solid', color: '#729fcf' } };

/** The drawing's extent, with room to breathe. */
export function bounds(model, padding = 20) {
  const things = [...model.nodes.filter((n) => !n.hidden), ...(model.objects ?? [])];
  if (things.length === 0) {
    return { x: 0, y: 0, width: 200, height: 200 };
  }

  const points = things.flatMap((n) => {
    const angle = ((n.rotation ?? 0) * Math.PI) / 180;
    const w = (Math.abs(n.w * Math.cos(angle)) + Math.abs(n.h * Math.sin(angle))) / 2;
    const h = (Math.abs(n.w * Math.sin(angle)) + Math.abs(n.h * Math.cos(angle))) / 2;
    return [{ x: n.x + n.w / 2 - w, y: n.y + n.h / 2 - h }, { x: n.x + n.w / 2 + w, y: n.y + n.h / 2 + h }];
  });
  for (const edge of model.edges ?? []) {
    const ends = shownEnds(model, edge);
    if (ends) points.push(...drawnPoints(routeEdge(edge, ends.from, ends.to), edge.routing, edgePorts(edge, ends.from, ends.to)));
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);

  const minX = Math.min(...xs) - padding;
  const minY = Math.min(...ys) - padding;

  return {
    x: minX,
    y: minY,
    width: Math.max(...xs) - minX + padding,
    height: Math.max(...ys) - minY + padding,
  };
}

/** What an export covers: the page itself when it is asked for and has a size of its own, else what is drawn. */
function extent(model, page) {
  const frame = page ? model.pageFrame() : null;
  return frame?.fixed ? { x: frame.x, y: frame.y, width: frame.w, height: frame.h } : bounds(model);
}

/** A node as a drawing object: its shape, place and its style's fill and outline. */
export function nodeObject(node, style = {}) {
  return {
    id: node.id, kind: 'shape', shape: node.shape, ...(node.geometry ? { geometry: node.geometry } : {}), x: node.x, y: node.y, w: node.w, h: node.h, rotation: node.rotation ?? 0,
    ...(node.mods ? { mods: node.mods } : {}), ...(node.flipH ? { flipH: true } : {}), ...(node.flipV ? { flipV: true } : {}),
    fillLook: node.fillLook ?? (style.fill === 'none' ? { type: 'none' } : { type: 'solid', color: style.fill ?? '#ffffff' }),
    line: node.line ?? (style.stroke === 'none' ? { style: 'none' } : { color: style.stroke ?? '#333333', width: style.strokeWidth ?? 2 }),
    ...(node.shadow ? { shadow: true } : {}),
  };
}

/** The outline of one node, as SVG paths where it sits. */
export function shapeMarkup(node, style) {
  return pagePaths(nodeObject(node, style)).map((p) => `<path d="${p.d}" fill="${escape(p.fill ?? 'none')}" stroke="${escape(p.stroke ?? 'none')}" stroke-width="${round(p.strokeWidth)}"${p.dash ? ` stroke-dasharray="${p.dash}"` : ''} fill-rule="evenodd"/>`).join('');
}

/** The SVG attributes of a node's text look: weight, slant, lines, size, colour and alignment. */
export function textAttributes(look = {}) {
  const decoration = [look.underline || look.double ? 'underline' : null, look.strike ? 'line-through' : null, look.overline ? 'overline' : null].filter(Boolean).join(' ');
  const anchor = { left: 'start', right: 'end' }[look.align] ?? 'middle';
  return {
    anchor,
    size: look.size ?? 13,
    attrs: `text-anchor="${anchor}" font-family="${escape(look.font ?? 'sans-serif')}" font-size="${look.size ?? 13}" fill="${escape(look.color ?? '#222222')}"`
      + `${look.bold ? ' font-weight="700"' : ''}${look.italic ? ' font-style="italic"' : ''}${decoration ? ` text-decoration="${decoration}"` : ''}`
      + `${look.smallcaps ? ' font-variant="small-caps"' : ''}${look.outline ? ' stroke="#222222" stroke-width="0.6" fill-opacity="0"' : ''}`,
  };
}

// Where a word may break, by the hyphenation patterns of the drawing's language, once the program has read them.
let breakWord = null;
/** Tools › Language › Hyphenation: the places a word may break, given as a function of the word, or none. */
export function useBreaks(fn) { breakWord = typeof fn === 'function' ? fn : null; }

/** A node's lines with what its list puts before each paragraph. */
export function listedLines(node) {
  const look = node.textLook ?? {};
  const paragraphs = String(node.text ?? '').split('\n');
  const marked = look.list ? paragraphs.map((p, i) => `${look.list === 'number' ? `${i + 1}.` : '•'} ${p}`).join('\n') : node.text;
  return textLines(marked, node.w - (look.indent ?? 0), look.hyphenate ? { breaks: breakWord } : {});
}

/**
 * Text inside a node, wrapped crudely by character count; with hyphenation a word that does not fit is broken where it may,
 * and one longer than a line where the line ends.
 */
export function textLines(text, width, { breaks = undefined } = {}) {
  if (!text) return [];
  const perLine = Math.max(Math.floor(width / 7.2), 4);
  const lines = [];
  const hyphenate = breaks !== undefined;

  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (let word of paragraph.split(/\s+/)) {
      if (hyphenate) {
        // The places are found in the whole word, as patterns work on whole words, and counted on from each break.
        let all = (word.length > perLine && breaks?.(word)) || [];
        for (let guard = 0; guard < 200 && (line ? line.length + 1 : 0) + word.length > perLine; guard += 1) {
          const room = perLine - (line ? line.length + 1 : 0) - 1;
          const places = all.filter((at) => at <= room && at > 0);
          const at = places.length ? Math.max(...places) : !line && word.length > perLine ? Math.max(1, perLine - 1) : 0;
          // A word with no place to break that fits a line of its own starts the next one.
          if (!at) { if (!line) break; lines.push(line); line = ''; continue; }
          lines.push(`${line ? `${line} ` : ''}${word.slice(0, at)}-`);
          line = '';
          word = word.slice(at);
          all = all.map((x) => x - at);
        }
      }
      if (line && (line + ' ' + word).length > perLine) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    lines.push(line);
  }

  return lines;
}

/**
 * The whole drawing as a standalone SVG document.
 * @param {GraphModel} model
 * @param {{page?: boolean}} options page: the paper's own extent, when the page has a size
 * @returns {string}
 */
export function toSvg(model, { page = false } = {}) {
  const box = extent(model, page);
  const parts = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${round(box.width)}" `
    + `height="${round(box.height)}" viewBox="${round(box.x)} ${round(box.y)} `
    + `${round(box.width)} ${round(box.height)}">`,
  );

  const objects = [...(model.objects ?? [])].sort((p, q) => (p.z ?? 0) - (q.z ?? 0));
  const drawObject = (o) => {
    const turn = o.rotation ? ` rotate(${round(o.rotation)} ${round(o.w / 2)} ${round(o.h / 2)})` : '';
    parts.push(`<g transform="translate(${round(o.x)} ${round(o.y)})${turn}">${drawingSvg(o, { objects: model.objects, image: (x) => pictureShown(x.resource), custom: customKind, idPrefix: `x${parts.length}`, defaults: OBJECT_DEFAULTS })}</g>`);
  };
  // Drawing objects first, under the connectors and nodes, as the canvas shows them; redactions last, over what they hide.
  objects.filter((o) => !redacts(o)).forEach(drawObject);

  // One arrowhead definition, referenced by every connector.
  parts.push(
    '<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" '
    + 'markerHeight="6" orient="auto-start-reverse">'
    + '<path d="M 0 0 L 10 5 L 0 10 z" fill="#333333"/></marker></defs>',
  );

  for (const edge of model.edges) {
    // A dangling edge is simply not drawn; one into a closed container ends at the container.
    const ends = shownEnds(model, edge);
    if (!ends) continue;
    const { from, to } = ends;

    const points = routeEdge(edge, from, to);
    const ports = edgePorts(edge, from, to);
    parts.push(
      `<path d="${pathData(points, edge.routing, ports)}" fill="none" stroke="#333333" `
      + 'stroke-width="2" marker-end="url(#a)"/>',
    );

    if (edge.label) {
      const middle = labelPoint(points, edge.routing, ports);
      parts.push(
        `<text x="${round(middle.x)}" y="${round(middle.y - 6)}" text-anchor="middle" `
        + `font-family="sans-serif" font-size="12" fill="#333333">${escape(edge.label)}</text>`,
      );
    }
  }

  for (const node of model.nodes) {
    if (node.hidden) continue;
    const style = model.styles[node.style] ?? model.styles.default ?? {};
    parts.push(shapeMarkup(node, style));
    const look = node.textLook ?? {};
    const text = textAttributes(look);
    const lines = listedLines(node);
    const step = text.size * 1.15 * (look.lineSpacing ?? 1);
    const middle = look.valign === 'top' ? node.y + text.size + 4 : look.valign === 'bottom' ? node.y + node.h - (lines.length - 1) * step - 6 : node.y + node.h / 2 - ((lines.length - 1) * step) / 2 + text.size * 0.38;
    const x = text.anchor === 'start' ? node.x + 6 + (look.indent ?? 0) : text.anchor === 'end' ? node.x + node.w - 6 : node.x + node.w / 2;
    lines.forEach((line, i) => {
      parts.push(`<text x="${round(x)}" y="${round(middle + i * step)}" ${text.attrs}>${escape(line)}</text>`);
    });
  }

  objects.filter(redacts).forEach(drawObject);
  parts.push('</svg>');

  // Joined with newlines and nothing else.
  return `${parts.join('\n')}\n`;
}

/**
 * The model as JSON.
 * @param {GraphModel} model
 * @param {{logicOnly?: boolean}} [options]
 */
export function toJson(model, options = {}) {
  if (!options.logicOnly) {
    return `${JSON.stringify(model.toJSON(), null, 2)}\n`;
  }

  const document = {
    version: model.toJSON().version,
    type: 'graphs',
    nodes: model.nodes.map((node) => ({
      id: node.id,
      text: node.text,
      data: node.data,
    })),
    edges: model.edges.map((edge) => ({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      label: edge.label,
      data: edge.data,
    })),
  };

  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * Rasterises the SVG.
 * @param {string} svg
 * @param {number} scale
 * @returns {Promise<Uint8Array>} PNG bytes
 */
export async function toPng(svg, scale = 2) {
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);

  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('The drawing could not be rasterised'));
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(Math.round(image.width * scale), 1);
    canvas.height = Math.max(Math.round(image.height * scale), 1);

    const context = canvas.getContext('2d');
    // White rather than transparent.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The arrow at the end of a connector as the marker on screen draws it: 12 pixels long and wide, its tip just past the last point. */
function arrowHead(points) {
  const end = points[points.length - 1];
  const from = points.findLast((p) => Math.hypot(p[0] - end[0], p[1] - end[1]) > 0.01);
  if (!from) return null;
  const length = Math.hypot(end[0] - from[0], end[1] - from[1]);
  const [ux, uy] = [(end[0] - from[0]) / length, (end[1] - from[1]) / length];
  const at = (along, aside) => `${Math.round((end[0] + ux * along - uy * aside) * 100) / 100} ${Math.round((end[1] + uy * along + ux * aside) * 100) / 100}`;
  return `M ${at(-10.8, -6)} L ${at(1.2, 0)} L ${at(-10.8, 6)} Z`;
}

/**
 * The drawing as primitives for the shared print engine.
 * @param {GraphModel} model
 * @returns {{width: number, height: number, primitives: Object[]}}
 */
export function toPrintPage(model, { page = false } = {}) {
  const box = extent(model, page);
  const primitives = [];
  // Shift so the drawing starts at the page origin.
  const ox = -box.x;
  const oy = -box.y;

  const objects = [...(model.objects ?? [])].sort((p, q) => (p.z ?? 0) - (q.z ?? 0));
  const drawObject = (o) => {
    const at = { ...o, x: o.x + ox, y: o.y + oy };
    // What has pictures, cells or words within it, or is turned or mirrored, is printed as the page draws it.
    if (['group', 'table', 'control', 'media'].includes(o.kind) || (['image', 'chart', 'formula'].includes(o.kind) && (o.rotation || o.flipH || o.flipV))) {
      const turn = o.rotation ? ` rotate(${o.rotation} ${o.w / 2} ${o.h / 2})` : '';
      const drawn = drawingSvg(o, { objects: model.objects, image: (x) => pictureShown(x.resource), custom: customKind, idPrefix: 'p', defaults: OBJECT_DEFAULTS });
      primitives.push(...svgPrimitives(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box.width} ${box.height}"><g transform="translate(${at.x} ${at.y})${turn}">${drawn}</g></svg>`, { x: 0, y: 0, w: box.width, h: box.height }));
      return;
    }
    if (o.kind === 'image') {
      const m = /^data:([\w/+.-]+);base64,(.*)$/.exec(String(pictureShown(o.resource) ?? ''));
      // An SVG picture, a metafile or DXF among them, is printed as its shapes, stretched to its box as on screen.
      if (m && m[1] === 'image/svg+xml') primitives.push(...svgPrimitives(new TextDecoder().decode(fromBase64(m[2])), { x: at.x, y: at.y, w: o.w, h: o.h }));
      else if (m) primitives.push({ type: 'image', bytes: fromBase64(m[2]), x: at.x, y: at.y, w: o.w, h: o.h, stretch: true, ...(o.crop ? { crop: o.crop } : {}) });
    } else if (o.kind === 'chart' || o.kind === 'formula') {
      const drawn = customKind(o);
      if (drawn) primitives.push(...svgToPrimitives(`<svg xmlns="http://www.w3.org/2000/svg" width="${o.w}" height="${o.h}">${drawn.content}</svg>`, { x: at.x, y: at.y }));
    } else {
      const placed = model.objects.map((x) => ({ ...x, x: x.x + ox, y: x.y + oy }));
      for (const p of pagePaths(at, placed, OBJECT_DEFAULTS)) primitives.push({ type: 'path', d: p.d, fill: p.fill, ...(p.stroke ? { stroke: p.stroke, strokeWidth: p.strokeWidth } : {}) });
    }
  };
  objects.filter((o) => !redacts(o)).forEach(drawObject);

  for (const edge of model.edges) {
    const ends = shownEnds(model, edge);
    if (!ends) continue;
    const { from, to } = ends;

    const ports = edgePorts(edge, from, to);
    const route = routeEdge(edge, from, to);
    const points = drawnPoints(route, edge.routing, ports).map((p) => [p.x + ox, p.y + oy]);
    primitives.push({ type: 'polyline', points, stroke: '#333333', strokeWidth: 2 });
    const head = arrowHead(points);
    if (head) primitives.push({ type: 'path', d: head, fill: '#333333' });

    if (edge.label) {
      const middle = labelPoint(route, edge.routing, ports);
      primitives.push({
        type: 'text', x: middle.x + ox, y: middle.y + oy - 14, text: edge.label,
        size: 10, align: 'center', fill: '#333333',
      });
    }
  }

  for (const node of model.nodes) {
    if (node.hidden) continue;
    const style = model.styles[node.style] ?? model.styles.default ?? {};
    const x = node.x + ox;
    const y = node.y + oy;

    for (const p of pagePaths(nodeObject({ ...node, x, y }, style))) {
      primitives.push({ type: 'path', d: p.d, fill: p.fill, ...(p.stroke ? { stroke: p.stroke, strokeWidth: p.strokeWidth } : {}) });
    }

    const look = node.textLook ?? {};
    const size = Math.round((look.size ?? 13) * 0.85);
    const lines = listedLines(node);
    const step = size * 1.25 * (look.lineSpacing ?? 1);
    const startY = look.valign === 'top' ? y + 4 : look.valign === 'bottom' ? y + node.h - (lines.length - 1) * step - size - 4 : y + node.h / 2 - ((lines.length - 1) * step) / 2 - 4;
    const align = { left: 'left', right: 'right' }[look.align] ?? 'center';
    lines.forEach((line, i) => {
      primitives.push({
        type: 'text', x: align === 'left' ? x + 6 + (look.indent ?? 0) : align === 'right' ? x + node.w - 6 : x + node.w / 2, y: startY + i * step,
        text: line, size, align, fill: look.color ?? '#222222', bold: Boolean(look.bold), italic: Boolean(look.italic),
        ...(look.underline || look.double ? { underline: true } : {}), ...(look.strike ? { strike: true } : {}), ...(look.overline ? { overline: true } : {}),
      });
    });
  }

  // Redactions go over the connectors and nodes too.
  objects.filter(redacts).forEach(drawObject);

  return { width: box.width, height: box.height, primitives };
}

