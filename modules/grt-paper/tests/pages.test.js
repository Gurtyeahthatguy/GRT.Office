// @vitest-environment jsdom
// Pages documents built here byte by byte, read by GRT and, where LibreOffice is installed, by LibreOffice as well.

import { describe, it, expect, afterAll } from 'vitest';
import { join } from 'node:path';
import { readPages, isPages } from '../src/js/core/formats/pages.js';
import { Package, encodeBlock, decodeBlock } from '../src/js/core/package.js';
import { OBJECT } from '../src/js/core/editor/model.js';
import { oracleAvailable, scratch, cleanup, convert, writeBlock, readBlock } from '../../../scripts/oracle.mjs';

// Protocol buffers, written by hand.
const varint = (n) => {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return out;
};
const v = (field, n) => [...varint(field * 8), ...varint(n)];
const f32 = (field, x) => [...varint(field * 8 + 5), ...new Uint8Array(new Float32Array([x]).buffer)];
const bytes = (field, data) => [...varint(field * 8 + 2), ...varint(data.length), ...data];
const m = (field, ...parts) => bytes(field, parts.flat());
const s = (field, text) => bytes(field, [...new TextEncoder().encode(text)]);
const ref = (field, id) => m(field, v(1, id));
const le = (n, size) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 0xff);

function snappyLiterals(data) {
  const out = varint(data.length);
  for (let at = 0; at < data.length; at += 60) {
    const run = data.slice(at, at + 60);
    out.push((run.length - 1) << 2, ...run);
  }
  return out;
}

/** An .iwa part holding objects given as [id, type, payload]. */
function iwa(objects) {
  const plain = objects.flatMap(([id, type, payload]) => {
    const info = [...v(1, id), ...m(2, v(1, type), v(3, payload.length))];
    return [...varint(info.length), ...info, ...payload];
  });
  const packed = snappyLiterals(plain);
  return new Uint8Array([0, ...le(packed.length, 3), ...packed]);
}

/** An attribute table: each entry a character index and an object. */
const runs = (field, entries) => m(field, ...entries.map(([at, id]) => m(1, v(1, at), ...(id === null ? [] : [ref(2, id)]))));
const color = (r, g, b) => [...v(1, 1), ...f32(3, r), ...f32(4, g), ...f32(5, b), ...f32(6, 1)];
const style = (name, chars = [], para = []) => [...m(1, s(1, name)), ...(chars.length ? m(11, chars) : []), ...(para.length ? m(12, para) : [])];

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

const BODY = 'Report\nHello bold world\tand\u2028a new line\nApples\nPears\nSee the note\u000e and page \ufffc.\n\ufffc\nLast\u0005';
const at = (text, n = 1) => { let i = -1; for (let k = 0; k < n; k += 1) i = BODY.indexOf(text, i + 1); return i; };

function pagesFile({ protectedFile = false } = {}) {
  const objects = [
    [1, 10000, [...ref(4, 10), ...ref(7, 2000), ...ref(3, 2100),
      ...f32(30, 595), ...f32(31, 842), ...f32(32, 72), ...f32(33, 54), ...f32(34, 36), ...f32(35, 90)]],
    [2000, 10012, v(30, 0)],
    [2100, 10010, m(1, v(1, 0), m(4, ref(1, 60)))],
    [10, 2001, [
      ...s(3, BODY),
      ...runs(5, [[0, 20], [at('Hello'), 21], [at('Apples'), 21], [at('See'), 21], [at('Last'), 21]]),
      ...m(6, m(1, v(1, 0), v(2, 0))),
      ...runs(7, [[0, 30], [at('Apples'), 31], [at('See'), 30]]),
      ...runs(8, [[0, null], [at('bold'), 22], [at(' world'), null]]),
      ...runs(9, [[at('\u000e'), 40], [at('\ufffc'), 41], [at('\ufffc', 2), 42]]),
      ...runs(11, [[0, null], [at('page'), 43], [at(' \ufffc'), null]]),
      ...runs(16, [[at('\u000e'), 44]]),
      ...runs(17, [[0, 50]]),
    ]],
    [20, 2022, style('Heading', [...v(1, 1), ...f32(3, 24)], v(1, 2))],
    [21, 2022, style('Body', [...s(5, 'HelveticaNeue'), ...f32(3, 11), ...m(7, color(0, 0, 0))], [...v(1, 3), ...f32(21, 6)])],
    [22, 2021, style('Strong', [...v(1, 1), ...m(7, color(1, 0, 0))])],
    [30, 2023, [...m(1, s(1, 'None')), ...v(11, 0)]],
    [31, 2023, [...m(1, s(1, 'Numbered')), ...v(11, 3), ...v(15, 0)]],
    [40, 2004, []],
    [41, 2043, m(1, v(2, 0))],
    [42, 2003, ref(1, 70)],
    [43, 2032, [...m(1, []), ...s(2, 'https://example.org/page')]],
    [44, 2008, ref(2, 45)],
    [45, 2001, s(3, 'A note in the foot.')],
    [50, 10011, ref(25, 51)],
    [51, 10143, [...m(1, v(1, 52)), ...m(2, v(1, 53))]],
    [52, 2001, s(3, 'Header text')],
    [53, 2001, [...s(3, 'Page \ufffc'), ...runs(9, [[5, 54]])]],
    [54, 2043, m(1, v(2, 0))],
    [60, 3005, [...ref(11, 7), ...m(4, f32(1, 36), f32(2, 18))]],
    [70, 6000, ref(2, 71)],
    [71, 6001, [
      ...m(4, m(3, m(1, v(1, 0), ref(2, 72))), ref(4, 73)),
      ...v(6, 2), ...v(7, 2), ...s(8, 'Table 1'), ...v(9, 1),
    ]],
    [72, 6002, [
      ...tileRow(0, [cell(3, 1), cell(3, 2)]),
      ...tileRow(1, [cell(3, 3), number(4.5)]),
    ]],
    [73, 6005, [...v(1, 1), ...m(3, v(1, 1), s(3, 'Fruit')), ...m(3, v(1, 2), s(3, 'Kilos')), ...m(3, v(1, 3), s(3, 'Apples'))]],
  ];
  const metadata = [[2, 11006, [...m(3, v(1, 1), s(2, 'Document')), ...m(4, v(1, 7), s(3, 'dot.png'))]]];
  const entries = [
    ['Index/Document.iwa', iwa(objects)],
    ['Index/Metadata.iwa', iwa(metadata)],
    ['Data/dot.png', PNG],
    // LibreOffice takes a package for an iWork document only when it names itself.
    ['Metadata/DocumentIdentifier', new TextEncoder().encode('C0FFEE00-0000-4000-8000-000000000001')],
  ];
  if (protectedFile) entries.push(['.iwph', new Uint8Array([1])]);
  return entries;
}

function cell(type, string) {
  return [5, type, 0, 0, 0, 0, 0, 0, ...le(0x8, 4), ...le(string, 4)];
}
function number(x) {
  return [5, 2, 0, 0, 0, 0, 0, 0, ...le(0x2, 4), ...new Uint8Array(new Float64Array([x]).buffer)];
}
function tileRow(index, cells) {
  const buffer = [];
  const offsets = [];
  for (const c of cells) {
    offsets.push(...le(c ? buffer.length : 0xffff, 2));
    if (c) buffer.push(...c);
  }
  return m(5, v(1, index), bytes(6, buffer), bytes(7, offsets));
}

const pkgOf = (entries) => new Package(new Map(entries));
const text = (block) => (block.runs ?? []).map((r) => (r.object ? `[${r.object.type}]` : r.text)).join('');

describe('Pages', () => {
  it('reads the text, its styles, lists, notes, fields, links, pictures and tables', async () => {
    const pkg = pkgOf(pagesFile());
    expect(isPages(pkg)).toBe(true);
    const { document, images, losses } = await readPages(pkg);
    const blocks = document.blocks;
    expect(document.page.size).toBe('A4');
    expect(document.page.margins).toEqual({ left: 25, right: 19, top: 13, bottom: 32 });
    expect(blocks[0]).toMatchObject({ kind: 'heading', style: 'h1', align: 'center' });
    expect(text(blocks[0])).toBe('Report');
    const hello = blocks[1];
    expect(hello).toMatchObject({ kind: 'paragraph', align: 'justify', para: { spaceBefore: 6 } });
    expect(text(hello)).toBe('Hello bold world\tand\na new line');
    expect(hello.runs.find((r) => r.text === 'bold')).toMatchObject({ bold: true, color: '#ff0000', font: 'Helvetica Neue', size: 11 });
    expect(blocks[2]).toMatchObject({ kind: 'list', listType: 'number' });
    expect(blocks[2].items.map((i) => i.runs.map((r) => r.text).join(''))).toEqual(['Apples', 'Pears']);
    const see = blocks[3];
    const note = see.runs.find((r) => r.object?.type === 'note');
    expect(note.object).toMatchObject({ kind: 'foot', runs: [{ text: 'A note in the foot.' }] });
    expect(see.runs.find((r) => r.object?.type === 'field').object.field).toBe('page');
    expect(see.runs.find((r) => r.text.startsWith('page')).link).toBe('https://example.org/page');
    expect(note.text).toBe(OBJECT);
    const table = blocks.find((b) => b.kind === 'table');
    expect(table.rows.map((r) => r.cells.map((c) => c.runs.map((x) => x.text).join('')))).toEqual([['Fruit', 'Kilos'], ['Apples', '4.5']]);
    expect(table.rows[0].header).toBe(true);
    expect(table.rows[1].cells[1].value).toBe(4.5);
    expect(text(blocks.find((b) => text(b) === 'Last'))).toBe('Last');
    expect(blocks.at(-2)).toMatchObject({ kind: 'paragraph', breakBefore: true });
    const picture = blocks.at(-1);
    expect(picture).toMatchObject({ kind: 'image', w: 48, h: 24 });
    expect(images.get(picture.resource)).toEqual(PNG);
    expect(document.page.running.header.default).toEqual({ text: 'Header text', align: 'left' });
    expect(document.page.running.footer.default).toEqual({ text: 'Page {page}', align: 'left' });
    expect(losses.lines().join('\n')).toContain('Pictures placed on the page');
  });

  it('refuses what it cannot read, and damaged files, with a reason', async () => {
    await expect(readPages(pkgOf(pagesFile({ protectedFile: true })))).rejects.toThrow('password');
    await expect(readPages(pkgOf([['index.xml.gz', new Uint8Array([1])]]))).rejects.toThrow('before 2013');
    await expect(readPages(pkgOf([['other.txt', new Uint8Array([1])]]))).rejects.toThrow('not a Pages document');
    await expect(readPages(pkgOf([['Index/Document.iwa', new Uint8Array([0, 5, 0, 0, 1, 2])]]))).rejects.toThrow();
    // A style that is its own parent, and a note that holds itself, end rather than loop.
    const entries = pagesFile();
    const loop = [
      [1, 10000, ref(4, 10)],
      [10, 2001, [...s(3, 'x\u000e'), ...runs(5, [[0, 20]]), ...runs(16, [[1, 44]])]],
      [20, 2022, [...m(1, s(1, 'Loop'), ref(3, 20))]],
      [44, 2008, ref(2, 10)],
    ];
    entries[0] = ['Index/Document.iwa', iwa(loop)];
    const { document } = await readPages(pkgOf(entries));
    expect(text(document.blocks[0])).toContain('x');
  });
});

const oracle = oracleAvailable();
const dirs = [];
afterAll(() => dirs.forEach(cleanup));

describe.skipIf(!oracle)('Pages, against LibreOffice', () => {
  it('reads the text, notes, links, fields, page and headers as LibreOffice reads them', async () => {
    const dir = scratch();
    dirs.push(dir);
    const file = join(dir, 'made.pages');
    writeBlock(encodeBlock(pagesFile().map(([name, data]) => ({ name, data }))), file);
    const out = convert(file, 'odt', dir);
    const parts = decodeBlock(readBlock(out));
    const xml = (name) => new DOMParser().parseFromString(new TextDecoder().decode(parts.bytes(name)), 'application/xml');
    const content = xml('content.xml');
    const styles = xml('styles.xml');
    const TEXT = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
    const FO = 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0';
    const flat = (t) => t.replace(/[\s\u2028]+/g, ' ').trim();
    const shown = (el) => [...el.childNodes].map((n) => (n.nodeType === 3 ? n.data : n.localName === 'tab' ? ' ' : n.localName === 'note' ? '' : shown(n))).join('');
    const body = content.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:office:1.0', 'text')[0];
    const theirs = [...body.getElementsByTagNameNS(TEXT, 'p')].filter((p) => !p.closest('note') && !p.closest('table-cell')).map((p) => flat(shown(p).replace(/\d+/g, '')));

    const { document } = await readPages(pkgOf(pagesFile()));
    const ours = document.blocks.flatMap((b) => (b.kind === 'list' ? b.items.map((i) => i.runs) : b.kind === 'paragraph' || b.kind === 'heading' ? [b.runs] : []))
      .map((list) => flat(list.filter((r) => !r.object).map((r) => r.text).join('')))
      .filter(Boolean);
    expect(theirs.filter(Boolean)).toEqual(ours);

    const note = content.getElementsByTagNameNS(TEXT, 'note-body')[0];
    const ourNote = document.blocks.flatMap((b) => b.runs ?? []).find((r) => r.object?.type === 'note').object;
    expect(flat(note.textContent)).toBe(ourNote.runs.map((r) => r.text).join(''));
    expect(content.getElementsByTagNameNS(TEXT, 'note')[0].getAttributeNS(TEXT, 'note-class')).toBe('footnote');
    expect(content.getElementsByTagNameNS(TEXT, 'page-number').length).toBe(1);
    const link = content.getElementsByTagNameNS(TEXT, 'a')[0];
    expect(link.getAttribute('xlink:href')).toBe(document.blocks.flatMap((b) => b.runs ?? []).find((r) => r.link).link);

    // The page layout their text uses: the last one with a header.
    const layout = [...styles.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:style:1.0', 'page-layout-properties')]
      .find((l) => Math.abs(parseFloat(l.getAttributeNS(FO, 'page-height')) - 11.69) < 0.01);
    const mm = (name) => Math.round(parseFloat(layout.getAttributeNS(FO, name)) * 25.4);
    expect({ left: mm('margin-left'), right: mm('margin-right'), top: mm('margin-top'), bottom: mm('margin-bottom') }).toEqual(document.page.margins);
    const header = styles.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:style:1.0', 'header')[0];
    const footer = styles.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:style:1.0', 'footer')[0];
    expect(header.textContent).toBe(document.page.running.header.default.text);
    expect(footer.textContent.replace(/\d+$/, '{page}')).toBe(document.page.running.footer.default.text);

    // The bold run, red, at the size its paragraph's style gives.
    const span = [...content.getElementsByTagNameNS(TEXT, 'span')].find((x) => x.textContent === 'bold');
    const look = [...content.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:style:1.0', 'style')]
      .find((x) => x.getAttributeNS('urn:oasis:names:tc:opendocument:xmlns:style:1.0', 'name') === span.getAttributeNS(TEXT, 'style-name')).firstElementChild;
    const run = document.blocks[1].runs.find((r) => r.text === 'bold');
    expect([look.getAttributeNS(FO, 'font-weight'), look.getAttributeNS(FO, 'color'), parseFloat(look.getAttributeNS(FO, 'font-size'))]).toEqual(['bold', run.color, run.size]);
  }, 120_000);
});
