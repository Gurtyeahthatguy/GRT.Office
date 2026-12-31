// @vitest-environment jsdom
// Data › Data Cleaning: facets, clusters of near-equal values merged, and the common fixes for text from elsewhere.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import {
  facet, clusters, fingerprint, ngramFingerprint, editDistance, trimmed, splitValues,
} from '../src/js/cleaning.js';
import { facetDialog, clusterDialog, splitRowsDialog } from '../src/js/cleaning-dialogs.js';
import { gridMenus } from '../src/js/menus.js';

const CITIES = ['City', 'Roma', 'roma ', 'ROMA', 'Milano', 'Milano', 'Torino', 'Rome', 'São Paulo', 'Sao Paulo', 'Turin', 'Torino ', 'Milano, Italia', 'Italia Milano'];

/** A sheet whose first column holds the values as given, spaces kept, and whose second numbers the rows under a heading. */
function setUp(list = CITIES) {
  const cells = {};
  list.forEach((v, r) => {
    if (v !== '' && v !== null) cells[`${r},0`] = { v };
    cells[`${r},1`] = { v: r === 0 ? 'N' : r };
  });
  const model = new GridModel({ sheets: [{ name: 'Sheet1', cells }] });
  const sheet = new SheetController(model);
  sheet.select(1, 0);
  return { model, sheet };
}

const values = (sheet, rows, col = 0) => Array.from({ length: rows }, (_, r) => sheet.sheet.valueAt(r, col));

describe('Data cleaning pieces', () => {
  it('make keys that ignore case, accents, punctuation, spaces and word order', () => {
    expect(fingerprint('  Roma ')).toBe('roma');
    expect(fingerprint('São Paulo')).toBe(fingerprint('sao  PAULO'));
    expect(fingerprint('Milano, Italia')).toBe(fingerprint('Italia Milano'));
    expect(ngramFingerprint('Ro ma')).toBe(ngramFingerprint('roma'));
    expect(fingerprint('Roma')).not.toBe(fingerprint('Rome'));
  });

  it('count the letters to change, stopping past a limit', () => {
    expect(editDistance('roma', 'rome')).toBe(1);
    expect(editDistance('torino', 'turin')).toBe(2);
    expect(editDistance('kitten', 'sitting', 1)).toBe(2);
    expect(editDistance('a', 'abcdef', 2)).toBe(3);
  });

  it('trim spaces, collapse them and drop characters that print nothing', () => {
    expect(trimmed('  Roma\u00A0\u00A0 Nord\u200B\t')).toBe('Roma Nord');
    expect(trimmed('\uFEFFa\nb')).toBe('a b');
    expect(splitValues(' a; b ;;c ', ';')).toEqual(['a', 'b', 'c']);
  });
});

describe('Facets and clusters', () => {
  let env;
  beforeEach(() => { env = setUp(); });

  it('count each value of a column once, the most common first', () => {
    const { sheet } = env;
    const { area, header } = sheet.cleaningArea();
    expect(header).toBe(true);
    const entries = facet(sheet.sheet, area, 0, { header });
    expect(entries[0]).toEqual({ text: 'Milano', count: 2, rows: [4, 5] });
    expect(entries.map((e) => e.text)).toContain('roma ');
    expect(facet(sheet.sheet, area, 0, { header, order: 'name' }).map((e) => e.text).slice(0, 3)).toEqual(['Italia Milano', 'Milano', 'Milano, Italia']);
  });

  it('gather near-equal values, and merge each group into the most common one', () => {
    const { sheet } = env;
    const { area, header } = sheet.cleaningArea();
    const entries = facet(sheet.sheet, area, 0, { header });
    const same = clusters(entries, 'fingerprint');
    expect(same.map((c) => c.values.map((v) => v.text))).toEqual([['Roma', 'ROMA', 'roma '], ['Italia Milano', 'Milano, Italia'], ['Sao Paulo', 'São Paulo'], ['Torino', 'Torino ']]);
    const near = clusters(entries, 'distance', { radius: 1 });
    expect(near.map((c) => c.values.map((v) => v.text).sort())).toContainEqual(['ROMA', 'Roma', 'Rome', 'roma ']);
    const changes = same[0].values.map((v) => ({ from: v.text, to: 'Roma' }));
    expect(sheet.replaceValues(area, 0, changes, { header })).toBe(2);
    expect(values(sheet, 4)).toEqual(['City', 'Roma', 'Roma', 'Roma']);
    sheet.step(-1);
    expect(values(sheet, 4)).toEqual(['City', 'Roma', 'roma ', 'ROMA']);
  });

  it('keep an AutoFilter on the new value when a value it kept is renamed', () => {
    const { sheet } = env;
    const { area, header } = sheet.cleaningArea();
    sheet.setFilter(area);
    sheet.setFilterColumn(0, { values: ['ROMA'] });
    expect(sheet.sheet.filtered.size).toBe(12);
    sheet.replaceValues(area, 0, [{ from: 'ROMA', to: 'Roma' }, { from: 'roma ', to: 'Roma' }], { header });
    expect(sheet.sheet.filter.columns['0']).toEqual({ values: ['Roma'] });
    expect(sheet.sheet.filtered.size).toBe(10);
  });
});

describe('Cleaning cells', () => {
  it('trims text, turns numbers stored as text into numbers, and leaves formulas alone', () => {
    const { sheet } = setUp(['Amount', '  12 ', '7', '1,234.5', 'abc', '5%']);
    sheet.setCell(6, 0, '=1+1');
    sheet.select(1, 0);
    sheet.select(6, 0, { extend: true });
    expect(sheet.cleanCells('trim')).toBe(1);
    expect(sheet.sheet.valueAt(1, 0)).toBe('12');
    expect(sheet.cleanCells('numbers')).toBe(3);
    expect(values(sheet, 7)).toEqual(['Amount', 12, 7, 1234.5, 'abc', '5%', 2]);
  });

  it('fills blank cells from the one above, in the column of the table when one cell is chosen', () => {
    const { sheet } = setUp(['Region', 'North', '', '', 'South', '']);
    sheet.select(1, 0);
    expect(sheet.cleanCells('blanks')).toBe(3);
    expect(values(sheet, 6)).toEqual(['Region', 'North', 'North', 'North', 'South', 'South']);
  });

  it('splits several values in a cell into rows, the rest of the row repeated', () => {
    const { sheet } = setUp(['Tags', 'a; b', 'c', 'd;e;f']);
    sheet.setCell(0, 2, 'Total');
    sheet.setCell(1, 2, '=B2*10');
    sheet.select(1, 0);
    const { area, header } = sheet.cleaningArea();
    expect(sheet.splitIntoRows(0, ';', { area, header })).toBe(3);
    expect(values(sheet, 7)).toEqual(['Tags', 'a', 'b', 'c', 'd', 'e', 'f']);
    expect(values(sheet, 7, 1)).toEqual(['N', 1, 1, 2, 3, 3, 3]);
    expect(sheet.sheet.formulaAt(2, 2)).toBe('=B3*10');
    sheet.step(-1);
    expect(values(sheet, 4)).toEqual(['Tags', 'a; b', 'c', 'd;e;f']);
  });
});

describe('Data cleaning windows', () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="overlay" class="hidden"><div id="panel"><h2 id="panel-title"></h2><div id="panel-body"></div>
      <button id="panel-cancel"></button><button id="panel-confirm"></button></div></div>`;
  });
  const toasts = [];
  const toast = (text) => toasts.push(text);

  it('Facet renames a value in every row and hides the values unticked', async () => {
    const { sheet } = setUp();
    const done = facetDialog(sheet, toast);
    const body = document.getElementById('panel-body');
    const rows = [...body.querySelectorAll('.facet-row')];
    expect(rows).toHaveLength(12);
    expect(body.querySelector('.facet-summary').textContent).toBe('12 value(s) in 13 row(s)');
    const turin = rows.find((r) => r.querySelector('.facet-value').value === 'Turin');
    turin.querySelector('.facet-value').value = 'Torino';
    rows.find((r) => r.querySelector('.facet-value').value === 'Milano').querySelector('[data-show]').checked = false;
    document.getElementById('panel-confirm').click();
    await done;
    expect(sheet.sheet.valueAt(10, 0)).toBe('Torino');
    expect([...sheet.sheet.filtered].sort((a, b) => a - b)).toEqual([4, 5]);
    expect(toasts.at(-1)).toBe('1 cell(s) changed');
  });

  it('Cluster and Merge merges the groups ticked into the value given', async () => {
    const { sheet } = setUp();
    const done = clusterDialog(sheet, toast);
    const body = document.getElementById('panel-body');
    const groups = [...body.querySelectorAll('.cluster-row')];
    expect(groups).toHaveLength(4);
    groups[0].querySelector('.cluster-keep').value = 'Roma';
    groups[1].querySelector('[data-merge]').checked = false;
    // Similar spelling finds Rome and Turin too, as the list shown again says.
    body.querySelector('[data-field="method"]').value = 'distance';
    body.querySelector('[data-field="method"]').dispatchEvent(new Event('change', { bubbles: true }));
    expect(body.querySelector('[data-field="radius"]').closest('label').classList.contains('hidden')).toBe(false);
    body.querySelector('[data-field="method"]').value = 'fingerprint';
    body.querySelector('[data-field="method"]').dispatchEvent(new Event('change', { bubbles: true }));
    const again = [...body.querySelectorAll('.cluster-row')];
    again[0].querySelector('.cluster-keep').value = 'Roma';
    again[1].querySelector('[data-merge]').checked = false;
    document.getElementById('panel-confirm').click();
    await done;
    expect(values(sheet, 14)).toEqual(['City', 'Roma', 'Roma', 'Roma', 'Milano', 'Milano', 'Torino', 'Rome', 'Sao Paulo', 'Sao Paulo', 'Turin', 'Torino', 'Milano, Italia', 'Italia Milano']);
  });

  it('Split into Rows asks for the separator', async () => {
    const { sheet } = setUp(['Tags', 'a, b', 'c']);
    const done = splitRowsDialog(sheet, toast);
    document.querySelector('[data-field="separator"]').value = ',';
    document.getElementById('panel-confirm').click();
    await done;
    expect(values(sheet, 4)).toEqual(['Tags', 'a', 'b', 'c']);
    expect(toasts.at(-1)).toBe('1 row(s) added');
  });

  it('are in the Data menu', () => {
    const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });
    const menus = gridMenus({ sheet: () => new SheetController(new GridModel(), { onChange: () => {} }), actions: any, toast });
    const data = menus.find((m) => m.label === 'Data').items.find((i) => i.label === 'Data Cleaning');
    expect(data.items.filter((i) => i !== 'separator').map((i) => i.label)).toEqual(['Facet…', 'Cluster and Merge…', 'Trim Spaces', 'Convert Text to Numbers', 'Fill Blank Cells from Above', 'Split into Rows…']);
  });
});
