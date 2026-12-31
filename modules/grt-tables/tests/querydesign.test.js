// @vitest-environment jsdom

/** The query design: criteria read as Base reads them, the SQL a design makes, run on a real SQLite. */

import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { criterionSql, criterionValue, CriterionError, designSql, emptyDesign, addTable, removeTable, newField, cleanDesign, wizardDesign } from '../src/js/querydesign.js';
import { hsqlPortable, writeOdb, readOdb } from '../src/js/odb.js';
import { sampleTables, sampleDesign } from '../src/js/wizards.js';
import { createTableSql } from '../src/js/schema.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE "Customers" ("id" INTEGER PRIMARY KEY, "name" TEXT, "city" TEXT);
    CREATE TABLE "Orders" ("id" INTEGER PRIMARY KEY, "customer" INTEGER REFERENCES "Customers" ("id"), "total" REAL, "paid" INTEGER);
    INSERT INTO "Customers" VALUES (1, 'Ann', 'Rome'), (2, 'Bruno', 'Milan'), (3, 'Carla', 'Rome'), (4, 'O''Neil', NULL);
    INSERT INTO "Orders" VALUES (1, 1, 10, 1), (2, 1, 30, 0), (3, 2, 5, 1);
  `);
  return db;
}
const rows = (db, sql) => db.prepare(sql).all().map((r) => ({ ...r }));
const keys = new Map([['Orders', [{ column: 'customer', table: 'Customers', toColumn: 'id' }]], ['Customers', []]]);

describe('a criterion typed in the grid', () => {
  it('reads Base\'s forms', () => {
    const e = '"C"."name"';
    expect(criterionSql('Ann', e)).toBe(`${e} = 'Ann'`);
    expect(criterionSql("= 'Ann'", e)).toBe(`${e} = 'Ann'`);
    expect(criterionSql('> 10', e)).toBe(`${e} > 10`);
    expect(criterionSql('!= 3', e)).toBe(`${e} <> 3`);
    expect(criterionSql('IS EMPTY', e)).toBe(`${e} IS NULL`);
    expect(criterionSql('is not null', e)).toBe(`${e} IS NOT NULL`);
    expect(criterionSql("LIKE 'A*'", e)).toBe(`${e} LIKE 'A%'`);
    expect(criterionSql("LIKE 'A_%'", e)).toBe(`${e} LIKE 'A_%'`);
    expect(criterionSql('BETWEEN 1 AND 5', e)).toBe(`${e} BETWEEN 1 AND 5`);
    expect(criterionSql("IN ('a, b', 'c')", e)).toBe(`${e} IN ('a, b', 'c')`);
    expect(criterionSql('#2024-01-31#', e)).toBe(`${e} = '2024-01-31'`);
    expect(criterionSql('TRUE', e)).toBe(`${e} = 1`);
    expect(criterionSql('= "C"."city"', e)).toBe(`${e} = "C"."city"`);
    expect(criterionSql('  ', e)).toBe(null);
  });

  it('cannot be made to run SQL of its own', () => {
    for (const evil of ["' OR 1=1 --", "'a' OR '1'='1'", 'x; DROP TABLE t', "IN ('a'); DROP TABLE t; --')", '"a" OR 1=1', ':who']) {
      let sql;
      try {
        sql = criterionSql(evil, '"t"."c"');
      } catch (error) {
        expect(error).toBeInstanceOf(CriterionError);
        continue;
      }
      // What gets through is one comparison with one quoted text.
      expect(sql).toMatch(/^"t"\."c" = '(?:[^']|'')*'$/);
    }
    expect(criterionValue("'it''s'")).toBe("'it''s'");
  });
});

describe('the SQL a design makes', () => {
  it('joins tables by their relationships, filters, groups and sorts, and SQLite runs it', () => {
    const db = database();
    let design = addTable(emptyDesign(), 'Customers', keys);
    design = addTable(design, 'Orders', keys);
    expect(design.joins).toEqual([{ left: { table: 'Customers', column: 'id' }, right: { table: 'Orders', column: 'customer' }, type: 'INNER' }]);
    design.fields = [
      { ...newField('Customers', 'name'), fn: 'GROUP', sort: 'ASC' },
      { ...newField('Orders', 'total'), fn: 'SUM', alias: 'spent' },
      { ...newField('Orders', 'paid'), visible: false, criteria: ['1', '0'] },
    ];
    const sql = designSql(design);
    expect(sql).toBe([
      'SELECT "Customers"."name", SUM("Orders"."total") AS "spent"',
      'FROM "Customers" INNER JOIN "Orders" ON "Customers"."id" = "Orders"."customer"',
      'WHERE ( "Orders"."paid" = 1 ) OR ( "Orders"."paid" = 0 )',
      'GROUP BY "Customers"."name"',
      'ORDER BY "Customers"."name" ASC',
    ].join('\n'));
    expect(rows(db, sql)).toEqual([{ name: 'Ann', spent: 40 }, { name: 'Bruno', spent: 5 }]);
  });

  it('keeps every customer in a left join, and turns it round when drawn the other way', () => {
    const db = database();
    let design = addTable(addTable(emptyDesign(), 'Customers', keys), 'Orders', keys);
    design.joins[0].type = 'LEFT';
    design.fields = [newField('Customers', 'name'), { ...newField('Orders', 'id'), fn: 'COUNT', alias: 'n' }, { ...newField('Customers', 'name'), fn: 'GROUP', visible: false }];
    expect(rows(db, designSql(design)).map((r) => r.n)).toEqual([2, 1, 0, 0]);
    const reversed = addTable(addTable(emptyDesign(), 'Orders', keys), 'Customers', keys);
    expect(reversed.joins[0]).toMatchObject({ left: { table: 'Orders', column: 'customer' }, right: { table: 'Customers', column: 'id' } });
    reversed.joins[0].type = 'RIGHT';
    reversed.fields = [newField('Customers', 'name')];
    expect(designSql(reversed)).toContain('FROM "Orders" RIGHT OUTER JOIN "Customers"');
    expect(rows(db, designSql(reversed))).toHaveLength(5);
  });

  it('gives a table there twice an alias, and writes aliases as Advanced Settings say', () => {
    let design = addTable(addTable(emptyDesign(), 'Customers', keys), 'Customers', keys);
    expect(design.tables.map((t) => t.alias)).toEqual(['Customers', 'Customers_2']);
    expect(design.joins).toEqual([]);
    design.fields = [newField('Customers_2', '*')];
    expect(designSql(design)).toBe('SELECT "Customers_2".*\nFROM "Customers", "Customers" "Customers_2"');
    expect(designSql(design, { asBeforeAlias: true, appendAlias: true, crlf: true })).toBe('SELECT "Customers_2".*\r\nFROM "Customers" AS "Customers", "Customers" AS "Customers_2"');
    design = removeTable(design, 'Customers_2');
    expect(design.fields).toEqual([]);
    expect(designSql(design)).toBe('SELECT *\nFROM "Customers"');
  });

  it('puts criteria on totals in HAVING, and keeps DISTINCT and LIMIT', () => {
    const db = database();
    const design = addTable(emptyDesign(), 'Customers', keys);
    design.fields = [{ ...newField('Customers', 'city'), fn: 'GROUP' }, { ...newField('Customers', 'id'), fn: 'COUNT', alias: 'n', criteria: ['> 1'] }];
    design.distinct = true;
    design.limit = '5';
    const sql = designSql(design);
    expect(sql).toContain('HAVING COUNT("Customers"."id") > 1');
    expect(sql).toMatch(/^SELECT DISTINCT/);
    expect(sql.endsWith('LIMIT 5')).toBe(true);
    expect(rows(db, sql)).toEqual([{ city: 'Rome', n: 2 }]);
  });

  it('says which field has a criterion it cannot read', () => {
    const design = addTable(emptyDesign(), 'Customers', keys);
    design.fields = [{ ...newField('Customers', 'name'), criteria: ["it's"] }];
    expect(() => designSql(design)).toThrow(/^name: /);
  });
});

describe('a design read back from the database', () => {
  it('leaves out what is out of shape or too much', () => {
    const design = cleanDesign({
      tables: [{ name: 'A' }, { name: 'A' }, { name: 7 }, ...Array(50).fill({ name: 'B', alias: 'x' })],
      joins: [{ left: { table: 'A', column: 'id' }, right: { table: 'ghost', column: 'id' } }, { left: { table: 'A', column: 'id' }, right: { table: 'x', column: 'a' }, type: 'DROP' }],
      fields: [{ table: 'A', column: 'id', fn: 'EVAL', sort: 'SIDEWAYS', criteria: ['1', 2] }, { table: 'nope', column: 'id' }],
      limit: '1; DROP',
    });
    expect(design.tables).toEqual([{ name: 'A', alias: 'A' }, { name: 'B', alias: 'x' }]);
    expect(design.joins).toEqual([{ left: { table: 'A', column: 'id' }, right: { table: 'x', column: 'a' }, type: 'INNER' }]);
    expect(design.fields).toEqual([{ table: 'A', column: 'id', alias: '', sort: '', visible: true, fn: '', criteria: ['1', ''] }]);
    expect(design.limit).toBe('');
    expect(cleanDesign('nonsense')).toEqual(emptyDesign());
  });
});

describe('the wizards', () => {
  it('Query: the fields, an order and a condition drawn as a design', () => {
    const db = database();
    const design = wizardDesign({ table: 'Customers', fields: ['name'], sortBy: 'city', descending: true, filterColumn: 'city', filter: "LIKE 'R*'" });
    expect(designSql(design)).toBe('SELECT "Customers"."name"\nFROM "Customers"\nWHERE "Customers"."city" LIKE \'R%\'\nORDER BY "Customers"."city" DESC');
    expect(rows(db, designSql(design)).map((r) => r.name)).toEqual(['Ann', 'Carla']);
  });

  it('Table: a sample with the fields chosen, the key always there, ready for the designer', () => {
    const books = sampleTables().find((g) => g.category === 'Personal').tables.find((t) => t.name === 'Books');
    const table = sampleDesign(books, ['Title', 'Read'], 'My books');
    expect(table.columns.map((c) => [c.name, c.type, c.primaryKey])).toEqual([['BookID', 'INTEGER', true], ['Title', 'TEXT', false], ['Read', 'BOOLEAN', false]]);
    const db = new DatabaseSync(':memory:');
    db.exec(createTableSql(table).sql);
    expect(rows(db, 'PRAGMA table_info("My books")').map((c) => c.name)).toEqual(['BookID', 'Title', 'Read']);
  });
});

describe('views in a .odb', () => {
  const names = new Set(['Customers', 'Orders', 'id', 'name', 'city', 'customer', 'total']);
  it('are written into the database only when HSQLDB reads them the same', () => {
    expect(hsqlPortable('SELECT "Customers"."name" FROM "Customers" WHERE "Customers"."city" = \'Città\'', names)).toBe(true);
    expect(hsqlPortable('SELECT "c"."name" AS "who" FROM "Customers" "c" ORDER BY "who" DESC', names)).toBe(true);
    expect(hsqlPortable('SELECT name FROM Customers', names)).toBe(false);
    expect(hsqlPortable('SELECT "name" FROM "Customers" LIMIT 5', names)).toBe(false);
    expect(hsqlPortable('SELECT "name" FROM "_grt_objects"', names)).toBe(false);
    expect(hsqlPortable('SELECT "name" || \'x\' FROM "Customers"', names)).toBe(true);
    expect(hsqlPortable("SELECT 'a\nb' FROM \"Customers\"", names)).toBe(false);
    expect(hsqlPortable('WITH x AS (SELECT 1) SELECT * FROM x', names)).toBe(false);
  });

  it('go into the script on one line, escaped as HSQLDB writes, and are read back the same', () => {
    const table = { name: 'Customers', columns: [{ name: 'id', declared: 'INTEGER' }, { name: 'city', declared: 'TEXT' }], primaryKey: ['id'], foreignKeys: [], indexes: [], rows: [] };
    const sql = 'SELECT "Customers"."id"\nFROM "Customers"\nWHERE "Customers"."city" = \'Città\'';
    const entries = writeOdb({ tables: [table], queries: [], views: [{ name: 'In Città', sql }] });
    const script = entries.find((e) => e.name === 'database/script').data;
    expect(script).toContain('CREATE VIEW "In Citt\\u00e0" AS SELECT "Customers"."id" FROM "Customers" WHERE "Customers"."city" = \'Citt\\u00e0\'\nCREATE USER SA');
    const files = new Map(entries.map((e) => [e.name, e.data]));
    const pkg = { names: [...files.keys()], text: (n) => files.get(n) ?? null, bytes: (n) => (files.has(n) ? new TextEncoder().encode(files.get(n)) : null) };
    expect(readOdb(pkg).views).toEqual([{ name: 'In Città', sql: sql.replace(/\n/g, ' ') }]);
  });
});
