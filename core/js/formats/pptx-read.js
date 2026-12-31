/** PowerPoint presentations into Slides' document. */

import { readOoxmlChartPart, C as CHART_NS } from './chart-object.js';
import { NS, kids, kid, is } from '../xml.js';
import { Losses } from '../losses.js';
import { relationships, mainPart, readPart, relIs } from './ooxml.js';
import { fontKind } from './odf.js';
import {
  readDrawingTheme, readColorMap, colorOf, isTransparent, readXfrm, groupTransform, unwrap, toPx,
} from './drawingml.js';
import { declareExternal } from './external.js';
import { readDrawingMl, linkOoxmlConnectors } from './draw-ooxml.js';
import { greatest } from '../extent.js';

const P = NS.p;
const A = NS.a;
const P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
/** Comment places are in PowerPoint's master units, 576 to the inch; a slide pixel is 1/96 inch. */
const COMMENT_UNITS = 576 / 96;
const TABLE_URI = 'http://schemas.openxmlformats.org/drawingml/2006/table';
const PT_TO_PX = 96 / 72;

const LINES = new Set(['line', 'straightConnector1', 'bentConnector2', 'bentConnector3', 'curvedConnector3']);

/**
 * @param {import('../package.js').Package} pkg
 * @returns {{document: object, images: Map<string, Uint8Array>, losses: Losses}}
 */
export function readPptx(pkg) {
  const main = mainPart(pkg);
  const presentation = main ? readPart(pkg, main, 'the presentation') : null;
  if (!presentation || !is(presentation.documentElement, P, 'presentation')) {
    throw new Error('This is not a PowerPoint presentation');
  }
  return new PptxReader(pkg, main, presentation).read();
}

/** GRT's effect for PowerPoint's preset of a class; one it does not have is played as the plainest of its class. */
const PRESET_OF = {
  entr: { 1: 'appear', 2: 'fly-in', 10: 'fade', 22: 'wipe', 23: 'zoom', 53: 'zoom' },
  emph: { 6: 'grow', 8: 'spin', 9: 'transparency', 35: 'blink' },
  exit: { 1: 'disappear', 2: 'fly-out', 10: 'fade', 22: 'wipe', 23: 'zoom', 53: 'zoom' },
};
const SIDE_OF = { 4: 'from-bottom', 8: 'from-left', 2: 'from-right', 1: 'from-top', 12: 'from-bottom', 6: 'from-bottom', 9: 'from-top', 3: 'from-top' };

/** View › Animation from PowerPoint's p:timing: the main sequence's effects in the order they play, each on its shape. */
function readTiming(timing, spIds, losses) {
  if (!timing) return [];
  const main = [...timing.getElementsByTagNameNS(P, 'cTn')].find((c) => c.getAttribute('nodeType') === 'mainSeq');
  const out = [];
  if (!main) {
    if (timing.getElementsByTagNameNS(P, 'spTgt').length) losses.add('Animations Slides does not play');
    return out;
  }
  const pars = (node) => kids(kid(node, P, 'childTnLst'), P, 'par').map((par) => kid(par, P, 'cTn')).filter(Boolean).slice(0, 500);
  const delayOf = (cTn) => {
    const d = Number(kid(kid(cTn, P, 'stCondLst'), P, 'cond')?.getAttribute('delay'));
    return Number.isFinite(d) && d > 0 ? Math.min(60, d / 1000) : 0;
  };
  let budget = 5000;
  for (const click of pars(main)) {
    for (const group of pars(click)) {
      for (const cTn of pars(group)) {
        if ((budget -= 1) < 0) return out;
        const cls = cTn.getAttribute('presetClass');
        const type = { entr: 'entrance', emph: 'emphasis', exit: 'exit' }[cls];
        if (!type) { if (cls) losses.add('Motion paths and other animations Slides does not play'); continue; }
        const element = spIds.get(cTn.getElementsByTagNameNS(P, 'spTgt')[0]?.getAttribute('spid'));
        if (!element) { losses.add('Animations of parts of objects, such as single paragraphs'); continue; }
        let effect = PRESET_OF[cls][Number(cTn.getAttribute('presetID'))];
        if (!effect) {
          losses.add('Animation effects Slides does not have, played as the plainest of their kind');
          if (type === 'emphasis') continue;
          effect = type === 'entrance' ? 'appear' : 'disappear';
        }
        const times = [...cTn.getElementsByTagNameNS(P, 'cTn')].map((c) => Number(c.getAttribute('dur'))).filter((d) => Number.isFinite(d) && d > 1);
        const repeat = Number(cTn.getAttribute('repeatCount')) / 1000;
        const side = SIDE_OF[Number(cTn.getAttribute('presetSubtype'))];
        out.push({
          element, type, effect,
          start: { withEffect: 'with', afterEffect: 'after' }[cTn.getAttribute('nodeType')] ?? 'click',
          duration: times.length ? Math.min(60, Math.max(...times) / 1000) : effect === 'appear' || effect === 'disappear' ? 0 : 0.5,
          delay: delayOf(cTn),
          ...(['fly-in', 'fly-out', 'wipe'].includes(effect) && side ? { direction: side } : {}),
          ...(repeat > 1 ? { repeat: Math.min(100, Math.round(repeat)) } : {}),
        });
      }
    }
  }
  return out;
}

class PptxReader {
  constructor(pkg, main, presentation) {
    this.pkg = pkg;
    this.main = main;
    this.root = presentation.documentElement;
    this.rels = relationships(pkg, main);
    this.losses = new Losses();
    if (pkg.damage) this.losses.add('The file was damaged, and only what could still be read was opened');
    declareExternal(pkg, this.losses);
    this.images = new Map();
    this.imageNames = new Map();
    this.layouts = new Map();
    this.masters = new Map();
    this.modelMasters = [];
    this.ids = 0;
  }

  id(prefix) {
    this.ids += 1;
    return `${prefix}${this.ids}`;
  }

  read() {
    const size = kid(this.root, P, 'sldSz');
    this.canvas = {
      w: Math.round(toPx(size?.getAttribute('cx') ?? 12192000)),
      h: Math.round(toPx(size?.getAttribute('cy') ?? 6858000)),
    };
    this.defaultText = kid(this.root, P, 'defaultTextStyle');

    const slideRefs = kids(kid(this.root, P, 'sldIdLst'), P, 'sldId');
    const sections = this.readSections();
    const slides = [];
    // A part named by two slides is read once, so a small file cannot make the reader parse one slide many times.
    const readParts = new Set();
    const parts = new Map();
    for (const ref of slideRefs) {
      const rel = this.rels.get(ref.getAttributeNS(NS.r, 'id'));
      if (!rel || !relIs(rel.type, 'slide')) continue;
      if (readParts.has(rel.target)) {
        this.losses.add('Slides that name a part already read, left out');
        continue;
      }
      readParts.add(rel.target);
      const slide = this.readSlide(rel.target);
      if (!slide) continue;
      slide.section = sections.get(ref.getAttribute('id')) ?? null;
      slides.push(slide);
      parts.set(rel.target, slide.id);
    }
    // A click that jumps to a slide named its part; the slide is known now.
    for (const element of [...slides, ...this.modelMasters].flatMap((holder) => holder.elements)) {
      if (element.action?.type !== 'slide') continue;
      const target = parts.get(element.action.part);
      if (target) element.action = { type: 'slide', target }; else delete element.action;
    }
    if (slides.length === 0) throw new Error('This presentation has no slides GRT can read');

    if (this.pkg.names.some((n) => /^ppt\/comments\//i.test(n) || /^ppt\/comments\/modernComment/i.test(n))) {
      this.losses.add('Comments');
    }
    if (this.pkg.names.some((n) => /^ppt\/media\/.*\.(mp4|m4v|mov|wmv|avi|mp3|wav|m4a|wma)$/i.test(n))) {
      this.losses.add('Video and sound');
    }

    const { show, customShows } = this.readShow(parts, slides);
    const firstMaster = this.masters.values().next().value;
    const theme = {
      background: firstMaster?.background ?? '#ffffff',
      accent: firstMaster ? colorOf(this.schemeHolder('accent1'), firstMaster.theme, firstMaster.colorMap) ?? '#1f6feb' : '#1f6feb',
      text: firstMaster ? colorOf(this.schemeHolder('tx1'), firstMaster.theme, firstMaster.colorMap) ?? '#222222' : '#222222',
    };

    // Format, Theme: the master's colour scheme by GRT's names, unless it is the stand-in GRT writes when none was chosen.
    const scheme = firstMaster?.theme;
    const SLOTS = { dk1: 'dark1', lt1: 'light1', dk2: 'dark2', lt2: 'light2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6', hlink: 'hyperlink', folHlink: 'followed-hyperlink' };
    const colorTheme = scheme?.schemeName && scheme.schemeName !== 'Slides' && Object.keys(SLOTS).every((k) => /^[0-9a-f]{6}$/.test(scheme.colors?.[k] ?? ''))
      ? { name: scheme.schemeName.slice(0, 100), colors: Object.fromEntries(Object.entries(SLOTS).map(([k, slot]) => [slot, `#${scheme.colors[k]}`])) } : null;
    // Tools, Language, For All Text: the language the runs take unless they say another.
    const lang = kid(kid(this.defaultText, A, 'defPPr'), A, 'defRPr')?.getAttribute('lang') ?? '';
    const language = /^[a-z]{2,3}(-[A-Z]{2})?$/.test(lang) ? lang : null;
    return {
      document: {
        version: 1, type: 'slides', canvas: this.canvas, theme, masters: this.modelMasters, slides, ...(colorTheme ? { colorTheme } : {}), ...(language ? { language } : {}),
        ...(Object.keys(show).length ? { show } : {}), ...(customShows.length ? { customShows } : {}),
      },
      images: this.images,
      losses: this.losses,
    };
  }

  /** A holder for a scheme colour. */
  schemeHolder(name) {
    const doc = this.root.ownerDocument;
    const holder = doc.createElementNS(A, 'a:solidFill');
    const scheme = doc.createElementNS(A, 'a:schemeClr');
    scheme.setAttribute('val', name);
    holder.append(scheme);
    return holder;
  }

  /** Section names by the id of the slide each begins with. */
  readSections() {
    const out = new Map();
    const lists = this.root.getElementsByTagNameNS(P14, 'sectionLst');
    for (const section of lists[0] ? kids(lists[0], P14, 'section') : []) {
      const first = kid(kid(section, P14, 'sldIdLst'), P14, 'sldId');
      if (first) out.set(first.getAttribute('id'), section.getAttribute('name') ?? null);
    }
    return out;
  }

  // Masters and layouts

  master(part) {
    if (this.masters.has(part)) return this.masters.get(part);
    const doc = readPart(this.pkg, part, 'a slide master');
    const rels = relationships(this.pkg, part);
    const themePart = [...rels.values()].find((rel) => relIs(rel.type, 'theme'))?.target;
    const themeDoc = themePart ? readPart(this.pkg, themePart, 'the theme') : null;
    const theme = readDrawingTheme(themeDoc);
    theme.schemeName = themeDoc?.documentElement?.getElementsByTagNameNS(A, 'clrScheme')[0]?.getAttribute('name') ?? null;
    const root = doc?.documentElement;
    const master = {
      part, rels, root, theme,
      colorMap: readColorMap(kid(root, P, 'clrMap')),
      placeholders: placeholders(root),
      txStyles: kid(root, P, 'txStyles'),
    };
    master.background = this.background(root, master) ?? '#ffffff';
    this.masters.set(part, master);
    return master;
  }

  layout(part) {
    if (this.layouts.has(part)) return this.layouts.get(part);
    const doc = readPart(this.pkg, part, 'a slide layout');
    const rels = relationships(this.pkg, part);
    const masterPart = [...rels.values()].find((rel) => relIs(rel.type, 'slideMaster'))?.target;
    const master = masterPart ? this.master(masterPart) : null;
    const root = doc?.documentElement;
    const layout = { part, rels, root, master, placeholders: placeholders(root) };
    layout.colorMap = readOverride(root) ?? master?.colorMap ?? readColorMap(null);
    layout.background = this.background(root, { ...master, colorMap: layout.colorMap }) ?? master?.background ?? null;
    // What the layout and its master draw on every slide becomes a master of the deck.
    layout.modelMaster = this.layoutMaster(layout);
    this.layouts.set(part, layout);
    return layout;
  }

  layoutMaster(layout) {
    const elements = [];
    const context = { slide: layout, layout, master: layout.master, rels: layout.master?.rels, colorMap: layout.colorMap, theme: layout.master?.theme };
    const showsMaster = kid(layout.root, P, 'cSld') && layout.root.getAttribute('showMasterSp') !== '0';
    if (layout.master && showsMaster) {
      this.shapes(spTree(layout.master.root), { ...context, slide: layout.master, rels: layout.master.rels, decoration: true }, elements);
    }
    this.shapes(spTree(layout.root), { ...context, rels: layout.rels, decoration: true }, elements);
    if (elements.length === 0) return null;
    elements.forEach((element, i) => { element.z = i - elements.length - 1000; });
    const name = kid(layout.root, P, 'cSld')?.getAttribute('name') || `Master ${this.modelMasters.length + 1}`;
    const master = { id: this.id('m'), name, elements };
    this.modelMasters.push(master);
    return master;
  }

  /** A solid background colour, or null when the part leaves it to the one above. */
  background(root, context) {
    const bg = kid(kid(root, P, 'cSld'), P, 'bg');
    if (!bg) return null;
    const props = kid(bg, P, 'bgPr');
    if (props) {
      const solid = kid(props, A, 'solidFill');
      if (solid) return colorOf(solid, context.theme, context.colorMap);
      const gradient = kid(props, A, 'gradFill');
      if (gradient) {
        this.losses.add('Picture and gradient backgrounds, shown as one colour');
        const stop = gradient.getElementsByTagNameNS(A, 'gs')[0];
        return colorOf(stop, context.theme, context.colorMap);
      }
      if (kid(props, A, 'pattFill')) {
        this.losses.add('Picture and gradient backgrounds, shown as one colour');
      }
      return null;
    }
    const ref = kid(bg, P, 'bgRef');
    return ref ? colorOf(ref, context.theme, context.colorMap) : null;
  }

  /** The picture a slide has for its background. */
  backgroundPicture(root, rels) {
    const fill = kid(kid(kid(kid(root, P, 'cSld'), P, 'bg'), P, 'bgPr'), A, 'blipFill');
    const rel = rels.get(kid(fill, A, 'blip')?.getAttributeNS(NS.r, 'embed'));
    const resource = rel && !rel.external ? this.image(rel.target) : null;
    if (fill && !resource) this.losses.add('Picture and gradient backgrounds, shown as one colour');
    return resource ? { backgroundImage: resource } : {};
  }

  // Slides

  readSlide(part) {
    const doc = readPart(this.pkg, part, 'a slide');
    const root = doc?.documentElement;
    if (!root) {
      this.losses.add('Slides that could not be read, left empty');
      return { id: this.id('s'), elements: [], notes: '', transition: 'none', background: null, master: null };
    }
    const rels = relationships(this.pkg, part);
    const layoutPart = [...rels.values()].find((rel) => relIs(rel.type, 'slideLayout'))?.target;
    const layout = layoutPart ? this.layout(layoutPart) : null;
    const master = layout?.master ?? null;
    const colorMap = readOverride(root) ?? layout?.colorMap ?? master?.colorMap ?? readColorMap(null);
    const theme = master?.theme ?? { colors: {}, major: null, minor: null };
    const context = { slide: { root, rels }, layout, master, rels, colorMap, theme, footer: { text: '', number: false, date: null } };

    const elements = [];
    this.spIds = new Map();
    this.shapes(spTree(root), context, elements);
    const animations = readTiming(kid(root, P, 'timing'), this.spIds, this.losses);
    linkOoxmlConnectors(elements);
    elements.forEach((element, i) => { element.z = i + 1; });

    const showsLayout = root.getAttribute('showMasterSp') !== '0';
    const { footer } = context;
    const name = (kid(root, P, 'cSld')?.getAttribute('name') ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 100);
    return {
      id: this.id('s'),
      ...(name ? { name } : {}),
      master: layout?.modelMaster?.id ?? null,
      ...(showsLayout ? {} : { hideMaster: true }),
      footer: footer.text || footer.number || footer.date ? {
        text: footer.text, number: footer.number, date: footer.date ? (footer.date.auto ? 'auto' : 'fixed') : null, dateText: footer.date?.auto ? '' : footer.date?.text ?? '',
      } : null,
      background: this.background(root, context) ?? (layout?.background !== master?.background ? layout?.background ?? null : null),
      ...this.backgroundPicture(root, rels),
      section: null,
      notes: this.notes(rels),
      ...this.comments(rels),
      transition: this.transition(root),
      ...this.advance(root),
      ...(animations.length ? { animations } : {}),
      elements,
      ...(root.getAttribute('show') === '0' ? { hidden: true } : {}),
    };
  }

  /** A slide's comments: their places and text; who wrote them and when are not kept. */
  comments(rels) {
    const part = [...rels.values()].find((rel) => rel.type.endsWith('/comments') && !rel.external)?.target;
    const doc = part ? readPart(this.pkg, part, 'the comments') : null;
    const out = [];
    for (const cm of doc ? kids(doc.documentElement, P, 'cm').slice(0, 500) : []) {
      if (cm.hasAttribute('dt')) this.losses.add('Names and dates on comments, left out');
      const text = (kid(cm, P, 'text')?.textContent ?? '').slice(0, 100_000);
      if (text.trim() === '') continue;
      const pos = kid(cm, P, 'pos');
      const at = (name) => Math.round((Number(pos?.getAttribute(name)) || 0) / COMMENT_UNITS);
      out.push({ id: this.id('c'), x: at('x'), y: at('y'), text });
    }
    return out.length ? { comments: out } : {};
  }

  notes(rels) {
    const part = [...rels.values()].find((rel) => relIs(rel.type, 'notesSlide'))?.target;
    if (!part) return '';
    const doc = readPart(this.pkg, part, 'speaker notes');
    const texts = [];
    for (const sp of doc ? doc.getElementsByTagNameNS(P, 'sp') : []) {
      const type = sp.getElementsByTagNameNS(P, 'ph')[0]?.getAttribute('type') ?? null;
      if (['sldImg', 'sldNum', 'hdr', 'ftr', 'dt'].includes(type)) continue;
      const text = kids(kid(sp, P, 'txBody'), A, 'p').map((p) => paragraphText(p)).join('\n').trim();
      if (text === '') continue;
      if (type === 'body') return text;
      texts.push(text);
    }
    return texts.join('\n');
  }

  /** Rehearse Timings: the time after which the slide changes by itself, as p:transition's advTm says in milliseconds. */
  advance(root) {
    const element = kid(root, P, 'transition') ?? kids(root, NS.mc, 'AlternateContent').flatMap((w) => unwrap(w)).find((child) => is(child, P, 'transition'));
    const ms = Number(element?.getAttribute('advTm'));
    return Number.isFinite(ms) && ms > 0 ? { duration: Math.min(86400, Math.round(ms / 100) / 10) } : {};
  }

  /** Slide Show Settings and the custom shows: p:custShowLst of the presentation, p:showPr of its properties. */
  readShow(parts, slides) {
    const customShows = [];
    const ids = new Map();
    for (const show of kids(kid(this.root, P, 'custShowLst'), P, 'custShow').slice(0, 100)) {
      const name = (show.getAttribute('name') ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 100);
      if (!name || customShows.some((x) => x.name === name)) continue;
      const list = kids(kid(show, P, 'sldLst'), P, 'sld').slice(0, 5000).map((s) => parts.get(this.rels.get(s.getAttributeNS(NS.r, 'id'))?.target)).filter(Boolean);
      ids.set(show.getAttribute('id'), name);
      customShows.push({ name, slides: list });
    }
    const propsPart = [...this.rels.values()].find((rel) => rel.type.endsWith('/presProps') && !rel.external)?.target;
    const props = propsPart ? readPart(this.pkg, propsPart, 'the presentation properties') : null;
    const pr = props ? kid(props.documentElement, P, 'showPr') : null;
    const show = {};
    if (pr) {
      const range = kid(pr, P, 'sldRg');
      const custom = ids.get(kid(pr, P, 'custShow')?.getAttribute('id'));
      if (custom) Object.assign(show, { range: 'custom', custom });
      else if (range && slides[Number(range.getAttribute('st')) - 1]) Object.assign(show, { range: 'from', from: slides[Number(range.getAttribute('st')) - 1].id });
      if (pr.getAttribute('loop') === '1') Object.assign(show, { mode: 'loop', pause: 0 });
      else if (kid(pr, P, 'browse')) show.mode = 'window';
      if (pr.getAttribute('useTimings') === '0') show.manual = true;
      if (pr.getAttribute('showAnimation') === '0') show.animations = false;
    }
    return { show, customShows };
  }

  transition(root) {
    let element = kid(root, P, 'transition');
    if (!element) {
      for (const wrapper of kids(root, NS.mc, 'AlternateContent')) {
        element = unwrap(wrapper).find((child) => is(child, P, 'transition')) ?? element;
      }
    }
    const effect = element ? kids(element).find((child) => child.namespaceURI !== NS.mc) : null;
    if (!effect) return 'none';
    if (effect.localName === 'fade') return 'fade';
    if (['push', 'cover', 'pull', 'wipe', 'split'].includes(effect.localName)) return 'slide';
    this.losses.add('Slide transitions other than fade and slide, shown as a slide');
    return 'slide';
  }

  // Shapes

  /** Every shape under a tree, flattened into Slides' elements. */
  shapes(tree, context, out, place = (box) => box) {
    for (const child of kids(tree)) {
      for (const node of unwrap(child)) this.shape(node, context, out, place);
    }
  }

  shape(node, context, out, place) {
    const before = out.length;
    this.shapeOf(node, context, out, place);
    // The shape's id, which the slide's animations name it by.
    const spid = kid(kids(node).find((k) => k.localName?.startsWith('nv')), P, 'cNvPr')?.getAttribute('id');
    if (spid && out.length === before + 1 && this.spIds && !this.spIds.has(spid)) this.spIds.set(spid, out[before].id);
    // Format, Interaction: a click's jump or link, kept on what the shape became.
    const click = node.namespaceURI === P && node.localName !== 'grpSp' ? kid(kid(kids(node).find((k) => k.localName.startsWith('nv')), P, 'cNvPr'), A, 'hlinkClick') : null;
    const action = click ? this.clickAction(click, context) : null;
    if (action) for (const element of out.slice(before)) element.action = { ...action };
  }

  /** What a shape's a:hlinkClick does: a jump in the show, a slide by its part, or a document's address. */
  clickAction(click, context) {
    const how = click.getAttribute('action') ?? '';
    const jump = /jump=(\w+)/.exec(how)?.[1];
    if (/^ppaction:\/\/hlinkshowjump/.test(how)) return { nextslide: { type: 'next' }, previousslide: { type: 'previous' }, firstslide: { type: 'first' }, lastslide: { type: 'last' }, endshow: { type: 'end' } }[jump] ?? null;
    const rel = context.rels?.get(click.getAttributeNS(NS.r, 'id'));
    if (/^ppaction:\/\/hlinksldjump/.test(how)) return rel && !rel.external ? { type: 'slide', part: rel.target } : null;
    if (how && !/^ppaction:\/\/hlinkfile/.test(how)) { this.losses.add('Actions on a click other than going to a slide or a document, left out'); return null; }
    return rel?.external && rel.target ? { type: 'url', target: String(rel.target).slice(0, 2000) } : null;
  }

  shapeOf(node, context, out, place) {
    if (node.namespaceURI !== P) return;
    const nv = kids(node).find((k) => k.localName.startsWith('nv'));
    const props = kid(nv, P, 'cNvPr');
    if (props?.getAttribute('hidden') === '1') return;
    const ph = nv ? kid(kid(nv, P, 'nvPr'), P, 'ph') : null;
    // On a master or a layout, placeholders are where slides put their own content.
    if (context.decoration && ph) return;
    // A slide's footer, number and date placeholders are its footer line.
    const footerPart = { ftr: 'text', sldNum: 'number', dt: 'date' }[ph?.getAttribute('type')];
    if (footerPart && context.footer) {
      const text = [...node.getElementsByTagNameNS(A, 't')].map((t) => t.textContent).join('');
      const field = node.getElementsByTagNameNS(A, 'fld')[0]?.getAttribute('type') ?? '';
      if (footerPart === 'text') context.footer.text = text;
      else if (footerPart === 'number') context.footer.number = true;
      else context.footer.date = field.startsWith('datetime') ? { auto: true } : { auto: false, text };
      return;
    }

    if (node.localName === 'grpSp') {
      const xfrm = kid(kid(node, P, 'grpSpPr'), A, 'xfrm');
      if (Number(xfrm?.getAttribute('rot') ?? 0) !== 0) this.losses.add('Rotated groups, shown unrotated');
      // A group of drawings stays a group; one with text, pictures of objects or placeholders is opened up.
      const plain = [...node.getElementsByTagNameNS(P, 'txBody')].every((t) => !t.textContent.trim()) && !node.getElementsByTagNameNS(P, 'graphicFrame').length && !node.getElementsByTagNameNS(P, 'ph').length;
      const group = plain ? readDrawingMl(node, this.drawingContext(context, place)) : null;
      if (group) { out.push({ ...group, data: {} }); return; }
      this.shapes(node, context, out, groupTransform(xfrm, place));
      return;
    }
    if (node.localName === 'pic') {
      this.picture(node, context, out, place);
      return;
    }
    if (node.localName === 'graphicFrame') {
      this.frame(node, context, out, place);
      return;
    }
    if (node.localName === 'cxnSp') {
      const cxn = kid(kid(node, P, 'nvCxnSpPr'), P, 'cNvCxnSpPr');
      if (kid(cxn, A, 'stCxn') || kid(cxn, A, 'endCxn')) {
        const connector = readDrawingMl(node, this.drawingContext(context, place));
        if (connector) { out.push({ ...connector, data: {} }); return; }
      }
      this.line(node, context, out, place);
      return;
    }
    if (node.localName !== 'sp') return;

    const spPr = kid(node, P, 'spPr');
    const inherited = ph ? this.placeholderChain(ph, context) : [];
    const xfrm = kid(spPr, A, 'xfrm') ?? inherited.map((sp) => kid(kid(sp, P, 'spPr'), A, 'xfrm')).find(Boolean);
    const raw = readXfrm(xfrm);
    if (!raw) return;
    const box = place(raw);

    const geometry = kid(spPr, A, 'prstGeom')?.getAttribute('prst') ?? (kid(spPr, A, 'custGeom') ? 'custom' : null);
    if (geometry && LINES.has(geometry)) {
      this.line(node, context, out, place);
      return;
    }
    const text = this.text(node, ph, inherited, context, box);
    // A text box keeps its own area, outline and shadow; another shape with text is drawn beneath its text.
    const textBox = text && geometry === 'rect' && kid(kid(node, P, 'nvSpPr'), P, 'cNvSpPr')?.getAttribute('txBox') === '1';
    let boxLook = {};
    if (geometry) {
      const drawn = readDrawingMl(node, { ...this.drawingContext(context, place), place: () => box, xfrm: raw });
      if (textBox && drawn) {
        boxLook = {
          ...(drawn.fillLook?.type && drawn.fillLook.type !== 'none' ? { fillLook: drawn.fillLook } : {}),
          ...(drawn.line?.style && drawn.line.style !== 'none' ? { line: drawn.line } : {}),
          ...(drawn.shadow ? { shadow: true } : {}),
        };
      } else if (drawn && drawn.kind !== 'text-only' && (drawn.fillLook?.type !== 'none' || drawn.line?.style !== 'none')) {
        out.push({ ...drawn, ...rounded(drawn), data: {} });
      }
    }
    if (text) {
      // A slide's own title or body placeholder stays one, so a layout can place it again.
      const type = ph?.getAttribute('type') ?? (ph ? 'body' : null);
      const bodies = out.filter((e) => /^body\d*$/.test(e.placeholder ?? '')).length;
      const placeholder = { title: 'title', ctrTitle: 'title', subTitle: 'subtitle', body: bodies ? `body${bodies + 1}` : 'body' }[type] ?? null;
      out.push({ id: this.id('e'), kind: 'text', ...rounded(box), ...text, ...(placeholder ? { placeholder } : {}), ...boxLook, data: {} });
    }
  }

  /** What the drawing reader needs: where boxes land, colours by the slide's theme, pictures by relationship. */
  drawingContext(context, place) {
    return {
      place,
      color: (holder) => colorOf(holder, context.theme, context.colorMap),
      fromEmu: (emu) => toPx(emu),
      picture: (relId) => {
        const rel = context.rels?.get(relId);
        return rel && !rel.external ? this.image(rel.target) : null;
      },
      id: () => this.id('e'),
      losses: this.losses,
      group: (xfrm) => groupTransform(xfrm, place),
    };
  }

  /** Where a slide's placeholder inherits from: its layout's, then its master's. */
  placeholderChain(ph, context) {
    const out = [];
    const layoutMatch = findPlaceholder(context.layout?.placeholders ?? [], ph);
    if (layoutMatch) out.push(layoutMatch);
    const masterMatch = findPlaceholder(context.master?.placeholders ?? [], layoutMatch ? placeholderOf(layoutMatch) : ph);
    if (masterMatch) out.push(masterMatch);
    return out;
  }

  fill(spPr, style, context) {
    if (kid(spPr, A, 'noFill')) return 'none';
    const solid = kid(spPr, A, 'solidFill');
    if (solid) return isTransparent(solid) ? 'none' : colorOf(solid, context.theme, context.colorMap) ?? 'none';
    const gradient = kid(spPr, A, 'gradFill');
    if (gradient) {
      this.losses.add('Gradient and picture fills, shown as one colour');
      return colorOf(gradient.getElementsByTagNameNS(A, 'gs')[0], context.theme, context.colorMap) ?? 'none';
    }
    if (kid(spPr, A, 'blipFill') || kid(spPr, A, 'pattFill')) {
      this.losses.add('Gradient and picture fills, shown as one colour');
      return 'none';
    }
    const ref = kid(style, A, 'fillRef');
    if (ref && Number(ref.getAttribute('idx')) > 0) return colorOf(ref, context.theme, context.colorMap) ?? 'none';
    return 'none';
  }

  stroke(spPr, style, context) {
    const ln = kid(spPr, A, 'ln');
    if (kid(ln, A, 'noFill')) return null;
    const width = Math.max(1, Math.round(toPx(ln?.getAttribute('w') ?? 9525)));
    const solid = kid(ln, A, 'solidFill');
    if (solid) return { color: colorOf(solid, context.theme, context.colorMap) ?? '#000000', width };
    const ref = kid(style, A, 'lnRef');
    if (ref && Number(ref.getAttribute('idx')) > 0) {
      return { color: colorOf(ref, context.theme, context.colorMap) ?? '#000000', width };
    }
    return null;
  }

  line(node, context, out, place) {
    const spPr = kid(node, P, 'spPr');
    const raw = readXfrm(kid(spPr, A, 'xfrm'));
    if (!raw) return;
    const box = place(raw);
    const stroke = this.stroke(spPr, kid(node, P, 'style'), context) ?? { color: '#000000', width: 1 };
    const ln = kid(spPr, A, 'ln');
    const ARROWS = ['triangle', 'arrow', 'stealth'];
    const kind = (name) => kid(ln, A, name)?.getAttribute('type') ?? 'none';
    const end = (name) => ARROWS.includes(kind(name));
    if (['oval', 'diamond'].includes(kind('headEnd')) || ['oval', 'diamond'].includes(kind('tailEnd'))) {
      this.losses.add('Dots and diamonds at the ends of lines, left off');
    }
    let { flipH, flipV } = raw;
    if (end('headEnd') && !end('tailEnd')) {
      flipH = !flipH;
      flipV = !flipV;
    }
    if (end('headEnd') && end('tailEnd')) this.losses.add('Arrows at both ends of a line, shown at one end');
    if (kid(ln, A, 'prstDash') && kid(ln, A, 'prstDash').getAttribute('val') !== 'solid') this.losses.add('Dashed lines, shown solid');
    const geometry = kid(spPr, A, 'prstGeom')?.getAttribute('prst');
    if (geometry && geometry !== 'line' && geometry !== 'straightConnector1') this.losses.add('Bent and curved connectors, shown straight');
    out.push({
      id: this.id('e'), kind: 'line', ...rounded({ ...box, rotation: box.rotation }),
      thickness: stroke.width, arrow: end('tailEnd') || end('headEnd'), fill: stroke.color,
      ...(flipH ? { flipH: true } : {}), ...(flipV ? { flipV: true } : {}), data: {},
    });
  }

  picture(node, context, out, place) {
    const raw = readXfrm(kid(kid(node, P, 'spPr'), A, 'xfrm'));
    if (!raw) return;
    const box = place(raw);
    const fill = kid(node, P, 'blipFill');
    const blip = kid(fill, A, 'blip');
    if (node.getElementsByTagNameNS(P, 'videoFile').length > 0 || kid(kid(kid(node, P, 'nvPicPr'), P, 'nvPr'), A, 'videoFile')) {
      this.losses.add('Video and sound');
    }
    const rel = context.rels?.get(blip?.getAttributeNS(NS.r, 'embed'));
    const resource = rel && !rel.external ? this.image(rel.target) : null;
    if (!resource) {
      this.losses.add('Pictures that could not be read, left as empty frames');
      out.push({ id: this.id('e'), kind: 'image', ...rounded(box), resource, fit: 'fill', data: {} });
      return;
    }
    const read = readDrawingMl(node, this.drawingContext(context, place)) ?? {};
    out.push({ ...read, id: read.id ?? this.id('e'), kind: 'image', ...rounded(box), resource, fit: 'fill', data: {} });
  }

  /** A picture's bytes, stored once under a resource name of its own. */
  image(part) {
    if (this.imageNames.has(part)) return this.imageNames.get(part);
    const bytes = this.pkg.bytes(part);
    if (!bytes) return null;
    const base = part.split('/').pop().replace(/[^A-Za-z0-9._-]/g, '_');
    let name = `resources/${base}`;
    for (let n = 2; this.images.has(name); n += 1) name = `resources/${base.replace(/(\.[^.]*)?$/, `-${n}$1`)}`;
    this.images.set(name, bytes);
    this.imageNames.set(part, name);
    return name;
  }

  frame(node, context, out, place) {
    const raw = readXfrm(kid(node, P, 'xfrm'));
    const data = kid(kid(node, A, 'graphic'), A, 'graphicData');
    const uri = data?.getAttribute('uri') ?? '';
    if (!raw) return;
    const box = place(raw);
    if (/chart/.test(uri)) {
      const ref = data.getElementsByTagNameNS(CHART_NS, 'chart')[0];
      const rel = ref ? context.rels?.get(ref.getAttributeNS(NS.r, 'id')) : null;
      const part = rel && !rel.external ? readPart(this.pkg, rel.target, 'a chart') : null;
      const chart = part ? readOoxmlChartPart(part) : null;
      if (chart) out.push({ id: this.id('e'), kind: 'chart', ...rounded(box), style: 'body', ...chart });
      else this.losses.add('Charts');
      return;
    }
    if (uri !== TABLE_URI) {
      if (/diagram/.test(uri)) this.losses.add('SmartArt diagrams');
      else this.losses.add('Embedded objects');
      return;
    }
    const table = kid(data, A, 'tbl');
    const rows = kids(table, A, 'tr');
    const cols = kids(kid(table, A, 'tblGrid'), A, 'gridCol').length || Math.max(greatest(rows.slice(0, 1000).map((tr) => kids(tr, A, 'tc').length)), 1);
    let size = null;
    const merges = [];
    const widths = kids(kid(table, A, 'tblGrid'), A, 'gridCol').slice(0, 64).map((g) => Number(g.getAttribute('w')));
    const heights = rows.slice(0, 1000).map((tr) => Number(tr.getAttribute('h')));
    const cells = rows.slice(0, 1000).map((tr, r) => kids(tr, A, 'tc').slice(0, cols).map((tc, c) => {
      if (['1', 'true'].includes(tc.getAttribute('hMerge')) || ['1', 'true'].includes(tc.getAttribute('vMerge'))) return '';
      const across = Math.min(Number(tc.getAttribute('gridSpan') ?? 1) || 1, 64);
      const down = Math.min(Number(tc.getAttribute('rowSpan') ?? 1) || 1, 1000);
      if (across > 1 || down > 1) merges.push({ top: r, left: c, bottom: r + down - 1, right: c + across - 1 });
      const body = kid(tc, A, 'txBody');
      const sz = body?.getElementsByTagNameNS(A, 'rPr')[0]?.getAttribute('sz');
      if (size === null && sz) size = Number(sz) / 100;
      return kids(body, A, 'p').map((p) => paragraphText(p)).join('\n');
    }));
    if (rows.length > 30 || cols > 12) this.losses.add('Tables larger than 30 rows or 12 columns, cut to that size');
    const header = kid(table, A, 'tblPr')?.getAttribute('firstRow') === '1';
    const rowCount = Math.min(Math.max(rows.length, 1), 30);
    const colCount = Math.min(cols, 12);
    const fits = (list, count) => (list.length >= count && list.slice(0, count).every((v) => v > 0) ? list.slice(0, count) : null);
    const colW = fits(widths, colCount);
    const rowH = fits(heights, rowCount);
    out.push({
      id: this.id('e'), kind: 'table', ...rounded(box), style: 'body',
      rows: rowCount, cols: colCount, header,
      cells: cells.slice(0, 30).map((row) => row.slice(0, 12)),
      ...(colW ? { colW } : {}), ...(rowH ? { rowH } : {}),
      ...(merges.length ? { merges: merges.filter((m) => m.top < rowCount && m.left < colCount).map((m) => ({ ...m, bottom: Math.min(m.bottom, rowCount - 1), right: Math.min(m.right, colCount - 1) })) } : {}),
      size: Math.round((size ?? 18) * PT_TO_PX), data: {},
    });
  }

  // Text

  /** The text of a shape as a Slides text element's fields, or null when it has none. */
  text(node, ph, inherited, context, box) {
    const body = kid(node, P, 'txBody');
    const paragraphs = kids(body, A, 'p');
    if (!paragraphs.some((p) => paragraphText(p).trim() !== '')) return null;

    const kind = ph ? placeholderKind(placeholderOf(ph) ?? {}) : 'other';
    const listChain = [
      kind === 'title' ? kid(context.master?.txStyles, P, 'titleStyle')
        : kind === 'body' ? kid(context.master?.txStyles, P, 'bodyStyle')
          : ph ? kid(context.master?.txStyles, P, 'otherStyle') : this.defaultText,
      ...inherited.slice().reverse().map((sp) => kid(kid(sp, P, 'txBody'), A, 'lstStyle')),
      kid(body, A, 'lstStyle'),
    ].filter(Boolean);
    const bodyPr = [...inherited.slice().reverse().map((sp) => kid(kid(sp, P, 'txBody'), A, 'bodyPr')), kid(body, A, 'bodyPr')].filter(Boolean);
    const anchor = bodyPr.map((b) => b.getAttribute('anchor')).filter(Boolean).pop() ?? 't';
    const centredBlock = bodyPr.map((b) => b.getAttribute('anchorCtr')).filter(Boolean).pop() === '1';
    const scale = Number(kid(kid(body, A, 'bodyPr'), A, 'normAutofit')?.getAttribute('fontScale') ?? 100000) / 100000;
    // Text written down the box; bottom to top has no place in Slides and runs top to bottom.
    const vert = bodyPr.map((b) => b.getAttribute('vert')).filter(Boolean).pop() ?? 'horz';
    const vertical = ['vert', 'eaVert', 'wordArtVert', 'wordArtVertRtl', 'vert270', 'mongolianVert'].includes(vert);
    if (vert === 'vert270') this.losses.add('Text written bottom to top, shown top to bottom');
    const fontRefColor = colorOf(kid(kid(node, P, 'style'), A, 'fontRef'), context.theme, context.colorMap);

    const runs = [];
    const sizes = [];
    const paras = [];
    let elementColor = null;
    let align = null;
    let font = null;
    let spacing = null;
    paragraphs.forEach((p, index) => {
      const pPr = kid(p, A, 'pPr');
      const level = Math.max(0, Math.min(8, Number(pPr?.getAttribute('lvl') ?? 0) || 0));
      const levelProps = mergeLevels(listChain, level, pPr);
      align ??= levelProps.algn ?? 'l';
      spacing ??= levelProps;
      if (index > 0) runs.push({ text: '\n' });
      const text = paragraphText(p);
      const list = text !== '' && levelProps.list ? levelProps.list : null;
      paras.push(list ? { level, list } : { level });
      for (const run of kids(p)) {
        if (!['r', 'fld', 'br'].includes(run.localName) || run.namespaceURI !== A) continue;
        if (run.localName === 'br') {
          runs.push({ text: '\n' });
          continue;
        }
        const value = kid(run, A, 't')?.textContent ?? '';
        if (value === '') continue;
        // The slide's number, and a date or time that follows the day, are fields; other fields keep their text.
        const fieldType = run.localName === 'fld' ? run.getAttribute('type') ?? '' : '';
        const field = fieldType === 'slidenum' ? 'page' : /^datetime(1[0-3])$/.test(fieldType) ? 'time' : /^datetime\d{0,2}$/.test(fieldType) ? 'date' : null;
        const rPr = { ...levelProps.defRPr, ...readRPr(kid(run, A, 'rPr')) };
        const linkRel = context.rels?.get(kid(kid(run, A, 'rPr'), A, 'hlinkClick')?.getAttributeNS(NS.r, 'id'));
        const link = linkRel?.external ? linkRel.target.slice(0, 2048) : null;
        const color = colorOf(rPr.fill, context.theme, context.colorMap) ?? fontRefColor;
        elementColor ??= color;
        if (rPr.sz) sizes.push(rPr.sz);
        font ??= rPr.latin;
        runs.push({
          text: field ? '\uFFFC' : value,
          ...(field ? { object: { type: 'field', field } } : {}),
          ...(rPr.b ? { bold: true } : {}),
          ...(rPr.i ? { italic: true } : {}),
          ...(rPr.u && !rPr.dbl ? { underline: true } : {}),
          ...(rPr.dbl ? { double: true } : {}),
          ...(rPr.strike ? { strike: true } : {}),
          ...(rPr.cap === 'small' ? { smallcaps: true } : {}),
          ...(rPr.baseline > 0 ? { sup: true } : rPr.baseline < 0 ? { sub: true } : {}),
          ...(rPr.outline ? { outline: true } : {}),
          ...(rPr.shadow ? { shadow: true } : {}),
          ...(rPr.highlight ? { highlight: rPr.highlight } : {}),
          ...(color && color !== elementColor ? { color } : {}),
          ...(rPr.sz ? { sz: rPr.sz } : {}),
          ...(link ? { link } : {}),
        });
      }
    });
    // The box takes the size most of its text has; runs of another size keep their own, in pixels.
    const counts = new Map();
    for (const s of sizes) counts.set(s, (counts.get(s) ?? 0) + 1);
    const common = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    for (const run of runs) {
      if (run.sz && run.sz !== common) run.size = Math.round(run.sz * scale * PT_TO_PX);
      delete run.sz;
    }
    const distinct = common === null ? [] : [common];
    const points = (distinct[0] ?? 18) * scale;
    const typeface = font === '+mj-lt' ? context.theme.major : font === '+mn-lt' ? context.theme.minor : font;

    return {
      style: 'body',
      content: mergeRuns(runs),
      ...(paras.some((x) => x.list || x.level) ? { paras } : {}),
      ...(spacing?.lineHeight && Math.abs(spacing.lineHeight - 0.87) > 0.01 ? { lineHeight: Math.round(spacing.lineHeight * 100) / 100 } : {}),
      ...(spacing?.spaceBefore ? { spaceBefore: Math.round(spacing.spaceBefore) } : {}),
      ...(spacing?.spaceAfter ? { spaceAfter: Math.round(spacing.spaceAfter) } : {}),
      size: Math.round(points * PT_TO_PX),
      align: { ctr: 'center', r: 'right' }[align] ?? (centredBlock ? 'center' : 'left'),
      ...(anchor === 'ctr' ? { valign: 'middle' } : anchor === 'b' ? { valign: 'bottom' } : {}),
      ...(vertical ? { vertical: true } : {}),
      ...(elementColor ? { color: elementColor } : {}),
      ...(typeface ? { font: fontKind(typeface) } : {}),
      rotation: box.rotation ?? 0,
    };
  }
}

// Helpers

function spTree(root) {
  return kid(kid(root, P, 'cSld'), P, 'spTree');
}

function readOverride(root) {
  const override = kid(kid(root, P, 'clrMapOvr'), A, 'overrideClrMapping');
  return override ? readColorMap(override) : null;
}

/** The placeholders a master or layout defines: their sp elements. */
function placeholders(root) {
  const out = [];
  for (const sp of spTree(root) ? kids(spTree(root), P, 'sp') : []) {
    if (sp.getElementsByTagNameNS(P, 'ph')[0]) out.push(sp);
  }
  return out;
}

function placeholderOf(spOrPh) {
  const ph = spOrPh.localName === 'ph' ? spOrPh : spOrPh.getElementsByTagNameNS(P, 'ph')[0];
  if (!ph) return null;
  return { type: ph.getAttribute('type') ?? 'body', idx: ph.getAttribute('idx') };
}

function placeholderKind({ type }) {
  if (type === 'title' || type === 'ctrTitle') return 'title';
  if (['body', 'subTitle', 'obj'].includes(type)) return 'body';
  return 'other';
}

function findPlaceholder(list, ph) {
  const wanted = ph.localName === 'ph' ? placeholderOf(ph) : ph;
  if (!wanted) return null;
  if (wanted.idx !== null && wanted.idx !== undefined) {
    const byIdx = list.find((sp) => placeholderOf(sp)?.idx === wanted.idx);
    if (byIdx) return byIdx;
  }
  return list.find((sp) => placeholderOf(sp)?.type === wanted.type)
    ?? list.find((sp) => placeholderKind(placeholderOf(sp)) === placeholderKind(wanted) && placeholderKind(wanted) !== 'other')
    ?? null;
}

function readRPr(rPr) {
  if (!rPr) return {};
  const out = {};
  if (rPr.hasAttribute('sz')) out.sz = Number(rPr.getAttribute('sz')) / 100;
  if (rPr.hasAttribute('b')) out.b = ['1', 'true'].includes(rPr.getAttribute('b'));
  if (rPr.hasAttribute('i')) out.i = ['1', 'true'].includes(rPr.getAttribute('i'));
  if (rPr.hasAttribute('u')) {
    out.u = rPr.getAttribute('u') !== 'none';
    out.dbl = /^dbl/.test(rPr.getAttribute('u'));
  }
  if (rPr.hasAttribute('strike')) out.strike = rPr.getAttribute('strike') !== 'noStrike';
  if (rPr.hasAttribute('cap')) out.cap = rPr.getAttribute('cap');
  if (rPr.hasAttribute('baseline')) out.baseline = Number(rPr.getAttribute('baseline'));
  if (kid(rPr, A, 'ln') && kid(rPr, A, 'noFill')) out.outline = true;
  if (kid(kid(rPr, A, 'effectLst'), A, 'outerShdw')) out.shadow = true;
  const mark = kid(kid(rPr, A, 'highlight'), A, 'srgbClr')?.getAttribute('val');
  if (mark && /^[0-9a-f]{6}$/i.test(mark)) out.highlight = `#${mark.toLowerCase()}`;
  const fill = kid(rPr, A, 'solidFill');
  if (fill) out.fill = fill;
  const latin = kid(rPr, A, 'latin')?.getAttribute('typeface');
  if (latin) out.latin = latin;
  return out;
}

/** A paragraph level's properties through the chain of list styles, then the paragraph's own. */
function mergeLevels(chain, level, pPr) {
  const merged = { defRPr: {} };
  const apply = (props) => {
    if (!props) return;
    if (props.hasAttribute('algn')) merged.algn = props.getAttribute('algn');
    if (kid(props, A, 'buNone')) { merged.bullet = null; merged.list = null; }
    else if (kid(props, A, 'buChar')) { merged.bullet = kid(props, A, 'buChar').getAttribute('char') || '•'; merged.list = 'bullet'; }
    else if (kid(props, A, 'buAutoNum')) { merged.bullet = '•'; merged.list = 'number'; }
    const spacing = (name) => kid(kid(props, A, name), A, 'spcPts')?.getAttribute('val');
    if (spacing('spcBef')) merged.spaceBefore = Number(spacing('spcBef')) / 75;
    if (spacing('spcAft')) merged.spaceAfter = Number(spacing('spcAft')) / 75;
    const pct = kid(kid(props, A, 'lnSpc'), A, 'spcPct')?.getAttribute('val');
    if (pct) merged.lineHeight = Number(pct) / 120000;
    Object.assign(merged.defRPr, readRPr(kid(props, A, 'defRPr')));
  };
  for (const list of chain) apply(kid(list, A, `lvl${Math.min(level, 8) + 1}pPr`));
  apply(pPr);
  return merged;
}

function paragraphText(p) {
  return kids(p).map((child) => {
    if (child.namespaceURI !== A) return '';
    if (child.localName === 'br') return '\n';
    if (child.localName === 'r' || child.localName === 'fld') return kid(child, A, 't')?.textContent ?? '';
    return '';
  }).join('');
}

/** Neighbouring runs that look the same, joined. */
function mergeRuns(runs) {
  const key = (r) => {
    const { text, ...look } = r;
    return JSON.stringify(Object.entries(look).sort());
  };
  const out = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (last && !last.object && !run.object && key(last) === key(run)) last.text += run.text;
    else out.push({ ...run });
  }
  return out.length > 0 ? out : [{ text: '' }];
}

const rounded = (box) => ({
  x: Math.round(box.x), y: Math.round(box.y),
  w: Math.max(1, Math.round(box.w)), h: Math.max(1, Math.round(box.h)),
  rotation: Math.round((box.rotation ?? 0) * 100) / 100,
});
