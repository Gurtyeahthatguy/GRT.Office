/**
 * Microsoft Write (.wri) and Word for DOS documents, read only: one format, Write being Word's smaller sibling.
 * Text, its bold, italic, underline, size, font and raised or lowered letters, paragraphs' alignment,
 * indent and line spacing, page breaks, the page's size and margins, and the running head and foot.
 */

import { Losses } from '../losses.js';
import { pageSizeFields } from '../editor/model.js';
import { paragraph } from './flow.js';
import { decodeWith } from './flat-sheet.js';

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_RUNS = 1_000_000;
const MAX_BLOCKS = 500_000;
const PAGE = 128;
const NOT_WRITE = 'This is not a Write or Word for DOS document';

const u16 = (b, at) => b[at] | (b[at + 1] << 8);
const i16 = (b, at) => (u16(b, at) << 16) >> 16;
const u32 = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + b[at + 3] * 2 ** 24;

/** Whether the bytes start as Write and Word for DOS start, and which of the two the extension says. */
export function isWrite(bytes) {
  return bytes.length >= PAGE && [0xbe31, 0xbe32, 0xbe33, 0xbe34].includes(u16(bytes, 0)) && u16(bytes, 2) === 0 && u16(bytes, 4) === 0xab00;
}

// The properties a run or paragraph has before its own bytes change them.
const CHP = [1, 0, 24, 0, 0, 0];
const PAP = [61, 0, 30, 0, 0, 0, 0, 0, 0, 0, 240, 0, 0, 0, 0, 0, 0];

/**
 * The runs of properties the pages from `first` to `last` hold, as file offsets and the bytes that differ from the defaults.
 * Each page is a formatted disk page: its first offset, the runs' ends and offsets into its own end, their count last.
 */
function propertyRuns(bytes, first, last, defaults) {
  const runs = [];
  for (let page = first; page < last && (page + 1) * PAGE <= bytes.length; page += 1) {
    const base = page * PAGE;
    let start = u32(bytes, base);
    const count = Math.min(bytes[base + PAGE - 1], 20);
    for (let i = 0; i < count; i += 1) {
      const fod = base + 4 + i * 6;
      const limit = u32(bytes, fod);
      const offset = u16(bytes, fod + 4);
      const prop = [...defaults];
      if (offset !== 0xffff && offset + 4 < PAGE - 1) {
        const at = base + 4 + offset;
        const size = Math.min(bytes[at], PAGE - 1 - (4 + offset + 1), prop.length);
        for (let k = 0; k < size; k += 1) prop[k] = bytes[at + 1 + k];
      }
      if (limit > start) runs.push({ start, limit, prop });
      if (runs.length > MAX_RUNS) throw new Error('This document has too many runs of text to open');
      start = limit;
    }
  }
  return runs;
}

/** The run that covers a file offset, walking forward from the last one found. */
function cursor(runs, defaults) {
  let i = 0;
  return (fc) => {
    while (i < runs.length && runs[i].limit <= fc) i += 1;
    return i < runs.length && runs[i].start <= fc ? runs[i].prop : defaults;
  };
}

/** Write's table of font names: entries of a size, a family and a name, an entry of 0xFFFF moving to the next page. */
function fontNames(bytes, page, end) {
  const names = [];
  if (!page || page >= end) return names;
  let at = page * PAGE + 2;
  let guard = 0;
  while (at + 2 <= bytes.length && names.length < 256 && (guard += 1) < 2048) {
    const size = u16(bytes, at);
    if (size === 0) break;
    if (size === 0xffff) {
      page = Math.floor(at / PAGE) + 1;
      if (page >= end) break;
      at = page * PAGE;
      continue;
    }
    const stop = Math.min(at + 2 + size, bytes.length);
    let nul = at + 3;
    while (nul < stop && bytes[nul] !== 0) nul += 1;
    const name = decodeWith(bytes.subarray(at + 3, nul), 'windows-1252');
    names.push(/^[\x20-\x7e\u00a0-\u00ff]{1,40}$/.test(name) ? name : null);
    at += 2 + size;
  }
  return names;
}

/** The page's size and margins from the section's properties, kept on a page of their own when there are any, in millimetres. */
function pageOf(bytes, pnSep, pnSetb) {
  const sep = pnSetb > pnSep && (pnSep + 1) * PAGE <= bytes.length ? bytes.subarray(pnSep * PAGE, pnSep * PAGE + 23) : null;
  // Write's defaults: a Letter page, an inch above and below, an inch and a quarter at the sides.
  const field = (at, fallback) => (sep && sep[0] >= at + 1 ? u16(sep, at) : fallback);
  const height = field(3, 15840);
  const width = field(5, 12240);
  const top = field(9, 1440);
  const tall = field(11, 12960);
  const left = field(13, 1800);
  const wide = field(15, 8640);
  if (width < 2000 || height < 2000 || width > 32000 || height > 32000) return null;
  const mm = (twips) => twips / 56.7;
  const clamp = (twips) => Math.max(5, Math.min(60, Math.round(mm(twips) * 10) / 10));
  return {
    ...pageSizeFields(mm(width), mm(height)),
    orientation: width > height ? 'landscape' : 'portrait',
    margins: { top: clamp(top), bottom: clamp(height - top - tall), left: clamp(left), right: clamp(width - left - wide) },
  };
}

/**
 * Reads a Write or Word for DOS document into a Paper document.
 * @param {Uint8Array} bytes
 * @param {{dos?: boolean}} options Word for DOS, whose text is in the PC's code page and whose fonts are its printer's
 */
export function readWrite(bytes, { dos = false } = {}) {
  if (bytes.length > MAX_BYTES) throw new Error('This file is too large to be a Write document');
  if (!isWrite(bytes)) throw new Error(NOT_WRITE);
  const losses = new Losses();
  const fcMac = Math.min(u32(bytes, 14), bytes.length);
  if (fcMac < PAGE) throw new Error(NOT_WRITE);
  const pnPara = u16(bytes, 18);
  const pnFntb = u16(bytes, 20);
  const pnSep = u16(bytes, 22);
  const pnSetb = u16(bytes, 24);
  const pnFfntb = u16(bytes, 28);
  const pnMac = u16(bytes, 96) || Math.ceil(bytes.length / PAGE);
  const pnChar = Math.ceil(fcMac / PAGE);
  if (pnPara < pnChar || pnFntb < pnPara) throw new Error('This document is damaged: its properties do not follow its text');

  const chars = cursor(propertyRuns(bytes, pnChar, pnPara, CHP), CHP);
  const paras = propertyRuns(bytes, pnPara, pnFntb, PAP);
  const papAt = cursor(paras, PAP);
  // Write names its fonts; Word for DOS leaves them to the printer, and a .doc that names them is Write's.
  const table = fontNames(bytes, pnFfntb, pnMac);
  const word = dos && !table.some(Boolean);
  const fonts = word ? [] : table;
  if (word && pnSep > pnFntb) losses.add('Footnotes, kept as text at the end');
  if (word && bytes[30] > 0x20 && bytes[30] < 0x7f) losses.add('Styles kept in a separate style sheet, left out');
  if (u16(bytes, 0) === 0xbe32) losses.add('Objects embedded from other programs, left out');
  const high = decodeWith(Uint8Array.from({ length: 128 }, (_, i) => 128 + i), word ? 'ibm437' : 'windows-1252');
  // The marks of a run of properties, worked out once for all its letters.
  const marksOf = new Map();
  const marksFor = (chp) => {
    if (marksOf.has(chp)) return marksOf.get(chp);
    const marks = {};
    if (chp[1] & 1) marks.bold = true;
    if (chp[1] & 2) marks.italic = true;
    if (chp[3] & 1) marks.underline = true;
    const position = (chp[5] << 24) >> 24;
    if (position > 0) marks.sup = true;
    if (position < 0) marks.sub = true;
    if (chp[2] >= 8) marks.size = chp[2] / 2;
    const font = fonts[(chp[1] >> 2) | ((chp[4] & 7) << 6)];
    if (font) marks.font = font;
    const entry = { marks, key: JSON.stringify(marks) };
    marksOf.set(chp, entry);
    return entry;
  };

  const blocks = [];
  const running = { header: null, footer: null, firstToo: false };
  let breakNext = false;

  const runsOf = (from, to, slot) => {
    const runs = [];
    let lastKey = null;
    for (let fc = from; fc < to; fc += 1) {
      const byte = bytes[fc];
      const chp = chars(fc);
      let text;
      if (byte === 0x09) text = '\t';
      else if (byte === 0x0b) text = '\n';
      else if (byte === 0x1f) text = '\u00ad';
      else if (byte === 0x01 && chp[3] & 0x40) text = slot ? '{page}' : '';
      else if (byte < 0x20) text = '';
      else text = byte < 0x80 ? String.fromCharCode(byte) : high[byte - 128];
      if (!text) continue;
      const { marks, key } = marksFor(chp);
      if (key === lastKey) runs[runs.length - 1].text += text;
      else { runs.push({ text, ...marks }); lastKey = key; }
    }
    return runs;
  };

  let start = PAGE;
  for (let fc = PAGE; fc <= fcMac; fc += 1) {
    const end = fc === fcMac;
    const byte = bytes[fc];
    if (!end && byte !== 0x0a && byte !== 0x0c) continue;
    const textEnd = !end && byte === 0x0a && bytes[fc - 1] === 0x0d ? fc - 1 : fc;
    if (end && textEnd === start) break;
    const pap = papAt(start);
    const rhc = pap[16];
    if (rhc & 0x10) losses.add('Pictures, left out');
    else if (rhc & 0x06) {
      const text = runsOf(start, textEnd, true).map((r) => r.text).join('').trim();
      const part = rhc & 1 ? 'footer' : 'header';
      if (text && !running[part]) running[part] = { text, align: { 1: 'center', 2: 'right' }[pap[1] & 3] ?? 'left' };
      if (rhc & 0x08) running.firstToo = true;
    } else if (textEnd > start || byte !== 0x0c) {
      if (blocks.length >= MAX_BLOCKS) { losses.add('Paragraphs past half a million, left out'); break; }
      const extra = { align: { 1: 'center', 2: 'right', 3: 'justify' }[pap[1] & 3] ?? 'left' };
      // Write sets no space between paragraphs, and spaces lines by the twentieth of a point, 240 for single.
      const para = { spaceAfter: 0 };
      const left = i16(pap, 6);
      if (left > 0) para.indent = Math.round(left / 2) / 10;
      const line = u16(pap, 10);
      para.lineHeight = Math.round(((line > 0 ? line : 240) / 240) * 1.15 * 100) / 100;
      extra.para = para;
      if (breakNext) { extra.breakBefore = true; breakNext = false; }
      blocks.push(paragraph(runsOf(start, textEnd, false), extra));
    }
    if (!end && byte === 0x0c) breakNext = true;
    start = fc + 1;
  }
  if (!blocks.length) blocks.push(paragraph([]));

  const page = pageOf(bytes, pnSep, pnSetb) ?? {};
  page.running = {
    firstDifferent: !running.firstToo && !!(running.header || running.footer),
    evenDifferent: false,
    header: { default: running.header, first: null, even: null },
    footer: { default: running.footer, first: null, even: null },
  };
  return { document: { version: 1, type: 'paper', page, blocks }, images: new Map(), losses };
}
