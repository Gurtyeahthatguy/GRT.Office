// @vitest-environment jsdom

/** Tools › Relationships: a table made again with a foreign key more or less, everything around it kept, on a real SQLite. */

import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { keysOf, childrenOf, withForeignKey, withoutForeignKey, rebuildSql, orphansSql, renamedDefinition } from '../src/js/relations.js';
import { sqliteBackend, boot, until, choose, dialogOpen } from './sqlite-backend.js';
import { writeOdb, readOdb, sqliteImport } from '../src/js/odb.js';
import { tableModel } from '../src/js/base.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'src', 'index.html'), 'utf8');
const el = (id) => document.getElementById(id);

const SCHEMA = `
  PRAGMA foreign_keys = ON;
  CREATE TABLE "Customers" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT);
  CREATE TABLE "Orders" ("id" INTEGER PRIMARY KEY, "customer" INTEGER, "total" REAL, "parent" INTEGER REFERENCES "Orders" ("id"));
  CREATE TABLE "Lines" ("id" INTEGER PRIMARY KEY, "order" INTEGER REFERENCES "Orders" ("id") ON DELETE CASCADE, "qty" INTEGER);
  CREATE TABLE "Notes" ("id" INTEGER PRIMARY KEY, "line" INTEGER REFERENCES "Lines" ("id") ON DELETE SET NULL, "text" TEXT);
  CREATE TABLE "log" ("what" TEXT);
  CREATE INDEX "by_total" ON "Orders" ("total");
  CREATE TRIGGER "line_gone" AFTER DELETE ON "Lines" BEGIN INSERT INTO "log" VALUES ('line gone'); END;
  CREATE TRIGGER "order_made" AFTER INSERT ON "Orders" BEGIN INSERT INTO "log" VALUES ('order made'); END;
  CREATE VIEW "spend" AS SELECT "Customers"."name", SUM("Orders"."total") AS "total" FROM "Customers" JOIN "Orders" ON "Orders"."customer" = "Customers"."id" GROUP BY "Customers"."name";
  INSERT INTO "Customers" ("name") VALUES ('Ann'), ('Bruno'), ('gone');
  DELETE FROM "Customers" WHERE "name" = 'gone';
  INSERT INTO "Orders" VALUES (1, 1, 10, NULL), (2, 1, 30, 1), (3, 2, 5, 2);
  INSERT INTO "Lines" VALUES (1, 1, 2), (2, 2, 1), (3, 3, 7);
  INSERT INTO "Notes" VALUES (1, 1, 'fragile'), (2, 3, 'gift');
  DELETE FROM "log";
`;

const all = (db, sql) => db.prepare(sql).all().map((r) => ({ ...r }));
const keysIn = (db) => keysOf(new Map(all(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map(({ name }) => [name, db.prepare(`PRAGMA foreign_key_list("${name}")`).all().map((r) => [r.id, r.seq, r.table, r.from, r.to, r.on_update, r.on_delete, r.match])])));

/** The plan the program makes, from the database itself. */
function planFor(db, table, create) {
  const master = all(db, 'SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid');
  const columns = (name) => all(db, `PRAGMA table_info("${name}")`).map((c) => c.name);
  const children = childrenOf(table, keysIn(db));
  return {
    table, create, columns: columns(table), rowid: true,
    sequence: db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table)?.seq ?? null,
    indexes: master.filter((o) => o.type === 'index' && o.tbl_name === table && o.sql).map((o) => o.sql),
    triggers: master.filter((o) => o.type === 'trigger').map((o) => ({ name: o.name, sql: o.sql })),
    views: master.filter((o) => o.type === 'view').map((o) => ({ name: o.name, sql: o.sql })),
    children: children.map((name) => ({ name, columns: columns(name), rowid: true })),
  };
}
const definition = (db, name) => db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(name).sql;
const step = (db, sql) => {
  db.exec('SAVEPOINT step;');
  try {
    db.exec(sql);
    db.exec('RELEASE step;');
  } catch (error) {
    db.exec('ROLLBACK TO step; RELEASE step;');
    throw error;
  }
};

let db;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
});

describe('the tables pointing at a table', () => {
  it('are found however far, parents first, and a ring is refused', () => {
    expect(childrenOf('Orders', keysIn(db))).toEqual(['Lines', 'Notes']);
    expect(childrenOf('Customers', keysIn(db))).toEqual([]);
    const ring = [{ child: 'A', table: 'B' }, { child: 'B', table: 'A' }];
    expect(childrenOf('A', ring)).toBe(null);
    expect(childrenOf('C', [{ child: 'C', table: 'C' }])).toEqual([]);
  });

  it('come grouped, a key of two columns as one', () => {
    db.exec('CREATE TABLE "P" ("a", "b", PRIMARY KEY ("a", "b")); CREATE TABLE "K" ("x", "y", FOREIGN KEY ("x", "y") REFERENCES "P" ("a", "b") ON UPDATE CASCADE);');
    expect(keysIn(db).find((k) => k.child === 'K')).toEqual({ child: 'K', table: 'P', columns: ['x', 'y'], toColumns: ['a', 'b'], onUpdate: 'CASCADE', onDelete: 'NO ACTION' });
  });
});

describe('a table made again with a new relationship', () => {
  it('keeps its rows, its index, its counter, the rows pointing at it, the view, and fires no trigger', () => {
    const before = all(db, 'SELECT * FROM "Notes" ORDER BY id');
    const create = withForeignKey(definition(db, 'Orders'), { columns: ['customer'], table: 'Customers', toColumns: ['id'], onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    step(db, rebuildSql(planFor(db, 'Orders', create)));
    expect(all(db, 'SELECT * FROM "Orders" ORDER BY id')).toEqual([{ id: 1, customer: 1, total: 10, parent: null }, { id: 2, customer: 1, total: 30, parent: 1 }, { id: 3, customer: 2, total: 5, parent: 2 }]);
    expect(all(db, 'SELECT * FROM "Lines" ORDER BY id')).toEqual([{ id: 1, order: 1, qty: 2 }, { id: 2, order: 2, qty: 1 }, { id: 3, order: 3, qty: 7 }]);
    expect(all(db, 'SELECT * FROM "Notes" ORDER BY id')).toEqual(before);
    expect(all(db, 'SELECT * FROM "log"')).toEqual([]);
    expect(all(db, 'SELECT * FROM "spend" ORDER BY name')).toEqual([{ name: 'Ann', total: 40 }, { name: 'Bruno', total: 5 }]);
    expect(all(db, "SELECT name FROM sqlite_master WHERE type IN ('index', 'trigger', 'view') ORDER BY name").map((r) => r.name)).toEqual(['by_total', 'line_gone', 'order_made', 'spend']);
    expect(all(db, "SELECT name FROM sqlite_master WHERE name LIKE '_grt%'")).toEqual([]);
    expect(all(db, 'PRAGMA foreign_key_list("Orders")').map((k) => [k.table, k.from, k.on_delete])).toEqual(expect.arrayContaining([['Customers', 'customer', 'CASCADE'], ['Orders', 'parent', 'NO ACTION']]));
    expect(all(db, 'PRAGMA foreign_key_check')).toEqual([]);

    // The relationship works: a customer that is not there is refused, and one deleted takes its orders and their lines.
    expect(() => db.exec('INSERT INTO "Orders" VALUES (9, 99, 1, NULL)')).toThrow(/FOREIGN KEY/);
    db.exec('DELETE FROM "Customers" WHERE "id" = 2');
    expect(all(db, 'SELECT id FROM "Orders"').map((r) => r.id)).toEqual([1, 2]);
    expect(all(db, 'SELECT id FROM "Lines"').map((r) => r.id)).toEqual([1, 2]);
    expect(all(db, 'SELECT line FROM "Notes" ORDER BY id').map((r) => r.line)).toEqual([1, null]);
  });

  it('keeps the counter of a table with AUTOINCREMENT past the rows that were deleted', () => {
    db.exec('CREATE TABLE "Regions" ("id" INTEGER PRIMARY KEY, "name" TEXT UNIQUE); INSERT INTO "Regions" VALUES (1, \'North\');');
    db.exec('ALTER TABLE "Customers" ADD COLUMN "region" INTEGER');
    const create = withForeignKey(definition(db, 'Customers'), { columns: ['region'], table: 'Regions', toColumns: ['id'] });
    step(db, rebuildSql(planFor(db, 'Customers', create)));
    db.exec('INSERT INTO "Customers" ("name") VALUES (\'Carla\')');
    expect(all(db, 'SELECT id FROM "Customers" WHERE name = \'Carla\'')).toEqual([{ id: 4 }]);
  });

  it('is refused whole when a row points at nothing, and the orphans are counted first', () => {
    db.exec('INSERT INTO "Orders" VALUES (4, 42, 1, NULL)');
    const key = { child: 'Orders', columns: ['customer'], table: 'Customers', toColumns: ['id'] };
    expect(db.prepare(orphansSql(key)).get()['COUNT(*)']).toBe(1);
    const create = withForeignKey(definition(db, 'Orders'), key);
    expect(() => step(db, rebuildSql(planFor(db, 'Orders', create)))).toThrow(/FOREIGN KEY/);
    expect(all(db, 'SELECT COUNT(*) AS n FROM "Lines"')).toEqual([{ n: 3 }]);
    expect(definition(db, 'Orders')).not.toContain('Customers');
  });
});

describe('a relationship taken away', () => {
  it('written on the column, the rest of the column kept', () => {
    const create = withoutForeignKey(definition(db, 'Lines'), { columns: ['order'], table: 'Orders' });
    expect(create).toBe('CREATE TABLE "Lines" ("id" INTEGER PRIMARY KEY, "order" INTEGER, "qty" INTEGER)');
    step(db, rebuildSql(planFor(db, 'Lines', create)));
    expect(all(db, 'PRAGMA foreign_key_list("Lines")')).toEqual([]);
    expect(all(db, 'SELECT * FROM "Notes" ORDER BY id').map((r) => r.line)).toEqual([1, 3]);
    db.exec('DELETE FROM "Orders" WHERE "id" = 3');
    expect(all(db, 'SELECT COUNT(*) AS n FROM "Lines"')).toEqual([{ n: 3 }]);
  });

  it('pointing at its own table, the new table pointing at itself until it takes the name', () => {
    expect(renamedDefinition(definition(db, 'Orders'), 'Orders', '_grt_rebuild')).toContain('REFERENCES "_grt_rebuild" ("id")');
    const create = withoutForeignKey(definition(db, 'Orders'), { columns: ['parent'], table: 'Orders' });
    step(db, rebuildSql(planFor(db, 'Orders', create)));
    expect(all(db, 'PRAGMA foreign_key_list("Orders")')).toEqual([]);
    expect(all(db, 'SELECT COUNT(*) AS n FROM "Lines"')).toEqual([{ n: 3 }]);
  });

  it('written as a table constraint with a name', () => {
    db.exec('CREATE TABLE "K" ("x", CONSTRAINT "to_orders" FOREIGN KEY ("x") REFERENCES "Orders" ("id"), CHECK ("x" > 0))');
    expect(withoutForeignKey(definition(db, 'K'), { columns: ['x'], table: 'orders' })).toBe('CREATE TABLE "K" ("x", CHECK ("x" > 0))');
    expect(() => withoutForeignKey(definition(db, 'K'), { columns: ['x'], table: 'Lines' })).toThrow(/not in the table definition/);
  });
});

describe('relationships in a .odb', () => {
  it('keep ON UPDATE and keys of several columns both ways', () => {
    const parent = tableModel({ name: 'P', columns: [{ name: 'a', type: 'INTEGER', primaryKey: true }, { name: 'b', type: 'INTEGER', primaryKey: true }] }, { rows: [] });
    const child = tableModel({ name: 'K', columns: [{ name: 'x', type: 'INTEGER' }, { name: 'y', type: 'INTEGER' }], keys: [{ table: 'P', columns: ['x', 'y'], toColumns: ['a', 'b'], onUpdate: 'CASCADE', onDelete: 'SET NULL' }] }, { rows: [] });
    expect(child.foreignKeys).toEqual([{ columns: ['x', 'y'], table: 'P', toColumns: ['a', 'b'], onUpdate: 'CASCADE', onDelete: 'SET NULL' }]);
    const entries = writeOdb({ tables: [parent, child], queries: [] });
    const script = entries.find((e) => e.name === 'database/script').data;
    expect(script).toContain('FOREIGN KEY("x","y") REFERENCES "P"("a","b") ON DELETE SET NULL ON UPDATE CASCADE');
    const files = new Map(entries.map((e) => [e.name, e.data]));
    const read = readOdb({ names: [...files.keys()], text: (n) => files.get(n) ?? null, bytes: (n) => (files.has(n) ? new TextEncoder().encode(files.get(n)) : null) });
    const key = read.tables.find((t) => t.name === 'K').foreignKeys[0];
    expect(key).toMatchObject({ columns: ['x', 'y'], table: 'P', toColumns: ['a', 'b'], onUpdate: 'CASCADE', onDelete: 'SET NULL' });
    expect(sqliteImport(read).schema).toContain('FOREIGN KEY ("x", "y") REFERENCES "P" ("a", "b") ON UPDATE CASCADE ON DELETE SET NULL');
  });
});

describe('Tools › Relationships in the program', () => {
  let backend;
  beforeEach(async () => {
    sessionStorage.clear();
    backend = sqliteBackend();
    await boot(backend, html);
    backend.exec(SCHEMA.replace('PRAGMA foreign_keys = ON;', ''));
    choose('View', 'Refresh Tables');
    await until(() => document.querySelector('#table-list [data-table="Orders"]'));
  });
  const choice = (id) => document.querySelector(`[data-choice="${id}"]`);

  it('lists the relationships, makes a new one, changes and takes it away, the rows kept', async () => {
    choose('Tools', 'Relationships…');
    await until(() => choice('new'));
    expect(el('panel-body').textContent).toContain('Lines (order) → Orders (id)');
    expect(el('panel-body').textContent).toContain('on delete CASCADE');
    choice('new').click();
    await until(() => el('panel-title').textContent === 'New Relation');
    const option = (label) => [...document.querySelectorAll('[data-field="from"] option')].find((o) => o.textContent === label).value;
    document.querySelector('[data-field="from"]').value = option('Orders.customer');
    document.querySelector('[data-field="to"]').value = option('Customers.id');
    document.querySelector('[data-field="onDelete"]').value = 'SET NULL';
    el('panel-confirm').click();
    await until(() => el('panel-title').textContent === 'Relationships' && el('panel-body').textContent.includes('Orders (customer) → Customers (id)'));
    expect(backend.rows('SELECT COUNT(*) FROM "Notes"')).toEqual([[2]]);
    expect(backend.rows('SELECT * FROM "log"')).toEqual([]);

    const radios = [...document.querySelectorAll('[data-field="relation"]')];
    const at = radios.findIndex((r) => r.parentElement.textContent.includes('Orders (customer)'));
    radios.forEach((r, i) => { r.checked = i === at; });
    choice('edit').click();
    await until(() => el('panel-title').textContent === 'Edit Relation');
    document.querySelector('[data-field="onDelete"]').value = 'CASCADE';
    el('panel-confirm').click();
    await until(() => el('panel-body').textContent.includes('Orders (customer) → Customers (id)') && el('panel-body').textContent.match(/Orders \(customer\)[^]*?on delete CASCADE/));

    const again = [...document.querySelectorAll('[data-field="relation"]')];
    again.forEach((r) => { r.checked = r.parentElement.textContent.includes('Orders (customer)'); });
    choice('delete').click();
    await until(() => el('panel-title').textContent === 'Relationships' && !el('panel-body').textContent.includes('Orders (customer)'));
    expect(backend.rows('SELECT COUNT(*) FROM "Orders"')).toEqual([[3]]);
    choice('close').click();
    await until(() => !dialogOpen());
  });

  it('refuses a relationship to a column that is not a key, and one that rows would break', async () => {
    choose('Tools', 'Relationships…');
    await until(() => choice('new'));
    choice('new').click();
    await until(() => el('panel-title').textContent === 'New Relation');
    const option = (label) => [...document.querySelectorAll('[data-field="from"] option')].find((o) => o.textContent === label).value;
    document.querySelector('[data-field="from"]').value = option('Orders.total');
    document.querySelector('[data-field="to"]').value = option('Customers.name');
    el('panel-confirm').click();
    await until(() => backend.calls.some((c) => c.command === 'plugin:dialog|message'));
    expect(backend.calls.find((c) => c.command === 'plugin:dialog|message').payload.message).toMatch(/is not a key of Customers/);
  });
});
