// @vitest-environment jsdom

/** Microsoft Write and Word for DOS documents, built here page by page as Write 3 lays them out. */

import { describe, it, expect } from 'vitest';
import { readWrite, isWrite } from '../src/js/core/formats/ms-write.js';
import { readOldText, OLD_TEXT_EXTENSIONS } from '../src/js/core/formats/old-text.js';
import { readDoc } from '../src/js/core/formats/doc.js';

const PAGE = 128;
const bytesOf = (text) => [...text].map((c) => c.charCodeAt(0));
const put16 = (out, at, n) => { out[at] = n & 0xff; out[at + 1] = (n >> 8) & 0xff; };
const put32 = (out, at, n) => { put16(out, at, n & 0xffff); put16(out, at + 2, n >>> 16); };

/** One formatted disk page: runs ending at a character, each with the property bytes that differ from the defaults, or none. */
function fkp(runs) {
  const page = new Uint8Array(PAGE);
  put32(page, 0, PAGE);
  let end = PAGE - 1;
  runs.forEach(({ limit, prop }, i) => {
    const fod = 4 + i * 6;
    put32(page, fod, PAGE + limit);
    if (!prop) { put16(page, fod + 4, 0xffff); return; }
    end -= prop.length + 1;
    page[end] = prop.length;
    page.set(prop, end + 1);
    put16(page, fod + 4, end - 4);
  });
  page[PAGE - 1] = runs.length;
  return page;
}

/** A Write file: its header, its text, the pages of character and paragraph properties, the section, its table and the fonts. */
function writeFile({ text, chars, paras, sep = null, fonts = [], ident = 0xbe31 }) {
  const fcMac = PAGE + text.length;
  const pnChar = Math.ceil(fcMac / PAGE);
  const pnPara = pnChar + 1;
  const pnSep = pnPara + 1;
  const pnSetb = sep ? pnSep + 1 : pnSep;
  const pnPgtb = pnSetb + 1;
  const pnFfntb = fonts.length ? pnPgtb + 1 : 0;
  const pnMac = (fonts.length ? pnFfntb : pnPgtb) + 1;
  const out = new Uint8Array(pnMac * PAGE);
  put16(out, 0, ident);
  put16(out, 4, 0xab00);
  put32(out, 14, fcMac);
  put16(out, 18, pnPara);
  put16(out, 20, pnSep);
  put16(out, 22, pnSep);
  put16(out, 24, pnSetb);
  put16(out, 26, pnPgtb);
  put16(out, 28, pnFfntb);
  put16(out, 96, pnMac);
  out.set(bytesOf(text), PAGE);
  out.set(fkp(chars), pnChar * PAGE);
  out.set(fkp(paras), pnPara * PAGE);
  if (sep) out.set(sep, pnSep * PAGE);
  if (fonts.length) {
    let at = pnFfntb * PAGE;
    put16(out, at, fonts.length);
    at += 2;
    for (const name of fonts) {
      put16(out, at, name.length + 2);
      out[at + 2] = 0x20;
      out.set(bytesOf(name), at + 3);
      at += 4 + name.length;
    }
  }
  return out;
}

const twips = (n) => [n & 0xff, (n >> 8) & 0xff];
const pap = ({ jc = 0, left = 0, line = 240, rhc = 0 }) => [61, jc, 30, 0, 0, 0, ...twips(left), 0, 0, ...twips(line), 0, 0, 0, 0, rhc];

const TEXT = 'Page \x01\r\nCentered title\r\nPlain x2 caf\xe9\r\n\x0cAfter the break\r\n';
const SAMPLE = {
  text: TEXT,
  chars: [
    { limit: 5 }, { limit: 6, prop: [1, 0, 24, 0x40] }, { limit: 8 },
    { limit: 22, prop: [1, 1 | (1 << 2), 32] }, { limit: 31 }, { limit: 32, prop: [1, 0, 24, 0, 0, 6] }, { limit: TEXT.length },
  ],
  paras: [
    { limit: 8, prop: pap({ jc: 1, rhc: 0x06 }) }, { limit: 24, prop: [61, 1] }, { limit: 40 },
    { limit: TEXT.length, prop: pap({ jc: 3, left: 720, line: 480 }) },
  ],
  // An A4 page with margins of 20 mm above and below and 25 mm at the sides.
  sep: [22, 0, 0, ...twips(16838), ...twips(11906), 1, 0, ...twips(1134), ...twips(14570), ...twips(1418), ...twips(9070), 0, 0, 0, 0, 0, 0],
  fonts: ['Arial', 'Courier New'],
};

const textOf = (block) => block.runs.map((r) => r.text).join('');

describe('Microsoft Write', () => {
  it('reads text, its looks, paragraphs, the page and its running head', () => {
    const bytes = writeFile(SAMPLE);
    expect(isWrite(bytes)).toBe(true);
    const { document, losses } = readWrite(bytes);
    expect(document.page).toMatchObject({ size: 'A4', orientation: 'portrait', margins: { top: 20, bottom: 20, left: 25, right: 25 } });
    expect(document.page.running.header.default).toEqual({ text: 'Page {page}', align: 'center' });
    expect(document.page.running.firstDifferent).toBe(true);
    const [title, plain, after] = document.blocks;
    expect(document.blocks).toHaveLength(3);
    expect(title).toMatchObject({ kind: 'paragraph', align: 'center', para: { spaceAfter: 0, lineHeight: 1.15 } });
    expect(title.runs).toEqual([{ text: 'Centered title', bold: true, size: 16, font: 'Courier New' }]);
    expect(textOf(plain)).toBe('Plain x2 café');
    expect(plain.runs.find((r) => r.text === '2')).toMatchObject({ sup: true, size: 12, font: 'Arial' });
    expect(plain.runs[0]).toEqual({ text: 'Plain x', size: 12, font: 'Arial' });
    expect(after).toMatchObject({ align: 'justify', breakBefore: true, para: { indent: 36, lineHeight: 2.3 } });
    expect(textOf(after)).toBe('After the break');
    expect(losses.lines()).toEqual([]);
  });

  it('opens through the old formats, a Word for DOS file by its bytes and a Word one still through Word', async () => {
    expect(OLD_TEXT_EXTENSIONS).toContain('wri');
    const bytes = writeFile(SAMPLE);
    const fromWri = await readOldText('wri', { bytes: async () => bytes }, { readOdt: null });
    expect(fromWri.document.blocks).toHaveLength(3);
    // Word for DOS names no fonts and writes in the PC's code page.
    const dos = writeFile({ text: 'Caf\x82 cr\x8ame\r\n', chars: [{ limit: 13 }], paras: [{ limit: 13 }] });
    const fromDoc = await readOldText('doc', { bytes: async () => dos }, { readOdt: null });
    expect(textOf(fromDoc.document.blocks[0])).toBe('Café crème');
    expect(fromDoc.document.blocks[0].runs[0].font).toBeUndefined();
    // A Write file saved as .doc keeps its fonts and Windows' letters.
    const named = await readOldText('doc', { bytes: async () => bytes }, { readOdt: null });
    expect(textOf(named.document.blocks[1])).toBe('Plain x2 café');
    expect(await readOldText('doc', { bytes: async () => new Uint8Array(512) }, { readOdt: null })).toBeNull();
  });

  it('names what it leaves out: pictures, objects, footnotes and a style sheet', () => {
    const text = 'Before\r\nPICTUREDATA\r\nAfter\r\n';
    const bytes = writeFile({ text, ident: 0xbe32, chars: [{ limit: text.length }], paras: [{ limit: 8 }, { limit: 21, prop: pap({ rhc: 0x10 }) }, { limit: text.length }] });
    const { document, losses } = readWrite(bytes);
    expect(document.blocks.map(textOf)).toEqual(['Before', 'After']);
    expect(losses.lines()).toEqual(['Objects embedded from other programs, left out', 'Pictures, left out']);
    const dos = writeFile({ text: 'Text\r\n', chars: [{ limit: 6 }], paras: [{ limit: 6 }] });
    dos.set(bytesOf('NORMAL.STY'), 30);
    put16(dos, 22, dos[20] + 1);
    put16(dos, 24, dos[20] + 1);
    expect(readWrite(dos, { dos: true }).losses.lines()).toEqual(['Footnotes, kept as text at the end', 'Styles kept in a separate style sheet, left out']);
  });

  it('uses Write\'s own page when the file sets none', () => {
    const { document } = readWrite(writeFile({ text: 'One\r\n', chars: [{ limit: 5 }], paras: [{ limit: 5 }] }));
    expect(document.page).toMatchObject({ size: 'Letter', margins: { top: 25.4, bottom: 25.4, left: 31.7, right: 31.7 } });
  });
});

describe('Word for Windows 1', () => {
  it('reads its text as Word for Windows 2\'s', () => {
    const bytes = new Uint8Array(512);
    put16(bytes, 0, 0xa59b);
    put32(bytes, 0x18, 256);
    put32(bytes, 0x1c, 256 + 12);
    put32(bytes, 0x34, 12);
    bytes.set(bytesOf('First\rSecond'), 256);
    const { document, losses } = readDoc(bytes);
    expect(document.blocks.map(textOf)).toEqual(['First', 'Second']);
    expect(losses.lines()).toEqual(['Looks of Word for Windows 1 documents: their text and paragraphs are read']);
  });
});

describe('Write files that are damaged or hostile', () => {
  it('refuses what is not Write, and properties that come before the text', () => {
    expect(() => readWrite(new Uint8Array(256))).toThrow('not a Write or Word for DOS document');
    expect(() => readWrite(Uint8Array.from(bytesOf('{\\rtf1 not write}')))).toThrow('not a Write');
    const bad = writeFile(SAMPLE);
    put16(bad, 18, 1);
    expect(() => readWrite(bad)).toThrow('damaged');
    expect(() => readWrite(new Uint8Array(65 * 1024 * 1024))).toThrow('too large');
  });

  it('reads a file cut short with the text it still has', () => {
    const bytes = writeFile(SAMPLE);
    // Without its property pages every paragraph is plain, the running head among them.
    const { document } = readWrite(bytes.subarray(0, PAGE + 20));
    expect(document.blocks.map(textOf)).toEqual(['Page', 'Centered tit']);
    expect(document.page.running.header.default).toBeNull();
  });

  it('bounds property pages that lie about their runs and offsets', () => {
    const bytes = writeFile(SAMPLE);
    const charPage = Math.ceil((PAGE + TEXT.length) / PAGE) * PAGE;
    bytes[charPage + PAGE - 1] = 255;
    put16(bytes, charPage + 4 + 4, 0x7ff0);
    bytes[charPage + PAGE - 2] = 200;
    const { document } = readWrite(bytes);
    expect(document.blocks.map(textOf)).toEqual(['Centered title', 'Plain x2 café', 'After the break']);
    const many = writeFile({ text: 'x\r\n'.repeat(30), chars: [{ limit: 90 }], paras: [{ limit: 90 }] });
    put16(many, 18, 0xffff);
    put16(many, 20, 0xffff);
    expect(readWrite(many).document.blocks).toHaveLength(30);
  });
});
