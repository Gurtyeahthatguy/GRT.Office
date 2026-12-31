// @vitest-environment jsdom

/** File › Save As and Save All: the same database in another file, rebuilt on a real SQLite. */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sqliteBackend, boot, until, choose, dialogOpen } from './sqlite-backend.js';
import { dumpSql, exactLiteral } from '../src/js/dump.js';
import { decodeBlock } from '../src/js/core/package.js';
import { readOdb } from '../src/js/odb.js';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'src', 'index.html'), 'utf8');
const el = (id) => document.getElementById(id);

const SCHEMA = `
  CREATE TABLE "regions" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL);
  CREATE TABLE "people" ("id" INTEGER PRIMARY KEY, "code" TEXT, "photo" BLOB, "score" REAL, "region" INTEGER REFERENCES "regions" ("id") ON DELETE CASCADE);
  CREATE TABLE "log" ("what" TEXT);
  CREATE INDEX "by_code" ON "people" ("code");
  CREATE VIEW "northern" AS SELECT "code" FROM "people" WHERE "region" = 1;
  CREATE TRIGGER "noted" AFTER INSERT ON "people" BEGIN INSERT INTO "log" VALUES ('added'); END;
  INSERT INTO "regions" ("name") VALUES ('North'), ('South');
  DELETE FROM "regions" WHERE "id" = 2;
  INSERT INTO "people" VALUES (1, '007', X'00ff10', 2.5, 1), (2, 'it''s', NULL, NULL, NULL);
  CREATE TABLE "_grt_objects" (kind TEXT NOT NULL, name TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (kind, name));
  INSERT INTO "_grt_objects" VALUES ('query', 'all people', '{"sql":"SELECT * FROM people"}');
`;

let backend;
beforeEach(async () => {
  sessionStorage.clear();
  backend = sqliteBackend();
  await boot(backend, html);
  backend.exec(SCHEMA);
  choose('View', 'Refresh Tables');
  await until(() => document.querySelector('#table-list [data-table="people"]'));
});

async function saveAsFile(path, as = 'sqlite') {
  backend.dialog.save.push(path);
  choose('File', 'Save As…');
  await until(dialogOpen);
  document.querySelector(`[data-field="as"][value="${as}"]`).checked = true;
  el('panel-confirm').click();
}

describe('File › Save As a GRT database', () => {
  it('rebuilds the same rows, counters, index, view and trigger, and the window works in the new file', async () => {
    const before = backend.db;
    await saveAsFile('/home/me/copy');
    await until(() => backend.databases.has('/home/me/copy.sqlite'));
    const copy = backend.databases.get('/home/me/copy.sqlite');
    expect(copy).not.toBe(before);
    const all = (sql) => copy.prepare(sql).all().map((r) => ({ ...r }));
    expect(all('SELECT id, code, typeof(code) AS t, hex(photo) AS photo, score, region FROM people ORDER BY id')).toEqual([
      { id: 1, code: '007', t: 'text', photo: '00FF10', score: 2.5, region: 1 },
      { id: 2, code: "it's", t: 'text', photo: '', score: null, region: null },
    ]);
    expect(all('SELECT seq FROM sqlite_sequence WHERE name = \'regions\'')).toEqual([{ seq: 2 }]);
    // The trigger ran for the two rows when they were first added, and not again for the copy.
    expect(all('SELECT * FROM log')).toEqual([{ what: 'added' }, { what: 'added' }]);
    expect(all("SELECT type, name FROM sqlite_master WHERE type IN ('index', 'view', 'trigger') AND name NOT LIKE 'sqlite%' ORDER BY name")).toEqual([
      { type: 'index', name: 'by_code' }, { type: 'view', name: 'northern' }, { type: 'trigger', name: 'noted' },
    ]);
    expect(all('SELECT name FROM _grt_objects')).toEqual([{ name: 'all people' }]);
    expect(all('PRAGMA foreign_key_list(people)')[0]).toMatchObject({ table: 'regions', on_delete: 'CASCADE' });
    expect(el('db-path').textContent).toBe('/home/me/copy.sqlite');
    expect(backend.db).toBe(copy);
  });

  it('leaves the file chosen as it was until the new one is made', async () => {
    backend.files.set('/home/me/old.sqlite', new Uint8Array([1, 2, 3]));
    await saveAsFile('/home/me/old.sqlite');
    await until(() => backend.databases.has('/home/me/old.sqlite'));
    expect(backend.calls.some((c) => c.command === 'write_file_atomic')).toBe(false);
  });

  it('CANARY: the rebuilt database is not the one it came from', () => {
    expect(backend.databases.size).toBe(0);
  });

  it('writes a Base copy when .odb is chosen, and stays in the database it had', async () => {
    const before = backend.db;
    await saveAsFile('/home/me/copy.odb', 'odb');
    await until(() => backend.files.has('/home/me/copy.odb'));
    const database = readOdb(decodeBlock(backend.files.get('/home/me/copy.odb')));
    expect(database.tables.map((t) => t.name).sort()).toEqual(['log', 'people', 'regions']);
    expect(backend.db).toBe(before);
  });
});

describe('File › Save All', () => {
  it('offers a file to a database only in memory', async () => {
    backend.dialog.save.push('/home/me/kept.sqlite');
    choose('File', 'Save All');
    await until(() => backend.databases.has('/home/me/kept.sqlite'));
    expect(backend.calls.find((c) => c.command === 'plugin:dialog|message').payload.message).toMatch(/in memory only/);
  });

  it('goes on to the other tabs, each taking its turn', async () => {
    backend = sqliteBackend({ tabs: ['main', 'tab-2', 'tab-3'] });
    await boot(backend, html);
    backend.exec('CREATE TABLE "t" ("x");');
    choose('View', 'Refresh Tables');
    await until(() => document.querySelector('#table-list [data-table="t"]'));
    backend.dialog.answer = 'No';
    choose('File', 'Save All');
    await until(() => backend.events.length === 1);
    expect(backend.calls.find((c) => c.command === 'plugin:dialog|message').payload.message).toMatch(/in memory only/);
    expect(backend.events).toEqual([{ name: 'grt://tables/save-all', payload: { labels: ['tab-2', 'tab-3'] } }]);
  });

  it('answers a Save All passed on by another tab when it is this tab\'s turn', async () => {
    const listener = backend.listeners.find((l) => l.name === 'grt://tables/save-all');
    backend.dialog.save.push('/home/me/turn.sqlite');
    await listener.handler({ payload: { labels: ['main', 'tab-2'] } });
    await until(() => backend.databases.has('/home/me/turn.sqlite'));
    expect(backend.calls.some((c) => c.command === 'tab_show' && c.payload.label === 'main')).toBe(true);
    expect(backend.events).toEqual([{ name: 'grt://tables/save-all', payload: { labels: ['tab-2'] } }]);
    const before = backend.calls.length;
    await listener.handler({ payload: { labels: ['tab-2'] } });
    expect(backend.calls.length).toBe(before);
  });
});

describe('the SQL a database is rebuilt from', () => {
  it('keeps text as text and leaves out virtual tables with their shadow tables', () => {
    expect(exactLiteral('007')).toBe("'007'");
    expect(exactLiteral(new Uint8Array([0, 255]))).toBe("X'00ff'");
    const objects = [
      { type: 'table', name: 'notes', tbl_name: 'notes', sql: 'CREATE VIRTUAL TABLE notes USING fts5(body)' },
      { type: 'table', name: 'notes_data', tbl_name: 'notes_data', sql: 'CREATE TABLE notes_data(id INTEGER PRIMARY KEY, block BLOB)' },
      { type: 'table', name: 'notes_extra', tbl_name: 'notes_extra', sql: 'CREATE TABLE notes_extra(x)' },
      { type: 'trigger', name: 't', tbl_name: 'notes_extra', sql: 'CREATE TRIGGER t AFTER INSERT ON notes_extra BEGIN SELECT 1; END' },
    ];
    const { schema, data, skipped } = dumpSql(objects, new Map([['notes_extra', { columns: ['x'], rows: [['a']] }]]));
    expect(skipped).toEqual(['notes']);
    expect(schema).toBe('CREATE TABLE notes_extra(x);');
    expect(data.split('\n')).toEqual([`INSERT INTO "notes_extra" ("x") VALUES ('a');`, 'CREATE TRIGGER t AFTER INSERT ON notes_extra BEGIN SELECT 1; END;']);
  });
});
