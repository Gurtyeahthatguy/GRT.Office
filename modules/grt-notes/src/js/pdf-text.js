/** The characters of a PDF page and where each stands, read from its content with pdf-lib, for the text under a highlight. */

import {
  PDFName, PDFDict, PDFArray, PDFNumber, PDFRawStream, PDFRef, PDFString, PDFHexString, StandardFontEmbedder, decodePDFRawStream, pdfDocEncodingDecode,
} from '../vendor/pdf-lib.esm.js';

/** What one page may cost: its content unpacked, the tokens read, the characters kept, and forms inside forms. */
export const PAGE_LIMITS = { bytes: 32 * 1024 * 1024, tokens: 5_000_000, glyphs: 200_000, depth: 8, forms: 500 };

// Reading PDF objects

/** A name's text; a name too long for pdf-lib to read without running out of stack is no name. */
export const nameOf = (value) => (value instanceof PDFName && value.asString().length <= 512 ? value.decodeText() : null);
export const numberOf = (value) => (value instanceof PDFNumber && Number.isFinite(value.asNumber()) ? value.asNumber() : null);

/** An object, followed through references. */
export const resolved = (context, value) => (value instanceof PDFRef ? context.lookup(value) : value);

/** A dictionary entry, followed through a reference. */
export const entry = (context, dict, key) => (dict instanceof PDFDict ? resolved(context, dict.get(PDFName.of(key))) : undefined);

/** An array of numbers, each finite, or null; at most so many are read. */
export function numbersOf(context, value, max = 100_000) {
  const array = resolved(context, value);
  if (!(array instanceof PDFArray) || array.size() > max) return null;
  const out = [];
  for (let i = 0; i < array.size(); i += 1) {
    const n = numberOf(resolved(context, array.get(i)));
    if (n === null) return null;
    out.push(n);
  }
  return out;
}

const UTF16 = new TextDecoder('utf-16be');
const UTF8 = new TextDecoder('utf-8');

/** A text string of the file: its PDFDocEncoding, UTF-16 or UTF-8 read, control characters taken out, cut to a length. */
export function textOf(value, max = 10_000) {
  if (!(value instanceof PDFString || value instanceof PDFHexString)) return '';
  let text;
  try {
    // Cut before reading: pdf-lib's own reading of a long string runs out of stack.
    const bytes = value.asBytes().subarray(0, max * 4 + 4);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) text = UTF16.decode(bytes.subarray(2, bytes.length - (bytes.length % 2)));
    else if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) text = UTF8.decode(bytes.subarray(3));
    else text = pdfDocEncodingDecode(bytes.subarray(0, max + 1));
  } catch {
    return '';
  }
  return String(text).slice(0, max * 2).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').slice(0, max);
}

// Unpacking streams

/** A stream's bytes unpacked by pdf-lib, which stops at the limit, so a small stream that unpacks to gigabytes costs no more than the limit. */
export function streamBytes(context, stream, limit = PAGE_LIMITS.bytes) {
  if (!(stream instanceof PDFRawStream) || limit <= 0) return new Uint8Array(0);
  let out;
  if (!entry(context, stream.dict, 'Filter')) out = stream.contents;
  else {
    try {
      out = decodePDFRawStream(stream).getBytes(limit + 1);
    } catch {
      return new Uint8Array(0);
    }
  }
  if (out.length > limit) throw new Error('A page of this PDF unpacks to more than GRT reads');
  return out;
}

// The content syntax

const isWhite = (b) => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09 || b === 0x0c || b === 0x00;
const isDelimiter = (b) => b === 0x28 || b === 0x29 || b === 0x3c || b === 0x3e || b === 0x5b || b === 0x5d || b === 0x7b || b === 0x7d || b === 0x2f || b === 0x25;
const isRegular = (b) => !isWhite(b) && !isDelimiter(b);
const HEX = (b) => (b >= 0x30 && b <= 0x39 ? b - 0x30 : b >= 0x41 && b <= 0x46 ? b - 55 : b >= 0x61 && b <= 0x66 ? b - 87 : -1);
const LATIN = new TextDecoder('latin1');

/** Where the `EI` that ends an inline picture is, from its `ID`. */
function inlineImageEnd(bytes, from) {
  let i = from;
  while (i + 1 < bytes.length && !(bytes[i] === 0x49 && bytes[i + 1] === 0x44 && isWhite(bytes[i + 2] ?? 0x20))) i += 1;
  for (i += 3; i + 1 < bytes.length; i += 1) {
    if (bytes[i] === 0x45 && bytes[i + 1] === 0x49 && isWhite(bytes[i - 1]) && (i + 2 >= bytes.length || isWhite(bytes[i + 2]))) return i + 2;
  }
  return bytes.length;
}

/**
 * Reads content or a CMap, handing each operator its operands: numbers, names as {name}, strings as bytes, arrays.
 * @param {{tokens: number}} budget counted down, and the reading stops when it runs out
 */
export function readOperators(bytes, onOperator, budget = { tokens: PAGE_LIMITS.tokens }) {
  const n = bytes.length;
  let i = 0;
  let operands = [];
  const arrays = [];
  const add = (value) => {
    const into = arrays.length ? arrays[arrays.length - 1] : operands;
    if (into.length < 100_000) into.push(value);
  };
  while (i < n) {
    budget.tokens -= 1;
    if (budget.tokens < 0) throw new Error('A page of this PDF has more in it than GRT reads');
    const b = bytes[i];
    if (isWhite(b)) { i += 1; continue; }
    if (b === 0x25) {
      while (i < n && bytes[i] !== 0x0a && bytes[i] !== 0x0d) i += 1;
      continue;
    }
    if (b === 0x28) {
      const out = [];
      let depth = 1;
      i += 1;
      while (i < n && depth > 0) {
        const c = bytes[i];
        if (c === 0x5c) {
          const e = bytes[i + 1];
          i += 2;
          if (e === 0x6e) out.push(0x0a);
          else if (e === 0x72) out.push(0x0d);
          else if (e === 0x74) out.push(0x09);
          else if (e === 0x62) out.push(0x08);
          else if (e === 0x66) out.push(0x0c);
          else if (e >= 0x30 && e <= 0x37) {
            let value = e - 0x30;
            for (let k = 0; k < 2 && bytes[i] >= 0x30 && bytes[i] <= 0x37; k += 1) value = value * 8 + bytes[i++] - 0x30;
            out.push(value & 0xff);
          } else if (e === 0x0d) {
            if (bytes[i] === 0x0a) i += 1;
          } else if (e !== 0x0a && e !== undefined) out.push(e);
          continue;
        }
        if (c === 0x28) depth += 1;
        else if (c === 0x29 && --depth === 0) { i += 1; break; }
        out.push(c);
        i += 1;
      }
      add(Uint8Array.from(out));
      continue;
    }
    if (b === 0x3c) {
      if (bytes[i + 1] === 0x3c) {
        // A dictionary, as marked content and inline pictures carry: skipped whole, strings and nesting heeded.
        let depth = 0;
        while (i < n) {
          if (bytes[i] === 0x3c && bytes[i + 1] === 0x3c) { depth += 1; i += 2; } else if (bytes[i] === 0x3e && bytes[i + 1] === 0x3e) { depth -= 1; i += 2; if (depth === 0) break; } else if (bytes[i] === 0x28) {
            let inner = 1;
            for (i += 1; i < n && inner > 0; i += 1) {
              if (bytes[i] === 0x5c) i += 1;
              else if (bytes[i] === 0x28) inner += 1;
              else if (bytes[i] === 0x29) inner -= 1;
            }
          } else i += 1;
        }
        add({ dict: true });
        continue;
      }
      const out = [];
      let high = -1;
      for (i += 1; i < n && bytes[i] !== 0x3e; i += 1) {
        const v = HEX(bytes[i]);
        if (v < 0) continue;
        if (high < 0) high = v;
        else { out.push(high * 16 + v); high = -1; }
      }
      if (high >= 0) out.push(high * 16);
      i += 1;
      add(Uint8Array.from(out));
      continue;
    }
    if (b === 0x5b) {
      if (arrays.length < 32) arrays.push([]);
      i += 1;
      continue;
    }
    if (b === 0x5d) {
      i += 1;
      const done = arrays.pop();
      if (done) add(done);
      continue;
    }
    if (b === 0x2f) {
      const start = (i += 1);
      while (i < n && isRegular(bytes[i])) i += 1;
      add({ name: LATIN.decode(bytes.subarray(start, i)).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) });
      continue;
    }
    if ((b >= 0x30 && b <= 0x39) || b === 0x2b || b === 0x2d || b === 0x2e) {
      const start = i;
      i += 1;
      while (i < n && ((bytes[i] >= 0x30 && bytes[i] <= 0x39) || bytes[i] === 0x2e)) i += 1;
      const value = Number.parseFloat(LATIN.decode(bytes.subarray(start, i)));
      add(Number.isFinite(value) ? value : 0);
      continue;
    }
    if (b === 0x29 || b === 0x3e || b === 0x7b || b === 0x7d) { i += 1; continue; }
    const start = i;
    while (i < n && isRegular(bytes[i])) i += 1;
    if (i === start) { i += 1; continue; }
    const word = LATIN.decode(bytes.subarray(start, i));
    if (word === 'true' || word === 'false') { add(word === 'true'); continue; }
    if (word === 'null') { add(null); continue; }
    if (word === 'BI') {
      i = inlineImageEnd(bytes, i);
      operands = [];
      arrays.length = 0;
      continue;
    }
    onOperator(word, operands);
    operands = [];
    arrays.length = 0;
  }
}

// CMaps: codes to Unicode, and the lengths codes have

const utf16 = (bytes) => {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  return out;
};
const codeOf = (bytes) => bytes.reduce((code, b) => code * 256 + b, 0);

/**
 * A CMap read: its code ranges, and its mappings to text or to CIDs.
 * @returns {{spaces: {length: number, low: number, high: number}[], chars: Map<number, string|number>, ranges: {low: number, high: number, start: string|number}[]}}
 */
export function readCMap(bytes) {
  const map = { spaces: [], chars: new Map(), ranges: [] };
  const budget = { tokens: 2_000_000 };
  try {
    readOperators(bytes, (operator, operands) => {
      if (operator === 'endcodespacerange') {
        for (let k = 0; k + 1 < operands.length && map.spaces.length < 64; k += 2) {
          const [low, high] = [operands[k], operands[k + 1]];
          if (low instanceof Uint8Array && high instanceof Uint8Array && low.length === high.length && low.length >= 1 && low.length <= 4) {
            map.spaces.push({ length: low.length, low: codeOf(low), high: codeOf(high) });
          }
        }
      } else if (operator === 'endbfchar' || operator === 'endcidchar') {
        for (let k = 0; k + 1 < operands.length && map.chars.size < 65_536; k += 2) {
          if (!(operands[k] instanceof Uint8Array)) continue;
          const target = operator === 'endcidchar' ? operands[k + 1] : operands[k + 1] instanceof Uint8Array ? utf16(operands[k + 1]) : null;
          if (target !== null && target !== undefined) map.chars.set(codeOf(operands[k]), target);
        }
      } else if (operator === 'endbfrange' || operator === 'endcidrange') {
        for (let k = 0; k + 2 < operands.length && map.ranges.length < 10_000; k += 3) {
          const [low, high, start] = [operands[k], operands[k + 1], operands[k + 2]];
          if (!(low instanceof Uint8Array) || !(high instanceof Uint8Array)) continue;
          const [from, to] = [codeOf(low), codeOf(high)];
          if (to < from || to - from > 65_535) continue;
          if (Array.isArray(start)) {
            start.slice(0, to - from + 1).forEach((piece, j) => {
              if (piece instanceof Uint8Array && map.chars.size < 65_536) map.chars.set(from + j, utf16(piece));
            });
          } else if (operator === 'endcidrange' ? typeof start === 'number' : start instanceof Uint8Array) {
            map.ranges.push({ low: from, high: to, start: operator === 'endcidrange' ? start : utf16(start) });
          }
        }
      }
    }, budget);
  } catch {
    // A CMap that runs on is read as far as it went.
  }
  map.ranges.sort((a, b) => a.low - b.low);
  return map;
}

/** What a CMap maps a code to, or undefined. */
function mapped(map, code) {
  if (map.chars.has(code)) return map.chars.get(code);
  if (map.ranges.length === 0) return undefined;
  // The last range starting at or before the code, found by halving, and a few before it in case ranges overlap.
  let [low, high] = [0, map.ranges.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (map.ranges[middle].low <= code) low = middle;
    else high = middle - 1;
  }
  for (let i = low; i >= 0 && i > low - 8; i -= 1) {
    const range = map.ranges[i];
    if (code < range.low || code > range.high) continue;
    if (typeof range.start === 'number') return range.start + (code - range.low);
    // The last character counts on through the range, as the format says.
    const text = range.start;
    return text.slice(0, -1) + String.fromCharCode((text.charCodeAt(text.length - 1) || 0) + (code - range.low));
  }
  return undefined;
}

/** Splits shown bytes into codes by a CMap's ranges, or into codes of one length. */
function splitCodes(bytes, spaces, fixed) {
  const out = [];
  for (let i = 0; i < bytes.length;) {
    let length = fixed;
    if (!length) {
      length = 0;
      for (let size = 1; size <= 4 && !length; size += 1) {
        if (i + size > bytes.length) break;
        const code = codeOf(bytes.subarray(i, i + size));
        if (spaces.some((s) => s.length === size && code >= s.low && code <= s.high)) length = size;
      }
      if (!length) length = Math.min(...spaces.map((s) => s.length), 4);
    }
    out.push({ code: codeOf(bytes.subarray(i, i + length)), single: length === 1 });
    i += length;
  }
  return out;
}

// Glyph names and the simple encodings

const NAMES = new Map();
const WIN_ANSI = new Map();
const SYMBOLIC = { Symbol: new Map(), ZapfDingbats: new Map() };
for (const [fontName, table] of [['Helvetica', WIN_ANSI], ['Symbol', SYMBOLIC.Symbol], ['ZapfDingbats', SYMBOLIC.ZapfDingbats]]) {
  for (const [point, [code, name]] of Object.entries(StandardFontEmbedder.for(fontName).encoding.unicodeMappings)) {
    if (!table.has(code)) table.set(code, String.fromCodePoint(Number(point)));
    if (!NAMES.has(name)) NAMES.set(name, String.fromCodePoint(Number(point)));
  }
}
for (const [name, point] of Object.entries({
  fi: 0xfb01, fl: 0xfb02, ff: 0xfb00, ffi: 0xfb03, ffl: 0xfb04, fraction: 0x2044, dotlessi: 0x131, Lslash: 0x141, lslash: 0x142,
  ogonek: 0x2db, hungarumlaut: 0x2dd, ring: 0x2da, dotaccent: 0x2d9, breve: 0x2d8, caron: 0x2c7, minus: 0x2212, nbspace: 0xa0,
  sfthyphen: 0xad, quotesingle: 0x27, grave: 0x60, hyphen: 0x2d, space: 0x20,
})) if (!NAMES.has(name)) NAMES.set(name, String.fromCodePoint(point));

/** Adobe's StandardEncoding, where it differs from ASCII. */
const STANDARD = new Map([[0x27, 'quoteright'], [0x60, 'quoteleft'], ...Object.entries({
  161: 'exclamdown', 162: 'cent', 163: 'sterling', 164: 'fraction', 165: 'yen', 166: 'florin', 167: 'section', 168: 'currency',
  169: 'quotesingle', 170: 'quotedblleft', 171: 'guillemotleft', 172: 'guilsinglleft', 173: 'guilsinglright', 174: 'fi', 175: 'fl',
  177: 'endash', 178: 'dagger', 179: 'daggerdbl', 180: 'periodcentered', 182: 'paragraph', 183: 'bullet', 184: 'quotesinglbase',
  185: 'quotedblbase', 186: 'quotedblright', 187: 'guillemotright', 188: 'ellipsis', 189: 'perthousand', 191: 'questiondown',
  193: 'grave', 194: 'acute', 195: 'circumflex', 196: 'tilde', 197: 'macron', 198: 'breve', 199: 'dotaccent', 200: 'dieresis',
  202: 'ring', 203: 'cedilla', 205: 'hungarumlaut', 206: 'ogonek', 207: 'caron', 208: 'emdash', 225: 'AE', 227: 'ordfeminine',
  232: 'Lslash', 233: 'Oslash', 234: 'OE', 235: 'ordmasculine', 241: 'ae', 245: 'dotlessi', 248: 'lslash', 249: 'oslash',
  250: 'oe', 251: 'germandbls',
}).map(([code, name]) => [Number(code), name])]);

/** The character a glyph name stands for: Adobe's names, uniXXXX, uXXXX, and names with a suffix such as a.sc. */
export function glyphText(name) {
  const plain = String(name ?? '').split('.')[0];
  if (NAMES.has(plain)) return NAMES.get(plain);
  const uni = /^uni([0-9A-Fa-f]{4})+$/.exec(plain) ? plain.slice(3).match(/.{4}/g).map((h) => String.fromCharCode(parseInt(h, 16))).join('') : null;
  if (uni) return uni;
  const u = /^u([0-9A-Fa-f]{4,6})$/.exec(plain);
  if (u && Number.parseInt(u[1], 16) <= 0x10ffff) return String.fromCodePoint(Number.parseInt(u[1], 16));
  if (plain.includes('_')) return plain.split('_').map((part) => glyphText(part) ?? '').join('') || null;
  if (/^[A-Za-z]$/.test(plain)) return plain;
  return null;
}

const MAC_ROMAN = new TextDecoder('macintosh');
const WINDOWS = new TextDecoder('windows-1252');

/** The character a code stands for in a simple encoding named by the file. */
function baseText(encoding, code) {
  if (encoding === 'MacRomanEncoding') return MAC_ROMAN.decode(Uint8Array.of(code));
  if (encoding === 'StandardEncoding') return STANDARD.has(code) ? glyphText(STANDARD.get(code)) : code >= 0x20 && code < 0x7f ? String.fromCharCode(code) : null;
  if (encoding === 'Symbol' || encoding === 'ZapfDingbats') return SYMBOLIC[encoding].get(code) ?? null;
  return WIN_ANSI.get(code) ?? (code >= 0x20 ? WINDOWS.decode(Uint8Array.of(code)) : null);
}

// Fonts

/** The standard fonts a PDF may use without embedding them, with the names other programs give them. */
const STANDARD_FONTS = {
  Helvetica: 'Helvetica', Arial: 'Helvetica', ArialMT: 'Helvetica', 'Helvetica-Bold': 'Helvetica-Bold', 'Arial-BoldMT': 'Helvetica-Bold', 'Arial,Bold': 'Helvetica-Bold',
  'Helvetica-Oblique': 'Helvetica-Oblique', 'Helvetica-BoldOblique': 'Helvetica-BoldOblique', Courier: 'Courier', CourierNew: 'Courier',
  'Courier-Bold': 'Courier-Bold', 'Courier-Oblique': 'Courier-Oblique', 'Courier-BoldOblique': 'Courier-BoldOblique',
  'Times-Roman': 'Times-Roman', TimesNewRoman: 'Times-Roman', TimesNewRomanPSMT: 'Times-Roman', 'Times-Bold': 'Times-Bold',
  'TimesNewRomanPS-BoldMT': 'Times-Bold', 'Times-Italic': 'Times-Italic', 'TimesNewRomanPS-ItalicMT': 'Times-Italic',
  'Times-BoldItalic': 'Times-BoldItalic', Symbol: 'Symbol', ZapfDingbats: 'ZapfDingbats',
};

/** A font of the page, enough of it to read: how its bytes split into codes, the text of each code and its width. */
function readFont(context, dict) {
  const subtype = nameOf(entry(context, dict, 'Subtype'));
  const base = (nameOf(entry(context, dict, 'BaseFont')) ?? '').replace(/^[A-Z]{6}\+/, '');
  const toUnicodeStream = entry(context, dict, 'ToUnicode');
  const font = { split: null, text: null, width: null, matrix: 0.001 };
  let toUnicode = null;
  font.ready = (async () => {
    if (toUnicodeStream instanceof PDFRawStream) {
      try { toUnicode = readCMap(await streamBytes(context, toUnicodeStream, 4 * 1024 * 1024)); } catch { toUnicode = null; }
    }
  })();

  if (subtype === 'Type0') {
    const encoding = entry(context, dict, 'Encoding');
    const descendant = resolved(context, (entry(context, dict, 'DescendantFonts') ?? null)?.get?.(0));
    const defaultWidth = numberOf(entry(context, descendant, 'DW')) ?? 1000;
    const widths = new Map();
    const w = entry(context, descendant, 'W');
    if (w instanceof PDFArray) {
      const items = w.asArray().slice(0, 200_000).map((item) => resolved(context, item));
      for (let k = 0; k < items.length && widths.size < 200_000;) {
        const first = numberOf(items[k]);
        if (first === null) break;
        if (items[k + 1] instanceof PDFArray) {
          numbersOf(context, items[k + 1], 65_536)?.forEach((value, j) => widths.set(first + j, value));
          k += 2;
        } else {
          const [last, value] = [numberOf(items[k + 1]), numberOf(items[k + 2])];
          if (last === null || value === null || last < first || last - first > 65_535) break;
          for (let c = first; c <= last && widths.size < 200_000; c += 1) widths.set(c, value);
          k += 3;
        }
      }
    }
    let cids = null;
    const named = nameOf(encoding) ?? '';
    font.ready = font.ready.then(async () => {
      if (encoding instanceof PDFRawStream) {
        try { cids = readCMap(await streamBytes(context, encoding, 4 * 1024 * 1024)); } catch { cids = null; }
      }
    });
    font.split = (bytes) => {
      const spaces = cids?.spaces.length ? cids.spaces : toUnicode?.spaces.length ? toUnicode.spaces : null;
      return splitCodes(bytes, spaces ?? [], spaces ? 0 : 2);
    };
    const cidOf = (code) => {
      const cid = cids ? mapped(cids, code) : code;
      return typeof cid === 'number' ? cid : code;
    };
    font.text = (code) => {
      const own = toUnicode ? mapped(toUnicode, code) : undefined;
      if (typeof own === 'string') return own;
      // The Unicode CMaps that need no table: the code is the character.
      if (/UCS2|UTF16/.test(named)) return String.fromCharCode(code);
      return null;
    };
    font.width = (code) => (widths.get(cidOf(code)) ?? defaultWidth) / 1000;
    return font;
  }

  // A simple font: one byte a code.
  const encoding = entry(context, dict, 'Encoding');
  const standard = STANDARD_FONTS[base] ?? STANDARD_FONTS[base.split(/[,-]/)[0]] ?? null;
  const symbolic = standard === 'Symbol' || standard === 'ZapfDingbats' ? standard : null;
  let baseEncoding = nameOf(encoding) ?? nameOf(entry(context, encoding, 'BaseEncoding'))
    ?? symbolic ?? (subtype === 'TrueType' ? 'WinAnsiEncoding' : 'StandardEncoding');
  if (subtype === 'Type3' && !nameOf(encoding) && !nameOf(entry(context, encoding, 'BaseEncoding'))) baseEncoding = 'StandardEncoding';
  const differences = new Map();
  const list = entry(context, encoding, 'Differences');
  if (list instanceof PDFArray) {
    let code = 0;
    for (const item of list.asArray().slice(0, 2000)) {
      const value = resolved(context, item);
      if (numberOf(value) !== null) code = numberOf(value);
      else if (nameOf(value) !== null && code >= 0 && code <= 255) differences.set(code++, nameOf(value));
    }
  }
  const firstChar = numberOf(entry(context, dict, 'FirstChar')) ?? 0;
  const widths = numbersOf(context, entry(context, dict, 'Widths'), 256);
  const descriptor = entry(context, dict, 'FontDescriptor');
  const missing = numberOf(entry(context, descriptor, 'MissingWidth'));
  const fontMatrix = subtype === 'Type3' ? numbersOf(context, entry(context, dict, 'FontMatrix'), 6) : null;
  if (fontMatrix?.length === 6 && fontMatrix[0] !== 0) font.matrix = Math.abs(fontMatrix[0]);
  let metrics = null;
  if (standard) {
    try { metrics = StandardFontEmbedder.for(standard); } catch { metrics = null; }
  }
  const nameFor = (code) => differences.get(code) ?? (baseEncoding === 'StandardEncoding' ? STANDARD.get(code) : null);

  font.split = (bytes) => Array.from(bytes, (code) => ({ code, single: true }));
  font.text = (code) => {
    const own = toUnicode ? mapped(toUnicode, code) : undefined;
    if (typeof own === 'string') return own;
    if (differences.has(code)) return glyphText(differences.get(code));
    return baseText(baseEncoding, code);
  };
  font.width = (code) => {
    const listed = widths?.[code - firstChar];
    if (Number.isFinite(listed)) return listed * font.matrix;
    if (metrics) {
      // The standard fonts' own widths, by glyph name, as any reader has them.
      const name = nameFor(code) ?? (symbolic ? null : WIN_ANSI_NAMES.get(code));
      const measured = name ? metrics.font.getWidthOfGlyph(name) : undefined;
      if (Number.isFinite(measured)) return measured / 1000;
    }
    return (missing ?? 500) * 0.001;
  };
  return font;
}

/** WinAnsi codes by glyph name, for the widths of the standard fonts. */
const WIN_ANSI_NAMES = new Map(Object.values(StandardFontEmbedder.for('Helvetica').encoding.unicodeMappings).map(([code, name]) => [code, name]));

// The page

const IDENTITY = [1, 0, 0, 1, 0, 0];
const multiply = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const finiteMatrix = (m) => m.length === 6 && m.every(Number.isFinite);

/**
 * The characters a page shows, in the order its content draws them, each with its middle and box in the page's space.
 * @param {import('../vendor/pdf-lib.esm.js').PDFContext} context
 * @param {{contents: any, resources: ?PDFDict}} page
 * @param {{bytes: number}} total what every page read together may still unpack, counted down
 * @returns {Promise<{text: string, cx: number, cy: number, size: number, width: number, dx: number, dy: number}[]>}
 */
export async function pageGlyphs(context, page, limits = PAGE_LIMITS, total = { bytes: Infinity }) {
  const glyphs = [];
  const fonts = new Map();
  const start = Math.min(limits.bytes, total.bytes);
  if (start <= 0) return glyphs;
  const budget = { tokens: limits.tokens, forms: limits.forms, bytes: start };

  const fontFor = async (resources, name) => {
    const dict = entry(context, entry(context, resources, 'Font'), name);
    if (!(dict instanceof PDFDict)) return null;
    if (!fonts.has(dict)) {
      const made = readFont(context, dict);
      await made.ready;
      fonts.set(dict, made);
    }
    return fonts.get(dict);
  };

  /** The fonts a stream names, read before its operators run, since reading is synchronous. */
  const prepare = async (bytes, resources) => {
    const names = new Set();
    try {
      readOperators(bytes, (operator, operands) => {
        if (operator === 'Tf' && operands[0]?.name) names.add(operands[0].name);
      }, { tokens: budget.tokens });
    } catch {
      // The fonts named before the limit are enough for the characters read before it.
    }
    for (const name of [...names].slice(0, 500)) await fontFor(resources, name);
  };

  const run = async (bytes, resources, start, depth) => {
    await prepare(bytes, resources);
    let state = { ctm: start, font: null, size: 0, charSpacing: 0, wordSpacing: 0, scale: 1, leading: 0, rise: 0 };
    const stack = [];
    let tm = IDENTITY;
    let tlm = IDENTITY;
    const forms = [];

    const show = (shown) => {
      const font = state.font;
      if (!font || !(shown instanceof Uint8Array)) return;
      for (const { code, single } of font.split(shown)) {
        const w0 = font.width(code);
        const trm = multiply([state.size * state.scale, 0, 0, state.size, 0, state.rise], multiply(tm, state.ctm));
        const text = font.text(code);
        if (text && glyphs.length < limits.glyphs && finiteMatrix(trm)) {
          const [cx, cy] = apply(trm, w0 / 2, 0.3);
          glyphs.push({ text, cx, cy, size: Math.hypot(trm[2], trm[3]), width: w0 * Math.hypot(trm[0], trm[1]), dx: trm[0], dy: trm[1] });
        }
        const advance = (w0 * state.size + state.charSpacing + (single && code === 32 ? state.wordSpacing : 0)) * state.scale;
        tm = multiply([1, 0, 0, 1, advance, 0], tm);
      }
    };
    const nextLine = () => {
      tlm = multiply([1, 0, 0, 1, 0, -state.leading], tlm);
      tm = tlm;
    };

    readOperators(bytes, (operator, operands) => {
      const nums = operands.filter((o) => typeof o === 'number');
      switch (operator) {
        case 'q': if (stack.length < 256) stack.push({ ...state }); break;
        case 'Q': state = stack.pop() ?? state; break;
        case 'cm': if (nums.length >= 6) state.ctm = multiply(nums.slice(-6), state.ctm); break;
        case 'BT': tm = IDENTITY; tlm = IDENTITY; break;
        case 'Tf':
          state.font = operands[0]?.name ? fonts.get(entry(context, entry(context, resources, 'Font'), operands[0].name)) ?? null : null;
          if (nums.length) state.size = nums[nums.length - 1];
          break;
        case 'Tc': if (nums.length) [state.charSpacing] = nums; break;
        case 'Tw': if (nums.length) [state.wordSpacing] = nums; break;
        case 'Tz': if (nums.length) state.scale = nums[0] / 100; break;
        case 'TL': if (nums.length) [state.leading] = nums; break;
        case 'Ts': if (nums.length) [state.rise] = nums; break;
        case 'Td': case 'TD':
          if (nums.length >= 2) {
            if (operator === 'TD') state.leading = -nums[1];
            tlm = multiply([1, 0, 0, 1, nums[0], nums[1]], tlm);
            tm = tlm;
          }
          break;
        case 'Tm': if (nums.length >= 6) { tlm = nums.slice(-6); tm = tlm; } break;
        case 'T*': nextLine(); break;
        case 'Tj': show(operands[operands.length - 1]); break;
        case "'": nextLine(); show(operands[operands.length - 1]); break;
        case '"':
          if (nums.length >= 2) [state.wordSpacing, state.charSpacing] = nums;
          nextLine();
          show(operands[operands.length - 1]);
          break;
        case 'TJ':
          for (const item of Array.isArray(operands[0]) ? operands[0] : []) {
            if (typeof item === 'number') tm = multiply([1, 0, 0, 1, (-item / 1000) * state.size * state.scale, 0], tm);
            else show(item);
          }
          break;
        case 'Do':
          if (operands[0]?.name) forms.push({ name: operands[0].name, ctm: state.ctm, at: glyphs.length });
          break;
        default:
      }
    }, budget);

    // Forms are read after the stream that places them; their characters go where the form was placed.
    let shift = 0;
    for (const form of forms) {
      if (depth >= limits.depth || budget.forms <= 0) break;
      const object = entry(context, entry(context, resources, 'XObject'), form.name);
      if (!(object instanceof PDFRawStream) || nameOf(entry(context, object.dict, 'Subtype')) !== 'Form') continue;
      budget.forms -= 1;
      const matrix = numbersOf(context, entry(context, object.dict, 'Matrix'), 6);
      const inner = await streamBytes(context, object, budget.bytes);
      budget.bytes -= inner.length;
      const before = glyphs.length;
      await run(inner, entry(context, object.dict, 'Resources') ?? resources, multiply(matrix?.length === 6 ? matrix : IDENTITY, form.ctm), depth + 1);
      const made = glyphs.splice(before);
      const after = glyphs.splice(form.at + shift);
      for (const glyph of made) glyphs.push(glyph);
      for (const glyph of after) glyphs.push(glyph);
      shift += made.length;
    }
  };

  try {
    const parts = page.contents instanceof PDFArray ? page.contents.asArray().slice(0, 1000) : [page.contents];
    const chunks = [];
    let size = 0;
    for (const part of parts) {
      const bytes = await streamBytes(context, resolved(context, part), budget.bytes - size);
      size += bytes.length + 1;
      chunks.push(bytes);
    }
    const joined = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      joined.set(chunk, at);
      at += chunk.length + 1;
      joined[at - 1] = 0x0a;
    }
    budget.bytes -= size;
    await run(joined, page.resources, IDENTITY, 0);
  } catch (error) {
    // A page that runs past what GRT reads keeps the characters read so far; one that unpacks past it is used up.
    if (/unpacks to more/.test(String(error?.message))) budget.bytes = Math.min(budget.bytes, 0);
    if (!/more in it than GRT reads/.test(String(error?.message))) throw error;
  } finally {
    total.bytes -= Math.max(0, start - budget.bytes);
  }
  return glyphs;
}

