/** OpenDocument presentations to and from Slides' document. */

import { hasCovered } from './pptx-write.js';
import { NS, kids, kid, attr, is, tag, xmlDocument, parseXml } from '../xml.js';
import { FOOTER_PLACES, FOOTER_TOP, FOOTER_HEIGHT } from './slide-footer.js';
import { odfChartDocument, readOdfChartDocument, CHART_MIMETYPE } from './chart-object.js';
import { odfFormulaXml, readMathElement, MATHML, FORMULA_MIMETYPE, formulaSettingsXml, formulaFormatIn } from './math-ml.js';
import { parseLength, formatLength } from '../units.js';
import { Losses } from '../losses.js';
import { naturalSize } from '../images.js';
import {
  odfDocuments, OdfStyles, MIMETYPES, ODF_VERSION, ROOT_NAMESPACES, odfPackage, odfText, internalHref,
  MEDIA_TYPES, extensionOf, fontKind, unquote, textLook, toBase64, fromBase64, KEPT_PICTURES,
} from './odf.js';
import { readOdfForms, writeOdfForms } from './odf-forms.js';
import { declareExternal } from './external.js';
import { readOdfDrawing, writeOdfDrawing, graphicProperties, lookFromProperties, imageLookFromProperties, namedFills, linkConnectors } from './draw-odf.js';
import { connectorPoints } from '../draw/render.js';
import { slidesLook, isDrawing, textBoxFill, textBoxLine } from './slide-look.js';
import { cleanMedia, MEDIA_TYPES as SOUND_TYPES, MEDIA_LIMIT } from '../draw/media.js';
import { themeElement, readThemeElement } from './odf-theme.js';
import { readImageMap } from '../draw/image-map.js';
import { cleanTheme } from '../color-themes.js';
import { cleanColours } from './colour.js';
import { fieldShown, slideName } from './slide-fields.js';
import { OBJECT } from '../editor/model.js';
import { versionFiles, readVersions } from './odf-versions.js';

/** LibreOffice's namespace for comments on a slide. */
const OFFICEOOO = 'http://openoffice.org/2009/office';
const PX_PER_MM = 96 / 25.4;
const ANIM = 'urn:oasis:names:tc:opendocument:xmlns:animation:1.0';
const SMIL = 'urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0';
const SCRIPT = 'urn:oasis:names:tc:opendocument:xmlns:script:1.0';
const DOM = 'http://www.w3.org/2001/xml-events';

/** Format › Interaction as LibreOffice writes it: presentation:action on a click, the slide or document in xlink:href. */
const ACTION_TO = { previous: 'previous-page', next: 'next-page', first: 'first-page', last: 'last-page', end: 'stop', slide: 'show', url: 'show' };

function actionXml(action, pageName) {
  const href = action.type === 'slide' ? (pageName(action.target) ? `#${pageName(action.target)}` : null) : action.type === 'url' ? action.target : null;
  if ((action.type === 'slide' || action.type === 'url') && !href) return null;
  return tag('office:event-listeners', {}, tag('presentation:event-listener', {
    'script:event-name': 'dom:click', 'presentation:action': ACTION_TO[action.type],
    ...(href ? { 'xlink:href': href, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onRequest' } : {}),
  }));
}

/** A click's action read back, a slide named by its page name until the slides are known; macros are never kept. */
function readAction(node, losses) {
  const listeners = kid(node, NS.office, 'event-listeners');
  if (!listeners) return null;
  for (const listener of kids(listeners)) {
    if (listener.localName !== 'event-listener') continue;
    if (listener.namespaceURI !== NS.presentation) { losses.add('Macros run by a click, left out: GRT runs no macros'); continue; }
    if (!/click$/.test(attr(listener, SCRIPT, 'event-name') ?? '')) continue;
    const type = { 'previous-page': 'previous', 'next-page': 'next', 'first-page': 'first', 'last-page': 'last', stop: 'end' }[attr(listener, NS.presentation, 'action')];
    if (type) return { type };
    if (attr(listener, NS.presentation, 'action') === 'show') {
      const href = (attr(listener, NS.xlink, 'href') ?? '').trim();
      if (href.startsWith('#')) return { type: 'slide', page: href.slice(1).slice(0, 200) };
      if (href) return { type: 'url', target: href.slice(0, 2000) };
    }
    if (attr(listener, NS.presentation, 'action')) losses.add('Actions on a click other than going to a slide or a document, left out');
  }
  return null;
}

const px = (text) => {
  const mm = parseLength(text);
  return mm === null ? null : mm * PX_PER_MM;
};
const cm = (pixels) => formatLength(pixels / PX_PER_MM, 'cm');

// Faces with the metrics of what Slides draws, present wherever LibreOffice is.
const FAMILIES = { sans: 'Liberation Sans', serif: 'Liberation Serif', mono: 'Liberation Mono' };

// Reading

/**
 * @param {import('../package.js').Package|string} source
 * @returns {{document: object, images: Map<string, Uint8Array>, losses: Losses}}
 */
export function readOdp(source) {
  const docs = odfDocuments(source);
  if (docs.mimetype && !docs.mimetype.startsWith(MIMETYPES.presentation)) {
    throw new Error('This OpenDocument file is not a presentation');
  }
  const body = kid(kid(docs.content.documentElement, NS.office, 'body'), NS.office, 'presentation');
  if (!body) throw new Error('This document has no presentation in it');
  return new OdpReader(source, docs, body).read();
}

/** Whether a transition filter belongs to an object's effect rather than to the page. */
function effectAround(filter) {
  for (let n = filter.parentNode; n?.getAttributeNS; n = n.parentNode) if (n.getAttributeNS(NS.presentation, 'preset-class') || n.getAttributeNS(NS.presentation, 'preset-id')) return true;
  return false;
}

class OdpReader {
  constructor(source, docs, body) {
    this.pkg = typeof source === 'string' ? null : source;
    this.body = body;
    const named = [docs.styles, docs.content].filter(Boolean);
    this.stylesDoc = docs.styles ?? null;
    this.contentDoc = docs.content;
    this.content = new OdfStyles(named, docs.content);
    this.masterScope = new OdfStyles(named, docs.styles ?? docs.content);
    this.losses = new Losses();
    if (this.pkg?.damage) this.losses.add('The file was damaged, and only what could still be read was opened');
    declareExternal(source, this.losses);
    this.images = new Map();
    this.imageNames = new Map();
    this.ids = 0;
    this.fills = namedFills(docs.styles?.documentElement ?? docs.content.documentElement);
  }

  id(prefix) {
    this.ids += 1;
    return `${prefix}${this.ids}`;
  }

  /** A slide's comments: their places and text; who wrote them and when are not kept. */
  comments(page) {
    const out = [];
    for (const note of kids(page, OFFICEOOO, 'annotation').slice(0, 500)) {
      if (kids(note).some((k) => k.localName === 'creator' || k.localName === 'date')) this.losses.add('Names and dates on comments, left out');
      const text = kids(note, NS.text, 'p').map((p) => p.textContent).join('\n').slice(0, 100_000);
      if (text.trim() === '') continue;
      out.push({ id: this.id('c'), x: Math.round(px(attr(note, NS.svg, 'x')) ?? 0), y: Math.round(px(attr(note, NS.svg, 'y')) ?? 0), text });
    }
    return out.length ? { comments: out } : {};
  }

  read() {
    const pages = kids(this.body, NS.draw, 'page');
    if (pages.length === 0) throw new Error('This presentation has no slides');
    const masters = new Map(this.masterScope.masters.map((m) => [attr(m, NS.style, 'name'), m]));
    const firstMaster = masters.get(attr(pages[0], NS.draw, 'master-page-name')) ?? this.masterScope.masters[0] ?? null;

    const layout = firstMaster ? this.masterScope.layouts.get(attr(firstMaster, NS.style, 'page-layout-name')) : null;
    const props = {};
    for (const attribute of kid(layout, NS.style, 'page-layout-properties')?.attributes ?? []) props[attribute.localName] = attribute.value;
    cleanColours(props);
    const canvas = {
      w: Math.round(px(props['page-width']) ?? 1067),
      h: Math.round(px(props['page-height']) ?? 600),
    };

    const modelMasters = [];
    const masterInfo = new Map();
    for (const [name, master] of masters) {
      const background = this.pageFill(this.masterScope, attr(master, NS.draw, 'style-name'));
      const elements = this.elements(master, this.masterScope, true);
      elements.forEach((element, i) => { element.z = i - elements.length - 1000; });
      let id = null;
      if (elements.length > 0) {
        id = this.id('m');
        modelMasters.push({ id, name: attr(master, NS.style, 'display-name') ?? name, elements });
      }
      masterInfo.set(name, { id, background });
    }
    const themeBackground = masterInfo.get(attr(firstMaster, NS.style, 'name'))?.background ?? '#ffffff';

    // The footers and dates the slides name.
    const footerDecls = new Map(kids(this.body, NS.presentation, 'footer-decl').map((d) => [attr(d, NS.presentation, 'name'), d.textContent]));
    const headerDecls = new Map(kids(this.body, NS.presentation, 'header-decl').map((d) => [attr(d, NS.presentation, 'name'), d.textContent]));
    const dateDecls = new Map(kids(this.body, NS.presentation, 'date-time-decl').map((d) => [attr(d, NS.presentation, 'name'),
      { auto: attr(d, NS.presentation, 'source') === 'current-date', text: d.textContent }]));

    const slides = pages.map((page, number) => {
      const info = masterInfo.get(attr(page, NS.draw, 'master-page-name')) ?? { id: null, background: null };
      const styleName = attr(page, NS.draw, 'style-name');
      const pageProps = this.content.resolve('drawing-page', styleName, 'page');
      const own = this.pageFill(this.content, styleName);
      const backgroundImage = pageProps.fill === 'bitmap' ? this.fillImage(pageProps['fill-image-name']) : null;
      const background = own ?? (info.background && info.background !== themeBackground ? info.background : null);
      // Form controls are read first, so each draw:control finds the control it places; Impress keeps a page's forms with the page.
      const forms = readOdfForms(page, '', { losses: this.losses, picture: (href) => this.controlPicture(href) });
      this.controls = forms.controls;
      const formsNode = kid(page, NS.office, 'forms');
      if (formsNode && !this.formOptions) {
        this.formOptions = { ...(attr(formsNode, NS.form, 'apply-design-mode') === 'true' ? { openInDesign: true } : {}), ...(attr(formsNode, NS.form, 'automatic-focus') === 'true' ? { autoFocus: true } : {}) };
      }
      const elements = this.elements(page, this.content, false);
      elements.forEach((element, i) => { element.z = i + 1; });
      this.controls = null;
      const pageForms = forms.forms.filter((f) => f.hidden?.length || elements.some((e) => e.kind === 'control' && (e.control.form || 'Form') === f.name)).map(({ source, ...f }) => f);
      const showsMaster = pageProps['background-objects-visible'] !== 'false';
      const footerText = pageProps['display-footer'] !== 'false' ? footerDecls.get(attr(page, NS.presentation, 'use-footer-name')) ?? '' : '';
      const date = pageProps['display-date-time'] !== 'false' ? dateDecls.get(attr(page, NS.presentation, 'use-date-time-name')) ?? null : null;
      const footer = footerText || date || pageProps['display-page-number'] === 'true' ? {
        text: footerText, number: pageProps['display-page-number'] === 'true',
        date: date ? (date.auto ? 'auto' : 'fixed') : null, dateText: date && !date.auto ? date.text : '',
      } : null;
      // LibreOffice names a slide pageN until it is renamed.
      const pageName = (attr(page, NS.draw, 'name') ?? '').trim();
      const named = pageName && !/^page\d+$/i.test(pageName) && pageName !== `Slide ${number + 1}` ? pageName.slice(0, 100) : null;
      return {
        id: this.id('s'),
        ...(named ? { name: named } : {}),
        master: info.id,
        ...(showsMaster ? {} : { hideMaster: true }),
        footer,
        background,
        ...(backgroundImage ? { backgroundImage } : {}),
        section: null,
        notes: this.notes(page),
        ...this.comments(page),
        transition: this.transition(page, pageProps),
        ...this.animations(page),
        elements,
        ...(pageProps.visibility === 'hidden' ? { hidden: true } : {}),
        ...(pageForms.length ? { forms: pageForms } : {}),
        // Rehearse Timings: a slide that changes by itself after its time.
        ...(pageProps['transition-type'] === 'automatic' && seconds(pageProps.duration) > 0 ? { duration: seconds(pageProps.duration) } : {}),
      };
    });

    // A click that goes to a slide names its page; the slide is found by that name now that all are read.
    const byName = new Map(pages.map((page, i) => [attr(page, NS.draw, 'name'), slides[i].id]));
    for (const element of slides.flatMap((slide) => slide.elements)) {
      if (element.action?.type !== 'slide') continue;
      const target = byName.get(element.action.page);
      if (target) element.action = { type: 'slide', target }; else delete element.action;
    }
    const { show, customShows } = readShowSettings(kid(this.body, NS.presentation, 'settings'), byName);
    // View › Master Notes and Master Handout: the marks the first notes page and the handout master show.
    const decls = { header: headerDecls, footer: footerDecls, date: dateDecls };
    const firstNotes = kid(pages[0], NS.presentation, 'notes');
    const notesMaster = firstNotes ? readPrintMaster(firstNotes, this.content.resolve('drawing-page', attr(firstNotes, NS.draw, 'style-name'), 'page'), decls) : null;
    const handoutNode = kid(kid((this.stylesDoc ?? this.contentDoc)?.documentElement, NS.office, 'master-styles'), NS.style, 'handout-master');
    const handout = handoutNode ? readPrintMaster(handoutNode, this.masterScope.resolve('drawing-page', attr(handoutNode, NS.draw, 'style-name'), 'page'), decls) ?? {} : null;
    const thumbnails = handoutNode ? kids(handoutNode, NS.draw, 'page-thumbnail').length : 0;
    if (handout && [1, 2, 3, 4, 6, 9].includes(thumbnails)) handout.perPage = thumbnails;
    const versions = readVersions(this.pkg, this.losses);
    const colorTheme = firstMaster ? readThemeElement(firstMaster) : null;
    const language = defaultLanguage((this.stylesDoc ?? this.contentDoc)?.documentElement);
    return {
      document: {
        version: 1, type: 'slides', canvas, theme: { background: themeBackground }, masters: modelMasters, slides,
        ...(versions.length ? { versions } : {}), ...(colorTheme ? { colorTheme } : {}), ...(language ? { language } : {}),
        ...(Object.keys(show).length ? { show } : {}), ...(customShows.length ? { customShows } : {}),
        ...(notesMaster ? { notesMaster } : {}), ...(handout && Object.keys(handout).length ? { handout } : {}),
        ...(Object.keys(this.formOptions ?? {}).length && slides.some((slide) => slide.elements.some((e) => e.kind === 'control')) ? { formOptions: this.formOptions } : {}),
      },
      images: this.images,
      losses: this.losses,
    };
  }

  /** The picture a draw:fill-image of office:styles names, as a resource. */
  fillImage(name) {
    const root = this.stylesDoc?.documentElement ?? null;
    const image = [...(root?.getElementsByTagNameNS(NS.draw, 'fill-image') ?? [])].find((n) => attr(n, NS.draw, 'name') === name);
    return image ? this.image(attr(image, NS.xlink, 'href')) : null;
  }

  pageFill(styles, name) {
    const props = styles.resolve('drawing-page', name, 'page');
    if (props.fill === 'solid' && props['fill-color']) return props['fill-color'].toLowerCase();
    if (props.fill === 'bitmap') return props['fill-color']?.toLowerCase() ?? null;
    if (['gradient', 'hatch'].includes(props.fill)) {
      this.losses.add('Picture and gradient backgrounds, shown as one colour');
      return props['fill-color']?.toLowerCase() ?? null;
    }
    return null;
  }

  notes(page) {
    const notes = kid(page, NS.presentation, 'notes');
    for (const frame of kids(notes, NS.draw, 'frame')) {
      if (attr(frame, NS.presentation, 'class') !== 'notes') continue;
      return paragraphsOf(kid(frame, NS.draw, 'text-box')).map(({ p }) => plainText(p)).join('\n').trim();
    }
    return '';
  }

  /** View › Animation: the page's main sequence, each effect on the shape it names, in the order it plays. */
  animations(page) {
    const sequence = [...page.getElementsByTagNameNS(ANIM, 'seq')].find((seq) => attr(seq, NS.presentation, 'node-type') === 'main-sequence');
    if (!sequence || !kids(sequence).length) return {};
    const list = readMainSequence(sequence, this.shapeIds ?? new Map(), this.losses);
    return list.length ? { animations: list } : {};
  }

  transition(page, pageProps) {
    const filter = [...page.getElementsByTagNameNS(ANIM, 'transitionFilter')].find((f) => !f.getAttributeNS(SMIL, 'targetElement') && !effectAround(f));
    const type = filter ? filter.getAttributeNS(SMIL, 'type') : pageProps.type ?? pageProps['transition-type'];
    if (!type || type === 'none' || type === 'manual' || type === 'automatic') return 'none';
    if (type === 'fade') return 'fade';
    if (/push|slide|wipe|barWipe|cover|uncover/i.test(type)) return 'slide';
    this.losses.add('Slide transitions other than fade and slide, shown as a slide');
    return 'slide';
  }

  // Shapes

  elements(container, styles, onMaster) {
    const out = [];
    for (const node of kids(container)) {
      const before = out.length;
      this.shape(node, styles, onMaster, out);
      // A shape's id, which the page's animations name it by.
      const id = attr(node, NS.draw, 'id') ?? node.getAttributeNS?.(XML_NS, 'id');
      if (id && out.length === before + 1) out[before].odfId ??= id;
    }
    this.shapeIds = new Map(out.filter((o) => o.odfId).map((o) => [o.odfId, o.id]));
    return linkConnectors(out);
  }

  /** What the drawing reader needs to know of this file: boxes, looks with their named fills, pictures. */
  drawingContext(styles) {
    return {
      box: (n) => boxOf(n),
      toPx: px,
      id: () => this.id('e'),
      losses: this.losses,
      picture: (href) => this.image(href),
      look: (n) => {
        const props = { ...this.graphic(n, styles).raw };
        if (props['fill-gradient-name']) props.gradient = this.fills.gradients[props['fill-gradient-name']];
        if (props['fill-hatch-name']) props.hatch = this.fills.hatches[props['fill-hatch-name']];
        return lookFromProperties(props, px);
      },
      child: (c) => {
        const inner = [];
        this.shape(c, styles, false, inner);
        return inner.length === 1 ? inner[0] : null;
      },
    };
  }

  shape(node, styles, onMaster, out) {
    const before = out.length;
    this.shapeOf(node, styles, onMaster, out);
    const action = out.length > before && node.namespaceURI === NS.draw ? readAction(node, this.losses) : null;
    if (action) for (const element of out.slice(before)) element.action = { ...action };
  }

  shapeOf(node, styles, onMaster, out) {
    if (node.namespaceURI !== NS.draw) return;
    const kind = node.localName;
    const placeholder = attr(node, NS.presentation, 'placeholder') === 'true';
    const presentationClass = attr(node, NS.presentation, 'class');
    if (placeholder) return;
    if (onMaster && presentationClass) return;
    if (kind === 'g') {
      // A group of drawings stays a group; one holding text boxes, tables or objects is opened up, as before.
      const plain = kids(node).every((c) => c.namespaceURI === NS.draw && c.localName !== 'frame' && !kid(c, NS.text, 'p'));
      const group = plain ? readOdfDrawing(node, this.drawingContext(styles)) : null;
      if (group) { out.push({ ...group, data: {} }); return; }
      for (const child of kids(node)) this.shape(child, styles, onMaster, out);
      return;
    }
    const look = this.graphic(node, styles);
    const glued = kind === 'connector' && (attr(node, NS.draw, 'start-shape') || attr(node, NS.draw, 'end-shape'));
    if (glued) {
      const connector = readOdfDrawing(node, this.drawingContext(styles));
      if (connector) out.push({ ...connector, data: {} });
      return;
    }
    if (kind === 'line' || kind === 'connector') {
      this.line(node, look, out);
      return;
    }
    const box = boxOf(node);
    if (!box) return;

    if (kind === 'control') {
      const control = this.controls?.get(attr(node, NS.draw, 'control') ?? '');
      if (control) out.push({ id: this.id('e'), kind: 'control', ...box, control, data: {} });
      else this.losses.add('Form controls GRT does not know, left out');
      return;
    }
    if (kind === 'frame') {
      this.frame(node, box, look, styles, out);
      return;
    }
    if (!['rect', 'ellipse', 'circle', 'polygon', 'polyline', 'path', 'custom-shape'].includes(kind)) {
      if (kind === 'caption' || kind === 'measure') this.losses.add('Callouts and dimension lines');
      return;
    }
    const drawn = readOdfDrawing(node, this.drawingContext(styles));
    if (drawn?.textPath) {
      // Fontwork: the shape's text runs along its outline, so it stays the shape's.
      const words = paragraphsOf(node).map(({ p }) => plainText(p)).join(' ').trim();
      out.push({ ...drawn, ...(words ? { pathText: words.slice(0, 2000) } : {}), data: {} });
      return;
    }
    if (!drawn) this.losses.add('Freeform shapes that could not be read, left out');
    else if (drawn.fillLook?.type !== 'none' || drawn.line?.style !== 'none') out.push({ ...drawn, data: {} });
    const text = this.text(node, styles, look);
    if (text) out.push({ id: this.id('e'), kind: 'text', ...box, ...text, data: {} });
  }

  /** Fill, outline and text anchoring, from the shape's graphic or presentation style. */
  graphic(node, styles) {
    const [family, name] = attr(node, NS.presentation, 'style-name')
      ? ['presentation', attr(node, NS.presentation, 'style-name')]
      : ['graphic', attr(node, NS.draw, 'style-name')];
    const props = styles.resolve(family, name, 'graphic');
    const fill = props.fill === 'none' || !props.fill ? 'none'
      : props.fill === 'solid' ? (props['fill-color'] ?? '#729fcf').toLowerCase()
        : (props.fill === 'bitmap' && this.losses.add('Picture fills, shown as one colour'), (props['fill-color'] ?? '#729fcf').toLowerCase());
    const stroke = props.stroke && props.stroke !== 'none'
      ? { color: (props['stroke-color'] ?? '#3465a4').toLowerCase(), width: Math.max(1, Math.round(px(props['stroke-width']) ?? 1)) }
      : null;
    return {
      family, name, fill, stroke, raw: props,
      valign: { middle: 'middle', bottom: 'bottom' }[props['textarea-vertical-align']] ?? 'top',
      markerStart: !!props['marker-start'], markerEnd: !!props['marker-end'],
      text: styles.resolve(family, name, 'text'),
      paragraph: styles.resolve(family, name, 'paragraph'),
    };
  }

  line(node, look, out) {
    const x1 = px(attr(node, NS.svg, 'x1')) ?? 0;
    const y1 = px(attr(node, NS.svg, 'y1')) ?? 0;
    const x2 = px(attr(node, NS.svg, 'x2')) ?? 0;
    const y2 = px(attr(node, NS.svg, 'y2')) ?? 0;
    if (attr(node, NS.draw, 'type') && attr(node, NS.draw, 'type') !== 'line') this.losses.add('Bent and curved connectors, shown straight');
    let [sx, sy, ex, ey] = [x1, y1, x2, y2];
    if (look.markerStart && !look.markerEnd) [sx, sy, ex, ey] = [x2, y2, x1, y1];
    if (look.markerStart && look.markerEnd) this.losses.add('Arrows at both ends of a line, shown at one end');
    out.push({
      id: this.id('e'), kind: 'line',
      x: Math.round(Math.min(sx, ex)), y: Math.round(Math.min(sy, ey)),
      w: Math.max(1, Math.round(Math.abs(ex - sx))), h: Math.max(1, Math.round(Math.abs(ey - sy))), rotation: 0,
      thickness: look.stroke?.width ?? 1, arrow: look.markerStart || look.markerEnd, fill: look.stroke?.color ?? '#000000',
      ...(ex < sx ? { flipH: true } : {}), ...(ey < sy ? { flipV: true } : {}), data: {},
    });
  }

  frame(node, box, look, styles, out) {
    const textBox = kid(node, NS.draw, 'text-box');
    if (textBox) {
      const text = this.text(textBox, styles, look);
      const role = attr(node, NS.presentation, 'class');
      // Outlines take body, body2, body3 and on, in the order they come.
      const bodies = out.filter((e) => /^body\d*$/.test(e.placeholder ?? '')).length;
      const placeholder = { title: 'title', subtitle: 'subtitle', outline: bodies ? `body${bodies + 1}` : 'body' }[role];
      // Text written down the box, its lines from right to left, as LibreOffice marks it.
      const vertical = /^tb/.test(look.raw?.['writing-mode'] ?? look.paragraph?.['writing-mode'] ?? '');
      const hyphenate = look.text?.hyphenate === 'true';
      if (text) out.push({ id: this.id('e'), kind: 'text', ...box, ...text, ...(placeholder ? { placeholder } : {}), ...(vertical ? { vertical: true } : {}), ...(hyphenate ? { hyphenate } : {}), ...this.boxLook(look.raw), data: {} });
      return;
    }
    const plugin = kid(node, NS.draw, 'plugin');
    if (plugin && !kid(node, NS.draw, 'image')) {
      const media = this.media(node, plugin, box);
      if (media) out.push(media);
      return;
    }
    const table = kid(node, NS.table, 'table');
    if (table) {
      this.table(table, box, styles, out);
      return;
    }
    // An object comes first: LibreOffice puts a picture of it beside it, for programs that cannot draw it.
    const object = kid(node, NS.draw, 'object');
    const embedded = object ? this.embedded(object) : null;
    if (embedded) {
      out.push({ id: this.id('e'), ...box, style: 'body', ...embedded });
      return;
    }
    const images = kids(node, NS.draw, 'image');
    if (images.length > 0) {
      const resource = images.map((image) => this.image(attr(image, NS.xlink, 'href'))).find(Boolean) ?? null;
      if (!resource) this.losses.add('Pictures in formats Slides cannot show, left as empty frames');
      const clip = styles.resolve(look.family, look.name, 'graphic').clip ?? '';
      const raw = styles.resolve(look.family, look.name, 'graphic');
      const size = naturalSize(this.images.get(resource));
      const cut = clip.match(/-?[\d.]+[a-z]*/g)?.map((v) => px(v) ?? 0) ?? [];
      let crop = null;
      // LibreOffice writes a clip of nothing on every picture.
      if (cut.length === 4 && cut.some((n) => Math.abs(n) > 0.01)) {
        if (size?.w > 0 && size.h > 0) crop = { t: cut[0] / size.h, r: cut[1] / size.w, b: cut[2] / size.h, l: cut[3] / size.w };
        else this.losses.add('Cropped pictures, shown whole');
      }
      const { adjust, flipH, flipV } = imageLookFromProperties(raw);
      const plainAdjust = !adjust || (adjust.mode === 'standard' && adjust.gamma === 1 && !adjust.brightness && !adjust.contrast && !adjust.red && !adjust.green && !adjust.blue && !adjust.transparency);
      const { line } = raw.stroke && raw.stroke !== 'none' ? lookFromProperties(raw, px) : {};
      const words = { name: attr(node, NS.draw, 'name'), title: kid(node, NS.svg, 'title')?.textContent, description: kid(node, NS.svg, 'desc')?.textContent };
      const own = { ...(flipH ? { flipH } : {}), ...(flipV ? { flipV } : {}), ...(crop ? { crop } : {}), ...(plainAdjust ? {} : { adjust }), ...(line && line.style !== 'none' ? { line } : {}), ...Object.fromEntries(Object.entries(words).filter(([, v]) => v)) };
      const imageMap = readImageMap(node, px);
      out.push({ id: this.id('e'), kind: 'image', ...box, resource, fit: 'cover', ...own, ...(imageMap.length ? { imageMap } : {}), data: {} });
      return;
    }
    if (kid(node, NS.draw, 'object') || kid(node, NS.draw, 'object-ole')) this.losses.add('Charts and embedded objects');
  }

  /** A text box's own area, outline and shadow, when its style gives it any. */
  boxLook(raw = {}) {
    const props = { ...raw };
    if (props['fill-gradient-name']) props.gradient = this.fills.gradients[props['fill-gradient-name']];
    if (props['fill-hatch-name']) props.hatch = this.fills.hatches[props['fill-hatch-name']];
    const look = lookFromProperties(props, px);
    return {
      ...(props.fill && props.fill !== 'none' ? { fillLook: look.fillLook } : {}),
      ...(props.stroke && props.stroke !== 'none' ? { line: look.line } : {}),
      ...(look.shadow ? { shadow: true } : {}),
    };
  }

  /** A sound or a film: its file kept as a resource, never played; a link to a file outside is kept and never followed. */
  media(node, plugin, box) {
    const href = attr(plugin, NS.xlink, 'href') ?? '';
    const mime = attr(plugin, NS.draw, 'mime-type') ?? SOUND_TYPES[extensionOf(href)] ?? null;
    if (!/^(audio|video)\//.test(mime ?? '')) { this.losses.add('Plug-ins other than sounds and films, left out'); return null; }
    const param = (name) => attr(kids(plugin, NS.draw, 'param').find((p) => attr(p, NS.draw, 'name') === name), NS.draw, 'value');
    const settings = { mime, name: href.split('/').pop(), loop: param('Loop') === 'true', mute: param('Mute') === 'true', volume: param('VolumeDB') };
    const element = { id: this.id('e'), kind: 'media', ...box, data: {} };
    const name = attr(node, NS.draw, 'name');
    if (name) element.name = name.slice(0, 200);
    const path = /^(\.\.\/|\/|[a-z][a-z0-9+.-]*:)/i.test(href) ? null : internalHref(href);
    if (!path) return { ...element, media: cleanMedia({ ...settings, link: href }) };
    const bytes = this.pkg?.bytes(path);
    if (!bytes || bytes.length > MEDIA_LIMIT) { this.losses.add('Sounds and films that could not be read, or larger than 50 MB, left out'); return null; }
    const base = path.split('/').pop().replace(/[^A-Za-z0-9._-]/g, '_');
    let resource = `resources/${base}`;
    for (let n = 2; this.images.has(resource); n += 1) resource = `resources/${base.replace(/(\.[^.]*)?$/, `-${n}$1`)}`;
    this.images.set(resource, bytes);
    const { resource: _none, ...media } = cleanMedia(settings);
    return { ...element, resource, media };
  }

  /** An embedded chart or formula: inline in a flat file, a folder of the package otherwise. */
  embedded(object) {
    const inline = kid(object, NS.office, 'document') ?? [...object.childNodes].find((n) => n.localName === 'math');
    let root = inline;
    let folder = null;
    if (!root) {
      const href = attr(object, NS.xlink, 'href');
      folder = href ? href.replace(/^\.\//, '').replace(/\/$/, '') : null;
      if (!folder || folder.includes('..') || !this.pkg) return null;
      const text = this.pkg.text(`${folder}/content.xml`);
      if (!text) return null;
      try {
        root = parseXml(text, `${folder}/content.xml`).documentElement;
      } catch {
        return null;
      }
    }
    if (root.localName === 'math' || root.getElementsByTagNameNS(MATHML, 'math').length) {
      const formula = readMathElement(root.localName === 'math' ? root : root.getElementsByTagNameNS(MATHML, 'math')[0]);
      const format = formula && folder ? formulaFormatIn(this.pkg, folder) : null;
      return formula ? { kind: 'formula', tex: formula.tex ?? '', ...(formula.mathml ? { mathml: formula.mathml } : {}), ...(format ? { format } : {}), data: {} } : null;
    }
    const chart = readOdfChartDocument(root);
    return chart ? { kind: 'chart', ...chart } : null;
  }

  /** An image control's picture, which the control keeps in itself. */
  controlPicture(href) {
    const path = internalHref(href);
    const type = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp' }[path ? extensionOf(path) : ''];
    const bytes = type && this.pkg ? this.pkg.bytes(path) : null;
    return bytes && bytes.length <= 8_000_000 ? `data:image/${type};base64,${toBase64(bytes)}` : null;
  }

  image(href) {
    const path = internalHref(href);
    if (!path || !this.pkg) return null;
    if (this.imageNames.has(path)) return this.imageNames.get(path);
    const bytes = this.pkg.bytes(path);
    if (!bytes || !KEPT_PICTURES.has(extensionOf(path))) return null;
    const base = path.split('/').pop().replace(/[^A-Za-z0-9._-]/g, '_');
    let name = `resources/${base}`;
    for (let n = 2; this.images.has(name); n += 1) name = `resources/${base.replace(/(\.[^.]*)?$/, `-${n}$1`)}`;
    this.images.set(name, bytes);
    this.imageNames.set(path, name);
    return name;
  }

  table(table, box, styles, out) {
    const rows = [...table.getElementsByTagNameNS(NS.table, 'table-row')].slice(0, 1000);
    let cols = 0;
    let size = null;
    const merges = [];
    // Column widths and row heights as their lengths; only their shares of the table are kept.
    const widths = [];
    for (const column of kids(table, NS.table, 'table-column')) {
      const width = parseLength(styles.resolve('table-column', attr(column, NS.table, 'style-name'), 'column')['column-width']);
      const repeat = Math.min(Number(attr(column, NS.table, 'number-columns-repeated') ?? 1) || 1, 64);
      for (let i = 0; i < repeat && widths.length < 64; i += 1) widths.push(width);
    }
    const heights = rows.map((row) => {
      const props = styles.resolve('table-row', attr(row, NS.table, 'style-name'), 'row');
      return parseLength(props['row-height'] ?? props['min-row-height']);
    });
    const cells = rows.map((row, r) => kids(row).filter((c) => is(c, NS.table, 'table-cell') || is(c, NS.table, 'covered-table-cell')).slice(0, 64).map((cell, c) => {
      if (cell.localName === 'covered-table-cell') return '';
      const across = Math.min(Number(attr(cell, NS.table, 'number-columns-spanned') ?? 1) || 1, 64);
      const down = Math.min(Number(attr(cell, NS.table, 'number-rows-spanned') ?? 1) || 1, 1000);
      if (across > 1 || down > 1) merges.push({ top: r, left: c, bottom: r + down - 1, right: c + across - 1 });
      const paragraphs = paragraphsOf(cell);
      if (size === null) {
        const span = paragraphs[0]?.p.getElementsByTagNameNS(NS.text, 'span')[0];
        const props = span ? styles.resolve('text', attr(span, NS.text, 'style-name'), 'text') : {};
        size = fontSize(props['font-size']);
      }
      return paragraphs.map(({ p }) => plainText(p)).join('\n');
    }));
    for (const row of cells) cols = Math.max(cols, row.length);
    if (rows.length > 30 || cols > 12) this.losses.add('Tables larger than 30 rows or 12 columns, cut to that size');
    const rowCount = Math.min(Math.max(rows.length, 1), 30);
    const colCount = Math.min(Math.max(cols, 1), 12);
    const fits = (list, count) => (list.length >= count && list.slice(0, count).every((v) => v > 0) ? list.slice(0, count) : null);
    const colW = fits(widths, colCount);
    const rowH = fits(heights, rowCount);
    out.push({
      id: this.id('e'), kind: 'table', ...box, style: 'body',
      rows: rowCount, cols: colCount,
      header: attr(table, NS.table, 'use-first-row-styles') === 'true',
      cells: cells.slice(0, 30).map((row) => Array.from({ length: colCount }, (_, c) => row[c] ?? '')),
      ...(colW ? { colW } : {}), ...(rowH ? { rowH } : {}),
      ...(merges.length ? { merges: merges.filter((m) => m.top < rowCount && m.left < colCount).map((m) => ({ ...m, bottom: Math.min(m.bottom, rowCount - 1), right: Math.min(m.right, colCount - 1) })) } : {}),
      size: Math.round(size ?? 24), data: {},
    });
  }

  /** The text in a shape or text box as a Slides text element's fields; null when there is none. */
  text(holder, styles, look) {
    const paragraphs = paragraphsOf(holder);
    if (!paragraphs.some(({ p }) => plainText(p).trim() !== '')) return null;
    const runs = [];
    const sizes = [];
    const paras = [];
    let elementColor = null;
    let align = null;
    let family = null;
    let spacing = null;
    paragraphs.forEach(({ p, bullet, level, listStyle }, index) => {
      if (index > 0) runs.push({ text: '\n' });
      let started = false;
      const pStyle = attr(p, NS.text, 'style-name');
      const paragraphProps = { ...look.paragraph, ...styles.resolve('paragraph', pStyle, 'paragraph') };
      align ??= paragraphProps['text-align'] ?? 'start';
      spacing ??= paragraphProps;
      const pText = { ...look.text, ...styles.resolve('paragraph', pStyle, 'text') };
      paras.push(bullet ? { level, list: numbersLevel([holder.ownerDocument, this.stylesDoc], listStyle, level) ? 'number' : 'bullet' } : { level: indented(paragraphProps) });
      const visit = (node, inherited) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) {
            // Whitespace in ODF text collapses to one space, and none at a paragraph's start.
            const collapsed = child.nodeValue.replace(/[\t\n\r ]+/g, ' ');
            push(started ? collapsed : collapsed.replace(/^ /, ''), inherited);
          } else if (child.nodeType === 1 && child.namespaceURI === NS.text) {
            if (child.localName === 'span' || child.localName === 'a') {
              const href = child.localName === 'a' ? child.getAttributeNS(NS.xlink, 'href') : null;
              visit(child, { ...inherited, ...styles.resolve('text', attr(child, NS.text, 'style-name'), 'text'), ...(href ? { linkTarget: href.slice(0, 2048) } : {}) });
            } else if (FIELD_ELEMENTS[child.localName]) pushField(readField(child), inherited);
            else if (child.localName === 's') push(' '.repeat(Number(attr(child, NS.text, 'c') ?? 1)), inherited);
            else if (child.localName === 'tab') push('\t', inherited);
            else if (child.localName === 'line-break') push('\n', inherited);
            else if (!['note', 'bookmark', 'bookmark-start', 'bookmark-end', 'soft-page-break'].includes(child.localName)) {
              push(child.textContent, inherited);
            }
          } else if (child.nodeType === 1 && child.namespaceURI === NS.loext && child.localName === 'page-name') pushField({ type: 'field', field: 'slide-name' }, inherited);
        }
      };
      const pushField = (object, props) => push(OBJECT, props, object);
      const push = (value, props, object = null) => {
        if (value === '') return;
        started = true;
        const color = props['use-window-font-color'] === 'true' ? '#000000' : props.color?.toLowerCase() ?? null;
        elementColor ??= color ?? '#000000';
        const size = fontSize(props['font-size']);
        if (size) sizes.push(size);
        family ??= unquote(props['font-family'] ?? props['font-name'] ?? '') || null;
        const marks = textLook(props);
        runs.push({
          text: value,
          ...(object ? { object } : {}),
          ...Object.fromEntries(['bold', 'italic', 'underline', 'strike', 'sup', 'sub', 'double', 'overline', 'shadow', 'outline', 'smallcaps']
            .filter((m) => marks[m] && !(m === 'underline' && marks.double)).map((m) => [m, true])),
          ...(marks.highlight ? { highlight: marks.highlight } : {}),
          ...(color && color !== elementColor ? { color } : {}),
          ...(size ? { size: Math.round(size) } : {}),
          ...(props.linkTarget ? { link: props.linkTarget } : {}),
        });
      };
      visit(p, pText);
    });
    // The box takes the size most of its text has; runs of another size keep their own.
    const counts = new Map();
    for (const s of sizes.map((x) => Math.round(x))) counts.set(s, (counts.get(s) ?? 0) + 1);
    const boxSize = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 24;
    for (const run of runs) if (run.size === boxSize) delete run.size;
    const face = family ? (styles.font(family)?.family ?? family) : null;
    const percent = /^(\d+(?:\.\d+)?)%$/.exec(spacing?.['line-height'] ?? '');
    const above = px(spacing?.['margin-top']);
    const below = px(spacing?.['margin-bottom']);
    return {
      style: 'body',
      content: mergeRuns(runs),
      ...(paras.some((x) => x.list || x.level) ? { paras } : {}),
      ...(percent && Math.abs(Number(percent[1]) / 120 - 0.9) > 0.01 ? { lineHeight: Math.round((Number(percent[1]) / 120) * 100) / 100 } : {}),
      ...(above ? { spaceBefore: Math.round(above) } : {}),
      ...(below ? { spaceAfter: Math.round(below) } : {}),
      size: boxSize,
      align: { center: 'center', end: 'right', right: 'right' }[align] ?? 'left',
      ...(look.valign !== 'top' ? { valign: look.valign } : {}),
      ...(elementColor ? { color: elementColor } : {}),
      ...(face ? { font: fontKind(face) } : {}),
    };
  }
}

/** A text size in pixels from an ODF length; percentages are left to the style above. */
function fontSize(text) {
  if (!text || String(text).endsWith('%')) return null;
  const value = px(text);
  return value ? Math.round(value * 100) / 100 : null;
}

/** The level nearest to where a paragraph without a list begins, 36 pixels each. */
function indented(props) {
  const start = (px(props['margin-left']) ?? 0) + Math.min(0, px(props['text-indent']) ?? 0);
  return Math.min(8, Math.max(0, Math.round(start / 36))) || 0;
}

/** The paragraphs of a text holder, list items flattened and marked as bulleted. */
function paragraphsOf(holder, level = -1, listStyle = null) {
  const out = [];
  for (const child of kids(holder)) {
    if (is(child, NS.text, 'p') || is(child, NS.text, 'h')) out.push({ p: child, bullet: level >= 0, level: Math.max(level, 0), listStyle });
    else if (is(child, NS.text, 'list')) {
      const style = attr(child, NS.text, 'style-name') ?? listStyle;
      for (const item of kids(child, NS.text)) {
        if (item.localName === 'list-item') out.push(...paragraphsOf(item, level + 1, style));
        // A list header is an entry without its bullet, as LibreOffice writes PowerPoint's text boxes.
        else if (item.localName === 'list-header') out.push(...paragraphsOf(item, level + 1, style).map((p) => ({ ...p, bullet: false, level: 0 })));
      }
    }
  }
  return out;
}

/** Whether a list style numbers a level, looked for in the file's automatic and named styles. */
function numbersLevel(docs, name, level) {
  if (!name) return false;
  for (const doc of docs) {
    for (const style of doc?.getElementsByTagNameNS(NS.text, 'list-style') ?? []) {
      if (attr(style, NS.style, 'name') !== name) continue;
      for (const child of kids(style)) {
        if (Number(attr(child, NS.text, 'level')) === level + 1) return child.localName === 'list-level-style-number';
      }
    }
  }
  return false;
}

function plainText(p) {
  let out = '';
  for (const child of p.childNodes) {
    if (child.nodeType === 3) out += child.nodeValue.replace(/[\t\n\r ]+/g, ' ');
    else if (is(child, NS.text, 's')) out += ' '.repeat(Number(attr(child, NS.text, 'c') ?? 1));
    else if (is(child, NS.text, 'line-break')) out += '\n';
    else if (is(child, NS.text, 'tab')) out += '\t';
    else if (child.nodeType === 1 && !is(child, NS.text, 'note')) out += plainText(child);
  }
  return out;
}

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

/** The text fields of ODF that Slides keeps, by element name. */
const FIELD_ELEMENTS = { date: 'date', time: 'time', 'page-number': 'page', 'page-count': 'pages', 'page-name': 'slide-name', 'file-name': 'filename' };

/** A field element as a Slides field: a fixed date or time keeps its moment, to the second. */
function readField(node) {
  const field = FIELD_ELEMENTS[node.localName];
  const object = { type: 'field', field };
  if ((field === 'date' || field === 'time') && attr(node, NS.text, 'fixed') === 'true') {
    const value = attr(node, NS.text, `${field}-value`) ?? '';
    const date = /^(\d{4}-\d{2}-\d{2})/.exec(value)?.[1] ?? '2000-01-01';
    const clock = /(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value) ?? /^PT(\d{1,2})H(\d{1,2})M(\d{1,2})/.exec(value);
    const pad = (n) => String(Number(n ?? 0)).padStart(2, '0');
    object.fixed = clock ? `${date}T${pad(clock[1])}:${pad(clock[2])}:${pad(clock[3])}` : `${date}T00:00:00`;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(object.fixed)) delete object.fixed;
  }
  return object;
}

/** A field as ODF writes it, with the value it shows on its slide. */
function fieldXml(object, at) {
  const shown = fieldShown(object, at);
  switch (object.field) {
    case 'date': return object.fixed
      ? tag('text:date', { 'text:fixed': 'true', 'text:date-value': object.fixed.slice(0, 10) }, shown)
      : tag('text:date', { 'text:fixed': 'false' }, shown);
    case 'time': return object.fixed
      ? tag('text:time', { 'text:fixed': 'true', 'text:time-value': object.fixed }, shown)
      : tag('text:time', { 'text:fixed': 'false' }, shown);
    case 'page': return tag('text:page-number', {}, shown);
    case 'pages': return tag('text:page-count', {}, shown);
    // LibreOffice's own element for the slide's name, which it reads and writes.
    case 'slide-name': return tag('loext:page-name', {}, shown);
    case 'filename': return tag('text:file-name', { 'text:display': 'name-and-extension' }, shown);
    default: return odfText(shown);
  }
}

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const round3 = (n) => Math.round(n * 1000) / 1000;

/** Whether the notes or handout master has had its marks chosen. */
const markedMaster = (m) => Boolean(m) && ['header', 'footer', 'date', 'number'].some((key) => m[key] !== undefined);

const displayFlags = (m) => ({
  'presentation:display-header': m?.header ? 'true' : 'false',
  'presentation:display-footer': m?.footer ? 'true' : 'false',
  'presentation:display-page-number': m?.number ? 'true' : 'false',
  'presentation:display-date-time': m?.date ? 'true' : 'false',
});

const useNames = (m, declare) => ({
  'presentation:use-header-name': m.header ? declare('header', m.header) : null,
  'presentation:use-footer-name': m.footer ? declare('footer', m.footer) : null,
  'presentation:use-date-time-name': m.date ? declare('date', m.dateText ?? '', m.date === 'auto' ? 'current-date' : 'fixed') : null,
});

/** What a notes page or the handout master shows, from its display flags and the declarations it names; null when it says nothing. */
function readPrintMaster(node, props, decls) {
  if (!['display-header', 'display-footer', 'display-page-number', 'display-date-time'].some((key) => props[key] !== undefined)) return null;
  const header = props['display-header'] === 'true' ? decls.header.get(attr(node, NS.presentation, 'use-header-name')) ?? '' : '';
  const footer = props['display-footer'] === 'true' ? decls.footer.get(attr(node, NS.presentation, 'use-footer-name')) ?? '' : '';
  const date = props['display-date-time'] === 'true' ? decls.date.get(attr(node, NS.presentation, 'use-date-time-name')) ?? null : null;
  return {
    ...(header.trim() ? { header: header.slice(0, 500) } : {}),
    ...(footer.trim() ? { footer: footer.slice(0, 500) } : {}),
    ...(date ? (date.auto ? { date: 'auto' } : { date: 'fixed', dateText: String(date.text ?? '').slice(0, 500) }) : {}),
    number: props['display-page-number'] === 'true',
  };
}

/** Where the slides of a handout page go on A4, in centimetres, between its header and footer. */
function handoutPlaces(perPage, ratio) {
  const [cols, rows] = { 1: [1, 1], 2: [1, 2], 3: [1, 3], 4: [2, 2], 6: [2, 3], 9: [3, 3] }[perPage] ?? [2, 3];
  const cellW = 19 / cols;
  const cellH = 25.2 / rows;
  const w = Math.min(cellW - 1, (cellH - 1) * ratio);
  const h = w / ratio;
  const out = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) out.push({ x: round3(1 + c * cellW + (cellW - w) / 2), y: round3(2.25 + r * cellH + (cellH - h) / 2), w: round3(w), h: round3(h) });
  }
  return out;
}

/** The sides an effect comes from or goes to, by LibreOffice's sub-types. */
const FLY = {
  'from-bottom': { x: 'x', y: '1+height/2' }, 'from-top': { x: 'x', y: '0-height/2' },
  'from-left': { x: '0-width/2', y: 'y' }, 'from-right': { x: '1+width/2', y: 'y' },
};
const WIPE = {
  'from-bottom': { 'smil:subtype': 'topToBottom', 'smil:direction': 'reverse' }, 'from-top': { 'smil:subtype': 'topToBottom' },
  'from-left': { 'smil:subtype': 'leftToRight' }, 'from-right': { 'smil:subtype': 'leftToRight', 'smil:direction': 'reverse' },
};

/** GRT's effects by the preset of Impress that plays each, and the nodes that make it, as LibreOffice's own effects file has them. */
const ANIMATION_PRESETS = {
  'entrance:appear': { id: 'ooo-entrance-appear', nodes: () => [] },
  'entrance:fade': { id: 'ooo-entrance-fade-in', nodes: (d) => [['anim:transitionFilter', { 'smil:dur': d, 'smil:type': 'fade', 'smil:subtype': 'crossfade' }]] },
  'entrance:fly-in': { id: 'ooo-entrance-fly-in', sub: (dir) => dir, nodes: (d, dir) => [
    ['anim:animate', { 'smil:dur': d, 'smil:fill': 'hold', 'smil:attributeName': 'x', 'smil:values': `${FLY[dir].x};x`, 'smil:keyTimes': '0;1', 'presentation:additive': 'base' }],
    ['anim:animate', { 'smil:dur': d, 'smil:fill': 'hold', 'smil:attributeName': 'y', 'smil:values': `${FLY[dir].y};y`, 'smil:keyTimes': '0;1', 'presentation:additive': 'base' }]] },
  'entrance:wipe': { id: 'ooo-entrance-wipe', sub: (dir) => dir, nodes: (d, dir) => [['anim:transitionFilter', { 'smil:dur': d, 'smil:type': 'barWipe', ...WIPE[dir] }]] },
  'entrance:zoom': { id: 'ooo-entrance-zoom', sub: () => 'in', nodes: (d) => [
    ['anim:animate', { 'smil:dur': d, 'smil:fill': 'hold', 'smil:attributeName': 'width', 'smil:values': '0;width', 'smil:keyTimes': '0;1', 'presentation:additive': 'base' }],
    ['anim:animate', { 'smil:dur': d, 'smil:fill': 'hold', 'smil:attributeName': 'height', 'smil:values': '0;height', 'smil:keyTimes': '0;1', 'presentation:additive': 'base' }]] },
  'emphasis:transparency': { id: 'ooo-emphasis-transparency', nodes: (d) => [['anim:set', { 'smil:dur': d, 'smil:attributeName': 'opacity', 'smil:to': '0.5' }]] },
  'emphasis:spin': { id: 'ooo-emphasis-spin', nodes: (d) => [['anim:animateTransform', { 'smil:dur': d, 'smil:fill': 'hold', 'smil:by': '360', 'svg:type': 'rotate' }]] },
  'emphasis:grow': { id: 'ooo-emphasis-grow-and-shrink', nodes: (d) => [['anim:animateTransform', { 'smil:dur': d, 'smil:fill': 'hold', 'smil:by': '1.5,1.5', 'svg:type': 'scale' }]] },
  'emphasis:blink': { id: 'ooo-emphasis-blink', nodes: (d) => [['anim:animate', { 'smil:dur': d, 'smil:fill': 'hold', 'smil:attributeName': 'visibility', 'smil:values': 'hidden;visible', 'smil:keyTimes': '0;0.5', 'smil:calcMode': 'discrete' }]] },
  'exit:disappear': { id: 'ooo-exit-disappear', nodes: () => [] },
  'exit:fade': { id: 'ooo-exit-fade-out', nodes: (d) => [['anim:transitionFilter', { 'smil:dur': d, 'smil:type': 'fade', 'smil:subtype': 'crossfade', 'smil:mode': 'out' }]] },
  'exit:fly-out': { id: 'ooo-exit-fly-out', sub: (dir) => dir.replace('from-', 'to-'), nodes: (d, dir) => [
    ['anim:animate', { 'smil:dur': d, 'smil:attributeName': 'x', 'smil:values': `x;${FLY[dir].x}`, 'smil:keyTimes': '0;1', 'presentation:additive': 'base' }],
    ['anim:animate', { 'smil:dur': d, 'smil:attributeName': 'y', 'smil:values': `y;${FLY[dir].y}`, 'smil:keyTimes': '0;1', 'presentation:additive': 'base' }]] },
  'exit:wipe': { id: 'ooo-exit-wipe', sub: (dir) => dir, nodes: (d, dir) => [['anim:transitionFilter', { 'smil:dur': d, 'smil:type': 'barWipe', ...WIPE[dir], 'smil:mode': 'out' }]] },
  'exit:zoom': { id: 'ooo-exit-zoom', sub: () => 'out', nodes: (d) => [
    ['anim:animate', { 'smil:dur': d, 'smil:attributeName': 'width', 'smil:values': 'width;0', 'smil:keyTimes': '0;1', 'presentation:additive': 'base' }],
    ['anim:animate', { 'smil:dur': d, 'smil:attributeName': 'height', 'smil:values': 'height;0', 'smil:keyTimes': '0;1', 'presentation:additive': 'base' }]] },
};

/** One effect: shown first when it brings its shape in, hidden at its end when it takes it away. */
function effectXml(a, target) {
  const preset = ANIMATION_PRESETS[`${a.type}:${a.effect}`];
  const dir = a.direction ?? 'from-bottom';
  const duration = `${round3(a.duration)}s`;
  const on = (name, attrs) => tag(name, { ...attrs, 'smil:targetElement': target });
  const show = (to, begin) => on('anim:set', { 'smil:begin': begin, 'smil:dur': '0.001s', 'smil:fill': 'hold', 'smil:attributeName': 'visibility', 'smil:to': to });
  return tag('anim:par', {
    'smil:begin': `${round3(a.delay)}s`, 'smil:fill': 'hold', 'smil:repeatCount': a.repeat > 1 ? String(a.repeat) : null,
    'presentation:node-type': { click: 'on-click', with: 'with-previous', after: 'after-previous' }[a.start] ?? 'on-click',
    'presentation:preset-class': a.type, 'presentation:preset-id': preset.id, 'presentation:preset-sub-type': preset.sub ? preset.sub(dir) : null,
  },
  a.type === 'entrance' ? show('visible', '0s') : null,
  preset.nodes(duration, dir).map(([name, attrs]) => on(name, attrs)),
  a.type === 'exit' ? show('hidden', `${round3(Math.max(0, a.duration - 0.001))}s`) : null);
}

/** GRT's effect for a preset of Impress; one it does not have is played as the plainest of its class. */
const PRESET_EFFECTS = Object.fromEntries(Object.entries(ANIMATION_PRESETS).map(([key, p]) => [p.id, key]));

/** Seconds from a SMIL clock value such as 0.5s, 2 or 0:00:01.5; null when it is not one. */
function smilSeconds(text) {
  const m = /^(?:(\d+):)?(?:(\d+):)?(\d+(?:\.\d+)?)(s|ms)?$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const value = m[4] === 'ms' ? Number(m[3]) / 1000 : Number(m[3]);
  return Math.min(3600, (m[2] !== undefined ? Number(m[1]) * 3600 + Number(m[2]) * 60 : Number(m[1] ?? 0) * 60) + value);
}

/** The main sequence's effects, read in the order they play; what GRT cannot play is said once. */
function readMainSequence(sequence, shapeIds, losses) {
  const out = [];
  let budget = 5000;
  for (const click of kids(sequence, ANIM, 'par').slice(0, 500)) {
    for (const group of kids(click, ANIM, 'par').slice(0, 500)) {
      for (const node of kids(group).slice(0, 500)) {
        if ((budget -= 1) < 0) return out;
        const presetClass = attr(node, NS.presentation, 'preset-class');
        if (!['entrance', 'emphasis', 'exit'].includes(presetClass)) {
          if (presetClass) losses.add('Motion paths and other animations Slides does not play');
          continue;
        }
        const targetNode = [...node.getElementsByTagNameNS(ANIM, '*')].find((n) => n.hasAttributeNS(SMIL, 'targetElement'));
        const element = shapeIds.get(targetNode?.getAttributeNS(SMIL, 'targetElement'));
        if (!element) {
          losses.add('Animations of parts of objects, such as single paragraphs');
          continue;
        }
        let key = PRESET_EFFECTS[attr(node, NS.presentation, 'preset-id')];
        if (!key || !key.startsWith(`${presetClass}:`)) {
          losses.add('Animation effects Slides does not have, played as the plainest of their kind');
          if (presetClass === 'emphasis') continue;
          key = presetClass === 'entrance' ? 'entrance:appear' : 'exit:disappear';
        }
        const [type, effect] = key.split(':');
        const timed = [...node.getElementsByTagNameNS(ANIM, '*')].map((n) => smilSeconds(n.getAttributeNS(SMIL, 'dur'))).filter((d) => d !== null && d > 0.01);
        // A corner is taken as the top or bottom it starts from.
        const sub = String(attr(node, NS.presentation, 'preset-sub-type') ?? '').replace(/^to-/, 'from-').replace(/^(from-(?:top|bottom))-(?:left|right)$/, '$1');
        const repeat = Number(attr(node, SMIL, 'repeatCount'));
        out.push({
          element, type, effect,
          start: { 'with-previous': 'with', 'after-previous': 'after' }[attr(node, NS.presentation, 'node-type')] ?? 'click',
          duration: timed.length ? Math.max(...timed) : effect === 'appear' || effect === 'disappear' ? 0 : 0.5,
          delay: smilSeconds(attr(node, SMIL, 'begin')) ?? 0,
          ...(['fly-in', 'fly-out', 'wipe'].includes(effect) && FLY[sub] ? { direction: sub } : {}),
          ...(repeat > 1 ? { repeat: Math.min(100, Math.round(repeat)) } : {}),
        });
      }
    }
  }
  return out;
}

/** A length of time as ODF writes it, PT00H00M05S, with tenths of a second when there are any. */
export function isoDuration(value) {
  const total = Math.max(0, Math.round(Number(value) * 10) / 10);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = Math.round((total % 60) * 10) / 10;
  const pad = (n) => String(n).padStart(2, '0');
  return `PT${pad(h)}H${pad(m)}M${Number.isInteger(sec) ? pad(sec) : sec.toFixed(1).padStart(4, '0')}S`;
}

/** Seconds from an ODF length of time such as PT00H00M05S or PT5.5S; 0 when it is not one. */
export function seconds(text) {
  const m = /^P(?:\d+D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(String(text ?? '').trim());
  if (!m) return 0;
  const total = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return Number.isFinite(total) ? Math.min(86400, Math.round(total * 10) / 10) : 0;
}

/** Slide Show Settings and the custom slide shows, as Impress keeps them at the end of the presentation. */
function showSettingsXml(doc, pageNames) {
  const s = doc.show ?? {};
  const shows = (doc.customShows ?? []).filter((x) => x?.name);
  const attrs = {
    'presentation:start-page': s.range === 'from' && pageNames.has(s.from) ? pageNames.get(s.from) : null,
    'presentation:show': s.range === 'custom' && shows.some((x) => x.name === s.custom) ? s.custom : null,
    'presentation:full-screen': s.mode === 'window' ? 'false' : null,
    'presentation:endless': s.mode === 'loop' ? 'true' : null,
    'presentation:pause': s.mode === 'loop' ? isoDuration(s.pause ?? 0) : null,
    'presentation:show-logo': s.mode === 'loop' && s.logo ? 'true' : null,
    'presentation:force-manual': s.manual ? 'true' : null,
    'presentation:mouse-visible': s.pointer === false ? 'false' : null,
    'presentation:mouse-as-pen': s.pen ? 'true' : null,
    'presentation:start-with-navigator': s.navigator ? 'true' : null,
    'presentation:animations': s.animations === false ? 'disabled' : null,
    'presentation:transition-on-click': s.clickChanges === false ? 'disabled' : null,
    'presentation:stay-on-top': s.onTop ? 'true' : null,
  };
  if (!shows.length && Object.values(attrs).every((v) => v === null)) return null;
  return tag('presentation:settings', attrs, shows.map((x) => tag('presentation:show', {
    'presentation:name': x.name, 'presentation:pages': x.slides.map((id) => pageNames.get(id)).filter(Boolean).join(','),
  })));
}

/** What presentation:settings says, the pages it names found by their names. */
function readShowSettings(node, byName) {
  if (!node) return { show: {}, customShows: [] };
  const a = (name) => attr(node, NS.presentation, name);
  const customShows = kids(node, NS.presentation, 'show').slice(0, 100).map((x) => ({
    name: (attr(x, NS.presentation, 'name') ?? '').slice(0, 100),
    slides: (attr(x, NS.presentation, 'pages') ?? '').split(',').slice(0, 5000).map((n) => byName.get(n.trim())).filter(Boolean),
  })).filter((x) => x.name);
  const custom = a('show');
  const from = byName.get(a('start-page') ?? '');
  const show = {
    ...(custom && customShows.some((x) => x.name === custom) ? { range: 'custom', custom } : from ? { range: 'from', from } : {}),
    ...(a('endless') === 'true' ? { mode: 'loop', pause: Math.round(seconds(a('pause'))), ...(a('show-logo') === 'true' ? { logo: true } : {}) } : a('full-screen') === 'false' ? { mode: 'window' } : {}),
    ...(a('force-manual') === 'true' ? { manual: true } : {}),
    ...(a('mouse-visible') === 'false' ? { pointer: false } : {}),
    ...(a('mouse-as-pen') === 'true' ? { pen: true } : {}),
    ...(a('start-with-navigator') === 'true' ? { navigator: true } : {}),
    ...(a('animations') === 'disabled' ? { animations: false } : {}),
    ...(a('transition-on-click') === 'disabled' ? { clickChanges: false } : {}),
    ...(a('stay-on-top') === 'true' ? { onTop: true } : {}),
  };
  return { show, customShows };
}

/** Tools, Language, For All Text: the language of the drawings' default style, as `it-IT`. */
function defaultLanguage(root) {
  for (const style of kids(kid(root, NS.office, 'styles'), NS.style, 'default-style')) {
    if (attr(style, NS.style, 'family') !== 'graphic') continue;
    const text = kid(style, NS.style, 'text-properties');
    const lang = attr(text, NS.fo, 'language');
    if (!lang || !/^[a-z]{2,3}$/i.test(lang)) continue;
    const country = attr(text, NS.fo, 'country');
    return lang === 'zxx' ? 'zxx' : /^[A-Z]{2}$/i.test(country ?? '') ? `${lang.toLowerCase()}-${country.toUpperCase()}` : lang.toLowerCase();
  }
  return null;
}

/** A shape's box, with its rotation undone from draw:transform when it has one. */
function boxOf(node) {
  const w = px(attr(node, NS.svg, 'width'));
  const h = px(attr(node, NS.svg, 'height'));
  if (w === null || h === null) return null;
  const transform = attr(node, NS.draw, 'transform');
  if (!transform) {
    return rounded({ x: px(attr(node, NS.svg, 'x')) ?? 0, y: px(attr(node, NS.svg, 'y')) ?? 0, w, h, rotation: 0 });
  }
  const rotate = /rotate\s*\(\s*([-\d.e]+)\s*\)/.exec(transform);
  const translate = /translate\s*\(\s*([-\d.e]+[a-z]*)[\s,]+([-\d.e]+[a-z]*)\s*\)/.exec(transform);
  if (/skew|scale|matrix/.test(transform)) return null;
  // Lengths without a unit are LibreOffice's hundredths of a millimetre.
  const length = (text) => (/[a-z]$/.test(text) ? px(text) : px(`${Number(text) / 100}mm`)) ?? 0;
  const angle = rotate ? -Number(rotate[1]) : 0;
  const tx = translate ? length(translate[1]) : 0;
  const ty = translate ? length(translate[2]) : 0;
  // The centre lands where the turned box's centre does.
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cx = tx + cos * (w / 2) - sin * (h / 2);
  const cy = ty + sin * (w / 2) + cos * (h / 2);
  const degrees = ((angle * 180) / Math.PI + 360) % 360;
  return rounded({ x: cx - w / 2, y: cy - h / 2, w, h, rotation: degrees });
}





const rounded = (box) => ({
  x: Math.round(box.x), y: Math.round(box.y),
  w: Math.max(1, Math.round(box.w)), h: Math.max(1, Math.round(box.h)),
  rotation: Math.round((box.rotation ?? 0) * 100) / 100 % 360,
});

// Writing

/**
 * @param {object} document Slides' toJSON()
 * @param {Map<string, Uint8Array>} images resource path to bytes
 * @param {{flat?: boolean}} options
 * @returns {{entries?: object[], text?: string, losses: Losses}}
 */
export function writeOdp(document, images = new Map(), { flat = false } = {}) {
  const out = new OdpWriter(document, images).write(flat);
  if (hasCovered(document)) out.losses.add('Text marked to be covered, written in full: File, Export As, Redacted Export makes a copy without it');
  return out;
}

/** Automatic styles for one part of the file, with names of its own. */
class StyleSink {
  constructor(prefix) {
    this.prefix = prefix;
    this.styles = new Map();
    this.counts = {};
  }

  add(family, short, properties) {
    const key = JSON.stringify([family, properties]);
    if (!this.styles.has(key)) {
      this.counts[short] = (this.counts[short] ?? 0) + 1;
      const name = `${this.prefix}${short}${this.counts[short]}`;
      this.styles.set(key, tag('style:style', { 'style:name': name, 'style:family': family }, properties));
    }
    return this.styles.get(key).attrs['style:name'];
  }

  /** A list style of nine levels, each a bullet or a number in the form its level uses. */
  addList(kinds) {
    const key = JSON.stringify(['list', kinds]);
    if (!this.styles.has(key)) {
      this.counts.L = (this.counts.L ?? 0) + 1;
      const name = `${this.prefix}L${this.counts.L}`;
      const levels = kinds.map((kind, i) => {
        const place = tag('style:list-level-properties', { 'text:space-before': cm(i * 36), 'text:min-label-width': cm(28) });
        return kind === 'number'
          ? tag('text:list-level-style-number', { 'text:level': String(i + 1), 'style:num-format': ['1', 'a', 'i'][i % 3], 'style:num-suffix': '.' }, place)
          : tag('text:list-level-style-bullet', { 'text:level': String(i + 1), 'text:bullet-char': ['•', '–', '▪', '◦', '•', '–', '▪', '◦', '•'][i] }, place);
      });
      this.styles.set(key, tag('text:list-style', { 'style:name': name }, levels));
    }
    return this.styles.get(key).attrs['style:name'];
  }

  get elements() {
    return [...this.styles.values()];
  }
}

class OdpWriter {
  constructor(document, images) {
    this.doc = document;
    this.images = images;
    this.losses = new Losses();
    this.pictures = new Map();
    this.objects = [];
    // Markers, dashes, gradients, hatches and background pictures the drawings name, for office:styles.
    this.named = new Map();
    this.odfIds = new Map();
    this.canvas = document.canvas ?? { w: 1920, h: 1080 };
    this.theme = { background: '#ffffff', accent: '#1f6feb', text: '#222222', ...(document.theme ?? {}) };
    this.styles = document.styles ?? {};
    this.fonts = new Map((document.fonts ?? []).map((font) => [font.id, font]));
  }

  write(flat) {
    this.flat = flat;
    const content = new StyleSink('');
    const masterSink = new StyleSink('M');
    // A master's fields show what each slide fills in.
    this.fieldsAt = { count: (this.doc.slides ?? []).length, fileName: this.doc.fileName ?? '' };
    const slides = this.doc.slides ?? [];
    this.pageNames = new Map(slides.map((slide, i) => [slide.id, slide.name ?? `page${i + 1}`]));
    if (slides.some((slide) => slide.section)) this.losses.add('Sections, which OpenDocument presentations do not have');

    const backgroundStyle = (sink, color) => sink.add('drawing-page', 'dp', [tag('style:drawing-page-properties', {
      'draw:background-size': 'full', 'draw:fill': 'solid', 'draw:fill-color': color,
      'presentation:background-visible': 'true', 'presentation:background-objects-visible': 'true',
    })]);
    // Format, Theme: LibreOffice keeps the colours with each master slide.
    const colours = themeElement(cleanTheme(this.doc.colorTheme));
    const masterPage = (name, display, elements) => tag('style:master-page', {
      'style:name': name, 'style:display-name': display, 'style:page-layout-name': 'PM1',
      'draw:style-name': backgroundStyle(masterSink, this.theme.background),
    }, colours, elements.map((element) => this.element(element, masterSink)), this.footerFrames(masterSink), this.notesMasterXml(masterSink));

    // Each footer text and fixed date said once, and named by the slides that show it.
    const declarations = [];
    const declared = new Map();
    const declare = (kind, text, source = 'fixed') => {
      const key = `${kind}|${source}|${text}`;
      if (!declared.has(key)) {
        const name = `${{ footer: 'ftr', header: 'hdr' }[kind] ?? 'dtd'}${declared.size + 1}`;
        declared.set(key, name);
        declarations.push(kind === 'date'
          ? tag('presentation:date-time-decl', { 'presentation:name': name, 'presentation:source': source }, source === 'fixed' ? odfText(text) : null)
          : tag(`presentation:${kind}-decl`, { 'presentation:name': name }, odfText(text)));
      }
      return declared.get(key);
    };
    const masters = [
      masterPage('Default', 'Default', []),
      ...(this.doc.masters ?? []).map((master, i) => masterPage(`GRT_Master_${i + 1}`, master.name ?? `Master ${i + 1}`, sortByZ(master.elements ?? []))),
    ];
    const masterName = new Map((this.doc.masters ?? []).map((master, i) => [master.id, `GRT_Master_${i + 1}`]));

    // View › Master Notes: every notes page shows the marks chosen, named as LibreOffice names them.
    const notesMaster = this.doc.notesMaster;
    const notesMarks = markedMaster(notesMaster) ? {
      'draw:style-name': content.add('drawing-page', 'dp', [tag('style:drawing-page-properties', displayFlags(notesMaster))]),
      ...useNames(notesMaster, declare),
    } : null;
    const pages = slides.map((slide, i) => {
      const id = `page${i + 1}`;
      const footer = slide.footer ?? null;
      // A master's own background goes on each slide that shows it.
      const behind = slide.background || slide.backgroundImage ? slide : (this.doc.masters ?? []).find((m) => m.id === slide.master) ?? slide;
      const pageStyle = content.add('drawing-page', 'dp', [tag('style:drawing-page-properties', {
        'presentation:background-visible': 'true', 'presentation:background-objects-visible': slide.hideMaster ? 'false' : 'true',
        'presentation:display-footer': footer?.text ? 'true' : 'false',
        'presentation:display-page-number': footer?.number ? 'true' : 'false',
        'presentation:display-date-time': footer?.date ? 'true' : 'false',
        ...(slide.hidden ? { 'presentation:visibility': 'hidden' } : {}),
        ...(behind.background ? { 'draw:background-size': 'full', 'draw:fill': 'solid', 'draw:fill-color': behind.background } : {}),
        ...this.backgroundPicture(behind),
        ...(slide.duration > 0 ? { 'presentation:transition-type': 'automatic', 'presentation:duration': isoDuration(slide.duration) } : {}),
      })]);
      this.currentElements = slide.elements ?? [];
      this.fieldsAt = { number: i + 1, count: slides.length, name: slideName(slide, i + 1), fileName: this.doc.fileName ?? '' };
      return tag('draw:page', {
        'draw:name': slide.name ?? id, 'draw:style-name': pageStyle, 'draw:master-page-name': masterName.get(slide.master) ?? 'Default',
        'presentation:use-footer-name': footer?.text ? declare('footer', footer.text) : null,
        'presentation:use-date-time-name': footer?.date ? declare('date', footer.dateText ?? '', footer.date === 'auto' ? 'current-date' : 'fixed') : null,
        'xml:id': id, 'draw:id': id,
      },
      this.formsXml(slide),
      sortByZ(slide.elements ?? []).map((element) => this.animatedId(this.element(element, content), element, slide)),
      (slide.comments ?? []).filter((c) => typeof c?.text === 'string' && c.text !== '').map((c) => tag('officeooo:annotation', {
        'svg:x': cm(c.x ?? 0), 'svg:y': cm(c.y ?? 0), 'svg:width': cm(240), 'svg:height': cm(120),
      }, String(c.text).split('\n').map((line) => tag('text:p', {}, odfText(line))))),
      transitionXml(slide.transition, id, this.mainSequence(slide)),
      (slide.notes ?? '').trim() !== '' || notesMarks ? this.notesXml(slide.notes ?? '', content, i + 1, notesMarks) : null);
    });
    const handoutMaster = this.handoutXml(masterSink, declare);

    const pageLayout = tag('style:page-layout', { 'style:name': 'PM1' }, tag('style:page-layout-properties', {
      'fo:margin-top': '0cm', 'fo:margin-bottom': '0cm', 'fo:margin-left': '0cm', 'fo:margin-right': '0cm',
      'fo:page-width': cm(this.canvas.w), 'fo:page-height': cm(this.canvas.h),
      'style:print-orientation': this.canvas.w >= this.canvas.h ? 'landscape' : 'portrait',
    }));
    // Notes and handouts are on A4 paper standing up, as LibreOffice lays them.
    const paperLayout = this.usesPaper ? tag('style:page-layout', { 'style:name': 'PM2' }, tag('style:page-layout-properties', {
      'fo:margin-top': '0cm', 'fo:margin-bottom': '0cm', 'fo:margin-left': '0cm', 'fo:margin-right': '0cm',
      'fo:page-width': '21cm', 'fo:page-height': '29.7cm', 'style:print-orientation': 'portrait',
    })) : null;
    const namespaces = {
      ...ROOT_NAMESPACES, 'xmlns:anim': ANIM, 'xmlns:smil': SMIL, 'xmlns:officeooo': OFFICEOOO, 'xmlns:script': SCRIPT, 'xmlns:dom': DOM, 'xmlns:form': NS.form, 'office:version': ODF_VERSION,
    };
    // Tools, Language, For All Text: the language of the drawings' default style, as Impress keeps it.
    const [lang, country] = String(this.doc.language ?? '').split('-');
    const defaultStyle = /^([a-z]{2,3}|zxx)$/.test(lang ?? '') ? tag('style:default-style', { 'style:family': 'graphic' },
      tag('style:text-properties', { 'fo:language': lang, 'fo:country': /^[A-Z]{2}$/.test(country ?? '') ? country : 'none' })) : null;
    const markers = tag('office:styles', {}, defaultStyle, this.handoutLayout,
      this.named.has('marker:Arrow') ? null : tag('draw:marker', { 'draw:name': 'Arrow', 'svg:viewBox': '0 0 20 30', 'svg:d': 'M10 0l-10 30h20z' }),
      [...this.named.values()]);
    const body = tag('office:body', {}, tag('office:presentation', {}, declarations, pages, showSettingsXml(this.doc, this.pageNames)));
    const pictures = [...this.pictures.values()].map((p) => ({ name: p.name, data: p.bytes, mediaType: MEDIA_TYPES[p.extension] ?? 'application/octet-stream' }));

    if (flat) {
      if (this.pictures.size) this.losses.add('Pictures, which a flat file does not carry');
      if (this.objects.length) this.losses.add('Charts and formulas, which a flat file of Slides does not carry');
      if (this.doc.versions?.length) this.losses.add('Versions, which a flat file cannot hold');
      const root = tag('office:document', { ...namespaces, 'office:mimetype': MIMETYPES.presentation },
        markers,
        tag('office:automatic-styles', {}, pageLayout, paperLayout, masterSink.elements, content.elements),
        tag('office:master-styles', {}, handoutMaster, masters),
        body);
      return { text: xmlDocument(root), losses: this.losses };
    }

    const styles = tag('office:document-styles', namespaces,
      markers,
      tag('office:automatic-styles', {}, pageLayout, paperLayout, masterSink.elements),
      tag('office:master-styles', {}, handoutMaster, masters));
    const contentXml = tag('office:document-content', namespaces,
      tag('office:automatic-styles', {}, content.elements),
      body);
    return {
      entries: odfPackage(MIMETYPES.presentation, [
        { name: 'content.xml', data: xmlDocument(contentXml), mediaType: 'text/xml' },
        { name: 'styles.xml', data: xmlDocument(styles), mediaType: 'text/xml' },
        ...pictures,
        ...[...(this.media?.values() ?? [])].map((m) => ({ name: m.name, data: m.bytes, mediaType: m.type, store: true })),
        ...this.objects.flatMap((object) => [
          { name: `${object.folder}/`, mediaType: object.mediaType, manifestOnly: true },
          { name: `${object.folder}/content.xml`, data: object.xml, mediaType: 'text/xml' },
          ...(object.settings ? [{ name: `${object.folder}/settings.xml`, data: object.settings, mediaType: 'text/xml' }] : []),
        ]),
        ...versionFiles(this.doc.versions),
      ]),
      losses: this.losses,
    };
  }

  element(element, sink) {
    const out = this.elementOf(element, sink);
    if (out && element.action) {
      const listeners = actionXml(element.action, (id) => this.pageNames?.get(id) ?? null);
      // ODF puts a shape's event listeners before its text and geometry, after its title.
      if (listeners) out.children.splice(out.children.findIndex((c) => c && c.name !== 'svg:title' && c.name !== 'svg:desc') < 0 ? out.children.length : out.children.findIndex((c) => c && c.name !== 'svg:title' && c.name !== 'svg:desc'), 0, listeners);
    }
    return out;
  }

  /** A slide's office:forms, which leads its page: the forms and the controls in them, each under the id its shape names. */
  formsXml(slide) {
    this.controlIds ??= new Map();
    const controls = (slide.elements ?? []).filter((e) => e.kind === 'control' && e.control).map((e) => {
      if (!this.controlIds.has(e.id)) this.controlIds.set(e.id, `control${this.controlIds.size + 1}`);
      return { id: this.controlIds.get(e.id), control: e.control };
    });
    const options = this.doc.formOptions ?? {};
    return writeOdfForms(slide.forms ?? [], controls, '', {
      design: options.openInDesign === true, autoFocus: options.autoFocus === true,
      // An image control's picture goes into the package like any other.
      picture: (url) => {
        const m = /^data:image\/(png|jpeg|gif|webp);base64,(.*)$/s.exec(url ?? '');
        if (!m) return null;
        const extension = m[1] === 'jpeg' ? 'jpg' : m[1];
        const key = `control:${this.pictures.size + 1}`;
        this.pictures.set(key, { name: `Pictures/control${this.pictures.size + 1}.${extension}`, bytes: fromBase64(m[2]), extension });
        return this.pictures.get(key).name;
      },
    });
  }

  /** A form control's shape, which names its control in the page's forms. */
  controlShape(element, sink) {
    const id = this.controlIds?.get(element.id);
    if (!id) return null;
    const graphic = sink.add('graphic', 'gr', [tag('style:graphic-properties', { 'draw:textarea-vertical-align': 'middle' })]);
    return tag('draw:control', { 'draw:style-name': graphic, 'draw:layer': 'controls', ...placement(element), 'draw:control': id });
  }

  elementOf(element, sink) {
    if (element.kind === 'text') return this.textFrame(element, sink);
    if (element.kind === 'control') return this.controlShape(element, sink);
    if (isDrawing(element)) return this.drawing(element, sink);
    if (element.kind === 'line') return this.line(element, sink);
    if (element.kind === 'image') return this.picture(element, sink);
    if (element.kind === 'table') return this.table(element, sink);
    if (element.kind === 'chart' || element.kind === 'formula') return this.object(element, sink);
    return null;
  }

  /** A chart or a formula as an embedded object, the chart's data and the formula's TeX inside it. */
  object(element, sink) {
    const folder = `Object ${this.objects.length + 1}`;
    const chart = element.kind === 'chart';
    const xml = chart ? xmlDocument(odfChartDocument(element, { width: element.w, height: element.h })) : odfFormulaXml({ tex: element.tex, mathml: element.mathml, display: true });
    this.objects.push({ folder, xml, mediaType: chart ? CHART_MIMETYPE : FORMULA_MIMETYPE, settings: chart ? null : formulaSettingsXml(element.format) });
    const graphic = sink.add('graphic', 'gr', [tag('style:graphic-properties', { 'draw:stroke': 'none', 'draw:fill': 'none' })]);
    return tag('draw:frame', { 'draw:style-name': graphic, ...placement(element), 'presentation:class': chart ? 'chart' : 'object' },
      tag('draw:object', { 'xlink:href': `./${folder}`, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad' }));
  }

  /** What an element's text looks like, its own settings over its named style. */
  look(element) {
    const style = this.styles[element.style] ?? this.styles.body ?? {};
    const font = element.font ?? style.font ?? 'sans';
    const custom = this.fonts.get(font);
    if (custom) this.losses.add('Fonts the presentation carries, named but not embedded');
    return {
      size: element.size ?? style.size ?? 32,
      align: element.align ?? style.align ?? 'left',
      color: element.color ?? style.color ?? '#333333',
      bold: !!style.bold,
      italic: !!style.italic,
      family: custom?.name ?? FAMILIES[font] ?? FAMILIES.sans,
    };
  }

  /** The master's footer, date and number boxes, filled by each slide from what it shows. */
  /** The notes master of a master page, with the header, date, footer and number frames its notes pages show. */
  notesMasterXml(sink) {
    if (!markedMaster(this.doc.notesMaster)) return null;
    this.usesPaper = true;
    const none = [tag('style:graphic-properties', { 'draw:stroke': 'none', 'draw:fill': 'none' })];
    return tag('presentation:notes', { 'style:page-layout-name': 'PM2' },
      tag('draw:page-thumbnail', {
        'presentation:style-name': sink.add('presentation', 'pr', none), 'draw:layer': 'backgroundobjects',
        'svg:width': '19.798cm', 'svg:height': cm((this.canvas.h / this.canvas.w) * (19.798 / 2.54) * 96), 'svg:x': '0.6cm', 'svg:y': '2.257cm', 'presentation:class': 'page',
      }),
      tag('draw:frame', {
        'presentation:style-name': sink.add('presentation', 'pr', none), 'draw:layer': 'backgroundobjects',
        'svg:width': '16.799cm', 'svg:height': '13.364cm', 'svg:x': '2.1cm', 'svg:y': '14.107cm', 'presentation:class': 'notes', 'presentation:placeholder': 'true',
      }, tag('draw:text-box', {})),
      this.markFrames(sink, 'presentation'));
  }

  /** View › Master Handout: the handout master, its slides in their places and its marks, and the layout that says how many. */
  handoutXml(sink, declare) {
    const handout = this.doc.handout;
    if (!handout || (!markedMaster(handout) && (handout.perPage ?? 6) === 6)) return null;
    this.usesPaper = true;
    const places = handoutPlaces(handout.perPage ?? 6, this.canvas.w / this.canvas.h);
    const box = (b) => ({ 'svg:width': `${b.w}cm`, 'svg:height': `${b.h}cm`, 'svg:x': `${b.x}cm`, 'svg:y': `${b.y}cm` });
    this.handoutLayout = tag('style:presentation-page-layout', { 'style:name': 'GRT_Handout' },
      places.map((b) => tag('presentation:placeholder', { 'presentation:object': 'handout', ...box(b) })));
    return tag('style:handout-master', {
      'presentation:presentation-page-layout-name': 'GRT_Handout', 'style:page-layout-name': 'PM2',
      'draw:style-name': sink.add('drawing-page', 'dp', [tag('style:drawing-page-properties', displayFlags(handout))]),
      ...(markedMaster(handout) ? useNames(handout, declare) : {}),
    },
    places.map((b) => tag('draw:page-thumbnail', { 'draw:layer': 'backgroundobjects', ...box(b) })),
    this.markFrames(sink, 'graphic'));
  }

  /** The header and date at the top of A4, the footer and number at its foot, where LibreOffice puts them. */
  markFrames(sink, family) {
    const style = sink.add(family, family === 'presentation' ? 'pr' : 'gr', [tag('style:graphic-properties', {
      'draw:stroke': 'none', 'draw:fill': 'none', 'draw:textarea-vertical-align': 'top',
    })]);
    const look = { size: 14, align: 'left', color: '#000000', bold: false, italic: false, family: FAMILIES.sans };
    const paragraph = (align) => sink.add('paragraph', 'P', [tag('style:paragraph-properties', { 'fo:text-align': align }), tag('style:text-properties', textProperties({}, look))]);
    return [['header', 0, 0, 'start', tag('presentation:header', {})], ['date-time', 11.886, 0, 'end', tag('presentation:date-time', {})],
      ['footer', 0, 28.215, 'start', tag('presentation:footer', {})], ['page-number', 11.886, 28.215, 'end', tag('text:page-number', {}, '<number>')]]
      .map(([kind, x, y, align, field]) => tag('draw:frame', {
        [family === 'presentation' ? 'presentation:style-name' : 'draw:style-name']: style, 'draw:layer': 'backgroundobjects',
        'svg:width': '9.113cm', 'svg:height': '1.484cm', 'svg:x': `${x}cm`, 'svg:y': `${y}cm`, 'presentation:class': kind,
      }, tag('draw:text-box', {}, tag('text:p', { 'text:style-name': paragraph(align) }, field))));
  }

  /** A shape the slide's animations name gets an id to be named by. */
  animatedId(out, element, slide) {
    if (!out?.attrs || !(slide.animations ?? []).some((a) => a.element === element.id)) return out;
    if (!out.attrs['draw:id']) {
      if (!this.odfIds.has(element.id)) this.odfIds.set(element.id, `shape${this.odfIds.size + 1}`);
      out.attrs['draw:id'] = this.odfIds.get(element.id);
      out.attrs['xml:id'] = out.attrs['draw:id'];
    }
    return out;
  }

  /** The slide's animations as the main sequence of Impress: a par for each click, one in it for each run of effects after the one before. */
  mainSequence(slide) {
    const ids = new Map((slide.elements ?? []).map((e) => [e.id, this.odfIds.get(e.id)]));
    const steps = [];
    for (const a of slide.animations ?? []) {
      const target = ids.get(a.element);
      if (!target || !ANIMATION_PRESETS[`${a.type}:${a.effect}`]) continue;
      if (a.start === 'click' || !steps.length) steps.push([]);
      const step = steps[steps.length - 1];
      if (a.start === 'after' || !step.length) step.push({ begin: step.length ? step[step.length - 1].end : 0, end: 0, effects: [] });
      const group = step[step.length - 1];
      group.effects.push({ a, target });
      group.end = Math.max(group.end, group.begin + a.delay + a.duration * (a.repeat ?? 1));
    }
    return steps.map((step) => tag('anim:par', { 'smil:begin': 'next' }, step.map((group) => tag('anim:par', { 'smil:begin': `${round3(group.begin)}s` },
      group.effects.map(({ a, target }) => effectXml(a, target))))));
  }

  footerFrames(sink) {
    const { w, h } = this.canvas;
    return FOOTER_PLACES.map(([part, x, width, align]) => {
      const look = this.look({ style: 'caption', align });
      const style = sink.add('presentation', 'pr', [tag('style:graphic-properties', {
        'draw:stroke': 'none', 'draw:fill': 'none', 'draw:auto-grow-height': 'false', 'draw:textarea-vertical-align': 'middle',
        'fo:padding-top': '0cm', 'fo:padding-bottom': '0cm', 'fo:padding-left': '0cm', 'fo:padding-right': '0cm',
      })]);
      const paragraph = sink.add('paragraph', 'P', [
        tag('style:paragraph-properties', { 'fo:text-align': { center: 'center', right: 'end' }[align] ?? 'start' }),
        tag('style:text-properties', textProperties({}, look)),
      ]);
      const field = { footer: tag('presentation:footer', {}), date: tag('presentation:date-time', {}), number: tag('text:page-number', {}, '<number>') }[part];
      return tag('draw:frame', {
        'presentation:style-name': style, 'draw:layer': 'backgroundobjects', 'presentation:class': { date: 'date-time', number: 'page-number', footer: 'footer' }[part],
        'svg:x': cm(x * w), 'svg:y': cm(FOOTER_TOP * h), 'svg:width': cm(width * w), 'svg:height': cm(FOOTER_HEIGHT * h),
      }, tag('draw:text-box', {}, tag('text:p', { 'text:style-name': paragraph }, field)));
    });
  }

  textFrame(element, sink) {
    const look = this.look(element);
    // A placeholder's look is a presentation style, as LibreOffice keeps a placeholder only with one.
    const placeholder = /^body\d*$/.test(element.placeholder ?? '') ? 'outline' : { title: 'title', subtitle: 'subtitle' }[element.placeholder] ?? null;
    // A text box's area, outline and shadow, written as a shape's are.
    const fill = textBoxFill(element);
    const edge = textBoxLine(element);
    const area = fill || edge || element.shadow
      ? graphicProperties({ kind: 'shape', line: edge ?? { style: 'none' }, fillLook: fill ?? { type: 'none' }, shadow: element.shadow }, { len: cm, named: (kind, name, xml) => this.named.set(`${kind}:${name}`, xml) })
      : { 'draw:stroke': 'none', 'draw:fill': 'none', 'draw:shadow': 'hidden' };
    const graphic = sink.add(placeholder ? 'presentation' : 'graphic', placeholder ? 'pr' : 'gr', [tag('style:graphic-properties', {
      ...area, 'draw:auto-grow-height': 'false', 'draw:auto-grow-width': 'false',
      'draw:textarea-vertical-align': element.valign ?? 'top', 'draw:textarea-horizontal-align': element.vertical ? 'right' : 'justify',
      'fo:padding-top': '0cm', 'fo:padding-bottom': '0cm', 'fo:padding-left': '0cm', 'fo:padding-right': '0cm',
      'fo:min-height': '0cm', 'fo:wrap-option': 'wrap', 'style:writing-mode': element.vertical ? 'tb-rl' : null,
    }), element.vertical ? tag('style:paragraph-properties', { 'style:writing-mode': 'tb-rl' }) : null,
    element.hyphenate ? tag('style:text-properties', { 'fo:hyphenate': 'true' }) : null]);
    // A placeholder of the slide's layout says which, as LibreOffice and PowerPoint mark titles and bodies.
    return tag('draw:frame', { [placeholder ? 'presentation:style-name' : 'draw:style-name']: graphic, ...placement(element), 'presentation:class': placeholder, 'presentation:user-transformed': placeholder ? 'true' : null },
      tag('draw:text-box', {}, this.paragraphs(element.content ?? [], look, sink, element)));
  }

  /** A box's paragraphs: plain ones as they are, list items nested in lists by their level. */
  paragraphs(runs, look, sink, element = {}) {
    const lines = [[]];
    for (const run of runs) {
      String(run.text ?? '').split('\n').forEach((piece, i) => {
        if (i > 0) lines.push([]);
        if (piece !== '') lines[lines.length - 1].push({ ...run, text: piece });
      });
    }
    const paras = lines.map((_, i) => element.paras?.[i] ?? { level: 0 });
    const styled = (indent = 0) => sink.add('paragraph', 'P', [
      tag('style:paragraph-properties', {
        'fo:text-align': { center: 'center', right: 'end' }[look.align] ?? 'start',
        'fo:margin-left': indent ? cm(indent) : null,
        'fo:line-height': `${Math.round((element.lineHeight ?? 0.9) * 120)}%`,
        'fo:margin-top': element.spaceBefore ? cm(element.spaceBefore) : null,
        'fo:margin-bottom': element.spaceAfter ? cm(element.spaceAfter) : null,
      }),
      tag('style:text-properties', textProperties({}, look)),
    ]);
    const p = (line, indent = 0) => tag('text:p', { 'text:style-name': styled(indent) },
      line.map((run) => {
        const inner = run.object?.type === 'field' ? fieldXml(run.object, this.fieldsAt ?? {}) : odfText(run.text);
        const span = tag('text:span', { 'text:style-name': sink.add('text', 'T', [tag('style:text-properties', textProperties(run, look))]) }, inner);
        return run.link ? tag('text:a', { 'xlink:type': 'simple', 'xlink:href': run.link }, span) : span;
      }));
    const out = [];
    for (let i = 0; i < lines.length;) {
      if (!paras[i].list) {
        out.push(p(lines[i], (paras[i].level ?? 0) * (element.indent ?? 36)));
        i += 1;
        continue;
      }
      // One list style serves a whole nested list, so a level that changes between bullets and numbers starts another list,
      // at the last item of the first level before the change.
      let end = i;
      const seen = new Map();
      while (end < lines.length && paras[end].list) {
        const { level: l, list: kind } = paras[end];
        if (seen.has(l) && seen.get(l) !== kind) {
          let top = end - 1;
          while (top > i && paras[top].level !== 0) top -= 1;
          if (top > i) end = top;
          break;
        }
        seen.set(l, kind);
        end += 1;
      }
      const kinds = Array.from({ length: 9 }, (_, level) => paras.slice(i, end).find((x) => x.level === level)?.list ?? 'bullet');
      const root = { items: [] };
      const place = (node, level, content) => {
        if (level === 0) {
          node.items.push({ content, sub: null });
          return;
        }
        let last = node.items[node.items.length - 1];
        if (!last) {
          last = { content: null, sub: null };
          node.items.push(last);
        }
        last.sub ??= { items: [] };
        place(last.sub, level - 1, content);
      };
      for (let k = i; k < end; k += 1) place(root, paras[k].level, p(lines[k]));
      const list = (node, style) => tag('text:list', style ? { 'text:style-name': style } : {},
        node.items.map((item) => tag('text:list-item', {}, item.content, item.sub ? list(item.sub, null) : null)));
      out.push(list(root, sink.addList(kinds)));
      i = end;
    }
    return out;
  }

  /** A drawing object as LibreOffice keeps it: geometry, graphic style, the named styles that style needs. */
  drawing(element, sink) {
    const o = slidesLook(element, this.theme);
    if (o.kind === 'image') {
      const bytes = this.images.get(o.resource);
      if (!bytes) { this.losses.add('Pictures whose file is missing, left out'); return null; }
      const size = naturalSize(bytes);
      if (size) o.natural = { w: size.w, h: size.h };
    }
    const named = (kind, name, xml) => this.named.set(`${kind}:${name}`, xml);
    return writeOdfDrawing(o, {
      style: (x) => sink.add('graphic', 'gr', [tag('style:graphic-properties', graphicProperties(x, { len: cm, named }))]),
      placement,
      len: cm,
      member: (c) => (isDrawing(c) || c.kind === 'control' ? null : this.elementOf({ ...c, placeholder: undefined }, sink)),
      picture: (resource) => this.pictureHref(resource),
      // Numbered in the order they are written, so the same presentation gives the same bytes.
      odfId: (id) => { if (!this.odfIds.has(id)) this.odfIds.set(id, `shape${this.odfIds.size + 1}`); return this.odfIds.get(id); },
      connectorPoints: (c) => connectorPoints(c, this.currentElements ?? []),
      // Text along a path is the shape's own text, as Fontwork keeps it.
      text: (x) => (x.textPath && x.pathText ? tag('text:p', {}, odfText(x.pathText)) : null),
      media: (x) => this.mediaHref(x),
    });
  }

  /** A sound or a film's place in the package, under Media as LibreOffice keeps them. */
  mediaHref(o) {
    const m = cleanMedia(o.media);
    if (m.link) return m.link;
    const bytes = this.images.get(o.resource);
    if (!bytes) { this.losses.add('Sounds and films whose file is missing, left out'); return null; }
    if (this.flat) { this.losses.add('Sounds and films, which a flat file does not carry'); return null; }
    this.media ??= new Map();
    if (!this.media.has(o.resource)) {
      const extension = Object.entries(SOUND_TYPES).find(([, t]) => t === m.mime)?.[0] ?? (extensionOf(o.resource) || 'bin');
      this.media.set(o.resource, { name: `Media/media${this.media.size + 1}.${extension}`, bytes, type: m.mime });
    }
    return this.media.get(o.resource).name;
  }

  /** A slide's background picture, stretched over the slide, as page properties naming a fill image. */
  backgroundPicture(slide) {
    const href = slide.backgroundImage ? this.pictureHref(slide.backgroundImage) : null;
    if (!href) return {};
    const name = `Background_${this.pictures.get(slide.backgroundImage).name.replace(/\W/g, '_')}`;
    this.named.set(`fill-image:${name}`, tag('draw:fill-image', { 'draw:name': name, 'xlink:href': href, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad' }));
    return { 'draw:background-size': 'full', 'draw:fill': 'bitmap', 'draw:fill-image-name': name, 'style:repeat': 'stretch' };
  }

  /** A picture's place in the package, put there the first time it is asked for. */
  pictureHref(resource) {
    const bytes = this.images.get(resource);
    if (!bytes) return null;
    if (!this.pictures.has(resource)) {
      const extension = pictureExtension(bytes, resource);
      this.pictures.set(resource, { name: `Pictures/image${this.pictures.size + 1}.${extension}`, bytes, extension });
    }
    return this.pictures.get(resource).name;
  }

  line(element, sink) {
    const graphic = sink.add('graphic', 'gr', [tag('style:graphic-properties', {
      'draw:stroke': 'solid', 'svg:stroke-color': element.fill ?? this.theme.accent, 'svg:stroke-width': cm(element.thickness ?? 4),
      'draw:marker-end': element.arrow ? 'Arrow' : null,
      'draw:marker-end-width': element.arrow ? cm(Math.max(8, (element.thickness ?? 4) * 3)) : null,
      'draw:fill': 'none', 'draw:shadow': 'hidden',
    })]);
    let [x1, y1, x2, y2] = [
      element.flipH ? element.x + element.w : element.x, element.flipV ? element.y + element.h : element.y,
      element.flipH ? element.x : element.x + element.w, element.flipV ? element.y : element.y + element.h,
    ];
    if (element.rotation) {
      // A rotated line is the same line with its ends turned about its middle.
      const cx = element.x + element.w / 2;
      const cy = element.y + element.h / 2;
      const turn = (x, y) => {
        const a = (element.rotation * Math.PI) / 180;
        return [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
      };
      [x1, y1] = turn(x1, y1);
      [x2, y2] = turn(x2, y2);
    }
    return tag('draw:line', { 'draw:style-name': graphic, 'svg:x1': cm(x1), 'svg:y1': cm(y1), 'svg:x2': cm(x2), 'svg:y2': cm(y2) });
  }

  picture(element, sink) {
    const bytes = this.images.get(element.resource);
    if (!bytes) {
      this.losses.add('Pictures whose file is missing, left out');
      return null;
    }
    const extension = pictureExtension(bytes, element.resource);
    if (!this.pictures.has(element.resource)) {
      this.pictures.set(element.resource, { name: `Pictures/image${this.pictures.size + 1}.${extension}`, bytes, extension });
    }
    let box = element;
    const size = naturalSize(bytes);
    if (size && size.w > 0 && size.h > 0 && element.fit !== 'fill') {
      const ratio = (size.w / size.h) / (element.w / element.h);
      if (Math.abs(ratio - 1) > 0.01) {
        if (element.fit === 'cover') this.losses.add('Cropped pictures, shown whole');
        const scale = Math.min(element.w / size.w, element.h / size.h);
        box = { ...element, x: element.x + (element.w - size.w * scale) / 2, y: element.y + (element.h - size.h * scale) / 2, w: size.w * scale, h: size.h * scale };
      }
    }
    const graphic = sink.add('graphic', 'gr', [tag('style:graphic-properties', { 'draw:stroke': 'none', 'draw:fill': 'none', 'draw:shadow': 'hidden' })]);
    return tag('draw:frame', { 'draw:style-name': graphic, ...placement(box) },
      tag('draw:image', {
        'xlink:href': this.pictures.get(element.resource).name, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad',
      }));
  }

  table(element, sink) {
    const look = { ...this.look(element), align: 'left' };
    const rows = element.cells ?? [];
    const cols = Math.max(1, element.cols ?? rows[0]?.length ?? 1);
    const share = (list, count, i) => (Array.isArray(list) && list.length === count ? list[i] : 1 / count);
    const columnStyle = (c) => sink.add('table-column', 'co', [tag('style:table-column-properties', { 'style:column-width': cm(element.w * share(element.colW, cols, c)) })]);
    const rowStyle = (r) => sink.add('table-row', 'ro', [tag('style:table-row-properties', { 'style:row-height': cm(element.h * share(element.rowH, rows.length, r)) })]);
    const cell = sink.add('table-cell', 'ce', [tag('style:graphic-properties', { 'draw:fill': 'none' }),
      tag('style:table-cell-properties', { 'fo:border': `0.03cm solid ${this.theme.text}`, 'fo:padding': '0.1cm' })]);
    const graphic = sink.add('graphic', 'gr', [tag('style:graphic-properties', { 'draw:stroke': 'none', 'draw:fill': 'none', 'draw:shadow': 'hidden' })]);
    const merges = element.merges ?? [];
    const mergeAt = (r, c) => merges.find((m) => r >= m.top && r <= m.bottom && c >= m.left && c <= m.right);
    return tag('draw:frame', { 'draw:style-name': graphic, ...placement(element) },
      tag('table:table', { 'table:use-first-row-styles': element.header ? 'true' : null },
        Array.from({ length: cols }, (_, c) => tag('table:table-column', { 'table:style-name': columnStyle(c) })),
        rows.map((cells, r) => tag('table:table-row', { 'table:style-name': rowStyle(r), 'table:default-cell-style-name': cell },
          Array.from({ length: cols }, (_, c) => {
            const merge = mergeAt(r, c);
            if (merge && (merge.top !== r || merge.left !== c)) return tag('table:covered-table-cell', {});
            return tag('table:table-cell', {
              'table:number-columns-spanned': merge ? String(merge.right - merge.left + 1) : null,
              'table:number-rows-spanned': merge ? String(merge.bottom - merge.top + 1) : null,
            }, this.paragraphs([{ text: cells[c] ?? '', ...(element.header && r === 0 ? { bold: true } : {}) }], look, sink));
          })))));
  }

  notesXml(text, sink, number, marks = null) {
    const look = { size: 16, align: 'left', color: '#000000', bold: false, italic: false, family: FAMILIES.sans };
    const graphic = sink.add('graphic', 'gr', [tag('style:graphic-properties', { 'draw:stroke': 'none', 'draw:fill': 'none', 'draw:shadow': 'hidden' })]);
    return tag('presentation:notes', marks ?? {},
      tag('draw:page-thumbnail', {
        'draw:style-name': graphic, 'draw:page-number': String(number), 'presentation:class': 'page',
        'svg:x': '1.905cm', 'svg:y': '3.175cm', 'svg:width': '15.239cm', 'svg:height': cm((this.canvas.h / this.canvas.w) * (15.239 / 2.54) * 96),
      }),
      tag('draw:frame', {
        'presentation:style-name': sink.add('presentation', 'pr', [tag('style:graphic-properties', { 'draw:fill': 'none', 'draw:stroke': 'none' })]),
        'presentation:class': 'notes',
        'svg:x': '1.905cm', 'svg:y': '12.224cm', 'svg:width': '15.239cm', 'svg:height': '10cm',
      }, tag('draw:text-box', {}, this.paragraphs([{ text: String(text) }], look, sink))));
  }
}

function textProperties(run, look) {
  const underline = run.underline || run.double;
  return {
    'fo:font-size': `${Math.round((run.size ?? look.size) * 0.75 * 100) / 100}pt`,
    'fo:color': run.color ?? look.color,
    'fo:font-family': look.family,
    'fo:font-weight': run.bold || look.bold ? 'bold' : 'normal',
    'fo:font-style': run.italic || look.italic ? 'italic' : 'normal',
    'style:text-underline-style': underline ? 'solid' : 'none',
    'style:text-underline-width': underline ? 'auto' : null,
    'style:text-underline-color': underline ? 'font-color' : null,
    'style:text-underline-type': run.double ? 'double' : null,
    'style:text-line-through-style': run.strike ? 'solid' : null,
    'style:text-overline-style': run.overline ? 'solid' : null,
    'style:text-overline-color': run.overline ? 'font-color' : null,
    'style:text-position': run.sup ? 'super 58%' : run.sub ? 'sub 58%' : null,
    'fo:text-shadow': run.shadow ? '1pt 1pt' : null,
    'style:text-outline': run.outline ? 'true' : null,
    'fo:font-variant': run.smallcaps ? 'small-caps' : null,
    'fo:background-color': run.highlight ?? null,
  };
}

/** Where a shape sits: plain coordinates, or a transform when it is turned. */
function placement(element) {
  const w = Math.max(0, element.w);
  const h = Math.max(0, element.h);
  if (!element.rotation) {
    return { 'svg:x': cm(element.x), 'svg:y': cm(element.y), 'svg:width': cm(w), 'svg:height': cm(h) };
  }
  const angle = (element.rotation * Math.PI) / 180;
  const cx = element.x + w / 2;
  const cy = element.y + h / 2;
  // The corner the box starts from, once it is turned about its centre.
  const tx = cx - (Math.cos(angle) * (w / 2) - Math.sin(angle) * (h / 2));
  const ty = cy - (Math.sin(angle) * (w / 2) + Math.cos(angle) * (h / 2));
  return {
    'svg:width': cm(w), 'svg:height': cm(h),
    'draw:transform': `rotate (${Number((-angle).toFixed(12))}) translate (${cm(tx)} ${cm(ty)})`,
  };
}

function transitionXml(kind, id, sequence = []) {
  const moves = kind === 'fade' || kind === 'slide';
  if (!moves && !sequence.length) return null;
  const filter = kind === 'fade'
    ? { 'smil:type': 'fade', 'smil:subtype': 'crossfade' }
    : { 'smil:type': 'pushWipe', 'smil:subtype': 'fromRight' };
  return tag('anim:par', { 'presentation:node-type': 'timing-root' },
    moves ? tag('anim:par', { 'smil:begin': `${id}.begin` }, tag('anim:transitionFilter', { 'smil:dur': '0.75s', ...filter })) : null,
    tag('anim:seq', { 'smil:dur': sequence.length ? null : '0s', 'presentation:node-type': 'main-sequence' }, sequence));
}

function sortByZ(elements) {
  return [...elements].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
}

function pictureExtension(bytes, resource) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'png';
  if (bytes[0] === 0xFF && bytes[1] === 0xD8) return 'jpg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'gif';
  if (bytes[0] === 0x42 && bytes[1] === 0x4D) return 'bmp';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return 'webp';
  return extensionOf(resource) || 'png';
}
