/**
 * A worksheet's rows and cells read straight from the text of its sheetData, the common shapes only: rows of cells
 * holding a value and a formula. Anything else in a cell is handed back to be read the general way, and anything
 * else between the rows makes the whole sheet go the general way.
 */

import { decode, attributeValue } from './xml-scan.js';
import { parseCellIn } from './formulas.js';

/** The attributes of the element just read, kept as places in the text so no name is copied. */
class Attributes {
  constructor(text, what) {
    this.text = text;
    this.what = what;
    this.places = [];
    this.values = [];
    this.count = 0;
    this.closed = false;
    this.get = (name) => {
      for (let k = 0; k < this.count; k += 1) {
        const from = this.places[2 * k];
        if (this.places[2 * k + 1] - from === name.length && this.text.startsWith(name, from)) return this.values[k];
      }
      return null;
    };
  }

  /**
   * Reads attributes from just after an element's name up to the end of its start tag.
   * @returns {number} where the text goes on, or -1 when it is not a start tag of the common shape
   */
  read(at, end) {
    const { text } = this;
    this.count = 0;
    for (;;) {
      let c = text.charCodeAt(at);
      while (c === 32 || c === 10 || c === 9 || c === 13) c = text.charCodeAt(++at);
      if (at >= end) return -1;
      if (c === 62) { this.closed = false; return at + 1; }
      if (c === 47) { if (text.charCodeAt(at + 1) !== 62) return -1; this.closed = true; return at + 2; }
      const from = at;
      while (at < end) { c = text.charCodeAt(at); if (c === 61 || c === 32 || c === 10 || c === 9 || c === 13 || c === 62 || c === 47) break; at += 1; }
      const to = at;
      while (c === 32 || c === 10 || c === 9 || c === 13) c = text.charCodeAt(++at);
      if (c !== 61 || to === from) return -1;
      // A namespace declared on a row or a cell is the general way's to settle.
      if (text.charCodeAt(from) === 120 && text.startsWith('xmlns', from)) return -1;
      c = text.charCodeAt(++at);
      while (c === 32 || c === 10 || c === 9 || c === 13) c = text.charCodeAt(++at);
      if (c !== 34 && c !== 39) return -1;
      const close = text.indexOf(c === 34 ? '"' : "'", at + 1);
      if (close === -1 || close >= end) return -1;
      // The same attribute twice is not XML: the general way says so.
      for (let k = 0; k < this.count; k += 1) {
        const p = this.places[2 * k];
        if (this.places[2 * k + 1] - p !== to - from) continue;
        let same = true;
        for (let j = 0; j < to - from && same; j += 1) same = text.charCodeAt(p + j) === text.charCodeAt(from + j);
        if (same) return -1;
      }
      this.places[2 * this.count] = from;
      this.places[2 * this.count + 1] = to;
      this.values[this.count] = attributeValue(text, at + 1, close, this.what);
      this.count += 1;
      at = close + 1;
      c = text.charCodeAt(at);
      if (c !== 32 && c !== 10 && c !== 9 && c !== 13 && c !== 62 && c !== 47) return -1;
    }
  }
}

const TYPES = { 115: 's', 110: 'n', 98: 'b', 101: 'e', 100: 'd' };

/**
 * A cell's start tag, read without copying its usual attributes: the place from r, the style index from s, the type from t.
 * Values of another shape are decoded as an XML parser would, and handed over as text.
 */
class CellTag {
  constructor(text, what) {
    this.text = text;
    this.what = what;
    this.closed = false;
    /** Whether r was given, and the place it names; refText when it had to be decoded, bad when it names no cell. */
    this.hasRef = false;
    this.bad = false;
    this.refText = null;
    this.place = { row: 0, col: 0 };
    /** The s attribute as a number, or as text when it is not plain digits, or null. */
    this.style = null;
    this.type = 'n';
    this.others = [];
  }

  read(at, end) {
    const { text } = this;
    this.hasRef = false;
    this.bad = false;
    this.refText = null;
    this.style = null;
    this.type = 'n';
    this.others.length = 0;
    let seen = 0;
    for (;;) {
      let c = text.charCodeAt(at);
      while (c === 32 || c === 10 || c === 9 || c === 13) c = text.charCodeAt(++at);
      if (at >= end) return -1;
      if (c === 62) { this.closed = false; return at + 1; }
      if (c === 47) { if (text.charCodeAt(at + 1) !== 62) return -1; this.closed = true; return at + 2; }
      const from = at;
      while (at < end) { c = text.charCodeAt(at); if (c === 61 || c === 32 || c === 10 || c === 9 || c === 13 || c === 62 || c === 47) break; at += 1; }
      const to = at;
      while (c === 32 || c === 10 || c === 9 || c === 13) c = text.charCodeAt(++at);
      if (c !== 61 || to === from) return -1;
      if (text.charCodeAt(from) === 120 && text.startsWith('xmlns', from)) return -1;
      c = text.charCodeAt(++at);
      while (c === 32 || c === 10 || c === 9 || c === 13) c = text.charCodeAt(++at);
      if (c !== 34 && c !== 39) return -1;
      const close = text.indexOf(c === 34 ? '"' : "'", at + 1);
      if (close === -1 || close >= end) return -1;
      const valueFrom = at + 1;
      at = close + 1;
      c = text.charCodeAt(at);
      if (c !== 32 && c !== 10 && c !== 9 && c !== 13 && c !== 62 && c !== 47) return -1;
      const plain = isPlain(text, valueFrom, close, this.what);
      const name = to - from === 1 ? text.charCodeAt(from) : 0;
      if (name === 114) {
        if (seen & 1) return -1;
        seen |= 1;
        this.hasRef = true;
        if (!plain) this.refText = attributeValue(text, valueFrom, close, this.what);
        else this.bad = !parseCellIn(text, valueFrom, close, this.place);
      } else if (name === 115) {
        if (seen & 2) return -1;
        seen |= 2;
        this.style = plain ? digitsIn(text, valueFrom, close) : null;
        if (this.style === null) this.style = attributeValue(text, valueFrom, close, this.what);
      } else if (name === 116) {
        if (seen & 4) return -1;
        seen |= 4;
        this.type = (plain && typeIn(text, valueFrom, close)) || attributeValue(text, valueFrom, close, this.what);
      } else {
        // The same attribute twice is not XML: the general way says so.
        for (let k = 0; k < this.others.length; k += 2) if (sameText(text, this.others[k], this.others[k + 1], from, to)) return -1;
        this.others.push(from, to);
      }
    }
  }
}

/** Whether an attribute's value reads as it stands: no entity, line end or tab; a '<' is refused as XML does. */
function isPlain(text, from, to, what) {
  for (let i = from; i < to; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 38 || c === 60 || c === 9 || c === 10 || c === 13) {
      // Let the decoder refuse what is not XML, and say the value needs it.
      attributeValue(text, from, to, what);
      return false;
    }
  }
  return true;
}

/** A run of up to nine digits as a number, or null for anything else, which Number() is left to read. */
function digitsIn(text, from, to) {
  if (to === from || to - from > 9) return null;
  let n = 0;
  for (let i = from; i < to; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 48 || c > 57) return null;
    n = n * 10 + (c - 48);
  }
  return n;
}

/** The cell types Excel writes, as constants; null for any other value. */
function typeIn(text, from, to) {
  const n = to - from;
  if (n === 1) return TYPES[text.charCodeAt(from)] ?? null;
  if (n === 3 && text.startsWith('str', from)) return 'str';
  if (n === 9 && text.startsWith('inlineStr', from)) return 'inlineStr';
  return null;
}

function sameText(text, a, b, from, to) {
  if (b - a !== to - from) return false;
  for (let j = 0; j < to - from; j += 1) if (text.charCodeAt(a + j) !== text.charCodeAt(from + j)) return false;
  return true;
}

const tagEnds = (c) => c === 32 || c === 62 || c === 47 || c === 10 || c === 9 || c === 13;

/** Where an end tag of this name ends, or -1. */
function endTag(text, at, name, end) {
  if (!text.startsWith(name, at)) return -1;
  let i = at + name.length;
  let c = text.charCodeAt(i);
  while (c === 32 || c === 10 || c === 9 || c === 13) c = text.charCodeAt(++i);
  return c === 62 && i < end ? i + 1 : -1;
}

/** Where the text goes on after the leaf element last read. */
let leafEnd = -1;

/** Up to fifteen digits closed by `</v>`, as the number Number() would give, `leafEnd` set past them; null for anything else. */
function wholeNumber(text, at, end) {
  let n = 0;
  let i = at;
  for (; i < end && i - at <= 15; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 48 || c > 57) break;
    n = n * 10 + (c - 48);
  }
  if (i === at || i - at > 15 || !text.startsWith('</v>', i)) return null;
  leafEnd = i + 4;
  return n;
}

/** The text of a leaf element whose start tag was just read, `leafEnd` set past it; null when it holds elements. */
function leafText(text, at, name, end, what) {
  const close = text.indexOf('<', at);
  if (close === -1 || close >= end) return null;
  leafEnd = text.charCodeAt(close + 1) === 47 ? endTag(text, close + 2, name, end) : -1;
  if (leafEnd === -1) return null;
  return decode(text.slice(at, close), what);
}

/**
 * Reads the rows and cells between two places of a sheet's text.
 * @param {{row: (get: (name: string) => ?string) => void,
 *   cell: (tag: CellTag, v: ?(string|number), f: ?{get: (name: string) => ?string, text: string}) => void,
 *   odd: (from: number, to: number) => boolean}} visit what to do with each row, each common cell, and the span of any other cell
 * @returns {boolean} false when the sheet has to be read the general way, nothing kept from this attempt
 */
export function scanSheetCells(text, start, end, visit, what = 'the file') {
  const row = new Attributes(text, what);
  const cell = new CellTag(text, what);
  const formula = new Attributes(text, what);
  const leaf = new Attributes(text, what);
  const f = { get: formula.get, text: '' };
  let at = start;
  for (;;) {
    let c = text.charCodeAt(at);
    while (c === 32 || c === 10 || c === 9 || c === 13) c = text.charCodeAt(++at);
    if (at >= end) return true;
    if (c !== 60 || !text.startsWith('row', at + 1) || !tagEnds(text.charCodeAt(at + 4))) return false;
    at = row.read(at + 4, end);
    if (at === -1) return false;
    visit.row(row.get);
    if (row.closed) continue;
    for (;;) {
      c = text.charCodeAt(at);
      while (c === 32 || c === 10 || c === 9 || c === 13) c = text.charCodeAt(++at);
      if (c !== 60 || at >= end) return false;
      if (text.charCodeAt(at + 1) === 47) {
        at = endTag(text, at + 2, 'row', end);
        if (at === -1) return false;
        break;
      }
      if (text.charCodeAt(at + 1) !== 99 || !tagEnds(text.charCodeAt(at + 2))) return false;
      const from = at;
      at = cell.read(at + 2, end);
      if (at === -1) return false;
      let v = null;
      let hasFormula = false;
      let odd = false;
      if (!cell.closed) {
        for (;;) {
          c = text.charCodeAt(at);
          while (c === 32 || c === 10 || c === 9 || c === 13) c = text.charCodeAt(++at);
          if (c !== 60 || at >= end) return false;
          const next = text.charCodeAt(at + 1);
          if (next === 47) {
            at = endTag(text, at + 2, 'c', end);
            if (at === -1) return false;
            break;
          }
          const name = next === 118 ? 'v' : next === 102 ? 'f' : null;
          if (name && tagEnds(text.charCodeAt(at + 2))) {
            const holder = name === 'f' ? formula : leaf;
            at = holder.read(at + 2, end);
            if (at === -1) return false;
            let value = '';
            if (!holder.closed && name === 'v' && (cell.type === 's' || cell.type === 'n')) {
              // A string's index or a whole number, read as the number it is rather than copied first.
              const read = wholeNumber(text, at, end);
              if (read !== null) {
                value = read;
                at = leafEnd;
              }
            }
            if (!holder.closed && value === '') {
              const read = leafText(text, at, name, end, what);
              if (read === null) return false;
              value = read;
              at = leafEnd;
            }
            // A second value or formula is the general way's to settle.
            if (name === 'v') { if (v !== null) return false; v = value; } else { if (hasFormula) return false; hasFormula = true; f.text = value; }
            continue;
          }
          // An inline string, an extension or anything else: the general way reads the whole cell.
          const close = text.indexOf('</c>', at);
          if (close === -1 || close >= end || !visit.odd(from, close + 4)) return false;
          at = close + 4;
          odd = true;
          break;
        }
      }
      if (!odd) visit.cell(cell, v, hasFormula ? f : null);
    }
  }
}
