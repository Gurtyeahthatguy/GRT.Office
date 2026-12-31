// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { PaperModel, OBJECT } from '../src/js/core/editor/model.js';
import { listChanges, settle } from '../src/js/core/editor/review.js';
import { writeDoc } from '../src/js/core/formats/doc.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { mergeFields, mergeRecord } from '../src/js/core/editor/merge.js';
import { blocksFromHtml } from '../src/js/core/editor/paste.js';
import { cutOrCopy } from '../src/js/core/clipboard.js';
import { point } from '../src/js/core/editor/selection.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

const make = (blocks, more = {}) => { const m = new PaperModel(); m.load({ version: 1, type: 'paper', blocks, ...more }); return m; };
const asPackage = (entries) => decodeBlock(encodeBlock(entries));
const para = (runs, id = 'a') => ({ id, kind: 'paragraph', style: 'body', align: 'left', runs });
const text = (m) => m.blocks.map((b) => (b.runs ?? []).map((r) => r.text).join('')).join('|');
const settleAll = (m, accept) => { for (let n = 0; n < 2; n += 1) for (const c of listChanges(m).reverse()) settle(m, c, accept); };

describe('what must not be lost', () => {
  const both = () => make([para([{ text: 'The price is 10 ' }, { text: 'SECRET ', ins: 'i1', del: 'd1' }, { text: 'euro.' }])]);
  it('accepting all takes out what was put in and taken out', () => { const m = both(); settleAll(m, true); expect(text(m)).toBe('The price is 10 euro.'); });
  it('refusing all does too', () => { const m = both(); settleAll(m, false); expect(text(m)).toBe('The price is 10 euro.'); });
  it('refusing only the deletion leaves a recorded insertion', () => { const m = both(); settle(m, listChanges(m)[0], false); expect(m.blocks[0].runs.find((r) => r.ins)).toEqual({ text: 'SECRET ', ins: 'i1' }); });
  it('.doc says what it leaves out and writes what fields show', () => {
    const m = make([para([{ text: 'A ' }, { text: OBJECT, object: { type: 'merge', name: 'city' } }, { text: ' B ' }, { text: OBJECT, object: { type: 'field', field: 'user', name: 'who' } }, { text: ' C' }])],
      { userFields: { who: 'Zanzibar' }, page: { running: { header: { default: { text: 'Head', align: 'left' } } } } });
    const { bytes, losses } = writeDoc(m.toJSON(), () => null);
    const s = new TextDecoder('windows-1252').decode(bytes); const wide = new TextDecoder('utf-16le').decode(bytes);
    expect(s.includes('Zanzibar') || wide.includes('Zanzibar')).toBe(true);
    expect(losses.lines().join()).toMatch(/Headers and footers/);
  });
  it('mail merge fills captions, notes and inner tables', () => {
    const f = (name) => ({ text: OBJECT, object: { type: 'merge', name } });
    const m = make([para([{ text: OBJECT, object: { type: 'note', kind: 'foot', id: 'n1', runs: [{ text: 'n' }] } }, f('one')]),
      { id: 'i', kind: 'image', resource: 'x', caption: [f('two')] },
      { id: 't', kind: 'table', rows: [{ cells: [{ runs: [{ text: OBJECT, object: { type: 'table', rows: [{ cells: [{ runs: [f('three')] }] }], widths: [1] } }] }] }], widths: [1] }]);
    expect(mergeFields(m.toJSON()).sort()).toEqual(['one', 'three', 'two']);
    const out = JSON.stringify(mergeRecord(m.toJSON(), ['one', 'two', 'three'], ['AAA', 'BBB', 'CCC']));
    for (const v of ['AAA', 'BBB', 'CCC']) expect(out).toContain(v);
    expect(out).not.toContain('"merge"');
  });
  it('lists beside items are pasted whole', () => {
    const { blocks } = blocksFromHtml('<ul><li>one</li><ul><li>deep</li></ul><li>two</li></ul>', document);
    expect(blocks[0].items.map((i) => [i.level, i.runs[0].text])).toEqual([[0, 'one'], [1, 'deep'], [0, 'two']]);
  });
  it('a centred list stays centred in .odt and .fodt', () => {
    const m = make([{ id: 'l', kind: 'list', style: 'body', align: 'center', listType: 'bullet', items: [{ level: 0, runs: [{ text: 'x' }] }] }]);
    expect(readOdt(writeOdt(m.toJSON(), new Map(), { flat: true }).text).document.blocks[0].align).toBe('center');
  });
  it('a cut that is written takes the text out, once', async () => {
    class DT { constructor() { this.d = {}; } setData(k, v) { this.d[k] = v; } getData(k) { return this.d[k] ?? ''; } }
    globalThis.DataTransfer = window.DataTransfer = DT;
    globalThis.ClipboardEvent = window.ClipboardEvent = class extends Event { constructor(k, o) { super(k, o); this.clipboardData = o.clipboardData; } };
    const wrote = []; window.__TAURI__ = { core: { invoke: vi.fn(async (c, a) => { wrote.push([c, a.text]); }) } };
    const { EditorController } = await import('../src/js/core/editor/controller.js');
    const { Renderer } = await import('../src/js/core/editor/render.js');
    const surface = document.createElement('div'); surface.contentEditable = 'true'; surface.tabIndex = 0; document.body.append(surface);
    const m = make([para([{ text: 'scrivere oggi' }])]);
    const editor = new EditorController(surface, new Renderer(surface), { getSelection: () => null });
    editor.attach(m); surface.focus();
    const chosen = { anchor: point('a', 0), focus: point('a', 9) };
    editor.selection = chosen; editor.readSelection = () => { editor.selection = chosen; return chosen; };
    const { InputCapture } = await import('../src/js/core/editor/input.js'); new InputCapture(surface, editor.handlers);
    expect(await cutOrCopy('cut')).toBe(true);
    expect(wrote).toEqual([['clipboard_write', 'scrivere ']]);
    expect(text(m)).toBe('oggi');
  });
  it('undoing an inserted row puts formulas back, in other tables too', async () => {
    const { insertRow } = await import('../src/js/core/editor/tables.js');
    const { recalculate } = await import('../src/js/core/editor/table-cells.js');
    const cell = (t, more = {}) => ({ runs: [{ text: t }], ...more });
    const m = make([{ id: 't', kind: 'table', widths: [1], rows: [{ cells: [cell('3', { value: 3 })] }, { cells: [cell('3', { formula: '<A1>' })] }] },
      { id: 'u', kind: 'table', widths: [1], rows: [{ cells: [cell('3', { formula: '<Table1.A1>' })] }] }]);
    recalculate(m.blocks);
    const before = m.snapshot(); const was = JSON.stringify(m.blocks);
    insertRow(m, { anchor: point('t', 0, 0), focus: point('t', 0, 0) }, false);
    const f = () => m.blocks.flatMap((b) => b.rows.flatMap((r) => r.cells.map((c) => c.formula).filter(Boolean)));
    expect(f()).toEqual(['<A2>', '<Table1.A2>']);
    m.restore(before);
    expect(JSON.stringify(m.blocks)).toBe(was);
  });
  it('a redacted copy covers a header only for covered words, not for words taken out', async () => {
    const { redactedCopy } = await import('../src/js/core/editor/redact.js');
    const m = make([para([{ text: 'Mario Rossi', redact: true }, { text: ' and ' }, { text: 'the', del: 'd1' }])], { page: { running: { header: { default: { text: 'the file of Mario Rossi', align: 'left' } } } } });
    const c = redactedCopy(m.toJSON());
    expect(c.page.running.header.default.text).toBe('the file of █████');
    expect(m.toJSON().page.running.header.default.text).toBe('the file of Mario Rossi');
  });
});

describe('what each way out keeps', () => {
  const note = (words, id = 'n1') => ({ text: OBJECT, object: { type: 'note', kind: 'foot', id, runs: [{ text: words }] } });

  it('a web page keeps footnotes, references, links and sizes', async () => {
    const { toHtml } = await import('../src/js/export.js');
    const m = make([para([{ text: 'See' }, note('The <source>'), { text: ' and ' }, { text: 'here', link: 'https://example.org/?a=1&b=2', size: 24 }, { text: ' bad', link: 'javascript:alert(1)' }])]);
    const html = toHtml(m);
    expect(html).toContain('<a href="#note1" id="note1-ref">1</a>');
    expect(html).toContain('The &lt;source&gt;');
    expect(html).toContain('<a href="https://example.org/?a=1&amp;b=2">');
    expect(html).toContain('font-size:24pt');
    expect(html).not.toContain('javascript:');
  });

  it('a copy pasted in the same document keeps its notes, and gives numbers ids of their own', async () => {
    const { ownCopies } = await import('../src/js/core/editor/own-copy.js');
    const m = make([para([{ text: 'A' }, note('words'), { text: OBJECT, object: { type: 'seq', name: 'Figure', id: 's1' } }, { text: OBJECT, object: { type: 'ref', target: 's1' } }])]);
    const copies = ownCopies();
    const { html } = copies.keep({ text: 'A', html: '<main><p>A</p></main>' }, m.blocks, m);
    const [block] = copies.take(html, m);
    expect(block.id).not.toBe('a');
    expect(block.runs.find((r) => r.object?.type === 'note').object.runs[0].text).toBe('words');
    const seq = block.runs.find((r) => r.object?.type === 'seq').object;
    expect(seq.id).not.toBe('s1');
    expect(block.runs.find((r) => r.object?.type === 'ref').object.target).toBe(seq.id);
    expect(copies.take('<p>A</p>', m)).toBe(null);
    expect(copies.take(html, make([para([{ text: 'x' }])]))).toBe(null);
  });

  it('an expression sees what stands around its match and fills its groups', async () => {
    const { replaceInText, replaceInRuns, searchPattern } = await import('../src/js/core/find.js');
    const go = (text, find, to) => replaceInText(text, searchPattern(find, { regex: true }), to, { regex: true }).text;
    expect(go('foo bar foo', 'foo(?= bar)', 'X')).toBe('X bar foo');
    expect(go('Rossi Mario', '(\\w+) (\\w+)', '$2 $1 $$ $& $3')).toBe('Mario Rossi $ Rossi Mario $3');
    expect(go('2026-01', '(?<y>\\d+)-(?<m>\\d+)', '$<m>/$<y>')).toBe('01/2026');
    expect(replaceInRuns([{ text: 'cost' }], searchPattern('cost'), '$1').runs[0].text).toBe('$1');
  });

  it('replacing while changes are recorded marks what goes and what comes', async () => {
    const { trackedReplaceInRuns } = await import('../src/js/core/editor/review.js');
    const { replacementsIn, searchPattern } = await import('../src/js/core/find.js');
    const runs = [{ text: 'old wi' }, { text: 'ne, old', bold: true }];
    const m = make([para(trackedReplaceInRuns(runs, replacementsIn('old wine, old', searchPattern('wine'), 'beer')))]);
    expect(listChanges(m).map((c) => [c.kind, c.text])).toEqual([['delete', 'wine'], ['insert', 'beer']]);
    settleAll(m, true);
    expect(text(m)).toBe('old beer, old');
  });

  it('paragraphs in a pasted item stay in the list, and a break breaks the line', () => {
    const { blocks } = blocksFromHtml('<ul><li><p>One</p><p>more</p></li><li><p>Two</p></li></ul><p>Via Roma 1<br> Torino<br></p>', document, { lineBreaks: true });
    expect(blocks.map((b) => (b.items ? b.items.map((i) => i.runs.map((r) => r.text).join('')) : b.runs.map((r) => r.text).join('')))).toEqual([['One\nmore', 'Two'], 'Via Roma 1\nTorino']);
  });

  it('a list made plain is a paragraph an item, the caret in its own', async () => {
    const { setBlockKind } = await import('../src/js/core/editor/commands.js');
    const m = make([{ id: 'l', kind: 'list', listType: 'bullet', items: ['One', 'Two', 'Three'].map((t) => ({ level: 0, runs: [{ text: t }] })) }]);
    const s = setBlockKind(m, { anchor: point('l', 1, 1), focus: point('l', 1, 1) }, 'paragraph');
    expect(text(m)).toBe('One|Two|Three');
    expect(m.block(s.anchor.blockId).runs[0].text).toBe('Two');
  });

  it('a first line of its own and wide spacing come back from every format', async () => {
    const { writeDocx } = await import('../src/js/core/formats/docx-write.js');
    const { readDocx } = await import('../src/js/core/formats/docx-read.js');
    const m = make([para([{ text: 'x' }]), { ...para([{ text: 'y' }], 'b') }]);
    m.setPara('a', { firstLine: 28.3, lineHeight: 6 });
    m.setPara('b', { firstLine: -20, indent: 40 });
    const ways = [m.toJSON(), readOdt(asPackage(writeOdt(m.toJSON()).entries)).document, readDocx(asPackage(writeDocx(m.toJSON()).entries)).document];
    for (const { blocks } of ways) {
      expect(blocks[0].para.firstLine).toBeCloseTo(28.3, 0);
      expect(blocks[0].para.lineHeight).toBeCloseTo(6, 1);
      expect(blocks[1].para.firstLine).toBeCloseTo(-20, 0);
      expect(blocks[1].para.indent).toBeCloseTo(40, 0);
    }
  });

  it('a comment over two paragraphs, and a bookmark with accents, come back from Word', async () => {
    const { writeDocx } = await import('../src/js/core/formats/docx-write.js');
    const { readDocx } = await import('../src/js/core/formats/docx-read.js');
    const m = make([para([{ text: OBJECT, object: { type: 'bookmark', name: 'Perché' } }, { text: OBJECT, object: { type: 'comment', id: 'c1', text: 'Look', replies: [] } }, { text: 'one', cmt: 'c1' }]), para([{ text: 'two', cmt: 'c1' }, { text: ' three' }], 'b')]);
    const { entries } = writeDocx(m.toJSON());
    const { data } = entries.find((e) => e.name === 'word/document.xml');
    const xml = typeof data === 'string' ? data : new TextDecoder().decode(data);
    expect(xml.match(/commentRangeEnd/g)).toHaveLength(1);
    const back = readDocx(asPackage(entries)).document.blocks;
    expect(back[0].runs.find((r) => r.object?.type === 'bookmark').object.name).toBe('Perché');
    expect(back[0].runs.find((r) => r.text === 'one').cmt).toBeTruthy();
    expect(back[1].runs.find((r) => r.text === 'two').cmt).toBe(back[0].runs.find((r) => r.text === 'one').cmt);
    expect(back[1].runs.find((r) => r.text === ' three').cmt).toBeUndefined();
  });

  it('a redacted copy covers a header, a shape and a picture\'s words chosen by hand', async () => {
    const { outsideTexts, redactedCopy } = await import('../src/js/core/editor/redact.js');
    const json = { blocks: [para([{ text: 'x' }]), { id: 'i', kind: 'image', resource: 'r', alt: 'Anna Bianchi' }], page: { running: { header: { default: { text: 'Mario Rossi, mario@example.com', align: 'left' } }, footer: { default: { text: '{page} / {pages}' } } } }, drawings: [{ id: 'g', children: [{ id: 's', text: 'Secret name' }] }] };
    const texts = outsideTexts(json);
    expect(texts.map((t) => t.text)).toEqual(['Mario Rossi, mario@example.com', 'Secret name', 'Anna Bianchi']);
    expect(texts[0].sensitive).toBe(true);
    const copy = JSON.stringify(redactedCopy(json, texts));
    for (const word of ['Rossi', 'Secret', 'Bianchi']) expect(copy).not.toContain(word);
    expect(json.page.running.header.default.text).toContain('Rossi');
  });

  it('text made a table loses no paragraph past the most rows', async () => {
    const { textToTable } = await import('../src/js/core/editor/tables.js');
    const { TABLE_LIMITS } = await import('../src/js/core/editor/model.js');
    const m = make(Array.from({ length: TABLE_LIMITS.rows + 5 }, (_, i) => para([{ text: `row ${i}` }], `p${i}`)));
    textToTable(m, m.blocks, '\t');
    expect(JSON.stringify(m.blocks)).toContain(`row ${TABLE_LIMITS.rows + 4}`);
  });
});
