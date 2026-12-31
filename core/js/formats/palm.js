/** PalmDoc, the Palm's text documents and e-books (.pdb of type TEXt and creator REAd), read only: their text, a paragraph a line. */

import { Losses } from '../losses.js';
import { paragraph } from './flow.js';
import { decodeWith } from './flat-sheet.js';

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_TEXT = 50_000_000;
const MAX_RECORD = 65536;
const MAX_BLOCKS = 500_000;
const NOT_PALM = 'This is not a Palm text document';

const u16 = (b, at) => (b[at] << 8) | b[at + 1];
const u32 = (b, at) => b[at] * 2 ** 24 + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);
const tag = (b, at) => String.fromCharCode(...b.subarray(at, at + 4));

/** Whether the bytes are a Palm database holding a PalmDoc. */
export function isPalmDoc(bytes) {
  return bytes.length >= 86 && tag(bytes, 60) === 'TEXt' && tag(bytes, 64) === 'REAd';
}

/** One record unpacked by PalmDoc's own scheme: literals, runs copied from what came before, and a space joined to a letter. */
export function unpackPalm(data, limit = MAX_RECORD) {
  const out = [];
  for (let i = 0; i < data.length; i += 1) {
    const c = data[i];
    if (c >= 1 && c <= 8) {
      if (i + c >= data.length) throw new Error('This document is damaged: a record ends inside a run');
      for (let k = 1; k <= c; k += 1) out.push(data[i + k]);
      i += c;
    } else if (c < 0x80) out.push(c);
    else if (c >= 0xc0) out.push(0x20, c ^ 0x80);
    else {
      if (i + 1 >= data.length) throw new Error('This document is damaged: a record ends inside a run');
      const pair = ((c << 8) | data[i + 1]) & 0x3fff;
      i += 1;
      const distance = pair >> 3;
      const length = (pair & 7) + 3;
      if (distance < 1 || distance > out.length) throw new Error('This document is damaged: a run copies from before its start');
      for (let k = 0; k < length; k += 1) out.push(out[out.length - distance]);
    }
    if (out.length > limit) throw new Error('This document is damaged: a record unpacks past its size');
  }
  return Uint8Array.from(out);
}

/** Reads a PalmDoc into a Paper document. */
export function readPalm(bytes) {
  if (bytes.length > MAX_BYTES) throw new Error('This file is too large to be a Palm document');
  if (!isPalmDoc(bytes)) throw new Error(NOT_PALM);
  const losses = new Losses();
  const count = u16(bytes, 76);
  if (count < 1 || 78 + count * 8 > bytes.length) throw new Error('This document is damaged: its records are missing');
  const starts = Array.from({ length: count }, (_, i) => u32(bytes, 78 + i * 8));
  const record = (i) => {
    const start = starts[i];
    const end = i + 1 < count ? starts[i + 1] : bytes.length;
    if (start < 78 + count * 8 || end > bytes.length || end < start) throw new Error('This document is damaged: a record lies outside it');
    return bytes.subarray(start, end);
  };
  const head = record(0);
  if (head.length < 16) throw new Error('This document is damaged: its first record is too short');
  const compression = u16(head, 0);
  if (compression !== 1 && compression !== 2) throw new Error('This Palm document is packed in a way GRT does not know');
  const textRecords = Math.min(u16(head, 8), count - 1);
  const parts = [];
  let size = 0;
  for (let i = 1; i <= textRecords; i += 1) {
    const part = compression === 2 ? unpackPalm(record(i)) : record(i).subarray(0, MAX_RECORD);
    size += part.length;
    if (size > MAX_TEXT) { losses.add('Text past fifty million characters, left out'); break; }
    parts.push(decodeWith(part, 'windows-1252'));
  }
  if (count - 1 > textRecords) losses.add('Bookmarks, left out');
  const lines = parts.join('').replace(/\r\n?/g, '\n').replace(/\x00/g, '').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  if (lines.length > MAX_BLOCKS) losses.add('Paragraphs past half a million, left out');
  const blocks = lines.slice(0, MAX_BLOCKS).map((line) => paragraph([{ text: line }]));
  return { document: { version: 1, type: 'paper', blocks }, images: new Map(), losses };
}
