// @vitest-environment jsdom

/** The menus in Base's order, Help's entries, Options, the bars, and safe mode. */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sqliteBackend, boot, until, choose, menuLabels, dialogOpen } from './sqlite-backend.js';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'src', 'index.html'), 'utf8');
const el = (id) => document.getElementById(id);

let backend;
beforeEach(async () => {
  sessionStorage.clear();
  backend = sqliteBackend();
  await boot(backend, html);
});

const written = () => backend.calls.filter((c) => c.command === 'write_settings').at(-1)?.payload.settings;

describe('the menu bar', () => {
  it('lists Base\'s menus in Base\'s order, with Window before Help', () => {
    expect([...document.querySelectorAll('#menubar > button')].map((b) => b.textContent)).toEqual(['File', 'Edit', 'View', 'Insert', 'Tools', 'Window', 'Help']);
    expect(menuLabels('Help')).toEqual(['GRT Tables Help', 'What\'s This?', 'Show Tip of the Day', 'Search Commands', 'Restart in Safe Mode…', 'License Information', 'About GRT Tables']);
    expect(menuLabels('Tools')).toEqual(expect.arrayContaining(['Customize…', 'Options…']));
  });

  it('Window › Close Tab is Base\'s Close Window, and closes this tab', async () => {
    const { Tabs } = await import('../src/js/core/tabs.js');
    expect(new Tabs().menu().items.find((i) => i.label === 'Close Tab').aliases).toContain('Close Window');
    choose('Window', 'Close Tab');
    await until(() => backend.calls.some((c) => c.command === 'tab_close'));
    expect(backend.calls.find((c) => c.command === 'tab_close').payload).toEqual({ label: 'main' });
  });
});

describe('View › Toolbars and Status Bar', () => {
  it('hide and show the bars, and the choice is kept in the settings', async () => {
    choose('View', 'Toolbars', 'Standard');
    expect(el('toolbar-standard').classList.contains('hidden')).toBe(true);
    await until(() => written());
    expect(written().bars).toMatchObject({ standard: false, form: true, status: true });
    choose('View', 'Toolbars', 'Form Navigation');
    choose('View', 'Status Bar');
    expect(el('form-navigation').classList.contains('hidden')).toBe(true);
    expect(el('statusbar').classList.contains('hidden')).toBe(true);
    choose('View', 'Toolbars', 'Standard');
    expect(el('toolbar-standard').classList.contains('hidden')).toBe(false);
  });

  it('CANARY: the bars are shown at first', () => {
    for (const id of ['toolbar-standard', 'form-navigation', 'statusbar']) expect(el(id).classList.contains('hidden')).toBe(false);
  });
});

describe('Help', () => {
  it('What\'s This? says what the next button clicked is, instead of doing it', async () => {
    choose('Help', 'What\'s This?');
    const before = backend.calls.length;
    el('btn-print').click();
    const bubble = document.querySelector('.whats-this-bubble');
    expect(bubble.textContent).toBe('Print (Ctrl+P)');
    expect(backend.calls.length).toBe(before);
    expect(document.body.classList.contains('whats-this')).toBe(false);
  });

  it('Show Tip of the Day shows a tip, and the next one after it', async () => {
    choose('Help', 'Show Tip of the Day');
    await until(dialogOpen);
    const first = el('panel-body').textContent;
    expect(first).toMatch(/read-only until Allow changes/);
    document.querySelector('[data-choice="next"]').click();
    await until(() => el('panel-body').textContent !== first);
    expect(el('panel-body').textContent).toMatch(/Tip 2 of/);
    document.querySelector('[data-choice="ok"]').click();
    await until(() => !dialogOpen());
  });

  it('License Information and About open their panels', async () => {
    choose('Help', 'License Information');
    await until(dialogOpen);
    expect(el('panel-title').textContent).toBe('Licences');
    expect(el('panel-body').textContent).toContain('SQLite');
    el('panel-cancel').click();
    await until(() => !dialogOpen());
    choose('Help', 'About GRT Tables');
    await until(dialogOpen);
    expect(el('panel-title').textContent).toBe('About GRT Tables');
    expect(el('panel-body').textContent).toContain('0.9.0');
  });

  it('Restart in Safe Mode asks, then keeps the choice and the database for the tab\'s restart', async () => {
    backend.dialog.answer = 'No';
    choose('Help', 'Restart in Safe Mode…');
    await until(() => backend.calls.some((c) => c.command === 'plugin:dialog|message'));
    expect(sessionStorage.getItem('grt:tables:safe')).toBe(null);
    backend.dialog.answer = 'Yes';
    choose('Help', 'Restart in Safe Mode…');
    await until(() => sessionStorage.getItem('grt:tables:safe') === '1');
    expect(backend.calls.filter((c) => c.command === 'plugin:dialog|message').at(-1).payload.message).toMatch(/reads none of its settings/);
  });
});

describe('safe mode', () => {
  beforeEach(async () => {
    sessionStorage.setItem('grt:tables:safe', '1');
    backend = sqliteBackend();
    await boot(backend, html);
  });

  it('reads no settings, writes none, says so, and keeps a new database in memory', async () => {
    expect(backend.calls.some((c) => c.command === 'read_settings')).toBe(false);
    expect(el('ephemeral').classList.contains('hidden')).toBe(false);
    expect(el('ephemeral').textContent).toMatch(/Safe mode/);
    choose('View', 'Status Bar');
    el('btn-new').click();
    await until(() => backend.calls.filter((c) => c.command === 'create_database').length === 2);
    expect(backend.calls.filter((c) => c.command === 'create_database').at(-1).payload.path).toBe(null);
    expect(backend.calls.some((c) => c.command === 'plugin:dialog|save')).toBe(false);
    expect(backend.calls.some((c) => c.command === 'write_settings')).toBe(false);
  });

  it('is left by the same entry', async () => {
    choose('Help', 'Restart in Safe Mode…');
    await until(() => sessionStorage.getItem('grt:tables:safe') === null);
    expect(backend.calls.filter((c) => c.command === 'plugin:dialog|message').at(-1).payload.message).toMatch(/as usual/);
  });
});

describe('View › Sort and Refresh Tables', () => {
  it('Refresh Tables reads the list again, and the sorts order it', async () => {
    backend.exec('CREATE TABLE "beta" ("x"); CREATE TABLE "Alpha" ("x"); CREATE TABLE "gamma" ("x");');
    choose('View', 'Refresh Tables');
    const names = () => [...document.querySelectorAll('#table-list [data-table]')].map((b) => b.dataset.table);
    await until(() => names().length === 3);
    expect(names()).toEqual(['Alpha', 'beta', 'gamma']);
    choose('View', 'Sort Descending');
    expect(names()).toEqual(['gamma', 'beta', 'Alpha']);
    choose('View', 'Sort Ascending');
    expect(names()).toEqual(['Alpha', 'beta', 'gamma']);
  });
});

describe('Tools › Options and Customize', () => {
  it('Options sets the rows on a page, and Forget asks the backend to remove the settings', async () => {
    backend.exec('CREATE TABLE "t" ("id" INTEGER PRIMARY KEY, "v" TEXT);');
    for (let i = 0; i < 60; i += 1) backend.exec(`INSERT INTO "t" ("v") VALUES ('r${i}');`);
    choose('View', 'Refresh Tables');
    await until(() => el('page-label').textContent.includes('60 row'));
    expect(el('page-label').textContent).toContain('page 1 of 1');
    choose('Tools', 'Options…');
    await until(dialogOpen);
    expect(el('panel-title').textContent).toBe('Options');
    document.querySelector('[data-field="pageSize"]').value = '25';
    el('panel-confirm').click();
    await until(() => written()?.pageSize === 25);
    await until(() => el('page-label').textContent.includes('page 1 of 3'));
    expect(backend.calls.filter((c) => c.command === 'table_page').at(-1).payload.limit).toBe(25);
    choose('Tools', 'Options…');
    await until(dialogOpen);
    document.querySelector('[data-field="forget"]').checked = true;
    el('panel-confirm').click();
    await until(() => backend.calls.some((c) => c.command === 'forget_settings'));
  });

  it('Customize opens the shortcuts', async () => {
    choose('Tools', 'Customize…');
    await until(dialogOpen);
    expect(el('panel-title').textContent).toBe('Customize');
    expect(el('panel-body').textContent).toContain('Options…');
  });
});
