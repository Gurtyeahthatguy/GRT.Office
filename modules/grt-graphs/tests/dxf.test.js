// AutoCAD DXF read by GRT, as text and in binary, and checked against LibreOffice where it is here.
import { describe, it, expect } from 'vitest';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDxf, isDxf } from '../src/js/core/images/dxf.js';
import { oracleAvailable, scratch, cleanup, convert } from '../../../scripts/oracle.mjs';

/** A drawing as group pairs, with every entity GRT reads. */
function drawing() {
  const p = [];
  const g = (code, value) => p.push([code, value]);
  const section = (name) => { g(0, 'SECTION'); g(2, name); };
  section('HEADER'); g(9, '$INSUNITS'); g(70, 4); g(0, 'ENDSEC');
  section('TABLES'); g(0, 'TABLE'); g(2, 'LAYER'); g(70, 4);
  for (const [name, colour, type] of [['0', 7, 'CONTINUOUS'], ['RED', 1, 'CONTINUOUS'], ['BLUE', 5, 'DASHED'], ['OFF', -3, 'CONTINUOUS']]) { g(0, 'LAYER'); g(2, name); g(70, 0); g(62, colour); g(6, type); }
  g(0, 'ENDTAB'); g(0, 'ENDSEC');
  section('BLOCKS'); g(0, 'BLOCK'); g(8, '0'); g(2, 'MARK'); g(70, 0); g(10, 0); g(20, 0);
  g(0, 'LINE'); g(8, '0'); g(62, 0); g(10, -5); g(20, 0); g(11, 5); g(21, 0);
  g(0, 'CIRCLE'); g(8, '0'); g(10, 0); g(20, 0); g(40, 3);
  g(0, 'ENDBLK'); g(0, 'ENDSEC');
  section('ENTITIES');
  g(0, 'LINE'); g(8, 'RED'); g(10, 10); g(20, 10); g(11, 90); g(21, 10);
  g(0, 'CIRCLE'); g(8, 'BLUE'); g(10, 30); g(20, 40); g(40, 15);
  g(0, 'ARC'); g(8, '0'); g(62, 3); g(10, 70); g(20, 40); g(40, 15); g(50, 0); g(51, 180);
  g(0, 'LWPOLYLINE'); g(8, '0'); g(62, 6); g(90, 4); g(70, 1);
  for (const [x, y, b] of [[100, 10, 0], [140, 10, 1], [140, 40, 0], [100, 40, 0]]) { g(10, x); g(20, y); if (b) g(42, b); }
  g(0, 'SOLID'); g(8, '0'); g(62, 2); g(10, 160); g(20, 10); g(11, 190); g(21, 10); g(12, 160); g(22, 40); g(13, 190); g(23, 40);
  g(0, 'TEXT'); g(8, '0'); g(10, 10); g(20, 70); g(40, 5); g(1, 'Hello <DXF> %%c20 %%d \\U+00E8');
  g(0, 'MTEXT'); g(8, 'BLUE'); g(10, 130); g(20, 90); g(40, 4); g(71, 5); g(1, '{\\fArial|b1;Two}\\Plines');
  for (const x of [20, 40, 60]) { g(0, 'INSERT'); g(8, 'RED'); g(2, 'MARK'); g(10, x); g(20, 100); g(41, 1); g(42, 1); g(50, 45); }
  g(0, 'ELLIPSE'); g(8, '0'); g(62, 4); g(10, 110); g(20, 120); g(11, 20); g(21, 0); g(40, 0.5); g(41, 0); g(42, 2 * Math.PI);
  g(0, 'SPLINE'); g(8, '0'); g(62, 1); g(70, 8); g(71, 3); g(72, 8); g(73, 4);
  for (const k of [0, 0, 0, 0, 1, 1, 1, 1]) g(40, k);
  for (const [x, y] of [[150, 100], [165, 130], [180, 100], [195, 130]]) { g(10, x); g(20, y); }
  g(0, 'HATCH'); g(8, '0'); g(62, 1); g(2, 'SOLID'); g(70, 1); g(71, 0); g(91, 1); g(92, 2); g(72, 0); g(73, 1); g(93, 4);
  for (const [x, y] of [[10, 120], [40, 120], [40, 140], [10, 140]]) { g(10, x); g(20, y); }
  g(97, 0); g(75, 0); g(76, 1); g(98, 0);
  g(0, 'LINE'); g(8, 'OFF'); g(10, 0); g(20, 0); g(11, 3000); g(21, 3000);
  g(0, 'POLYLINE'); g(8, '0'); g(66, 1); g(70, 0);
  for (const [x, y] of [[200, 0], [210, 20], [220, 0]]) { g(0, 'VERTEX'); g(8, '0'); g(10, x); g(20, y); }
  g(0, 'SEQEND');
  g(0, 'ENDSEC'); g(0, 'EOF');
  return p;
}

const asText = (pairs) => new TextEncoder().encode(`${pairs.map(([c, v]) => `${String(c).padStart(3)}\n${v}`).join('\n')}\n`);

/** The same pairs in binary DXF: two-byte codes, doubles for coordinates, sixteen-bit integers for flags. */
function asBinary(pairs) {
  const chunks = [new TextEncoder().encode('AutoCAD Binary DXF\r\n\x1a\0')];
  for (const [code, value] of pairs) {
    const head = new Uint8Array(2);
    new DataView(head.buffer).setUint16(0, code, true);
    chunks.push(head);
    if (typeof value === 'string') chunks.push(new TextEncoder().encode(value), Uint8Array.of(0));
    else if ((code >= 10 && code <= 59)) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, value, true); chunks.push(b); }
    else if (code >= 90 && code <= 99) { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, value, true); chunks.push(b); }
    else { const b = new Uint8Array(2); new DataView(b.buffer).setInt16(0, value, true); chunks.push(b); }
  }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

describe('DXF', () => {
  it('draws every entity of a text DXF, in its layers\' colours', () => {
    const bytes = asText(drawing());
    expect(isDxf(bytes)).toBe(true);
    const { svg, width, notes } = readDxf(bytes);
    expect(notes).toEqual([]);
    // Red line, blue dashed circle by layer, green arc, magenta polyline, yellow solid, cyan ellipse.
    for (const colour of ['#ff0000', '#0000ff', '#00ff00', '#ff00ff', '#ffff00', '#00ffff']) expect(svg).toContain(colour);
    expect(svg).toContain('stroke-dasharray="6 3"');
    expect(svg).toContain('>Hello &lt;DXF&gt; Ø20 ° è</tspan>');
    expect(svg).toContain('>Two</tspan>');
    expect(svg).toContain('>lines</tspan>');
    expect(svg).toContain('text-anchor="middle"');
    // The three marks take the insert's red, the line BYBLOCK and the circle on layer 0 alike.
    expect((svg.match(/stroke="#ff0000"/g) ?? []).length).toBe(1 + 3 * 2 + 1);
    // The hidden layer's long line is left out, so the drawing stays about 220 mm across.
    expect(width).toBeGreaterThan(700);
    expect(width).toBeLessThan(950);
    expect(svg).not.toMatch(/<script|on\w+=/);
  });

  it('reads the same drawing written in binary', () => {
    const text = readDxf(asText(drawing()));
    const binary = readDxf(asBinary(drawing()));
    expect(isDxf(asBinary(drawing()))).toBe(true);
    expect(binary.svg).toBe(text.svg);
  });

  it('bends a polyline by its bulge, a half circle for a bulge of one', () => {
    const p = [[0, 'SECTION'], [2, 'ENTITIES'], [0, 'LWPOLYLINE'], [8, '0'], [90, 2], [70, 0], [10, 0], [20, 0], [42, 1], [10, 10], [20, 0], [0, 'ENDSEC'], [0, 'EOF']];
    const { svg } = readDxf(asText(p));
    const numbers = svg.match(/d="([^"]+)"/)[1].match(/-?[\d.]+/g).map(Number);
    // Counterclockwise from (0, 0) to (10, 0): below the chord, which is above in SVG's flipped y.
    const ys = numbers.filter((_, i) => i % 2 === 1);
    expect(Math.max(...ys)).toBeCloseTo(5, 1);
    expect(Math.min(...ys)).toBeCloseTo(0, 5);
  });

  it('says what it leaves out', () => {
    const p = [[0, 'SECTION'], [2, 'ENTITIES'], [0, '3DSOLID'], [8, '0'], [0, 'IMAGE'], [8, '0'], [0, 'LINE'], [8, '0'], [10, 0], [20, 0], [11, 1], [21, 1], [0, 'ENDSEC'], [0, 'EOF']];
    expect(readDxf(asText(p)).notes).toEqual(['Solids and surfaces kept in ACIS form, left out', 'Pictures and objects linked or embedded in the drawing, left out']);
  });
});

describe('hostile DXF', () => {
  it('stops a block that places itself in arrays, without hanging', () => {
    const p = [[0, 'SECTION'], [2, 'BLOCKS'], [0, 'BLOCK'], [2, 'LOOP'], [10, 0], [20, 0],
      [0, 'INSERT'], [8, '0'], [2, 'LOOP'], [10, 0], [20, 0], [70, 100], [71, 100], [44, 1], [45, 1],
      [0, 'ENDBLK'], [0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES'], [0, 'INSERT'], [8, '0'], [2, 'LOOP'], [10, 0], [20, 0], [0, 'ENDSEC'], [0, 'EOF']];
    const started = Date.now();
    const { notes } = readDxf(asText(p));
    expect(Date.now() - started).toBeLessThan(10000);
    expect(notes.join(' ')).toMatch(/too complex|sixteen levels/);
  });

  it('refuses or reads every cut and random damage with clean errors only', () => {
    for (const bytes of [asText(drawing()), asBinary(drawing())]) {
      for (let cut = 0; cut < bytes.length; cut += 37) {
        try { expect(readDxf(bytes.subarray(0, cut)).svg.startsWith('<svg')).toBe(true); } catch (e) { expect(e.constructor, `cut ${cut}: ${e.message}`).toBe(Error); }
      }
      let seed = 5;
      const random = () => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x7FFFFFFF; };
      for (let round = 0; round < 200; round += 1) {
        const damaged = bytes.slice();
        for (let h = 0; h < 1 + Math.floor(random() * 6); h += 1) damaged[Math.floor(random() * damaged.length)] = Math.floor(random() * 256);
        try {
          const { svg } = readDxf(damaged);
          expect(svg).not.toMatch(/<script|<foreignObject|href=/);
        } catch (e) { expect(e.constructor, `round ${round}: ${e.message}`).toBe(Error); }
      }
    }
  });

  it('keeps huge numbers and nonsense out of the picture', () => {
    const p = [[0, 'SECTION'], [2, 'ENTITIES'], [0, 'CIRCLE'], [8, '0'], [10, 1e308], [20, -1e308], [40, 1e308],
      [0, 'SPLINE'], [8, '0'], [71, 99], [40, 0], [10, 0], [20, 0], [0, 'TEXT'], [8, '0'], [10, 0], [20, 0], [40, 0], [1, 'none'], [0, 'ENDSEC'], [0, 'EOF']];
    const { svg, width, height } = readDxf(asText(p));
    expect(svg).not.toMatch(/NaN|Infinity/);
    expect(width).toBeLessThanOrEqual(4000);
    expect(height).toBeLessThanOrEqual(4000);
  });

  it('refuses a file with no drawing', () => {
    expect(() => readDxf(new TextEncoder().encode('0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n'))).toThrow(/no drawing/);
    expect(() => readDxf(new TextEncoder().encode('hello'))).toThrow(Error);
  });
});

describe.skipIf(!oracleAvailable())('LibreOffice and DXF', () => {
  it('opens the same drawing at the same size GRT gives it', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'plan.dxf');
      writeFileSync(file, asText(drawing()));
      // LibreOffice's SVG of the DXF gives its page size; GRT's should be within the margin it adds.
      const svg = new TextDecoder().decode(new Uint8Array(readFileSync(convert(file, 'svg', join(dir, 'svg')))));
      const mm = Number(/width="([\d.]+)mm"/.exec(svg)?.[1]);
      if (mm) expect(Math.abs(readDxf(asText(drawing())).width - (mm * 96) / 25.4) / ((mm * 96) / 25.4)).toBeLessThan(0.2);
      expect(svg).toContain('Hello');
    } finally { cleanup(dir); }
  });
});
