// @vitest-environment jsdom

/** Format › Theme and View › Spotlight: titles, headings, links and charts in a theme's colours, kept through .odt; styles and direct formatting shown apart. */

import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { PaperModel } from '../src/js/core/editor/model.js';
import { Renderer } from '../src/js/core/editor/render.js';
import { COLOR_THEMES, cleanTheme } from '../src/js/core/color-themes.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const ocean = cleanTheme(COLOR_THEMES.find((t) => t.name === 'Ocean'));
const sample = () => new PaperModel({
  theme: ocean,
  blocks: [
    { kind: 'heading', level: 1, runs: [{ text: 'Results' }] },
    { kind: 'paragraph', style: 'body', runs: [{ text: 'See ' }, { text: 'here', link: 'https://example.org/' }, { text: ' and ' }, { text: 'this', bold: true }] },
  ],
});

describe('a theme', () => {
  it('is kept by the model and taken back by undo', () => {
    const model = sample();
    expect(model.toJSON().theme).toEqual(ocean);
    const before = model.snapshot();
    model.theme = null;
    model.restore(before);
    expect(model.theme.name).toBe('Ocean');
    expect(new PaperModel({ theme: { name: 'x', colors: { dark1: 'red' } } }).theme).toBe(null);
  });

  it('colours headings and links as drawn, the styles themselves left alone', () => {
    const model = sample();
    const surface = document.createElement('div');
    new Renderer(surface).draw(model);
    expect(surface.querySelector('h1').style.color).toBe('rgb(11, 37, 69)');
    expect(surface.querySelector('.text-link').style.color).toBe('rgb(0, 0, 238)');
    expect(model.styles.h1.color).toBeUndefined();
  });

  it('comes back from .odt, the headings its colour again', () => {
    const back = readOdt(decodeBlock(encodeBlock(writeOdt(sample().toJSON(), new Map()).entries))).document;
    expect(back.theme).toEqual(ocean);
    expect(back.styles.h1.color).toBeUndefined();
    expect(writeDocx(sample().toJSON(), new Map()).losses.lines().join(' ')).toContain('document theme');
  });

  it.skipIf(!oracleAvailable())('is kept by LibreOffice, which shows the headings in its colour', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'theme.odt');
      writeBlock(encodeBlock(writeOdt(sample().toJSON(), new Map()).entries), file);
      const back = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document;
      expect(back.theme?.colors).toEqual(ocean.colors);
      expect(back.styles.h1.color).toBeUndefined();
    } finally {
      cleanup(dir);
    }
  }, 180000);
});

describe('Spotlight', () => {
  it('marks each paragraph with its style and hand formatting apart from styles', () => {
    const model = sample();
    const surface = document.createElement('div');
    new Renderer(surface).draw(model);
    const body = surface.querySelector('[data-style="body"]');
    expect(body.style.getPropertyValue('--spot')).toMatch(/^\d+$/);
    expect(body.querySelectorAll('.direct-format').length).toBe(1);
    expect(body.querySelector('.direct-format').textContent).toBe('this');
  });
});
