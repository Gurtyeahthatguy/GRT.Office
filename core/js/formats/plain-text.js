/** Plain text, as Writer's Text and Text - Choose Encoding filters: one line a paragraph, in the character set chosen. */

import { OBJECT, flattenNestedTables, withoutDeletions } from '../editor/model.js';
import { fieldText } from '../editor/doc-fields.js';

/** The character sets offered; those that only read are the ones a byte cannot hold one character of. */
export const CHARSETS = [
  ['utf-8', 'Unicode (UTF-8)'],
  ['utf-8-bom', 'Unicode (UTF-8), with a byte order mark'],
  ['utf-16le', 'Unicode (UTF-16, little-endian)'],
  ['utf-16be', 'Unicode (UTF-16, big-endian)'],
  ['windows-1252', 'Western Europe (Windows-1252)'],
  ['iso-8859-1', 'Western Europe (ISO-8859-1)'],
  ['iso-8859-15', 'Western Europe (ISO-8859-15, with the euro)'],
  ['macintosh', 'Western Europe (Apple Macintosh)'],
  ['ibm866', 'Cyrillic (DOS 866)'],
  ['windows-1250', 'Central Europe (Windows-1250)'],
  ['iso-8859-2', 'Central Europe (ISO-8859-2)'],
  ['windows-1251', 'Cyrillic (Windows-1251)'],
  ['koi8-r', 'Cyrillic (KOI8-R)'],
  ['windows-1253', 'Greek (Windows-1253)'],
  ['iso-8859-7', 'Greek (ISO-8859-7)'],
  ['windows-1254', 'Turkish (Windows-1254)'],
  ['windows-1257', 'Baltic (Windows-1257)'],
  ['shift_jis', 'Japanese (Shift_JIS), reading only'],
  ['euc-jp', 'Japanese (EUC-JP), reading only'],
  ['gb18030', 'Chinese simplified (GB18030), reading only'],
  ['big5', 'Chinese traditional (Big5), reading only'],
  ['euc-kr', 'Korean (EUC-KR), reading only'],
];
const READ_ONLY = new Set(['shift_jis', 'euc-jp', 'gb18030', 'big5', 'euc-kr']);
export const WRITABLE_CHARSETS = CHARSETS.filter(([id]) => !READ_ONLY.has(id));
export const isCharset = (id) => CHARSETS.some(([known]) => known === id);

export const LINE_ENDS = { lf: '\n', crlf: '\r\n', cr: '\r' };

/** The text of a file in a character set; with 'auto', a byte order mark or valid UTF-8 decides, and sure says whether one did. */
export function decodeText(bytes, charset = 'auto') {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (charset === 'auto') {
    if (data[0] === 0xEF && data[1] === 0xBB && data[2] === 0xBF) return { text: new TextDecoder('utf-8').decode(data.subarray(3)), charset: 'utf-8-bom', sure: true };
    if (data[0] === 0xFF && data[1] === 0xFE) return { text: new TextDecoder('utf-16le').decode(data.subarray(2)), charset: 'utf-16le', sure: true };
    if (data[0] === 0xFE && data[1] === 0xFF) return { text: new TextDecoder('utf-16be').decode(data.subarray(2)), charset: 'utf-16be', sure: true };
    // Text with a zero in every other byte is UTF-16 without its mark.
    const sample = data.subarray(0, 4000);
    let evenZero = 0;
    let oddZero = 0;
    for (let i = 0; i < sample.length; i += 1) if (sample[i] === 0) { if (i % 2) oddZero += 1; else evenZero += 1; }
    if (sample.length >= 4 && oddZero > sample.length / 4 && evenZero === 0) return { text: new TextDecoder('utf-16le').decode(data), charset: 'utf-16le', sure: false };
    if (sample.length >= 4 && evenZero > sample.length / 4 && oddZero === 0) return { text: new TextDecoder('utf-16be').decode(data), charset: 'utf-16be', sure: false };
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(data), charset: 'utf-8', sure: true };
    } catch {
      return { text: new TextDecoder('windows-1252').decode(data), charset: 'windows-1252', sure: false };
    }
  }
  if (charset === 'utf-8-bom') return { text: new TextDecoder('utf-8').decode(data[0] === 0xEF && data[1] === 0xBB && data[2] === 0xBF ? data.subarray(3) : data), charset, sure: true };
  const text = new TextDecoder(charset).decode(data);
  return { text: /^utf-16/.test(charset) && text.startsWith('\uFEFF') ? text.slice(1) : text, charset, sure: true };
}

const tables = new Map();
/** A single-byte character set's characters, learnt from the decoder itself. */
function tableOf(charset) {
  if (!tables.has(charset)) {
    // The Encoding Standard reads ISO-8859-1 as windows-1252; written, it is the first 256 code points and nothing more.
    const latin1 = charset === 'iso-8859-1';
    const decoder = new TextDecoder(charset);
    const map = new Map();
    for (let byte = 0; byte < 256; byte += 1) {
      const ch = latin1 ? String.fromCharCode(byte) : decoder.decode(new Uint8Array([byte]));
      if (ch.length === 1 && ch !== '\uFFFD' && !map.has(ch)) map.set(ch, byte);
    }
    tables.set(charset, map);
  }
  return tables.get(charset);
}

/**
 * Text as bytes in a character set; a character the set cannot hold becomes a question mark, and is counted.
 * @returns {{bytes: Uint8Array, unmapped: number}}
 */
export function encodeText(text, charset = 'utf-8') {
  if (charset === 'utf-8' || charset === 'utf-8-bom') {
    const body = new TextEncoder().encode(text);
    if (charset === 'utf-8') return { bytes: body, unmapped: 0 };
    const bytes = new Uint8Array(body.length + 3);
    bytes.set([0xEF, 0xBB, 0xBF]);
    bytes.set(body, 3);
    return { bytes, unmapped: 0 };
  }
  if (charset === 'utf-16le' || charset === 'utf-16be') {
    const bytes = new Uint8Array(2 + text.length * 2);
    const little = charset === 'utf-16le';
    bytes.set(little ? [0xFF, 0xFE] : [0xFE, 0xFF]);
    for (let i = 0; i < text.length; i += 1) {
      const unit = text.charCodeAt(i);
      bytes[2 + i * 2] = little ? unit & 0xFF : unit >> 8;
      bytes[3 + i * 2] = little ? unit >> 8 : unit & 0xFF;
    }
    return { bytes, unmapped: 0 };
  }
  if (READ_ONLY.has(charset) || !isCharset(charset)) throw new Error(`Text cannot be written in ${charset}`);
  const table = tableOf(charset);
  const out = [];
  let unmapped = 0;
  for (const ch of text) {
    const byte = table.get(ch);
    if (byte === undefined) { out.push(0x3F); unmapped += 1; } else out.push(byte);
  }
  return { bytes: Uint8Array.from(out), unmapped };
}

/** The line ending a text uses most. */
export function lineEndOf(text) {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const cr = (text.match(/\r(?!\n)/g) ?? []).length;
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length;
  return crlf >= lf && crlf >= cr && crlf > 0 ? 'crlf' : cr > lf ? 'cr' : 'lf';
}

/** A text's paragraphs as blocks: one line one paragraph, as Writer reads a text file. */
export function blocksFromText(text, makeBlock) {
  const lines = String(text).replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  return lines.map((line) => {
    const block = makeBlock('paragraph');
    // A character the editor keeps for its objects cannot come from a file.
    block.runs = [{ text: line.replaceAll(OBJECT, '') }];
    return block;
  });
}

/** What an object shows in plain text: a formula its TeX, a note its number, a citation its key. */
function objectText(object, notes, shown) {
  const own = shown?.(object);
  if (typeof own === 'string') return own;
  if (object?.type === 'math') return object.tex ?? '';
  if (object?.type === 'note') return `[${notes.push(object)}]`;
  if (object?.type === 'cite') return `[${object.key ?? ''}]`;
  if (object?.type === 'field') { try { return fieldText(object) ?? ''; } catch { return ''; } }
  if (object?.type === 'ruby') return object.base ?? '';
  return '';
}

/**
 * A document as plain text: one line a paragraph, list items with their marks, each table cell on a line of its own,
 * and the notes at the end.
 * @param {{blocks: Object[]}} document
 * @param {string} lineEnd one of LINE_ENDS
 * @param {{shown?: (object: Object) => ?string}} options what a field or control shows, as the program works it out
 */
export function documentText(given, lineEnd = 'lf', { shown = null } = {}) {
  // A table inside a cell is kept as its text, which this format holds.
  const { document } = flattenNestedTables(withoutDeletions(given));
  const notes = [];
  const runs = (list) => (list ?? []).map((run) => (run.text === OBJECT ? objectText(run.object, notes, shown) : run.text)).join('').replace(/\n/g, ' ');
  const lines = [];
  const walk = (blocks) => {
    for (const block of blocks ?? []) {
      if (block.kind === 'list') {
        const counters = [];
        for (const item of block.items ?? []) {
          counters.length = (item.level ?? 0) + 1;
          counters[item.level ?? 0] = (counters[item.level ?? 0] ?? 0) + 1;
          const mark = block.listType === 'number' ? `${counters[item.level ?? 0]}.` : block.listType === 'todo' ? (item.checked ? '[x]' : '[ ]') : '•';
          lines.push(`${'\t'.repeat(item.level ?? 0)}${mark} ${runs(item.runs)}`);
        }
      } else if (block.kind === 'table') {
        for (const row of block.rows ?? []) for (const cell of row.cells ?? []) if (!cell.hidden) lines.push(runs(cell.runs));
      } else if (Array.isArray(block.runs)) lines.push(runs(block.runs));
    }
  };
  walk(document.blocks);
  for (let i = 0; i < notes.length; i += 1) {
    const text = runs(notes[i].runs).trim();
    if (i === 0) lines.push('');
    lines.push(`[${i + 1}] ${text}`);
  }
  const end = LINE_ENDS[lineEnd] ?? '\n';
  return lines.join(end) + end;
}
