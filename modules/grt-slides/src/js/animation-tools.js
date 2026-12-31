/** View › Animation: the effects of the slide's objects, made, changed, ordered and played, as Impress's Animation deck has them. */

import { showPanel, readFields, escapeHtml } from './core/panel.js';
import { EFFECTS, STARTS, DIRECTIONS, cleanAnimations, animationSteps } from './show-settings.js';
import { effectFrames } from './present.js';

const CLASSES = { entrance: 'Entrance', emphasis: 'Emphasis', exit: 'Exit' };
const DIRECTION_NAMES = { 'from-bottom': 'From bottom', 'from-left': 'From left', 'from-right': 'From right', 'from-top': 'From top' };
const KIND = { text: 'Text', image: 'Image', shape: 'Shape', path: 'Drawing', line: 'Line', connector: 'Connector', group: 'Group', table: 'Table', chart: 'Chart', formula: 'Formula', media: 'Media', control: 'Control' };

/** What the deck calls an object: its name, or its kind and first words. */
export function objectName(element) {
  if (!element) return 'Missing object';
  if (element.name) return element.name;
  const words = element.kind === 'text' ? (element.content ?? []).map((r) => (r.object ? '' : r.text ?? '')).join(' ').replace(/\s+/g, ' ').trim().slice(0, 30) : '';
  return `${KIND[element.kind] ?? 'Object'}${words ? `: ${words}` : ''}`;
}

/** The effect's name in the deck, as Impress names it. */
export const effectName = (a) => EFFECTS[a.type]?.[a.effect] ?? a.effect;

/** The slide's animations with only those of objects still on it. */
export function liveAnimations(slide) {
  return cleanAnimations(slide?.animations, new Set((slide?.elements ?? []).map((e) => e.id)));
}

/** Adds one effect for each object chosen, after those the slide has. */
export function addAnimations(slide, ids, spec) {
  const made = cleanAnimations(ids.map((element) => ({ ...spec, element })), new Set(slide.elements.map((e) => e.id)));
  if (!made.length) return 0;
  slide.animations = [...liveAnimations(slide), ...made];
  return made.length;
}

/** Changes the effect at a place in the list; the object it moves stays the same. */
export function changeAnimation(slide, index, spec) {
  const list = liveAnimations(slide);
  if (!list[index]) return false;
  const [next] = cleanAnimations([{ ...list[index], ...spec, element: list[index].element }]);
  if (!next || JSON.stringify(next) === JSON.stringify(list[index])) return false;
  list[index] = next;
  slide.animations = list;
  return true;
}

export function removeAnimation(slide, index) {
  const list = liveAnimations(slide);
  if (!list[index]) return false;
  list.splice(index, 1);
  if (list.length) slide.animations = list; else delete slide.animations;
  return true;
}

/** Moves an effect up or down the list, which is the order the show plays them in. */
export function moveAnimation(slide, index, delta) {
  const list = liveAnimations(slide);
  const to = index + delta;
  if (!list[index] || to < 0 || to >= list.length) return false;
  [list[index], list[to]] = [list[to], list[index]];
  slide.animations = list;
  return true;
}

/** What the effect dialog's fields say. */
export function specFromFields(f) {
  const [type, effect] = String(f.effect ?? '').split(':');
  return {
    type, effect, start: f.start, direction: f.direction, duration: Number(f.duration), delay: Number(f.delay),
    ...(Number(f.repeat) > 1 ? { repeat: Number(f.repeat) } : { repeat: undefined }),
  };
}

/**
 * @param {{model: () => Object, slide: () => Object, selection: () => string[], change: Function, toast: Function, surface: () => ?HTMLElement}} app
 */
export function animationTools(app) {
  let chosen = 0;

  function effectDialog(title, a) {
    const options = Object.entries(EFFECTS).map(([type, list]) => `<optgroup label="${CLASSES[type]}">${Object.entries(list).map(([id, label]) => `<option value="${type}:${id}"${a.type === type && a.effect === id ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</optgroup>`).join('');
    return showPanel(title, `<div class="panel-form">
      <label>Effect<select data-field="effect">${options}</select></label>
      <label>Start<select data-field="start">${Object.entries(STARTS).map(([id, label]) => `<option value="${id}"${a.start === id ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <label>Direction<select data-field="direction">${DIRECTIONS.map((d) => `<option value="${d}"${(a.direction ?? 'from-bottom') === d ? ' selected' : ''}>${DIRECTION_NAMES[d]}</option>`).join('')}</select></label>
      <label>Duration, in seconds<input type="number" min="0" max="60" step="0.1" data-field="duration" value="${a.duration ?? 0.5}"></label>
      <label>Delay, in seconds<input type="number" min="0" max="60" step="0.1" data-field="delay" value="${a.delay ?? 0}"></label>
      <label>Repeat<select data-field="repeat">${[1, 2, 3, 4, 5, 10].map((n) => `<option value="${n}"${(a.repeat ?? 1) === n ? ' selected' : ''}>${n === 1 ? 'None' : n}</option>`).join('')}</select></label>
      </div>`, 'OK');
  }

  /** Add: an effect for each object chosen on the slide. */
  async function add() {
    const ids = app.selection().filter((id) => app.slide()?.elements.some((e) => e.id === id));
    if (!ids.length) { app.toast('Select an object on the slide first'); return; }
    if (!await effectDialog('Add Animation', { type: 'entrance', effect: 'fade', start: 'click', duration: 0.5, delay: 0 })) return;
    const spec = specFromFields(readFields());
    app.change(() => {
      const count = addAnimations(app.slide(), ids, spec);
      chosen = liveAnimations(app.slide()).length - 1;
      return count > 0;
    });
  }

  async function edit(index = chosen) {
    const a = liveAnimations(app.slide())[index];
    if (!a) { app.toast('Choose an effect in the list first'); return; }
    if (!await effectDialog('Animation', a)) return;
    const spec = specFromFields(readFields());
    app.change(() => changeAnimation(app.slide(), index, spec));
  }

  /** Play: the slide's effects shown on the slide being edited, in their order and times. */
  function play() {
    const surface = app.surface();
    const list = liveAnimations(app.slide());
    if (!surface || !list.length) return;
    let offset = 0;
    for (const step of animationSteps(list)) {
      let end = 0;
      for (const a of step) {
        const node = [...surface.querySelectorAll('.el[data-id]')].find((n) => n.dataset.id === a.element);
        const duration = Math.max(1, a.duration * 1000);
        end = Math.max(end, (a.at + a.duration * (a.repeat ?? 1)) * 1000);
        if (typeof node?.animate === 'function') node.animate(effectFrames(a, app.model().canvas), { duration, delay: offset + a.at * 1000, iterations: a.repeat ?? 1, easing: 'ease-in-out' });
      }
      offset += end + 300;
    }
  }

  function html() {
    const slide = app.slide();
    const list = liveAnimations(slide);
    chosen = Math.min(chosen, Math.max(0, list.length - 1));
    const byId = new Map((slide?.elements ?? []).map((e) => [e.id, e]));
    const rows = list.map((a, i) => `<li><button type="button" data-anim="${i}"${i === chosen ? ' aria-current="true"' : ''}>${i + 1}. ${escapeHtml(objectName(byId.get(a.element)))}: ${escapeHtml(CLASSES[a.type])}, ${escapeHtml(effectName(a))} <span class="hint">${escapeHtml(STARTS[a.start])}</span></button></li>`).join('');
    const button = (act, label, off) => `<button type="button" data-anim-act="${act}"${off ? ' disabled' : ''}>${label}</button>`;
    return `<div class="anim-deck">
      ${list.length ? `<ol class="deck-list anim-list">${rows}</ol>` : '<p class="hint">This slide has no animations. Select an object and choose Add.</p>'}
      <p class="anim-actions">${button('add', 'Add…')} ${button('edit', 'Change…', !list.length)} ${button('remove', 'Remove', !list.length)} ${button('up', 'Move Up', chosen <= 0)} ${button('down', 'Move Down', chosen >= list.length - 1)} ${button('play', 'Play', !list.length)}</p>
      </div>`;
  }

  /** The deck's buttons; a row chosen is the one the others act on. */
  function click(event) {
    const row = event.target.closest?.('[data-anim]');
    if (row) { chosen = Number(row.dataset.anim); app.redraw(); return; }
    const act = event.target.closest?.('[data-anim-act]')?.dataset.animAct;
    if (act === 'add') add();
    else if (act === 'edit') edit();
    else if (act === 'play') play();
    else if (act === 'remove') app.change(() => removeAnimation(app.slide(), chosen));
    else if (act === 'up' || act === 'down') {
      const delta = act === 'up' ? -1 : 1;
      app.change(() => { const moved = moveAnimation(app.slide(), chosen, delta); if (moved) chosen += delta; return moved; });
    }
  }

  return { html, click, add, edit, play, chosen: () => chosen };
}
