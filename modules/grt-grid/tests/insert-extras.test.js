// @vitest-environment jsdom
// QR codes, Code 128, the Page Break view and What's This?.

import { describe, it, expect, beforeEach } from 'vitest';
import { qrCode, qrSvg, remainder, divisor } from '../src/js/core/qr.js';
import { code128Values, code128Svg, CODE128_PATTERNS } from '../src/js/core/barcode.js';
import { describe as whatIs } from '../src/js/core/whats-this.js';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx, readXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

describe('QR codes', () => {
  it('computes Reed-Solomon error correction as the standard\'s worked example', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(remainder(data, divisor(10))).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it('picks the smallest version that holds the text', () => {
    expect(qrCode('HELLO WORLD').version).toBe(1);
    expect(qrCode('HELLO WORLD').size).toBe(21);
    expect(qrCode('x'.repeat(14), { level: 'M' }).version).toBe(1);
    expect(qrCode('x'.repeat(15), { level: 'M' }).version).toBe(2);
    expect(qrCode('x'.repeat(2953), { level: 'L' }).version).toBe(40);
    expect(() => qrCode('x'.repeat(2954), { level: 'L' })).toThrow(/too long/);
    expect(() => qrCode('x', { level: 'Z' })).toThrow(/L, M, Q and H/);
  });

  it('draws the three finder squares and the timing lines', () => {
    const { modules, size } = qrCode('https://example.org');
    for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      expect(modules[y][x] && modules[y + 6][x + 6] && modules[y + 3][x + 3]).toBe(true);
      expect(modules[y + 1][x + 1]).toBe(false);
    }
    for (let i = 8; i < size - 8; i += 1) expect(modules[6][i]).toBe(i % 2 === 0);
    expect(modules[size - 8][8]).toBe(true);
  });

  it('writes the version information from version 7 on', () => {
    const { modules, size, version } = qrCode('x'.repeat(120), { level: 'M' });
    expect(version).toBe(7);
    let bits = 0;
    for (let i = 0; i < 18; i += 1) bits |= (modules[Math.floor(i / 3)][size - 11 + (i % 3)] ? 1 : 0) << i;
    expect(bits).toBe(0x07c94);
  });

  it('carries UTF-8 text and gives an SVG with a quiet border', () => {
    const svg = qrSvg('Città', { border: 4 });
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 29 29"/);
    expect(svg).toContain('M4,4h1v1h-1z');
  });
});

describe('Code 128', () => {
  it('has a table of 107 distinct patterns, each eleven modules wide', () => {
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
    for (const p of CODE128_PATTERNS.slice(0, 106)) expect([...p].reduce((a, b) => a + Number(b), 0)).toBe(11);
  });

  it('uses set B for text, set C for runs of digits, and the weighted check', () => {
    const text = code128Values('Wikipedia');
    expect(text[0]).toBe(104);
    expect(text.at(-1)).toBe(106);
    const body = text.slice(0, -2);
    expect(text.at(-2)).toBe(body.reduce((sum, v, i) => sum + v * Math.max(1, i), 0) % 103);
    expect(code128Values('1234')).toEqual([105, 12, 34, (105 + 12 + 34 * 2) % 103, 106]);
    expect(code128Values('AB123456C').slice(0, 7)).toEqual([104, 33, 34, 99, 12, 34, 56]);
  });

  it('refuses what Code 128 cannot hold', () => {
    expect(() => code128Values('è')).toThrow(/printable ASCII/);
    expect(() => code128Values('')).toThrow(/some text/);
    expect(code128Svg('A<B')).toContain('A&lt;B');
  });
});

describe('View, Page Break', () => {
  beforeEach(() => { document.body.innerHTML = '<div id="grid"><div class="grid-column-header"></div><div class="grid-row-header"></div><div class="grid-body"></div></div>'; });

  it('outlines and numbers each printed page, and hides when turned off', async () => {
    const model = new GridModel();
    const sheet = new SheetController(model);
    for (let r = 0; r < 120; r += 1) sheet.setCell(r, 0, String(r));
    const { GridView } = await import('../src/js/grid.js');
    const view = new GridView(document.getElementById('grid'), sheet);
    view.draw();
    expect(document.querySelector('.page-break-layer')).toBeNull();
    sheet.toggleView('pageBreaks');
    view.draw();
    const layer = document.querySelector('.page-break-layer');
    const numbers = [...layer.querySelectorAll('.page-number')].map((n) => n.textContent);
    expect(numbers.length).toBeGreaterThan(1);
    expect(numbers[0]).toBe('Page 1');
    expect(layer.querySelectorAll('.page-edge').length).toBe(numbers.length);
    sheet.toggleView('pageBreaks');
    view.draw();
    expect(document.querySelector('.page-break-layer')).toBeNull();
  });
});

describe('Help, What\'s This?', () => {
  it('says what a control is from its help, tooltip or name, with its shortcut', () => {
    document.body.innerHTML = '<button title="Bold" aria-keyshortcuts="Ctrl+B">B</button><button data-help="Sorts the rows">↑</button><button aria-label="Sum">Σ</button>';
    const [bold, sort, sum] = document.querySelectorAll('button');
    expect(whatIs(bold)).toBe('Bold (Ctrl+B)');
    expect(whatIs(sort)).toBe('Sorts the rows');
    expect(whatIs(sum)).toBe('Sum');
  });
});

describe('A leading apostrophe', () => {
  it('keeps a number, a date or a formula as text', async () => {
    const { parseInput } = await import('../src/js/format.js');
    expect(parseInput("'2024")).toEqual({ kind: 'value', value: '2024' });
    expect(parseInput("'=A1")).toEqual({ kind: 'value', value: '=A1' });
    expect(parseInput("'")).toEqual({ kind: 'value', value: "'" });
    expect(parseInput('2024').value).toBe(2024);
  });
});

describe('Text that looks like a number', () => {
  it('shows its apostrophe in the editor and stays text through ODS and XLSX', () => {
    const model = new GridModel();
    const sheet = new SheetController(model);
    sheet.setCell(0, 0, "'2024");
    expect(model.sheets[0].valueAt(0, 0)).toBe('2024');
    expect(sheet.activeText).toBe("'2024");
    for (const [write, read] of [[writeOds, readOds], [writeXlsx, readXlsx]]) {
      const { entries } = write(model.exportJSON());
      const back = new GridModel();
      back.load(read(decodeBlock(encodeBlock(entries))).document);
      expect(back.sheets[0].valueAt(0, 0)).toBe('2024');
    }
  });
});
