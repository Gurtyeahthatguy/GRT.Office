/** Tools › ImageMap: the areas of a picture drawn over it with the mouse, or typed as numbers, each with its address and text. */

import { showPanel, escapeHtml } from './panel.js';
import { cleanImageMap, areaAt } from './draw/image-map.js';

const TOOLS = [['select', 'Select'], ['rect', 'Rectangle'], ['circle', 'Ellipse'], ['polygon', 'Polygon']];
const TARGETS = [['', 'Default'], ['_blank', 'New window'], ['_self', 'Same window'], ['_parent', 'Parent frame'], ['_top', 'Whole window']];
const round = (v) => Math.round(v * 10) / 10;

/** The coordinates of an area as a person types them. */
export function areaNumbers(a) {
  if (a.shape === 'rect') return [a.x, a.y, a.w, a.h].map(round).join(', ');
  if (a.shape === 'circle') return [a.cx, a.cy, a.r].map(round).join(', ');
  return a.points.map((p) => `${round(p.x)},${round(p.y)}`).join(' ');
}

/** An area moved to the coordinates typed, or unchanged when they do not fit its shape. */
export function withNumbers(a, typed) {
  if (a.shape === 'polygon') {
    const points = String(typed).trim().split(/\s+/).map((pair) => pair.split(',').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite)).map(([x, y]) => ({ x, y }));
    return points.length >= 3 ? { ...a, points } : a;
  }
  const n = String(typed).split(/[\s,;]+/).filter(Boolean).map(Number);
  if (!n.every(Number.isFinite)) return a;
  if (a.shape === 'rect' && n.length === 4 && n[2] > 0 && n[3] > 0) return { ...a, x: n[0], y: n[1], w: n[2], h: n[3] };
  if (a.shape === 'circle' && n.length === 3 && n[2] > 0) return { ...a, cx: n[0], cy: n[1], r: n[2] };
  return a;
}

function shapeSvg(a, chosen) {
  const cls = `imap-area${chosen ? ' chosen' : ''}${a.active ? '' : ' inactive'}`;
  if (a.shape === 'rect') return `<rect class="${cls}" x="${a.x}" y="${a.y}" width="${a.w}" height="${a.h}"/>`;
  if (a.shape === 'circle') return `<circle class="${cls}" cx="${a.cx}" cy="${a.cy}" r="${a.r}"/>`;
  return `<polygon class="${cls}" points="${a.points.map((p) => `${p.x},${p.y}`).join(' ')}"/>`;
}

/**
 * @param {{w: number, h: number, resource: string, imageMap?: Object[]}} picture
 * @returns {Promise<Object[]|null>} the areas, or null when the panel is left
 */
export async function imageMapDialog(picture) {
  let map = cleanImageMap(picture.imageMap).map((a) => ({ ...a }));
  let chosen = map.length ? map.length - 1 : -1;
  let tool = 'select';
  let drawing = null;
  const scale = Math.min(1, 480 / picture.w, 340 / picture.h);
  const html = `<div class="imap-tools" role="toolbar" aria-label="Areas">${TOOLS.map(([id, label]) => `<button type="button" data-tool="${id}" aria-pressed="${id === 'select'}">${label}</button>`).join('')}
      <button type="button" data-delete>Delete</button></div>
    <svg class="imap-canvas" width="${round(picture.w * scale)}" height="${round(picture.h * scale)}" viewBox="0 0 ${picture.w} ${picture.h}" role="img" aria-label="The picture and its areas">
      <image href="${escapeHtml(picture.resource)}" width="${picture.w}" height="${picture.h}" preserveAspectRatio="none"/><g class="imap-shapes"></g></svg>
    <p class="hint imap-help">Draw an area with the tool chosen; a polygon ends with a double click. Pixels from the picture's top left corner.</p>
    <fieldset class="imap-fields"><legend>Area</legend>
      <label>Address<input data-field="href" type="text" spellcheck="false"></label>
      <label>Text<input data-field="title" type="text"></label>
      <label>Frame<select data-field="target">${TARGETS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
      <label>Name<input data-field="name" type="text"></label>
      <label>Description<textarea data-field="description" rows="2"></textarea></label>
      <label>Place<input data-field="numbers" type="text" spellcheck="false"></label>
      <label class="inline"><input data-field="active" type="checkbox"> Active</label>
    </fieldset>`;
  const answer = showPanel('ImageMap Editor', html, 'Apply');
  const body = document.getElementById('panel-body');
  const svg = body.querySelector('.imap-canvas');
  const shapes = body.querySelector('.imap-shapes');
  const field = (name) => body.querySelector(`[data-field="${name}"]`);

  const draw = () => {
    shapes.innerHTML = map.map((a, i) => shapeSvg(a, i === chosen)).join('') + (drawing?.shape === 'polygon' ? `<polyline class="imap-area chosen" points="${drawing.points.map((p) => `${p.x},${p.y}`).join(' ')}"/>` : '');
    const a = map[chosen];
    body.querySelector('.imap-fields').disabled = !a;
    for (const k of ['href', 'title', 'target', 'name', 'description']) field(k).value = a?.[k] ?? '';
    field('numbers').value = a ? areaNumbers(a) : '';
    field('active').checked = a?.active ?? true;
  };
  const at = (event) => {
    const m = svg.getScreenCTM?.();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(m.inverse());
    return { x: Math.max(0, Math.min(picture.w, p.x)), y: Math.max(0, Math.min(picture.h, p.y)) };
  };

  const onTool = (event) => {
    const button = event.target.closest('[data-tool], [data-delete]');
    if (!button) return;
    if (button.dataset.delete !== undefined) {
      if (chosen >= 0) { map.splice(chosen, 1); chosen = Math.min(chosen, map.length - 1); }
    } else {
      tool = button.dataset.tool;
      drawing = null;
      for (const b of body.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b === button));
    }
    draw();
  };
  const onDown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const p = at(event);
    if (tool === 'polygon') {
      drawing ??= { shape: 'polygon', points: [] };
      if (event.detail >= 2 && drawing.points.length >= 3) {
        map.push({ shape: 'polygon', points: drawing.points, href: '', active: true });
        chosen = map.length - 1;
        drawing = null;
      } else if (event.detail < 2) drawing.points.push(p);
      draw();
      return;
    }
    if (tool === 'select') {
      const hit = areaAt(map, p.x, p.y);
      chosen = hit ? map.indexOf(hit) : -1;
      drawing = hit ? { move: true, from: p, start: structuredClone(hit) } : null;
    } else {
      drawing = { shape: tool, from: p };
      map.push(tool === 'rect' ? { shape: 'rect', x: p.x, y: p.y, w: 1, h: 1, href: '', active: true } : { shape: 'circle', cx: p.x, cy: p.y, r: 1, href: '', active: true });
      chosen = map.length - 1;
    }
    draw();
  };
  const onMove = (event) => {
    if (!drawing || drawing.shape === 'polygon') return;
    const p = at(event);
    const a = map[chosen];
    if (!a) return;
    if (drawing.move) {
      const dx = p.x - drawing.from.x; const dy = p.y - drawing.from.y;
      const s = drawing.start;
      if (a.shape === 'rect') Object.assign(a, { x: s.x + dx, y: s.y + dy });
      else if (a.shape === 'circle') Object.assign(a, { cx: s.cx + dx, cy: s.cy + dy });
      else a.points = s.points.map((q) => ({ x: q.x + dx, y: q.y + dy }));
    } else if (drawing.shape === 'rect') {
      Object.assign(a, { x: Math.min(p.x, drawing.from.x), y: Math.min(p.y, drawing.from.y), w: Math.max(1, Math.abs(p.x - drawing.from.x)), h: Math.max(1, Math.abs(p.y - drawing.from.y)) });
    } else {
      a.r = Math.max(1, Math.hypot(p.x - drawing.from.x, p.y - drawing.from.y));
    }
    draw();
  };
  const onUp = () => { if (drawing && drawing.shape !== 'polygon') drawing = null; };
  const onField = (event) => {
    const a = map[chosen];
    const name = event.target.dataset.field;
    if (!a || !name) return;
    if (name === 'numbers') { if (event.type === 'change') map[chosen] = withNumbers(a, event.target.value); }
    else if (name === 'active') a.active = event.target.checked;
    else a[name] = event.target.value;
    if (event.type === 'change') draw();
  };

  body.querySelector('.imap-tools').addEventListener('click', onTool);
  svg.addEventListener('mousedown', onDown);
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
  body.addEventListener('input', onField);
  body.addEventListener('change', onField);
  draw();
  const confirmed = await answer;
  document.removeEventListener('mousemove', onMove);
  document.removeEventListener('mouseup', onUp);
  body.removeEventListener('input', onField);
  body.removeEventListener('change', onField);
  return confirmed ? cleanImageMap(map) : null;
}
