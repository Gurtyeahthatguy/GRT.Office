// @vitest-environment jsdom

/** Sounds and films drawn over the text, and areas on pictures: carried through .odt and LibreOffice, named as lost in .docx. */

import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { DocumentModel } from '../src/js/core/editor/model.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

// The smallest PNG: one transparent pixel.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const SOUND = `data:audio/ogg;base64,${btoa('OggS not really a sound')}`;
const area = { shape: 'rect', x: 10, y: 10, w: 50, h: 30, href: 'https://example.org/', title: 'Example', active: true };
const document = () => new DocumentModel({
  blocks: [
    { kind: 'paragraph', runs: [{ text: 'Before' }] },
    { kind: 'image', resource: 'resources/dot.png', w: 200, h: 100, imageMap: [area] },
    { kind: 'paragraph', runs: [{ text: 'After' }] },
  ],
  drawings: [{ id: 'd1', kind: 'media', x: 0, y: 0, w: 240, h: 135, wrap: 'none', name: 'tune.ogg', media: { resource: SOUND, mime: 'audio/ogg', name: 'tune.ogg' }, anchor: { type: 'paragraph', block: null } }],
}).toJSON();
const images = new Map([['resources/dot.png', PNG]]);
const withAnchor = () => {
  const doc = document();
  doc.drawings = [{ ...doc.drawings[0] ?? {}, id: 'd1', kind: 'media', x: 0, y: 0, w: 240, h: 135, wrap: 'none', name: 'tune.ogg', media: { resource: SOUND, mime: 'audio/ogg', name: 'tune.ogg' }, anchor: { type: 'paragraph', block: doc.blocks[0].id } }];
  return new DocumentModel(doc).toJSON();
};

describe('a picture with areas and a sound', () => {
  it('are kept by the model', () => {
    const doc = withAnchor();
    expect(doc.blocks[1].imageMap).toEqual([area]);
    expect(doc.drawings.map((o) => [o.kind, o.media.mime, o.media.name])).toEqual([['media', 'audio/ogg', 'tune.ogg']]);
  });

  it('come back from .odt, the sound stored in the package', () => {
    const { entries } = writeOdt(withAnchor(), images);
    expect(entries.some((e) => e.name === 'Media/media1.ogg')).toBe(true);
    const back = readOdt(decodeBlock(encodeBlock(entries)));
    const picture = back.document.blocks.find((b) => b.kind === 'image');
    expect(picture.imageMap.map((a) => [a.shape, Math.round(a.x), Math.round(a.w), a.href, a.title])).toEqual([['rect', 10, 50, 'https://example.org/', 'Example']]);
    expect(back.document.drawings.map((o) => [o.kind, o.media.resource])).toEqual([['media', SOUND]]);
  });

  it('are named as lost in .docx', () => {
    expect(writeDocx(withAnchor(), images).losses.lines().join(' ')).toMatch(/Image maps.*|Sounds and films/);
  });

  it.skipIf(!oracleAvailable())('come back from LibreOffice', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'media.odt');
      writeBlock(encodeBlock(writeOdt(withAnchor(), images).entries), file);
      const back = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document;
      expect(back.blocks.find((b) => b.kind === 'image')?.imageMap?.[0]?.href).toBe('https://example.org/');
      expect(back.drawings.find((o) => o.kind === 'media')?.media?.resource).toBe(SOUND);
    } finally {
      cleanup(dir);
    }
  }, 180000);
});
