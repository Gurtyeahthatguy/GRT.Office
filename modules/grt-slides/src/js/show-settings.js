/** What a presentation keeps beside its slides: Slide Show Settings, custom slide shows, animations, the notes and handout masters. */

const text = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n) : '');
const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, Number(v))) : d);

/** Slide Show › Slide Show Settings, with Impress's defaults left out. */
export const SHOW_DEFAULTS = {
  range: 'all', from: null, custom: null, mode: 'full', pause: 0, logo: false,
  manual: false, pointer: true, pen: false, navigator: false, animations: true, clickChanges: true, onTop: false,
};

export function cleanShowSettings(s) {
  const out = {};
  if (!s || typeof s !== 'object') return out;
  if (['from', 'custom'].includes(s.range)) out.range = s.range;
  if (out.range === 'from') out.from = text(s.from, 100) || null;
  if (out.range === 'custom') out.custom = text(s.custom, 100) || null;
  if (['window', 'loop'].includes(s.mode)) out.mode = s.mode;
  if (out.mode === 'loop') {
    out.pause = Math.round(clamp(s.pause, 0, 3600, 0));
    if (s.logo === true) out.logo = true;
  }
  for (const key of ['manual', 'pen', 'navigator', 'onTop']) if (s[key] === true) out[key] = true;
  for (const key of ['pointer', 'animations', 'clickChanges']) if (s[key] === false) out[key] = false;
  return out;
}

/** The settings with every default filled in, for the dialog and the slide show. */
export const showSettings = (s) => ({ ...SHOW_DEFAULTS, ...cleanShowSettings(s) });

/** Slide Show › Custom Slide Show: named shows of some of the slides, in an order of their own. */
export function cleanCustomShows(list, slideIds = null) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).slice(0, 100).map((show) => {
    const name = text(show?.name, 100);
    if (!name || seen.has(name)) return null;
    seen.add(name);
    const slides = (Array.isArray(show.slides) ? show.slides : []).slice(0, 5000).filter((id) => typeof id === 'string' && (!slideIds || slideIds.has(id)));
    return { name, slides };
  }).filter(Boolean);
}

/** The slides a slide show runs through, by Slide Show Settings: all, from one, or a custom show; hidden slides are left out. */
export function slidesToShow(model, settings = model.show) {
  const s = showSettings(settings);
  const shown = model.slides.filter((slide) => !slide.hidden);
  if (s.range === 'custom') {
    const show = (model.customShows ?? []).find((x) => x.name === s.custom);
    if (show) return show.slides.map((id) => model.slides.find((slide) => slide.id === id)).filter(Boolean);
  }
  if (s.range === 'from' && s.from) {
    const at = model.slides.findIndex((slide) => slide.id === s.from);
    if (at >= 0) return model.slides.slice(at).filter((slide) => !slide.hidden);
  }
  return shown;
}

/** Custom animation: entrance, emphasis and exit effects, as Impress names them. */
export const EFFECTS = {
  entrance: { appear: 'Appear', fade: 'Fade In', 'fly-in': 'Fly In', wipe: 'Wipe', zoom: 'Zoom' },
  emphasis: { transparency: 'Transparency', spin: 'Spin', grow: 'Grow and Shrink', blink: 'Blink' },
  exit: { disappear: 'Disappear', fade: 'Fade Out', 'fly-out': 'Fly Out', wipe: 'Wipe', zoom: 'Zoom' },
};
export const STARTS = { click: 'On click', with: 'With previous', after: 'After previous' };
export const DIRECTIONS = ['from-bottom', 'from-left', 'from-right', 'from-top'];

/** A slide's animations, in the order they play, each on an element of the slide. */
export function cleanAnimations(list, elementIds = null) {
  return (Array.isArray(list) ? list : []).slice(0, 500).map((a) => {
    const type = Object.hasOwn(EFFECTS, a?.type) ? a.type : null;
    if (!type || !Object.hasOwn(EFFECTS[type], a.effect)) return null;
    if (typeof a.element !== 'string' || (elementIds && !elementIds.has(a.element))) return null;
    const out = {
      element: a.element, type, effect: a.effect,
      start: Object.hasOwn(STARTS, a.start) ? a.start : 'click',
      duration: Math.round(clamp(a.duration, 0, 60, a.effect === 'appear' || a.effect === 'disappear' ? 0 : 0.5) * 100) / 100,
      delay: Math.round(clamp(a.delay, 0, 60, 0) * 100) / 100,
    };
    if (['fly-in', 'fly-out', 'wipe'].includes(a.effect)) out.direction = DIRECTIONS.includes(a.direction) ? a.direction : 'from-bottom';
    if (a.repeat !== undefined && Number(a.repeat) > 1) out.repeat = Math.round(clamp(a.repeat, 1, 100, 1));
    return out;
  }).filter(Boolean);
}

/** The animations of a slide grouped into the steps a click goes through; each step's effects with when each starts, in seconds. */
export function animationSteps(animations) {
  const steps = [];
  let clock = 0;
  for (const a of animations ?? []) {
    if (a.start === 'click' || !steps.length) {
      steps.push([]);
      clock = 0;
    }
    const step = steps[steps.length - 1];
    const previous = step[step.length - 1];
    const at = a.start === 'after' && previous ? previous.at + previous.duration : a.start === 'with' && previous ? previous.at : clock;
    step.push({ ...a, at: at + a.delay });
    clock = Math.max(clock, at + a.delay + a.duration);
  }
  return steps;
}

/** Whether an element is shown before a slide's animations have played a number of steps: entrances hide it, exits show it. */
export function shownAfter(animations, elementId, played) {
  const steps = animationSteps(animations);
  let shown = null;
  steps.forEach((step, i) => {
    for (const a of step) {
      if (a.element !== elementId || a.type === 'emphasis') continue;
      if (shown === null) shown = a.type === 'exit';
      if (i < played) shown = a.type === 'entrance';
    }
  });
  return shown ?? true;
}

/** View › Master Notes and Master Handout: the header, footer, date and number printed on notes and handouts, and how many slides a handout page holds. */
export const HANDOUT_LAYOUTS = [1, 2, 3, 4, 6, 9];

export function cleanPrintMaster(m, handout = false) {
  const out = {};
  if (!m || typeof m !== 'object') return handout ? { perPage: 6 } : out;
  for (const key of ['header', 'footer', 'dateText']) if (text(m[key], 500)) out[key] = text(m[key], 500);
  if (['auto', 'fixed'].includes(m.date)) out.date = m.date;
  // A number turned off is kept, so the page shows the master's marks and no other.
  if (typeof m.number === 'boolean') out.number = m.number;
  if (handout) out.perPage = HANDOUT_LAYOUTS.includes(Number(m.perPage)) ? Number(m.perPage) : 6;
  return out;
}

/** Whether a master has had its marks chosen, so they replace the plain page count. */
export const hasMarks = (m) => ['header', 'footer', 'date', 'number'].some((key) => m?.[key] !== undefined);

/** The header, date, footer and page number a page of notes or handouts carries, by where each goes. */
export function masterMarks(m, number, today = new Date()) {
  const marks = [];
  if (m?.header) marks.push({ place: 'header', text: m.header });
  if (m?.date) marks.push({ place: 'date', text: m.date === 'auto' ? today.toLocaleDateString() : m.dateText ?? '' });
  if (m?.footer) marks.push({ place: 'footer', text: m.footer });
  if (m?.number) marks.push({ place: 'number', text: String(number) });
  return marks.filter((mark) => mark.text);
}

/** The places of the slides on a handout page of a size, as LibreOffice lays them out: in rows, left to right. */
export function handoutBoxes(perPage, page = { w: 794, h: 1123 }, slide = { w: 1920, h: 1080 }) {
  const [cols, rows] = { 1: [1, 1], 2: [1, 2], 3: [1, 3], 4: [2, 2], 6: [2, 3], 9: [3, 3] }[perPage] ?? [2, 3];
  const margin = 60;
  const top = 90;
  const cellW = (page.w - margin * 2) / cols;
  const cellH = (page.h - top - margin) / rows;
  const scale = Math.min((cellW - 24) / slide.w, (cellH - 24) / slide.h);
  const w = slide.w * scale;
  const h = slide.h * scale;
  const out = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) out.push({ x: margin + c * cellW + (cellW - w) / 2, y: top + r * cellH + (cellH - h) / 2, w, h });
  }
  return out;
}
