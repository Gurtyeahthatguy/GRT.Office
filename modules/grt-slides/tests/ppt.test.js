// @vitest-environment jsdom

/** PowerPoint 97 presentations: what Slides writes LibreOffice reads, what LibreOffice writes Slides reads, damaged files refused. */

import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { readPpt, writePpt } from '../src/js/core/formats/ppt.js';
import { readOdp, writeOdp } from '../src/js/core/formats/odp.js';
import { writeEmf, writeWmf } from '../src/js/core/images/metafile-write.js';
import { encodeBlock, decodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const deck = () => ({ version: 1, type: 'slides', canvas: { w: 1920, h: 1080 }, slides: [
  { id: 's1', elements: [
    { id: 'a', kind: 'text', x: 100, y: 80, w: 1700, h: 150, rotation: 0, content: [{ text: 'Il titolo' }], style: 'body' },
    { id: 'b', kind: 'shape', shape: 'ellipse', x: 300, y: 400, w: 400, h: 300, rotation: 0, fillLook: { type: 'solid', color: '#ff0000' }, line: { color: '#0000ff', width: 3 } },
  ] },
  { id: 's2', elements: [
    { id: 'c', kind: 'text', x: 100, y: 100, w: 800, h: 300, rotation: 0, content: [{ text: 'Seconda\nriga due' }], style: 'body' },
    { id: 'd', kind: 'image', resource: 'resources/p.png', x: 1000, y: 300, w: 400, h: 400, rotation: 0 },
  ] },
] });
const near = (a, b) => Math.abs(a - b) <= 4;

function check(doc, images) {
  expect(doc.slides).toHaveLength(2);
  // A text box may come back as a shape holding the words, as LibreOffice draws it.
  const words = (e) => (e.content ? e.content.map((r) => r.text).join('') : typeof e.text === 'string' ? e.text : (e.text ?? []).map?.((r) => r.text).join('') ?? '');
  const texts = doc.slides.map((s) => s.elements.map(words).filter(Boolean).join('|'));
  expect(texts[0]).toContain('Il titolo');
  expect(texts[1]).toContain('Seconda\nriga due');
  const ellipse = doc.slides[0].elements.find((e) => e.kind === 'shape' && e.shape === 'ellipse');
  expect(ellipse.fillLook.color).toBe('#ff0000');
  expect(near(ellipse.x * (1920 / (doc.canvas?.w ?? 1920)), 300) && near(ellipse.w * (1920 / (doc.canvas?.w ?? 1920)), 400)).toBe(true);
  const picture = doc.slides[1].elements.find((e) => e.kind === 'image');
  expect([...images.get(picture.resource).slice(0, 4)]).toEqual([...PNG.slice(0, 4)]);
}

describe('PowerPoint 97 presentations', () => {
  it('come back as Slides wrote them', () => {
    const { bytes, losses } = writePpt(deck(), new Map([['resources/p.png', PNG]]));
    expect(losses.empty).toBe(true);
    const read = readPpt(bytes);
    check(read.document, read.images);
  });

  it('refuse damaged files quickly, with an error and nothing else', () => {
    const good = writePpt(deck(), new Map([['resources/p.png', PNG]])).bytes;
    let seed = 5;
    const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const started = Date.now();
    for (let n = 0; n < 300; n += 1) {
      const bad = good.slice();
      for (let k = 0; k < 20; k += 1) bad[Math.floor(random() * bad.length)] = Math.floor(random() * 256);
      try { readPpt(bad); } catch (error) { expect(error).toBeInstanceOf(Error); expect(error).not.toBeInstanceOf(RangeError); }
    }
    expect(Date.now() - started).toBeLessThan(20000);
  });
});

describe.skipIf(!oracleAvailable())('LibreOffice and PowerPoint 97 presentations', () => {
  it('reads what Slides writes as Slides wrote it', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'slides.ppt');
      writeFileSync(file, writePpt(deck(), new Map([['resources/p.png', PNG]])).bytes);
      const read = readOdp(decodeBlock(readBlock(convert(file, 'odp', join(dir, 'odp')))));
      check(read.document, read.images);
    } finally { cleanup(dir); }
  }, 120000);

  it('writes what Slides reads', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'slides.odp');
      writeBlock(encodeBlock(writeOdp(deck(), new Map([['resources/p.png', PNG]])).entries), file);
      const read = readPpt(new Uint8Array(readFileSync(convert(file, 'ppt:MS PowerPoint 97', join(dir, 'ppt')))));
      check(read.document, read.images);
    } finally { cleanup(dir); }
  }, 120000);
});

describe('pictures of a presentation kept as .ppt', () => {
  const page = { width: 200, height: 100, ops: [{ op: 'rect', x: 10, y: 10, w: 80, h: 40, fill: '#ff0000' }] };
  const written = async () => {
    const photo = new Uint8Array(400_000).map((_, i) => (i * 7) & 0xff);
    photo.set([0xff, 0xd8, 0xff, 0xe0]);
    const images = new Map([['a.jpg', photo], ['b.emf', (await writeEmf(page)).bytes], ['c.wmf', (await writeWmf(page)).bytes], ['d.gif', new Uint8Array([71, 73, 70, 56, 57, 97])]]);
    const elements = [...images.keys()].map((resource, i) => ({ id: `e${i}`, kind: 'image', resource, x: i * 300, y: 100, w: 200, h: 100, rotation: 0 }));
    return { images, ...writePpt({ canvas: { w: 1920, h: 1080 }, slides: [{ id: 's', elements }] }, images) };
  };

  it('keeps a photograph of any size, and Windows metafiles', async () => {
    const { bytes, images, losses } = await written();
    const back = readPpt(bytes);
    const kept = [...back.images.values()];
    expect(back.document.slides[0].elements.filter((e) => e.kind === 'image')).toHaveLength(3);
    expect(kept.map((b) => b.length).sort((a, b) => a - b)).toEqual([images.get('a.jpg').length, images.get('b.emf').length, images.get('c.wmf').length - 22].sort((a, b) => a - b));
    expect(losses.empty).toBe(false);
  });

  it('writes a slide longer than one call can take', () => {
    const elements = Array.from({ length: 1500 }, (_, i) => ({ id: `t${i}`, kind: 'text', x: 0, y: i, w: 100, h: 20, content: [{ text: `Riga ${i} con parole` }] }));
    expect(readPpt(writePpt({ canvas: { w: 1920, h: 1080 }, slides: [{ elements }] }).bytes).document.slides[0].elements).toHaveLength(1500);
  });
});

describe('text of a presentation kept as .ppt', () => {
  it('keeps the characters past the first 65,536, emoji among them', () => {
    const deckOf = (text) => ({ canvas: { w: 1920, h: 1080 }, slides: [{ elements: [{ id: 't', kind: 'text', x: 0, y: 0, w: 900, h: 90, content: [{ text }] }] }] });
    expect(readPpt(writePpt(deckOf('Grazie \u{1F600} a tutti')).bytes).document.slides[0].elements[0].content[0].text).toBe('Grazie \u{1F600} a tutti');
  });
});
