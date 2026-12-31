/**
 * A chapter of a book rebuilt element by element from a short list of what may be shown:
 * no script, no form, no frame, no film or sound played, no link followed, nothing fetched.
 */

import { cleanDeclarations } from './clean-css.js';

const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const MATHML = 'http://www.w3.org/1998/Math/MathML';

/** More elements than this in one chapter, and the rest is left out. */
export const MAX_NODES = 200_000;
/** Deeper than this, only the words are kept. */
const MAX_DEPTH = 100;
const MAX_TEXT_ATTRIBUTE = 1000;

/** Elements shown as they are. */
const KEPT = new Set(`p div span h1 h2 h3 h4 h5 h6 blockquote pre code em strong b i u s sub sup small br hr
  ul ol li dl dt dd table thead tbody tfoot tr th td caption colgroup col figure figcaption section article aside
  nav header footer main abbr cite q dfn kbd samp var mark ruby rt rp rb wbr del ins address bdi bdo hgroup time
  data details summary`.split(/\s+/));
/** Old elements shown as their modern equivalent. */
const RENAMED = { center: 'div', font: 'span', tt: 'code', strike: 's', big: 'span', acronym: 'abbr', nobr: 'span', listing: 'pre', xmp: 'pre', plaintext: 'pre' };
/** Elements left out with everything inside them. */
const DROPPED = new Set(`script style link meta base title head template iframe frame frameset object embed applet
  param noembed noframes input button select textarea option optgroup datalist output keygen canvas map area
  source track dialog portal slot menu menuitem`.split(/\s+/));
/** Kept in the book, never played. */
const MEDIA = { video: 'A film, kept in the book and not played', audio: 'A sound, kept in the book and not played' };

const SVG_KEPT = new Set(['svg', 'g', 'image', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'tspan', 'title', 'desc']);
const SVG_ATTRIBUTES = new Set(['viewBox', 'width', 'height', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2',
  'points', 'd', 'transform', 'fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'fill-rule',
  'preserveAspectRatio', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-anchor', 'dx', 'dy']);

const MATH_KEPT = new Set(`math mi mo mn ms mtext mspace mrow mfrac msqrt mroot msup msub msubsup munder mover
  munderover mtable mtr mtd mstyle mpadded mphantom menclose mfenced semantics mmultiscripts mprescripts none`.split(/\s+/));
const MATH_ATTRIBUTES = new Set(['mathvariant', 'displaystyle', 'scriptlevel', 'display', 'linethickness', 'fence', 'separator',
  'stretchy', 'symmetric', 'largeop', 'movablelimits', 'accent', 'accentunder', 'columnalign', 'rowalign', 'notation',
  'open', 'close', 'separators', 'width', 'height', 'depth', 'lspace', 'rspace', 'dir', 'mathsize', 'form']);

const NUMBER = /^\d{1,5}%?$/;
const ALIGN = /^(left|right|center|justify|top|middle|bottom|baseline)$/i;

/** A list of words that may name a class or an id. */
const tokens = (value, limit) => String(value ?? '').split(/\s+/).filter((t) => /^[\w:.-]{1,100}$/.test(t)).slice(0, limit);

/** Whether a value written in an SVG attribute is plain: numbers, names and colours, never an address. */
function plainSvgValue(name, value) {
  if (value.length > 100_000) return false;
  if (name === 'd' || name === 'points') return /^[\d\s.,eE+\-MmLlHhVvCcSsQqTtAaZz]*$/.test(value);
  if (name === 'transform') return /^[\w\s(),.+-]*$/.test(value);
  if (name === 'fill' || name === 'stroke') return /^(#[0-9a-f]{3,8}|[a-z]{1,30}|rgba?\([\d\s.,%]{1,60}\))$/i.test(value);
  return /^[\w\s.,%#+-]{0,200}$/.test(value);
}

/**
 * @typedef {Object} ChapterLinks
 * @property {(href: string) => ?{chapter: number, fragment: string}} link where an address inside the book leads
 * @property {(href: string) => ?string} picture the entry of a picture inside the book
 */

/**
 * The chapter rebuilt in `target`, and the style sheets it asks for in their order.
 * @param {Document} source the chapter as parsed
 * @param {Document} target the page it is shown in
 * @param {ChapterLinks} links
 * @returns {{root: HTMLElement, sheets: ({href: string}|{text: string})[], left: number}} left counts what was not kept
 */
export function cleanChapter(source, target, links) {
  const sheets = [];
  let nodes = 0;
  let left = 0;

  const root = target.createElement('div');
  root.className = 'book-html';
  const body = target.createElement('div');
  body.className = 'book-body';
  root.append(body);

  const html = source.documentElement;
  const sourceBody = [...(html?.children ?? [])].find((n) => n.localName === 'body') ?? null;
  const head = [...(html?.children ?? [])].find((n) => n.localName === 'head') ?? null;
  if (html) copyCommon(html, root, ['book-html']);
  if (sourceBody) copyCommon(sourceBody, body, ['book-body']);

  const collectSheets = (scope) => {
    for (const node of scope.querySelectorAll('*')) {
      if (node.localName === 'style' && (!node.getAttribute('type') || /css/i.test(node.getAttribute('type')))) {
        sheets.push({ text: node.textContent ?? '' });
      } else if (node.localName === 'link' && /(^|\s)stylesheet(\s|$)/i.test(node.getAttribute('rel') ?? '')
        && !/(^|\s)alternate(\s|$)/i.test(node.getAttribute('rel') ?? '')) {
        const href = node.getAttribute('href');
        if (href) sheets.push({ href });
      }
    }
  };
  if (head) collectSheets(head);
  if (sourceBody) collectSheets(sourceBody);

  /** Class, id, language, direction, title and style, each checked. */
  function copyCommon(from, to, extraClasses = []) {
    const classes = [...extraClasses, ...tokens(from.getAttribute('class'), 32)];
    if (classes.length) to.setAttribute('class', classes.join(' '));
    const id = tokens(from.getAttribute('id') ?? (from.localName === 'a' ? from.getAttribute('name') : null), 1)[0];
    if (id) to.setAttribute('id', id);
    const lang = from.getAttribute('lang') ?? from.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'lang');
    if (lang && /^[A-Za-z0-9-]{1,35}$/.test(lang)) to.setAttribute('lang', lang);
    const dir = from.getAttribute('dir');
    if (dir && /^(ltr|rtl|auto)$/i.test(dir)) to.setAttribute('dir', dir.toLowerCase());
    const title = from.getAttribute('title');
    if (title) to.setAttribute('title', title.slice(0, MAX_TEXT_ATTRIBUTE));
    const style = from.getAttribute('style');
    if (style) {
      const clean = cleanDeclarations(style);
      if (clean) to.setAttribute('style', clean);
    }
  }

  function words(node) {
    return target.createTextNode((node.textContent ?? '').slice(0, 100_000));
  }

  function htmlElement(node, depth) {
    const name = node.localName.toLowerCase();
    if (DROPPED.has(name)) { left += 1; return null; }
    if (MEDIA[name]) {
      left += 1;
      const note = target.createElement('span');
      note.className = 'book-not-played';
      note.textContent = `[${MEDIA[name]}]`;
      return note;
    }
    if (name === 'img') return picture(node, node.getAttribute('src'), node.getAttribute('alt'));
    if (name === 'a') return link(node, depth);
    const kept = KEPT.has(name) ? name : RENAMED[name] ?? null;
    if (!kept) return unwrap(node, depth);
    const out = target.createElement(kept);
    copyCommon(node, out);
    if (name === 'center') out.style.textAlign = 'center';
    if (name === 'big') out.style.fontSize = 'larger';
    for (const attribute of ['colspan', 'rowspan', 'span', 'start', 'value', 'width', 'height']) {
      const value = node.getAttribute(attribute);
      if (value && NUMBER.test(value.trim())) out.setAttribute(attribute, value.trim());
    }
    for (const attribute of ['align', 'valign']) {
      const value = node.getAttribute(attribute);
      if (value && ALIGN.test(value.trim())) out.setAttribute(attribute, value.trim());
    }
    if (name === 'ol') {
      if (node.hasAttribute('reversed')) out.setAttribute('reversed', '');
      const type = node.getAttribute('type');
      if (type && /^[1aAiI]$/.test(type)) out.setAttribute('type', type);
    }
    if (name === 'th') {
      const scope = node.getAttribute('scope');
      if (scope && /^(row|col|rowgroup|colgroup)$/.test(scope)) out.setAttribute('scope', scope);
    }
    if (name === 'time' || name === 'data') {
      const value = node.getAttribute(name === 'time' ? 'datetime' : 'value');
      if (value) out.setAttribute(name === 'time' ? 'datetime' : 'value', value.slice(0, 100));
    }
    children(node, out, depth);
    return out;
  }

  /** A picture inside the book, filled in once its bytes are checked; one from outside is never fetched. */
  function picture(node, href, alt) {
    const path = href ? links.picture(href) : null;
    if (!path) {
      left += 1;
      const note = target.createElement('span');
      note.className = 'book-missing';
      note.textContent = `[${alt ? `Picture: ${alt.slice(0, 200)}` : 'A picture that is not in the book'}]`;
      return note;
    }
    const out = target.createElement('img');
    copyCommon(node, out);
    out.dataset.picture = path;
    if (alt) out.setAttribute('alt', alt.slice(0, MAX_TEXT_ATTRIBUTE));
    for (const attribute of ['width', 'height']) {
      const value = node.getAttribute(attribute);
      if (value && NUMBER.test(value.trim())) out.setAttribute(attribute, value.trim());
    }
    return out;
  }

  /** A link inside the book goes to its place when clicked; one to outside is shown with its address and not followed. */
  function link(node, depth) {
    const out = target.createElement('a');
    copyCommon(node, out);
    const href = node.getAttribute('href') ?? node.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
    if (href) {
      const goes = links.link(href);
      if (goes) {
        out.classList.add('book-link');
        out.dataset.chapter = String(goes.chapter);
        out.dataset.fragment = goes.fragment;
        out.setAttribute('role', 'link');
        out.setAttribute('tabindex', '0');
      } else {
        out.classList.add('book-outside');
        out.setAttribute('title', `A link out of the book, not followed: ${href.slice(0, 300)}`);
      }
    }
    children(node, out, depth);
    return out;
  }

  function unwrap(node, depth) {
    const fragment = target.createDocumentFragment();
    // EPUB's switch shows its fallback, the content written for readers without the extension.
    if (node.localName === 'switch') {
      const fallback = [...node.children].find((n) => n.localName === 'default');
      if (fallback) children(fallback, fragment, depth);
      return fragment;
    }
    children(node, fragment, depth);
    return fragment;
  }

  function svg(node, depth) {
    const name = node.localName;
    // A link or a switch keeps its drawing; anything else outside the list goes with what it holds.
    if (name === 'a' || name === 'switch') return unwrap(node, depth);
    if (!SVG_KEPT.has(name)) { left += 1; return null; }
    if (name === 'image') {
      const href = node.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? node.getAttribute('href');
      const path = href ? links.picture(href) : null;
      if (!path) { left += 1; return null; }
      const out = target.createElementNS(SVG, 'image');
      out.setAttribute('data-picture', path);
      for (const attribute of ['x', 'y', 'width', 'height', 'preserveAspectRatio', 'transform']) {
        const value = node.getAttribute(attribute);
        if (value && plainSvgValue(attribute, value)) out.setAttribute(attribute, value);
      }
      return out;
    }
    const out = target.createElementNS(SVG, name);
    for (const attribute of node.attributes) {
      if (attribute.namespaceURI || !SVG_ATTRIBUTES.has(attribute.localName)) continue;
      if (plainSvgValue(attribute.localName, attribute.value)) out.setAttribute(attribute.localName, attribute.value);
    }
    const id = tokens(node.getAttribute('id'), 1)[0];
    if (id) out.setAttribute('id', id);
    const classes = tokens(node.getAttribute('class'), 32);
    if (classes.length) out.setAttribute('class', classes.join(' '));
    children(node, out, depth);
    return out;
  }

  function math(node, depth) {
    const name = node.localName;
    if (name === 'annotation' || name === 'annotation-xml') return null;
    if (!MATH_KEPT.has(name)) return unwrap(node, depth);
    const out = target.createElementNS(MATHML, name);
    for (const attribute of node.attributes) {
      if (attribute.namespaceURI || !MATH_ATTRIBUTES.has(attribute.localName)) continue;
      if (/^[\w\s.#%-]{0,100}$/.test(attribute.value)) out.setAttribute(attribute.localName, attribute.value);
    }
    if (name === 'semantics') {
      // The first child is the formula; the rest are other ways of writing it.
      const first = node.firstElementChild;
      const kept = first ? convert(first, depth + 1) : null;
      if (kept) out.append(kept);
      return out;
    }
    children(node, out, depth);
    return out;
  }

  function convert(node, depth) {
    if (nodes >= MAX_NODES) { left += 1; return null; }
    nodes += 1;
    if (node.nodeType === 3 || node.nodeType === 4) return target.createTextNode(node.data);
    if (node.nodeType !== 1) return null;
    if (depth > MAX_DEPTH) return words(node);
    const ns = node.namespaceURI;
    if (ns === SVG) return svg(node, depth);
    if (ns === MATHML) return math(node, depth);
    if (ns === HTML || ns === null) return htmlElement(node, depth);
    return unwrap(node, depth);
  }

  function children(from, to, depth) {
    for (let child = from.firstChild; child; child = child.nextSibling) {
      const made = convert(child, depth + 1);
      if (made) to.append(made);
    }
  }

  if (sourceBody) children(sourceBody, body, 1);
  else if (html && html.localName !== 'html') {
    // A chapter that is a bare SVG or a fragment is shown as itself.
    const made = convert(html, 1);
    if (made) body.append(made);
  }
  return { root, sheets, left };
}
