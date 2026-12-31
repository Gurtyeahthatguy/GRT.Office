/** OpenOffice.org 1.0 XML, .sxw .sxc .sxi .sxd .sxm and their templates, read by turning each part into OpenDocument as LibreOffice does. */

import { Package } from '../package.js';
import { NS, parseXml, escapeText, escapeAttr } from '../xml.js';

/** The namespaces of OpenOffice.org 1.0, by the prefix each has in OpenDocument. */
const FROM = {
  'http://openoffice.org/2000/office': 'office',
  'http://openoffice.org/2000/style': 'style',
  'http://openoffice.org/2000/text': 'text',
  'http://openoffice.org/2000/table': 'table',
  'http://openoffice.org/2000/drawing': 'draw',
  'http://www.w3.org/1999/XSL/Format': 'fo',
  'http://www.w3.org/1999/xlink': 'xlink',
  'http://purl.org/dc/elements/1.1/': 'dc',
  'http://openoffice.org/2000/meta': 'meta',
  'http://openoffice.org/2000/datastyle': 'number',
  'http://openoffice.org/2000/presentation': 'presentation',
  'http://www.w3.org/2000/svg': 'svg',
  'http://openoffice.org/2000/chart': 'chart',
  'http://openoffice.org/2000/dr3d': 'dr3d',
  'http://www.w3.org/1998/Math/MathML': 'math',
  'http://openoffice.org/2000/form': 'form',
  'http://openoffice.org/2000/script': 'script',
  'http://openoffice.org/2001/config': 'config',
  'http://openoffice.org/2001/manifest': 'manifest',
};

const OASIS = 'urn:oasis:names:tc:opendocument:xmlns:';
const TO = {
  office: NS.office, style: NS.style, text: NS.text, table: NS.table, draw: NS.draw, fo: NS.fo, xlink: NS.xlink,
  dc: 'http://purl.org/dc/elements/1.1/', meta: NS.meta, number: NS.number, presentation: NS.presentation, svg: NS.svg,
  chart: `${OASIS}chart:1.0`, dr3d: `${OASIS}dr3d:1.0`, math: 'http://www.w3.org/1998/Math/MathML', form: NS.form,
  script: `${OASIS}script:1.0`, config: `${OASIS}config:1.0`, manifest: NS.manifest,
  ooo: 'http://openoffice.org/2004/office', ooow: 'http://openoffice.org/2004/writer', oooc: 'http://openoffice.org/2004/calc',
};
const DECLARATIONS = Object.entries(TO).map(([prefix, uri]) => ` xmlns:${prefix}="${uri}"`).join('');

/** Each kind of OpenOffice.org 1.0 document: its body in OpenDocument and the media types of both. */
const KINDS = {
  'application/vnd.sun.xml.writer': ['text', 'application/vnd.oasis.opendocument.text'],
  'application/vnd.sun.xml.writer.template': ['text', 'application/vnd.oasis.opendocument.text-template'],
  'application/vnd.sun.xml.writer.global': ['text', 'application/vnd.oasis.opendocument.text-master'],
  'application/vnd.sun.xml.calc': ['spreadsheet', 'application/vnd.oasis.opendocument.spreadsheet'],
  'application/vnd.sun.xml.calc.template': ['spreadsheet', 'application/vnd.oasis.opendocument.spreadsheet-template'],
  'application/vnd.sun.xml.impress': ['presentation', 'application/vnd.oasis.opendocument.presentation'],
  'application/vnd.sun.xml.impress.template': ['presentation', 'application/vnd.oasis.opendocument.presentation-template'],
  'application/vnd.sun.xml.draw': ['drawing', 'application/vnd.oasis.opendocument.graphics'],
  'application/vnd.sun.xml.draw.template': ['drawing', 'application/vnd.oasis.opendocument.graphics-template'],
  'application/vnd.sun.xml.math': ['formula', 'application/vnd.oasis.opendocument.formula'],
  'application/vnd.sun.xml.chart': ['chart', 'application/vnd.oasis.opendocument.chart'],
};
const BY_CLASS = { text: 'application/vnd.sun.xml.writer', spreadsheet: 'application/vnd.sun.xml.calc', presentation: 'application/vnd.sun.xml.impress', drawing: 'application/vnd.sun.xml.draw', chart: 'application/vnd.sun.xml.chart' };
const AS = { text: 'application/vnd.oasis.opendocument.text', spreadsheet: 'application/vnd.oasis.opendocument.spreadsheet', presentation: 'application/vnd.oasis.opendocument.presentation', drawing: 'application/vnd.oasis.opendocument.graphics' };

/** The file extensions of OpenOffice.org 1.0, each with the extension of the OpenDocument format it is read as. */
export const OOO_EXTENSIONS = { sxw: 'odt', stw: 'odt', sxg: 'odt', sxc: 'ods', stc: 'ods', sxi: 'odp', sti: 'odp', sxd: 'odg', std: 'odg', sxm: 'odf' };

/** More elements than this in one part and the file is refused. */
const MAX_ELEMENTS = 4_000_000;

// Text properties, which OpenOffice.org 1.0 kept with the paragraph's in one element.
const FO_TEXT = new Set(['font-variant', 'text-transform', 'color', 'font-family', 'font-size', 'letter-spacing', 'language', 'country', 'font-style', 'text-shadow', 'font-weight', 'hyphenate', 'hyphenation-remain-char-count', 'hyphenation-push-char-count', 'script']);
const STYLE_TEXT = new Set(['use-window-font-color', 'text-outline', 'text-crossing-out', 'text-position', 'font-name', 'font-family-generic', 'font-style-name', 'font-pitch', 'font-charset', 'font-size-rel', 'text-underline', 'text-underline-color', 'font-relief', 'text-emphasize', 'text-combine', 'text-combine-start-char', 'text-combine-end-char', 'text-blinking', 'text-scale', 'text-rotation-angle', 'text-rotation-scale', 'letter-kerning', 'text-autokern']);
const PARAGRAPH = new Set(['fo:text-align', 'fo:text-align-last', 'fo:text-indent', 'fo:line-height', 'style:line-height-at-least', 'style:line-spacing', 'style:font-independent-line-spacing', 'style:justify-single-word', 'style:tab-stop-distance', 'style:punctuation-wrap', 'style:line-break', 'style:text-autospace', 'fo:widows', 'fo:orphans', 'style:auto-text-indent']);
const isText = (name) => {
  const [prefix, local] = name.split(':');
  return (prefix === 'fo' && FO_TEXT.has(local)) || (prefix === 'style' && (STYLE_TEXT.has(local) || /-(asian|complex)$/.test(local))) || (prefix === 'text' && (local === 'display' || local === 'condition'));
};

/** Which properties element an attribute goes to, for the kind of style holding it. */
function bucketOf(kind, name) {
  if (kind === 'text') return 'text';
  if (['drawing-page', 'table', 'table-column', 'table-row', 'section', 'ruby', 'page-layout', 'header-footer'].includes(kind)) return kind;
  if (isText(name)) return 'text';
  if (kind === 'paragraph') return 'paragraph';
  if (kind === 'list-level') return 'list-level';
  if (kind === 'table-cell') return PARAGRAPH.has(name) || name === 'fo:margin-left' ? 'paragraph' : 'table-cell';
  if (kind === 'chart') return /^(draw|svg):/.test(name) ? 'graphic' : 'chart';
  return PARAGRAPH.has(name) ? 'paragraph' : 'graphic';
}

/** The kind of style a properties element's children belong to. */
const childBucket = (kind) => ({ paragraph: 'paragraph', 'list-level': 'list-level', 'table-cell': 'table-cell', chart: 'chart', text: 'text' })[kind] ?? (bucketOf(kind, 'x:x') === 'graphic' ? 'graphic' : kind);

const UNDERLINE = {
  none: ['none'], single: ['solid'], double: ['solid', 'double'], dotted: ['dotted'], dash: ['dash'], 'long-dash': ['long-dash'],
  'dot-dash': ['dot-dash'], 'dot-dot-dash': ['dot-dot-dash'], wave: ['wave'], 'small-wave': ['wave'], 'double-wave': ['wave', 'double'],
  bold: ['solid', null, 'bold'], 'bold-dotted': ['dotted', null, 'bold'], 'bold-dash': ['dash', null, 'bold'], 'bold-long-dash': ['long-dash', null, 'bold'],
  'bold-dot-dash': ['dot-dash', null, 'bold'], 'bold-dot-dot-dash': ['dot-dot-dash', null, 'bold'], 'bold-wave': ['wave', null, 'bold'],
};

/** A properties attribute as OpenDocument names it, perhaps as several. */
function propertyAttributes(kind, name, value) {
  if (name === 'style:text-underline') {
    const [style, type, width] = UNDERLINE[value] ?? ['solid'];
    return [['style:text-underline-style', style], ...(type ? [['style:text-underline-type', type]] : []), ...(style !== 'none' ? [['style:text-underline-width', width ?? 'auto']] : [])];
  }
  if (name === 'style:text-crossing-out') {
    if (value === 'none') return [['style:text-line-through-style', 'none']];
    return [['style:text-line-through-style', 'solid'], ...(value === 'double-line' ? [['style:text-line-through-type', 'double']] : []),
      ...(value === 'thick-line' ? [['style:text-line-through-width', 'bold']] : []), ...(value === 'slash' ? [['style:text-line-through-text', '/']] : value === 'X' ? [['style:text-line-through-text', 'X']] : [])];
  }
  if (name === 'fo:vertical-align' && kind === 'table-cell') return [['style:vertical-align', value]];
  return [[name, value]];
}

/** Elements renamed in OpenDocument, and those it gives a note class. */
const RENAMED = {
  'office:font-decls': 'office:font-face-decls', 'style:font-decl': 'style:font-face', 'style:page-master': 'style:page-layout',
  'text:ordered-list': 'text:list', 'text:unordered-list': 'text:list', 'text:tab-stop': 'text:tab',
  'text:footnote-citation': 'text:note-citation', 'text:endnote-citation': 'text:note-citation',
  'text:footnote-body': 'text:note-body', 'text:endnote-body': 'text:note-body',
};
const NOTES = {
  'text:footnote': ['text:note', 'footnote'], 'text:endnote': ['text:note', 'endnote'],
  'text:footnotes-configuration': ['text:notes-configuration', 'footnote'], 'text:endnotes-configuration': ['text:notes-configuration', 'endnote'],
  'text:footnote-ref': ['text:note-ref', 'footnote'], 'text:endnote-ref': ['text:note-ref', 'endnote'],
};
/** Values OpenDocument moved into its office namespace. */
const VALUES = new Set(['value-type', 'value', 'date-value', 'time-value', 'boolean-value', 'string-value', 'currency']);
/** Objects that stood on the page alone and in OpenDocument sit inside a frame. */
const FRAMED = new Set(['draw:text-box', 'draw:image', 'draw:object', 'draw:object-ole', 'draw:applet', 'draw:plugin', 'draw:floating-frame']);
/** What stays on a framed object rather than going to its frame. */
const INNER = new Set(['xlink:href', 'xlink:type', 'xlink:show', 'xlink:actuate', 'draw:filter-name', 'draw:chain-next-name', 'draw:corner-radius', 'fo:min-height', 'fo:min-width', 'fo:max-height', 'fo:max-width', 'draw:class-id', 'draw:code', 'draw:object', 'draw:archive', 'draw:may-script', 'draw:mime-type', 'draw:frame-name']);

/** Attributes naming a style, whose names OpenDocument writes without spaces. */
const STYLE_REFERENCES = new Set([
  'style:parent-style-name', 'style:next-style-name', 'style:list-style-name', 'style:data-style-name', 'style:master-page-name',
  'style:page-master-name', 'style:apply-style-name', 'text:style-name', 'text:visited-style-name', 'text:main-entry-style-name',
  'text:citation-style-name', 'text:citation-body-style-name', 'text:default-style-name', 'text:master-page-name', 'table:style-name',
  'table:default-cell-style-name', 'draw:style-name', 'draw:text-style-name', 'presentation:style-name', 'draw:master-page-name',
]);
const NAMED_STYLES = /^(style:(style|master-page|page-master)|text:(list-style|outline-style)|number:[a-z-]+-style)$/;

/** A style name as OpenDocument writes it, each character a name cannot hold as its code between underscores. */
export const encodeStyleName = (name) => name.replace(/^[^A-Za-z_\u00C0-\uFFFF]|[^\w.\-\u00B7\u00C0-\uFFFF]/g, (ch) => `_${ch.codePointAt(0).toString(16)}_`);

/** The kind of style whose properties an element holds, as it is entered. */
function kindOf(name, node, current) {
  if (name === 'style:style' || name === 'style:default-style') {
    const family = node.getAttributeNS(FROM_URI.style, 'family') || '';
    return family === 'graphics' ? 'graphic' : family;
  }
  if (name === 'style:page-master') return 'page-layout';
  if (name === 'style:header-style' || name === 'style:footer-style') return 'header-footer';
  if (/^text:(list-level-style-(number|bullet|image)|outline-level-style)$/.test(name)) return 'list-level';
  if (name.startsWith('number:')) return 'text';
  return current;
}
const FROM_URI = Object.fromEntries(Object.entries(FROM).map(([uri, prefix]) => [prefix, uri]));

class Converter {
  constructor(body, notes) {
    this.body = body;
    this.notes = notes;
    this.count = 0;
    this.out = [];
  }

  /** The attributes of an element, with their OpenDocument names, those of no known namespace left out. */
  attributes(node, name) {
    const list = [];
    for (const a of node.attributes) {
      if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) continue;
      const prefix = FROM[a.namespaceURI];
      if (!prefix) continue;
      let key = `${prefix}:${a.localName}`;
      let value = a.value;
      if (key === 'office:class' && name.endsWith(':document-content')) continue;
      if (VALUES.has(a.localName) && ((prefix === 'table' && /^table:(covered-)?table-cell$/.test(name)) || (prefix === 'text' && name.startsWith('text:')))) key = `office:${a.localName}`;
      if (key === 'text:level' && name === 'text:h') key = 'text:outline-level';
      else if (key === 'table:validation-name') key = 'table:content-validation-name';
      else if (key === 'style:family' && value === 'graphics') value = 'graphic';
      else if (key === 'fo:font-family' && name === 'style:font-decl') key = 'svg:font-family';
      else if (key === 'table:formula' && /^=/.test(value)) value = `oooc:${value}`;
      else if (key === 'text:formula' && !/^[a-z]+:/.test(value)) value = `ooow:${value}`;
      else if (key === 'table:condition' && name === 'table:content-validation' && !/^\w+:/.test(value)) value = `oooc:${value}`;
      else if (key === 'xlink:href' && /^#(Pictures\/|\.\/|Object )/.test(value)) value = value.slice(1);
      else if (key === 'style:name' && NAMED_STYLES.test(name)) {
        const encoded = encodeStyleName(value);
        list.push([key, encoded]);
        if (encoded !== value) list.push(['style:display-name', value]);
        continue;
      } else if (STYLE_REFERENCES.has(key)) value = encodeStyleName(value);
      list.push([key === 'style:page-master-name' ? 'style:page-layout-name' : key, value]);
    }
    return list;
  }

  open(name, attrs, empty = false) {
    if ((this.count += 1) > MAX_ELEMENTS) throw new Error('This document has too many parts to open');
    let out = `<${name}`;
    if (this.count === 1) out += DECLARATIONS;
    for (const [key, value] of attrs) out += ` ${key}="${escapeAttr(value)}"`;
    this.out.push(empty ? `${out}/>` : `${out}>`);
  }

  close(name) {
    this.out.push(`</${name}>`);
  }

  children(node, kind, parent) {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3 || child.nodeType === 4) this.out.push(escapeText(child.data));
      else if (child.nodeType === 1) this.element(child, kind, parent);
    }
  }

  element(node, kind, parent) {
    const prefix = FROM[node.namespaceURI];
    if (!prefix) return;
    const source = `${prefix}:${node.localName}`;
    if (source === 'office:script' || prefix === 'script') {
      if (node.firstElementChild) this.notes.add('Macros, never run and not kept');
      return;
    }
    if (source === 'office:events') {
      if (node.firstElementChild) this.notes.add('Actions set to run on events, never run');
      return;
    }
    if (source === 'style:properties') {
      this.properties(node, kind);
      return;
    }
    const inner = kindOf(source, node, kind);
    let attrs = this.attributes(node, source);

    if (FRAMED.has(source) && parent !== 'draw:frame') {
      // The frame takes the place and the style, the object inside keeps what is its own.
      this.open('draw:frame', attrs.filter(([key]) => !INNER.has(key)));
      this.open(source, attrs.filter(([key]) => INNER.has(key)), !node.firstChild);
      if (!node.firstChild) {
        this.close('draw:frame');
        return;
      }
      const later = [];
      for (let child = node.firstChild; child; child = child.nextSibling) {
        const childName = child.nodeType === 1 ? `${FROM[child.namespaceURI]}:${child.localName}` : '';
        if (source !== 'draw:text-box' && /^(svg:desc|svg:title|draw:contour-polygon|draw:contour-path|draw:image-map)$/.test(childName)) later.push(child);
        else if (child.nodeType === 3 || child.nodeType === 4) this.out.push(escapeText(child.data));
        else if (child.nodeType === 1) this.element(child, inner, source);
      }
      this.close(source);
      for (const child of later) this.element(child, inner, 'draw:frame');
      this.close('draw:frame');
      return;
    }

    let name = RENAMED[source] ?? source;
    const note = NOTES[source];
    if (note) {
      name = note[0];
      attrs = [['text:note-class', note[1]], ...attrs];
    }
    if (source === 'office:annotation' || source === 'office:change-info') {
      // The author and the time moved from attributes to elements of their own.
      const who = attrs.find(([key]) => key === 'office:author' || key === 'office:chg-author')?.[1];
      const when = attrs.find(([key]) => key === 'office:create-date' || key === 'office:chg-date-time')?.[1];
      this.open(name, attrs.filter(([key]) => !/^office:(author|create-date|create-date-string|chg-author|chg-date-time)$/.test(key)));
      if (who) this.out.push(`<dc:creator>${escapeText(who)}</dc:creator>`);
      if (when) this.out.push(`<dc:date>${escapeText(when)}</dc:date>`);
      this.children(node, inner, source);
      this.close(name);
      return;
    }
    if (source === 'office:body' && this.body) {
      this.open(name, attrs);
      this.open(`office:${this.body}`, []);
      this.children(node, inner, `office:${this.body}`);
      this.close(`office:${this.body}`);
      this.close(name);
      return;
    }
    if (!node.firstChild) {
      this.open(name, attrs, true);
      return;
    }
    this.open(name, attrs);
    this.children(node, inner, source);
    this.close(name);
  }

  /** One properties element split into those OpenDocument has for each kind of property. */
  properties(node, kind) {
    const buckets = new Map();
    const put = (bucket, item) => {
      if (!buckets.has(bucket)) buckets.set(bucket, { attrs: [], children: [] });
      buckets.get(bucket)[Array.isArray(item) ? 'attrs' : 'children'].push(item);
    };
    for (const [key, value] of this.attributes(node, 'style:properties')) {
      const bucket = bucketOf(kind, key);
      for (const pair of propertyAttributes(kind, key, value)) put(bucket, pair);
    }
    for (let child = node.firstElementChild; child; child = child.nextElementSibling) {
      const name = `${FROM[child.namespaceURI]}:${child.localName}`;
      put(name === 'style:tab-stops' || name === 'style:drop-cap' ? (kind === 'table-cell' || childBucket(kind) === 'graphic' ? 'paragraph' : childBucket(kind)) : childBucket(kind), child);
    }
    const order = ['graphic', 'drawing-page', 'page-layout', 'header-footer', 'table', 'table-column', 'table-row', 'table-cell', 'section', 'ruby', 'chart', 'list-level', 'paragraph', 'text'];
    for (const bucket of order) {
      const held = buckets.get(bucket);
      if (!held) continue;
      const name = `style:${bucket}-properties`;
      if (!held.children.length) {
        this.open(name, held.attrs, true);
        continue;
      }
      this.open(name, held.attrs);
      for (const child of held.children) this.element(child, kind, name);
      this.close(name);
    }
  }
}

/**
 * One XML part of an OpenOffice.org 1.0 file as OpenDocument.
 * @param {string} text the part
 * @param {?string} body what the document's body holds in OpenDocument: text, spreadsheet, presentation, drawing or chart
 * @param {Set<string>} notes where what was left out is said
 */
export function oooPartAsOdf(text, body = null, notes = new Set()) {
  const doc = parseXml(text.replace(/<!DOCTYPE[^[>]*>/i, ''), 'The OpenOffice.org document');
  const converter = new Converter(body, notes);
  converter.element(doc.documentElement, '', '');
  if (!converter.out.length) throw new Error('This is not an OpenOffice.org document');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${converter.out.join('')}`;
}

/** The kind of OpenOffice.org 1.0 document a package is, or null. */
export function oooKind(pkg) {
  const mimetype = pkg.text('mimetype')?.trim();
  if (mimetype && KINDS[mimetype]) return mimetype;
  const content = pkg.text('content.xml') ?? '';
  if (!/xmlns:office="http:\/\/openoffice\.org\/2000\/office"/.test(content.slice(0, 4000)) && !/<math:math\b/.test(content.slice(0, 4000))) return null;
  if (/<math:math\b/.test(content.slice(0, 4000))) return 'application/vnd.sun.xml.math';
  return BY_CLASS[/office:class="([a-z-]+)"/.exec(content.slice(0, 4000))?.[1]] ?? null;
}

const utf8 = new TextEncoder();

/**
 * An OpenOffice.org 1.0 package as an OpenDocument one, with what was left out of it.
 * @param {Package} pkg
 * @param {{as?: 'presentation'}} options a drawing can be read as a presentation, as Impress opens one
 * @returns {{pkg: Package, notes: Set<string>, kind: string}}
 */
export function oooAsOdf(pkg, { as = null } = {}) {
  const mimetype = oooKind(pkg);
  if (!mimetype) throw new Error('This is not an OpenOffice.org 1.0 document');
  if ((pkg.text('META-INF/manifest.xml') ?? '').includes('encryption-data')) {
    throw new Error('This document is protected with a password, which GRT cannot open');
  }
  let [body, odfType] = KINDS[mimetype];
  if (as && body !== as) {
    body = as;
    odfType = AS[as];
  }
  const notes = new Set();
  const entries = new Map();
  for (const name of pkg.names) {
    const bytes = pkg.bytes(name);
    if (name === 'mimetype') {
      entries.set(name, utf8.encode(odfType));
    } else if (/^(?:[^/]+\/)?(content|styles|meta|settings)\.xml$/.test(name) || name === 'META-INF/manifest.xml') {
      // An object inside, a chart or a formula, says what it is in its own content.
      const folder = name.includes('/') && name !== 'META-INF/manifest.xml';
      const text = pkg.text(name);
      const own = folder ? /office:class="(chart|text|spreadsheet|drawing|presentation)"/.exec(text.slice(0, 4000))?.[1] ?? null : body;
      let converted = oooPartAsOdf(text, /content\.xml$/.test(name) ? own : null, notes);
      if (name === 'META-INF/manifest.xml') converted = converted.replace(/application\/vnd\.sun\.xml\.[a-z.]+/g, (type) => (type === mimetype ? odfType : KINDS[type]?.[1] ?? type));
      entries.set(name, utf8.encode(converted));
    } else {
      entries.set(name, bytes);
    }
  }
  if (!entries.has('mimetype')) entries.set('mimetype', utf8.encode(odfType));
  const odf = new Package(entries, pkg.damage, null);
  return { pkg: odf, notes, kind: body };
}

/**
 * An OpenOffice.org 1.0 file read by the reader of its OpenDocument format, what the change left out added to its losses.
 * @param {Package} pkg
 * @param {(odf: Package) => Object} reader readOdt, readOds, readOdp or readOdg
 */
export async function readOoo(pkg, reader, options = {}) {
  const { pkg: odf, notes } = oooAsOdf(pkg, options);
  const result = await reader(odf);
  for (const note of notes) result.losses?.add(note);
  return result;
}
