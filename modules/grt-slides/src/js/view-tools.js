/** View: the zoom and its tools, the rulers, colour, greys or black and white on screen, the bars shown, and the Color Bar. */

import { showPanel, readFields } from './core/panel.js';

const MIN = 0.05;
const MAX = 8;
const MARGIN = 24;
const CM = 96 / 2.54;

/** The colours of the Color Bar: greys, then twelve hues in a light, a full and a dark shade. */
export const BAR_COLOURS = (() => {
  const greys = ['#000000', '#333333', '#666666', '#999999', '#cccccc', '#eeeeee', '#ffffff'];
  const hues = [0, 30, 50, 60, 90, 120, 160, 190, 210, 240, 270, 310];
  const hsl = (h, s, l) => {
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))).toString(16).padStart(2, '0');
    return `#${f(0)}${f(8)}${f(4)}`;
  };
  return [...greys, ...[0.8, 0.5, 0.3].flatMap((l) => hues.map((h) => hsl(h, 0.75, l)))];
})();

/**
 * The scale and offset that show a part of the slide whole in the middle of the stage.
 * @param {{w: number, h: number}} stage the stage's size on screen
 * @param {{w: number, h: number}} canvas the slide's size
 * @param {{x: number, y: number, w: number, h: number}} part the part of the slide to show
 */
export function zoomOnto(stage, canvas, part) {
  const scale = clampScale(Math.min((stage.w - 2 * MARGIN) / Math.max(part.w, 1), (stage.h - 2 * MARGIN) / Math.max(part.h, 1)));
  return { scale, pan: { x: -(part.x + part.w / 2 - canvas.w / 2) * scale, y: -(part.y + part.h / 2 - canvas.h / 2) * scale } };
}

/** An offset kept so the slide never leaves more than the margin bare on a side it overflows, and stays centred on one it fits. */
export function clampPan(stage, canvas, scale, pan) {
  const room = (size, length) => Math.max(0, (length * scale - (size - 2 * MARGIN)) / 2);
  const rx = room(stage.w, canvas.w);
  const ry = room(stage.h, canvas.h);
  return { x: Math.max(-rx, Math.min(rx, pan.x)) || 0, y: Math.max(-ry, Math.min(ry, pan.y)) || 0 };
}

export const clampScale = (s) => Math.max(MIN, Math.min(MAX, Number.isFinite(s) ? s : 1));

/** The box around some elements, or null. */
export function boundsOf(elements) {
  const list = elements.filter((e) => [e.x, e.y, e.w, e.h].every(Number.isFinite));
  if (!list.length) return null;
  const x = Math.min(...list.map((e) => e.x));
  const y = Math.min(...list.map((e) => e.y));
  return { x, y, w: Math.max(...list.map((e) => e.x + e.w)) - x, h: Math.max(...list.map((e) => e.y + e.h)) - y };
}

/** A ruler's step in centimetres: the smallest of 1, 2, 5, 10 and 20 whose marks stand far enough apart. */
export const rulerStep = (pxPerCm) => [1, 2, 5, 10, 20].find((s) => s * pxPerCm >= 28) ?? 50;

/**
 * @param {Object} app
 * @param {() => Object} app.model the presentation
 * @param {Object} app.renderer the Renderer, its scale, zoom and pan
 * @param {HTMLElement} app.stage
 * @param {HTMLElement} app.surface
 * @param {() => string} app.slideId
 * @param {() => Object[]} app.chosen the elements chosen
 * @param {() => void} app.redraw
 * @param {(text: string, error?: boolean) => void} app.toast
 * @param {(fn: Function) => void} app.change
 * @param {() => Object} app.settings
 * @param {(patch: Object) => Promise<void>} app.updateSettings
 */
export function viewTools(app) {
  const r = app.renderer;
  const back = [];
  const ahead = [];
  let mode = null;
  const stageBox = () => {
    const b = app.stage.getBoundingClientRect();
    return { w: b.width, h: b.height, left: b.left, top: b.top };
  };
  const state = () => ({ zoom: r.zoom, pan: { ...r.pan } });

  /** A new zoom, the one before it kept for Zoom Previous. */
  function set(zoom, pan = { x: 0, y: 0 }, { remember = true } = {}) {
    if (remember) { back.push(state()); if (back.length > 50) back.shift(); ahead.length = 0; }
    r.zoom = zoom === null ? null : clampScale(zoom);
    r.pan = pan;
    r.fit(app.model());
    app.redraw();
  }

  function onto(part) {
    const z = zoomOnto(stageBox(), app.model().canvas, part);
    set(z.scale, z.pan);
  }

  const slideElements = () => (app.model().slide(app.slideId())?.elements ?? []);

  const zoom = {
    entire: () => set(null),
    pageWidth: () => {
      const stage = stageBox();
      const { w, h } = app.model().canvas;
      const scale = clampScale((stage.w - 2 * MARGIN) / w);
      // The top of the slide shows first.
      set(scale, { x: 0, y: h * scale > stage.h - 2 * MARGIN ? (h * scale - stage.h) / 2 + MARGIN : 0 });
    },
    optimal: () => {
      const box = boundsOf(slideElements());
      if (box) onto(box); else set(null);
    },
    percent: (n) => set(n / 100),
    objects: () => {
      const box = boundsOf(app.chosen());
      if (!box) { app.toast('Choose the objects to zoom onto first'); return; }
      onto(box);
    },
    previous: () => {
      const last = back.pop();
      if (!last) { app.toast('No zoom before this one'); return; }
      ahead.push(state());
      set(last.zoom, last.pan, { remember: false });
    },
    next: () => {
      const last = ahead.pop();
      if (!last) { app.toast('No zoom after this one'); return; }
      back.push(state());
      set(last.zoom, last.pan, { remember: false });
    },
    canPrevious: () => back.length > 0,
    canNext: () => ahead.length > 0,
    is: (n) => r.zoom !== null && Math.abs(r.scale - n / 100) < 0.005,
    dialog: async () => {
      const now = Math.round(r.scale * 100);
      const ok = await showPanel('Zoom', `
        <fieldset><legend>Zoom factor</legend>
          <label class="inline"><input type="radio" name="zf" data-field="how" value="entire"${r.zoom === null ? ' checked' : ''}> Entire page</label>
          <label class="inline"><input type="radio" name="zf" data-field="how" value="width"> Page width</label>
          <label class="inline"><input type="radio" name="zf" data-field="how" value="optimal"> Optimal view</label>
          <label class="inline"><input type="radio" name="zf" data-field="how" value="variable"${r.zoom === null ? '' : ' checked'}> Variable</label>
          <label>Percent <input type="number" data-field="percent" min="5" max="800" step="1" value="${now}"></label>
        </fieldset>`, 'OK');
      if (!ok) return;
      const v = readFields();
      if (v.how === 'width') zoom.pageWidth();
      else if (v.how === 'optimal') zoom.optimal();
      else if (v.how === 'variable') zoom.percent(Math.max(5, Math.min(800, Number(v.percent) || 100)));
      else zoom.entire();
    },
  };

  // The hand of View, Shift drags the slide about; the zoom of Zoom & Pan zooms in on a click, out on Shift and click, onto a part dragged round.
  let drag = null;
  app.stage.addEventListener('pointerdown', (event) => {
    if (!mode || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    drag = { x: event.clientX, y: event.clientY, pan: { ...r.pan }, before: state(), moved: false };
    app.stage.setPointerCapture?.(event.pointerId);
  }, true);
  app.stage.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (mode === 'hand') {
      r.pan = clampPan(stageBox(), app.model().canvas, r.scale, { x: drag.pan.x + dx, y: drag.pan.y + dy });
      r.apply(app.model(), app.slideId());
      drawRulers();
    }
  }, true);
  app.stage.addEventListener('pointerup', (event) => {
    if (!drag) return;
    const start = drag;
    drag = null;
    event.stopPropagation();
    if (mode === 'hand') {
      if (start.moved) { back.push(start.before); ahead.length = 0; }
      app.redraw();
      return;
    }
    if (mode !== 'zoom') return;
    const a = r.toSlide(start.x, start.y);
    const b = r.toSlide(event.clientX, event.clientY);
    if (start.moved) {
      onto({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
      return;
    }
    around(event.clientX, event.clientY, event.shiftKey ? 1 / 1.5 : 1.5);
  }, true);
  app.stage.addEventListener('click', (event) => { if (mode) { event.preventDefault(); event.stopPropagation(); } }, true);

  /** A zoom by a factor that keeps the point under the pointer where it is. */
  function around(clientX, clientY, factor) {
    const stage = stageBox();
    const { w, h } = app.model().canvas;
    const p = r.toSlide(clientX, clientY);
    const scale = clampScale(r.scale * factor);
    const cx = stage.left + stage.w / 2;
    const cy = stage.top + stage.h / 2;
    set(scale, clampPan(stage, { w, h }, scale, { x: clientX - cx - (p.x - w / 2) * scale, y: clientY - cy - (p.y - h / 2) * scale }));
  }

  // The wheel moves a slide larger than the stage, and with Ctrl zooms about the pointer.
  app.stage.addEventListener('wheel', (event) => {
    if (event.ctrlKey) {
      event.preventDefault();
      around(event.clientX, event.clientY, event.deltaY < 0 ? 1.1 : 1 / 1.1);
      return;
    }
    if (r.zoom === null) return;
    event.preventDefault();
    const dx = event.shiftKey ? event.deltaY : event.deltaX;
    const dy = event.shiftKey ? 0 : event.deltaY;
    r.pan = clampPan(stageBox(), app.model().canvas, r.scale, { x: r.pan.x - dx, y: r.pan.y - dy });
    r.apply(app.model(), app.slideId());
    drawRulers();
  }, { passive: false });

  document.addEventListener('keydown', (event) => {
    if (mode && event.key === 'Escape') { event.preventDefault(); useMode(null); }
  }, true);

  function useMode(next) {
    mode = mode === next ? null : next;
    app.stage.classList.toggle('hand-tool', mode === 'hand');
    app.stage.classList.toggle('zoom-tool', mode === 'zoom');
    if (mode) app.toast(mode === 'hand' ? 'Drag to move the slide about; Esc ends' : 'Click to zoom in, Shift and click to zoom out, drag round a part to show it; Esc ends');
  }

  // Rulers along the top and the left of the stage, in centimetres from the slide's corner, the chosen objects' extent shaded.
  function ruler(id, vertical) {
    let canvas = app.stage.querySelector(`#${id}`);
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = id;
      canvas.className = `ruler ${vertical ? 'vertical' : 'horizontal'}`;
      canvas.setAttribute('aria-hidden', 'true');
      app.stage.append(canvas);
    }
    return canvas;
  }

  function drawRulers() {
    const on = Boolean(app.settings().rulers);
    for (const id of ['ruler-h', 'ruler-v']) app.stage.querySelector(`#${id}`)?.classList.toggle('hidden', !on);
    if (!on) return;
    const stage = app.stage.getBoundingClientRect();
    const slide = app.surface.getBoundingClientRect();
    const perCm = CM * r.scale;
    const step = rulerStep(perCm);
    const chosen = boundsOf(app.chosen());
    for (const vertical of [false, true]) {
      const canvas = ruler(vertical ? 'ruler-v' : 'ruler-h', vertical);
      const ratio = globalThis.devicePixelRatio || 1;
      const length = vertical ? stage.height : stage.width;
      const thick = 18;
      canvas.width = Math.round((vertical ? thick : length) * ratio);
      canvas.height = Math.round((vertical ? length : thick) * ratio);
      const ctx = canvas.getContext?.('2d');
      if (!ctx) continue;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const style = getComputedStyle(app.stage);
      ctx.fillStyle = style.getPropertyValue('--bg-raised') || '#f4f4f4';
      ctx.fillRect(0, 0, vertical ? thick : length, vertical ? length : thick);
      const origin = vertical ? slide.top - stage.top : slide.left - stage.left;
      const size = (vertical ? app.model().canvas.h : app.model().canvas.w) * r.scale;
      ctx.fillStyle = style.getPropertyValue('--bg') || '#ffffff';
      if (vertical) ctx.fillRect(0, origin, thick, size); else ctx.fillRect(origin, 0, size, thick);
      if (chosen) {
        ctx.fillStyle = 'rgba(31, 111, 235, 0.25)';
        const from = origin + (vertical ? chosen.y : chosen.x) * r.scale;
        const span = (vertical ? chosen.h : chosen.w) * r.scale;
        if (vertical) ctx.fillRect(0, from, thick, span); else ctx.fillRect(from, 0, span, thick);
      }
      ctx.strokeStyle = style.getPropertyValue('--text-dim') || '#777777';
      ctx.fillStyle = ctx.strokeStyle;
      ctx.font = '9px system-ui, sans-serif';
      ctx.beginPath();
      const first = Math.floor(-origin / perCm / step) * step;
      for (let cm = first; origin + cm * perCm < length; cm += step / 2) {
        const at = Math.round(origin + cm * perCm) + 0.5;
        const major = Math.abs(cm / step - Math.round(cm / step)) < 1e-6;
        const tick = major ? 8 : 4;
        if (vertical) { ctx.moveTo(thick - tick, at); ctx.lineTo(thick, at); } else { ctx.moveTo(at, thick - tick); ctx.lineTo(at, thick); }
        if (major) {
          if (vertical) { ctx.save(); ctx.translate(8, at + 2); ctx.rotate(-Math.PI / 2); ctx.fillText(String(Math.round(cm)), 0, 0); ctx.restore(); } else ctx.fillText(String(Math.round(cm)), at + 2, 9);
        }
      }
      ctx.stroke();
    }
  }

  /** Colour, greys or black and white, on screen only: the file, the show and what is printed keep their colours. */
  const quality = {
    set: async (value) => { await app.updateSettings({ displayQuality: value }); apply(); },
    is: (value) => (app.settings().displayQuality ?? 'color') === value,
  };

  const BARS = { standard: 'toolbar-standard', presentation: 'toolbar-presentation', status: 'statusbar', colors: 'color-bar' };
  const KEYS = { standard: 'toolbarStandard', presentation: 'toolbarPresentation', status: 'statusBar', colors: 'colorBar' };
  const bars = {
    toggle: async (which) => {
      await app.updateSettings({ [KEYS[which]]: !bars.shown(which) });
      apply();
      r.fit(app.model());
      app.redraw();
    },
    shown: (which) => app.settings()[KEYS[which]] ?? which !== 'colors',
  };

  function colorBar() {
    let bar = document.getElementById(BARS.colors);
    if (bar) return bar;
    bar = document.createElement('div');
    bar.id = BARS.colors;
    bar.className = 'color-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Color Bar');
    bar.innerHTML = `<button type="button" data-colour="none" title="None" aria-label="None" class="none"></button>${BAR_COLOURS.map((c) => `<button type="button" data-colour="${c}" title="${c}" aria-label="${c}" style="background:${c}"></button>`).join('')}`;
    // A click colours the area of what is chosen, a right click its line, as Impress's Color Bar does.
    const pick = (event, line) => {
      const colour = event.target.closest?.('[data-colour]')?.dataset.colour;
      if (!colour) return;
      event.preventDefault();
      const ids = app.chosen().map((e) => e.id);
      if (!ids.length) { app.toast('Choose an object first'); return; }
      app.change(() => (line ? app.model().setElementLine(app.slideId(), ids, colour) : app.model().setElementColour(app.slideId(), ids, { fill: colour })));
    };
    bar.addEventListener('click', (event) => pick(event, false));
    bar.addEventListener('contextmenu', (event) => pick(event, true));
    const status = document.getElementById(BARS.status);
    status?.parentNode?.insertBefore(bar, status);
    return bar;
  }

  /** The settings shown: the bars, the quality, and the grid and guides in front or behind. */
  function apply() {
    const s = app.settings();
    if (bars.shown('colors')) colorBar();
    for (const [which, id] of Object.entries(BARS)) document.getElementById(id)?.classList.toggle('hidden', !bars.shown(which));
    const q = s.displayQuality ?? 'color';
    app.surface.classList.toggle('quality-grayscale', q === 'grayscale');
    app.surface.classList.toggle('quality-bw', q === 'bw');
    app.surface.classList.toggle('grid-front', Boolean(s.gridFront));
    drawRulers();
  }

  return { zoom, quality, bars, apply, drawRulers, mode: (m) => useMode(m), modeIs: (m) => mode === m };
}
