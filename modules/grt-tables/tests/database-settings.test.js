// @vitest-environment jsdom

/** Edit › Database › Properties and Advanced Settings, Tools › Table Filter, and how a .odb keeps them. */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sqliteBackend, boot, until, choose, dialogOpen } from './sqlite-backend.js';
import { likeMatch, hiddenBy, filterOf, missingRequired, settingsFromOdb, settingsToOdb, cleanSettings } from '../src/js/dbsettings.js';
import { readOdb, writeOdb } from '../src/js/odb.js';
import { decodeBlock } from '../src/js/core/package.js';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'src', 'index.html'), 'utf8');
const el = (id) => document.getElementById(id);

/** A package as readOdb takes it, from the entries writeOdb gives. */
function packageOf(entries) {
  const files = new Map(entries.map((e) => [e.name, e.data]));
  return {
    names: [...files.keys()],
    text: (name) => (typeof files.get(name) === 'string' ? files.get(name) : files.has(name) ? new TextDecoder().decode(files.get(name)) : null),
    bytes: (name) => (files.has(name) ? (typeof files.get(name) === 'string' ? new TextEncoder().encode(files.get(name)) : files.get(name)) : null),
  };
}
const contentOf = (entries) => entries.find((e) => e.name === 'content.xml').data;
const table = (name) => ({ name, columns: [{ name: 'id', declared: 'INTEGER' }], primaryKey: ['id'], foreignKeys: [], indexes: [], rows: [] });

describe('Base\'s table filter', () => {
  it('matches as LIKE does, % for any run and _ for one character', () => {
    expect(likeMatch('PUBLIC.%', 'PUBLIC.Orders')).toBe(true);
    expect(likeMatch('Ord_rs', 'Orders')).toBe(true);
    expect(likeMatch('Ord%s', 'Ordersx')).toBe(false);
    expect(likeMatch('%a%b%c', 'xxaxxbxxc')).toBe(true);
  });

  it('stays quick on a hostile pattern', () => {
    const started = Date.now();
    expect(hiddenBy([`${'%'.repeat(100)}b`, ...Array(5000).fill('%x%y%z%')], ['a'.repeat(5000)])).toEqual(['a'.repeat(5000)]);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('reads the names Base writes, with the schema or without, and writes back the tables still shown', () => {
    const names = ['People', 'Orders', 'Items'];
    expect(hiddenBy(['%'], names)).toEqual([]);
    expect(hiddenBy(['PUBLIC.People', 'Orders'], names)).toEqual(['Items']);
    expect(hiddenBy(['PUBLIC.Ord%'], names)).toEqual(['People', 'Items']);
    expect(filterOf(['Items'], names)).toEqual(['PUBLIC.People', 'PUBLIC.Orders']);
    expect(filterOf([], names)).toEqual(['%']);
  });
});

describe('the data source of a .odb', () => {
  it('keeps what Base wrote, the settings GRT does not use among them, through a round trip', () => {
    const source = {
      attributes: { 'is-table-name-length-limited': 'false', 'append-table-alias-name': 'true', 'max-row-count': '50', 'enable-sql92-check': 'true' },
      filter: ['PUBLIC.People'],
      settings: [
        { name: 'Type', type: 'string', list: false, values: ['simple'] },
        { name: 'FormsCheckRequiredFields', type: 'boolean', list: false, values: ['false'] },
        { name: 'GenerateASBeforeCorrelationName', type: 'boolean', list: false, values: ['true'] },
      ],
    };
    const settings = settingsFromOdb(source, ['People', 'Orders']);
    expect(settings).toMatchObject({ checkRequired: false, appendAlias: true, asBeforeAlias: true, crlf: false, hiddenTables: ['Orders'] });
    const back = settingsToOdb(cleanSettings(JSON.parse(JSON.stringify(settings))), ['People', 'Orders']);
    expect(back.attributes).toMatchObject({ 'append-table-alias-name': 'true', 'max-row-count': '50', 'enable-sql92-check': 'true' });
    expect(back.filter).toEqual(['PUBLIC.People']);
    expect(back.settings).toEqual(expect.arrayContaining([
      { name: 'Type', type: 'string', list: false, values: ['simple'] },
      { name: 'FormsCheckRequiredFields', type: 'boolean', list: false, values: ['false'] },
      { name: 'GenerateASBeforeCorrelationName', type: 'boolean', list: false, values: ['true'] },
    ]));
  });

  it('is written where Base writes it, the filter before the settings, and read back the same', () => {
    const dataSource = settingsToOdb({ ...cleanSettings(null), hiddenTables: ['Orders'], others: [{ name: 'Type', type: 'string', list: false, values: ['simple'] }] }, ['People', 'Orders']);
    const entries = writeOdb({ tables: [table('People'), table('Orders')], queries: [] }, { dataSource });
    const xml = contentOf(entries);
    expect(xml).toContain('<db:application-connection-settings db:is-table-name-length-limited="false" db:append-table-alias-name="false" db:max-row-count="100"><db:table-filter><db:table-include-filter><db:table-filter-pattern>PUBLIC.People</db:table-filter-pattern></db:table-include-filter></db:table-filter><db:data-source-settings>');
    expect(xml).toContain('<db:data-source-setting db:data-source-setting-is-list="false" db:data-source-setting-name="Type" db:data-source-setting-type="string"><db:data-source-setting-value>simple</db:data-source-setting-value></db:data-source-setting>');
    const read = readOdb(packageOf(entries));
    expect(read.dataSource.filter).toEqual(['PUBLIC.People']);
    expect(settingsFromOdb(read.dataSource, ['People', 'Orders'])).toMatchObject({ hiddenTables: ['Orders'], checkRequired: true });
  });

  it('CANARY: a file written with nothing chosen shows every table, as before', () => {
    const xml = contentOf(writeOdb({ tables: [table('People')], queries: [] }));
    expect(xml).toContain('<db:application-connection-settings db:is-table-name-length-limited="false" db:append-table-alias-name="false" db:max-row-count="100"><db:table-filter><db:table-include-filter><db:table-filter-pattern>%</db:table-filter-pattern></db:table-include-filter></db:table-filter></db:application-connection-settings>');
  });

  it('reads only the attributes Base defines, and escapes what it writes', () => {
    const entries = writeOdb({ tables: [table('A')], queries: [] }, { dataSource: { attributes: { 'onload': 'x' }, filter: ['PUBLIC.<A>'], settings: [{ name: 'N"', type: 'evil', list: false, values: ['<&>'] }] } });
    const xml = contentOf(entries);
    expect(xml).not.toContain('onload');
    expect(xml).toContain('PUBLIC.&lt;A&gt;');
    expect(xml).toContain('db:data-source-setting-name="N&quot;" db:data-source-setting-type="string"><db:data-source-setting-value>&lt;&amp;&gt;</db:data-source-setting-value>');
    expect(readOdb(packageOf(entries)).dataSource.settings).toEqual([{ name: 'N"', type: 'string', list: false, values: ['<&>'] }]);
  });
});

describe('a required field left empty', () => {
  it('is named, unless it has a default or is the counter key', () => {
    const columns = [
      { name: 'id', type: 'INTEGER', primaryKey: true, notNull: false },
      { name: 'name', type: 'TEXT', notNull: true, default: null },
      { name: 'kind', type: 'TEXT', notNull: true, default: "'a'" },
      { name: 'note', type: 'TEXT', notNull: false },
    ];
    expect(missingRequired(columns, { name: null, note: null })).toEqual(['name']);
    expect(missingRequired(columns, { name: 'x' })).toEqual([]);
  });
});

describe('in the program', () => {
  let backend;
  beforeEach(async () => {
    sessionStorage.clear();
    backend = sqliteBackend();
    await boot(backend, html);
    backend.exec('CREATE TABLE "People" ("id" INTEGER PRIMARY KEY, "name" TEXT NOT NULL, "note" TEXT); CREATE TABLE "Orders" ("id" INTEGER PRIMARY KEY); CREATE TABLE "Items" ("x");');
    choose('View', 'Refresh Tables');
    await until(() => document.querySelectorAll('#table-list [data-table]').length === 3);
  });
  const listed = () => [...document.querySelectorAll('#table-list [data-table]')].map((b) => b.dataset.table);

  it('Table Filter hides the unticked tables from the list, and keeps the choice inside the database', async () => {
    choose('Tools', 'Table Filter…');
    await until(dialogOpen);
    document.querySelector('[data-field="show:Orders"]').checked = false;
    el('panel-confirm').click();
    await until(() => listed().length === 2);
    expect(listed()).toEqual(['Items', 'People']);
    expect(el('table-list').textContent).toContain('1 hidden by Tools › Table Filter');
    expect(JSON.parse(backend.rows("SELECT body FROM _grt_objects WHERE kind = 'setting' AND name = 'database'")[0][0]).hiddenTables).toEqual(['Orders']);
    expect(backend.rows('SELECT COUNT(*) FROM "Orders"')).toEqual([[0]]);
  });

  it('Table Filter will not hide every table', async () => {
    choose('Tools', 'Table Filter…');
    await until(dialogOpen);
    for (const box of document.querySelectorAll('[data-field^="show:"]')) box.checked = false;
    el('panel-confirm').click();
    await until(() => backend.calls.some((c) => c.command === 'plugin:dialog|message'));
    expect(listed()).toHaveLength(3);
  });

  it('Advanced Settings turns off the form\'s own check for required fields', async () => {
    document.querySelector('#table-list [data-table="People"]').click();
    choose('View', 'Form');
    await until(() => document.querySelector('#form-fields [data-field="name"]'));
    el('btn-form-new').click();
    await until(() => el('form-position').textContent.startsWith('New record'));
    el('btn-form-save').click();
    await until(() => backend.calls.some((c) => c.command === 'plugin:dialog|message'));
    expect(backend.calls.find((c) => c.command === 'plugin:dialog|message').payload.message).toBe('Fill in name first: the table needs it.');
    expect(backend.calls.some((c) => c.command === 'insert_row')).toBe(false);
    choose('Edit', 'Database', 'Advanced Settings…');
    await until(dialogOpen);
    document.querySelector('[data-field="checkRequired"]').checked = false;
    el('panel-confirm').click();
    await until(() => !dialogOpen());
    await until(() => JSON.parse(backend.rows("SELECT body FROM _grt_objects WHERE kind = 'setting'")[0]?.[0] ?? '{}').checkRequired === false);
    el('btn-form-save').click();
    // The database refuses it now, in its own words.
    await until(() => backend.calls.some((c) => c.command === 'insert_row'));
  });

  it('Properties says what the database is', async () => {
    choose('Edit', 'Database', 'Properties…');
    await until(dialogOpen);
    const text = el('panel-body').textContent;
    expect(text).toContain('SQLite, one local file');
    expect(text).toContain('None: this database is in memory only');
    expect(text).toContain('No damage found');
    expect(text).toMatch(/Tables\s*3/);
  });

  it('a .odb saved and opened again keeps the filter and the settings', async () => {
    choose('Tools', 'Table Filter…');
    await until(dialogOpen);
    document.querySelector('[data-field="show:Items"]').checked = false;
    el('panel-confirm').click();
    await until(() => listed().length === 2);
    choose('Edit', 'Database', 'Advanced Settings…');
    await until(dialogOpen);
    document.querySelector('[data-field="appendAlias"]').checked = true;
    el('panel-confirm').click();
    await until(() => !dialogOpen());
    await until(() => backend.rows("SELECT body FROM _grt_objects WHERE kind = 'setting'")[0]?.[0].includes('"appendAlias":true'));
    backend.dialog.save.push('/home/me/kept.odb');
    choose('File', 'Save As…');
    await until(dialogOpen);
    document.querySelector('[data-field="as"][value="odb"]').checked = true;
    el('panel-confirm').click();
    await until(() => backend.files.has('/home/me/kept.odb'));
    const xml = new TextDecoder().decode(decodeBlock(backend.files.get('/home/me/kept.odb')).bytes('content.xml'));
    expect(xml).toContain('db:append-table-alias-name="true"');
    expect(xml).toContain('<db:table-include-filter><db:table-filter-pattern>PUBLIC.Orders</db:table-filter-pattern><db:table-filter-pattern>PUBLIC.People</db:table-filter-pattern></db:table-include-filter>');

    backend.dialog.open.push('/home/me/kept.odb');
    backend.dialog.save.push('/home/me/back.sqlite');
    choose('File', 'Open…');
    await until(() => backend.databases.has('/home/me/back.sqlite'));
    await until(() => listed().length === 2);
    expect(listed()).toEqual(['Orders', 'People']);
    expect(JSON.parse(backend.rows("SELECT body FROM _grt_objects WHERE kind = 'setting'")[0][0])).toMatchObject({ appendAlias: true, hiddenTables: ['Items'] });
  });
});
