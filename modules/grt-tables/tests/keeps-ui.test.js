// @vitest-environment jsdom
/** The window over a real engine: what is typed, imported, cut and exported stays what it was. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { sqliteBackend, boot, until, choose, dialogOpen } from './sqlite-backend.js';
import { readOds } from '../src/js/core/formats/ods.js';
import { decodeBlock } from '../src/js/core/package.js';
import { writeOdb } from '../src/js/odb.js';

const html = readFileSync('src/index.html', 'utf8');
const el = (id) => document.getElementById(id);
const quiet = (ms = 120) => new Promise((r) => { setTimeout(r, ms); });
let fake;
let said;
let answers;
const run = (command, payload = {}) => fake.invoke(command, payload);
const rows = async (sql) => fake.rows(sql);

beforeEach(async () => {
  sessionStorage.clear();
  fake = sqliteBackend();
  said = [];
  answers = [];
  const invoke = vi.fn(async (command, payload = {}, options = {}) => {
    if (command === 'plugin:dialog|message') { said.push(payload.message); return payload.buttons ? answers.shift() ?? 'Yes' : 'Ok'; }
    return fake.invoke(command, payload, options);
  });
  await boot({ ...fake, invoke, calls: fake.calls, events: fake.events }, html);
  await quiet();
});

const setup = async (sql, table) => { await run('run_schema', { sql }); choose('View', 'Refresh Tables'); await until(() => document.querySelector(`#table-list [data-table="${table}"]`)); document.querySelector(`#table-list [data-table="${table}"]`).click(); await quiet(); };
const tab = async (v) => { document.querySelector(`.tab[data-view="${v}"]`).click(); await quiet(200); };
const field = (n) => document.querySelector(`#form-fields [data-field="${n}"]`);
const toastText = () => [el('status-note')?.textContent, el('toast')?.textContent].join('|');

describe('a form saved after changing only the name', () => {
  const only = async (sql) => { await setup(sql, 't'); const before = await rows('SELECT * FROM t'); const kinds = await rows('SELECT * FROM t'); await tab('form'); field('name').value = 'changed'; el('btn-form-save').click(); await quiet(300); return { before, kinds, said }; };
  it('keeps a picture in a column the file calls LONGVARBINARY', async () => {
    await only("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, photo LONGVARBINARY); INSERT INTO t VALUES (1, 'a', X'89504E47')");
    expect(await rows('SELECT name, typeof(photo), hex(photo) FROM t')).toEqual([['changed', 'blob', '89504E47']]);
  });
  it('keeps an empty text as an empty text', async () => {
    await only("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, note TEXT); INSERT INTO t VALUES (1, 'a', '')");
    expect(await rows('SELECT name, note IS NULL FROM t')).toEqual([['changed', 0]]);
  });
  it('can be saved when a required text is empty', async () => {
    await only("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, note TEXT NOT NULL DEFAULT ''); INSERT INTO t VALUES (1, 'a', '')");
    expect([await rows('SELECT name FROM t'), said]).toEqual([[['changed']], []]);
  });
  it('keeps a yes or no not answered yet', async () => {
    await only("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, paid BOOLEAN); INSERT INTO t VALUES (1, 'a', NULL)");
    expect(await rows('SELECT name, paid FROM t')).toEqual([['changed', null]]);
  });
  it('leaves what another program changed in the other fields', async () => {
    await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, n INTEGER); INSERT INTO t VALUES (1, 'a', 1)", 't'); await tab('form');
    fake.exec('UPDATE t SET n = 99'); field('name').value = 'changed'; el('btn-form-save').click(); await quiet(300);
    expect(await rows('SELECT name, n FROM t')).toEqual([['changed', 99]]);
  });
  it('does not say Saved when the row is gone', async () => {
    await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO t VALUES (1, 'a'), (2, 'b')", 't'); await tab('form');
    fake.exec('DELETE FROM t WHERE id = 1'); field('name').value = 'typed'; el('btn-form-save').click(); await quiet(300);
    expect(toastText()).not.toContain('Saved');
  });
});
it('a row edited in the grid keeps the line breaks of a text left alone', async () => {
  await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, note TEXT); INSERT INTO t VALUES (1, 'a', 'Via Roma 1' || char(10) || 'Milano')", 't');
  document.querySelector('#data-grid tbody td').dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 2 })); await until(dialogOpen);
  document.querySelector('#panel-body [data-field="name"]').value = 'changed'; el('panel-confirm').click(); await quiet(300);
  expect(await rows('SELECT name, note FROM t')).toEqual([['changed', 'Via Roma 1\nMilano']]);
});
it('a delete refused in a form is said', async () => {
  const lost = []; const on = (e) => lost.push(String(e.reason ?? e)); process.on('unhandledRejection', on);
  await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE c (t INTEGER REFERENCES t(id)); INSERT INTO t VALUES (1, 'a'); INSERT INTO c VALUES (1)", 't'); await tab('form');
  el('btn-form-delete').click(); await quiet(400); process.off('unhandledRejection', on);
  expect(said.join(' | '), `unhandled: ${lost.join()}`).toMatch(/FOREIGN KEY/);
});
it('a report adds up every row, or says it did not', async () => {
  await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER); INSERT INTO t WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM k WHERE i < 50100) SELECT i, 1 FROM k", 't'); await tab('report');
  const f = document.querySelector('#report-setup [data-total="n"]'); f.value = 'sum'; el('report-setup').onchange(); await until(() => /Sum/.test(el('report-output').textContent), 20000);
  expect(document.querySelector('.report-grand').textContent.replace(/\s+/g, ' ')).toContain('50100');
}, 40000);
it('a table cut and pasted under another name leaves the rows pointing at it', async () => {
  await setup("CREATE TABLE regions (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE sales (id INTEGER PRIMARY KEY, region INTEGER REFERENCES regions(id) ON DELETE CASCADE); INSERT INTO regions VALUES (1, 'N'); INSERT INTO sales VALUES (1, 1), (2, 1)", 'regions');
  choose('Edit', 'Cut'); choose('Edit', 'Paste Special…'); await until(dialogOpen); document.querySelector('#panel-body [data-field="name"]').value = 'areas'; el('panel-confirm').click(); await quiet(500);
  expect([await rows('SELECT count(*) FROM areas'), await rows('SELECT count(*) FROM sales'), said]).toEqual([[[1]], [[2]], expect.anything()]);
});
it('a second form of the same table does not replace the first without asking', async () => {
  await setup('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, n INTEGER)', 't');
  for (const off of ['field_2', 'field_1']) { choose('Insert', 'Form…'); await until(dialogOpen); el('panel-confirm').click(); await quiet(250); document.querySelector(`#panel-body [data-field="${off}"]`).checked = false; el('panel-confirm').click(); await quiet(400); }
  expect([(await rows("SELECT name, body FROM _grt_objects WHERE kind='form'")).length, said]).not.toEqual([1, []]);
});
it('a decimal typed as in Italy goes in as a number, or is refused', async () => {
  await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, price REAL); INSERT INTO t VALUES (1, 'a', 2.5)", 't');
  el('btn-add-row').click(); await until(dialogOpen); document.querySelector('#panel-body [data-field="price"]').value = '1,75'; el('panel-confirm').click(); await quiet(300);
  expect([await rows('SELECT typeof(price) FROM t WHERE id = 2'), await rows('SELECT sum(price) FROM t')]).not.toEqual([[['text']], [[3.5]]]);
});
const csv = async (text, change = () => {}) => { fake.files.set('/x/c.csv', new TextEncoder().encode(text)); fake.dialog.open.push('/x/c.csv'); el('btn-import-csv').click(); await until(dialogOpen); change(el('panel-body')); el('panel-confirm').click(); await until(() => said.length > 0, 60000); await quiet(); };
it('a CSV with commas between columns and decimals in quotes', async () => {
  await csv('name,price\nPen,"1,75"\nInk,"12,50"\n', (p) => { p.querySelector('[data-field="type_1"]').value = 'REAL'; });
  expect(await rows('SELECT * FROM c')).toEqual([['Pen', 1.75], ['Ink', 12.5]]);
});
it('a CSV import goes in as one step, whatever its length', async () => {
  await csv(`a,b\n${Array.from({ length: 150 }, (_, i) => `n${i},${i}`).join('\n')}`);
  expect(await rows('SELECT count(*) FROM c')).toEqual([[150]]);
  expect(fake.calls.map((call) => call.command).filter((command) => /insert_row|run_schema|import_rows/.test(command))).toEqual(['import_rows']);
});
it('the statement of a table with a date that does not exist goes out as it is', async () => {
  await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, d DATE); INSERT INTO t VALUES (1, '2024-02-31'), (2, '0024-05-01'), (3, '2024-05-01')", 't');
  fake.dialog.save.push('/x/o.ods'); el('btn-export-csv').click(); await until(dialogOpen); document.querySelector('[data-field="format"]').value = 'ods'; el('panel-confirm').click(); await until(() => fake.files.has('/x/o.ods')); 
  const cells = readOds(decodeBlock(fake.files.get('/x/o.ods'))).document.sheets[0].cells; const { serialText } = await import('../src/js/spreadsheets.js');
  expect(['1,1', '2,1', '3,1'].map((k) => (typeof cells[k].v === 'number' ? serialText(cells[k].v, 'date') : cells[k].v))).toEqual(['2024-02-31', '0024-05-01', '2024-05-01']);
});
it('Delete takes away the row chosen, when row numbers are past what a window counts', async () => {
  await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO t VALUES (9007199254740992, 'other'), (9007199254740993, 'chosen')", 't');
  [...document.querySelectorAll('#data-grid tr[data-rowid], [data-rowid]')].find((r) => r.textContent.includes('chosen')).click(); await quiet(100);
  el('btn-delete-row').click(); await quiet(300);
  expect(await rows('SELECT v FROM t')).toEqual([['other']]);
});
it('a record saved after changing its name keeps every digit of its number', async () => {
  await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, n INTEGER); INSERT INTO t VALUES (1, 'a', 9007199254740993)", 't'); await tab('form');
  field('name').value = 'b'; el('btn-form-save').click(); await quiet(300);
  expect(await rows("SELECT name, n = 9007199254740993 FROM t")).toEqual([['b', 1]]);
});
it('a table without row numbers is shown in the form', async () => {
  await setup("CREATE TABLE t (code TEXT PRIMARY KEY, name TEXT) WITHOUT ROWID; INSERT INTO t VALUES ('k', 'shown')", 't'); await tab('form');
  expect([field('name')?.value, el('btn-form-save').disabled]).toEqual(['shown', true]);
});
it('a large negative number is exported as a number', async () => {
  await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER); INSERT INTO t VALUES (1, -9007199254740993)", 't');
  fake.dialog.save.push('/x/o.csv'); el('btn-export-csv').click(); await until(dialogOpen); document.querySelector('[data-field="format"]').value = 'csv'; el('panel-confirm').click(); await until(() => fake.files.has('/x/o.csv'));
  const f = fake.files.get('/x/o.csv'); expect(Buffer.from(f.buffer ?? f).toString()).toContain(',-9007199254740993');
});
it('a cut of the definition alone says which rows point at the table', async () => {
  await setup("CREATE TABLE regions (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE sales (id INTEGER PRIMARY KEY, region INTEGER REFERENCES regions(id) ON DELETE CASCADE); INSERT INTO regions VALUES (1, 'N'); INSERT INTO sales VALUES (1, 1)", 'regions');
  answers.push('No'); choose('Edit', 'Cut'); choose('Edit', 'Paste Special…'); await until(dialogOpen);
  document.querySelector('#panel-body [data-field="name"]').value = 'areas'; const how = [...document.querySelectorAll('#panel-body [data-field^="how_"]')]; how.forEach((h) => { h.checked = false; }); how.find((h) => /struct|def/.test(h.dataset.field)).checked = true;
  el('panel-confirm').click(); await quiet(500); expect(said.join(' ')).toContain('sales');
});
it('a base file keeps the default of a column, and large numbers', async () => {
  await run('run_schema', { sql: "CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT DEFAULT 'new', n INTEGER); INSERT INTO t VALUES (1, 'a', 9007199254740993)" });
  const schema = await run('table_schema', { table: 't' }); const all = await run('all_rows', { table: 't' }); 
  const model = { name: 't', columns: schema.columns.map((c) => ({ name: c.name, declared: c.type, default: c.default })), primaryKey: ['id'], foreignKeys: [], indexes: [], rows: (all.rows ?? all).map((r) => r.map((v) => (v?.number && !Number.isSafeInteger(Number(v.number)) ? v.number : v?.number ? Number(v.number) : v))) };
  const entry = writeOdb({ tables: [model], queries: [], views: [] }, {}).find((e) => e.name === 'database/script'); const script = typeof entry.data === 'string' ? entry.data : Buffer.from(Object.values(entry.data ?? entry.bytes ?? [])).toString() || JSON.stringify(entry);
  expect(script).toContain("DEFAULT 'new'"); expect(script).toContain('9007199254740993');
});
it('a CSV import shows the first values as it will store them, and again when the type changes', async () => {
  let seen = [];
  await csv('name,price\nPen,"1,75"\nInk,"12,50"\n', (p) => {
    const type = p.querySelector('[data-field="type_1"]');
    for (const value of ['REAL', 'TEXT']) { type.value = value; type.dispatchEvent(new window.Event('change', { bubbles: true })); seen.push(p.querySelector('[data-read="1"]').textContent); }
    type.value = 'REAL';
  });
  expect(seen).toEqual(['1.75; 12.5', '1,75; 12,50']);
});
it('a second report of the same name is asked about first', async () => {
  await setup('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)', 't');
  const make = async () => { choose('Insert', 'Report…'); await until(dialogOpen); el('panel-confirm').click(); await quiet(250); el('panel-confirm').click(); await quiet(400); };
  await make();
  expect(said).toEqual([]);
  answers.push('No');
  await make();
  expect(said.join()).toContain('already');
});
it('a Base file says which triggers, checks and defaults stay in GRT', async () => {
  await setup("CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER CHECK (n > 0), at TEXT DEFAULT CURRENT_TIMESTAMP, v TEXT DEFAULT 'CHECK (x)'); CREATE TABLE u (v TEXT DEFAULT 'CHECK (x)'); CREATE TRIGGER g AFTER INSERT ON t BEGIN DELETE FROM u; END;", 't');
  fake.dialog.save.push('/x/o.odb');
  choose('File', 'Save As…');
  await until(dialogOpen);
  document.querySelector('[data-field="as"][value="odb"]').checked = true;
  el('panel-confirm').click();
  await until(() => fake.files.has('/x/o.odb'));
  await quiet();
  expect(toastText()).toContain('Only in GRT: 1 trigger(s), the checks of 1 table(s) and 1 default(s) worked out by SQLite.');
});
