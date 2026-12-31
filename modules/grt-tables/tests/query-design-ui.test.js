// @vitest-environment jsdom

/** Query (Design View), View Design, View (Simple), Edit, Open Database Object and the wizards, as a person uses them. */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sqliteBackend, boot, until, choose, dialogOpen } from './sqlite-backend.js';
import { decodeBlock } from '../src/js/core/package.js';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'src', 'index.html'), 'utf8');
const el = (id) => document.getElementById(id);
const pane = () => el('query-design');
const sqlBox = () => el('query-input');
const type = (node, value) => {
  node.value = value;
  node.dispatchEvent(new window.Event('input', { bubbles: true }));
};
const pick = (node, value) => {
  node.value = value;
  node.dispatchEvent(new window.Event('change', { bubbles: true }));
};

let backend;
beforeEach(async () => {
  sessionStorage.clear();
  backend = sqliteBackend();
  await boot(backend, html);
  backend.exec(`
    CREATE TABLE "Customers" ("id" INTEGER PRIMARY KEY, "name" TEXT, "city" TEXT);
    CREATE TABLE "Orders" ("id" INTEGER PRIMARY KEY, "customer" INTEGER REFERENCES "Customers" ("id"), "total" REAL);
    INSERT INTO "Customers" VALUES (1, 'Ann', 'Rome'), (2, 'Bruno', 'Milan'), (3, 'Carla', 'Rome');
    INSERT INTO "Orders" VALUES (1, 1, 10), (2, 1, 30), (3, 2, 5);
  `);
  choose('View', 'Refresh Tables');
  await until(() => document.querySelectorAll('#table-list [data-table]').length === 2);
});

async function addTable(name) {
  await until(dialogOpen);
  expect(el('panel-title').textContent).toBe('Add Table or Query');
  document.querySelector('[data-field="table"]').value = name;
  el('panel-confirm').click();
  await until(() => pane().querySelector(`.qd-table[aria-label="${name}"]`));
}
const column = (alias, name) => pane().querySelector(`[data-act="add-column"][data-alias="${alias}"][data-column="${name}"]`);
const resultNames = () => [...el('query-result').querySelectorAll('tbody tr')].map((r) => r.querySelector('td')?.textContent);

describe('Insert › Query (Design View)', () => {
  it('draws a query from tables and a grid, joined by the relationship, and runs it', async () => {
    choose('Insert', 'Query (Design View)…');
    await addTable('Customers');
    pane().querySelector('[data-act="add-table"]').click();
    await addTable('Orders');
    expect(pane().querySelector('.qd-join').textContent).toContain('Customers.id = Orders.customer');
    column('Customers', 'name').click();
    column('Orders', 'total').click();
    type(pane().querySelector('[data-part="criteria"][data-at="1"][data-row="0"]'), '> 8');
    pick(pane().querySelector('[data-part="sort"][data-at="1"]'), 'DESC');
    expect(sqlBox().readOnly).toBe(true);
    expect(sqlBox().value).toBe('SELECT "Customers"."name", "Orders"."total"\nFROM "Customers" INNER JOIN "Orders" ON "Customers"."id" = "Orders"."customer"\nWHERE "Orders"."total" > 8\nORDER BY "Orders"."total" DESC');
    el('btn-run-query').click();
    await until(() => resultNames().length === 2);
    expect(resultNames()).toEqual(['Ann', 'Ann']);
  });

  it('keeps the focus and the caret in a criterion while typing, a new Or row and all', async () => {
    choose('Insert', 'Query (Design View)…');
    await addTable('Customers');
    column('Customers', 'city').click();
    const last = pane().querySelector('[data-part="criteria"][data-at="0"][data-row="2"]');
    last.focus();
    type(last, "'Rome'");
    last.setSelectionRange?.(6, 6);
    const now = document.activeElement;
    expect(now.dataset.row).toBe('2');
    expect(pane().querySelectorAll('[data-part="criteria"][data-at="0"]')).toHaveLength(4);
    expect(sqlBox().value).toContain('WHERE "Customers"."city" = \'Rome\'');
  });

  it('says a criterion it cannot read, and the SQL waits', async () => {
    choose('Insert', 'Query (Design View)…');
    await addTable('Customers');
    column('Customers', 'name').click();
    type(pane().querySelector('[data-part="criteria"][data-at="0"][data-row="0"]'), "it's");
    expect(el('query-note').className).toBe('warning');
    expect(el('query-note').textContent).toMatch(/^name: /);
  });

  it('is saved with its drawing, and opens again in Design View', async () => {
    choose('Insert', 'Query (Design View)…');
    await addTable('Customers');
    column('Customers', 'name').click();
    choose('Insert', 'Save query…');
    await until(dialogOpen);
    document.querySelector('[data-field="name"]').value = 'names';
    el('panel-confirm').click();
    await until(() => backend.rows("SELECT name FROM sqlite_master WHERE name = '_grt_objects'").length === 1);
    await until(() => backend.rows("SELECT body FROM _grt_objects WHERE kind = 'query'").length === 1);
    const body = JSON.parse(backend.rows("SELECT body FROM _grt_objects WHERE kind = 'query'")[0][0]);
    expect(body.sql).toBe('SELECT "Customers"."name"\nFROM "Customers"');
    expect(body.design.fields).toEqual([expect.objectContaining({ table: 'Customers', column: 'name' })]);

    el('btn-query-design').click();
    expect(pane().classList.contains('hidden')).toBe(true);
    expect(sqlBox().readOnly).toBe(false);
    sqlBox().value = '';
    await until(() => document.querySelector('#query-list [data-name="names"]'));
    document.querySelector('#query-list [data-name="names"]').click();
    await until(() => !pane().classList.contains('hidden'));
    expect(el('btn-query-design').getAttribute('aria-pressed')).toBe('true');
    expect(column('Customers', 'name')).not.toBe(null);
    await until(() => resultNames().length === 3);
  });

  it('goes back to Design View from SQL View when the SQL was not changed, and asks when it was', async () => {
    choose('Insert', 'Query (Design View)…');
    await addTable('Customers');
    el('btn-query-design').click();
    el('btn-query-design').click();
    await until(() => !pane().classList.contains('hidden'));
    expect(pane().querySelector('.qd-table[aria-label="Customers"]')).not.toBe(null);
    el('btn-query-design').click();
    sqlBox().value = 'SELECT 1';
    backend.dialog.answer = 'No';
    el('btn-query-design').click();
    await until(() => backend.calls.some((c) => c.command === 'plugin:dialog|message'));
    expect(pane().classList.contains('hidden')).toBe(true);
    expect(sqlBox().value).toBe('SELECT 1');
  });
});

describe('views', () => {
  it('View Design makes a view, kept with its drawing, and Edit opens it there again', async () => {
    choose('Insert', 'View Design…');
    await addTable('Customers');
    column('Customers', 'name').click();
    type(pane().querySelector('[data-part="criteria"][data-at="0"][data-row="0"]'), "LIKE 'C*'");
    expect(el('query-note').textContent).toContain('View Design');
    el('btn-save-view').click();
    await until(dialogOpen);
    document.querySelector('[data-field="name"]').value = 'C people';
    el('panel-confirm').click();
    await until(() => document.querySelector('#table-list [data-table="C people"]'));
    expect(backend.rows('SELECT * FROM "C people"')).toEqual([['Carla']]);
    expect(backend.rows("SELECT name FROM _grt_objects WHERE kind = 'viewdesign'")).toEqual([['C people']]);

    choose('Insert', 'Query (SQL View)…');
    expect(pane().classList.contains('hidden')).toBe(true);
    document.querySelector('#table-list [data-table="C people"]').click();
    choose('Edit', 'Edit…');
    await until(() => !pane().classList.contains('hidden'));
    expect(pane().querySelector('[data-part="criteria"][data-at="0"][data-row="0"]').value).toBe("LIKE 'C*'");
    pick(pane().querySelector('[data-part="sort"][data-at="0"]'), 'ASC');
    type(pane().querySelector('[data-part="criteria"][data-at="0"][data-row="0"]'), '');
    el('btn-save-view').click();
    await until(dialogOpen);
    expect(document.querySelector('[data-field="name"]').value).toBe('C people');
    el('panel-confirm').click();
    await until(() => backend.rows('SELECT * FROM "C people"').length === 3);
    expect(backend.rows('SELECT * FROM "C people"')).toEqual([['Ann'], ['Bruno'], ['Carla']]);
  });

  it('View (Simple) takes a SELECT written by hand', async () => {
    choose('Insert', 'View (Simple)…');
    expect(sqlBox().readOnly).toBe(false);
    expect(el('query-note').textContent).toContain('View (Simple)');
    sqlBox().value = 'SELECT city, COUNT(*) AS n FROM Customers GROUP BY city';
    el('btn-save-view').click();
    await until(dialogOpen);
    document.querySelector('[data-field="name"]').value = 'cities';
    el('panel-confirm').click();
    await until(() => document.querySelector('#table-list [data-table="cities"]'));
    expect(backend.rows('SELECT * FROM cities ORDER BY city')).toEqual([['Milan', 1], ['Rome', 2]]);
  });

  it('go into a .odb as views when HSQLDB reads them the same, as queries when not, and come back as views', async () => {
    backend.exec(`CREATE VIEW "romans" AS SELECT "Customers"."name" FROM "Customers" WHERE "Customers"."city" = 'Rome';
      CREATE VIEW "lazy" AS SELECT name FROM Customers LIMIT 1;`);
    choose('View', 'Refresh Tables');
    await until(() => document.querySelectorAll('#table-list [data-table]').length === 4);
    backend.dialog.save.push('/home/me/views.odb');
    choose('File', 'Save As…');
    await until(dialogOpen);
    document.querySelector('[data-field="as"][value="odb"]').checked = true;
    el('panel-confirm').click();
    await until(() => backend.files.has('/home/me/views.odb'));
    const pkg = decodeBlock(backend.files.get('/home/me/views.odb'));
    const script = new TextDecoder().decode(pkg.bytes('database/script'));
    expect(script).toContain('CREATE VIEW "romans" AS SELECT "Customers"."name" FROM "Customers" WHERE "Customers"."city" = \'Rome\'');
    expect(script).not.toContain('lazy');
    expect(new TextDecoder().decode(pkg.bytes('content.xml'))).toContain('<db:query db:name="lazy" db:command="SELECT name FROM Customers LIMIT 1"/>');

    backend.dialog.open.push('/home/me/views.odb');
    backend.dialog.save.push('/home/me/views.sqlite');
    choose('File', 'Open…');
    await until(() => backend.databases.has('/home/me/views.sqlite'));
    await until(() => document.querySelector('#table-list [data-table="romans"]'));
    expect(backend.rows('SELECT * FROM romans')).toEqual([['Ann'], ['Carla']]);
    expect(backend.rows("SELECT name FROM _grt_objects WHERE kind = 'query'")).toEqual([['lazy']]);
  });

  it('a view in a Base file with a second statement after it is kept as a query, and nothing runs', async () => {
    const { writeOdb } = await import('../src/js/odb.js');
    const { encodeBlock } = await import('../src/js/core/package.js');
    const table = { name: 'T', columns: [{ name: 'x', declared: 'INTEGER' }], primaryKey: [], foreignKeys: [], indexes: [], rows: [[1]] };
    const entries = writeOdb({ tables: [table], queries: [], views: [{ name: 'bad', sql: 'SELECT "x" FROM "T"; DROP TABLE "T"' }, { name: 'hid', sql: 'SELECT "x" FROM "T" /* hidden' }, { name: 'good', sql: 'SELECT "x" FROM "PUBLIC"."T"' }] });
    backend.files.set('/home/me/hostile.odb', encodeBlock(entries));
    backend.dialog.open.push('/home/me/hostile.odb');
    backend.dialog.save.push('/home/me/hostile.sqlite');
    choose('File', 'Open…');
    await until(() => backend.databases.has('/home/me/hostile.sqlite'));
    await until(() => document.querySelector('#table-list [data-table="good"]'));
    expect(backend.rows('SELECT * FROM "T"')).toEqual([[1]]);
    expect(backend.rows("SELECT name FROM sqlite_master WHERE type = 'view'")).toEqual([['good']]);
    expect(backend.rows("SELECT name FROM _grt_objects WHERE kind = 'query' ORDER BY name")).toEqual([['bad'], ['hid']]);
  });
});

describe('Edit › Open Database Object and File › Wizards', () => {
  it('Open Database Object opens a table by name', async () => {
    choose('Edit', 'Open Database Object…');
    await until(dialogOpen);
    const options = [...document.querySelectorAll('[data-field="object"] option')].map((o) => o.textContent);
    expect(options).toEqual(['Customers', 'Orders']);
    document.querySelector('[data-field="object"]').value = '1';
    el('panel-confirm').click();
    await until(() => backend.calls.some((c) => c.command === 'table_page' && c.payload.table === 'Orders'));
  });

  it('Wizards › Table starts the designer with a sample\'s fields', async () => {
    choose('File', 'Wizards', 'Table…');
    await until(dialogOpen);
    document.querySelector('[data-field="sample"]').value = 'Recipes';
    el('panel-confirm').click();
    await until(() => el('panel-title').textContent === 'Table Wizard' && document.querySelector('[data-field="field_0"]'));
    document.querySelector('[data-field="field_1"]').checked = false;
    el('panel-confirm').click();
    await until(() => !el('view-design').classList.contains('hidden'));
    const names = [...el('design-panel').querySelectorAll('tr input[type="text"], tr input:not([type])')].map((i) => i.value).filter(Boolean);
    expect(names.slice(0, 3)).toEqual(['RecipeID', 'Name', 'Ingredients']);
  });

  it('Wizards › Query draws and runs the query', async () => {
    choose('File', 'Wizards', 'Query…');
    await until(dialogOpen);
    document.querySelector('[data-field="table"]').value = 'Customers';
    el('panel-confirm').click();
    await until(() => document.querySelector('[data-field="sortBy"]'));
    document.querySelector('[data-field="field_0"]').checked = false;
    document.querySelector('[data-field="field_2"]').checked = false;
    document.querySelector('[data-field="sortBy"]').value = 'name';
    document.querySelector('[data-field="descending"]').checked = true;
    document.querySelector('[data-field="filterColumn"]').value = 'city';
    document.querySelector('[data-field="filter"]').value = 'Rome';
    el('panel-confirm').click();
    await until(() => resultNames().length === 2);
    expect(resultNames()).toEqual(['Carla', 'Ann']);
    expect(el('btn-query-design').getAttribute('aria-pressed')).toBe('true');
  });
});
