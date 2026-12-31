// @vitest-environment jsdom

/** Windows metafiles in documents: kept as they came through every format, unpacked where Word 97 packs them, and shown as GRT draws them. */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { deflateSync, deflateRawSync } from 'node:zlib';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { readDocx } from '../src/js/core/formats/docx-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { readDoc } from '../src/js/core/formats/doc.js';
import { readRtf } from '../src/js/core/formats/rtf-read.js';
import { inflateSync } from '../src/js/core/formats/inflate.js';
import { blipPicture } from '../src/js/core/formats/office-art-blip.js';
import { writeEmf, writeWmf } from '../src/js/core/images/metafile-write.js';
import { metafileKind, readMetafile } from '../src/js/core/images/metafile-read.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const page = { width: 120, height: 60, primitives: [{ type: 'rect', x: 10, y: 10, w: 50, h: 30, fill: '#3366cc' }] };
const metafile = async (kind) => (await (kind === 'emf' ? writeEmf : writeWmf)(page)).bytes;
const documentWith = (resource) => ({ version: 1, type: 'paper', blocks: [
  { id: 'a', kind: 'paragraph', style: 'body', align: 'left', runs: [{ text: 'Before' }] },
  { id: 'b', kind: 'image', style: 'body', resource, w: 160, h: 80, align: 'center', caption: [] },
] });
/** The metafiles among a document's pictures, each drawn by GRT. */
async function drawn(images) {
  const out = [];
  for (const [name, bytes] of images) {
    const kind = metafileKind(bytes);
    if (kind) out.push({ name, kind, blue: (await readMetafile(bytes)).svg.includes('#3366cc') });
  }
  return out;
}

describe('unpacking deflate at once', () => {
  it('matches zlib on text, noise and long runs, raw and wrapped', () => {
    let seed = 3;
    const noise = Uint8Array.from({ length: 70000 }, () => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed & 0xFF; });
    const text = new TextEncoder().encode('The quick brown fox jumps over the lazy dog. '.repeat(3000));
    const runs = new Uint8Array(200000).fill(7);
    // Compared as Buffers, as the test window's arrays come from another realm.
    const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));
    for (const sample of [text, noise, runs, new Uint8Array(0)]) {
      expect(same(inflateSync(deflateRawSync(sample), sample.length + 1), sample)).toBe(true);
      expect(same(inflateSync(deflateSync(sample, { level: 1 }), sample.length + 1, { zlib: true }), sample)).toBe(true);
      expect(same(inflateSync(deflateRawSync(sample, { level: 0 }), sample.length + 1), sample)).toBe(true);
    }
  });

  it('stops at its limit and at damage, without hanging', () => {
    const bomb = deflateRawSync(new Uint8Array(50 * 1024 * 1024));
    expect(() => inflateSync(bomb, 1024 * 1024)).toThrow(/more than/);
    const good = deflateRawSync(new TextEncoder().encode('hello '.repeat(500)));
    let seed = 9;
    for (let round = 0; round < 300; round += 1) {
      const bad = good.slice();
      seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF;
      bad[seed % bad.length] ^= 1 + (seed >> 8) % 255;
      try { inflateSync(bad, 10000); } catch (e) { expect(e.constructor).toBe(Error); }
    }
    expect(() => inflateSync(Uint8Array.of(0x78, 0x9C), 10, { zlib: true })).toThrow(/damaged/);
    expect(() => inflateSync(Uint8Array.of(1, 2), 10, { zlib: true })).toThrow(/damaged/);
  });
});

describe('metafiles in documents', () => {
  it('unpacks an OfficeArt metafile record and puts a bitmap\'s file header back', async () => {
    const emf = await metafile('emf');
    const packed = deflateSync(emf);
    const body = new Uint8Array(16 + 34 + packed.length);
    const v = new DataView(body.buffer);
    v.setUint32(16, emf.length, true);
    v.setUint32(16 + 28, packed.length, true);
    body[16 + 32] = 0;
    body[16 + 33] = 0xFE;
    body.set(packed, 50);
    const record = new Uint8Array(8 + body.length);
    const rv = new DataView(record.buffer);
    rv.setUint16(0, 0x3D4 << 4, true);
    rv.setUint16(2, 0xF01A, true);
    rv.setUint32(4, body.length, true);
    record.set(body, 8);
    expect(blipPicture(record, 0)).toEqual({ bytes: emf, extension: 'emf' });
    // A 2 by 1 bitmap of 24 bits, kept without its file header.
    const dib = new Uint8Array(40 + 8);
    const dv = new DataView(dib.buffer);
    dv.setUint32(0, 40, true); dv.setInt32(4, 2, true); dv.setInt32(8, 1, true); dv.setUint16(12, 1, true); dv.setUint16(14, 24, true);
    const bmp = new Uint8Array(8 + 17 + dib.length);
    const bv = new DataView(bmp.buffer);
    bv.setUint16(0, 0x7A8 << 4, true); bv.setUint16(2, 0xF01F, true); bv.setUint32(4, 17 + dib.length, true);
    bmp.set(dib, 8 + 17);
    const found = blipPicture(bmp, 0);
    expect(found.extension).toBe('bmp');
    expect([found.bytes[0], found.bytes[1], new DataView(found.bytes.buffer).getUint32(10, true)]).toEqual([0x42, 0x4D, 54]);
  });

  it('keeps an EMF from RTF, where it was dropped before', async () => {
    const emf = await metafile('emf');
    const hex = [...emf].map((b) => b.toString(16).padStart(2, '0')).join('');
    const rtf = `{\\rtf1\\ansi{\\pict\\emfblip\\picw4233\\pich2117\\picwgoal2400\\pichgoal1200 ${hex}}\\par}`;
    const read = readRtf(new TextEncoder().encode(rtf));
    expect(read.losses.lines()).toEqual([]);
    expect(await drawn(read.images)).toEqual([{ name: 'resources/image1.emf', kind: 'emf', blue: true }]);
    expect(read.document.blocks.find((b) => b.kind === 'image')).toMatchObject({ w: 160, h: 80 });
  });

  it('keeps an EMF through GRT\'s own .odt and .docx, as it came', async () => {
    const emf = await metafile('emf');
    const images = new Map([['resources/pic.emf', emf]]);
    const odt = readOdt(decodeBlock(encodeBlock(writeOdt(documentWith('resources/pic.emf'), images).entries)));
    expect([...odt.images.values()][0]).toEqual(emf);
    const docx = readDocx(decodeBlock(encodeBlock(writeDocx(documentWith('resources/pic.emf'), images).entries)));
    expect([...docx.images.values()][0]).toEqual(emf);
    expect(docx.losses.lines()).toEqual([]);
  });
});

describe.skipIf(!oracleAvailable())('LibreOffice and metafiles in documents', () => {
  let dir;
  beforeAll(() => { dir = scratch(); });
  afterAll(() => cleanup(dir));

  for (const kind of ['emf', 'wmf']) {
    it(`reads the ${kind.toUpperCase()} LibreOffice keeps in .docx, .doc and .rtf`, async () => {
      const odt = join(dir, `${kind}.odt`);
      writeBlock(encodeBlock(writeOdt(documentWith(`resources/pic.${kind}`), new Map([[`resources/pic.${kind}`, await metafile(kind)]])).entries), odt);
      const docx = readDocx(decodeBlock(readBlock(convert(odt, 'docx', join(dir, `${kind}-docx`)))));
      const doc = readDoc(new Uint8Array(readFileSync(convert(odt, 'doc', join(dir, `${kind}-doc`)))));
      const rtf = readRtf(new Uint8Array(readFileSync(convert(odt, 'rtf', join(dir, `${kind}-rtf`)))));
      for (const [format, read] of [['docx', docx], ['doc', doc], ['rtf', rtf]]) {
        const pictures = await drawn(read.images);
        expect(pictures.map((p) => [p.kind, p.blue]), format).toEqual([[kind, true]]);
        expect(read.losses.lines().join(' '), format).not.toMatch(/WMF or EMF/);
      }
    }, 120000);
  }
});
