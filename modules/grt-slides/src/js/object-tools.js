/** Format and Insert commands on a slide's objects: Shadow, To 3D, Theme, Interaction, Fontwork, QR and Barcode, sounds and films, ImageMap, Color Replacer. */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { convertTo3d } from './core/draw/objects.js';
import { COLOR_THEMES, THEME_SLOTS, cleanTheme } from './core/color-themes.js';
import { barcodeDialog } from './core/barcode-dialog.js';
import { cleanMedia, mediaType, MEDIA_LIMIT } from './core/draw/media.js';
import { imageMapDialog } from './core/image-map-dialog.js';
import { decodePixels, encodePixels } from './core/draw/image-filters.js';
import { ACTIONS, cleanAction } from './model.js';

const SHADOWED = new Set(['text', 'image', 'shape', 'path', 'connector', 'group', 'scene3d']);

/** Format › Shadow: on for every object chosen, or off when all of them have one. */
export function toggleShadow(elements) {
  const able = elements.filter((e) => SHADOWED.has(e.kind));
  if (!able.length) return false;
  const off = able.every((e) => e.shadow);
  for (const e of able) {
    if (off) delete e.shadow; else e.shadow = true;
  }
  return true;
}

/** Convert › To 3D and To 3D Rotation Object: Slides' own fill colour becomes the solid's colour. */
export function makeSolid(element, how) {
  if (!element.fillLook && /^#[0-9a-f]{6}$/i.test(element.fill ?? '')) element.fillLook = { type: 'solid', color: element.fill };
  const done = convertTo3d(element, how);
  if (done) delete element.fill;
  return done;
}

/** Format › Theme: the colour set kept with the presentation; shapes with no colour of their own take its first accent. */
export function applyColorTheme(model, theme) {
  const chosen = cleanTheme(theme);
  model.colorTheme = chosen && chosen.name !== 'LibreOffice' ? chosen : null;
  model.theme = { ...model.theme, accent: chosen ? chosen.colors.accent1 : model.theme.accent };
  model.dirty = true;
  return true;
}

/** Tools › Color Replacer: each colour within its tolerance of a source becomes its replacement; transparent pixels may become a colour. */
export function replaceColours(pixels, rules, transparent = null) {
  const out = new Uint8ClampedArray(pixels.data);
  const parse = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const list = rules.filter((r) => /^#[0-9a-f]{6}$/i.test(r.from) && /^#[0-9a-f]{6}$/i.test(r.to)).map((r) => ({ from: parse(r.from), to: parse(r.to), room: Math.round((Math.max(0, Math.min(99, Number(r.tolerance) || 0)) / 100) * 255) }));
  const fill = transparent && /^#[0-9a-f]{6}$/i.test(transparent) ? parse(transparent) : null;
  let changed = 0;
  for (let i = 0; i < out.length; i += 4) {
    if (fill && out[i + 3] === 0) {
      [out[i], out[i + 1], out[i + 2]] = fill;
      out[i + 3] = 255;
      changed += 1;
      continue;
    }
    for (const r of list) {
      if (Math.abs(out[i] - r.from[0]) <= r.room && Math.abs(out[i + 1] - r.from[1]) <= r.room && Math.abs(out[i + 2] - r.from[2]) <= r.room) {
        [out[i], out[i + 1], out[i + 2]] = r.to;
        changed += 1;
        break;
      }
    }
  }
  return { width: pixels.width, height: pixels.height, data: out, changed };
}

/** The size a sound or a film's frame is drawn at, as Impress places one. */
export const mediaBox = (mime) => (String(mime).startsWith('audio') ? { w: 300, h: 60 } : { w: 640, h: 360 });

/** Media Player: what is known of a sound or a film without playing it. */
export function mediaDetails(element, bytes) {
  const m = cleanMedia(element.media);
  return [
    ['Kind', m.mime.startsWith('audio') ? 'Sound' : 'Film'],
    ['Name', m.name],
    ['Type', m.mime],
    ['Size', bytes ? `${(bytes.length / 1024 / 1024).toFixed(2)} MB` : m.link ? `Linked to ${m.link}` : 'Missing'],
    ['Repeat', m.loop ? 'Yes' : 'No'],
    ['Mute', m.mute ? 'Yes' : 'No'],
    ['Volume', `${m.volume} dB`],
  ];
}

/**
 * @param {{model: () => Object, slideId: () => string, chosen: () => Object[], change: (fn) => any, toast: (m: string) => void,
 *   select: (ids: string[]) => void, keep: (bytes: Uint8Array, name: string, type?: string) => Promise<string>, bytes: (resource: string) => ?Uint8Array,
 *   href: (resource: string) => ?string, pickMedia: () => Promise<?{bytes: Uint8Array, name: string}>, saveBytes: (bytes, name) => Promise<void>, slides: () => Object[]}} app
 */
export function objectTools(app) {
  const place = (object) => app.change(() => {
    const model = app.model();
    const { w, h } = model.canvas;
    const made = model.addDrawing(app.slideId(), { ...object, x: Math.round((w - object.w) / 2), y: Math.round((h - object.h) / 2) });
    app.select([made.id]);
  });
  const oneOf = (kind) => app.chosen().find((e) => e.kind === kind) ?? null;

  return {
    shadow: () => app.change(() => toggleShadow(app.chosen()) || (app.toast('Choose an object first'), false)),
    shadowOn: () => {
      const able = app.chosen().filter((e) => SHADOWED.has(e.kind));
      return able.length > 0 && able.every((e) => e.shadow);
    },

    convert3d: (how) => app.change(() => app.chosen().map((e) => makeSolid(e, how)).some(Boolean) || (app.toast('Choose a shape or a curve to make 3D'), false)),

    theme: async () => {
      const model = app.model();
      const current = model.colorTheme?.name ?? 'LibreOffice';
      const swatch = (c) => `<span class="theme-swatch" style="background:${c}"></span>`;
      const rows = COLOR_THEMES.map((t) => `<label class="inline theme-row"><input type="radio" name="theme" data-field="theme" value="${escapeHtml(t.name)}"${t.name === current ? ' checked' : ''}> <strong>${escapeHtml(t.name)}</strong> ${THEME_SLOTS.slice(0, 10).map((slot) => swatch(t.colors[slot])).join('')}</label>`).join('');
      const choice = await showChoice('Theme', `<div class="theme-list">${rows}</div><p class="hint">Shapes with no colour of their own take the theme's first accent; the colours are kept with the master slides.</p>`, [
        { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true },
      ]);
      if (choice !== 'ok') return;
      const picked = COLOR_THEMES.find((t) => t.name === readFields().theme);
      if (!picked) return;
      app.change(() => applyColorTheme(app.model(), picked));
      app.toast(`Theme: ${picked.name}`);
    },

    interaction: async () => {
      const chosen = app.chosen();
      if (!chosen.length) { app.toast('Choose an object first'); return; }
      const now = chosen[0].action ?? { type: 'none' };
      const slides = app.slides();
      const html = `<label class="field"><span>Action at mouse click</span><select data-field="type">${Object.entries(ACTIONS).map(([id, label]) => `<option value="${id}"${id === now.type ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
        <label class="field"><span>Slide</span><select data-field="slide">${slides.map((s, i) => `<option value="${escapeHtml(s.id)}"${now.type === 'slide' && now.target === s.id ? ' selected' : ''}>${escapeHtml(s.name ?? `Slide ${i + 1}`)}</option>`).join('')}</select></label>
        <label class="field"><span>Document or web address</span><input type="text" data-field="url" spellcheck="false" value="${now.type === 'url' ? escapeHtml(now.target) : ''}"></label>
        <p class="hint">Clicking the object in the slide show does this. A web address is shown, never opened by itself.</p>`;
      if (!(await showPanel('Interaction', html, 'OK'))) return;
      const f = readFields();
      const action = cleanAction({ type: f.type, target: f.type === 'slide' ? f.slide : f.url });
      if (f.type !== 'none' && !action) { app.toast(f.type === 'url' ? 'Type the address first' : 'Choose a slide first'); return; }
      app.change(() => { for (const e of app.chosen()) { if (action) e.action = { ...action }; else delete e.action; } });
    },

    fontwork: async () => {
      const found = await showPanel('Fontwork', `<label class="field"><span>Text</span><input type="text" data-field="text" maxlength="500" value="Fontwork"></label>
        <label class="field"><span>Along</span><select data-field="shape"><option value="sinusoid">A wave</option><option value="block-arc">An arch</option><option value="circle">A circle</option><option value="rectangle">A straight line</option></select></label>`, 'Insert');
      if (!found) return;
      const f = readFields();
      const words = String(f.text ?? '').trim();
      if (!words) { app.toast('Type the text first'); return; }
      const shape = ['sinusoid', 'block-arc', 'circle', 'rectangle'].includes(f.shape) ? f.shape : 'sinusoid';
      const w = Math.max(320, Math.min(1600, words.length * 44));
      place({ kind: 'shape', shape, w, h: shape === 'circle' ? w : Math.round(w / 3), fillLook: { type: 'none' }, line: { color: app.model().theme.accent ?? '#2a6099', width: 3 }, textPath: true, pathText: words, name: 'Fontwork' });
    },

    barcode: async () => {
      const made = await barcodeDialog({ toast: app.toast });
      if (!made) return;
      const resource = await app.keep(new TextEncoder().encode(made.svg), 'code.svg', 'image/svg+xml');
      const scale = Math.max(1, Math.round(300 / Math.max(made.width, made.height)));
      place({ kind: 'image', resource, fit: 'contain', w: made.width * scale, h: made.height * scale, name: made.name, description: made.code.text });
    },

    media: async () => {
      const picked = await app.pickMedia();
      if (!picked) return;
      const mime = mediaType(picked.name);
      if (!mime) { app.toast('That is not a sound or a film GRT knows'); return; }
      if (picked.bytes.length > MEDIA_LIMIT) { app.toast('Sounds and films up to 50 MB go into a presentation'); return; }
      const resource = await app.keep(picked.bytes, picked.name, mime);
      place({ kind: 'media', ...mediaBox(mime), resource, name: picked.name, media: { mime, name: picked.name } });
      app.toast(`${picked.name} is kept in the presentation; GRT does not play sounds or films`);
    },

    mediaPlayer: async () => {
      const o = oneOf('media');
      if (!o) { app.toast('Choose a sound or a film first'); return; }
      const m = cleanMedia(o.media);
      const rows = mediaDetails(o, app.bytes(o.resource)).map(([k, v]) => `<tr><th scope="row">${k}</th><td>${escapeHtml(v)}</td></tr>`).join('');
      const html = `<table class="details">${rows}</table>
        <label class="inline"><input type="checkbox" data-field="loop"${m.loop ? ' checked' : ''}> Repeat</label>
        <label class="inline"><input type="checkbox" data-field="mute"${m.mute ? ' checked' : ''}> Mute</label>
        <label class="field"><span>Volume (dB)</span><input type="number" data-field="volume" min="-100" max="20" value="${m.volume}"></label>
        <p class="hint">GRT keeps sounds and films and never plays them; Save keeps a copy to play elsewhere.</p>`;
      const choice = await showChoice('Media Player', html, [{ id: 'save', label: 'Save…' }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true }]);
      if (choice === 'cancel' || !choice) return;
      const f = readFields();
      app.change(() => { o.media = { ...o.media, loop: f.loop === true, mute: f.mute === true, volume: Math.round(Number(f.volume) || 0) }; });
      if (choice === 'save') {
        const bytes = app.bytes(o.resource);
        if (!bytes) { app.toast(m.link ? `This one is only linked, to ${m.link}` : 'The file is missing'); return; }
        await app.saveBytes(bytes, m.name);
      }
    },

    imageMap: async () => {
      const o = app.chosen().length === 1 ? oneOf('image') : null;
      if (!o) { app.toast('Choose a picture first'); return; }
      const map = await imageMapDialog({ w: o.w, h: o.h, resource: app.href(o.resource) ?? '', imageMap: o.imageMap });
      if (!map) return;
      app.change(() => { if (map.length) o.imageMap = map; else delete o.imageMap; });
    },

    colorReplacer: async () => {
      const o = oneOf('image');
      const bytes = o && app.bytes(o.resource);
      if (!bytes) { app.toast('Choose a picture first'); return; }
      const row = (i, from, to) => `<div class="form-grid"><label class="inline"><input type="checkbox" data-field="on${i}"${i === 0 ? ' checked' : ''}> Source colour</label>
        <input type="color" data-field="from${i}" value="${from}" aria-label="Source colour ${i + 1}">
        <label class="field"><span>Tolerance (%)</span><input type="number" data-field="tol${i}" min="0" max="99" value="10"></label>
        <label class="field"><span>Replace with</span><input type="color" data-field="to${i}" value="${to}"></label></div>`;
      const html = `${[0, 1, 2, 3].map((i) => row(i, ['#ffffff', '#000000', '#ff0000', '#0000ff'][i], '#ffffff')).join('')}
        <label class="inline"><input type="checkbox" data-field="clear"> Transparency</label> <input type="color" data-field="clearTo" value="#ffffff" aria-label="Replace transparency with">`;
      if (!(await showPanel('Color Replacer', html, 'Replace'))) return;
      const f = readFields();
      const rules = [0, 1, 2, 3].filter((i) => f[`on${i}`]).map((i) => ({ from: f[`from${i}`], to: f[`to${i}`], tolerance: f[`tol${i}`] }));
      try {
        const type = /\.jpe?g$/i.test(o.resource) ? 'image/jpeg' : /\.svg$/i.test(o.resource) ? 'image/svg+xml' : 'image/png';
        const made = replaceColours(await decodePixels(bytes, type), rules, f.clear ? f.clearTo : null);
        if (!made.changed) { app.toast('No colour of the picture was within the tolerance'); return; }
        const encoded = await encodePixels(made, { format: 'png' });
        const resource = await app.keep(encoded.bytes, 'picture.png', 'image/png');
        app.change(() => { o.resource = resource; });
      } catch (error) {
        app.toast(`Could not replace the colours: ${error.message}`);
      }
    },
  };
}
