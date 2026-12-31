/** One small document per program, built with the models of a GRT checkout and laid out as that GRT saves it. */
// Usage: node documents.mjs <checkout> <version> <output folder>; writes <program>.parts.json beside each other.

import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [root, version, out] = process.argv.slice(2).map((a, i) => (i === 1 ? a : resolve(a)));
const from = (path) => import(join(root, path));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const manifest = (kind) => ({ kind, format_version: 1, parts: [{ path: 'content/main.json', media_type: 'application/json' }], links: [] });
const words = `Saved by GRT ${version}`;

const programs = {
  async paper() {
    const { PaperModel } = await from('modules/grt-paper/src/js/core/editor/model.js');
    const document = new PaperModel().toJSON();
    const [first] = document.blocks;
    document.blocks = [
      { ...first, id: 'b1', style: 'h1', runs: [{ text: words }] },
      { ...first, id: 'b2', runs: [{ text: 'A city: ' }, { text: 'Torino', bold: true }, { text: '.' }] },
    ];
    return { 'manifest.json': json(manifest('paper')), 'content/main.json': json(new PaperModel(document).toJSON()) };
  },
  async grid() {
    const { GridModel } = await from('modules/grt-grid/src/js/model.js');
    const model = new GridModel();
    const sheet = model.sheets[0];
    sheet.set(0, 0, { v: words });
    sheet.set(1, 0, { v: 2 });
    sheet.set(2, 0, { v: 3 });
    sheet.set(3, 0, { f: '=SUM(A2:A3)' });
    return { 'content/main.json': json(model.toJSON()) };
  },
  async slides() {
    const { SlidesModel } = await from('modules/grt-slides/src/js/model.js');
    const model = new SlidesModel();
    model.addElement(model.slides[0].id, { kind: 'text', content: [{ text: words }] });
    return { 'manifest.json': json(manifest('slides')), 'content/main.json': json(model.toJSON()) };
  },
  async graphs() {
    const { GraphModel } = await from('modules/grt-graphs/src/js/model.js');
    const model = new GraphModel();
    const a = model.addNode({ x: 40, y: 40, text: words });
    const b = model.addNode({ x: 40, y: 200, text: 'Torino' });
    model.addEdge({ from: a.id ?? a, to: b.id ?? b, label: 'to' });
    return { 'manifest.json': json(manifest('graphs')), 'content/main.json': json(model.toJSON()) };
  },
  async notes() {
    const { NoteDocument, toParts } = await from('modules/grt-notes/src/js/note.js');
    const note = new NoteDocument();
    note.title = words;
    note.tags = ['grt'];
    note.blocks[0].runs = [{ text: 'A note about Torino.' }];
    return toParts(note);
  },
};

for (const [program, make] of Object.entries(programs)) {
  writeFileSync(join(out, `${program}.parts.json`), JSON.stringify(await make()));
}
