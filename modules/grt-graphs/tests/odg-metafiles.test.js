// @vitest-environment jsdom

/** Windows metafiles inside OpenDocument drawings: kept as they came, shown and printed as GRT draws them. */

import { describe, it, expect } from 'vitest';
import { readOdg, writeOdg } from '../src/js/core/formats/odg.js';
import { toBase64, fromBase64 } from '../src/js/core/formats/odf.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { writeEmf, writeWmf } from '../src/js/core/images/metafile-write.js';
import { GraphModel } from '../src/js/model.js';
import { pictureShown, unreadPictures, readPictures, toSvg, toPrintPage } from '../src/js/export.js';

const through = (entries) => decodeBlock(encodeBlock(entries));
const page = (word) => ({
  width: 200,
  height: 100,
  primitives: [
    { type: 'rect', x: 10, y: 10, w: 80, h: 40, fill: '#3366cc' },
    { type: 'text', text: word, x: 20, y: 60, size: 18, fill: '#222222' },
  ],
});
const url = (kind, bytes) => `data:image/x-${kind};base64,${toBase64(bytes)}`;
const image = (id, resource, more = {}) => ({ id, kind: 'image', resource, x: 40, y: 30, w: 200, h: 100, rotation: 0, z: 1, ...more });
const drawing = (objects) => ({ version: 1, type: 'graphs', nodes: [], edges: [], pages: [{ name: 'Page 1', nodes: [], edges: [], objects, comments: [] }], meta: { gridSize: 10, snapToGrid: true } });
const model = (document) => new GraphModel(document);

describe('metafiles in OpenDocument drawings', () => {
  it('come back byte for byte, under their own names and types', async () => {
    const emf = (await writeEmf(page('Kept'))).bytes;
    const wmf = (await writeWmf(page('Older'))).bytes;
    const { entries } = writeOdg(drawing([image('o1', url('emf', emf)), image('o2', url('wmf', wmf), { x: 300, z: 2 })]));
    const names = entries.map((e) => e.name ?? e.path).filter((n) => n.startsWith('Pictures/'));
    expect(names.map((n) => n.split('.').pop()).sort()).toEqual(['emf', 'wmf']);

    const back = readOdg(through(entries)).document.pages[0].objects.filter((o) => o.kind === 'image');
    expect(back).toHaveLength(2);
    expect(back.map((o) => /^data:([^;]+)/.exec(o.resource)[1])).toEqual(['image/x-emf', 'image/x-wmf']);
    expect(Buffer.from(fromBase64(back[0].resource.split(',')[1])).equals(Buffer.from(emf))).toBe(true);
    expect(Buffer.from(fromBase64(back[1].resource.split(',')[1])).equals(Buffer.from(wmf))).toBe(true);
  });

  it('are a frame until read, then drawn as SVG and printed as shapes', async () => {
    const resource = url('emf', (await writeEmf(page('Shown'))).bytes);
    const m = model(drawing([image('o1', resource)]));
    expect(m.objects[0].resource).toBe(resource);
    expect(pictureShown(resource)).toBe(null);
    expect(toSvg(m)).not.toContain('image/x-emf');
    expect(unreadPictures(m)).toEqual([resource]);

    await readPictures(unreadPictures(m));
    expect(unreadPictures(m)).toEqual([]);
    expect(pictureShown(resource)).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(toSvg(m)).toContain('data:image/svg+xml;base64,');

    const kinds = toPrintPage(m).primitives.map((p) => p.type);
    expect(kinds).toContain('text');
    expect(kinds).not.toContain('image');
    expect(toPrintPage(m).primitives.find((p) => p.type === 'text').text).toContain('Shown');
  });

  it('are found inside groups, and a damaged one stays a frame without stopping the drawing', async () => {
    const good = url('emf', (await writeEmf(page('Grouped'))).bytes);
    const bad = url('wmf', new Uint8Array([1, 2, 3, 4]));
    const holder = { pages: [{ objects: [{ kind: 'group', children: [image('a', good), image('b', bad)] }] }], masters: [] };
    expect(unreadPictures(holder).sort()).toEqual([good, bad].sort());
    await readPictures(unreadPictures(holder));
    expect(pictureShown(good)).toMatch(/^data:image\/svg/);
    expect(pictureShown(bad)).toBe(null);
    expect(unreadPictures(holder)).toEqual([]);
    expect(() => toSvg(model(drawing([image('o1', bad)])))).not.toThrow();
  });

  it('leaves other pictures as they are', () => {
    expect(pictureShown('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(pictureShown(undefined)).toBe(undefined);
  });
});
