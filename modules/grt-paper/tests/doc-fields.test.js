// @vitest-environment jsdom

/** Fields past page numbers: what they show, how conditions read, and how they go through .odt, .docx and LibreOffice. */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PaperModel } from '../src/js/core/editor/model.js';
import { holds, fieldText, cleanField } from '../src/js/core/editor/doc-fields.js';
import { Renderer } from '../src/js/core/editor/render.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { readDocx } from '../src/js/core/formats/docx-read.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { toPlainText, toHtml } from '../src/js/export.js';
import { fieldFrom } from '../src/js/fields-dialog.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const O = '\uFFFC';
const f = (object) => ({ text: O, object: { type: 'field', ...object } });
const sample = () => new PaperModel({
  userFields: { draft: '1', lang: 'it' },
  blocks: [
    { kind: 'paragraph', runs: [{ text: 'Name: ' }, f({ field: 'input', text: 'Ann', hint: 'Your name' }), { text: ' ' }, f({ field: 'list', items: ['red', 'green'], chosen: 1 })] },
    { kind: 'paragraph', runs: [f({ field: 'conditional', condition: 'draft == 1', then: 'DRAFT', else: 'FINAL' }), f({ field: 'hidden-text', condition: 'lang EQ "it"', text: 'English only' }), f({ field: 'user', name: 'lang' })] },
    { kind: 'paragraph', runs: [{ text: 'Secret' }, f({ field: 'hidden-paragraph', condition: 'draft' })] },
    { kind: 'paragraph', runs: [f({ field: 'placeholder', hint: 'Address' }), { text: ' in ' }, f({ field: 'words' }), { text: ' words' }] },
  ],
});

describe('conditions', () => {
  it('compare user fields with numbers and text, joined by and, or and not', () => {
    const v = { draft: '1', lang: 'it', n: '10' };
    expect(holds('draft == 1', v)).toBe(true);
    expect(holds('draft EQ 2', v)).toBe(false);
    expect(holds('lang == "it" AND NOT draft == 0', v)).toBe(true);
    expect(holds('n > 9 && n <= 10', v)).toBe(true);
    expect(holds('n > 9 && (lang != "it" || missing)', v)).toBe(false);
    expect(holds('ooow:draft', v)).toBe(true);
    expect(holds('missing', v)).toBe(false);
    expect(holds('true', v)).toBe(true);
  });

  it('do not hold when broken', () => {
    expect(holds('draft ==', {})).toBe(false);
    expect(holds('(draft', {})).toBe(false);
    expect(holds('draft $ 1', {})).toBe(false);
    expect(holds('x'.repeat(600), {})).toBe(false);
  });
});

describe('the fields', () => {
  it('are cleaned and refused when they make no sense', () => {
    expect(cleanField({ field: 'list', items: [] })).toBe(null);
    expect(cleanField({ field: 'user', name: '1 bad' })).toBe(null);
    expect(cleanField({ field: 'list', items: ['a', 'b'], chosen: 9 }).chosen).toBe(1);
    expect(cleanField({ field: 'nonsense' })).toBe(null);
    expect(fieldFrom({ field: 'list', items: 'a\n\nb\n', chosen: 'b' })).toEqual({ type: 'field', field: 'list', items: ['a', 'b'], chosen: 1 });
  });

  it('show their values, and hide a paragraph whose condition holds', () => {
    const model = sample();
    const surface = document.createElement('div');
    new Renderer(surface).draw(model);
    const blocks = [...surface.querySelectorAll('[data-block]')];
    expect(blocks[0].textContent.replaceAll(O, '')).toBe('Name: Ann green');
    expect(blocks[1].textContent.replaceAll(O, '')).toBe('DRAFTit');
    expect(blocks[2].classList.contains('field-hidden')).toBe(true);
    expect(blocks[3].textContent.replaceAll(O, '')).toBe('<Address> in 9 words');
    expect(fieldText({ field: 'filename' }, { fileName: 'a.odt' })).toBe('a.odt');
  });

  it('turn into their text in plain text and web pages, no object character left', () => {
    const model = sample();
    expect(toPlainText(model)).toBe('Name: Ann green\n\nDRAFTit\n\nSecret\n\n<Address> in 9 words\n');
    expect(toHtml(model)).not.toContain(O);
  });

  it('come back from .odt with the user fields declared', () => {
    const doc = sample().toJSON();
    const back = readOdt(decodeBlock(encodeBlock(writeOdt(doc, new Map()).entries))).document;
    expect(back.userFields).toEqual({ draft: '1', lang: 'it' });
    const objects = back.blocks.flatMap((b) => b.runs.filter((r) => r.object).map((r) => r.object));
    expect(objects).toEqual(doc.blocks.flatMap((b) => b.runs.filter((r) => r.object).map((r) => r.object)));
  });

  it('go into .docx as Word fields where Word has them, the rest as text', () => {
    const { entries, losses } = writeDocx(sample().toJSON(), new Map());
    expect(losses.lines().join(' ')).toContain('conditions and user fields');
    const back = readDocx(decodeBlock(encodeBlock(entries))).document;
    const objects = back.blocks.flatMap((b) => b.runs.filter((r) => r.object).map((r) => r.object.field));
    expect(objects).toEqual(['input', 'words']);
    expect(back.blocks[0].runs.find((r) => r.object).object).toEqual({ type: 'field', field: 'input', text: 'Ann', hint: 'Your name' });
    expect(back.blocks[1].runs.map((r) => r.text).join('')).toBe('DRAFTit');
  });

  // LibreOffice works conditions out only when it lays a document out on screen, so its conversions show the values the file keeps.
  it.skipIf(!oracleAvailable())('read the same in LibreOffice, which keeps them through a round trip', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'fields.odt');
      writeBlock(encodeBlock(writeOdt(sample().toJSON(), new Map()).entries), file);
      const text = readFileSync(convert(file, 'txt', join(dir, 'txt')), 'utf8');
      expect(text).toContain('Name: Ann green');
      expect(text).toContain('DRAFT');
      // LibreOffice counts the words of hidden text too, so its count is its own.
      expect(text).toMatch(/<Address> in \d+ words/);
      const again = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'odt'))))).document;
      expect(again.userFields).toEqual({ draft: '1', lang: 'it' });
      const kinds = again.blocks.flatMap((b) => (b.runs ?? []).filter((r) => r.object).map((r) => r.object));
      expect(kinds.map((o) => o.field)).toEqual(['input', 'list', 'conditional', 'hidden-text', 'user', 'hidden-paragraph', 'placeholder', 'words']);
      expect(kinds[2]).toEqual({ type: 'field', field: 'conditional', condition: 'draft == 1', then: 'DRAFT', else: 'FINAL' });
    } finally {
      cleanup(dir);
    }
  }, 180000);
});
