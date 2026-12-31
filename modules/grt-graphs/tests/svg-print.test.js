// @vitest-environment jsdom
// Any SVG as print primitives: transforms, curves, text and pictures, checked through a real PDF.
import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { svgPrimitives, parseTransform } from '../src/js/core/images/svg-print.js';
import { readMetafile } from '../src/js/core/images/metafile-read.js';
import { writeEmf } from '../src/js/core/images/metafile-write.js';
import { encodeBmp } from '../src/js/core/images/encode.js';
import { decodeBmp } from '../src/js/core/images/raster.js';
import { renderToPdf } from '../src/js/core/pdf.js';

const numbers = (d) => d.match(/-?[\d.]+/g).map(Number);

describe('SVG as print primitives', () => {
  it('composes transforms the way SVG does', () => {
    const m = parseTransform('translate(10 20) rotate(90) scale(2)');
    expect(m.map((v) => Math.round(v * 1000) / 1000)).toEqual([0, 2, -2, 0, 10, 20]);
    expect(parseTransform('rotate(180 5 5)').map((v) => Math.round(v))).toEqual([-1, 0, -0, -1, 10, 10].map((v) => Math.round(v)));
  });

  it('fits the view box onto the box, through nested transforms', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><g transform="translate(10 20) scale(2)"><rect x="0" y="0" width="10" height="5" fill="red"/></g></svg>';
    const [rect] = svgPrimitives(svg, { x: 0, y: 0, w: 200, h: 200 });
    expect(rect.fill).toBe('#ff0000');
    expect(numbers(rect.d).slice(0, 4)).toEqual([20, 40, 60, 40]);
  });

  it('stretches to a box of other proportions, as a picture object is drawn', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0 L10 10" stroke="#00f" fill="none"/></svg>';
    const [line] = svgPrimitives(svg, { x: 5, y: 5, w: 100, h: 20 });
    expect(numbers(line.d)).toEqual([5, 5, 105, 25]);
    expect(line.stroke).toBe('#0000ff');
  });

  it('keeps curves, arcs and inherited paint, and leaves out what draws nothing', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50" viewBox="0 0 50 50">
      <defs><linearGradient id="g"><stop offset="0" stop-color="#123456"/></linearGradient><clipPath id="c"><rect width="5" height="5"/></clipPath></defs>
      <g fill="green" stroke="rgb(255, 0, 0)" stroke-width="2"><circle cx="25" cy="25" r="10"/><path d="M0 0 q 10 10 20 0 a 5 5 0 0 1 10 0"/></g>
      <rect width="5" height="5" fill="url(#g)"/><rect width="5" height="5" style="display:none" fill="red"/><script>alert(1)</script></svg>`;
    const out = svgPrimitives(svg, { x: 0, y: 0, w: 50, h: 50 });
    const fills = out.filter((p) => p.fill).map((p) => p.fill);
    expect(fills).toEqual(['#008000', '#008000', '#123456']);
    expect(out.filter((p) => p.stroke).every((p) => p.stroke === '#ff0000' && p.strokeWidth === 2)).toBe(true);
    expect(out.find((p) => p.fill && p.d.includes('C'))).toBeTruthy();
  });

  it('places text at its baseline with its size, anchor and weight', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><text x="50" y="40" font-size="10" text-anchor="middle" font-weight="bold" fill="#222">Hi <tspan fill="#f00">there</tspan></text></svg>';
    const [hi, there] = svgPrimitives(svg, { x: 0, y: 0, w: 200, h: 200 });
    expect(hi).toMatchObject({ type: 'text', text: 'Hi', size: 20, bold: true, align: 'center', fill: '#222222' });
    expect(hi.y).toBeCloseTo(80 - 16, 5);
    expect(there.fill).toBe('#ff0000');
  });

  it('refuses nonsense and loops of use quietly', () => {
    expect(svgPrimitives('<svg', { x: 0, y: 0, w: 1, h: 1 })).toEqual([]);
    expect(svgPrimitives('<html/>', { x: 0, y: 0, w: 1, h: 1 })).toEqual([]);
    const loop = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><g id="a"><use xlink:href="#b"/><rect width="1" height="1"/></g><g id="b"><use xlink:href="#a"/></g></svg>';
    expect(svgPrimitives(loop, { x: 0, y: 0, w: 10, h: 10 }).length).toBeLessThan(40);
  });

  it('prints a metafile GRT read with its words, colours and picture', async () => {
    const picture = { width: 4, height: 2, data: new Uint8ClampedArray(32).fill(200) };
    const page = { width: 300, height: 200, primitives: [
      { type: 'rect', x: 20, y: 20, w: 100, h: 60, fill: '#3366cc', stroke: '#000000', strokeWidth: 2 },
      { type: 'ellipse', cx: 200, cy: 50, rx: 50, ry: 30, fill: '#ffcc00' },
      { type: 'text', text: 'Metafile words', x: 20, y: 120, size: 16, fill: '#222222' },
      { type: 'image', bytes: encodeBmp(picture), x: 150, y: 100, w: 80, h: 40, stretch: true },
    ] };
    const { svg } = await readMetafile((await writeEmf(page, { decode: async (b) => decodeBmp(b) })).bytes);
    const primitives = svgPrimitives(svg, { x: 0, y: 0, w: 300, h: 200 });
    expect(primitives.filter((p) => p.fill === '#3366cc')).toHaveLength(1);
    expect(primitives.filter((p) => p.fill === '#ffcc00')).toHaveLength(1);
    const image = primitives.find((p) => p.type === 'image');
    expect([image.x, image.y, image.w, image.h].map(Math.round)).toEqual([150, 100, 80, 40]);
    const words = primitives.find((p) => p.type === 'text');
    expect(words.text).toBe('Metafile words');
    expect(words.size).toBeCloseTo(16, 0);
    expect(words.y).toBeCloseTo(120, 0);
    const bytes = await renderToPdf({ width: 300, height: 200, primitives }, { audit: false });
    if (spawnSync('sh', ['-c', 'command -v pdftotext']).status === 0) {
      const dir = mkdtempSync(join(homedir(), '.cache', 'grt-svgprint-'));
      try {
        writeFileSync(join(dir, 'page.pdf'), bytes);
        expect(execFileSync('pdftotext', [join(dir, 'page.pdf'), '-'], { encoding: 'utf8' })).toContain('Metafile words');
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  });
});
