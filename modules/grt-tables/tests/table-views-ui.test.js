// @vitest-environment jsdom

/** The Views tab as a person uses it: a board, a gallery, a calendar and a form of one table, by mouse and by keyboard, kept in a .odb. */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sqliteBackend, boot, until, choose, dialogOpen } from './sqlite-backend.js';
import { decodeBlock } from '../src/js/core/package.js';
import { drawTableView } from '../src/js/boards.js';
import { cleanTableView } from '../src/js/tableviews.js';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'src', 'index.html'), 'utf8');
const el = (id) => document.getElementById(id);
const key = (node, k, extra = {}) => node.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
const host = () => el('tableview-host');

let backend;
beforeEach(async () => {
  sessionStorage.clear();
  backend = sqliteBackend();
  await boot(backend, html);
  backend.exec(`
    CREATE TABLE "Tasks" ("id" INTEGER PRIMARY KEY, "title" TEXT NOT NULL, "status" TEXT, "due" DATE, "photo" BLOB);
    INSERT INTO "Tasks" ("title", "status", "due") VALUES ('Write', 'To do', '2027-02-03'), ('Test', 'Doing', '2027-02-03 10:00'), ('Ship', 'To do', '2027-02-27'), ('Rest', NULL, NULL);
  `);
  choose('View', 'Refresh Tables');
  await until(() => document.querySelector('#table-list [data-table="Tasks"]'));
  document.querySelector('#table-list [data-table="Tasks"]').click();
  await until(() => backend.calls.some((c) => c.command === 'table_schema' && c.payload.table === 'Tasks'));
  document.querySelector('.tab[data-view="views"]').click();
  await until(() => host().textContent.includes('No views of Tasks yet'));
});

/** New View… filled in as a person would. */
async function newView(fields) {
  el('btn-tableview-new').click();
  await until(dialogOpen);
  const body = el('panel-body');
  for (const [name, value] of Object.entries(fields)) {
    if (name === 'fields') {
      for (const column of value) {
        const label = [...body.querySelectorAll('.check-list label')].find((l) => l.textContent.trim() === column);
        label.querySelector('input').checked = true;
      }
    } else body.querySelector(`[data-field="${name}"]`).value = value;
  }
  el('panel-confirm').click();
  await until(() => !dialogOpen() && el('tableview-pick').value === fields.name);
}
const status = () => backend.rows('SELECT title, status FROM Tasks ORDER BY id');

describe('the kanban board', () => {
  it('groups the cards by the chosen column, and kept in the database, not in the table', async () => {
    await newView({ name: 'Board', kind: 'kanban', groupBy: 'status', titleColumn: 'title', fields: ['due'] });
    await until(() => host().querySelectorAll('.kanban-column').length === 3);
    const columns = [...host().querySelectorAll('.kanban-column')].map((c) => [c.querySelector('header').textContent, [...c.querySelectorAll('.card-title')].map((t) => t.textContent)]);
    expect(columns).toEqual([['(empty) 1', ['Rest']], ['Doing 1', ['Test']], ['To do 2', ['Write', 'Ship']]]);
    expect(host().querySelector('.card').textContent).toContain('due (empty)');
    const kept = backend.rows("SELECT name, body FROM _grt_objects WHERE kind = 'tableview'");
    expect(kept[0][0]).toBe('Board');
    expect(JSON.parse(kept[0][1])).toMatchObject({ table: 'Tasks', kind: 'kanban', groupBy: 'status', titleColumn: 'title', fields: ['due'] });
    expect(backend.rows('PRAGMA table_info(Tasks)').map((c) => c[1])).toEqual(['id', 'title', 'status', 'due', 'photo']);
  });

  it('moves a card to the next group with Ctrl+Right, and the focus stays on it', async () => {
    await newView({ name: 'Board', kind: 'kanban', groupBy: 'status', titleColumn: 'title' });
    await until(() => host().querySelector('.card[data-rowid="2"]'));
    const card = host().querySelector('.card[data-rowid="2"]');
    card.focus();
    key(card, 'ArrowRight', { ctrlKey: true });
    await until(() => status()[1][1] === 'To do');
    expect(status()[1]).toEqual(['Test', 'To do']);
    await until(() => document.activeElement?.closest('.kanban-column')?.querySelector('header').textContent === 'To do 3');
    expect(document.activeElement.dataset.rowid).toBe('2');
    expect(document.activeElement.closest('.kanban-column').querySelector('header').textContent).toBe('To do 3');
    key(document.activeElement, 'ArrowRight', { ctrlKey: true });
    await until(() => false, 50);
    expect(status()[1]).toEqual(['Test', 'To do']);
  });

  it('moves a card dragged onto another group, the empty one among them', async () => {
    await newView({ name: 'Board', kind: 'kanban', groupBy: 'status', titleColumn: 'title' });
    await until(() => host().querySelector('.card[data-rowid="1"]'));
    const card = host().querySelector('.card[data-rowid="1"]');
    card.dispatchEvent(new window.Event('dragstart', { bubbles: true }));
    const empty = host().querySelector('.kanban-column[data-group="0"]');
    empty.dispatchEvent(new window.Event('dragover', { bubbles: true, cancelable: true }));
    empty.dispatchEvent(new window.Event('drop', { bubbles: true, cancelable: true }));
    await until(() => status()[0][1] === null);
    expect(status()[0]).toEqual(['Write', null]);
  });

  it('draws a capped number of cards in each group, and more when asked', async () => {
    backend.exec(`WITH RECURSIVE n(v) AS (SELECT 1 UNION ALL SELECT v + 1 FROM n WHERE v < 130) INSERT INTO "Tasks" ("title", "status") SELECT 'Bulk ' || v, 'Bulk' FROM n`);
    await newView({ name: 'Board', kind: 'kanban', groupBy: 'status', titleColumn: 'title' });
    const bulk = () => host().querySelector('.kanban-column[data-group="1"]');
    await until(() => bulk()?.querySelectorAll('.card').length === 50);
    expect(bulk().querySelector('.kanban-more').textContent).toBe('Show 50 more of 80');
    bulk().querySelector('.kanban-more').click();
    await until(() => bulk().querySelectorAll('.card').length === 100);
    expect(bulk().querySelectorAll('.card')).toHaveLength(100);
  });

  it('moves nothing while the database is read-only', async () => {
    const db = backend.databases.get(null) ?? null;
    const changes = [];
    const board = document.createElement('div');
    document.body.append(board);
    const rows = { columns: ['__rowid', 'group', 'title'], rows: [[1, 'A', 'One']] };
    await drawTableView(board, cleanTableView({ table: 'Tasks', kind: 'kanban', groupBy: 'status', titleColumn: 'title' }), {
      read: async (sql) => (/COUNT/.test(sql) ? { columns: ['group', 'count'], rows: [['A', 1], ['B', 0]] } : rows),
      change: async (...args) => changes.push(args),
      readOnly: true, state: {}, note: () => {}, redraw: () => {}, openRow: async () => {},
    });
    expect(db).toBe(null);
    const card = board.querySelector('.card');
    expect(card.draggable).toBe(false);
    key(card, 'ArrowRight', { ctrlKey: true });
    card.dispatchEvent(new window.Event('dragstart', { bubbles: true }));
    board.querySelector('.kanban-column[data-group="1"]').dispatchEvent(new window.Event('drop', { bubbles: true, cancelable: true }));
    await until(() => false, 50);
    expect(changes).toEqual([]);
  });
});

describe('the gallery', () => {
  it('shows a card for each row, a picture from the file in a column when it is one, and moves between cards by arrows', async () => {
    backend.exec("UPDATE Tasks SET photo = X'89504E470D0A1A0A0000000D49484452' WHERE id = 1; UPDATE Tasks SET photo = CAST('<svg onload=\"x\"/>' AS BLOB) WHERE id = 2");
    await newView({ name: 'Cards', kind: 'gallery', titleColumn: 'title', cover: 'photo', fields: ['status'] });
    await until(() => host().querySelectorAll('.gallery .card').length === 4);
    await until(() => host().querySelector('.card[data-rowid="1"] img'));
    expect(host().querySelector('.card[data-rowid="1"] img').src).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    expect(host().querySelector('.card[data-rowid="2"] img')).toBe(null);
    expect(host().querySelector('.pager').textContent).toContain('1 to 4 of 4');
    const first = host().querySelector('.gallery .card');
    first.focus();
    key(first, 'ArrowRight');
    expect(document.activeElement.dataset.rowid).toBe('2');
  });

  it('pages a large table rather than drawing all of it', async () => {
    backend.exec(`WITH RECURSIVE n(v) AS (SELECT 1 UNION ALL SELECT v + 1 FROM n WHERE v < 200) INSERT INTO "Tasks" ("title") SELECT 'Bulk ' || v FROM n`);
    await newView({ name: 'Cards', kind: 'gallery', titleColumn: 'title' });
    await until(() => host().querySelectorAll('.gallery .card').length === 60);
    const next = [...host().querySelectorAll('.pager button')].find((b) => b.textContent === 'Next');
    next.click();
    await until(() => host().querySelector('.pager').textContent.includes('61 to 120 of 204'));
    expect(host().querySelectorAll('.gallery .card')).toHaveLength(60);
  });
});

describe('the calendar', () => {
  it('places the rows on their days, moves one a day on with Ctrl+Right keeping its time, and steps through months', async () => {
    // The calendar opens on this month, so the rows are put in it.
    const now = new Date();
    const ym = now.toISOString().slice(0, 7);
    backend.exec(`UPDATE Tasks SET due = '${ym}-03' WHERE id = 1; UPDATE Tasks SET due = '${ym}-03 10:00' WHERE id = 2`);
    const month = () => host().querySelector('.calendar-month').textContent;
    const name = (date) => date.toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    await newView({ name: 'Due', kind: 'calendar', dateColumn: 'due', titleColumn: 'title' });
    await until(() => host().querySelector(`.day[data-day="${ym}-03"] .entry`));
    expect(month()).toBe(name(now));
    expect([...host().querySelectorAll(`.day[data-day="${ym}-03"] .entry`)].map((e) => e.textContent)).toEqual(['Write', 'Test']);
    const test = host().querySelector('.entry[data-rowid="2"]');
    test.focus();
    key(test, 'ArrowRight', { ctrlKey: true });
    await until(() => backend.rows('SELECT due FROM Tasks WHERE id = 2')[0][0] === `${ym}-04 10:00`);
    await until(() => document.activeElement?.closest('.day')?.dataset.day === `${ym}-04`);
    expect(document.activeElement.dataset.rowid).toBe('2');
    key(document.activeElement, 'PageDown');
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    await until(() => month() === name(next));
    expect(month()).toBe(name(next));
    [...host().querySelectorAll('.pager button')].find((b) => b.textContent === '‹ Previous').click();
    await until(() => month() === name(now));
    expect(month()).toBe(name(now));
  });

  it('moves between days by the arrows, opens a day with Enter and adds a row on it', async () => {
    backend.exec("UPDATE Tasks SET due = date('now') WHERE id = 4");
    await newView({ name: 'Due', kind: 'calendar', dateColumn: 'due', titleColumn: 'title' });
    const today = new Date().toISOString().slice(0, 10);
    await until(() => host().querySelector(`.day[data-day="${today}"] .entry`));
    const cell = host().querySelector('td.day[tabindex="0"]');
    cell.focus();
    key(cell, 'ArrowDown');
    expect(document.activeElement.dataset.day).toBe(new Date(Date.parse(`${cell.dataset.day}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10));
    const day = document.activeElement.dataset.day;
    key(document.activeElement, 'Enter');
    await until(dialogOpen);
    expect(el('panel-title').textContent).toBe(`Rows on ${day}`);
    document.querySelector('[data-choice="add"]').click();
    await until(() => el('panel-title').textContent === 'New row of Tasks');
    expect(el('panel-body').querySelector('[data-field="due"]').value).toBe(day);
    expect(el('panel-body').querySelector('[data-field="id"]')).toBe(null);
    el('panel-body').querySelector('[data-field="title"]').value = 'Call';
    el('panel-confirm').click();
    await until(() => backend.rows('SELECT COUNT(*) FROM Tasks')[0][0] === 5);
    expect(backend.rows('SELECT title, due FROM Tasks WHERE id = 5')).toEqual([['Call', day]]);
    await until(() => host().querySelector(`.day[data-day="${day}"] .entry`));
    expect(host().querySelector(`.day[data-day="${day}"] .entry`).textContent).toBe('Call');
  });

  it('says how many rows have a date it cannot place', async () => {
    backend.exec("UPDATE Tasks SET due = '3/2/2027' WHERE id = 3");
    await newView({ name: 'Due', kind: 'calendar', dateColumn: 'due', titleColumn: 'title' });
    await until(() => el('tableview-note').textContent.includes('not written as year-month-day'));
    expect(el('tableview-note').textContent).toMatch(/^1 row\(s\) have a due not written as year-month-day/);
  });
});

describe('the form to fill in', () => {
  it('adds a row with Ctrl+Enter, empties itself for the next, and asks for a required field first', async () => {
    await newView({ name: 'Add task', kind: 'form', heading: 'New task', note: 'One per line of work.', fields: ['title', 'status'] });
    await until(() => host().querySelector('.entry-form'));
    expect(host().querySelector('h3').textContent).toBe('New task');
    const title = host().querySelector('[data-field="title"]');
    const state = host().querySelector('[data-field="status"]');
    expect(host().querySelector('[data-field="id"]')).toBe(null);
    state.value = 'Doing';
    key(state, 'Enter', { ctrlKey: true });
    expect(await until(() => backend.calls.some((c) => c.command === 'plugin:dialog|message' && /Fill in title/.test(c.payload.message)))).toBe(true);
    expect(backend.rows('SELECT COUNT(*) FROM Tasks')).toEqual([[4]]);
    title.value = 'Plan';
    key(title, 'Enter', { ctrlKey: true });
    await until(() => backend.rows('SELECT COUNT(*) FROM Tasks')[0][0] === 5);
    expect(backend.rows('SELECT title, status FROM Tasks WHERE id = 5')).toEqual([['Plan', 'Doing']]);
    expect(await until(() => host().querySelector('[role="status"]')?.textContent === 'Row 5 added.')).toBe(true);
    expect(host().querySelector('[data-field="title"]').value).toBe('');
    expect(document.activeElement).toBe(host().querySelector('[data-field="title"]'));
  });
});

describe('the table renamed', () => {
  it('takes its views with it', async () => {
    await newView({ name: 'Board', kind: 'kanban', groupBy: 'status', titleColumn: 'title' });
    choose('Edit', 'Rename…');
    await until(dialogOpen);
    el('panel-body').querySelector('[data-field="name"]').value = 'Jobs';
    el('panel-confirm').click();
    await until(() => backend.rows("SELECT name FROM sqlite_master WHERE name = 'Jobs'").length === 1);
    await until(() => JSON.parse(backend.rows("SELECT body FROM _grt_objects WHERE kind = 'tableview'")[0][0]).table === 'Jobs');
    expect(JSON.parse(backend.rows("SELECT body FROM _grt_objects WHERE kind = 'tableview'")[0][0]).table).toBe('Jobs');
    await until(() => el('tableview-pick').value === 'Board');
    expect(el('tableview-pick').value).toBe('Board');
  });
});

describe('kept in a .odb', () => {
  it('writes the views where LibreOffice keeps settings it does not know, and opens them again with the table as it was', async () => {
    await newView({ name: 'Board', kind: 'kanban', groupBy: 'status', titleColumn: 'title' });
    await newView({ name: 'Due', kind: 'calendar', dateColumn: 'due', titleColumn: 'title' });
    backend.dialog.save.push('/home/me/tasks.odb');
    choose('File', 'Save As…');
    await until(dialogOpen);
    document.querySelector('[data-field="as"][value="odb"]').checked = true;
    el('panel-confirm').click();
    await until(() => backend.files.has('/home/me/tasks.odb'));
    const xml = new TextDecoder().decode(decodeBlock(backend.files.get('/home/me/tasks.odb')).bytes('content.xml'));
    expect(xml).toContain('db:data-source-setting-name="GRTTableViews"');
    expect(xml.match(/<db:data-source-setting-value>\{&quot;name&quot;/g)).toHaveLength(2);

    backend.dialog.open.push('/home/me/tasks.odb');
    backend.dialog.save.push('/home/me/again.sqlite');
    choose('File', 'Open…');
    await until(() => backend.databases.has('/home/me/again.sqlite'));
    await until(() => backend.rows("SELECT COUNT(*) FROM _grt_objects WHERE kind = 'tableview'")[0]?.[0] === 2);
    expect(backend.rows("SELECT name FROM _grt_objects WHERE kind = 'tableview' ORDER BY name")).toEqual([['Board'], ['Due']]);
    expect(backend.rows('SELECT title, status FROM Tasks ORDER BY id')).toEqual([['Write', 'To do'], ['Test', 'Doing'], ['Ship', 'To do'], ['Rest', null]]);
  });
});
