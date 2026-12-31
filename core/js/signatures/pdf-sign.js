/**
 * An existing PDF signed: an incremental update after its last byte, so the file as it was, and any signature on it, stays as it was.
 * The signature is invisible, a field with no box on the first page; no time is written, and nothing goes over the network.
 */

import { PDFDocument, PDFName, PDFArray, PDFDict, PDFRef, PDFNumber } from '../../../vendor/pdf-lib.esm.js';
import { signDetached } from './cms-sign.js';

const MAX_PDF = 256 * 1024 * 1024;
const LATIN1 = new TextDecoder('latin1');
const PLACEHOLDER = '[0 0000000000 0000000000 0000000000]';

const refuse = (message) => Object.assign(new Error(message), { grt: true });
const latin1 = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);

/** Where the last cross-reference section starts, and whether it is a stream. */
function lastSection(bytes) {
  const tail = LATIN1.decode(bytes.subarray(Math.max(0, bytes.length - 4096)));
  const found = [...tail.matchAll(/startxref\s+(\d+)\s+%%EOF/g)].pop();
  if (!found) throw refuse('That PDF has no cross-reference table at its end, so it cannot be signed without rewriting it');
  const offset = Number(found[1]);
  if (offset >= bytes.length) throw refuse('That PDF is damaged: its cross-reference table is not where it says');
  const head = LATIN1.decode(bytes.subarray(offset, Math.min(bytes.length, offset + 64)));
  const stream = !/^\s*xref/.test(head);
  // The trailer that names the size: after the table, or the stream's own dictionary.
  let at = offset;
  if (!stream) {
    const text = LATIN1.decode(bytes.subarray(offset, bytes.length));
    at = offset + Math.max(0, text.indexOf('trailer'));
  }
  const dict = LATIN1.decode(bytes.subarray(at, Math.min(bytes.length, at + 4096)));
  return { offset, stream, size: Number(/\/Size\s+(\d+)/.exec(dict)?.[1] ?? 0) };
}

const lookup = (doc, value) => (value instanceof PDFRef ? doc.context.lookup(value) : value);

/** Whether an earlier signature forbids any change, as a certifying signature with DocMDP level 1 does. */
function lockedByAuthor(doc) {
  const perms = lookup(doc, doc.catalog.get(PDFName.of('Perms')));
  const mdp = perms instanceof PDFDict ? lookup(doc, perms.get(PDFName.of('DocMDP'))) : null;
  const references = mdp instanceof PDFDict ? lookup(doc, mdp.get(PDFName.of('Reference'))) : null;
  if (!(references instanceof PDFArray)) return false;
  return references.asArray().some((item) => {
    const params = lookup(doc, lookup(doc, item)?.get?.(PDFName.of('TransformParams')));
    const p = params instanceof PDFDict ? lookup(doc, params.get(PDFName.of('P'))) : null;
    return p instanceof PDFNumber && p.asNumber() === 1;
  });
}

/** A field name no field of the form has yet. */
function freeName(doc, fields) {
  const taken = new Set((fields?.asArray() ?? []).map((f) => String(lookup(doc, f)?.get?.(PDFName.of('T'))?.decodeText?.() ?? '')));
  let n = 1;
  while (taken.has(`Signature${n}`)) n += 1;
  return `Signature${n}`;
}

/** The cross-reference entries of the update, as a table. */
function xrefTable(offsets) {
  const numbers = [...offsets.keys()].sort((a, b) => a - b);
  let out = 'xref\n';
  for (let i = 0; i < numbers.length;) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j += 1;
    out += `${numbers[i]} ${j - i + 1}\n`;
    for (let k = i; k <= j; k += 1) {
      const { offset, gen } = offsets.get(numbers[k]);
      out += `${String(offset).padStart(10, '0')} ${String(gen).padStart(5, '0')} n\r\n`;
    }
    i = j + 1;
  }
  return out;
}

/** The same entries as a cross-reference stream, for files whose last section is one. */
function xrefStream(offsets, number, dictionary) {
  const numbers = [...offsets.keys()].sort((a, b) => a - b);
  const index = [];
  for (let i = 0; i < numbers.length;) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j += 1;
    index.push(numbers[i], j - i + 1);
    i = j + 1;
  }
  const data = new Uint8Array(numbers.length * 7);
  numbers.forEach((n, i) => {
    const { offset, gen } = offsets.get(n);
    data.set([1, (offset >>> 24) & 255, (offset >>> 16) & 255, (offset >>> 8) & 255, offset & 255, (gen >> 8) & 255, gen & 255], i * 7);
  });
  const head = latin1(`${number} 0 obj\n<< /Type /XRef ${dictionary} /W [1 4 2] /Index [${index.join(' ')}] /Length ${data.length} >>\nstream\n`);
  const tail = latin1('\nendstream\nendobj\n');
  const out = new Uint8Array(head.length + data.length + tail.length);
  out.set(head);
  out.set(data, head.length);
  out.set(tail, head.length + data.length);
  return out;
}

/**
 * The update that adds a signature field, laid out with an empty gap for the signature.
 * @returns {Promise<{gap: number, signed: () => Uint8Array, fill: (der: Uint8Array) => Uint8Array}>} the gap's size in bytes, the bytes it leaves out, and the file once it is filled
 */
async function prepare(bytes, reserve) {
  if (bytes.length > MAX_PDF) throw refuse('That PDF is too large to sign here');
  if (LATIN1.decode(bytes.subarray(0, 1024)).indexOf('%PDF-') === -1) throw refuse('That is not a PDF');
  const section = lastSection(bytes);
  let doc;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  } catch {
    throw refuse('That PDF could not be read');
  }
  if (doc.isEncrypted) throw refuse('That PDF is encrypted: GRT signs only PDFs that open without a password');
  if (lockedByAuthor(doc)) throw refuse('That PDF was certified by its author against any change, a new signature included');
  if (!doc.getPageCount()) throw refuse('That PDF has no pages');
  const { trailerInfo } = doc.context;
  const rootRef = trailerInfo.Root;
  if (!(rootRef instanceof PDFRef)) throw refuse('That PDF is damaged: its catalog cannot be found');
  const page = doc.getPage(0);

  let next = Math.max(section.size, doc.context.largestObjectNumber + 1);
  const sigRef = PDFRef.of(next++);
  const widgetRef = PDFRef.of(next++);
  const changed = new Map();
  const catalog = doc.catalog;

  // The form, wherever it lives, with the new field added and signatures marked.
  let form = catalog.get(PDFName.of('AcroForm'));
  let formRef = form instanceof PDFRef ? form : null;
  form = lookup(doc, form);
  if (!(form instanceof PDFDict)) {
    form = doc.context.obj({});
    formRef = PDFRef.of(next++);
    catalog.set(PDFName.of('AcroForm'), formRef);
    changed.set(rootRef, catalog);
  }
  let fields = form.get(PDFName.of('Fields'));
  const fieldsRef = fields instanceof PDFRef ? fields : null;
  fields = lookup(doc, fields);
  if (!(fields instanceof PDFArray)) { fields = doc.context.obj([]); form.set(PDFName.of('Fields'), fields); }
  const name = freeName(doc, fields);
  fields.push(widgetRef);
  form.set(PDFName.of('SigFlags'), PDFNumber.of(3));
  if (fieldsRef) changed.set(fieldsRef, fields);
  changed.set(formRef ?? rootRef, formRef ? form : catalog);

  // The page's annotations, with the field's widget added.
  let annots = page.node.get(PDFName.of('Annots'));
  const annotsRef = annots instanceof PDFRef ? annots : null;
  annots = lookup(doc, annots);
  if (!(annots instanceof PDFArray)) { annots = doc.context.obj([]); page.node.set(PDFName.of('Annots'), annots); }
  annots.push(widgetRef);
  changed.set(annotsRef ?? page.ref, annotsRef ? annots : page.node);

  // Laid out after the file's last byte; the gap's place is known once the text before it is.
  const parts = [];
  const offsets = new Map();
  let length = bytes.length;
  const add = (text) => { parts.push(text); length += text.length; };
  if (bytes[bytes.length - 1] !== 0x0a && bytes[bytes.length - 1] !== 0x0d) add('\n');
  const object = (ref, body) => { offsets.set(ref.objectNumber, { offset: length, gen: ref.generationNumber }); add(`${ref.objectNumber} ${ref.generationNumber} obj\n${body}\nendobj\n`); };
  for (const [ref, value] of changed) object(ref, value.toString());
  object(widgetRef, `<< /Type /Annot /Subtype /Widget /FT /Sig /Rect [0 0 0 0] /F 132 /T (${name}) /V ${sigRef} /P ${page.ref} >>`);
  offsets.set(sigRef.objectNumber, { offset: length, gen: 0 });
  add(`${sigRef.objectNumber} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange `);
  const rangeAt = length;
  add(`${PLACEHOLDER} /Contents `);
  const gapStart = length;
  add(`<${'0'.repeat(reserve * 2)}>`);
  const gapEnd = length;
  add(' >>\nendobj\n');

  const extra = [trailerInfo.Info ? ` /Info ${trailerInfo.Info}` : '', trailerInfo.ID ? ` /ID ${trailerInfo.ID}` : ''].join('');
  let tailBytes;
  if (section.stream) {
    const number = next++;
    offsets.set(number, { offset: length, gen: 0 });
    const xrefAt = length;
    const stream = xrefStream(offsets, number, `/Size ${next} /Root ${rootRef} /Prev ${section.offset}${extra}`);
    tailBytes = [stream, latin1(`startxref\n${xrefAt}\n%%EOF\n`)];
  } else {
    const xrefAt = length;
    tailBytes = [latin1(`${xrefTable(offsets)}trailer\n<< /Size ${next} /Root ${rootRef} /Prev ${section.offset}${extra} >>\nstartxref\n${xrefAt}\n%%EOF\n`)];
  }
  const body = latin1(parts.join(''));
  const total = bytes.length + body.length + tailBytes.reduce((n, b) => n + b.length, 0);
  const out = new Uint8Array(total);
  out.set(bytes);
  out.set(body, bytes.length);
  let at = bytes.length + body.length;
  for (const b of tailBytes) { out.set(b, at); at += b.length; }
  const range = `[0 ${gapStart} ${gapEnd} ${total - gapEnd}`;
  if (range.length + 1 > PLACEHOLDER.length) throw refuse('That PDF is too large to sign here');
  out.set(latin1(`${range.padEnd(PLACEHOLDER.length - 1, ' ')}]`), rangeAt);
  return {
    gap: reserve,
    signed: () => { const s = new Uint8Array(gapStart + total - gapEnd); s.set(out.subarray(0, gapStart)); s.set(out.subarray(gapEnd), gapStart); return s; },
    fill: (der) => { out.set(latin1(Array.from(der, (b) => b.toString(16).padStart(2, '0')).join('').padEnd(reserve * 2, '0')), gapStart + 1); return out; },
  };
}

/**
 * Signs a PDF with a key opened from a .p12 file.
 * @param {Uint8Array} bytes the PDF
 * @param {{key: CryptoKey, algorithm: Object, certificate: Uint8Array, chain: Uint8Array[]}} signer
 * @returns {Promise<Uint8Array>} the PDF with the signature added after its last byte
 */
export async function signPdf(bytes, signer) {
  // The signature's size is known from one made over nothing: the same key and certificates, give or take a byte of ECDSA.
  const sample = await signDetached(new Uint8Array(0), signer);
  const layout = await prepare(bytes, sample.length + 64);
  const der = await signDetached(layout.signed(), signer);
  if (der.length > layout.gap) throw refuse('The signature did not fit the space kept for it');
  return layout.fill(der);
}
