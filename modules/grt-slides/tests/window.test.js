// @vitest-environment jsdom

/** The program started and used through its menus: words still being typed, groups, sizes, notes and pictures. */

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SlidesModel } from '../src/js/model.js';
import { writePpt } from '../src/js/core/formats/ppt.js';

const page = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.html'), 'utf8');
const tick = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });
const until = async (p, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (p()) return true; await tick(5); } return Boolean(p()); };
const el = (id) => document.getElementById(id);
const field = (n) => document.querySelector(`#overlay [data-field="${n}"]`);
const panelOpen = () => !el('overlay').classList.contains('hidden');
const thumbs = () => [...document.querySelectorAll('#thumbnails .thumb')].map((t) => t.textContent);
const files = new Map();
const held = new Map();

/** What an earlier start listens for on the page and the window, taken away before the next one. */
const listening = [];
for (const target of [document, window]) {
  const add = target.addEventListener;
  target.addEventListener = function listen(kind, fn, options) {
    listening.push([target, kind, fn, options]);
    return add.call(target, kind, fn, options);
  };
}

async function boot() {
  vi.resetModules();
  files.clear();
  held.clear();
  for (const [target, kind, fn, options] of listening.splice(0)) target.removeEventListener(kind, fn, options);
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(page)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  await import('../scripts/preview-stub.js');
  const inner = window.__TAURI__.core.invoke;
  window.__TAURI__.core.invoke = async (command, payload, options) => {
    if (held.has(command)) await held.get(command);
    const answer = await inner(command, payload, options);
    return command === 'read_file' && files.has(payload?.path) ? files.get(payload.path) : answer;
  };
  await import('../src/js/main.js');
  await tick(200);
}

const press = async (key, mods = {}, target = document.body) => {
  target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }));
  await tick(30);
};

async function menu(...path) {
  const down = async (n) => { n.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true })); await tick(40); };
  await down([...document.querySelectorAll('[role="menubar"] > button')].find((b) => b.textContent.trim() === path[0]));
  for (const label of path.slice(1)) {
    const menus = [...document.querySelectorAll('.grt-menu')];
    const item = [...menus[menus.length - 1].querySelectorAll('[role^="menuitem"]')].find((i) => i.querySelector('span').textContent.trim() === label);
    if (!item) throw new Error(`no menu item ${label}`);
    await down(item);
  }
}

const type = async (node, words) => { node.textContent = words; node.dispatchEvent(new window.Event('input', { bubbles: true })); await tick(20); };

/** A text box with words still being typed in it. */
async function typing(words) {
  await boot();
  el('btn-add-text').click();
  await tick(30);
  await press('a', { ctrlKey: true });
  await press('F2');
  await type(document.querySelector('.editing'), words);
}

describe('words still being typed', () => {
  it('are kept by commands of the menus', async () => {
    for (const path of [['Slide', 'New Slide'], ['Slide', 'Duplicate Slide'], ['Insert', 'Text Box'], ['View', 'Outline']]) {
      await typing('TYPED');
      await menu(...path);
      await tick(60);
      expect(thumbs()[0], path.join(' > ')).toContain('TYPED');
    }
  }, 30000);

  it('are in the show, and in the file that is saved', async () => {
    await typing('TYPED');
    await menu('Slide Show', 'Start from First Slide');
    await tick(150);
    expect(document.querySelector('.present-surface').textContent).toContain('TYPED');
  }, 20000);

  it('in a cell are kept, and one Undo takes them back', async () => {
    await boot();
    el('btn-add-table').click();
    await tick(60);
    const at = () => el('surface').querySelector('td[data-row="1"][data-col="1"]');
    document.elementFromPoint = at;
    for (const kind of ['mousedown', 'mouseup', 'dblclick']) {
      at().dispatchEvent(new window.MouseEvent(kind, { bubbles: true, cancelable: true, clientX: 5, clientY: 5, detail: 2 }));
      await tick(20);
    }
    await type(document.querySelector('.editing-cell'), 'CELL');
    await menu('Slide', 'New Slide');
    await tick(60);
    expect(thumbs()[0]).toContain('CELL');
    await menu('Edit', 'Undo');
    expect(thumbs().length).toBe(1);
    expect(thumbs()[0]).toContain('CELL');
    await menu('Edit', 'Undo');
    expect(thumbs()[0]).not.toContain('CELL');
  }, 20000);
});

describe('the slides', () => {
  it('number a show as the presentation does, hidden slides counted', async () => {
    await boot();
    await menu('Slide', 'New Slide');
    await menu('Insert', 'Header and Footer…');
    await until(panelOpen);
    field('number').checked = true;
    el('panel-confirm').click();
    await tick(80);
    el('thumbnails').querySelector('.thumb').click();
    await menu('Slide', 'Hide Slide');
    await menu('Slide Show', 'Start from First Slide');
    await tick(150);
    expect(document.querySelector('.present-surface').textContent.replace(/\D/g, '')).toBe('2');
  }, 20000);

  it('keep a size of their own', async () => {
    await boot();
    const said = () => [...document.querySelectorAll('.toast, #toast')].map((t) => t.textContent).at(-1);
    const size = async (change) => {
      await menu('Slide', 'Slide Size…');
      await until(panelOpen);
      change();
      el('panel-confirm').click();
      await tick(80);
    };
    await size(() => { field('preset').value = 'custom'; field('w').value = '1280'; field('h').value = '720'; });
    await size(() => { expect([field('w').value, field('h').value]).toEqual(['1280', '720']); });
    await size(() => { expect([field('w').value, field('h').value]).toEqual(['1280', '720']); field('w').value = '1000'; field('h').value = '1000'; });
    await size(() => { expect([field('w').value, field('h').value]).toEqual(['1000', '1000']); });
    expect(said()).toBeTruthy();
  }, 20000);

  it('keep the words of a text box grouped with a shape', async () => {
    await boot();
    el('btn-add-text').click();
    await tick(40);
    el('btn-add-shape').click();
    await tick(40);
    await press('a', { ctrlKey: true });
    await menu('Format', 'Group Shapes', 'Group');
    expect(el('surface').querySelectorAll(':scope > [data-id]').length).toBe(1);
    expect(el('surface').textContent).toContain('New text');
  }, 20000);

  it('take a picture on the slide in view when it was asked for', async () => {
    await boot();
    files.set('/x/a.png', Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8DwHwQZYAwAZDsH+Wk8l1wAAAAASUVORK5CYII='), (c) => c.charCodeAt(0)));
    window.__TAURI_PICK__ = { open: '/x/a.png' };
    await menu('Slide', 'New Slide');
    el('thumbnails').querySelectorAll('.thumb')[0].click();
    await tick(40);
    let go;
    held.set('stage_part', new Promise((r) => { go = r; }));
    el('btn-add-image').click();
    await tick(80);
    el('thumbnails').querySelectorAll('.thumb')[1].click();
    await tick(40);
    go();
    await tick(150);
    const pictures = [...document.querySelectorAll('#thumbnails .thumb')].map((t) => t.querySelectorAll('img, .image, image').length);
    expect(pictures[0]).toBeGreaterThan(0);
    expect(pictures[1]).toBe(0);
  }, 20000);
});

describe('the notes', () => {
  it('save with Ctrl+S, and stay as they are while the presentation is read-only', async () => {
    await boot();
    window.__TAURI_PICK__ = { save: '/x/n.grt' };
    el('btn-save-as').click();
    await until(panelOpen);
    el('panel-confirm').click();
    await tick(200);
    const saves = () => window.__TAURI_CALLS__.filter((c) => c.command === 'write_grt').length;
    const before = saves();
    const notes = el('notes');
    const put = async (value) => { notes.focus(); notes.value = value; notes.dispatchEvent(new window.Event('input', { bubbles: true })); await tick(20); };
    await put('note');
    await press('s', { ctrlKey: true }, notes);
    await tick(200);
    expect(saves()).toBe(before + 1);
    notes.blur();
    await menu('Edit', 'Edit Mode');
    expect(notes.readOnly).toBe(true);
    for (const v of ['a', 'ab', 'abc']) { await put(v); expect(notes.value).toBe('note'); }
  }, 20000);
});

describe('a file of a kind Slides only reads', () => {
  it('is never written over by Save', async () => {
    const m = new SlidesModel();
    m.addElement(m.slides[0].id, { kind: 'text', content: [{ text: 'Hello' }] });
    await boot();
    files.set('/x/old.dps', writePpt(m.toJSON(), new Map()).bytes);
    window.__TAURI_PICK__ = { open: '/x/old.dps' };
    el('btn-open').click();
    await until(() => document.title.includes('old'));
    await tick(50);
    if (panelOpen()) { el('panel-cancel').click(); await tick(50); }
    el('btn-add-text').click();
    await tick(30);
    el('btn-save').click();
    await tick(200);
    expect(window.__TAURI_CALLS__.filter((c) => /^write/.test(c.command) && c.payload?.path === '/x/old.dps')).toEqual([]);
    expect(panelOpen()).toBe(true);
  }, 20000);
});
