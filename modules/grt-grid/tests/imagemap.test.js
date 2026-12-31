// @vitest-environment jsdom
// Tools › ImageMap: areas of a picture with addresses, kept in ODS's draw:image-map as LibreOffice keeps them.

import { describe, it, expect } from 'vitest';
import { readOds, writeOds } from '../src/js/core/formats/ods.js';
import { writeXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { GridModel } from '../src/js/model.js';
import { areaAt, readImageMap, cleanImageMap } from '../src/js/core/draw/image-map.js';
import { areaNumbers, withNumbers } from '../src/js/core/image-map-dialog.js';

const through = (entries) => decodeBlock(encodeBlock(entries));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const AREAS = [
  { shape: 'rect', x: 4, y: 8, w: 100, h: 60, href: 'https://example.org/one', title: 'First area', description: 'The left part', target: '_blank', name: 'one', active: true },
  { shape: 'circle', cx: 190, cy: 110, r: 38, href: 'https://example.org/two', title: 'Second area', active: true },
  { shape: 'polygon', points: [{ x: 226, y: 20 }, { x: 294, y: 20 }, { x: 264, y: 94 }], href: 'https://example.org/three', active: false },
];
const near = (a, b) => Math.abs(a - b) <= 0.5;

describe('ImageMap', () => {
  it('goes through ODS as draw:area-rectangle, area-circle and area-polygon, and comes back where it was', () => {
    const model = new GridModel({ sheets: [{ id: 's1', name: 'Sheet1', cells: {} }], drawings: [{ id: 'p', kind: 'image', resource: PNG, x: 10, y: 10, w: 300, h: 220, sheet: 's1', anchor: { type: 'page' }, imageMap: AREAS }] });
    const ods = writeOds(model.exportJSON());
    const content = ods.entries.find((e) => e.name === 'content.xml').data;
    expect(content).toContain('<draw:area-rectangle xlink:href="https://example.org/one" xlink:type="simple" office:target-frame-name="_blank" xlink:show="new" office:name="one"');
    expect(content).toContain('<svg:title>First area</svg:title><svg:desc>The left part</svg:desc>');
    expect(content).toMatch(/<draw:area-polygon [^>]*draw:nohref="nohref" svg:x="0mm" svg:y="0mm"[^>]*svg:viewBox="0 0 1799 1958" draw:points="5980,529 7779,529 6985,2487"/);
    const back = new GridModel(readOds(through(ods.entries)).document).drawings[0].imageMap;
    expect(back.map((a) => [a.shape, a.href, a.title, a.active])).toEqual(AREAS.map((a) => [a.shape, a.href, a.title, a.active]));
    expect(near(back[0].x, 4) && near(back[0].w, 100) && near(back[1].r, 38)).toBe(true);
    expect(back[2].points.every((p, i) => near(p.x, AREAS[2].points[i].x) && near(p.y, AREAS[2].points[i].y))).toBe(true);
    expect(writeXlsx(model.exportJSON()).losses.lines().join()).toMatch(/Image maps/);
  });

  it('reads LibreOffice’s polygons, whose points count in the view box from the picture’s corner', () => {
    const doc = new DOMParser().parseFromString(`<draw:frame xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink">
      <draw:image-map><draw:area-polygon xlink:href="https://example.org/three" svg:x="0cm" svg:y="0cm" svg:width="1.8cm" svg:height="2cm" svg:viewBox="0 0 1800 2000" draw:points="6000,500 7800,500 7000,2500"/></draw:image-map></draw:frame>`, 'application/xml');
    const cm = (v) => (/cm$/.test(v) ? (parseFloat(v) * 96) / 2.54 : null);
    const [poly] = readImageMap(doc.documentElement, cm);
    expect(poly.points.map((p) => Math.round(p.x))).toEqual([227, 295, 265]);
    expect(Math.round(poly.points[2].y)).toBe(94);
  });

  it('finds the area under a point, and takes coordinates as typed', () => {
    const map = cleanImageMap(AREAS);
    expect(areaAt(map, 10, 10)?.name).toBe('one');
    expect(areaAt(map, 190, 140)?.title).toBe('Second area');
    expect(areaAt(map, 264, 40)?.href).toBe('https://example.org/three');
    expect(areaAt(map, 290, 200)).toBe(null);
    expect(areaNumbers(map[0])).toBe('4, 8, 100, 60');
    expect(withNumbers(map[1], '10, 20, 5')).toMatchObject({ cx: 10, cy: 20, r: 5 });
    expect(withNumbers(map[1], '10, 20')).toBe(map[1]);
    expect(withNumbers(map[2], '0,0 10,0 5,9').points).toHaveLength(3);
    expect(cleanImageMap([{ shape: 'rect', x: 0, y: 0, w: -1, h: 3 }, { shape: 'star' }])).toEqual([]);
  });
});
