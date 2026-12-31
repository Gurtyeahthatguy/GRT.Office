/** The presentation, independent of how it is drawn. */

import { cleanFormulaFormat } from './core/formula-format.js';
import { cleanComments, newComment, COMMENT_LIMITS } from './core/comments.js';
import { normaliseTable, insertRows, deleteRows, insertCols, deleteCols, TABLE_LIMITS } from './tables.js';
import { makeId } from './ids.js';
import { cleanRuns, parasFor, normalisePara } from './paragraphs.js';
import { footerBoxes } from './core/formats/slide-footer.js';
import { resolvedElement, slideName } from './core/formats/slide-fields.js';
import { normaliseChartData } from './core/formats/chart-object.js';
import { presetDefinition } from './core/draw/geometry.js';
import { cleanDrawing, cleanFill, cleanLine, moveBy, place, unionBox } from './core/draw/objects.js';
import { cleanImageMap } from './core/draw/image-map.js';
import { pasteOffset, renumber } from './core/draw/object-clipboard.js';
import { cleanControl } from './core/draw/controls.js';
import { cleanMedia } from './core/draw/media.js';
import { cleanTheme } from './core/color-themes.js';
import { cleanFormSettings } from './core/draw/controls.js';
import { cleanShowSettings, cleanCustomShows, cleanAnimations, cleanPrintMaster } from './show-settings.js';
import { subpathsFromSvg } from './core/formats/draw-odf.js';
import { hexColour } from './core/formats/colour.js';
import { cleanVersions } from './core/formats/odf-versions.js';
import { toBase64 } from './core/formats/odf.js';

export const FORMAT_VERSION = 1;

/** Every member of a group, groups within it included. */
const flatChildren = (group) => (group.children ?? []).flatMap((c) => (c.kind === 'group' ? flatChildren(c) : [c]));
export const KINDS = ['text', 'image', 'shape', 'line', 'table', 'chart', 'formula', 'path', 'connector', 'group', 'scene3d', 'media', 'control'];

/** Format › Interaction: what a click on an object does in the slide show; a web address is shown, never opened by itself. */
export const ACTIONS = { none: 'No action', previous: 'Go to previous slide', next: 'Go to next slide', first: 'Go to first slide', last: 'Go to last slide', slide: 'Go to page or object', url: 'Go to document', end: 'Exit presentation' };

export function cleanAction(a) {
  if (!a || !Object.hasOwn(ACTIONS, a.type) || a.type === 'none') return null;
  if (a.type === 'slide') return typeof a.target === 'string' && a.target ? { type: 'slide', target: a.target.slice(0, 100) } : null;
  if (a.type === 'url') {
    const target = typeof a.target === 'string' ? a.target.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 2000) : '';
    return target ? { type: 'url', target } : null;
  }
  return { type: a.type };
}

/** Slides' first shape names, read from older files as LibreOffice's. */
export const LEGACY_SHAPES = { rect: 'rectangle', rounded: 'round-rectangle', ellipse: 'ellipse', diamond: 'diamond', parallelogram: 'parallelogram', hexagon: 'hexagon', triangle: 'isosceles-triangle' };

/** A shape name as LibreOffice's, from an old name or a new one; anything else is a rectangle. */
export const shapeType = (name) => LEGACY_SHAPES[name] ?? (presetDefinition(name) || name === 'custom' ? name : 'rectangle');

/**
 * Makes an element of an older kind into today's: an outline in a 0 to 100 box becomes a path of its own nodes.
 * @returns {Object} the element, changed in place
 */
export function upgradeElement(element) {
  if (element.kind === 'shape' && element.shape === 'path' && typeof element.path === 'string') {
    element.kind = 'path';
    element.subpaths = subpathsFromSvg(element.path, [0, 0, 100, 100], element.w, element.h);
    delete element.shape;
    delete element.path;
  } else if (element.kind === 'shape') {
    element.shape = shapeType(element.shape);
  }
  if (['shape', 'path', 'connector', 'group', 'image', 'line', 'scene3d', 'media', 'control'].includes(element.kind)) Object.assign(element, cleanDrawing(element));
  if (element.kind === 'group') {
    element.children = (element.children ?? []).map((c) => upgradeElement({ ...c }));
    // Files saved when moving a group moved its frame alone: the frame goes back over its members, where they are seen.
    const box = unionBox(element.children);
    if (box && !element.rotation && !element.flipH && !element.flipV && ['x', 'y', 'w', 'h'].some((k) => Math.abs(box[k] - element[k]) > 1)) Object.assign(element, box, { w: Math.max(box.w, 1), h: Math.max(box.h, 1) });
  }
  // A sound or a film is kept as a resource of the presentation, described by its name and how it would play.
  if (element.kind === 'media') {
    const { resource: _inline, ...meta } = cleanMedia(element.media);
    element.media = meta;
    if (typeof element.resource !== 'string' || !/^resources\/[\w.-]{1,200}$/.test(element.resource)) delete element.resource;
  }
  if (element.kind === 'control') element.control = cleanControl(element.control);
  if (element.action !== undefined) {
    element.action = cleanAction(element.action);
    if (!element.action) delete element.action;
  }
  if (element.kind === 'image' && element.imageMap !== undefined) {
    element.imageMap = cleanImageMap(element.imageMap);
    if (!element.imageMap.length) delete element.imageMap;
  }
  if (element.textPath || element.pathText !== undefined) {
    if (typeof element.pathText === 'string') element.pathText = element.pathText.slice(0, 2000); else delete element.pathText;
  }
  return element;
}

/** Where a layout puts its placeholders, as parts of the slide: x, y, width, height. */
export const LAYOUTS = {
  title: { label: 'Title slide', places: [['title', 'title', 0.08, 0.3, 0.84, 0.2], ['subtitle', 'body', 0.15, 0.53, 0.7, 0.14]] },
  titleContent: { label: 'Title and content', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15], ['body', 'body', 0.06, 0.24, 0.88, 0.68]] },
  twoContent: { label: 'Two contents', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15], ['body', 'body', 0.06, 0.24, 0.43, 0.68], ['body2', 'body', 0.51, 0.24, 0.43, 0.68]] },
  section: { label: 'Section header', places: [['title', 'title', 0.08, 0.36, 0.84, 0.18], ['subtitle', 'caption', 0.08, 0.56, 0.84, 0.1]] },
  titleOnly: { label: 'Title only', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15]] },
  blank: { label: 'Blank', places: [] },
  centredText: { label: 'Centred text', places: [['body', 'body', 0.12, 0.3, 0.76, 0.4]] },
  threeLeft: { label: 'One left, two right', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15], ['body', 'body', 0.06, 0.24, 0.43, 0.68], ['body2', 'body', 0.51, 0.24, 0.43, 0.33], ['body3', 'body', 0.51, 0.59, 0.43, 0.33]] },
  threeRight: { label: 'Two left, one right', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15], ['body', 'body', 0.06, 0.24, 0.43, 0.33], ['body2', 'body', 0.06, 0.59, 0.43, 0.33], ['body3', 'body', 0.51, 0.24, 0.43, 0.68]] },
  twoStacked: { label: 'One over another', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15], ['body', 'body', 0.06, 0.24, 0.88, 0.33], ['body2', 'body', 0.06, 0.59, 0.88, 0.33]] },
  threeTop: { label: 'Two on top, one below', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15], ['body', 'body', 0.06, 0.24, 0.43, 0.33], ['body2', 'body', 0.51, 0.24, 0.43, 0.33], ['body3', 'body', 0.06, 0.59, 0.88, 0.33]] },
  four: { label: 'Four contents', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15], ['body', 'body', 0.06, 0.24, 0.43, 0.33], ['body2', 'body', 0.51, 0.24, 0.43, 0.33], ['body3', 'body', 0.06, 0.59, 0.43, 0.33], ['body4', 'body', 0.51, 0.59, 0.43, 0.33]] },
  // Vertical text, as Impress lays out CJK slides: the seventh value marks a box written top to bottom.
  vTitleVText: { label: 'Vertical title, vertical text', places: [['title', 'title', 0.82, 0.06, 0.12, 0.86, true], ['body', 'body', 0.06, 0.06, 0.72, 0.86, true]] },
  vTitleTextChart: { label: 'Vertical title, text, chart', places: [['title', 'title', 0.82, 0.06, 0.12, 0.86, true], ['body', 'body', 0.06, 0.06, 0.72, 0.41, true], ['body2', 'body', 0.06, 0.51, 0.72, 0.41, true]] },
  titleVText: { label: 'Title, vertical text', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15], ['body', 'body', 0.06, 0.24, 0.88, 0.68, true]] },
  titleTwoVText: { label: 'Title, two vertical boxes', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15], ['body', 'body', 0.06, 0.24, 0.43, 0.68, true], ['body2', 'body', 0.51, 0.24, 0.43, 0.68, true]] },
  six: { label: 'Six contents', places: [['title', 'title', 0.06, 0.05, 0.88, 0.15], ['body', 'body', 0.06, 0.24, 0.28, 0.33], ['body2', 'body', 0.36, 0.24, 0.28, 0.33], ['body3', 'body', 0.66, 0.24, 0.28, 0.33], ['body4', 'body', 0.06, 0.59, 0.28, 0.33], ['body5', 'body', 0.36, 0.59, 0.28, 0.33], ['body6', 'body', 0.66, 0.59, 0.28, 0.33]] },
};
export const PLACEHOLDERS = ['title', 'subtitle', 'body', 'body2', 'body3', 'body4', 'body5', 'body6'];

/** Shapes, the same vocabulary GRT Graphs offers. */
export const SHAPES = [
  'rectangle', 'round-rectangle', 'ellipse', 'diamond', 'parallelogram', 'hexagon', 'isosceles-triangle',
];

/** Canvas sizes. */
export const CANVAS_PRESETS = {
  '16:9': { label: 'Widescreen 16:9', w: 1920, h: 1080 },
  '4:3': { label: 'Classic 4:3', w: 1440, h: 1080 },
  a4l: { label: 'A4 landscape', w: 1754, h: 1240 },
  a4p: { label: 'A4 portrait', w: 1240, h: 1754 },
};
export const TRANSITIONS = ['none', 'fade', 'slide'];

/** 16:9 at a size that makes the numbers readable in the JSON. */
export const DEFAULT_CANVAS = { w: 1920, h: 1080 };

/** The font families offered. */
export const FONTS = {
  sans: { label: 'Sans', stack: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  serif: { label: 'Serif', stack: 'Georgia, "Times New Roman", serif' },
  mono: { label: 'Monospace', stack: 'ui-monospace, "Cascadia Code", Consolas, monospace' },
};

export const ALIGNMENTS = ['left', 'center', 'right'];

export function fontStack(name) {
  return (FONTS[name] ?? FONTS.sans).stack;
}

const DEFAULT_STYLES = {
  title: { font: 'sans', size: 72, color: '#111111', align: 'left', bold: true, italic: false },
  body: { font: 'sans', size: 32, color: '#333333', align: 'left', bold: false, italic: false },
  caption: { font: 'sans', size: 22, color: '#666666', align: 'left', bold: false, italic: false },
};

/** A slide's footer line: its text, the slide number and the date, each shown or not. */
export function normaliseFooter(footer) {
  if (!footer || typeof footer !== 'object') return null;
  const out = {
    text: typeof footer.text === 'string' ? footer.text.slice(0, 200) : '',
    number: footer.number === true,
    date: ['auto', 'fixed'].includes(footer.date) ? footer.date : null,
    dateText: typeof footer.dateText === 'string' ? footer.dateText.slice(0, 60) : '',
  };
  return out.text || out.number || out.date ? out : null;
}

const DEFAULT_THEME = {
  background: '#ffffff',
  accent: '#1f6feb',
  text: '#222222',
};

/** Sizes and spacings a file may give an element, each a number within its limits or not there at all. */
const NUMBERS = { size: [1, 4000], lineHeight: [0.1, 10], spaceBefore: [0, 2000], spaceAfter: [0, 2000], indent: [0, 2000], thickness: [0, 2000], strokeWidth: [0, 2000] };
/** A font as a file may name it: one of Slides' own or one the document carries, by its id. */
const FONT_ID = /^[\w-]{1,100}$/;

/** Takes out of an element or a style whatever is not what it claims to be, so no file can put other text into a page. */
function cleanLook(look) {
  for (const [key, [lo, hi]] of Object.entries(NUMBERS)) {
    if (look[key] === undefined) continue;
    const value = look[key] === null || look[key] === '' ? NaN : Number(look[key]);
    if (Number.isFinite(value)) look[key] = Math.min(hi, Math.max(lo, value)); else delete look[key];
  }
  if (look.font !== undefined && !(typeof look.font === 'string' && FONT_ID.test(look.font))) delete look.font;
  if (look.align !== undefined && !ALIGNMENTS.includes(look.align)) delete look.align;
  if (look.valign !== undefined && !['top', 'middle', 'bottom'].includes(look.valign)) delete look.valign;
  if (look.stroke !== undefined && !hexColour(look.stroke)) delete look.stroke;
  return look;
}

/** The named styles of a file over Slides' own. */
function cleanStyles(styles) {
  const out = structuredClone(DEFAULT_STYLES);
  for (const [name, style] of Object.entries(styles && typeof styles === 'object' ? styles : {})) {
    if (!style || typeof style !== 'object') continue;
    const clean = cleanLook({ ...style });
    if (!hexColour(clean.color)) delete clean.color;
    out[name] = { ...(Object.hasOwn(DEFAULT_STYLES, name) ? DEFAULT_STYLES[name] : {}), ...clean };
  }
  return out;
}

/** A font family's name without what would end the quotes or the rule it is written in. */
const fontName = (name) => String(name ?? '').replace(/[\u0000-\u001f\u007f"'\\<>{};]/g, '').trim().slice(0, 200) || 'Font';

/** Gives a slide's elements, comments and all, ids of their own; its animations and connectors follow them. */
export function renewIds(slide) {
  const ids = new Map();
  const renew = (element) => {
    const id = makeId('e');
    ids.set(element.id, id);
    element.id = id;
    for (const child of element.children ?? []) renew(child);
  };
  const join = (element) => {
    for (const end of ['from', 'to']) if (ids.has(element[end]?.id)) element[end] = { ...element[end], id: ids.get(element[end].id) };
    for (const child of element.children ?? []) join(child);
  };
  for (const element of slide.elements ?? []) renew(element);
  for (const element of slide.elements ?? []) join(element);
  if (Array.isArray(slide.animations)) slide.animations = slide.animations.map((a) => ({ ...a, element: ids.get(a?.element) ?? a?.element }));
  if (Array.isArray(slide.comments)) slide.comments = slide.comments.map((c) => ({ ...c, id: makeId('c') }));
  return slide;
}

/** An element read from a file, its missing fields filled in and its place, size and colours made what they claim to be. */
function cleanElement(element) {
  element.id ??= makeId('e');
  element.kind ??= 'text';
  element.style ??= 'body';
  element.data ??= {};
  for (const key of ['x', 'y', 'w', 'h', 'rotation', 'z']) {
    const value = element[key] === null || element[key] === '' ? NaN : Number(element[key]);
    element[key] = Number.isFinite(value) ? value : { w: 100, h: 100, z: 1 }[key] ?? 0;
  }
  for (const key of ['color', 'fill']) if (element[key] != null && !(key === 'fill' && element[key] === 'none')) element[key] = hexColour(element[key]);
  cleanLook(element);
  if (element.kind === 'shape') element.shape ??= 'rectangle';
  upgradeElement(element);
  if (element.kind === 'line') {
    element.thickness ??= 4;
    element.arrow ??= false;
  }
  // A table from a file is held to the limits before anything is built from its size.
  if (element.kind === 'table') normaliseTable(element);
  if (element.vertical !== true) delete element.vertical;
  if (element.kind === 'text') {
    element.content = cleanRuns(element.content ?? [{ text: '' }]);
    if (element.paras) element.paras = parasFor(element);
    // Format, Area, Line and Shadow on a text box, as on a shape.
    if (element.fillLook) element.fillLook = cleanFill(element.fillLook);
    if (element.line) element.line = cleanLine(element.line);
    if (element.shadow) element.shadow = true; else delete element.shadow;
    // Tools, Language, Hyphenation: the box's words broken at the end of a line.
    if (element.hyphenate === true) element.hyphenate = true; else delete element.hyphenate;
  }
  if (element.kind === 'chart') element.data = normaliseChartData(element.data);
  if (element.kind === 'formula') {
    element.tex = typeof element.tex === 'string' ? element.tex.slice(0, 5000) : '';
    const format = cleanFormulaFormat(element.format);
    if (format) element.format = format;
    else delete element.format;
  }
  if (!KINDS.includes(element.kind)) element.kind = 'text';
}

/** A few complete looks, so changing the whole deck is one choice. */
export const PRESETS = {
  paper: {
    label: 'Paper',
    theme: { background: '#ffffff', accent: '#1f6feb', text: '#222222' },
    styles: {
      title: { color: '#111111', font: 'sans' },
      body: { color: '#333333', font: 'sans' },
      caption: { color: '#666666', font: 'sans' },
    },
  },
  ink: {
    label: 'Ink',
    theme: { background: '#12151c', accent: '#6aa6ff', text: '#e8ecf3' },
    styles: {
      title: { color: '#f2f5fa', font: 'sans' },
      body: { color: '#d3d9e4', font: 'sans' },
      caption: { color: '#98a2b3', font: 'sans' },
    },
  },
  parchment: {
    label: 'Parchment',
    theme: { background: '#f6efe0', accent: '#a67c00', text: '#2e2519' },
    styles: {
      title: { color: '#2e2519', font: 'serif' },
      body: { color: '#4a4033', font: 'serif' },
      caption: { color: '#7a6a4f', font: 'serif' },
    },
  },
  terminal: {
    label: 'Terminal',
    theme: { background: '#0b0f0b', accent: '#3fd66b', text: '#c8f7d4' },
    styles: {
      title: { color: '#3fd66b', font: 'mono' },
      body: { color: '#c8f7d4', font: 'mono' },
      caption: { color: '#6f9c7c', font: 'mono' },
    },
  },
};

/** What the presentation keeps beside its slides: Format › Theme, Slide Show Settings, custom shows, the notes and handout masters, the forms' options. */
const EXTRAS_EMPTY = { colorTheme: null, language: null, show: {}, customShows: [], notesMaster: {}, handout: { perPage: 6 }, formOptions: {} };

/** A language tag as `it-IT`, `la` or `zxx` for no checking, or null. */
export function cleanLanguage(tag) {
  return typeof tag === 'string' && /^([a-z]{2,3}(-[A-Z]{2})?|zxx)$/.test(tag) ? tag : null;
}

function cleanExtras(document, slideIds) {
  const options = document?.formOptions ?? {};
  return {
    colorTheme: cleanTheme(document?.colorTheme),
    language: cleanLanguage(document?.language),
    show: cleanShowSettings(document?.show),
    customShows: cleanCustomShows(document?.customShows, slideIds),
    notesMaster: cleanPrintMaster(document?.notesMaster),
    handout: cleanPrintMaster(document?.handout, true),
    formOptions: { ...(options.openInDesign === true ? { openInDesign: true } : {}), ...(options.autoFocus === true ? { autoFocus: true } : {}), ...(options.wizards === false ? { wizards: false } : {}) },
  };
}

/** The extras worth writing: none of the empty ones. */
function extrasJson(model) {
  const out = {};
  if (model.colorTheme) out.colorTheme = structuredClone(model.colorTheme);
  if (model.language) out.language = model.language;
  if (Object.keys(model.show).length) out.show = { ...model.show };
  if (model.customShows.length) out.customShows = structuredClone(model.customShows);
  if (Object.keys(model.notesMaster).length) out.notesMaster = { ...model.notesMaster };
  if (Object.keys(model.handout).length > 1 || model.handout.perPage !== 6) out.handout = { ...model.handout };
  if (Object.keys(model.formOptions).length) out.formOptions = { ...model.formOptions };
  return out;
}

export class SlidesModel {
  constructor(document = null) {
    this.canvas = { ...DEFAULT_CANVAS };
    this.theme = structuredClone(DEFAULT_THEME);
    this.styles = structuredClone(DEFAULT_STYLES);
    this.masters = [];
    this.slides = [];
    /** Fonts carried by the document, as {id, name, resource}. */
    this.fonts = [];
    Object.assign(this, structuredClone(EXTRAS_EMPTY));
    this.path = null;
    this.dirty = false;

    if (document) this.load(document);
    if (this.slides.length === 0) this.addSlide();
    this.dirty = false;
  }

  // Slides

  /** A slide, or a master being edited as one. */
  slide(id) {
    const master = this.masters?.find((m) => m.id === id);
    if (master) {
      master.elements ??= [];
      return master;
    }
    return this.slides.find((s) => s.id === id) ?? null;
  }

  addSlide(atIndex = this.slides.length, layout = null) {
    const slide = {
      id: makeId('s'),
      master: this.slides[Math.max(0, Math.min(atIndex, this.slides.length) - 1)]?.master ?? null,
      // A new slide carries the footer of the one before it, as LibreOffice does.
      footer: structuredClone(this.slides[Math.max(0, Math.min(atIndex, this.slides.length) - 1)]?.footer ?? null),
      // Present from the start, and null rather than absent.
      background: null,
      section: null,
      notes: '',
      transition: 'none',
      elements: [],
    };
    this.slides.splice(Math.max(0, Math.min(atIndex, this.slides.length)), 0, slide);
    if (layout) this.setLayout(slide.id, layout);
    this.dirty = true;
    return slide;
  }

  /**
   * Gives a slide a layout: its placeholders go where the layout puts them, made when missing,
   * and placeholders the layout has no place for, if empty, go.
   */
  setLayout(slideId, layout) {
    const slide = this.slide(slideId);
    const spec = LAYOUTS[layout];
    if (!slide || !spec) return;
    const { w, h } = this.canvas;
    const wanted = new Set(spec.places.map(([name]) => name));
    slide.elements = slide.elements.filter((e) => !e.placeholder || wanted.has(e.placeholder)
      || (e.kind === 'text' && (e.content ?? []).some((run) => run.text.trim() !== '')));
    for (const [name, style, x, y, width, height, vertical] of spec.places) {
      const box = { x: Math.round(x * w), y: Math.round(y * h), w: Math.round(width * w), h: Math.round(height * h) };
      const existing = slide.elements.find((e) => e.placeholder === name)
        ?? this.addElement(slide.id, { kind: 'text', style, placeholder: name, ...box, content: [{ text: '' }] });
      Object.assign(existing, box);
      if (vertical) existing.vertical = true;
      else delete existing.vertical;
    }
    slide.layout = layout;
    this.dirty = true;
  }

  /** Copies a slide, giving everything in it new identifiers. */
  duplicateSlide(id) {
    const index = this.slides.findIndex((s) => s.id === id);
    if (index === -1) return null;

    const copy = structuredClone(this.slides[index]);
    copy.id = makeId('s');
    // Names are each slide's own, as Impress keeps them.
    delete copy.name;
    renewIds(copy);

    this.slides.splice(index + 1, 0, copy);
    this.dirty = true;
    return copy;
  }

  /** Slide › Rename Slide: a name of its own, or none to be called by its number again. */
  renameSlide(id, name) {
    const slide = this.slides.find((s) => s.id === id);
    if (!slide) return false;
    const clean = String(name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 100);
    if (clean && this.slides.some((s) => s !== slide && slideName(s, this.slides.indexOf(s) + 1) === clean)) throw new Error(`Another slide is called ${clean} already`);
    if (clean && clean !== `Slide ${this.slides.indexOf(slide) + 1}`) slide.name = clean;
    else delete slide.name;
    this.dirty = true;
    return true;
  }

  deleteSlide(id) {
    // A deck with no slides has nothing to show and no way back to a slide,
    // so the last one stays.
    if (this.slides.length <= 1) {
      throw new Error('Cannot delete the last remaining slide');
    }
    this.slides = this.slides.filter((s) => s.id !== id);
    this.dirty = true;
  }

  moveSlide(fromIndex, toIndex) {
    if (fromIndex === toIndex) return;
    const [slide] = this.slides.splice(fromIndex, 1);
    if (!slide) return;
    this.slides.splice(Math.max(0, Math.min(toIndex, this.slides.length)), 0, slide);
    this.dirty = true;
  }

  /** The background actually painted for a slide. */
  slideBackground(slideId) {
    const slide = this.slide(slideId);
    return slide?.background ?? this.master(slide?.master)?.background ?? this.theme.background ?? '#ffffff';
  }

  /** The picture painted behind a slide: its own, or its master's while the slide has no background of its own. */
  slidePicture(slideId) {
    const slide = this.slide(slideId);
    return slide?.backgroundImage ?? (slide?.background ? null : this.master(slide?.master)?.backgroundImage) ?? null;
  }

  /** Slide, Set Background Image: a picture behind everything on the slide, or none. */
  setBackgroundImage(id, resource) {
    const slide = this.slide(id);
    if (!slide) return;
    if (resource) slide.backgroundImage = resource; else delete slide.backgroundImage;
    this.dirty = true;
  }

  /** Insert, Snap Guide: a line objects snap to, across or up and down. */
  addSnapGuide(id, guide) {
    const slide = this.slide(id);
    if (!slide || !Number.isFinite(guide?.at)) return;
    slide.guides = [...(slide.guides ?? []), { vertical: Boolean(guide.vertical), at: guide.at }].slice(0, 100);
    this.dirty = true;
  }

  setSlideBackground(id, colour) {
    const slide = this.slide(id);
    if (!slide) return;
    // null means "follow the theme", which is different from white.
    slide.background = colour || null;
    this.dirty = true;
  }

  /** A slide kept but skipped when presenting. */
  /** Sets the footer of some slides, or takes it away with null. */
  setFooter(ids, footer) {
    const clean = normaliseFooter(footer);
    for (const id of ids) {
      const slide = this.slide(id);
      if (slide) slide.footer = clean ? { ...clean } : null;
    }
    this.dirty = true;
  }

  /** Shows the master's objects on a slide, or hides them. */
  setMasterObjects(id, shown) {
    const slide = this.slide(id);
    if (!slide) return;
    if (shown) delete slide.hideMaster; else slide.hideMaster = true;
    this.dirty = true;
  }

  setHidden(id, hidden) {
    const slide = this.slide(id);
    if (!slide) return;
    if (hidden) slide.hidden = true; else delete slide.hidden;
    this.dirty = true;
  }

  setTransition(id, transition) {
    const slide = this.slide(id);
    if (!slide || !TRANSITIONS.includes(transition)) return;
    slide.transition = transition;
    this.dirty = true;
  }

  /** Applies a transition to every slide at once. */
  setAllTransitions(transition) {
    if (!TRANSITIONS.includes(transition)) return;
    for (const slide of this.slides) slide.transition = transition;
    this.dirty = true;
  }

  setNotes(id, notes) {
    const slide = this.slide(id);
    if (!slide) return;
    slide.notes = notes;
    this.dirty = true;
  }

  // Comments on a slide, each at a place; who wrote them is not kept.

  addComment(slideId, { x, y, text }) {
    const slide = this.slide(slideId);
    if (!slide) return null;
    const comment = newComment({ x, y, text });
    slide.comments = [...(slide.comments ?? []), comment].slice(-COMMENT_LIMITS.count);
    this.dirty = true;
    return comment;
  }

  setComment(slideId, id, text) {
    const comment = this.slide(slideId)?.comments?.find((c) => c.id === id);
    if (!comment) return;
    if (String(text ?? '').trim() === '') return this.deleteComment(slideId, id);
    comment.text = String(text).slice(0, COMMENT_LIMITS.text);
    this.dirty = true;
  }

  deleteComment(slideId, id) {
    const slide = this.slide(slideId);
    if (!slide?.comments) return;
    slide.comments = slide.comments.filter((c) => c.id !== id);
    if (slide.comments.length === 0) delete slide.comments;
    this.dirty = true;
  }

  // Sections

  /** Sections group slides in the panel. */
  setSection(slideId, title) {
    const slide = this.slide(slideId);
    if (!slide) return;
    slide.section = title?.trim() ? title.trim() : null;
    this.dirty = true;
  }

  /** Slides grouped for the panel: [{title, slides: []}]. */
  sections() {
    const groups = [];
    let current = null;

    for (const slide of this.slides) {
      if (slide.section || current === null) {
        current = { title: slide.section ?? null, slides: [] };
        groups.push(current);
      }
      current.slides.push(slide);
    }

    return groups;
  }

  // Elements

  /** Adds an element to a slide. */
  addElement(slideId, element) {
    const slide = this.slide(slideId);
    if (!slide) return null;

    const created = {
      id: makeId('e'),
      kind: KINDS.includes(element.kind) ? element.kind : 'text',
      x: element.x ?? 160,
      y: element.y ?? 160,
      w: element.w ?? 600,
      h: element.h ?? 200,
      rotation: element.rotation ?? 0,
      z: element.z ?? this.nextZ(slide),
      style: element.style ?? 'body',
      ...(element.kind === 'text' ? { content: element.content ?? [{ text: '' }] } : {}),
      ...(element.kind === 'image'
        ? { resource: element.resource ?? null, fit: element.fit ?? 'contain' }
        : {}),
      ...(element.kind === 'shape'
        ? (element.shape === 'path' && typeof element.path === 'string'
          ? { shape: 'path', path: element.path }
          : { shape: shapeType(element.shape) })
        : {}),
      ...(element.kind === 'line'
        ? { thickness: element.thickness ?? 4, arrow: element.arrow ?? false }
        : {}),
      // A static grid, as decided against per-cell formatting.
      ...(element.kind === 'table'
        ? normaliseTable({
          rows: element.rows ?? 3, cols: element.cols ?? 2, header: element.header ?? true, cells: element.cells,
          colW: element.colW, rowH: element.rowH, merges: element.merges,
        })
        : {}),
      ...(element.kind === 'chart'
        ? { type: element.type ?? 'column', data: normaliseChartData(element.data), title: element.title ?? '', legend: element.legend ?? 'right', ...(element.stacked ? { stacked: element.stacked } : {}) }
        : { data: element.data ?? {} }),
      ...(element.kind === 'formula' ? { tex: element.tex ?? '', ...(element.mathml ? { mathml: element.mathml } : {}), ...(element.format ? { format: structuredClone(element.format) } : {}) } : {}),
      ...(PLACEHOLDERS.includes(element.placeholder) ? { placeholder: element.placeholder } : {}),
    };

    upgradeElement(created);
    for (const key of ['line', 'fillLook', 'mods', 'name', 'description', 'title', 'flipH', 'flipV', 'shadow', 'vertical', 'textPath', 'pathText', 'imageMap', 'hyphenate']) if (element[key] !== undefined && created[key] === undefined) created[key] = element[key];
    slide.elements.push(created);
    this.dirty = true;
    return created;
  }

  /** Adds a drawing object as the drawing layer made it: shapes, paths, connectors, groups. */
  addDrawing(slideId, object) {
    const slide = this.slide(slideId);
    if (!slide) return null;
    const created = upgradeElement({ ...object, id: object.id ?? makeId('e'), rotation: object.rotation ?? 0, z: object.z ?? this.nextZ(slide), style: object.style ?? 'body', data: object.data ?? {} });
    slide.elements.push(created);
    this.dirty = true;
    return created;
  }

  /** Paste: copied objects made safe as a file's are, with ids of their own, over the rest and clear of what they were copied from. */
  pasteElements(slideId, copied) {
    const slide = this.slide(slideId);
    if (!slide) return [];
    const elements = renumber(new SlidesModel({ slides: [{ elements: copied }] }).slides[0].elements, () => makeId('e'));
    const by = pasteOffset(elements, slide.elements);
    elements.sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    for (const element of elements) {
      moveBy(element, by, by);
      element.z = this.nextZ(slide);
      // A slide has one title and one of each other place of its layout.
      if (element.placeholder && slide.elements.some((e) => e.placeholder === element.placeholder)) delete element.placeholder;
      slide.elements.push(element);
    }
    this.dirty = true;
    return elements.map((e) => e.id);
  }

  nextZ(slide) {
    return slide.elements.reduce((top, e) => Math.max(top, e.z ?? 0), 0) + 1;
  }

  element(slideId, elementId) {
    return this.slide(slideId)?.elements.find((e) => e.id === elementId) ?? null;
  }

  deleteElements(slideId, ids) {
    const slide = this.slide(slideId);
    if (!slide) return;
    const doomed = new Set(ids);
    slide.elements = slide.elements.filter((e) => !doomed.has(e.id));
    this.dirty = true;
  }

  moveElements(slideId, ids, dx, dy) {
    const slide = this.slide(slideId);
    if (!slide) return;
    const moving = new Set(ids);
    for (const element of slide.elements) {
      if (!moving.has(element.id)) continue;
      moveBy(element, dx, dy);
    }
    this.dirty = true;
  }

  setBounds(slideId, id, bounds) {
    const element = this.element(slideId, id);
    if (!element) return;
    // Too small to grab is too small to be useful.
    place(element, { x: bounds.x, y: bounds.y, w: Math.max(bounds.w, 24), h: Math.max(bounds.h, 24) });
    this.dirty = true;
  }

  setRotation(slideId, ids, degrees) {
    const slide = this.slide(slideId);
    if (!slide) return;
    const chosen = new Set(ids);
    for (const element of slide.elements) {
      if (chosen.has(element.id)) {
        element.rotation = (((degrees % 360) + 360) % 360);
      }
    }
    this.dirty = true;
  }

  /** Brings elements to the front or sends them to the back. */
  reorder(slideId, ids, direction) {
    const slide = this.slide(slideId);
    if (!slide) return;

    // Several moved at once keep the order they are drawn in.
    const chosen = slide.elements.filter((e) => ids.includes(e.id)).sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    if (chosen.length === 0) return;

    const top = slide.elements.reduce((max, e) => Math.max(max, e.z ?? 0), 0);
    const bottom = slide.elements.reduce((min, e) => Math.min(min, e.z ?? 0), 0);

    chosen.forEach((element, i) => {
      element.z = direction === 'front' ? top + 1 + i : bottom - chosen.length + i;
    });
    this.dirty = true;
  }

  /** Per-element colour overrides. */
  /** The line colour of the drawings chosen, as the Color Bar's right click gives it; none takes the line away. */
  setElementLine(slideId, ids, colour) {
    const slide = this.slide(slideId);
    if (!slide || !/^(#[0-9a-f]{6}|none)$/i.test(String(colour))) return false;
    const chosen = new Set(ids);
    let changed = false;
    for (const element of slide.elements) {
      // A drawing without a line of its own yet gets one.
      if (!chosen.has(element.id) || !(element.line || ['shape', 'path', 'connector'].includes(element.kind))) continue;
      const line = element.line ?? { width: 2 };
      element.line = colour === 'none' ? { ...line, style: 'none' } : { ...line, color: colour, style: !line.style || line.style === 'none' ? 'solid' : line.style };
      changed = true;
    }
    if (changed) this.dirty = true;
    return changed;
  }

  setElementColour(slideId, ids, { colour = undefined, fill = undefined } = {}) {
    const slide = this.slide(slideId);
    if (!slide) return;
    const chosen = new Set(ids);

    for (const element of slide.elements) {
      if (!chosen.has(element.id)) continue;
      if (colour !== undefined) {
        if (colour) element.color = colour;
        else delete element.color;      // back to the named style.
      }
      if (fill !== undefined) {
        if (fill) element.fill = fill;
        else delete element.fill;
        // A drawing with an area of its own takes the colour there too.
        if (element.fillLook) element.fillLook = fill === 'none' ? { ...element.fillLook, type: 'none' } : fill ? { ...element.fillLook, type: element.fillLook.type === 'none' ? 'solid' : element.fillLook.type, color: fill } : element.fillLook;
      }
    }
    this.dirty = true;
  }

  setElementShape(slideId, ids, name) {
    const shape = shapeType(name);
    const slide = this.slide(slideId);
    if (!slide) return;
    const chosen = new Set(ids);
    for (const element of slide.elements) {
      if (chosen.has(element.id) && element.kind === 'shape') element.shape = shape;
    }
    this.dirty = true;
  }

  setElementFont(slideId, ids, font) {
    // Nothing chosen gives the box back to its style.
    if (font && !FONTS[font] && !this.fonts.some((f) => f.id === font)) return;
    const slide = this.slide(slideId);
    if (!slide) return;
    const chosen = new Set(ids);
    for (const element of slide.elements) {
      if (chosen.has(element.id)) { if (font) element.font = font; else delete element.font; }
    }
    this.dirty = true;
  }

  /** Applies one of the complete looks from PRESETS. */
  applyPreset(name) {
    const preset = PRESETS[name];
    if (!preset) return;

    this.theme = { ...this.theme, ...preset.theme };
    for (const [style, patch] of Object.entries(preset.styles)) {
      if (this.styles[style]) this.styles[style] = { ...this.styles[style], ...patch };
    }
    // Slides carrying their own background keep it.
    this.dirty = true;
  }

  /** Text size, alignment and anchoring for elements that need their own; null follows the style. */
  setElementText(slideId, ids, { size = undefined, align = undefined, valign = undefined } = {}) {
    const slide = this.slide(slideId);
    if (!slide) return;
    const chosen = new Set(ids);
    for (const element of slide.elements) {
      if (!chosen.has(element.id) || !['text', 'table'].includes(element.kind)) continue;
      if (size !== undefined) {
        if (size > 0) element.size = Math.round(size); else delete element.size;
      }
      if (align !== undefined) {
        if (ALIGNMENTS.includes(align)) element.align = align; else delete element.align;
      }
      if (valign !== undefined && element.kind === 'text') {
        if (['middle', 'bottom'].includes(valign)) element.valign = valign; else delete element.valign;
      }
    }
    this.dirty = true;
  }

  setElementStyle(slideId, ids, style) {
    const slide = this.slide(slideId);
    if (!slide || !this.styles[style]) return;
    const chosen = new Set(ids);
    for (const element of slide.elements) {
      if (chosen.has(element.id)) element.style = style;
    }
    this.dirty = true;
  }

  // Tables

  /** Sets the text of one cell. */
  setCell(slideId, elementId, row, col, text) {
    const element = this.element(slideId, elementId);
    if (!element || element.kind !== 'table') return;
    if (!element.cells[row] || element.cells[row][col] === undefined) return;

    element.cells[row][col] = String(text ?? '');
    this.dirty = true;
  }

  /** Adds or removes a row or a column. */
  resizeTable(slideId, elementId, { rows, cols }) {
    const element = this.element(slideId, elementId);
    if (!element || element.kind !== 'table') return;

    const wantRows = Math.max(1, Math.min(rows ?? element.rows, TABLE_LIMITS.rows));
    const wantCols = Math.max(1, Math.min(cols ?? element.cols, TABLE_LIMITS.cols));
    // Rows and columns come and go at the end, keeping the sizes of the others.
    if (wantRows > element.rows) insertRows(element, element.rows, wantRows - element.rows);
    else if (wantRows < element.rows) deleteRows(element, wantRows, element.rows - wantRows);
    if (wantCols > element.cols) insertCols(element, element.cols, wantCols - element.cols);
    else if (wantCols < element.cols) deleteCols(element, wantCols, element.cols - wantCols);
    this.dirty = true;
  }

  /** Runs a change on a table, then holds it to its rules; what the change gives back is returned. */
  changeTable(slideId, elementId, op) {
    const element = this.element(slideId, elementId);
    if (!element || element.kind !== 'table') return false;
    const result = op(element);
    normaliseTable(element);
    this.dirty = true;
    return result;
  }

  setTableHeader(slideId, elementId, header) {
    const element = this.element(slideId, elementId);
    if (!element || element.kind !== 'table') return;
    element.header = !!header;
    this.dirty = true;
  }

  // Text

  /**
   * Replaces a text box's content.
   * @param {string} slideId
   * @param {string} elementId
   * @param {{text: string, bold?: boolean, italic?: boolean, underline?: boolean}[]} runs
   */
  setContent(slideId, elementId, runs, paras = null) {
    const element = this.element(slideId, elementId);
    if (!element || element.kind !== 'text') return;

    // The runs take every mark the editor of Paper knows; a paragraph keeps its list level.
    element.content = cleanRuns((runs ?? []).filter((run) => typeof run.text === 'string'));
    if (paras) element.paras = paras.map(normalisePara);
    element.paras = parasFor(element);
    if (element.paras.every((p) => p.level === 0 && !p.list)) delete element.paras;
    this.dirty = true;
  }

  /** Changes a text box's paragraph spacing: line height (times), space above and below and indent per level (px). */
  setSpacing(slideId, elementId, patch) {
    const element = this.element(slideId, elementId);
    if (!element || element.kind !== 'text') return;
    for (const key of ['lineHeight', 'spaceBefore', 'spaceAfter', 'indent']) {
      if (!(key in patch)) continue;
      const value = Number(patch[key]);
      if (patch[key] === null || !Number.isFinite(value)) delete element[key];
      else element[key] = key === 'lineHeight' ? Math.min(10, Math.max(0.5, value)) : Math.max(0, Math.min(500, value));
    }
    this.dirty = true;
  }

  /** The plain text of an element, with the formatting dropped. */
  static plainText(element) {
    if (element.kind !== 'text') return '';
    return (element.content ?? []).map((run) => run.text).join('');
  }

  // Styles and theme

  setStyle(name, patch) {
    if (!this.styles[name]) return;
    this.styles[name] = { ...this.styles[name], ...patch };
    this.dirty = true;
  }

  setTheme(patch) {
    this.theme = { ...this.theme, ...patch };
    this.dirty = true;
  }

  /** Changes the slide size. */
  setCanvas(size, { scaleElements = true } = {}) {
    if (!(size.w > 0 && size.h > 0)) return;

    const fx = size.w / this.canvas.w;
    const fy = size.h / this.canvas.h;
    this.canvas = { w: Math.round(size.w), h: Math.round(size.h) };

    if (scaleElements) {
      const groups = [...this.slides, ...this.masters];
      for (const group of groups) {
        for (const element of group.elements ?? []) {
          place(element, { x: Math.round(element.x * fx), y: Math.round(element.y * fy), w: Math.round(element.w * fx), h: Math.round(element.h * fy) });
        }
      }
    }

    this.dirty = true;
  }

  // Masters

  /** A master is an ordinary slide with a flag. */
  addMaster(name = 'Master') {
    const master = { id: makeId('m'), name, elements: [] };
    this.masters.push(master);
    this.dirty = true;
    return master;
  }

  master(id) {
    return this.masters.find((m) => m.id === id) ?? null;
  }

  renameMaster(id, name) {
    const master = this.master(id);
    if (master) master.name = String(name).slice(0, 100);
    this.dirty = true;
  }

  deleteMaster(id) {
    this.masters = this.masters.filter((m) => m.id !== id);
    for (const slide of this.slides) if (slide.master === id) slide.master = null;
    this.dirty = true;
  }

  assignMaster(slideId, masterId) {
    const slide = this.slide(slideId);
    if (!slide) return;
    slide.master = masterId && this.master(masterId) ? masterId : null;
    this.dirty = true;
  }

  /** The slides a number is counted in: a show of some of the slides says here which are all of them. */
  get allSlides() {
    return this.showOf ?? this.slides;
  }

  /** Everything drawn on a slide, master elements underneath, sorted by z. */
  renderList(slideId) {
    const slide = this.slide(slideId);
    if (!slide) return [];

    const master = slide.master && !slide.hideMaster ? this.master(slide.master) : null;
    // A master lies under the whole slide, whatever its own order.
    const own = [...slide.elements, ...this.footerElements(slide)];
    const under = (master?.elements ?? []).reduce((top, e) => Math.max(top, e.z ?? 0), 0) - own.reduce((low, e) => Math.min(low, e.z ?? 0), 1) + 1;
    const fromMaster = (master?.elements ?? []).map((e) => ({ ...e, z: (e.z ?? 0) - under, fromMaster: true }));

    // Fields are shown as this slide fills them in: its number and name, the count, the file's name.
    const number = this.allSlides.indexOf(slide) + 1;
    const at = { number: number || null, count: this.allSlides.length, name: number ? slideName(slide, number) : null, fileName: this.fileName() };
    return [...fromMaster, ...own]
      .map((element) => resolvedElement(element, at))
      .sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
  }

  /** The file's own name, which File Name fields show. */
  fileName() {
    return typeof this.path === 'string' ? this.path.split(/[\\/]/).pop() : '';
  }

  /** The footer, date and number of a slide as text boxes along its foot, drawn but not edited. */
  footerElements(slide, today = new Date()) {
    return footerBoxes(slide.footer, this.canvas, this.allSlides.indexOf(slide) + 1, today).map(({ part, align, text, x, y, w, h }) => ({
      id: `footer-${part}`, kind: 'text', style: 'caption', footerPart: part, align, valign: 'middle', rotation: 0, z: 10000, fromMaster: true,
      x, y, w, h, content: [{ text }],
    }));
  }

  // Whole document

  toJSON() {
    return {
      version: FORMAT_VERSION,
      type: 'slides',
      canvas: { ...this.canvas },
      theme: structuredClone(this.theme),
      styles: structuredClone(this.styles),
      fonts: structuredClone(this.fonts),
      masters: structuredClone(this.masters),
      slides: structuredClone(this.slides),
      ...extrasJson(this),
      // File › Versions: each an .odp of the whole presentation as it was.
      ...(this.versions?.length ? { versions: this.versions.map((v) => ({ comment: v.comment, data: toBase64(v.data) })) } : {}),
    };
  }

  load(document) {
    if (!document || typeof document !== 'object') {
      throw new Error('Not a presentation document');
    }

    const size = (v, d) => (Number.isFinite(Number(v)) ? Math.min(20000, Math.max(100, Number(v))) : d);
    this.canvas = { w: size(document.canvas?.w, DEFAULT_CANVAS.w), h: size(document.canvas?.h, DEFAULT_CANVAS.h) };
    this.theme = { ...DEFAULT_THEME, ...(document.theme ?? {}) };
    for (const key of Object.keys(DEFAULT_THEME)) this.theme[key] = hexColour(this.theme[key]) ?? DEFAULT_THEME[key];
    this.styles = cleanStyles(document.styles);
    this.fonts = (Array.isArray(document.fonts) ? document.fonts : [])
      .filter((font) => typeof font?.id === 'string' && FONT_ID.test(font.id) && typeof font.resource === 'string')
      .map((font) => ({ ...font, name: fontName(font.name) }));
    this.masters = Array.isArray(document.masters) ? structuredClone(document.masters) : [];
    this.slides = Array.isArray(document.slides) ? structuredClone(document.slides) : [];
    this.versions = cleanVersions(document.versions);

    // Missing fields are filled in rather than rejected.
    for (const master of this.masters) {
      master.id = typeof master.id === 'string' ? master.id : makeId('m');
      master.elements = Array.isArray(master.elements) ? master.elements : [];
      master.background = hexColour(master.background);
      for (const element of master.elements) cleanElement(element);
    }
    for (const slide of this.slides) {
      slide.id ??= makeId('s');
      if (typeof slide.name === 'string' && slide.name.trim()) slide.name = slide.name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 100);
      else delete slide.name;
      slide.notes ??= '';
      slide.comments = cleanComments(slide.comments);
      if (slide.comments.length === 0) delete slide.comments;
      slide.transition ??= 'none';
      slide.master ??= null;
      slide.footer = normaliseFooter(slide.footer);
      if (slide.hideMaster !== true) delete slide.hideMaster;
      slide.background = hexColour(slide.background);
      slide.section ??= null;
      slide.elements = Array.isArray(slide.elements) ? slide.elements : [];
      if (typeof slide.backgroundImage !== 'string' || !slide.backgroundImage) delete slide.backgroundImage;
      slide.guides = (Array.isArray(slide.guides) ? slide.guides : []).filter((g) => Number.isFinite(g?.at)).slice(0, 100).map((g) => ({ vertical: Boolean(g.vertical), at: g.at }));
      if (!slide.guides.length) delete slide.guides;
      for (const element of slide.elements) cleanElement(element);
      // Rehearse Timings: how long the slide stays before the next comes by itself.
      const seconds = Number(slide.duration);
      if (Number.isFinite(seconds) && seconds > 0) slide.duration = Math.min(86400, Math.round(seconds * 10) / 10); else delete slide.duration;
      if (slide.animations !== undefined) {
        slide.animations = cleanAnimations(slide.animations, new Set(slide.elements.map((e) => e.id)));
        if (!slide.animations.length) delete slide.animations;
      }
      if (slide.forms !== undefined) {
        slide.forms = (Array.isArray(slide.forms) ? slide.forms : []).slice(0, 100).filter((f) => typeof f?.name === 'string' && f.name).map((f) => ({ name: f.name.slice(0, 200), ...cleanFormSettings(f) }));
        if (!slide.forms.length) delete slide.forms;
      }
    }
    Object.assign(this, cleanExtras(document, new Set(this.slides.map((slide) => slide.id))));

    this.dirty = false;
  }

  /** Registers a font the document carries. */
  addFont(name, resource) {
    const id = `custom-${this.fonts.length + 1}`;
    this.fonts.push({ id, name: fontName(name), resource });
    this.dirty = true;
    return id;
  }

  /** Font stack for a name, custom fonts included. */
  stackFor(name) {
    const custom = this.fonts.find((f) => f.id === name);
    if (custom) return `"${custom.name}", ${fontStack('sans')}`;
    return fontStack(name);
  }

  /**
   * Resource paths the document refers to, for saving and for cleaning up.
   */
  usedResources() {
    const used = new Set();
    for (const font of this.fonts) {
      if (font.resource) used.add(font.resource);
    }
    for (const slide of this.slides) {
      for (const element of slide.elements) {
        if (['image', 'media'].includes(element.kind) && element.resource) used.add(element.resource);
        for (const child of element.kind === 'group' ? flatChildren(element) : []) if (['image', 'media'].includes(child.kind) && child.resource) used.add(child.resource);
      }
      if (slide.backgroundImage) used.add(slide.backgroundImage);
    }
    for (const master of this.masters) {
      for (const element of master.elements ?? []) {
        if (element.kind === 'image' && element.resource) used.add(element.resource);
      }
    }
    return [...used];
  }

  // Undo

  snapshot() {
    return {
      canvas: { ...this.canvas },
      theme: structuredClone(this.theme),
      styles: structuredClone(this.styles),
      fonts: structuredClone(this.fonts),
      masters: structuredClone(this.masters),
      slides: structuredClone(this.slides),
      extras: structuredClone(Object.fromEntries(Object.keys(EXTRAS_EMPTY).map((key) => [key, this[key]]))),
      dirty: this.dirty,
    };
  }

  restore(snapshot) {
    this.canvas = { ...snapshot.canvas };
    this.theme = structuredClone(snapshot.theme);
    this.styles = structuredClone(snapshot.styles);
    this.fonts = structuredClone(snapshot.fonts ?? []);
    this.masters = structuredClone(snapshot.masters);
    this.slides = structuredClone(snapshot.slides);
    Object.assign(this, structuredClone(snapshot.extras ?? EXTRAS_EMPTY));
    this.dirty = snapshot.dirty;
  }
}

