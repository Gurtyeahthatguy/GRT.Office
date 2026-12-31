/** PDF forms: the fields a document asks to be filled, and their answers written in for good. */

import {
  PDFDocument, PDFTextField, PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFName, PDFArray, PDFDict, PDFRef,
  pushGraphicsState, popGraphicsState, translate, drawObject,
} from '../vendor/pdf-lib.esm.js';

const MAX_FIELDS = 2000;

/** What a choice shows for each value it holds, which may be written under another name. */
function chosen(field) {
  const shown = new Map(field.acroField.getOptions().map(({ value, display }) => [value.decodeText(), (display ?? value).decodeText()]));
  return field.getSelected().map((value) => shown.get(value) ?? value);
}

/** What a field holds, as the dialog shows it. */
function valueOf(field) {
  if (field instanceof PDFTextField) return field.getText() ?? '';
  if (field instanceof PDFCheckBox) return field.isChecked();
  if (field instanceof PDFDropdown || field instanceof PDFOptionList) return chosen(field)[0] ?? '';
  if (field instanceof PDFRadioGroup) return field.getSelected() ?? '';
  return undefined;
}

/** The fields of a PDF's form, with what each holds now. */
export async function formFields(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  let form;
  try { form = doc.getForm(); } catch { return []; }
  return form.getFields().slice(0, MAX_FIELDS).map((field) => {
    const name = field.getName();
    if (field instanceof PDFTextField) return { name, kind: 'text', value: field.getText() ?? '', multiline: field.isMultiline(), max: field.getMaxLength() ?? null };
    if (field instanceof PDFCheckBox) return { name, kind: 'check', value: field.isChecked() };
    if (field instanceof PDFDropdown || field instanceof PDFOptionList) return { name, kind: 'choice', value: valueOf(field), options: field.getOptions() };
    if (field instanceof PDFRadioGroup) return { name, kind: 'radio', value: field.getSelected() ?? '', options: field.getOptions() };
    return null;
  }).filter(Boolean);
}

/**
 * Writes the answers into a loaded document's fields and makes them part of the pages, so every reader shows them the same.
 * @param {PDFDocument} doc
 * @param {Object<string, string|boolean>} values by field name
 * @returns {{written: number, refused: string[]}}
 */
export function fillAndFlatten(doc, values) {
  let form;
  try { form = doc.getForm(); } catch { return { written: 0, refused: [] }; }
  let written = 0;
  const refused = [];
  const font = form.getDefaultFont();
  for (const field of form.getFields()) {
    const name = field.getName();
    if (!(name in values)) continue;
    const value = values[name];
    // Not touched, it keeps what it has and its own look: several choices, letters of another font.
    if ((value ?? '') === valueOf(field)) continue;
    try {
      const text = String(value ?? '');
      if (!(field instanceof PDFCheckBox)) for (const line of text.split(/[\r\n]+/)) font.encodeText(line);
      if (field instanceof PDFTextField) field.setText(text);
      else if (field instanceof PDFCheckBox) { if (value) field.check(); else field.uncheck(); } else if (text) field.select?.(text); else field.clear?.();
      written += 1;
    } catch {
      // Letters the form's standard font cannot write: the field is left as it was, and said.
      refused.push(name);
    }
  }
  refused.push(...flatten(doc, form, font).filter((name) => !refused.includes(name)));
  return { written, refused };
}

/** Hidden, or never to be shown on a screen. */
const UNSEEN = 2 | 32;

/** Draws what each field shows into its page and takes the form away, one field at a time: one that cannot be drawn keeps none of the others out. */
function flatten(doc, form, font) {
  const { context } = doc;
  const N = (name) => PDFName.of(name);
  const failed = [];
  const fields = new Map();
  for (const field of form.getFields()) {
    for (const widget of field.acroField.getWidgets()) fields.set(widget.dict, field);
    try { if (field.needsAppearancesUpdate()) field.defaultUpdateAppearances(font); } catch { failed.push(field.getName()); }
  }
  for (const page of doc.getPages()) {
    const annots = context.lookup(page.node.get(N('Annots')));
    if (!(annots instanceof PDFArray)) continue;
    const kept = [];
    for (const entry of annots.asArray()) {
      const widget = context.lookup(entry);
      const field = widget instanceof PDFDict ? fields.get(widget) : null;
      if (!field) { kept.push(entry); continue; }
      if ((context.lookup(widget.get(N('F')))?.asNumber?.() ?? 0) & UNSEEN) continue;
      let look = context.lookup(widget.get(N('AP')))?.get?.(N('N'));
      // A box to tick has a look for each state.
      if (context.lookup(look) instanceof PDFDict) look = context.lookup(look).get(context.lookup(widget.get(N('AS'))) ?? N('Off'));
      if (!(look instanceof PDFRef) || !context.lookup(look)?.dict) continue;
      const [x1, y1, x2, y2] = context.lookup(widget.get(N('Rect'))).asArray().map((v) => context.lookup(v).asNumber());
      page.pushOperators(pushGraphicsState(), translate(Math.min(x1, x2), Math.min(y1, y2)), drawObject(page.node.newXObject('FlatWidget', look)), popGraphicsState());
    }
    page.node.set(N('Annots'), context.obj(kept));
  }
  doc.catalog.delete(N('AcroForm'));
  return failed;
}
