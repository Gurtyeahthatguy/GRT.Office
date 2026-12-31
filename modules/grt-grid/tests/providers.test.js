// @vitest-environment jsdom
// Data › Data Provider and XML Source: tables read from files, written as a named range that a refresh rewrites.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { readProvider, xmlRepeats, htmlTables, kindOf, PROVIDER_LIMITS } from '../src/js/providers.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

let model;
let sheet;

beforeEach(() => {
  model = new GridModel();
  sheet = new SheetController(model);
});

describe('Reading a provider', () => {
  it('reads CSV with its punctuation guessed and numbers made numbers', () => {
    expect(readProvider('csv', 'name;price\n"Tea; green";3,5\nCake;12\n')).toEqual([['name', 'price'], ['Tea; green', 3.5], ['Cake', 12]]);
  });

  it('reads JSON records, rows, and a list inside an object', () => {
    expect(readProvider('json', '[{"a":1,"b":"x"},{"b":"y","c":true}]')).toEqual([['a', 'b', 'c'], [1, 'x', null], [null, 'y', true]]);
    expect(readProvider('json', '[[1,2],[3,4]]')).toEqual([[1, 2], [3, 4]]);
    expect(readProvider('json', '{"items":[{"n":"5"}]}')).toEqual([['n'], [5]]);
    expect(() => readProvider('json', '"text"')).toThrow(/no list/);
  });

  it('finds the repeating XML elements and reads attributes and children', () => {
    const xml = '<shop><meta><v>1</v></meta><book id="7"><title>Dune</title><price>9.5</price></book><book id="8"><title>Emma</title></book></shop>';
    expect(xmlRepeats(xml)).toEqual([{ path: '/shop/book', count: 2 }]);
    expect(readProvider('xml', xml)).toEqual([['@id', 'title', 'price'], [7, 'Dune', 9.5], [8, 'Emma', null]]);
    expect(() => readProvider('xml', '<!DOCTYPE x [<!ENTITY e "boom">]><x>&e;</x>')).toThrow(/entities/);
    expect(() => readProvider('xml', '<a><b/></a>')).toThrow(/repeats/);
  });

  it('reads HTML tables as markup, nothing in the page run or loaded', () => {
    globalThis.ran = false;
    const page = '<script>globalThis.ran = true</script><img src="http://example.invalid/x.png"><table><tr><th>City</th><th>n</th></tr><tr><td> Rome </td><td>3</td></tr></table><table><tr><td>2nd</td></tr></table>';
    expect(htmlTables(page)).toHaveLength(2);
    expect(readProvider('html', page)).toEqual([['City', 'n'], ['Rome', 3]]);
    expect(readProvider('html', page, { table: 1 })).toEqual([['2nd']]);
    expect(globalThis.ran).toBe(false);
  });

  it('knows a file by its name and refuses files over the limit', () => {
    expect(['a.csv', 'b.TSV', 'c.json', 'd.xml', 'e.htm', 'f.ods'].map(kindOf)).toEqual(['csv', 'csv', 'json', 'xml', 'html', null]);
    expect(() => readProvider('csv', 'x'.repeat(PROVIDER_LIMITS.bytes + 1))).toThrow(/too large/);
  });
});

describe('Writing a provider into the sheet', () => {
  it('writes a named range, and a refresh empties what it last wrote', () => {
    const provider = { kind: 'csv', name: 'prices.csv' };
    expect(sheet.importTable({ name: 'Prices', at: { row: 2, col: 1 }, rows: [['a', 'b'], [1, 2], [3, 4]], provider })).toBe(true);
    expect(sheet.databases[0]).toMatchObject({ name: 'Prices', area: { top: 2, left: 1, bottom: 4, right: 2 }, provider });
    expect(model.sheets[0].valueAt(4, 2)).toBe(4);
    sheet.importTable({ name: 'Prices', at: { row: 2, col: 1 }, rows: [['a'], [9]], provider });
    expect(model.sheets[0].valueAt(3, 1)).toBe(9);
    expect(model.sheets[0].valueAt(4, 2)).toBe(null);
    expect(sheet.databases).toHaveLength(1);
    sheet.step(-1);
    expect(model.sheets[0].valueAt(4, 2)).toBe(4);
  });

  it('keeps the kind and the file name in ODS, never the folder', () => {
    sheet.importTable({ name: 'Books', at: { row: 0, col: 0 }, rows: [['t'], ['Dune']], provider: { kind: 'xml', name: 'books.xml', element: '/shop/book', path: '/home/someone/books.xml' } });
    expect(JSON.stringify(model.exportJSON())).not.toContain('/home/someone');
    const content = writeOds(model.exportJSON()).entries.find((e) => e.name === 'content.xml').data;
    expect(content).toContain('table:name="Books"');
    expect(content).not.toContain('/home/someone');
    const back = readOds(decodeBlock(encodeBlock(writeOds(model.exportJSON()).entries))).document.sheets[0];
    expect(back.databases[0].name).toBe('Books');
  });
});

describe('The provider dialogs', () => {
  const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  beforeEach(() => {
    document.body.innerHTML = `<div id="overlay" class="overlay hidden"><div class="panel"><h2 id="panel-title"></h2><div id="panel-body"></div>
      <div class="panel-actions"><button id="panel-cancel">Cancel</button><button id="panel-confirm" class="primary">OK</button></div></div></div>`;
  });

  it('reads a chosen file at the cursor, and refreshes it from the same file', async () => {
    const { dataProviderDialog, refreshRange } = await import('../src/js/provider-dialogs.js');
    let content = 'a,b\n1,2\n';
    const io = { pickToOpen: async () => '/data/sales 2024.csv', readText: async () => content, baseName: (p) => p.split('/').pop() };
    const toasts = [];
    sheet.select(3, 2);
    const done = dataProviderDialog(sheet, (t) => toasts.push(t), io);
    await tick();
    document.getElementById('panel-confirm').click();
    await done;
    expect(sheet.databases[0]).toMatchObject({ name: 'sales_2024', area: { top: 3, left: 2, bottom: 4, right: 3 }, provider: { kind: 'csv', name: 'sales 2024.csv' } });
    expect(model.sheets[0].valueAt(4, 3)).toBe(2);
    content = 'a,b\n1,20\n5,6\n';
    sheet.select(3, 2);
    await refreshRange(sheet, (t) => toasts.push(t), io);
    expect(model.sheets[0].valueAt(4, 3)).toBe(20);
    expect(model.sheets[0].valueAt(5, 2)).toBe(5);
    expect(toasts.at(-1)).toMatch(/2 row\(s\)|3 row\(s\)/);
  });
});
