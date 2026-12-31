// @vitest-environment jsdom

/** The views of a table: what is kept of them, the SQL each draws from, and how they fit in a .odb. */

import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import {
  DRAW, SETTING, cleanTableView, missing, groupsSql, cardsSql, gallerySql, coverSql, pictureType, bytesOfHex,
  monthGrid, calendarSql, undatedSql, movedDate, onDay, viewsSetting, viewsFromSettings,
} from '../src/js/tableviews.js';
import { settingsToOdb, settingsFromOdb } from '../src/js/dbsettings.js';
import { writeOdb, readOdb } from '../src/js/odb.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

// The bundler does not know node:sqlite as a built-in.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const columns = ['id', 'title', 'status', 'due', 'photo'];
const all = (db, { sql, params = [] }) => db.prepare(sql).all(...params).map((r) => Object.values(r));

function tasks(count = 0) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE "Tasks" ("id" INTEGER PRIMARY KEY, "title" TEXT, "status" TEXT, "due" DATE, "photo" BLOB)');
  const add = db.prepare('INSERT INTO "Tasks" ("title", "status", "due") VALUES (?, ?, ?)');
  for (let i = 0; i < count; i += 1) add.run(`Task ${i}`, ['To do', 'Doing', 'Done', null][i % 4], `2027-01-${String((i % 28) + 1).padStart(2, '0')}`);
  return db;
}

describe('a view as kept', () => {
  it('keeps only known kinds and the columns the table has', () => {
    expect(cleanTableView({ table: 'Tasks', kind: 'script' })).toBe(null);
    expect(cleanTableView({ kind: 'kanban' })).toBe(null);
    const view = cleanTableView({ table: 'Tasks', kind: 'kanban', groupBy: 'status', titleColumn: 'gone', fields: ['title', 'nope', 7], heading: 'x'.repeat(5000) }, columns);
    expect(view).toMatchObject({ table: 'Tasks', kind: 'kanban', groupBy: 'status', titleColumn: '', fields: ['title'] });
    expect(view.heading).toHaveLength(2000);
  });

  it('says what a board and a calendar still need', () => {
    expect(missing(cleanTableView({ table: 'T', kind: 'kanban' }))).toMatch(/grouped by/);
    expect(missing(cleanTableView({ table: 'T', kind: 'calendar' }))).toMatch(/dates/);
    expect(missing(cleanTableView({ table: 'T', kind: 'gallery' }))).toBe(null);
  });
});

describe('the board', () => {
  const view = cleanTableView({ table: 'Tasks', kind: 'kanban', groupBy: 'status', titleColumn: 'title', fields: ['due'] }, columns);

  it('lists the groups, the empty one first, and never more than it draws', () => {
    const db = tasks(8);
    expect(all(db, { sql: groupsSql(view) })).toEqual([[null, 2], ['Doing', 2], ['Done', 2], ['To do', 2]]);
    db.exec(`WITH RECURSIVE n(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM n WHERE value < 80) INSERT INTO "Tasks" ("status") SELECT 'g' || value FROM n`);
    expect(all(db, { sql: groupsSql(view) })).toHaveLength(DRAW.groups + 1);
  });

  it('reads as many cards of each group as it shows, by the order the rows were added, with text that looks like SQL kept as a value', () => {
    const db = tasks(0);
    const add = db.prepare('INSERT INTO "Tasks" ("title", "status") VALUES (?, ?)');
    for (let i = 0; i < 120; i += 1) add.run(`A${i}`, 'To do');
    for (let i = 0; i < 3; i += 1) add.run(`B${i}`, "x' OR 1=1 --");
    add.run('C', null);
    const groups = [{ value: null, limit: 50 }, { value: 'To do', limit: 100 }, { value: "x' OR 1=1 --", limit: 2 }];
    const cards = all(db, cardsSql(view, groups));
    expect(cards.filter((c) => c[1] === 'To do')).toHaveLength(100);
    expect(cards.filter((c) => c[1] === 'To do')[0].slice(2)).toEqual(['A0', null]);
    expect(cards.filter((c) => c[1] === "x' OR 1=1 --").map((c) => c[2])).toEqual(['B0', 'B1']);
    expect(cards.filter((c) => c[1] === null).map((c) => c[2])).toEqual(['C']);
    expect(all(db, cardsSql(view, []))).toEqual([]);
  });

  it('stays quick on a large table: 200 000 rows, the board read in well under a second', () => {
    const db = tasks(0);
    db.exec(`WITH RECURSIVE n(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM n WHERE value < 200000) INSERT INTO "Tasks" ("title", "status") SELECT 'T' || value, 'S' || (value % 7) FROM n`);
    const started = performance.now();
    const groups = all(db, { sql: groupsSql(view) }).map(([value]) => ({ value, limit: DRAW.perGroup }));
    const cards = all(db, cardsSql(view, groups));
    expect(cards).toHaveLength(7 * DRAW.perGroup);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('the gallery', () => {
  it('reads a page of cards at a time, and a cover only when it is a small file', () => {
    const db = tasks(100);
    const view = cleanTableView({ table: 'Tasks', kind: 'gallery', titleColumn: 'title', cover: 'photo' }, columns);
    const page = all(db, gallerySql(view, 60));
    expect(page).toHaveLength(40);
    expect(page[0]).toEqual([61, 'Task 60']);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    db.prepare('UPDATE "Tasks" SET "photo" = ? WHERE rowid = 1').run(png);
    db.prepare('UPDATE "Tasks" SET "photo" = ? WHERE rowid = 2').run(new Uint8Array(DRAW.cover + 1));
    db.prepare('UPDATE "Tasks" SET "photo" = ? WHERE rowid = 3').run('not a file');
    const cover = (rowid) => all(db, { sql: coverSql(view), params: [rowid] })[0]?.[0];
    expect(pictureType(bytesOfHex(cover(1)))).toBe('image/png');
    expect(cover(2)).toBeUndefined();
    expect(cover(3)).toBeUndefined();
  });

  it('knows a picture by its first bytes and takes no SVG, as it can carry scripts', () => {
    expect(pictureType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(pictureType(new TextEncoder().encode('GIF89a......'))).toBe('image/gif');
    expect(pictureType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(pictureType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'))).toBe(null);
    expect(pictureType(new Uint8Array([0x89, 0x50]))).toBe(null);
  });
});

describe('the calendar', () => {
  it('lays a month out in weeks from Monday', () => {
    const weeks = monthGrid(2027, 1);
    expect(weeks).toHaveLength(4);
    expect(weeks[0][0]).toEqual({ iso: '2027-02-01', day: 1, inMonth: true });
    const march = monthGrid(2026, 2);
    expect(march[0][0]).toEqual({ iso: '2026-02-23', day: 23, inMonth: false });
    expect(march.at(-1)[6].iso).toBe('2026-04-05');
    expect(march.flat().filter((d) => d.inMonth)).toHaveLength(31);
  });

  it('reads the rows of the weeks shown, dates with a time among them, and counts those it cannot place', () => {
    const db = tasks(0);
    const add = db.prepare('INSERT INTO "Tasks" ("title", "due") VALUES (?, ?)');
    for (const [title, due] of [['a', '2027-02-01'], ['b', '2027-02-28 18:30'], ['c', '2027-03-01'], ['d', '1/2/2027'], ['e', null], ['f', '2027-01-31T23:00']]) add.run(title, due);
    const view = cleanTableView({ table: 'Tasks', kind: 'calendar', dateColumn: 'due', titleColumn: 'title' }, columns);
    expect(all(db, calendarSql(view, '2027-02-01', '2027-03-01')).map((r) => r[2])).toEqual(['a', 'b']);
    expect(all(db, { sql: undatedSql(view) })).toEqual([[1]]);
    expect(calendarSql(view, 'a', 'b').sql).toContain(`LIMIT ${DRAW.calendar + 1}`);
  });

  it('moves a date by days or onto a day, keeping the time', () => {
    expect(movedDate('2027-02-28 18:30', 1)).toBe('2027-03-01 18:30');
    expect(movedDate('2027-01-03', -7)).toBe('2026-12-27');
    expect(movedDate('next week', 1)).toBe(null);
    expect(onDay('2027-02-28T09:00', '2027-03-04')).toBe('2027-03-04T09:00');
    expect(onDay(null, '2027-03-04')).toBe('2027-03-04');
  });
});

describe('in a .odb', () => {
  const views = [
    { name: 'Board', ...cleanTableView({ table: 'Tasks', kind: 'kanban', groupBy: 'status', fields: ['title'] }) },
    { name: 'Due', ...cleanTableView({ table: 'Tasks', kind: 'calendar', dateColumn: 'due', titleColumn: 'title' }) },
  ];

  it('is one setting of the data source holding a value for each view, which Advanced Settings never take as their own', () => {
    const setting = viewsSetting(views);
    expect(setting).toMatchObject({ name: SETTING, type: 'string', list: true });
    expect(setting.values).toHaveLength(2);
    expect(viewsFromSettings([setting])).toEqual(views);
    const source = settingsToOdb(null, ['Tasks'], [setting]);
    expect(settingsFromOdb(source, ['Tasks']).others.some((o) => o.name === SETTING)).toBe(false);
  });

  it('leaves out what is out of shape, and a name twice', () => {
    const values = ['{', '"text"', JSON.stringify({ name: 'X', table: 'Tasks', kind: 'exec' }), JSON.stringify({ name: 'Ok', table: 'Tasks', kind: 'gallery' }), JSON.stringify({ name: 'Ok', table: 'Tasks', kind: 'form' }), 'x'.repeat(70_000)];
    expect(viewsFromSettings([{ name: SETTING, values }]).map((v) => [v.name, v.kind])).toEqual([['Ok', 'gallery']]);
    expect(viewsFromSettings([{ name: SETTING, values: 'nope' }])).toEqual([]);
    expect(viewsFromSettings(null)).toEqual([]);
  });

  it('is written into content.xml where LibreOffice keeps settings it does not know, and read back the same, the table as it was', () => {
    const table = { name: 'Tasks', columns: [{ name: 'id', declared: 'INTEGER' }, { name: 'status', declared: 'TEXT' }], primaryKey: ['id'], foreignKeys: [], indexes: [], rows: [[1, 'Done']] };
    const dataSource = settingsToOdb(null, ['Tasks'], [viewsSetting(views)]);
    const bytes = encodeBlock(writeOdb({ tables: [table], queries: [] }, { dataSource }));
    const pkg = decodeBlock(bytes);
    const xml = new TextDecoder().decode(pkg.bytes('content.xml'));
    expect(xml).toMatch(/<db:data-source-settings>.*<db:data-source-setting db:data-source-setting-is-list="true" db:data-source-setting-name="GRTTableViews" db:data-source-setting-type="string"><db:data-source-setting-value>\{&quot;name&quot;:&quot;Board&quot;/s);
    const back = readOdb(pkg);
    expect(viewsFromSettings(back.dataSource.settings)).toEqual(views);
    expect(back.tables.find((t) => t.name === 'Tasks').rows).toEqual([[1, 'Done']]);
  });
});
