/** MathType 3, the binary formula format of Equation Editor 3 (MTEF 3), read into MathML and written from it, as an OLE file like LibreOffice's. */

import { parseXml } from '../xml.js';
import { Losses } from '../losses.js';
import { readCfb, writeCfb, isCfb } from './cfb.js';

const MATHML = 'http://www.w3.org/1998/Math/MathML';
const MAX_RECORDS = 200000;
const MAX_DEPTH = 64;

// Record types, the low nibble of a tag; options are its high nibble.
const END = 0, LINE = 1, CHAR = 2, TMPL = 3, PILE = 4, MATRIX = 5, EMBELL = 6, RULER = 7, FONT = 8, SIZE = 9;
const xfLMOVE = 8, xfNULL = 1, xfLSPACE = 4, xfRULER = 2, xfEMBELL = 2;
// Typefaces.
const fnTEXT = 1, fnFUNCTION = 2, fnVARIABLE = 3, fnLCGREEK = 4, fnUCGREEK = 5, fnSYMBOL = 6, fnVECTOR = 7, fnNUMBER = 8;
// Size records: full, subscript and symbol size.
const FULL = 10, SUB = 11, SYM = 13;
/** A slot left empty but present, as a big operator's body is when the body follows it. */
const EMPTY = 'empty';

/** The extensions a MathType file may have: LibreOffice's own, then the ones other programs use. */
export const MATHTYPE_EXTENSIONS = ['xxx', 'mtef', 'eqn'];

/** Equation Editor 3's class, which Word and LibreOffice give the OLE file. */
const CLSID = Uint8Array.from([0x02, 0xCE, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46]);

// The Symbol font's letters and signs, which old files give in place of Unicode.
const SYMBOL_FONT = new Map(Object.entries({
  0x22: '∀', 0x24: '∃', 0x27: '∋', 0x2D: '−', 0x40: '≅', 0x5C: '∴', 0x5E: '⊥', 0x7E: '∼',
  0xA2: '′', 0xA3: '≤', 0xA5: '∞', 0xB2: '″', 0xB3: '≥', 0xB4: '×', 0xB5: '∝', 0xB6: '∂', 0xB7: '•', 0xB8: '÷', 0xB9: '≠', 0xBA: '≡', 0xBB: '≈', 0xBC: '…',
  0xAB: '↔', 0xAC: '←', 0xAD: '↑', 0xAE: '→', 0xAF: '↓', 0xC0: 'ℵ', 0xC4: '⊗', 0xC5: '⊕', 0xC6: '∅', 0xC7: '∩', 0xC8: '∪', 0xC9: '⊃', 0xCA: '⊇', 0xCB: '⊄',
  0xCC: '⊂', 0xCD: '⊆', 0xCE: '∈', 0xCF: '∉', 0xD0: '∠', 0xD1: '∇', 0xD5: '∏', 0xD6: '√', 0xD7: '⋅', 0xD8: '¬', 0xD9: '∧', 0xDA: '∨', 0xDB: '⇔', 0xDC: '⇐',
  0xDD: '⇑', 0xDE: '⇒', 0xDF: '⇓', 0xE0: '◊', 0xE1: '⟨', 0xE5: '∑', 0xF1: '⟩', 0xF2: '∫',
}).map(([k, v]) => [Number(k), v]));
const GREEK_LETTERS = 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ';
const greek_lower = 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ';
for (let i = 0; i < 26; i += 1) { SYMBOL_FONT.set(0x41 + i, GREEK_LETTERS[i]); SYMBOL_FONT.set(0x61 + i, greek_lower[i]); }

const OPERATORS = new Set('.+-−=<>±∓×÷·⋅∗∘•/\\|‖,;:!?()[]{}⟨⟩〈〉⌊⌋⌈⌉∑∏∐⋃⋂∫∬∭∮∯∰′″‴…⋯∼≈≃≅≡≠≤≥≪≫∝∈∉∋⊂⊃⊆⊇⊄∩∪∧∨¬∀∃∄∴∵⊕⊗⊥∥∠'.split(''));
const isOperator = (ch) => OPERATORS.has(ch) || /[\u2190-\u21FF\u27F0-\u27FF\u2900-\u297F]/.test(ch);
const isDigit = (ch) => /[0-9.]/.test(ch);
const escapeXml = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Reading

/** The MTEF bytes of a MathType file, its Equation Native stream, or MTEF itself; null when none is there. */
export function mtefOf(bytes) {
  if (!bytes?.length) return null;
  if (isCfb(bytes)) {
    const cfb = readCfb(bytes);
    const streams = cfb.streams ?? cfb;
    const map = streams instanceof Map ? streams : new Map(Object.entries(streams));
    const native = [...map.entries()].find(([name]) => /(^|\/)Equation Native$/.test(name))?.[1];
    return native ? mtefOf(native) : null;
  }
  // Equation Native begins with a header of its own, whose first word is its length.
  const header = bytes[0] | (bytes[1] << 8);
  if (header >= 20 && header < 64 && bytes.length > header + 5 && bytes[header] >= 2 && bytes[header] <= 5) {
    const length = bytes[8] | (bytes[9] << 8) | (bytes[10] << 16) | (bytes[11] << 24);
    return bytes.subarray(header, Math.min(bytes.length, header + (length > 0 ? length : bytes.length)));
  }
  if (bytes[0] >= 2 && bytes[0] <= 5 && bytes[1] <= 1) return bytes;
  return null;
}

/** Whether these bytes are a MathType OLE file. */
export const isMathTypeFile = (bytes) => {
  try { return isCfb(bytes) && mtefOf(bytes) !== null; } catch { return false; }
};

/** The records of MTEF 3 as a tree. */
function parseMtef(mtef) {
  let at = 5;
  let count = 0;
  const fonts = new Map();
  const byte = () => {
    if (at >= mtef.length) throw new Error('The formula ends too soon');
    return mtef[at++];
  };
  const word = () => byte() | (byte() << 8);
  const nudge = (options) => {
    if (!(options & xfLMOVE)) return;
    const dx = byte();
    const dy = byte();
    if (dx === 128 && dy === 128) { word(); word(); }
  };
  const ruler = () => {
    const stops = byte();
    for (let i = 0; i < stops; i += 1) { byte(); word(); }
  };

  function record(depth) {
    if (++count > MAX_RECORDS) throw new Error('The formula is too large');
    if (depth > MAX_DEPTH) throw new Error('The formula is nested too deeply');
    const tag = byte();
    const type = tag & 0x0F;
    const options = tag >> 4;
    switch (type) {
      case END: return null;
      case LINE: {
        nudge(options);
        if (options & xfLSPACE) word();
        if (options & xfRULER) { if (mtef[at] === RULER) at += 1; ruler(); }
        if (options & xfNULL) return { t: 'line', empty: true, items: [] };
        return { t: 'line', items: list(depth + 1) };
      }
      case CHAR: {
        nudge(options);
        const face = byte() - 128;
        const code = word();
        const embell = [];
        if (options & xfEMBELL) {
          for (;;) {
            const e = byte();
            if ((e & 0x0F) === END) break;
            if ((e & 0x0F) !== EMBELL) throw new Error('The formula is damaged');
            nudge(e >> 4);
            embell.push(byte());
          }
        }
        return { t: 'char', face, code, embell, font: face < 0 ? fonts.get(-face) : null };
      }
      case TMPL: {
        nudge(options);
        const sel = byte();
        const vari = byte();
        byte();
        return { t: 'tmpl', sel, vari, items: list(depth + 1) };
      }
      case PILE: {
        nudge(options);
        const halign = byte();
        byte();
        if (options & xfRULER) { if (mtef[at] === RULER) at += 1; ruler(); }
        return { t: 'pile', halign, items: list(depth + 1) };
      }
      case MATRIX: {
        nudge(options);
        byte(); byte(); byte();
        const rows = byte();
        const cols = byte();
        at += Math.ceil(((rows + 1) * 2) / 8) + Math.ceil(((cols + 1) * 2) / 8);
        return { t: 'matrix', rows, cols, items: list(depth + 1) };
      }
      case EMBELL: nudge(options); byte(); return { t: 'skip' };
      case RULER: ruler(); return { t: 'skip' };
      case FONT: {
        const face = byte();
        const style = byte();
        let name = '';
        for (let c = byte(); c !== 0; c = byte()) name += String.fromCharCode(c);
        fonts.set(face, { style, name });
        return { t: 'skip' };
      }
      case SIZE: {
        const first = byte();
        if (first === 101) word();
        else if (first === 100) { byte(); word(); } else byte();
        return { t: 'skip' };
      }
      default: return { t: 'skip' };
    }
  }

  function list(depth) {
    const out = [];
    while (at < mtef.length) {
      const item = record(depth);
      if (item === null) return out;
      if (item.t !== 'skip') out.push(item);
    }
    return out;
  }

  return list(0);
}

/** A character code as Unicode: old files give Greek and signs in the Symbol font's places. */
function unicodeOf(char) {
  const { code, face } = char;
  if (code >= 0xF020 && code <= 0xF0FF) return SYMBOL_FONT.get(code - 0xF000) ?? String.fromCharCode(code - 0xF000);
  if ((face === fnLCGREEK || face === fnUCGREEK) && code < 0x80) return SYMBOL_FONT.get(code) ?? String.fromCharCode(code);
  if (code === 0xF8F0) return '⌊';
  if (code === 0xF8FB) return '⌋';
  if (code >= 0xE000 && code <= 0xF8FF) return '';
  return String.fromCharCode(code);
}

const ACCENTS = { 2: '˙', 3: '¨', 4: '⃛', 8: '~', 9: '^', 11: '→', 12: '←', 13: '↔', 14: '⇀', 15: '↼', 17: '¯', 19: '⌢', 20: '⌣' };
const PRIMES = { 5: '′', 6: '″', 7: '‵', 18: '‴' };
const FENCES = { 0: ['⟨', '⟩'], 1: ['(', ')'], 2: ['{', '}'], 3: ['[', ']'], 4: ['|', '|'], 5: ['‖', '‖'], 6: ['⌊', '⌋'], 7: ['⌈', '⌉'], 8: ['[', '['], 9: [']', ']'], 10: [']', '['], 11: ['[', ')'], 12: ['(', ']'] };
const BIG = { 21: '∫', 22: '∬', 23: '∭', 24: '∫', 25: '∬', 26: '∭', 29: '∑', 30: '∑', 31: '∏', 32: '∏', 33: '∐', 34: '∐', 35: '⋃', 36: '⋃', 37: '⋂', 38: '⋂', 42: '∫', 43: '∑' };
// Operators whose limits sit beside them, as an integral's do, rather than over and under.
const BESIDE = new Set([21, 22, 23, 30, 32, 34, 36, 38, 42]);

/** MathML for the tree of a formula. */
function toMathml(tree) {
  const tokens = (chars) => {
    // Characters in a row of one kind become one token: a number, a function's name, a run of text.
    const out = [];
    let i = 0;
    while (i < chars.length) {
      const c = chars[i];
      const ch = unicodeOf(c);
      if (!ch) { i += 1; continue; }
      const style = c.font ? ['normal', 'italic', 'bold', 'bold-italic'][c.font.style & 3] : '';
      let token;
      if (c.embell.length === 0 && (c.face === fnFUNCTION || (c.face === fnTEXT && !isDigit(ch) && !isOperator(ch)))) {
        let j = i;
        let text = '';
        while (j < chars.length && chars[j].face === c.face && chars[j].embell.length === 0 && !isOperator(unicodeOf(chars[j])) && !(c.face === fnTEXT && isDigit(unicodeOf(chars[j])))) { text += unicodeOf(chars[j]); j += 1; }
        if (c.face === fnFUNCTION) token = text.length > 1 ? `<mi>${escapeXml(text)}</mi>` : `<mi mathvariant="normal">${escapeXml(text)}</mi>`;
        else token = /^[A-Za-z]$/.test(text) ? `<mi mathvariant="normal">${escapeXml(text)}</mi>` : `<mtext>${escapeXml(text.replace(/ /g, '\u00a0'))}</mtext>`;
        i = j;
      } else if (isDigit(ch) && c.embell.length === 0 && ch !== '.') {
        let j = i;
        let text = '';
        while (j < chars.length && isDigit(unicodeOf(chars[j])) && chars[j].embell.length === 0) { text += unicodeOf(chars[j]); j += 1; }
        token = `<mn>${text}</mn>`;
        i = j;
      } else {
        if (isOperator(ch)) token = `<mo>${escapeXml(ch)}</mo>`;
        else if (c.face === fnVECTOR || style === 'bold') token = `<mi mathvariant="bold">${escapeXml(ch)}</mi>`;
        else if (c.face === fnUCGREEK || /^[\u0391-\u03A9]$/.test(ch) || style === 'normal') token = `<mi mathvariant="normal">${escapeXml(ch)}</mi>`;
        else if (c.face === fnSYMBOL && !/\p{L}/u.test(ch)) token = `<mi mathvariant="normal">${escapeXml(ch)}</mi>`;
        else token = `<mi>${escapeXml(ch)}</mi>`;
        for (const e of c.embell) {
          if (ACCENTS[e]) token = `<mover accent="true">${token}<mo>${ACCENTS[e]}</mo></mover>`;
          else if (PRIMES[e]) token = `<msup>${token}<mo>${PRIMES[e]}</mo></msup>`;
          else if (e === 10) token = `<menclose notation="updiagonalstrike">${token}</menclose>`;
          else if (e === 16) token = `<menclose notation="horizontalstrike">${token}</menclose>`;
        }
        i += 1;
      }
      out.push(token);
    }
    return out;
  };

  const slotsOf = (items) => items.filter((x) => x.t === 'line' || x.t === 'pile' || x.t === 'matrix');
  const part = (slot) => (!slot || (slot.t === 'line' && !slot.items.length) ? '' : wrap(node(slot)));
  const wrap = (parts) => (parts.length === 1 ? parts[0] : `<mrow>${parts.join('')}</mrow>`);
  const filled = (slot) => part(slot) !== '';

  function line(items) {
    const out = [];
    let chars = [];
    const flush = () => { out.push(...tokens(chars)); chars = []; };
    for (const item of items) {
      if (item.t === 'char') { chars.push(item); continue; }
      flush();
      if (item.t === 'tmpl' && (item.sel === 15 || item.sel === 44)) {
        const [sub, sup] = slotsOf(item.items);
        const s = part(sub);
        const p = part(sup);
        if (item.sel === 44) out.push(`<mmultiscripts><mrow/><mprescripts/>${s || '<none/>'}${p || '<none/>'}</mmultiscripts>`);
        else {
          const base = out.pop() ?? '<mrow/>';
          out.push(s && p ? `<msubsup>${base}${s}${p}</msubsup>` : s ? `<msub>${base}${s}</msub>` : p ? `<msup>${base}${p}</msup>` : base);
        }
      } else out.push(...node(item));
    }
    flush();
    return out;
  }

  function node(item) {
    switch (item.t) {
      case 'line': return line(item.items);
      case 'pile': {
        const rows = slotsOf(item.items);
        if (rows.length === 1) return node(rows[0]);
        const align = { 1: 'left', 3: 'right' }[item.halign] ?? 'center';
        return [`<mtable columnalign="${align}">${rows.map((r) => `<mtr><mtd>${wrap(node(r))}</mtd></mtr>`).join('')}</mtable>`];
      }
      case 'matrix': {
        const cells = slotsOf(item.items);
        const rows = [];
        for (let r = 0; r < item.rows; r += 1) rows.push(`<mtr>${Array.from({ length: item.cols }, (_, c) => `<mtd>${part(cells[r * item.cols + c]) || '<mrow/>'}</mtd>`).join('')}</mtr>`);
        return [`<mtable>${rows.join('')}</mtable>`];
      }
      case 'tmpl': return template(item);
      default: return [];
    }
  }

  function template(item) {
    const slots = slotsOf(item.items);
    const own = item.items.filter((x) => x.t === 'char').map(unicodeOf).filter(Boolean);
    const [a, b, c] = slots;
    const { sel, vari } = item;
    if (sel <= 12) {
      const [open, close] = FENCES[sel];
      const left = sel <= 5 && vari === 2 ? '' : open;
      const right = sel <= 5 && vari === 1 ? '' : close;
      return [`<mrow><mo fence="true" stretchy="true">${escapeXml(left)}</mo>${part(a)}<mo fence="true" stretchy="true">${escapeXml(right)}</mo></mrow>`];
    }
    switch (sel) {
      case 13: return [vari === 1 && filled(b) ? `<mroot>${part(a) || '<mrow/>'}${part(b)}</mroot>` : `<msqrt>${part(a)}</msqrt>`];
      case 14: return [`<mfrac>${part(a) || '<mrow/>'}${part(b) || '<mrow/>'}</mfrac>`];
      case 41: return [`<mfrac bevelled="true">${part(a) || '<mrow/>'}${part(b) || '<mrow/>'}</mfrac>`];
      case 16: return [`<munder>${part(a) || '<mrow/>'}<mo>${vari === 1 ? '‗' : '_'}</mo></munder>`];
      case 17: return [`<mover>${part(a) || '<mrow/>'}<mo>${vari === 1 ? '‗' : '¯'}</mo></mover>`];
      case 18: case 19: case 20: {
        const arrow = { 18: '←', 19: '→', 20: '↔' }[sel];
        return [vari === 1 ? `<munder><mo stretchy="true">${arrow}</mo>${part(a) || '<mrow/>'}</munder>` : `<mover><mo stretchy="true">${arrow}</mo>${part(a) || '<mrow/>'}</mover>`];
      }
      case 27: return [`<mover><mover>${part(a) || '<mrow/>'}<mo>⏞</mo></mover>${part(b) || '<mrow/>'}</mover>`];
      case 28: return [`<munder><munder>${part(a) || '<mrow/>'}<mo>⏟</mo></munder>${part(b) || '<mrow/>'}</munder>`];
      case 39: {
        const main = part(a) || '<mi>lim</mi>';
        const under = part(b);
        const over = part(c);
        return [under && over ? `<munderover>${main}${under}${over}</munderover>` : under ? `<munder>${main}${under}</munder>` : over ? `<mover>${main}${over}</mover>` : main];
      }
      case 40: return [`<mrow>${part(b)}<menclose notation="longdiv">${part(a)}</menclose></mrow>`];
      case 45: return [`<mrow><mo>⟨</mo>${part(a)}<mo>|</mo>${part(b)}<mo>⟩</mo></mrow>`];
      case 46: return [`<munder>${part(a) || '<mrow/>'}<mo>${['←', '→', '↔'][vari] ?? '→'}</mo></munder>`];
      case 47: return [`<mover>${part(a) || '<mrow/>'}<mo>${['←', '→', '↔'][vari] ?? '→'}</mo></mover>`];
      case 48: return [`<mover>${part(a) || '<mrow/>'}<mo>⌢</mo></mover>`];
      default: {
        if (!BIG[sel]) return part(a) ? [part(a)] : [];
        // A big operator: its body, then the limits under and over it, then the sign itself.
        // LibreOffice writes a double integral's sign as two single ones, so only a sign alone is taken as given.
        let sign = own.length === 1 ? own[0] : BIG[sel];
        if ((sel === 21 && vari >= 3) || (sel === 24 && vari === 2)) sign = '∮';
        const op = `<mo>${escapeXml(sign)}</mo>`;
        const under = part(b);
        const over = part(c);
        let head = op;
        if (BESIDE.has(sel)) head = under && over ? `<msubsup>${op}${under}${over}</msubsup>` : under ? `<msub>${op}${under}</msub>` : over ? `<msup>${op}${over}</msup>` : op;
        else head = under && over ? `<munderover>${op}${under}${over}</munderover>` : under ? `<munder>${op}${under}</munder>` : over ? `<mover>${op}${over}</mover>` : op;
        return [head, ...(part(a) ? [part(a)] : [])];
      }
    }
  }

  const parts = tree.flatMap((item) => (item.t === 'char' ? tokens([item]) : node(item)));
  return `<math xmlns="${MATHML}">${parts.length === 1 && parts[0].startsWith('<mrow>') ? parts[0] : `<mrow>${parts.join('')}</mrow>`}</math>`;
}

/**
 * A MathType formula as MathML.
 * @param {Uint8Array} bytes a MathType OLE file, an Equation Native stream or MTEF
 * @returns {?string} MathML, or null when these bytes hold no MathType 3 formula
 */
export function readMathType(bytes) {
  const mtef = mtefOf(bytes);
  if (!mtef) return null;
  if (mtef[0] === 5) throw new Error('This formula is in MathType 5, which GRT does not read');
  return toMathml(parseMtef(mtef));
}

// Writing

const BIG_SIGNS = {
  '∑': { under: 29, beside: 30 }, '∏': { under: 31, beside: 32 }, '∐': { under: 33, beside: 34 }, '⋃': { under: 35, beside: 36 }, '⋂': { under: 37, beside: 38 },
  '∫': { under: 24, beside: 21 }, '∬': { under: 25, beside: 22 }, '∭': { under: 26, beside: 23 }, '∮': { under: 24, beside: 21, contour: true },
};
const OPEN_FENCES = { '(': [1, ')'], '[': [3, ']'], '{': [2, '}'], '⟨': [0, '⟩'], '〈': [0, '〉'], '|': [4, '|'], '‖': [5, '‖'], '⌊': [6, '⌋'], '⌈': [7, '⌉'] };
const LIMITS = new Set(['lim', 'max', 'min', 'sup', 'inf', 'liminf', 'limsup', 'det', 'gcd']);
const OVER_ACCENTS = { '^': 9, 'ˆ': 9, '\u0302': 9, '~': 8, '˜': 8, '\u0303': 8, '˙': 2, '\u0307': 2, '¨': 3, '\u0308': 3, '⃛': 4, '→': 11, '\u20D7': 11, '←': 12, '↔': 13, '⌢': 19, '⌣': 20, '¯': 17, '‾': 17, '\u0305': 17 };

/**
 * A formula's MathML as MTEF 3.
 * @param {string} mathml
 * @returns {{mtef: Uint8Array, losses: Losses}}
 */
export function mtefFromMathml(mathml) {
  const losses = new Losses();
  const root = parseXml(mathml, 'The formula').documentElement;
  const out = [3, 1, 1, 3, 0, FULL];
  const kids = (el) => [...el.children].filter((c) => !['annotation', 'annotation-xml', 'none', 'mprescripts'].includes(c.localName));
  const textOf = (el) => el.textContent.replace(/\s+/g, ' ').trim();

  const char = (face, ch, embell = []) => {
    let code = ch.codePointAt(0);
    if (code > 0xFFFF) {
      const plain = ch.normalize('NFKC');
      code = plain.codePointAt(0) <= 0xFFFF ? plain.codePointAt(0) : 0x3F;
      if (code === 0x3F) losses.add('Characters MathType 3 cannot hold, written as question marks');
      else if (plain !== ch) losses.add('Double-struck, script and other letter styles, written as plain letters');
    }
    out.push(CHAR | (embell.length ? xfEMBELL << 4 : 0), face + 128, code & 0xFF, code >> 8);
    if (embell.length) { for (const e of embell) out.push(EMBELL, e); out.push(END); }
  };
  const faceOf = (el, ch) => {
    const variant = el.getAttribute('mathvariant') ?? '';
    if (el.localName === 'mn') return fnNUMBER;
    if (el.localName === 'mtext' || el.localName === 'ms') return fnTEXT;
    if (el.localName === 'mo') return isOperator(ch) || ch.codePointAt(0) > 0x7F ? fnSYMBOL : fnTEXT;
    if (/bold/.test(variant)) return fnVECTOR;
    if (/^[\u0391-\u03A9]$/.test(ch)) return fnUCGREEK;
    if (/^[\u03B1-\u03C9\u03D1\u03D5\u03D6\u03F5]$/.test(ch)) return fnLCGREEK;
    if (textOf(el).length > 1 || variant === 'normal') return /\p{L}/u.test(ch) ? fnFUNCTION : fnSYMBOL;
    return /\p{L}/u.test(ch) ? fnVARIABLE : fnSYMBOL;
  };
  const token = (el, embell = []) => {
    const chars = [...textOf(el)];
    chars.forEach((ch, i) => char(faceOf(el, ch), ch, i === chars.length - 1 ? embell : []));
  };
  const lineOf = (nodes) => {
    if (!nodes || (Array.isArray(nodes) && !nodes.length)) { out.push(LINE | (xfNULL << 4)); return; }
    out.push(LINE);
    for (const n of Array.isArray(nodes) ? nodes : [nodes]) emit(n);
    out.push(END);
  };
  const template = (sel, vari, slots, chars = []) => {
    out.push(TMPL, sel, vari, 0);
    for (const slot of slots) {
      if (slot === SUB || slot === FULL || slot === SYM) out.push(slot);
      else if (slot === EMPTY) out.push(LINE, END);
      else lineOf(slot);
    }
    for (const [face, ch] of chars) char(face, ch);
    out.push(END);
  };
  const isToken = (el) => ['mi', 'mn', 'mo', 'mtext'].includes(el?.localName);
  const signOf = (el) => (el?.localName === 'mo' ? textOf(el) : null);
  const bigOp = (sign, under, over, beside) => {
    const kind = BIG_SIGNS[sign];
    // A sign alone: an integral keeps its own place, a sum takes the kind with no limits.
    if (!under && !over) beside = kind.beside <= 23;
    const sel = beside ? kind.beside : kind.under;
    let vari;
    if (sel === 21) vari = kind.contour ? (under ? 4 : 3) : over ? 2 : under ? 1 : 0;
    else if (sel === 22 || sel === 23) vari = under || over ? 1 : 0;
    else if (sel === 24) vari = kind.contour ? 2 : over ? 0 : 1;
    else if (sel === 25 || sel === 26) vari = 1;
    else if (beside) vari = over ? 1 : 0;
    else vari = !under && !over ? 2 : over ? 1 : 0;
    if (over && (sel === 22 || sel === 23 || sel === 25 || sel === 26 || kind.contour)) losses.add('Upper limits of double, triple and contour integrals');
    template(sel, vari, [EMPTY, SUB, under ?? [], over ?? [], SYM], [[fnSYMBOL, sign]]);
    out.push(FULL);
  };

  function scripts(base, sub, sup) {
    const sign = signOf(base);
    if (sign && BIG_SIGNS[sign]) { bigOp(sign, sub, sup, true); return; }
    emit(base);
    template(15, sub && sup ? 2 : sub ? 1 : 0, [SUB, sub ?? [], sup ?? []]);
    out.push(FULL);
  }

  function underOver(el, base, under, over) {
    const sign = signOf(base);
    if (sign && BIG_SIGNS[sign]) { bigOp(sign, under, over, false); return; }
    if (LIMITS.has(textOf(base)) && isToken(base)) { template(39, under && over ? 2 : under ? 1 : 0, [base, SUB, under ?? [], over ?? []]); out.push(FULL); return; }
    const mark = over && !under ? signOf(over) : under && !over ? signOf(under) : null;
    // Braces over and under, with a label beyond them.
    const inner = [...base.children];
    if (el.localName === 'mover' && base.localName === 'mover' && /^[⏞︷]$/.test(signOf(inner[1]) ?? '')) { template(27, 0, [inner[0], SUB, over]); out.push(FULL); return; }
    if (el.localName === 'munder' && base.localName === 'munder' && /^[⏟︸]$/.test(signOf(inner[1]) ?? '')) { template(28, 0, [inner[0], SUB, under]); out.push(FULL); return; }
    if (mark && el.localName === 'mover') {
      if (/^[⏞︷]$/.test(mark)) { template(27, 0, [base, null]); return; }
      const embell = OVER_ACCENTS[mark];
      if (embell && isToken(base) && [...textOf(base)].length === 1) { token(base, [embell]); return; }
      if (embell === 17) { template(17, 0, [base]); return; }
      if (embell === 11 || embell === 12 || embell === 13) { template(47, { 11: 1, 12: 0, 13: 2 }[embell], [base]); return; }
      if (embell === 19) { template(48, 0, [base]); return; }
      if (embell) { emit(base); losses.add('Accents over more than one character'); return; }
    }
    if (mark && el.localName === 'munder') {
      if (/^[_̲¯]$/.test(mark)) { template(16, 0, [base]); return; }
      if (/^[⏟︸]$/.test(mark)) { template(28, 0, [base, null]); return; }
      if (/^[→←↔]$/.test(mark)) { template(46, { '←': 0, '→': 1, '↔': 2 }[mark], [base]); return; }
    }
    template(39, under && over ? 2 : under ? 1 : 0, [base, SUB, under ?? [], over ?? []]);
    out.push(FULL);
  }

  function fenced(el) {
    const list = kids(el);
    if (list.length < 2) return false;
    const first = list[0];
    const last = list[list.length - 1];
    if (first.localName !== 'mo' || last.localName !== 'mo' || first.getAttribute('stretchy') === 'false') return false;
    const open = textOf(first);
    const close = textOf(last);
    const known = OPEN_FENCES[open];
    let sel;
    let vari = 0;
    if (known && known[1] === close) sel = known[0];
    else if (known && close === '' && known[0] <= 5) { sel = known[0]; vari = 1; } else if (open === '') {
      const right = Object.entries(OPEN_FENCES).find(([, [s, c]]) => c === close && s <= 5);
      if (!right) return false;
      sel = right[1][0];
      vari = 2;
    } else return false;
    const [left, right] = FENCES[sel];
    template(sel, vari, [list.slice(1, -1)], [...(vari === 2 ? [] : [[fnSYMBOL, left]]), ...(vari === 1 ? [] : [[fnSYMBOL, right]])]);
    return true;
  }

  function emit(el) {
    if (!el) return;
    if (Array.isArray(el)) { el.forEach(emit); return; }
    const list = kids(el);
    switch (el.localName) {
      case 'math': case 'mstyle': case 'mpadded': case 'merror': case 'mrow':
        if (el.localName === 'mrow' && fenced(el)) return;
        list.forEach(emit);
        return;
      case 'semantics': case 'maction': emit(list[0]); return;
      case 'mphantom': case 'mspace': case 'mglyph': return;
      case 'menclose': losses.add('Boxes and strikes round parts of formulas'); list.forEach(emit); return;
      case 'mfenced': {
        const open = el.getAttribute('open') ?? '(';
        const close = el.getAttribute('close') ?? ')';
        const known = OPEN_FENCES[open];
        if (known && known[1] === close) template(known[0], 0, [list], [[fnSYMBOL, open], [fnSYMBOL, close]]);
        else { char(fnSYMBOL, open || ' '); list.forEach(emit); char(fnSYMBOL, close || ' '); }
        return;
      }
      case 'mi': case 'mn': case 'mtext': case 'ms': token(el); return;
      case 'mo': {
        const sign = textOf(el);
        if (BIG_SIGNS[sign]) { bigOp(sign, null, null, true); return; }
        if (LIMITS.has(sign)) { [...sign].forEach((ch) => char(fnFUNCTION, ch)); return; }
        token(el);
        return;
      }
      case 'mfrac':
        if (el.getAttribute('linethickness') === '0' || el.getAttribute('linethickness') === '0pt') losses.add('Binomials, written as fractions');
        template(el.getAttribute('bevelled') === 'true' ? 41 : 14, 0, [list[0], list[1]]);
        return;
      case 'msqrt': template(13, 0, [list, null]); return;
      case 'mroot': template(13, 1, [list[0], list[1]]); return;
      case 'msub': scripts(list[0], list[1], null); return;
      case 'msup': scripts(list[0], null, list[1]); return;
      case 'msubsup': scripts(list[0], list[1], list[2]); return;
      case 'munder': underOver(el, list[0], list[1], null); return;
      case 'mover': underOver(el, list[0], null, list[1]); return;
      case 'munderover': underOver(el, list[0], list[1], list[2]); return;
      case 'mmultiscripts': {
        const all = [...el.children];
        const split = all.findIndex((c) => c.localName === 'mprescripts');
        const post = (split < 0 ? all : all.slice(0, split)).slice(1);
        const pre = split < 0 ? [] : all.slice(split + 1);
        const slot = (n) => (n && n.localName !== 'none' ? n : []);
        if (pre.length) { template(44, 2, [SUB, slot(pre[0]), slot(pre[1])]); out.push(FULL); }
        scripts(all[0], post[0] && post[0].localName !== 'none' ? post[0] : null, post[1] && post[1].localName !== 'none' ? post[1] : null);
        if (post.length > 2 || pre.length > 2) losses.add('More than one pair of scripts on one sign');
        return;
      }
      case 'mtable': {
        const rows = list.filter((r) => r.localName === 'mtr' || r.localName === 'mlabeledtr').slice(0, 255);
        const cols = Math.min(255, Math.max(1, ...rows.map((r) => kids(r).length)));
        if (list.length > 255) losses.add('Matrices of more than 255 rows or columns, cut');
        out.push(MATRIX, 3, 2, 0, rows.length, cols);
        for (let i = 0; i < Math.ceil(((rows.length + 1) * 2) / 8) + Math.ceil(((cols + 1) * 2) / 8); i += 1) out.push(0);
        for (const row of rows) {
          const cells = kids(row).filter((c) => c.localName === 'mtd');
          for (let c = 0; c < cols; c += 1) lineOf(cells[c] ? kids(cells[c]) : []);
        }
        out.push(END);
        return;
      }
      default:
        if (el.namespaceURI === MATHML || el.namespaceURI === null) list.forEach(emit);
    }
  }

  if (root.localName !== 'math') throw new Error('This is not a MathML formula');
  out.push(LINE);
  emit(root);
  out.push(END, END);
  return { mtef: Uint8Array.from(out), losses };
}

/** An Equation Native stream: its header, then the MTEF. */
export function equationNative(mtef) {
  const out = new Uint8Array(28 + mtef.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, 28, true);
  view.setUint32(2, 0x00020000, true);
  view.setUint16(6, 0xC1C6, true);
  view.setUint32(8, mtef.length, true);
  out.set(mtef, 28);
  return out;
}

const COMP_OBJ = (() => {
  const text = (s) => { const b = new TextEncoder().encode(`${s}\0`); return [b.length, 0, 0, 0, ...b]; };
  return Uint8Array.from([
    0x01, 0x00, 0xFE, 0xFF, 0x03, 0x0A, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF, ...CLSID,
    ...text('Microsoft Equation 3.0'), ...text('DS Equation'), ...text('Equation.3'),
    0xF4, 0x39, 0xB2, 0x71, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ]);
})();

/**
 * A formula as a MathType 3 file, the OLE object Word and LibreOffice exchange.
 * @param {string} mathml
 * @returns {{bytes: Uint8Array, losses: Losses}}
 */
export function writeMathType(mathml) {
  const { mtef, losses } = mtefFromMathml(mathml);
  const bytes = writeCfb(new Map([
    ['\u0001CompObj', COMP_OBJ],
    ['\u0001Ole', Uint8Array.from([1, 0, 0, 2, ...Array(16).fill(0)])],
    ['Equation Native', equationNative(mtef)],
  ]), { clsid: CLSID });
  losses.add('Fonts, sizes and spacing of the formula, which MathType 3 keeps in its own way');
  return { bytes, losses };
}
