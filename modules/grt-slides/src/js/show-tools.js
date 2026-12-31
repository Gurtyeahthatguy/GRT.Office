/** Slide Show: Slide Show Settings, Custom Slide Show and the timings Rehearse Timings keeps. */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { showSettings, cleanShowSettings, cleanCustomShows } from './show-settings.js';

const slideLabel = (slide, i) => `${i + 1}. ${slide.name ?? `Slide ${i + 1}`}`;
const option = (value, label, chosen) => `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;
const check = (label, name, on) => `<label class="inline"><input type="checkbox" data-field="${name}"${on ? ' checked' : ''}> ${escapeHtml(label)}</label>`;
const radio = (label, name, value, on) => `<label class="inline"><input type="radio" name="${name}" data-field="${name}" value="${value}"${on ? ' checked' : ''}> ${escapeHtml(label)}</label>`;

/** The settings a filled-in Slide Show Settings dialog gives. */
export function settingsFromFields(f) {
  return cleanShowSettings({
    range: f.range, from: f.from, custom: f.custom, mode: f.mode, pause: Number(f.pause) || 0, logo: f.logo === true,
    manual: f.manual === true, pointer: f.pointer !== false, pen: f.pen === true, navigator: f.navigator === true,
    animations: f.animations !== false, clickChanges: f.clickChanges !== false, onTop: f.onTop === true,
  });
}

/** The time each slide was shown while timings were rehearsed, kept as its own, to the tenth of a second. */
export function applyTimings(model, times) {
  let count = 0;
  for (const [id, seconds] of times) {
    const slide = model.slides.find((s) => s.id === id);
    if (!slide || !(seconds > 0)) continue;
    slide.duration = Math.min(86400, Math.max(0.1, Math.round(seconds * 10) / 10));
    count += 1;
  }
  if (count) model.dirty = true;
  return count;
}

/**
 * @param {{model: () => Object, change: Function, toast: Function, present: (options: Object) => void}} app
 */
export function showTools(app) {
  const model = () => app.model();

  /** Slide Show, Slide Show Settings: which slides, how they are shown, and what the mouse and clicks do. */
  async function settingsDialog() {
    const s = showSettings(model().show);
    const slides = model().slides;
    const shows = model().customShows;
    const ok = await showPanel('Slide Show Settings', `<div class="panel-form">
      <fieldset><legend>Range</legend>
        ${radio('All slides', 'range', 'all', s.range === 'all')}
        ${radio('From:', 'range', 'from', s.range === 'from')}
        <select data-field="from">${slides.map((slide, i) => option(slide.id, slideLabel(slide, i), s.from ?? slides[0]?.id)).join('')}</select>
        ${shows.length ? `${radio('Custom slide show:', 'range', 'custom', s.range === 'custom')}<select data-field="custom">${shows.map((x) => option(x.name, x.name, s.custom)).join('')}</select>` : ''}
      </fieldset>
      <fieldset><legend>Presentation Mode</legend>
        ${radio('Full screen', 'mode', 'full', s.mode === 'full')}
        ${radio('In a window', 'mode', 'window', s.mode === 'window')}
        ${radio('Loop and repeat after:', 'mode', 'loop', s.mode === 'loop')}
        <label>Pause, in seconds<input type="number" min="0" max="3600" step="1" data-field="pause" value="${s.pause}"></label>
        ${check('Show logo', 'logo', s.logo)}
      </fieldset>
      <fieldset><legend>Options</legend>
        ${check('Change slides manually', 'manual', s.manual)}
        ${check('Mouse pointer visible', 'pointer', s.pointer)}
        ${check('Mouse pointer as pen', 'pen', s.pen)}
        ${check('Navigator visible', 'navigator', s.navigator)}
        ${check('Animations allowed', 'animations', s.animations)}
        ${check('Change slides by clicking on background', 'clickChanges', s.clickChanges)}
        ${check('Presentation always on top', 'onTop', s.onTop)}
      </fieldset></div>`, 'OK');
    if (!ok) return;
    const next = settingsFromFields(readFields());
    app.change(() => {
      if (JSON.stringify(next) === JSON.stringify(cleanShowSettings(model().show))) return false;
      model().show = next;
      return true;
    });
  }

  /** Define Custom Slide Show: a name and the slides it shows, in the order chosen. */
  async function defineShow(show) {
    const slides = model().slides;
    const label = (id) => { const i = slides.findIndex((s) => s.id === id); return i < 0 ? '' : slideLabel(slides[i], i); };
    const answer = showPanel('Define Custom Slide Show', `<div class="panel-form">
      <label>Name<input data-field="name" maxlength="100" value="${escapeHtml(show.name)}"></label>
      <div class="custom-show-lists">
        <label>Existing slides<select data-cs-all multiple size="10">${slides.map((s, i) => `<option value="${escapeHtml(s.id)}">${escapeHtml(slideLabel(s, i))}</option>`).join('')}</select></label>
        <p><button type="button" data-cs="add">&gt;&gt;</button> <button type="button" data-cs="remove">&lt;&lt;</button> <button type="button" data-cs="up">Move Up</button> <button type="button" data-cs="down">Move Down</button></p>
        <label>Selected slides<select data-cs-chosen multiple size="10">${show.slides.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(label(id))}</option>`).join('')}</select></label>
      </div></div>`, 'OK');
    const body = document.getElementById('panel-body');
    const all = body?.querySelector('[data-cs-all]');
    const chosen = body?.querySelector('[data-cs-chosen]');
    body?.addEventListener('click', (event) => {
      const button = event.target.closest?.('[data-cs]');
      if (!button || !all || !chosen) return;
      const what = button.dataset.cs;
      if (what === 'add') for (const o of all.selectedOptions) chosen.append(new Option(o.textContent, o.value));
      if (what === 'remove') for (const o of [...chosen.selectedOptions]) o.remove();
      const at = chosen.selectedOptions[0];
      if (what === 'up' && at?.previousElementSibling) chosen.insertBefore(at, at.previousElementSibling);
      if (what === 'down' && at?.nextElementSibling) chosen.insertBefore(at, at.nextElementSibling.nextElementSibling);
    });
    if (!await answer) return null;
    return { name: String(readFields().name ?? '').trim().slice(0, 100), slides: chosen ? [...chosen.options].map((o) => o.value) : show.slides };
  }

  /** Slide Show, Custom Slide Show: the named shows, made, changed, copied, taken away, chosen or started. */
  async function customShows() {
    for (let guard = 0; guard < 200; guard += 1) {
      const shows = model().customShows;
      const s = showSettings(model().show);
      const answer = showChoice('Custom Slide Shows', `<div class="panel-form">
        ${shows.length ? `<div class="template-list" role="radiogroup" aria-label="Custom slide shows">${shows.map((x, i) => `<label class="inline"><input type="radio" name="cs" value="${i}"${(s.custom ? x.name === s.custom : i === 0) ? ' checked' : ''}> ${escapeHtml(x.name)} <span class="hint">${x.slides.length} slide(s)</span></label>`).join('')}</div>` : '<p class="hint">No custom slide shows yet.</p>'}
        ${check('Use custom slide show', 'use', s.range === 'custom')}</div>`,
      [{ id: 'close', label: 'Close' }, { id: 'new', label: 'New…' }, ...(shows.length ? [{ id: 'edit', label: 'Edit…' }, { id: 'copy', label: 'Copy' }, { id: 'delete', label: 'Delete' }, { id: 'start', label: 'Start' }] : []), { id: 'ok', label: 'OK', primary: true }]);
      const body = document.getElementById('panel-body');
      const result = await answer;
      const picked = shows[Number(body?.querySelector('input[name="cs"]:checked')?.value ?? -1)] ?? null;
      const use = body?.querySelector('[data-field="use"]')?.checked === true;
      if (result === null || result === 'close') return;
      if (result === 'ok' || result === 'start') {
        app.change(() => {
          const next = cleanShowSettings({ ...model().show, range: use && picked ? 'custom' : model().show?.range === 'custom' ? 'all' : model().show?.range, custom: picked?.name });
          if (JSON.stringify(next) === JSON.stringify(cleanShowSettings(model().show))) return false;
          model().show = next;
          return true;
        });
        if (result === 'start' && picked) app.present({ custom: picked.name });
        return;
      }
      if (result === 'new' || (result === 'edit' && picked)) {
        const base = result === 'new' ? { name: uniqueName('New Custom Slide Show'), slides: [] } : picked;
        const made = await defineShow(base);
        if (!made?.name) continue;
        app.change(() => {
          const list = model().customShows.filter((x) => x !== picked || result === 'new');
          const name = list.some((x) => x.name === made.name) ? uniqueName(made.name) : made.name;
          model().customShows = cleanCustomShows([...list, { name, slides: made.slides }], new Set(model().slides.map((x) => x.id)));
          if (result === 'edit' && model().show?.custom === picked.name) model().show = cleanShowSettings({ ...model().show, custom: name });
        });
      } else if (result === 'copy' && picked) {
        app.change(() => { model().customShows = [...model().customShows, { name: uniqueName(`Copy of ${picked.name}`), slides: [...picked.slides] }]; });
      } else if (result === 'delete' && picked) {
        app.change(() => {
          model().customShows = model().customShows.filter((x) => x !== picked);
          if (model().show?.custom === picked.name) model().show = cleanShowSettings({ ...model().show, range: 'all', custom: null });
        });
      }
    }
  }

  function uniqueName(base) {
    const names = new Set(model().customShows.map((x) => x.name));
    if (!names.has(base)) return base;
    for (let n = 2; ; n += 1) if (!names.has(`${base} (${n})`)) return `${base} (${n})`;
  }

  /** Slide Show, Rehearse Timings: the show runs with a clock, and the time on each slide is kept when the person says so. */
  function rehearse() {
    app.present({ rehearse: async (times) => {
      if (!times.size) return;
      const total = [...times.values()].reduce((a, b) => a + b, 0);
      const keep = await showChoice('Rehearse Timings', `<p>Keep the new slide timings? The slides were shown for ${Math.round(total)} seconds in all; each will change by itself after its own time.</p>`,
        [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes', primary: true }]);
      if (keep === 'yes') app.change(() => applyTimings(model(), times) > 0);
    } });
  }

  return { settingsDialog, customShows, defineShow, rehearse };
}
