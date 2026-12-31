/** Model to SVG, on screen. */

import { shownEnds } from './containers.js';
import { routeEdge, pathData, edgePorts, labelPoint } from './routing.js';
import { shapeMarkup, textAttributes, listedLines, customKind, pictureShown } from './export.js';
import { drawingSvg } from './core/draw/render.js';
import { redacts } from './core/draw/objects.js';

/** One drawing object of the page as an SVG group where it sits, turned as it is turned. */
export function objectElement(o, objects, textOf = null, more = {}) {
  const group = document.createElementNS(SVG_NS, 'g');
  group.setAttribute('class', 'draw-object');
  group.dataset.id = o.id;
  group.dataset.object = o.id;
  group.setAttribute('transform', `translate(${o.x} ${o.y})${o.rotation ? ` rotate(${o.rotation} ${o.w / 2} ${o.h / 2})` : ''}`);
  const words = typeof o.text === 'string' ? o.text : o.pathText;
  // A form control in use is the control itself, to fill in; in design mode it is drawn.
  const live = o.kind === 'control' ? more.control?.(o) : null;
  if (live) group.classList.add('control-live');
  group.innerHTML = live
    ? `<foreignObject width="${Math.max(1, o.w)}" height="${Math.max(1, o.h)}"><div xmlns="http://www.w3.org/1999/xhtml" class="control-holder">${live}</div></foreignObject>`
    : drawingSvg(o, {
      objects, image: (x) => pictureShown(x.resource), custom: customKind, idPrefix: 'go', text: words && textOf ? textOf(words) : words,
      cellText: textOf ?? undefined, cells: more.cells, defaults: { line: { color: '#333333', width: 2 }, fill: { type: 'solid', color: '#729fcf' } },
    });
  if (o.name || o.description) group.setAttribute('aria-label', [o.name, o.description].filter(Boolean).join(': '));
  return group;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export class Renderer {
  /**
   * @param {SVGSVGElement} svg
   */
  constructor(svg) {
    this.svg = svg;
    this.view = { x: 0, y: 0, scale: 1 };

    this.layers = {
      page: document.createElementNS(SVG_NS, 'g'),
      grid: document.createElementNS(SVG_NS, 'g'),
      guides: document.createElementNS(SVG_NS, 'g'),
      master: document.createElementNS(SVG_NS, 'g'),
      objects: document.createElementNS(SVG_NS, 'g'),
      edges: document.createElementNS(SVG_NS, 'g'),
      nodes: document.createElementNS(SVG_NS, 'g'),
      redactions: document.createElementNS(SVG_NS, 'g'),
      overlay: document.createElementNS(SVG_NS, 'g'),
    };

    // Edges under nodes, overlay above everything; what the master page holds under the page's own.
    this.root = document.createElementNS(SVG_NS, 'g');
    for (const layer of Object.values(this.layers)) this.root.append(layer);
    this.layers.master.setAttribute('class', 'master-items');
    this.layers.guides.setAttribute('class', 'snap-lines');
    this.layers.page.setAttribute('class', 'page-frame');

    this.svg.append(defs(), this.root);
    this.applyView();
  }

  /** Screen coordinates to diagram coordinates. */
  toDiagram(clientX, clientY) {
    const box = this.svg.getBoundingClientRect();
    return {
      x: (clientX - box.left) / this.view.scale + this.view.x,
      y: (clientY - box.top) / this.view.scale + this.view.y,
    };
  }

  applyView() {
    const { x, y, scale } = this.view;
    this.root.setAttribute('transform', `scale(${scale}) translate(${-x} ${-y})`);
  }

  panBy(dx, dy) {
    this.view.x -= dx / this.view.scale;
    this.view.y -= dy / this.view.scale;
    this.applyView();
  }

  /**
   * Zoom centred on a point, so the diagram does not slide away under the
   * cursor.
   */
  zoomAt(clientX, clientY, factor) {
    const before = this.toDiagram(clientX, clientY);
    this.view.scale = Math.min(Math.max(this.view.scale * factor, 0.1), 8);
    const after = this.toDiagram(clientX, clientY);
    this.view.x += before.x - after.x;
    this.view.y += before.y - after.y;
    this.applyView();
  }

  /**
   * Zoom from a button: centred on the canvas, not on the window's corner.
   */
  zoomCentre(factor) {
    const box = this.svg.getBoundingClientRect();
    this.zoomAt(box.left + box.width / 2, box.top + box.height / 2, factor);
  }

  /** Optimal View: every node and drawing of the page in sight. */
  fit(model, padding = 40) {
    const things = [...model.nodes.filter((n) => !n.hidden), ...(model.objects ?? [])];
    if (things.length === 0) {
      this.view = { x: 0, y: 0, scale: 1 };
      this.applyView();
      return;
    }
    const x = Math.min(...things.map((n) => n.x));
    const y = Math.min(...things.map((n) => n.y));
    this.fitBox({ x, y, w: Math.max(...things.map((n) => n.x + n.w)) - x, h: Math.max(...things.map((n) => n.y + n.h)) - y }, padding, 4);
  }

  /** A part of the drawing shown whole and centred, with room round it. */
  fitBox(part, padding = 24, most = 8) {
    const box = this.svg.getBoundingClientRect();
    const width = Math.max(part.w, 1) + padding * 2;
    const height = Math.max(part.h, 1) + padding * 2;
    const scale = Math.min(Math.max(Math.min(box.width / width, box.height / height), 0.1), most);
    this.view.scale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    this.view.x = part.x + part.w / 2 - (box.width / this.view.scale) / 2;
    this.view.y = part.y + part.h / 2 - (box.height / this.view.scale) / 2;
    if (!Number.isFinite(this.view.x)) this.view.x = part.x - padding;
    if (!Number.isFinite(this.view.y)) this.view.y = part.y - padding;
    this.applyView();
  }

  /** A zoom of its own, the middle of the view staying where it is. */
  setScale(scale) {
    const box = this.svg.getBoundingClientRect();
    this.zoomAt(box.left + box.width / 2, box.top + box.height / 2, Math.min(Math.max(scale, 0.1), 8) / this.view.scale);
  }

  /** Grid to Front and Snap Guides to Front: each over the drawing, or under it. */
  placeLayers({ gridFront = false, guidesFront = true } = {}) {
    const l = this.layers;
    const order = [l.page, ...(gridFront ? [] : [l.grid]), ...(guidesFront ? [] : [l.guides]), l.master, l.objects, l.edges, l.nodes, l.redactions,
      ...(gridFront ? [l.grid] : []), ...(guidesFront ? [l.guides] : []), l.overlay];
    for (const layer of order) this.root.append(layer);
  }

  /** Redraws everything from the model. */
  draw(model, selection = new Set(), extras = {}) {
    this.drawGrid(model);
    this.drawPage(extras.frame, extras.background);
    const shown = extras.shown ?? (() => true);
    this.layers.guides.replaceChildren(...(extras.snapLines ?? []).map((line) => {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', line.vertical ? `M ${line.at} -100000 L ${line.at} 100000` : `M -100000 ${line.at} L 100000 ${line.at}`);
      path.setAttribute('class', 'snap-line');
      return path;
    }));
    this.layers.master.replaceChildren(...masterElements(extras.master));

    // A connector to a node inside a closed container arrives at the container.
    this.layers.edges.replaceChildren(
      ...model.edges.flatMap((edge) => {
        const ends = shownEnds(model, edge);
        if (!ends || !shown(ends.from) || !shown(ends.to)) return [];
        return edgeElements(edge, routeEdge(edge, ends.from, ends.to), selection.has(edge.id), edgePorts(edge, ends.from, ends.to));
      }),
    );

    this.layers.nodes.replaceChildren(
      ...model.nodes.filter((node) => !node.hidden && shown(node)).map((node) => nodeElement(node, model, selection.has(node.id), extras.text, extras.misspelt)),
    );

    const objects = [...(model.objects ?? [])].filter(shown).sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    const drawn = (o) => objectElement(o, model.objects, extras.text, { cells: extras.cells, control: extras.control });
    this.layers.objects.replaceChildren(...objects.filter((o) => !redacts(o)).map(drawn));
    // Redactions over the connectors and nodes, as they are exported.
    this.layers.redactions.replaceChildren(...objects.filter(redacts).map(drawn));

    this.layers.overlay.replaceChildren(...diffElements(model, extras.diff), ...overlayElements(model, selection, extras, this.view.scale), ...commentElements(model, extras));
  }

  /** The page as Draw shows it: its paper, with its background and its margins marked, when it has a size of its own. */
  drawPage(frame, background) {
    if (!frame) { this.layers.page.replaceChildren(); return; }
    const parts = [`<rect class="page-paper" x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" fill="${background?.type === 'solid' ? background.color : '#ffffff'}"/>`];
    const picture = background?.type === 'image' ? pictureShown(background.resource) : null;
    if (picture) parts.push(`<image href="${escapeAttr(picture)}" x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" preserveAspectRatio="none"/>`);
    const m = frame.margins;
    if (m && (m.l || m.t || m.r || m.b)) parts.push(`<rect class="page-margins" x="${frame.x + m.l}" y="${frame.y + m.t}" width="${Math.max(0, frame.w - m.l - m.r)}" height="${Math.max(0, frame.h - m.t - m.b)}"/>`);
    this.layers.page.innerHTML = parts.join('');
  }

  drawGrid(model) {
    const size = model.meta.gridSize ?? 10;
    // Redrawn only when the spacing changes.
    if (this.layers.grid.dataset.size === String(size)) return;
    this.layers.grid.dataset.size = String(size);

    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', '-100000');
    rect.setAttribute('y', '-100000');
    rect.setAttribute('width', '200000');
    rect.setAttribute('height', '200000');
    rect.setAttribute('fill', 'url(#grid)');
    this.layers.grid.replaceChildren(rect);
  }
}

function defs() {
  const element = document.createElementNS(SVG_NS, 'defs');
  element.innerHTML = `
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5"
            markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" class="arrowhead"/>
    </marker>
    <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
      <path d="M 20 0 L 0 0 0 20" fill="none" class="gridline" stroke-width="1"/>
    </pattern>`;
  return element;
}

/** A comparison's marks: a frame round each node added, changed or moved, the ghost of each one gone, and lines likewise. */
function diffElements(model, diff) {
  if (!diff) return [];
  const out = [];
  const frame = (box, kind, dashed = false) => {
    const rect = document.createElementNS(SVG_NS, 'rect');
    for (const [k, v] of Object.entries({ x: box.x - 5, y: box.y - 5, width: box.w + 10, height: box.h + 10, rx: 6 })) rect.setAttribute(k, String(v));
    rect.setAttribute('class', `diff diff-${kind}${dashed ? ' diff-ghost' : ''}`);
    return rect;
  };
  for (const node of model.nodes) {
    const kind = diff.added.has(node.id) ? 'added' : diff.changed.has(node.id) ? 'changed' : diff.moved.has(node.id) ? 'moved' : null;
    if (kind) out.push(frame(node, kind));
  }
  for (const node of diff.removed) {
    out.push(frame(node, 'removed', true));
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', String(node.x + node.w / 2));
    text.setAttribute('y', String(node.y + node.h / 2 + 5));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('class', 'diff-ghost-text');
    text.textContent = String(node.text ?? '');
    out.push(text);
  }
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  for (const edge of model.edges) {
    const kind = diff.addedEdges.has(edge.id) ? 'added' : diff.changedEdges.has(edge.id) ? 'changed' : null;
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!kind || !from || !to) continue;
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData(routeEdge(edge, from, to), edge.routing, edgePorts(edge, from, to)));
    path.setAttribute('class', `diff-edge diff-${kind}`);
    out.push(path);
  }
  return out;
}

/** Comment marks on the page, each with its text as the tip shown under the pointer; hidden when View, Comments is off. */
function commentElements(model, extras) {
  if (extras.hideComments) return [];
  return model.comments.map((comment) => {
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', 'comment-mark');
    group.dataset.comment = comment.id;
    group.innerHTML = `<rect x="${comment.x}" y="${comment.y}" width="22" height="18" rx="2"></rect>`
      + `<path d="M${comment.x + 5} ${comment.y + 18} l0 6 l6 -6 z"></path>`;
    const tip = document.createElementNS(SVG_NS, 'title');
    tip.textContent = comment.text;
    group.append(tip);
    return group;
  });
}

const escapeAttr = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** What the master page holds, drawn under the page and never pressed or chosen. */
function masterElements(master) {
  if (!master) return [];
  const out = [];
  const strip = (element) => {
    for (const e of [element, ...element.querySelectorAll('[data-id]')]) { delete e.dataset.id; delete e.dataset.object; delete e.dataset.href; delete e.dataset.toggle; }
    return element;
  };
  for (const o of [...(master.objects ?? [])].sort((a, b) => (a.z ?? 0) - (b.z ?? 0))) out.push(strip(objectElement(o, master.objects, master.text)));
  const byId = new Map((master.nodes ?? []).map((n) => [n.id, n]));
  for (const edge of master.edges ?? []) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (from && to) out.push(...edgeElements(edge, routeEdge(edge, from, to), false, edgePorts(edge, from, to)).map(strip));
  }
  for (const node of master.nodes ?? []) out.push(strip(nodeElement(node, { styles: master.styles ?? {} }, false, master.text)));
  return out;
}

function nodeElement(node, model, selected, textOf = null, misspelt = null) {
  const group = document.createElementNS(SVG_NS, 'g');
  group.setAttribute('class', `node${selected ? ' selected' : ''}`);
  group.dataset.id = node.id;
  if (node.link) group.dataset.href = node.link;

  const style = model.styles[node.style] ?? model.styles.default ?? {};
  group.innerHTML = shapeMarkup(node, style);

  // The text with its look over the whole of it: weight, slant, lines, size, colour, alignment, list and spacing.
  const look = node.textLook ?? {};
  const { anchor, size, attrs } = textAttributes(look);
  const lines = listedLines(textOf ? { ...node, text: textOf(node.text) } : node);
  const step = size * 1.15 * (look.lineSpacing ?? 1);
  const startY = look.valign === 'top' ? node.y + size + 4 : look.valign === 'bottom' ? node.y + node.h - (lines.length - 1) * step - 6 : node.y + node.h / 2 - ((lines.length - 1) * step) / 2 + size * 0.38;
  const x = anchor === 'start' ? node.x + 6 + (look.indent ?? 0) : anchor === 'end' ? node.x + node.w - 6 : node.x + node.w / 2;
  const holder = document.createElementNS(SVG_NS, 'g');
  if (node.rotation) holder.setAttribute('transform', `rotate(${node.rotation} ${node.x + node.w / 2} ${node.y + node.h / 2})`);
  // Automatic Spell Checking: each word the dictionary does not know is marked with a wavy line.
  const wrong = misspelt?.(node.text) ?? null;
  const escapeText = (t) => t.replace(/[<&>]/g, (c) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' }[c]));
  const marked = (line) => (wrong?.size ? line.split(/([\p{L}\p{M}'’-]+)/u).map((piece, j) => (j % 2 && wrong.has(piece) ? `<tspan class="misspelt">${escapeText(piece)}</tspan>` : escapeText(piece))).join('') : escapeText(line));
  holder.innerHTML = lines.map((line, i) => `<text x="${x}" y="${startY + i * step}" class="${node.link ? 'node-text node-link' : 'node-text'}" ${attrs}${look.sup ? ' baseline-shift="super"' : look.sub ? ' baseline-shift="sub"' : ''}>${marked(line)}</text>`).join('');
  group.append(holder);
  if (node.container) {
    // A container's mark: pressed, it opens or closes; closed, it says how much it holds.
    const mark = document.createElementNS(SVG_NS, 'text');
    mark.setAttribute('x', String(node.x + node.w - 8));
    mark.setAttribute('y', String(node.y + 18));
    mark.setAttribute('text-anchor', 'end');
    mark.setAttribute('class', 'container-mark');
    mark.dataset.toggle = node.id;
    mark.textContent = node.collapsed ? `▸ ${(node.members ?? []).length}` : '▾';
    group.append(mark);
  }

  return group;
}

function edgeElements(edge, points, selected, ports) {
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', pathData(points, edge.routing, ports));
  path.setAttribute('class', `edge${selected ? ' selected' : ''}`);
  path.setAttribute('marker-end', 'url(#arrow)');
  path.dataset.id = edge.id;

  // An invisible fat copy underneath.
  const hit = document.createElementNS(SVG_NS, 'path');
  hit.setAttribute('d', path.getAttribute('d'));
  hit.setAttribute('class', 'edge-hit');
  hit.dataset.id = edge.id;

  const elements = [hit, path];

  if (edge.label) {
    const middle = labelPoint(points, edge.routing, ports);
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', String(middle.x));
    label.setAttribute('y', String(middle.y - 6));
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('class', 'edge-label');
    label.dataset.id = edge.id;
    label.textContent = edge.label;
    elements.push(label);
  }

  return elements;
}

const PORT_GAP = 18;
const PORT_SIDES = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };

/** Selection handles, connection ports and whatever is being dragged. */
function overlayElements(model, selection, extras, scale = 1) {
  const elements = [];
  // Handles and ports keep their size on the screen at any zoom.
  const unit = 1 / scale;

  const selectedNodes = model.nodes.filter((n) => selection.has(n.id));

  for (const node of selectedNodes) {
    for (const [name, point] of Object.entries(handlePoints(node))) {
      const handle = document.createElementNS(SVG_NS, 'rect');
      handle.setAttribute('x', String(point.x - 5 * unit));
      handle.setAttribute('y', String(point.y - 5 * unit));
      handle.setAttribute('width', String(10 * unit));
      handle.setAttribute('height', String(10 * unit));
      handle.setAttribute('class', `handle handle-${name}`);
      handle.dataset.handle = name;
      handle.dataset.id = node.id;
      elements.push(handle);
    }
  }

  // Ports appear on a single selected node, which is when connecting is what
  // the user is most likely about to do. They stand off the sides, which have handles of their own.
  if (selectedNodes.length === 1) {
    const node = selectedNodes[0];
    for (const port of ['top', 'right', 'bottom', 'left']) {
      const side = portCentre(node, port);
      const [dx, dy] = PORT_SIDES[port];
      const point = { x: side.x + dx * PORT_GAP * unit, y: side.y + dy * PORT_GAP * unit };
      const dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('cx', String(point.x));
      dot.setAttribute('cy', String(point.y));
      dot.setAttribute('r', String(5 * unit));
      dot.setAttribute('class', 'port');
      dot.dataset.port = port;
      dot.dataset.id = node.id;
      elements.push(dot);
    }
  }

  if (extras.rubberBand) {
    const { x, y, w, h } = extras.rubberBand;
    const band = document.createElementNS(SVG_NS, 'rect');
    band.setAttribute('x', String(x));
    band.setAttribute('y', String(y));
    band.setAttribute('width', String(w));
    band.setAttribute('height', String(h));
    band.setAttribute('class', 'rubber-band');
    elements.push(band);
  }

  if (extras.pendingEdge) {
    const { from, to } = extras.pendingEdge;
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('d', `M ${from.x} ${from.y} L ${to.x} ${to.y}`);
    line.setAttribute('class', 'pending-edge');
    elements.push(line);
  }

  for (const guide of extras.guides ?? []) {
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('d', guide.vertical
      ? `M ${guide.at} ${guide.from} L ${guide.at} ${guide.to}`
      : `M ${guide.from} ${guide.at} L ${guide.to} ${guide.at}`);
    line.setAttribute('class', 'guide');
    elements.push(line);
  }

  return elements;
}

export function handlePoints(node) {
  return {
    nw: { x: node.x, y: node.y },
    ne: { x: node.x + node.w, y: node.y },
    sw: { x: node.x, y: node.y + node.h },
    se: { x: node.x + node.w, y: node.y + node.h },
    n: { x: node.x + node.w / 2, y: node.y },
    e: { x: node.x + node.w, y: node.y + node.h / 2 },
    s: { x: node.x + node.w / 2, y: node.y + node.h },
    w: { x: node.x, y: node.y + node.h / 2 },
  };
}

export function portCentre(node, port) {
  const cx = node.x + node.w / 2;
  const cy = node.y + node.h / 2;
  switch (port) {
    case 'top': return { x: cx, y: node.y };
    case 'bottom': return { x: cx, y: node.y + node.h };
    case 'left': return { x: node.x, y: cy };
    default: return { x: node.x + node.w, y: cy };
  }
}
