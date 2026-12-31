// @vitest-environment jsdom

/** Redaction: covered text, found by hand or by the finder, is gone from the copy to share, checked on the bytes. */

import { describe, it, expect } from 'vitest';
import { DocumentModel } from '../src/js/core/editor/model.js';
import { toggleRedact, autoRedact, redactedCopy, redactedCount } from '../src/js/core/editor/redact.js';
import { trackedDeleteRange } from '../src/js/core/editor/review.js';
import { point } from '../src/js/core/editor/selection.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { encodeBlock } from '../src/js/core/package.js';
import { findSensitive } from '../src/js/core/sensitive.js';

const SECRET = 'Mario Rossi, codice RSSMRA85T10A562S, IBAN IT60X0542811101000000123456, carta 4111 1111 1111 1111, scrivere a mario@example.it';
function doc() {
  const model = new DocumentModel();
  model.load({ version: 1, type: 'paper', blocks: [
    { id: 'a', kind: 'paragraph', style: 'body', align: 'left', runs: [{ text: SECRET }] },
    { id: 'b', kind: 'list', listType: 'bullet', style: 'body', align: 'left', items: [{ level: 0, runs: [{ text: 'Chiamare il 347 123 4567' }] }] },
  ] });
  return model;
}
const bytesOf = (entries) => new TextDecoder('utf-8', { fatal: false }).decode(encodeBlock(entries));

describe('the finder', () => {
  it('finds what it should, checked by control characters, and nothing in plain prose', () => {
    expect(findSensitive(SECRET).map((f) => f.kind)).toEqual(['taxcode', 'iban', 'card', 'email']);
    expect(findSensitive('RSSMRA85T10A562X IT61X0542811101000000123456 4111 1111 1111 1112')).toEqual([]);
    expect(findSensitive('Il 12 maggio 2024 alle 10:30 abbiamo venduto 3 400 copie.')).toEqual([]);
  });
});

describe('a redacted copy', () => {
  it('has no covered text, no text taken out by a change, in the model, .odt or .docx', () => {
    const model = doc();
    toggleRedact(model, { anchor: point('a', 0), focus: point('a', 11) });
    expect(autoRedact(model, ['taxcode', 'iban', 'card', 'email', 'phone'])).toBe(5);
    expect(redactedCount(model)).toBe(6);
    model.review.recording = true;
    trackedDeleteRange(model, { anchor: point('a', 12), focus: point('a', 18) });
    const copy = redactedCopy(model.toJSON());
    const all = JSON.stringify(copy) + bytesOf(writeOdt(copy).entries) + bytesOf(writeDocx(copy).entries);
    for (const secret of ['Mario Rossi', 'RSSMRA85T10A562S', 'IT60X0542811101000000123456', '4111', 'mario@example.it', '347 123 4567', 'codice']) {
      expect(all.includes(secret), secret).toBe(false);
    }
    expect(JSON.stringify(copy)).toMatch(/█████/);
    // The document itself keeps everything, and saying so when it is written in another format.
    expect(model.toJSON().blocks[0].runs.map((r) => r.text).join('')).toBe(SECRET);
    expect(writeOdt(model.toJSON()).losses.lines().join()).toMatch(/Export Redacted/);
  });

  /** The copy as JSON and as the bytes of both formats. */
  const everything = (model) => {
    const copy = redactedCopy(model.toJSON());
    return JSON.stringify(copy) + bytesOf(writeOdt(copy).entries) + bytesOf(writeDocx(copy).entries);
  };
  const one = (...runs) => new DocumentModel({ blocks: [{ id: 'a', kind: 'paragraph', runs }] });
  const object = (o) => ({ text: '\uFFFC', object: o });

  it('has none of the earlier versions, which hold the text uncovered', () => {
    const model = doc();
    model.versions = [{ comment: 'before the secret went', data: new Uint8Array([80, 75, 3, 4, 0]) }];
    toggleRedact(model, { anchor: point('a', 0), focus: point('a', 11) });
    expect(redactedCopy(model.toJSON()).versions).toBeUndefined();
    expect(writeOdt(redactedCopy(model.toJSON())).entries.some((e) => /^Versions\//.test(e.name))).toBe(false);
  });

  it('has no address of a link that is covered', () => {
    const model = one({ text: 'Write to ' }, { text: 'Mario', link: 'mailto:mario@example.it' });
    toggleRedact(model, { anchor: point('a', 9), focus: point('a', 14) });
    expect(/mario@example/.test(everything(model))).toBe(false);
  });

  it('covers fields, controls, notes, citations and guides inside the choice', () => {
    const model = one({ text: 'From ' }, object({ type: 'content', kind: 'plain', text: 'Secret1' }), object({ type: 'field', field: 'input', text: 'Secret2' }),
      object({ type: 'note', kind: 'foot', runs: [{ text: 'Secret3' }] }), object({ type: 'cite', key: 'Secret4', kind: 'book' }),
      object({ type: 'ruby', base: 'Secret5', text: 'Secret6' }), object({ type: 'index', term: 'Secret7' }), { text: ' on.' });
    toggleRedact(model, { anchor: point('a', 3), focus: point('a', 12) });
    expect(/Secret/.test(everything(model))).toBe(false);
    expect(redactedCopy(model.toJSON()).blocks[0].runs.map((r) => r.text).join('')).toBe('Fro█████on.');
    // Uncovering gives them back.
    toggleRedact(model, { anchor: point('a', 3), focus: point('a', 12) });
    expect(model.block('a').runs.some((r) => r.redact)).toBe(false);
  });

  it('has no index entry naming what is covered beside it', () => {
    const model = one({ text: 'Mario Rossi' }, object({ type: 'index', term: 'Mario Rossi' }), { text: ' signed.' });
    toggleRedact(model, { anchor: point('a', 0), focus: point('a', 11) });
    expect(/Rossi/.test(everything(model))).toBe(false);
  });

  it('has neither the value nor the formula of a cell that is covered', () => {
    const model = new DocumentModel({ blocks: [{ id: 't', kind: 'table', rows: [{ cells: [{ runs: [{ text: '71,234.50' }], value: 71234.5, format: { kind: 'number', thousands: true } }, { runs: [{ text: 'x' }] }] }] }] });
    toggleRedact(model, { anchor: point('t', 0, 0), focus: point('t', 9, 0) });
    expect(/71234/.test(everything(model))).toBe(false);
  });

  it('covers what the finder finds in notes, controls and tables inside cells', () => {
    const mail = 'mario@example.it';
    const inner = { type: 'table', rows: [{ cells: [{ runs: [{ text: mail }] }] }] };
    const model = new DocumentModel({ blocks: [
      { id: 'a', kind: 'paragraph', runs: [{ text: 'See' }, object({ type: 'note', kind: 'foot', runs: [{ text: `write to ${mail} soon` }] }), object({ type: 'content', kind: 'plain', text: mail })] },
      { id: 't', kind: 'table', rows: [{ cells: [{ runs: [{ text: 'in ' }, object(inner)] }] }] },
    ] });
    expect(autoRedact(model, ['email'])).toBe(3);
    expect(redactedCount(model)).toBe(3);
    const all = everything(model);
    expect(/mario@example/.test(all)).toBe(false);
    expect(/write to █████ soon/.test(all)).toBe(true);
  });
});
