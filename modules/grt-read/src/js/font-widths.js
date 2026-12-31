/** How wide the characters of a page's fonts are, so redaction knows where each word is drawn. */

import {
  PDFName, PDFDict, PDFArray, PDFNumber, PDFStream, StandardFontEmbedder, StandardFonts,
} from '../vendor/pdf-lib.esm.js';

const N = (name) => PDFName.of(name);
const cp1252 = new TextDecoder('windows-1252');

/** The standard font a font without widths stands for, by its name; null when there is none. */
function standardFont(name) {
  const plain = String(name ?? '').replace(/^[A-Z]{6}\+/, '');
  const family = /^courier/i.test(plain) ? 'Courier' : /^(helvetica|arial)/i.test(plain) ? 'Helvetica' : /^times/i.test(plain) ? 'Times' : null;
  if (!family) return null;
  const style = `${/bold/i.test(plain) ? 'Bold' : ''}${/italic|oblique/i.test(plain) ? (family === 'Times' ? 'Italic' : 'Oblique') : ''}`;
  return StandardFontEmbedder.for(StandardFonts[`${family === 'Times' ? 'TimesRoman' : family}${style}`]);
}

/** Sums what each character may measure, between a least and a most. */
function measureEach(codes, widthOf) {
  let least = 0;
  let most = 0;
  let likely = 0;
  for (const code of codes) {
    const width = widthOf(code);
    const [low, high] = Array.isArray(width) ? width : [width, width];
    least += Math.min(low, high);
    most += Math.max(low, high);
    likely += (low + high) / 2;
  }
  return { count: codes.length, least, most, likely };
}

const bytesOf = (shown) => Array.from(shown, (c) => c.charCodeAt(0));
const spacesIn = (shown) => (shown.match(/ /g) ?? []).length;
const numberIn = (context, value) => { const n = context.lookup(value); return n instanceof PDFNumber ? n.asNumber() : null; };

function simpleFont(context, font) {
  const get = (key) => context.lookup(font.get(N(key)));
  const type3 = get('Subtype') === N('Type3');
  const matrix = get('FontMatrix');
  const scale = type3 && matrix instanceof PDFArray ? Math.abs(numberIn(context, matrix.get(0)) ?? 0.001) : 0.001;
  const widths = get('Widths');
  const first = numberIn(context, font.get(N('FirstChar'))) ?? 0;
  let widthOf;
  let top = 0.9;
  if (widths instanceof PDFArray) {
    const list = widths.asArray().map((value) => numberIn(context, value));
    // A character without a width may be drawn with the one its font program gives.
    widthOf = (code) => { const width = list[code - first]; return typeof width === 'number' ? width * scale : [0, 1.2]; };
    // Type 3 letters are drawings of any size: their box is guessed from the widest of them.
    if (type3) top = Math.max(1.2, 1.5 * Math.max(0, ...list.map((w) => Math.abs(w ?? 0) * scale)));
  } else {
    const standard = standardFont(get('BaseFont')?.decodeText?.());
    if (!standard) return null;
    const encoding = get('Encoding');
    const renamed = new Set();
    if (encoding instanceof PDFDict) {
      const differences = context.lookup(encoding.get(N('Differences')));
      let code = 0;
      for (const each of differences instanceof PDFArray ? differences.asArray() : []) {
        const number = numberIn(context, each);
        if (number === null) { renamed.add(code); code += 1; } else code = number;
      }
    }
    widthOf = (code) => {
      if (renamed.has(code)) return [0, 1.2];
      try { return standard.widthOfTextAtSize(cp1252.decode(Uint8Array.of(code)), 1); } catch { return [0, 1.2]; }
    };
  }
  return { vertical: false, top, bottom: type3 ? -top : -0.3, measure: (shown) => ({ ...measureEach(bytesOf(shown), widthOf), spaces: spacesIn(shown) }) };
}

function compositeFont(context, font) {
  const descendants = context.lookup(font.get(N('DescendantFonts')));
  const descendant = descendants instanceof PDFArray ? context.lookup(descendants.get(0)) : null;
  if (!(descendant instanceof PDFDict)) return null;
  const encoding = context.lookup(font.get(N('Encoding')));
  const encodingName = encoding instanceof PDFName ? encoding.decodeText() : '';
  const vertical = /-V$/.test(encodingName) || (encoding instanceof PDFStream && numberIn(context, encoding.dict.get(N('WMode'))) === 1);

  // By character number, across a line, or down it for vertical writing.
  const list = context.lookup(descendant.get(N(vertical ? 'W2' : 'W')));
  const usual = context.lookup(descendant.get(N(vertical ? 'DW2' : 'DW')));
  const fallback = vertical ? (usual instanceof PDFArray ? numberIn(context, usual.get(1)) : null) ?? -1000 : (usual instanceof PDFNumber ? usual.asNumber() : 1000);
  const step = vertical ? 3 : 1;
  const own = new Map();
  const ranges = [];
  const items = list instanceof PDFArray ? list.asArray() : [];
  for (let i = 0; i + 1 < items.length;) {
    const from = numberIn(context, items[i]) ?? 0;
    const next = context.lookup(items[i + 1]);
    if (next instanceof PDFArray) {
      next.asArray().forEach((value, k) => { if (k % step === 0) own.set(from + k / step, numberIn(context, value) ?? fallback); });
      i += 2;
    } else {
      ranges.push([from, numberIn(context, items[i + 1]) ?? from, numberIn(context, items[i + 2]) ?? fallback]);
      i += 2 + step;
    }
  }
  const widthOf = (cid) => (own.get(cid) ?? ranges.find(([a, b]) => cid >= a && cid <= b)?.[2] ?? fallback) / 1000;

  if (/^Identity-[HV]$/.test(encodingName)) {
    return {
      vertical, top: 0.9, bottom: -0.3,
      measure: (shown) => {
        const codes = [];
        for (let i = 0; i < shown.length; i += 2) codes.push(shown.charCodeAt(i) * 256 + (shown.charCodeAt(i + 1) || 0));
        return { ...measureEach(codes, widthOf), spaces: 0 };
      },
    };
  }
  // Another encoding is not read: a character takes one to four bytes and is as wide as any of the font.
  const each = [...own.values(), ...ranges.map((r) => r[2]), fallback].map((w) => w / 1000);
  const extremes = each.reduce(([a, b], w) => [Math.min(a, w), Math.max(b, w)], [0, 0]);
  return {
    vertical, top: 0.9, bottom: -0.3,
    measure: (shown) => ({
      count: shown.length, spaces: spacesIn(shown), least: shown.length * extremes[0], most: shown.length * extremes[1], likely: (shown.length * fallback) / 2000,
    }),
  };
}

/**
 * How to measure text in a font: null when its widths cannot be told.
 * @param {import('pdf-lib').PDFContext} context
 * @returns {?{vertical: boolean, top: number, bottom: number, measure: (shown: string) => {count: number, spaces: number, least: number, most: number, likely: number}}}
 */
export function fontMeasure(context, value) {
  const font = context.lookup(value);
  if (!(font instanceof PDFDict)) return null;
  return context.lookup(font.get(N('Subtype'))) === N('Type0') ? compositeFont(context, font) : simpleFont(context, font);
}
