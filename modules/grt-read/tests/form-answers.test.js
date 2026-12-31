/** Answers written into forms: one that cannot be written, or a field that cannot be drawn, does not take the others with it. */

import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import * as pdfjs from '../src/vendor/pdf.mjs';
import { DocumentModel } from '../src/js/document-model.js';
import { buildBytesFromPlan } from '../src/js/save.js';
import { formFields } from '../src/js/forms.js';

const N = (name) => PDFName.of(name);

async function form(change) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  await change(doc.getForm(), page, doc);
  return doc.save({ useObjectStreams: false });
}

/** The words drawn in the page after the answers given, and the fields refused; annotations left out. */
async function filled(source, answers) {
  const model = new DocumentModel(source, 1);
  const fields = await formFields(source);
  // As the dialog does: every field comes back, with its answer or what it had.
  model.forms = { 0: Object.fromEntries(fields.map((f) => [f.name, f.name in answers ? answers[f.name] : f.value])) };
  let refused = [];
  const bytes = await buildBytesFromPlan(model, model.buildPlan(), { audit: false, onRefused: (names) => { refused = names; } });
  const pdf = await pdfjs.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
  const text = (await (await pdf.getPage(1)).getTextContent()).items.map((i) => i.str).filter((s) => s.trim());
  await pdf.loadingTask.destroy();
  return { text, refused };
}

const at = (y) => ({ x: 50, y, width: 200, height: 24 });

describe('filling a form', () => {
  it('an answer the standard font cannot write is refused by name, the others are written', async () => {
    const source = await form((f, page) => {
      f.createTextField('latin').addToPage(page, at(700));
      f.createTextField('cyrillic').addToPage(page, at(600));
    });
    expect(await filled(source, { latin: 'Rossi', cyrillic: 'Иван' })).toEqual({ text: ['Rossi'], refused: ['cyrillic'] });
  });

  it('a place to sign, which has no look of its own, does not keep the answers out', async () => {
    const source = await form((f, page, doc) => {
      f.createTextField('name').addToPage(page, at(700));
      const sign = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('sign'), Rect: [50, 100, 200, 150], P: page.ref }));
      f.acroForm.addField(sign);
      page.node.addAnnot(sign);
    });
    expect(await filled(source, { name: 'Rossi' })).toEqual({ text: ['Rossi'], refused: [] });
  });

  it('a choice shown under another name keeps it when not touched, and an emptied one is empty', async () => {
    const source = await form((f, page, doc) => {
      const country = f.createDropdown('country');
      country.addOptions(['x']);
      country.addToPage(page, at(700));
      country.acroField.dict.set(N('Opt'), doc.context.obj([[PDFString.of('IT'), PDFString.of('Italia')], [PDFString.of('FR'), PDFString.of('Francia')]]));
      country.acroField.dict.set(N('V'), PDFString.of('IT'));
      const city = f.createDropdown('city');
      city.addOptions(['Roma', 'Milano']);
      city.select('Roma');
      city.addToPage(page, at(600));
    });
    expect((await formFields(source)).map((f) => f.value)).toEqual(['Italia', 'Roma']);
    expect((await filled(source, { country: 'Francia', city: '' })).text).toEqual(['Francia']);
  });

  it('several choices of a list stay when the list is not touched', async () => {
    const source = await form((f, page) => {
      const list = f.createOptionList('list');
      list.addOptions(['Uno', 'Due', 'Tre']);
      list.enableMultiselect();
      list.select(['Uno', 'Tre']);
      list.addToPage(page, { x: 50, y: 600, width: 200, height: 80 });
      f.createTextField('name').addToPage(page, at(400));
    });
    const doc = await PDFDocument.load(source);
    const { fillAndFlatten } = await import('../src/js/forms.js');
    const field = doc.getForm().getOptionList('list');
    fillAndFlatten(doc, { list: 'Uno', name: 'Rossi' });
    expect(field.getSelected()).toEqual(['Uno', 'Tre']);
  });

  it('a hidden field does not come into sight', async () => {
    const source = await form((f, page) => {
      f.createTextField('name').addToPage(page, at(700));
      const secret = f.createTextField('secret');
      secret.setText('UNSEEN');
      secret.addToPage(page, { ...at(600), hidden: true });
    });
    expect((await filled(source, { name: 'Rossi' })).text).toEqual(['Rossi']);
  });
});
