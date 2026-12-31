/** What belongs to the whole document after pages are moved, deleted, appended and covered, as pdf.js reads it. */
import { it, expect } from 'vitest';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import * as pdfjs from '../src/vendor/pdf.mjs';
import { DocumentModel } from '../src/js/document-model.js';
import { buildOutputBytes } from '../src/js/save.js';
import { deepText } from './helpers.js';
const N = (s) => PDFName.of(s);
async function made(tag, pages = 3) {
  const doc = await PDFDocument.create(); const c = doc.context;
  const list = Array.from({ length: pages }, (_, i) => { const p = doc.addPage([600, 800]); p.drawText(`${tag}${i + 1}`, { x: 50, y: 700 }); return p; });
  const form = doc.getForm(); list.forEach((p, i) => { const t = form.createTextField(`campo${i + 1}`); t.setText(`${tag} valore ${i + 1}`); t.addToPage(p, { x: 50, y: 500, width: 200, height: 24 }); });
  const both = form.createTextField('ovunque'); both.setText('due posti'); both.addToPage(list[0], { x: 50, y: 400, width: 100, height: 20 }); both.addToPage(list.at(-1), { x: 50, y: 400, width: 100, height: 20 });
  await doc.attach(new TextEncoder().encode(`ALLEGATO ${tag}`), 'dati.csv');
  const refs = list.map(() => c.nextRef()); const root = c.nextRef(); const sub = c.nextRef();
  refs.forEach((r, i) => c.assign(r, c.obj({ Title: PDFString.of(`Capitolo ${tag}${i + 1}`), Parent: root, Dest: [list[i].ref, 'XYZ', null, 700, null], ...(i ? { Prev: refs[i - 1] } : {}), ...(refs[i + 1] ? { Next: refs[i + 1] } : {}), ...(i === 1 ? { First: sub, Last: sub, Count: 1 } : {}) })));
  c.assign(sub, c.obj({ Title: PDFString.of(`Sotto ${tag}`), Parent: refs[1], A: { S: 'GoTo', D: [list[2 % pages].ref, 'Fit'] } }));
  c.assign(root, c.obj({ Type: 'Outlines', First: refs[0], Last: refs.at(-1), Count: pages + 1 })); doc.catalog.set(N('Outlines'), root);
  doc.catalog.set(N('PageLabels'), c.obj({ Nums: [0, { S: 'r' }, 1, { S: 'D', P: PDFString.of('A-'), St: 5 }] })); doc.catalog.set(N('Lang'), PDFString.of('it-IT'));
  return doc.save();
}
async function read(bytes) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(0), verbosity: 0 }).promise;
  const walk = async (items) => Promise.all((items ?? []).map(async (o) => `${o.title}>${Array.isArray(o.dest) ? (Number.isInteger(o.dest[0]) ? o.dest[0] : await doc.getPageIndex(o.dest[0])) + 1 : typeof o.dest === 'string' ? (await doc.getPageIndex((await doc.getDestination(o.dest))[0])) + 1 : '-'}${o.items.length ? `(${(await walk(o.items)).join()})` : ''}`));
  const fields = await doc.getFieldObjects();
  const out = { outline: await walk(await doc.getOutline()), labels: await doc.getPageLabels(), lang: (await doc.getMetadata()).info.Language, files: [...((await doc.getAttachments()) ?? new Map()).entries?.() ?? Object.entries((await doc.getAttachments()) ?? {})].map(([k, v]) => `${k}:${v.content ? new TextDecoder().decode(v.content) : '?'}`),
    fields: Object.fromEntries([...(fields instanceof Map ? fields : new Map(Object.entries(fields ?? {})))].map(([k, v]) => [k, v.filter((x) => x.type).map((x) => `${x.value}@${x.page + 1}`)])), pages: doc.numPages };
  await doc.loadingTask.destroy(); return out;
}
it('all of it stays when nothing changed', async () => { const r = await read(await buildOutputBytes(new DocumentModel(await made('X'), 3))); expect(r).toEqual(await read(await made('X'))); });
it('bookmarks and labels follow pages moved, deleted and appended', async () => {
  const m = new DocumentModel(await made('X'), 3); m.appendSource(await made('Y'), 3); m.deletePage(0); m.movePage(1, 0);
  const bytes = await buildOutputBytes(m); const r = await read(bytes);
  expect(r.outline).toEqual(['Capitolo X2>2(Sotto X>1)', 'Capitolo X3>1', 'Capitolo Y1>3', 'Capitolo Y2>4(Sotto Y>5)', 'Capitolo Y3>5']);
  expect(r.labels).toEqual(['A-6', 'A-5', 'i', 'A-5', 'A-6']);
  // Nothing of the page deleted is left.
  expect(deepText(bytes)).not.toContain('X valore 1'); expect(deepText(bytes)).not.toContain('Capitolo X1');
  const again = await read(await buildOutputBytes(new DocumentModel(bytes, 5))); expect(again).toEqual(r);
});
it('a box over a field takes its answer, the bookmarks and the files, and says so', async () => {
  const m = new DocumentModel(await made('X'), 3); m.addMark(1, 'redact', { x: 0, y: 0.3, width: 0.9, height: 0.15 });
  let left; const bytes = await buildOutputBytes(m, { onLeftBehind: (what) => { left = what; } }); const r = await read(bytes);
  expect(left).toEqual({ bookmarks: true, files: 1 });
  expect(deepText(bytes)).not.toContain('X valore 2'); expect(r.outline).toEqual([]); expect(r.files).toEqual([]); expect(Object.keys(r.fields)).toContain('campo1');
});
it('its answers can be filled after a save', async () => {
  const one = await buildOutputBytes(new DocumentModel(await made('X'), 3)); const m = new DocumentModel(one, 3); m.forms = { 0: { campo1: 'NUOVA' } };
  const t = deepText(await buildOutputBytes(m)); expect(t.includes('NUOVA') || t.toUpperCase().includes(Buffer.from('NUOVA').toString('hex').toUpperCase())).toBe(true);
});
