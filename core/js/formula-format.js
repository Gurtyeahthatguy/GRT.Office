/**
 * Format › Fonts, Font Size, Spacing, Alignment and Text Mode of the formula editor, as LibreOffice Math has them:
 * kept with each formula, drawn by changing its MathML, and kept in .odt and .odf as Math keeps them in settings.xml.
 */

/** LibreOffice Math's defaults; a formula whose format is all of these keeps none. */
export const FORMAT_DEFAULTS = {
  fonts: {
    variables: { family: '', bold: false, italic: true },
    functions: { family: '', bold: false, italic: false },
    numbers: { family: '', bold: false, italic: false },
    text: { family: '', bold: false, italic: false },
  },
  // Points; 0 follows the text the formula stands in.
  size: 0,
  sizes: { text: 100, indexes: 60, functions: 100, operators: 100, limits: 60 },
  spacing: { superscript: 20, subscript: 20, fractionBar: 5, matrixRows: 3, matrixColumns: 30, lines: 5, left: 0, right: 0, top: 0, bottom: 0 },
  align: 'center',
  textMode: false,
};

export const FONT_KINDS = { variables: 'Variables', functions: 'Functions', numbers: 'Numbers', text: 'Text' };
export const SIZE_KINDS = { text: 'Text', indexes: 'Indexes', functions: 'Functions', operators: 'Operators', limits: 'Limits' };
export const SPACING_KINDS = {
  superscript: ['Indexes', 'Superscript'], subscript: ['Indexes', 'Subscript'], fractionBar: ['Fraction bars', 'Weight'],
  matrixRows: ['Matrices', 'Line spacing'], matrixColumns: ['Matrices', 'Column spacing'], lines: ['Spacing', 'Line spacing'],
  left: ['Borders', 'Left'], right: ['Borders', 'Right'], top: ['Borders', 'Top'], bottom: ['Borders', 'Bottom'],
};

const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : d);
const family = (v) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 80) : '');

/** A format made safe and full, every field present. */
export function fullFormat(o = {}) {
  const d = FORMAT_DEFAULTS;
  const given = o && typeof o === 'object' ? o : {};
  return {
    fonts: Object.fromEntries(Object.keys(d.fonts).map((k) => {
      const f = given.fonts?.[k] ?? {};
      return [k, { family: family(f.family), bold: typeof f.bold === 'boolean' ? f.bold : d.fonts[k].bold, italic: typeof f.italic === 'boolean' ? f.italic : d.fonts[k].italic }];
    })),
    size: clamp(given.size, 0, 96, 0),
    sizes: Object.fromEntries(Object.keys(d.sizes).map((k) => [k, clamp(given.sizes?.[k], 5, 400, d.sizes[k])])),
    spacing: Object.fromEntries(Object.keys(d.spacing).map((k) => [k, clamp(given.spacing?.[k], 0, 1000, d.spacing[k])])),
    align: ['left', 'center', 'right'].includes(given.align) ? given.align : 'center',
    textMode: given.textMode === true,
  };
}

/** A format as a formula keeps it: only what differs from the defaults, or null when nothing does. */
export function cleanFormulaFormat(o) {
  if (!o || typeof o !== 'object') return null;
  const f = fullFormat(o);
  const d = FORMAT_DEFAULTS;
  const out = {};
  const fonts = Object.fromEntries(Object.entries(f.fonts).filter(([k, v]) => v.family || v.bold !== d.fonts[k].bold || v.italic !== d.fonts[k].italic));
  if (Object.keys(fonts).length) out.fonts = fonts;
  if (f.size) out.size = f.size;
  const sizes = Object.fromEntries(Object.entries(f.sizes).filter(([k, v]) => v !== d.sizes[k]));
  if (Object.keys(sizes).length) out.sizes = sizes;
  const spacing = Object.fromEntries(Object.entries(f.spacing).filter(([k, v]) => v !== d.spacing[k]));
  if (Object.keys(spacing).length) out.spacing = spacing;
  if (f.align !== 'center') out.align = f.align;
  if (f.textMode) out.textMode = true;
  return Object.keys(out).length ? out : null;
}

const BIG = /^[∑∏∐∫∬∭∮∯∰⋃⋂⋁⋀⨁⨂⨀⨄⨆]$/u;
const variant = ({ bold, italic }) => (bold && italic ? 'bold-italic' : bold ? 'bold' : italic ? 'italic' : 'normal');

/**
 * The MathML of a formula changed to show its format: fonts and their weight and slant, sizes relative to the base,
 * script shifts, fraction bars, matrix and line spacing, alignment, and text mode.
 * @param {string} mathml
 * @param {Object} format as cleanFormulaFormat gives it
 * @returns {string} MathML, or the input when it does not parse
 */
export function formattedMathml(mathml, format) {
  if (!format) return mathml;
  const f = fullFormat(format);
  let doc;
  try {
    doc = new DOMParser().parseFromString(String(mathml), 'application/xml');
  } catch {
    return mathml;
  }
  const math = doc.documentElement;
  if (!math || math.localName !== 'math' || doc.getElementsByTagName('parsererror').length) return mathml;
  const all = [...math.getElementsByTagName('*')];
  const font = (el, kind) => {
    const spec = f.fonts[kind];
    // TeX's own choice of an upright letter, as \mathrm gives, is kept.
    if (!(kind === 'variables' && el.getAttribute('mathvariant') && el.getAttribute('mathvariant') !== 'italic')) el.setAttribute('mathvariant', variant(spec));
    if (spec.family) el.setAttribute('fontfamily', spec.family);
  };
  const size = (el, percent) => { if (percent !== 100) el.setAttribute('mathsize', `${percent}%`); };
  for (const el of all) {
    const text = el.textContent.trim();
    if (el.localName === 'mi') {
      const fn = text.length > 1;
      font(el, fn ? 'functions' : 'variables');
      if (fn) size(el, f.sizes.functions);
    } else if (el.localName === 'mn') font(el, 'numbers');
    else if (el.localName === 'mtext') { font(el, 'text'); size(el, f.sizes.text); }
    else if (el.localName === 'mo' && BIG.test(text)) size(el, f.sizes.operators);
    else if (el.localName === 'mfrac' && f.spacing.fractionBar !== FORMAT_DEFAULTS.spacing.fractionBar && !el.hasAttribute('linethickness')) el.setAttribute('linethickness', `${f.spacing.fractionBar / 100}em`);
    else if (el.localName === 'mtable') {
      const top = el.parentElement === math || (el.parentElement?.localName === 'mrow' && el.parentElement.parentElement === math && el.parentElement.children.length === 1);
      if (top) {
        el.setAttribute('columnalign', f.align);
        if (f.spacing.lines !== FORMAT_DEFAULTS.spacing.lines) el.setAttribute('rowspacing', `${(0.2 + f.spacing.lines / 100).toFixed(2)}em`);
      } else {
        if (f.spacing.matrixRows !== FORMAT_DEFAULTS.spacing.matrixRows) el.setAttribute('rowspacing', `${(f.spacing.matrixRows / 6).toFixed(2)}em`);
        if (f.spacing.matrixColumns !== FORMAT_DEFAULTS.spacing.matrixColumns) el.setAttribute('columnspacing', `${(f.spacing.matrixColumns / 30).toFixed(2)}em`);
      }
    }
    if (['msup', 'msubsup'].includes(el.localName) && f.spacing.superscript !== FORMAT_DEFAULTS.spacing.superscript) el.setAttribute('superscriptshift', `${(f.spacing.superscript * 1.8 / 100).toFixed(2)}em`);
    if (['msub', 'msubsup'].includes(el.localName) && f.spacing.subscript !== FORMAT_DEFAULTS.spacing.subscript) el.setAttribute('subscriptshift', `${(f.spacing.subscript * 0.75 / 100).toFixed(2)}em`);
    // The limits of a big operator take their own size, relative to the indexes'.
    if (['munder', 'mover', 'munderover', 'msub', 'msup', 'msubsup'].includes(el.localName) && BIG.test(el.firstElementChild?.textContent.trim() ?? '') && f.sizes.limits !== f.sizes.indexes) {
      for (const limit of [...el.children].slice(1)) limit.setAttribute('mathsize', `${Math.round(f.sizes.limits / f.sizes.indexes * 100)}%`);
    }
  }
  // Indexes shrink by their own share of the base, and text mode keeps the formula within a line of text.
  const style = doc.createElementNS(math.namespaceURI, 'mstyle');
  style.setAttribute('scriptsizemultiplier', String(f.sizes.indexes / 100));
  if (f.textMode) style.setAttribute('displaystyle', 'false');
  while (math.firstChild) style.append(math.firstChild);
  math.append(style);
  if (f.textMode) math.removeAttribute('display');
  return new XMLSerializer().serializeToString(math);
}

/** The style the drawn formula's SVG takes: its base size, and the borders round it. */
export function formulaBoxStyle(format) {
  if (!format) return '';
  const f = fullFormat(format);
  const em = (n) => `${(n / 100).toFixed(2)}em`;
  return `${f.size ? `font-size:${f.size}pt;` : ''}padding:${em(f.spacing.top)} ${em(f.spacing.right)} ${em(f.spacing.bottom)} ${em(f.spacing.left)};box-sizing:content-box`;
}

// LibreOffice Math's settings.xml: the formula's format by the names Math gives its properties.

const CONFIG = 'urn:oasis:names:tc:opendocument:xmlns:config:1.0';
const OFFICE = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
const FONT_NAME = { variables: 'Variables', functions: 'Functions', numbers: 'Numbers', text: 'Text' };
const SIZE_NAME = { text: 'Text', indexes: 'Indices', functions: 'Functions', operators: 'Operators', limits: 'Limits' };
const SPACING_NAME = {
  superscript: 'RelativeIndexSuperscript', subscript: 'RelativeIndexSubscript', fractionBar: 'RelativeFractionBarLineWeight',
  matrixRows: 'RelativeMatrixLineSpacing', matrixColumns: 'RelativeMatrixColumnSpacing', lines: 'RelativeLineSpacing',
  left: 'LeftMargin', right: 'RightMargin', top: 'TopMargin', bottom: 'BottomMargin',
};
const ALIGN = { left: 0, center: 1, right: 2 };
const esc = (t) => String(t).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

/** The settings.xml of a formula object, as LibreOffice Math writes one; null when the format is the default. */
export function formulaSettingsXml(format) {
  if (!format) return null;
  const f = fullFormat(format);
  const item = (name, type, value) => `<config:config-item config:name="${name}" config:type="${type}">${esc(value)}</config:config-item>`;
  const items = [
    item('Alignment', 'short', ALIGN[f.align]),
    ...(f.size ? [item('BaseFontHeight', 'short', f.size)] : []),
    item('IsTextMode', 'boolean', f.textMode),
    ...Object.entries(FONT_NAME).flatMap(([k, n]) => [
      ...(f.fonts[k].family ? [item(`FontName${n}`, 'string', f.fonts[k].family)] : []),
      item(`Font${n}IsBold`, 'boolean', f.fonts[k].bold), item(`Font${n}IsItalic`, 'boolean', f.fonts[k].italic),
    ]),
    ...Object.entries(SIZE_NAME).map(([k, n]) => item(`RelativeFontHeight${n}`, 'short', f.sizes[k])),
    ...Object.entries(SPACING_NAME).map(([k, n]) => item(n, 'short', f.spacing[k])),
  ];
  // LibreOffice reads ooo:configuration-settings only when the ooo prefix is declared on the root.
  return `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-settings xmlns:office="${OFFICE}" xmlns:config="${CONFIG}" xmlns:ooo="http://openoffice.org/2004/office" office:version="1.3"><office:settings><config:config-item-set config:name="ooo:configuration-settings">${items.join('')}</config:config-item-set></office:settings></office:document-settings>`;
}

/** A formula's format from its object's settings.xml; null when there is none or it is the default. */
export function readFormulaSettings(text) {
  if (!text) return null;
  let doc;
  try {
    doc = new DOMParser().parseFromString(String(text), 'application/xml');
  } catch {
    return null;
  }
  if (doc.getElementsByTagName('parsererror').length) return null;
  const values = new Map();
  for (const el of doc.getElementsByTagNameNS(CONFIG, 'config-item')) values.set(el.getAttributeNS(CONFIG, 'name'), el.textContent.trim());
  if (!values.size) return null;
  const bool = (name) => (values.has(name) ? values.get(name) === 'true' : undefined);
  const num = (name) => (values.has(name) ? Number(values.get(name)) : undefined);
  const size = num('BaseFontHeight');
  return cleanFormulaFormat({
    fonts: Object.fromEntries(Object.entries(FONT_NAME).map(([k, n]) => [k, { family: LIBREOFFICE_FONTS.has(values.get(`FontName${n}`)) ? '' : values.get(`FontName${n}`) ?? '', bold: bool(`Font${n}IsBold`), italic: bool(`Font${n}IsItalic`) }])),
    // LibreOffice writes its 12 point base even when it was never changed; GRT then follows the text.
    size: size === 12 ? 0 : size,
    sizes: Object.fromEntries(Object.entries(SIZE_NAME).map(([k, n]) => [k, num(`RelativeFontHeight${n}`)])),
    spacing: Object.fromEntries(Object.entries(SPACING_NAME).map(([k, n]) => [k, num(n)])),
    align: Object.keys(ALIGN).find((k) => String(ALIGN[k]) === values.get('Alignment')) ?? 'center',
    textMode: bool('IsTextMode') === true,
  });
}

/** LibreOffice's default font names, read as no family chosen. */
export const LIBREOFFICE_FONTS = new Set(['Liberation Serif', 'Times New Roman', 'OpenSymbol']);
