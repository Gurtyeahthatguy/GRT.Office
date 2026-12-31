/** Graphs' View menu as Draw has it: the zooms, Shift, the rulers, the grid and snap guides, colour or greys, the bars and the sidebar's decks. */

import { CM, colorBarElement, drawRuler, zoomHistory, snapTargets, snapOffset } from './core/draw/view.js';
import { galleryHtml, galleryChoice } from './core/draw/gallery.js';
import { showPanel, readFields, escapeHtml } from './core/panel.js';
import { DOCUMENT_VIEW } from './model.js';

/** The bars and panes View shows or hides, by the element that holds each and the setting that keeps it. */
export const BARS = {
  standard: ['toolbar-standard', 'toolbarStandard'],
  draw: ['toolbar-draw', 'toolbarDraw'],
  lines: ['toolbar-drawing', 'toolbarLines'],
  status: ['statusbar', 'statusBar'],
  pages: ['pages-pane', 'pagePane'],
  sidebar: ['properties', 'sidebar'],
  colors: ['color-bar', 'colorBar'],
};

/** View › User Interface: the layouts of LibreOffice that GRT's bars make, each the bars it shows; GRT has no tabbed bar. */
export const LAYOUTS = [
  ['standard', 'Standard Toolbar', { toolbarStandard: true, toolbarDraw: true, toolbarLines: true, sidebar: true }],
  ['single', 'Single Toolbar', { toolbarStandard: true, toolbarDraw: false, toolbarLines: false, sidebar: false }],
  ['sidebar', 'Sidebar', { toolbarStandard: false, toolbarDraw: true, toolbarLines: false, sidebar: true }],
];

/** A colour of the Color Bar given to the area of nodes and objects, or to their line; 'none' takes it away. */
export function paintItems(items, colour, line = false) {
  for (const item of items) {
    if (!line) item.fillLook = colour === 'none' ? { type: 'none' } : { type: 'solid', color: colour };
    else if (colour === 'none') item.line = { ...(item.line ?? {}), style: 'none' };
    else {
      const { style, ...rest } = item.line ?? {};
      item.line = { width: 2, ...rest, ...(style && style !== 'none' ? { style } : {}), color: colour };
    }
  }
  return items.length > 0;
}

/** The box round some nodes and objects, or null. */
export function boundsOf(items) {
  const usable = items.filter((o) => o && [o.x, o.y, o.w, o.h].every(Number.isFinite));
  if (!usable.length) return null;
  const x = Math.min(...usable.map((o) => o.x));
  const y = Math.min(...usable.map((o) => o.y));
  return { x, y, w: Math.max(...usable.map((o) => o.x + o.w)) - x, h: Math.max(...usable.map((o) => o.y + o.h)) - y };
}

/**
 * @param {{workspace: HTMLElement, canvas: SVGSVGElement, renderer: Object, model: () => Object, draw: () => void,
 *   toast: (text: string) => void, settings: () => Object, updateSettings: (patch: Object) => Promise<boolean>,
 *   chosen: () => Object[], colour: (colour: string, line: boolean) => void, applyStyle: (key: string) => void,
 *   drawShape: (type: string) => void, goToPage: (index: number) => void, select: (ids: string[]) => void, shown?: () => boolean}} app
 */
export function graphsView(app) {
  const r = app.renderer;
  const doc = app.workspace.ownerDocument;
  const history = zoomHistory();
  let mode = null;
  const state = () => ({ ...r.view });
  const area = () => app.canvas.getBoundingClientRect();
  const most = (scale) => Math.min(Math.max(Number.isFinite(scale) ? scale : 1, 0.1), 8);

  /** An option of View: the drawing's own where it keeps one, as Draw does, else the program's. */
  function option(key) {
    if (key === 'snapToGrid') return Boolean(app.model().meta.snapToGrid);
    const own = DOCUMENT_VIEW.includes(key) ? app.model().view?.[key] : undefined;
    return Boolean(typeof own === 'boolean' ? own : app.settings()[key]);
  }

  /** A zoom by some means, the one before it kept for Zoom Previous. */
  function zoomed(how) {
    history.push(state());
    how();
    app.draw();
  }

  const zoom = {
    entire: () => zoomed(() => r.fitBox(app.model().pageFrame(), 16)),
    pageWidth: () => zoomed(() => {
      const page = app.model().pageFrame();
      const scale = most((area().width - 32) / page.w);
      // The top of the page shows first.
      r.view = { scale, x: page.x - 16 / scale, y: page.y - 16 / scale };
      r.applyView();
    }),
    optimal: () => zoomed(() => r.fit(app.model())),
    percent: (n) => zoomed(() => r.setScale(n / 100)),
    is: (n) => Math.abs(r.view.scale * 100 - n) < 0.5,
    objects: () => {
      const box = boundsOf(app.chosen());
      if (!box) { app.toast('Choose the nodes or objects to zoom onto first'); return; }
      zoomed(() => r.fitBox(box, 24));
    },
    previous: () => {
      const last = history.previous(state());
      if (!last) { app.toast('No zoom before this one'); return; }
      r.view = last;
      r.applyView();
      app.draw();
    },
    next: () => {
      const last = history.next(state());
      if (!last) { app.toast('No zoom after this one'); return; }
      r.view = last;
      r.applyView();
      app.draw();
    },
    canPrevious: () => history.canPrevious(),
    canNext: () => history.canNext(),
    dialog: async () => {
      const now = Math.round(r.view.scale * 100);
      const ok = await showPanel('Zoom', `
        <fieldset><legend>Zoom factor</legend>
          <label class="inline"><input type="radio" name="zf" data-field="how" value="optimal"> Optimal</label>
          <label class="inline"><input type="radio" name="zf" data-field="how" value="width"> Fit width</label>
          <label class="inline"><input type="radio" name="zf" data-field="how" value="entire"> Fit width and height</label>
          <label class="inline"><input type="radio" name="zf" data-field="how" value="100"> 100%</label>
          <label class="inline"><input type="radio" name="zf" data-field="how" value="variable" checked> Variable</label>
          <label>Percent <input type="number" data-field="percent" min="10" max="800" step="1" value="${now}"></label>
        </fieldset>`, 'OK');
      if (!ok) return;
      const v = readFields();
      if (v.how === 'width') zoom.pageWidth();
      else if (v.how === 'optimal') zoom.optimal();
      else if (v.how === 'entire') zoom.entire();
      else if (v.how === '100') zoom.percent(100);
      else zoom.percent(Math.max(10, Math.min(800, Number(v.percent) || 100)));
    },
  };

  // Shift drags the view about; Zoom & Pan zooms in on a click, out on Shift and a click, onto a part dragged round.
  let drag = null;
  app.workspace.addEventListener('mousedown', (event) => {
    if (!mode || event.button !== 0 || (!app.canvas.contains(event.target) && !event.target?.closest?.('#draw-host'))) return;
    event.preventDefault();
    event.stopPropagation();
    drag = { x: event.clientX, y: event.clientY, last: { x: event.clientX, y: event.clientY }, before: state(), moved: false };
  }, true);
  doc.defaultView.addEventListener('mousemove', (event) => {
    if (!drag) return;
    if (Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) > 4) drag.moved = true;
    if (mode === 'hand') {
      r.panBy(event.clientX - drag.last.x, event.clientY - drag.last.y);
      drag.last = { x: event.clientX, y: event.clientY };
      app.draw();
    }
  }, true);
  doc.defaultView.addEventListener('mouseup', (event) => {
    if (!drag) return;
    const start = drag;
    drag = null;
    event.stopPropagation();
    if (mode === 'hand') {
      if (start.moved) history.push(start.before);
      return;
    }
    if (mode !== 'zoom') return;
    if (start.moved) {
      const a = r.toDiagram(start.x, start.y);
      const b = r.toDiagram(event.clientX, event.clientY);
      zoomed(() => r.fitBox({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }, 0));
      return;
    }
    zoomed(() => r.zoomAt(event.clientX, event.clientY, event.shiftKey ? 1 / 1.5 : 1.5));
  }, true);
  app.workspace.addEventListener('dblclick', (event) => { if (mode) { event.preventDefault(); event.stopPropagation(); } }, true);
  doc.addEventListener('keydown', (event) => {
    if (mode && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); useMode(mode); }
  }, true);

  function useMode(next) {
    mode = mode === next ? null : next;
    app.workspace.classList.toggle('hand-tool', mode === 'hand');
    app.workspace.classList.toggle('zoom-tool', mode === 'zoom');
    if (mode) app.toast(mode === 'hand' ? 'Drag to move the view about; Esc ends' : 'Click to zoom in, Shift and click to zoom out, drag round a part to show it; Esc ends');
  }

  /** The rulers along the top and the left, in centimetres from the page's corner, the chosen things' extent shaded. */
  function drawRulers() {
    const on = option('rulers');
    for (const vertical of [false, true]) {
      const id = vertical ? 'ruler-v' : 'ruler-h';
      let canvas = doc.getElementById(id);
      if (!on) { canvas?.classList.add('hidden'); continue; }
      if (!canvas) {
        canvas = doc.createElement('canvas');
        canvas.id = id;
        canvas.className = `ruler ${vertical ? 'vertical' : 'horizontal'}`;
        canvas.setAttribute('aria-hidden', 'true');
        app.workspace.append(canvas);
      }
      canvas.classList.remove('hidden');
      const box = area();
      const page = app.model().pageFrame();
      const s = r.view.scale;
      const chosen = boundsOf(app.chosen());
      const along = (v, origin) => (v - origin) * s;
      drawRuler(canvas, {
        vertical,
        length: vertical ? box.height : box.width,
        origin: vertical ? along(page.y, r.view.y) : along(page.x, r.view.x),
        size: (vertical ? page.h : page.w) * s,
        perCm: CM * s,
        chosen: chosen ? (vertical ? { from: along(chosen.y, r.view.y), span: chosen.h * s } : { from: along(chosen.x, r.view.x), span: chosen.w * s }) : null,
      });
    }
  }

  /** Colour, greys or black and white, on screen only: the file and what is printed keep their colours. */
  const quality = {
    set: async (value) => { await app.updateSettings({ displayQuality: value }); apply(); },
    is: (value) => (app.settings().displayQuality ?? 'color') === value,
  };

  const bars = {
    toggle: async (which) => {
      await app.updateSettings({ [BARS[which][1]]: !bars.shown(which) });
      apply();
      app.draw();
    },
    shown: (which) => app.settings()[BARS[which][1]] ?? which !== 'colors',
    /** The layout the bars shown make, or null when they make none of them. */
    layout: () => LAYOUTS.find(([, , set]) => Object.entries(set).every(([key, on]) => (app.settings()[key] ?? true) === on))?.[0] ?? null,
    choose: async () => {
      const now = bars.layout();
      const ok = await showPanel('Select Your Preferred User Interface', `<fieldset><legend>User interface</legend>${LAYOUTS.map(([id, label]) => `<label class="inline"><input type="radio" name="ui-layout" data-field="layout" value="${id}"${id === (now ?? 'standard') ? ' checked' : ''}> ${escapeHtml(label)}</label>`).join('')}</fieldset>
        <p class="hint">Each shows a set of the bars; View › Toolbars and Sidebar change them one by one.</p>`, 'Apply');
      if (!ok) return false;
      const chosen = LAYOUTS.find(([id]) => id === readFields().layout);
      if (!chosen) return false;
      await app.updateSettings({ ...chosen[2] });
      apply();
      app.draw();
      return true;
    },
  };

  function colorBar() {
    let bar = doc.getElementById('color-bar');
    if (bar) return bar;
    bar = colorBarElement(doc, (colour, line) => app.colour(colour, line));
    bar.id = 'color-bar';
    const status = doc.getElementById('statusbar');
    status?.parentNode?.insertBefore(bar, status);
    return bar;
  }

  /** An option of View switched: kept with the drawing where Draw keeps it there, and for the next drawings. */
  async function toggle(key) {
    const value = !option(key);
    if (key === 'snapToGrid') app.setSnapToGrid(value);
    else if (DOCUMENT_VIEW.includes(key)) app.model().view[key] = value;
    await app.updateSettings({ [key]: value });
    apply();
    app.draw();
  }

  /** The settings shown: the bars, the quality, the grid and guides in front or behind, the rulers. */
  function apply() {
    const s = app.settings();
    if (bars.shown('colors')) colorBar();
    for (const [which, [id]] of Object.entries(BARS)) {
      doc.getElementById(id)?.classList.toggle('hidden', !bars.shown(which));
    }
    const q = s.displayQuality ?? 'color';
    app.canvas.classList.toggle('quality-grayscale', q === 'grayscale');
    app.canvas.classList.toggle('quality-bw', q === 'bw');
    app.workspace.classList.toggle('with-rulers', option('rulers'));
    r.layers.grid.style.display = option('showGrid') ? '' : 'none';
    r.placeLayers({ gridFront: option('gridFront'), guidesFront: s.snapGuidesFront !== false });
    drawRulers();
  }

  /** What a move snaps to, as View, Snap Guides has it. */
  const snapWanted = () => ({ guides: option('snapGuides'), borders: option('snapBorders'), points: option('snapPoints'), margins: option('snapMargins') });

  /** The page's margins a move snaps to: those of a page with a size of its own. */
  const snapPage = () => {
    const frame = app.model().pageFrame();
    if (!frame.fixed) return null;
    const m = frame.margins;
    return { x: frame.x + m.l, y: frame.y + m.t, w: frame.w - m.l - m.r, h: frame.h - m.t - m.b };
  };

  /** What to add to a move of nodes so their box lands on a guide, a border, a point or a margin. */
  function snapMove(box, movingIds) {
    const want = snapWanted();
    if (!(want.guides || want.borders || want.points || want.margins)) return { dx: 0, dy: 0 };
    const model = app.model();
    const moving = new Set(movingIds);
    const boxes = [...model.nodes.filter((n) => !n.hidden && !moving.has(n.id)), ...(model.objects ?? [])];
    return snapOffset(box, snapTargets(want, { lines: model.meta.guides ?? [], page: snapPage(), boxes }), 8);
  }

  /** The snap guides drawn on the canvas, or none. */
  const snapLines = () => (app.settings().showSnapGuides === false ? [] : app.model().meta.guides ?? []);

  // The sidebar's decks beside Properties: Styles to apply, the Navigator's pages, nodes and objects, the Gallery's shapes.
  const words = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const KIND = { shape: 'Shape', path: 'Drawing', line: 'Line', connector: 'Connector', image: 'Image', group: 'Group', chart: 'Chart', formula: 'Formula', scene3d: '3D Scene', media: 'Media', control: 'Control', table: 'Table' };
  const decks = [
    {
      id: 'styles', label: 'Styles',
      html: () => `<ul class="deck-list">${Object.keys(app.model().styles).map((key) => `<li><button type="button" data-deck-style="${escapeHtml(key)}">${escapeHtml(key)}</button></li>`).join('')}</ul>`,
      click: (event) => { const b = event.target.closest('[data-deck-style]'); if (b) app.applyStyle(b.dataset.deckStyle); },
    },
    {
      id: 'navigator', label: 'Navigator',
      html: () => {
        const model = app.model();
        return `<ul class="deck-list nav-pages">${model.pages.map((page, i) => {
          const here = i === model.current;
          const items = here ? `<ul>${[
            ...page.nodes.filter((n) => !n.hidden).map((n) => [n.id, n.name || words(n.text) || 'Node']),
            ...(page.objects ?? []).map((o) => [o.id, o.name || `${KIND[o.kind] ?? o.kind}${words(o.text) ? `: ${words(o.text)}` : ''}`]),
          ].map(([id, label]) => `<li><button type="button" data-nav-page="${i}" data-nav-item="${escapeHtml(id)}">${escapeHtml(label)}</button></li>`).join('')}</ul>` : '';
          return `<li><button type="button" data-nav-page="${i}"${here ? ' aria-current="true"' : ''}>${i + 1}. ${escapeHtml(page.name)}</button>${items}</li>`;
        }).join('')}</ul>`;
      },
      click: (event) => {
        const b = event.target.closest('[data-nav-page]');
        if (!b) return;
        app.goToPage(Number(b.dataset.navPage));
        if (b.dataset.navItem) app.select([b.dataset.navItem]);
      },
    },
    {
      id: 'gallery', label: 'Gallery', html: () => galleryHtml(),
      click: (event) => { const type = galleryChoice(event); if (type) { app.drawShape(type); app.toast('Drag on the page to draw it'); } },
    },
  ];

  return {
    zoom, quality, bars, apply, toggle, option, drawRulers, decks, snapMove, snapPage, snapWanted, snapLines,
    mode: (m) => useMode(m), modeIs: (m) => mode === m,
    /** A deck of the sidebar brought to the front, the sidebar shown if it was hidden. */
    deck: async (id, properties) => {
      if (!bars.shown('sidebar')) await bars.toggle('sidebar');
      properties?.show(id);
    },
    deckIs: (id) => bars.shown('sidebar') && doc.querySelector(`#${BARS.sidebar[0]} [data-deck][aria-selected="true"]`)?.dataset.deck === id,
  };
}
