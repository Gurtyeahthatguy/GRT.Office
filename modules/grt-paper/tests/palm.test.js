// @vitest-environment jsdom

/** PalmDoc documents, built here as a Palm database of a header record and text records. */

import { describe, it, expect } from 'vitest';
import { readPalm, unpackPalm, isPalmDoc } from '../src/js/core/formats/palm.js';
import { readOldText, OLD_TEXT_EXTENSIONS } from '../src/js/core/formats/old-text.js';

const bytesOf = (text) => [...text].map((c) => c.charCodeAt(0));
const be16 = (n) => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n) => [...be16(n >>> 16), ...be16(n & 0xffff)];

/** A Palm database of type TEXt by REAd, its first record PalmDoc's header. */
function palmDoc(texts, { compression = 2, extra = [] } = {}) {
  const head = [...be16(compression), 0, 0, ...be32(texts.flat().length), ...be16(texts.length), ...be16(4096), 0, 0, 0, 0];
  const records = [head, ...texts, ...extra];
  const header = new Array(78).fill(0);
  header.splice(0, 9, ...bytesOf('My notes\0'));
  header.splice(60, 8, ...bytesOf('TEXtREAd'));
  header.splice(76, 2, ...be16(records.length));
  let offset = 78 + records.length * 8 + 2;
  const list = [];
  for (const r of records) { list.push(...be32(offset), 0, 0, 0, 0); offset += r.length; }
  return Uint8Array.from([...header, ...list, 0, 0, ...records.flat()]);
}

describe('PalmDoc', () => {
  it('unpacks literals, copies and a space joined to a letter', () => {
    expect(String.fromCharCode(...unpackPalm(Uint8Array.from([...bytesOf('Hello'), 0xc8, 0x80, 0x31, 0x02, 0xe9, 0x0a])))).toBe('Hello Hello\xe9\n');
  });

  it('reads the text a paragraph a line, packed or not', () => {
    const packed = palmDoc([[...bytesOf('Hello'), 0xc8, 0x80, 0x31, 0x0a, ...bytesOf('caf'), 0x01, 0xe9, 0x0a], [...bytesOf('\nLast line\n')]], { extra: [[1, 2, 3]] });
    expect(isPalmDoc(packed)).toBe(true);
    const { document, losses } = readPalm(packed);
    expect(document.blocks.map((b) => b.runs.map((r) => r.text).join(''))).toEqual(['Hello Hello', 'café', '', 'Last line']);
    expect(losses.lines()).toEqual(['Bookmarks, left out']);
    const plain = readPalm(palmDoc([bytesOf('One\r\nTwo')], { compression: 1 }));
    expect(plain.document.blocks.map((b) => b.runs.map((r) => r.text).join(''))).toEqual(['One', 'Two']);
  });

  it('opens through the old formats', async () => {
    expect(OLD_TEXT_EXTENSIONS).toContain('pdb');
    const bytes = palmDoc([bytesOf('Hi')], { compression: 1 });
    const { document } = await readOldText('pdb', { bytes: async () => bytes }, { readOdt: null });
    expect(document.blocks[0].runs[0].text).toBe('Hi');
  });
});

describe('PalmDoc files that are damaged or hostile', () => {
  it('refuses what is not a PalmDoc, and packing it does not know', () => {
    expect(() => readPalm(new Uint8Array(100))).toThrow('not a Palm text document');
    const plucker = palmDoc([bytesOf('x')]);
    plucker.set(bytesOf('DataPlkr'), 60);
    expect(() => readPalm(plucker)).toThrow('not a Palm');
    expect(() => readPalm(palmDoc([bytesOf('x')], { compression: 17480 }))).toThrow('packed in a way');
    expect(() => readPalm(new Uint8Array(65 * 1024 * 1024))).toThrow('too large');
  });

  it('refuses copies from before the start, runs cut short and records outside the file', () => {
    expect(() => unpackPalm(Uint8Array.from([0x41, 0x80, 0x31]))).toThrow('before its start');
    expect(() => unpackPalm(Uint8Array.from([0x41, 0x80]))).toThrow('ends inside a run');
    expect(() => unpackPalm(Uint8Array.from([0x05, 0x41]))).toThrow('ends inside a run');
    const cut = palmDoc([bytesOf('Some text here')]);
    expect(() => readPalm(cut.subarray(0, 90))).toThrow('damaged');
    const lying = palmDoc([bytesOf('x')]);
    lying.set(be32(0xffffff), 78 + 8);
    expect(() => readPalm(lying)).toThrow('outside it');
  });

  it('stops a record that unpacks past its size', () => {
    // Each pair copies ten letters from one back, so a few bytes would grow without end.
    const bomb = Uint8Array.from([0x41, ...Array(20000).fill([0x80, 0x0f]).flat()]);
    expect(() => unpackPalm(bomb)).toThrow('past its size');
  });
});
