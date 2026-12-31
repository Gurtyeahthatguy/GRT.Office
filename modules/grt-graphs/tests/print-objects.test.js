// @vitest-environment jsdom
/** What a drawing exported as PDF holds: pictures in groups, tables, turned and cropped pictures, as the page shows them. */
import { describe, it, expect } from 'vitest';
import { inflateSync } from 'node:zlib';
import { toPrintPage } from '../src/js/export.js';
import { renderToPdf } from '../src/js/core/pdf.js';
import { writeEps } from '../src/js/core/images/eps.js';
import { svgPrimitives } from '../src/js/core/images/svg-print.js';
import { GraphModel } from '../src/js/model.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const picture = (more) => ({ id: 'p', kind: 'image', resource: PNG, x: 10, y: 20, w: 100, h: 50, rotation: 0, z: 1, ...more });

function holding(...objects) {
  const model = new GraphModel();
  model.objects.push(...objects);
  return model;
}

const near = (list, wanted) => list.forEach((v, i) => expect(v).toBeCloseTo(wanted[i], 1));

describe('drawing objects in the PDF', () => {
  it('draws the picture within a group where the page shows it, turned with the group', () => {
    const group = { id: 'g', kind: 'group', x: 0, y: 0, w: 200, h: 100, z: 1, rotation: 0, children: [picture(), { id: 's', kind: 'shape', shape: 'rectangle', x: 120, y: 10, w: 40, h: 40, z: 2, rotation: 0 }] };
    const page = toPrintPage(holding(group));
    const [image] = page.primitives.filter((p) => p.type === 'image');
    near([image.x, image.y, image.w, image.h], [30, 40, 100, 50]);
    expect(page.primitives.some((p) => p.type === 'path')).toBe(true);
    const turned = toPrintPage(holding({ ...group, rotation: 90 })).primitives.find((p) => p.type === 'image');
    near([turned.w, turned.h], [50, 100]);
    near(turned.matrix.slice(0, 4), [0, 100, -50, 0]);
  });

  it('writes the cells of a table', () => {
    const model = new GraphModel();
    model.objects.push({ id: 't', kind: 'table', x: 0, y: 0, w: 200, h: 60, z: 1, rotation: 0, rows: 1, cols: 2, cells: [['Uno', 'Due']] });
    const words = toPrintPage(model).primitives.filter((p) => p.type === 'text').map((p) => p.text).join(' ');
    expect(words).toMatch(/Uno.*Due/);
  });

  it('turns a picture by its own matrix in the PDF and the EPS', async () => {
    const page = toPrintPage(holding(picture({ rotation: 90 })));
    const pdf = Buffer.from(await renderToPdf(page));
    let content = '';
    for (let at = pdf.indexOf('stream\n'); at >= 0; at = pdf.indexOf('stream\n', at + 7)) {
      try { content += inflateSync(pdf.subarray(at + 7)).toString('latin1'); } catch { /* Not deflated. */ }
    }
    const [, ...matrix] = /(-?[\d.e-]+) (-?[\d.e-]+) (-?[\d.e-]+) (-?[\d.e-]+) (-?[\d.e-]+) (-?[\d.e-]+) cm\s+0 0 1 1 re/.exec(content);
    near(matrix.slice(0, 4).map(Number), [0, -100, 50, 0]);
    const eps = await writeEps(page, { decode: async () => ({ width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) }) });
    const text = typeof eps === 'string' ? eps : new TextDecoder().decode(eps?.bytes ?? eps);
    expect(text).toMatch(/\] concat 0 0 1 1 rectclip/);
  });

  it('keeps a crop, a turned text and an SVG within an SVG', () => {
    const inner = btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>');
    const out = svgPrimitives(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><clipPath id="c"><rect width="40" height="20"/></clipPath></defs>
      <g clip-path="url(#c)"><image href="${PNG}" x="-10" y="0" width="50" height="20" preserveAspectRatio="none"/></g>
      <text x="5" y="50" font-size="10" transform="rotate(90 5 50)">Su</text>
      <image href="data:image/svg+xml;base64,${inner}" x="60" y="60" width="20" height="20"/></svg>`, { x: 0, y: 0, w: 100, h: 100 });
    const [image, text, shape] = out;
    near([image.x, image.w, image.crop.l, image.crop.r], [0, 40, 0.2, 0]);
    expect(text.turn).toBeCloseTo(90, 3);
    expect(shape).toMatchObject({ type: 'path', fill: '#ff0000' });
    expect(shape.d).toMatch(/^M60 60L80 60L80 80/);
  });
});
