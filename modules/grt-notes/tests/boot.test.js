// @vitest-environment jsdom

/** Start the actual program and type into it. */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const indexHtml = readFileSync(join(here, '..', 'src', 'index.html'), 'utf8');

/**
 * The page as shipped, minus the module script, which vitest imports itself.
 */
function installPage() {
  const body = /<body>([\s\S]*)<\/body>/.exec(indexHtml)[1]
    .replace(/<script[\s\S]*?<\/script>/g, '');
  document.body.innerHTML = body;
}

/** A backend that keeps an archive and an index in memory. */
function fakeBackend() {
  const notes = new Map();
  const index = new Map();
  const folders = new Set(['/archive']);
  const calls = [];
  const vault = new Map();
  const writes = [];
  const packages = new Map();
  const messages = [];
  const clipboard = [];

  const invoke = vi.fn(async (command, payload, options) => {
    calls.push({ command, payload, options });

    switch (command) {
      case 'runtime_info':
        return { ephemeral: false, version: '0.1.0', initialFile: null, defaultRoot: '/archive' };
      case 'read_settings': return {};
      case 'write_settings': return true;
      case 'forget_settings': return undefined;

      case 'read_archive': {
        const notebooks = [...folders]
          .filter((path) => path !== '/archive' && path.split('/').length === 3)
          .map((path) => ({
            name: path.split('/').pop(),
            path,
            sections: [],
            pages: [...notes.keys()]
              .filter((notePath) => notePath.startsWith(`${path}/`))
              .map((notePath) => ({
                path: notePath,
                file: notePath.split('/').pop().replace(/\.grt$/, ''),
                modified: notes.get(notePath).modified,
              })),
          }));
        return { root: '/archive', notebooks };
      }

      case 'create_folder': folders.add(payload.path); return undefined;
      case 'rename_entry': return undefined;
      case 'delete_entry': notes.delete(payload.path); return undefined;

      case 'read_grt': {
        const held = notes.get(payload.path);
        if (!held) throw new Error(`no note at ${payload.path}`);
        return { parts: held.parts, resources: [] };
      }
      case 'write_grt':
        notes.set(payload.path, { parts: payload.parts, modified: 1 });
        return undefined;

      case 'index_state':
        return [...index.entries()].map(([path, row]) => ({ path, modified: row.modified }));
      case 'index_upsert': index.set(payload.path, payload); return undefined;
      case 'index_remove': index.delete(payload.path); return undefined;
      case 'index_dump':
        return [...index.values()].map((row) => ({
          path: row.path, title: row.title, body: row.body,
        }));
      case 'index_search': return [];
      case 'index_forget': index.clear(); return undefined;

      case 'write_file_atomic': {
        const path = decodeURIComponent(options.headers['x-grt-path']);
        vault.set(path, new TextDecoder().decode(payload));
        writes.push(path);
        return undefined;
      }
      case 'read_file': {
        if (!vault.has(payload.path)) throw new Error(`no file at ${payload.path}`);
        const held = vault.get(payload.path);
        return held instanceof Uint8Array ? held : new TextEncoder().encode(held);
      }
      case 'file_exists': return false;
      case 'clipboard_write': clipboard.push(payload.text); return undefined;
      case 'set_close_guard': case 'close_ack': case 'close_window': return null;
      case 'print_page': return null;
      case 'write_package': packages.set(decodeURIComponent(options.headers['x-grt-path']), payload); return undefined;

      case 'check_vault':
        if (!payload.path.startsWith('/home/me/Documents/')) throw new Error('GRT Notes opens vaults kept in /home/me/Documents or /home/me/Downloads.');
        return payload.path;
      case 'read_vault': {
        const root = payload.root;
        const pagesIn = (folder) => [...vault.keys()]
          .filter((path) => path.startsWith(`${folder}/`) && !path.slice(folder.length + 1).includes('/') && path.endsWith('.md'))
          .map((path) => ({ path, file: path.split('/').pop().replace(/\.md$/, ''), modified: 1 }));
        const top = [...new Set([...vault.keys()].filter((p) => p.startsWith(`${root}/`)).map((p) => p.slice(root.length + 1).split('/'))
          .filter((parts) => parts.length > 1).map((parts) => parts[0]))];
        return {
          root,
          vault: true,
          notebooks: [
            { name: root.split('/').pop(), path: root, sections: [], pages: pagesIn(root) },
            ...top.map((name) => ({ name, path: `${root}/${name}`, sections: [], pages: pagesIn(`${root}/${name}`) })),
          ],
        };
      }

      case 'plugin:dialog|open': return window.__PICK__?.open ?? null;
      case 'plugin:dialog|save': return window.__PICK__?.save ?? null;
      case 'plugin:dialog|message':
        if (payload.buttons) return window.__ANSWER__ ?? 'No';
        messages.push(payload.message);
        return 'Ok';

      default:
        if (command.startsWith('plugin:dialog|')) return null;
        throw new Error(`unexpected command ${command}`);
    }
  });

  const listeners = {};
  const listen = vi.fn(async (name, handler) => {
    listeners[name] = handler;
    return () => {};
  });

  return { invoke, listen, listeners, notes, index, calls, folders, vault, writes, packages, messages, clipboard };
}

/** Puts the caret at an offset inside a block, as clicking would. */
function caretAt(surface, blockId, offset) {
  const host = surface.querySelector(`[data-block="${blockId}"]`);
  const walker = document.createTreeWalker(host, 4 /** SHOW_TEXT. */);
  let node = walker.nextNode();
  let seen = 0;

  while (node) {
    if (seen + node.nodeValue.length >= offset) break;
    seen += node.nodeValue.length;
    node = walker.nextNode();
  }
  if (!node) { node = document.createTextNode(''); host.append(node); seen = offset; }

  const range = document.createRange();
  range.setStart(node, Math.min(offset - seen, node.nodeValue.length));
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Types a character the way the webview does: a beforeinput event. */
function type(surface, text) {
  const event = new window.InputEvent('beforeinput', {
    inputType: 'insertText',
    data: text,
    bubbles: true,
    cancelable: true,
  });
  surface.dispatchEvent(event);
}

const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });

/** Waits for a condition, bounded by the clock. */
async function until(predicate, ms = 5000) {
  const deadline = Date.now() + ms;
  for (let i = 0; Date.now() < deadline; i += 1) {
    if (predicate()) return true;
    await (i % 20 === 19 ? tick() : settle());
  }
  return predicate();
}

/** Waits for the program to finish starting. */
async function ready(extra = () => true) {
  // Startup is several awaits deep before there is anything to look at.
  for (let i = 0; i < 12; i += 1) await (i % 4 === 3 ? tick() : settle());

  let seen = -1;
  return until(() => {
    const calls = window.__TAURI_CALLS__?.length ?? 0;
    const quiet = calls === seen;
    seen = calls;
    return quiet && extra();
  });
}

let backend;

beforeEach(async () => {
  vi.resetModules();
  installPage();
  backend = fakeBackend();
  window.__TAURI__ = { core: { invoke: backend.invoke }, event: { listen: backend.listen } };

  await import('../src/js/main.js');
  await ready();
});

describe('the program starts', () => {
  it('asks the backend who it is and reads the archive', () => {
    const commands = backend.calls.map((c) => c.command);
    expect(commands).toContain('runtime_info');
    expect(commands).toContain('read_archive');
  });

  it('shows its version', () => {
    expect(document.getElementById('version').textContent).toBe('0.1.0');
  });

  it('creates a first note so there is somewhere to write', () => {
    expect(backend.notes.size).toBeGreaterThan(0);
  });

  it('draws something into the writing surface', () => {
    expect(document.querySelectorAll('#surface [data-block]').length).toBeGreaterThan(0);
  });
});

// The fault that shipped

describe('typing into the note', () => {
  it('puts the character in the document', async () => {
    const surface = document.getElementById('surface');
    const block = surface.querySelector('[data-block]');

    caretAt(surface, block.dataset.block, 0);
    type(surface, 'a');
    await settle();

    expect(surface.textContent).toContain('a');
  });

  it('types a whole word', async () => {
    const surface = document.getElementById('surface');

    for (const character of 'hello') {
      const block = surface.querySelector('[data-block]');
      const length = block.textContent.length;
      caretAt(surface, block.dataset.block, length);
      type(surface, character);
      await settle();
    }

    expect(surface.textContent).toBe('hello');
  });

  it('saves what was typed, without a Save button being pressed', async () => {
    const surface = document.getElementById('surface');
    const block = surface.querySelector('[data-block]');

    caretAt(surface, block.dataset.block, 0);
    type(surface, 'x');

    // Typing is collected briefly before the write.
    await new Promise((resolve) => { setTimeout(resolve, 900); });

    const written = [...backend.notes.values()].pop();
    const document_ = JSON.parse(written.parts['content/main.json']);
    const text = document_.blocks
      .flatMap((b) => (b.runs ?? []).map((r) => r.text))
      .join('');
    expect(text).toContain('x');
  });

  it('CANARY: nothing appears when nothing is typed', async () => {
    // Proof the assertions above are watching the right element.
    const surface = document.getElementById('surface');
    expect(surface.textContent).toBe('');
  });
});

describe('the title and the tags', () => {
  it('records a title, and keeps the note writable afterwards', async () => {
    const title = document.getElementById('note-title');
    title.value = 'Kant';
    title.dispatchEvent(new window.Event('input', { bubbles: true }));
    await settle();

    const surface = document.getElementById('surface');
    const block = surface.querySelector('[data-block]');
    caretAt(surface, block.dataset.block, 0);
    type(surface, 'z');
    await settle();

    expect(surface.textContent).toContain('z');
  });

  it('records tags', async () => {
    const tags = document.getElementById('note-tags');
    tags.value = '#kant, philosophy';
    tags.dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise((resolve) => { setTimeout(resolve, 200); });

    const written = [...backend.notes.values()].pop();
    const document_ = JSON.parse(written.parts['content/main.json']);
    expect(document_.tags).toEqual(['kant', 'philosophy']);
  });
});

describe('the toolbar', () => {
  it('inserts a to-do', async () => {
    const surface = document.getElementById('surface');
    const block = surface.querySelector('[data-block]');
    caretAt(surface, block.dataset.block, 0);

    document.getElementById('btn-todo').click();
    await settle();

    expect(surface.querySelector('.todo')).toBeTruthy();
  });

  it('turns bold on and shows it as on', async () => {
    const surface = document.getElementById('surface');
    const block = surface.querySelector('[data-block]');
    caretAt(surface, block.dataset.block, 0);

    document.getElementById('btn-bold').click();
    await settle();

    expect(document.getElementById('btn-bold').classList.contains('active')).toBe(true);
  });
});

describe('closing', () => {
  const textOf = (parts) => JSON.parse(parts['content/main.json']).blocks
    .flatMap((b) => (b.runs ?? []).map((r) => r.text)).join('');
  const called = (command) => backend.calls.filter((call) => call.command === command);
  const dialogOpen = () => !document.getElementById('overlay').classList.contains('hidden');

  function typeAtEnd(text) {
    const surface = document.getElementById('surface');
    for (const character of text) {
      const block = surface.querySelector('[data-block]');
      caretAt(surface, block.dataset.block, block.textContent.length);
      type(surface, character);
    }
  }

  it('CANARY: with nothing typed, closes at once and writes nothing', async () => {
    const writes = called('write_grt').length;
    await backend.listeners['grt://close-requested']();
    expect(called('close_window')).toHaveLength(1);
    expect(called('write_grt')).toHaveLength(writes);
  });

  it('holds the window while typing waits to be written', async () => {
    typeAtEnd('held');
    await settle();
    const guards = called('set_close_guard');
    expect(guards.at(-1).payload).toEqual({ held: true });
  });

  it('closing straight after typing writes the note first', async () => {
    typeAtEnd('last words');
    await settle();
    await backend.listeners['grt://close-requested']();
    const order = backend.calls.map((call) => call.command);
    expect(order).toContain('close_window');
    const lastWrite = called('write_grt').at(-1);
    expect(textOf(lastWrite.payload.parts)).toContain('last words');
    expect(order.lastIndexOf('write_grt')).toBeLessThan(order.indexOf('close_window'));
  });

  it('a note that cannot be written asks before closing, and Cancel keeps it open', async () => {
    const original = backend.invoke.getMockImplementation();
    backend.invoke.mockImplementation(async (command, payload, options) => {
      if (command === 'write_grt') throw new Error('disk full');
      return original(command, payload, options);
    });
    typeAtEnd('unsaved');
    await settle();
    const closing = backend.listeners['grt://close-requested']();
    await until(dialogOpen);
    expect(document.getElementById('panel-title').textContent).toBe('Close without saving?');
    document.querySelector('[data-choice="cancel"]').click();
    await closing;
    expect(called('close_window')).toHaveLength(0);
  });

  it('Close anyway closes a note that cannot be written', async () => {
    const original = backend.invoke.getMockImplementation();
    backend.invoke.mockImplementation(async (command, payload, options) => {
      if (command === 'write_grt') throw new Error('disk full');
      return original(command, payload, options);
    });
    typeAtEnd('lost');
    await settle();
    const closing = backend.listeners['grt://close-requested']();
    await until(dialogOpen);
    expect(document.getElementById('panel-body').textContent).toContain('disk full');
    document.querySelector('[data-choice="close"]').click();
    await closing;
    expect(called('close_window')).toHaveLength(1);
  });

  it('typing that arrives while the note is written is saved too', async () => {
    let release;
    const slow = new Promise((resolve) => { release = resolve; });
    const original = backend.invoke.getMockImplementation();
    let held = true;
    backend.invoke.mockImplementation(async (command, payload, options) => {
      if (command === 'write_grt' && held) { held = false; await slow; }
      return original(command, payload, options);
    });
    const before = called('write_grt').length;
    typeAtEnd('one');
    await until(() => called('write_grt').length > before, 2000);
    expect(held).toBe(false);
    typeAtEnd(' two');
    release();
    await until(() => [...backend.notes.values()].some((n) => textOf(n.parts).includes('one two')), 3000);
    const texts = [...backend.notes.values()].map((n) => textOf(n.parts));
    expect(texts.some((text) => text.includes('one two'))).toBe(true);
  });
});

describe('an Obsidian vault', () => {
  const DAILY = '---\nstatus: draft\ntags:\n  - Work\n---\n# Today\n\n> [!tip] Remember\n> Water the plants.\n\n- [ ] Call Ada\n- [ ] Read [[Plan|the plan]]\n\nA line\nand the next. %%hidden%%\n';
  const PLAN = 'Steps:\n\n1. Begin\n2. Finish\n';
  const dialogOpen = () => !document.getElementById('overlay').classList.contains('hidden');

  async function openVault() {
    backend.vault.set('/home/me/Documents/Vault/Daily.md', DAILY);
    backend.vault.set('/home/me/Documents/Vault/Projects/Plan.md', PLAN);
    window.__PICK__ = { open: '/home/me/Documents/Vault' };
    document.getElementById('btn-vault').click();
    await until(() => document.getElementById('note-title').value === 'Daily');
  }

  it('opens in place of the archive and writes nothing it was not asked to', async () => {
    await openVault();
    expect(document.getElementById('btn-vault').textContent).toBe('Close vault');
    const surface = document.getElementById('surface');
    expect(surface.querySelector('.callout-title').textContent).toBe('Remember');
    expect(surface.querySelectorAll('.todo')).toHaveLength(2);
    expect(surface.querySelector('.note-link').dataset.title).toBe('Plan');
    expect(surface.querySelector('.note-comment').textContent).toBe('%%hidden%%');
    expect(document.getElementById('note-tags').value).toBe('#work');
    expect(backend.writes).toEqual([]);
  });

  it('writes back only what was changed: a task ticked, a property set', async () => {
    await openVault();
    const box = document.querySelector('#surface [data-action="toggle-todo"]');
    box.click();
    await until(() => backend.writes.includes('/home/me/Documents/Vault/Daily.md'));
    expect(backend.vault.get('/home/me/Documents/Vault/Daily.md')).toBe(DAILY.replace('- [ ] Call Ada', '- [x] Call Ada'));

    document.getElementById('btn-properties').click();
    await until(dialogOpen);
    document.querySelector('[data-field="value_0"]').value = 'final';
    document.getElementById('panel-confirm').click();
    await until(() => backend.vault.get('/home/me/Documents/Vault/Daily.md').includes('status: final'));
    expect(backend.vault.get('/home/me/Documents/Vault/Daily.md'))
      .toBe(DAILY.replace('- [ ] Call Ada', '- [x] Call Ada').replace('status: draft', 'status: final'));
  });

  it('follows a link with an alias to the note it names', async () => {
    await openVault();
    document.querySelector('#surface .note-link').click();
    await until(() => document.getElementById('note-title').value === 'Plan');
    expect(document.querySelectorAll('#surface ol li')).toHaveLength(2);
  });

  it('says plainly that a folder outside Documents and Downloads cannot be opened', async () => {
    window.__PICK__ = { open: '/srv/elsewhere' };
    document.getElementById('btn-vault').click();
    await until(() => backend.messages.length > 0);
    expect(backend.messages[0]).toContain('Documents');
    expect(document.getElementById('btn-vault').textContent).toBe('Open vault');
  });

  it('prints the note open', async () => {
    await openVault();
    document.getElementById('btn-print').click();
    await until(() => document.getElementById('print-view')?.querySelector('.print-page'));
    expect(document.querySelector('#print-view .print-title').textContent).toBe('Daily');
    document.querySelector('#print-view [data-print="go"]').click();
    await until(() => backend.calls.some((c) => c.command === 'print_page'));
    document.querySelector('#print-view [data-print="close"]').click();
    await until(() => !document.getElementById('print-view'));
  });
});

describe('block references in a vault', () => {
  const ROOT = '/home/me/Documents/Refs';
  const KANT = `${ROOT}/Kant.md`;
  const ESSAY = `${ROOT}/Essay.md`;
  const surface = () => document.getElementById('surface');
  const title = () => document.getElementById('note-title').value;

  async function openVault(essay = 'See [[Kant#^a1]] and [[Kant#^gone]].\n\n![[Kant#^a1]]\n') {
    backend.vault.set(`${ROOT}/Essay.md`, essay);
    backend.vault.set(KANT, 'Pure reason. ^a1\n\nPractical reason.\n');
    window.__PICK__ = { open: ROOT };
    document.getElementById('btn-vault').click();
    await until(() => document.getElementById('btn-vault').textContent === 'Close vault');
    await until(() => title() !== '');
  }

  async function open(path, name) {
    document.querySelector(`.tree-row[data-path="${path}"]`).click();
    await until(() => title() === name);
  }

  /** Puts the caret in a block as a click does: the surface has the focus and the page hears the selection change. */
  function clickInto(blockId, offset) {
    surface().focus();
    caretAt(surface(), blockId, offset);
    document.dispatchEvent(new window.Event('selectionchange'));
  }

  /** Runs a command from Ctrl+K; the programs of earlier tests hear the keys too, and the newest palette is this program's. */
  async function runCommand(label) {
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    await until(() => document.querySelector('.grt-palette li'));
    const mine = [...document.querySelectorAll('.grt-palette')].pop();
    const item = [...mine.querySelectorAll('li')].find((li) => li.firstChild?.textContent === label);
    item.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }

  it('shows the block another note embeds, its id left out, and marks a link to a block that is gone', async () => {
    await openVault();
    await open(ESSAY, 'Essay');
    await until(() => surface().querySelector('.embed-shown p'));
    expect(surface().querySelector('.embed-shown p').textContent).toBe('Pure reason.');
    const [good, gone] = surface().querySelectorAll('.note-link');
    expect(good.className).toBe('note-link');
    expect(gone.className).toBe('note-link broken');
    expect(backend.writes).toEqual([]);
  });

  it('counts the block references in what links to the note', async () => {
    await openVault();
    await open(KANT, 'Kant');
    await until(() => document.querySelector('#backlink-list .backlink-blocks'));
    expect(document.querySelector('#backlink-list .backlink').textContent).toBe('Essay 2 blocks');
  });

  it('goes to the block a link names, and to the original of an embed', async () => {
    await openVault();
    await open(ESSAY, 'Essay');
    await until(() => surface().querySelector('.embed-shown p'));
    surface().querySelector('.note-link').click();
    await until(() => title() === 'Kant' && surface().querySelector('.block-reached'));
    expect(surface().querySelector('.block-reached').textContent).toBe('Pure reason. ^a1');

    await open(ESSAY, 'Essay');
    await until(() => surface().querySelector('.embed-head[data-action]'));
    surface().querySelector('.embed-head').click();
    await until(() => title() === 'Kant' && surface().querySelector('.block-reached'));
    expect(surface().querySelector('.block-reached').textContent).toBe('Pure reason. ^a1');
  });

  it('copies a reference to the block at the caret, giving it an id written into the file', async () => {
    await openVault();
    await open(KANT, 'Kant');
    const second = [...surface().querySelectorAll('[data-block]')].find((n) => n.textContent === 'Practical reason.');
    clickInto(second.dataset.block, 3);
    expect(document.activeElement).toBe(surface());
    await runCommand('Copy a reference to this block');
    await until(() => backend.clipboard.length > 0);
    const [reference] = backend.clipboard;
    expect(reference).toMatch(/^\[\[Kant#\^[a-z0-9]{6}\]\]$/);
    const id = reference.slice('[[Kant#^'.length, -2);
    await until(() => backend.writes.includes(KANT));
    expect(backend.vault.get(KANT)).toBe(`Pure reason. ^a1\n\nPractical reason. ^${id}\n`);

    // The same block asked again keeps its id, and an embed is copied as Obsidian writes it.
    clickInto(second.dataset.block, 1);
    await runCommand('Copy an embed of this block');
    await until(() => backend.clipboard.length > 1);
    expect(backend.clipboard[1]).toBe(`![[Kant#^${id}]]`);
  });

  it('shows the new text of a block once its note is changed and saved', async () => {
    await openVault();
    await open(KANT, 'Kant');
    const first = [...surface().querySelectorAll('[data-block]')].find((n) => n.textContent === 'Pure reason. ^a1');
    caretAt(surface(), first.dataset.block, 4);
    type(surface(), 'X');
    await settle();
    await open(ESSAY, 'Essay');
    await until(() => surface().querySelector('.embed-shown p')?.textContent === 'PureX reason.');
    expect(backend.vault.get(KANT)).toContain('PureX reason. ^a1');
  });

  it('reads the notes it shows again when the window comes back, as another program may have changed them', async () => {
    await openVault();
    await open(ESSAY, 'Essay');
    await until(() => surface().querySelector('.embed-shown p'));
    backend.vault.set(KANT, 'Pure reason, revised. ^a1\n');
    window.dispatchEvent(new window.Event('focus'));
    await until(() => surface().querySelector('.embed-shown p')?.textContent === 'Pure reason, revised.');
    expect(backend.writes).toEqual([]);
  });

  it('shows a note that embeds itself once, and says so', async () => {
    await openVault('Loop ^me\n\n![[Essay]]\n\n![[#^me]]\n');
    await open(ESSAY, 'Essay');
    await until(() => surface().querySelectorAll('.embed-shown').length === 2);
    const [whole, block] = surface().querySelectorAll('.embed-shown');
    expect(whole.textContent).toBe('Essay (shown inside itself, so not again)');
    expect(block.querySelector('p').textContent).toBe('Loop');
  });

  describe('highlights of a PDF', () => {
    const PDF = '/home/me/Downloads/kant.pdf';

    async function kantPdf({ annotate = true } = {}) {
      const { PDFDocument, StandardFonts, PDFName, PDFHexString } = await import('../src/vendor/pdf-lib.esm.js');
      const doc = await PDFDocument.create();
      doc.setTitle('Critique of Practical Reason');
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const page = doc.addPage([400, 400]);
      const line = 'The categorical imperative is a rule.';
      page.drawText(line, { x: 50, y: 300, size: 12, font });
      if (annotate) {
        const x0 = 50 + font.widthOfTextAtSize('The ', 12);
        const x1 = x0 + font.widthOfTextAtSize('categorical imperative', 12);
        const ref = doc.context.register(doc.context.obj({
          Type: 'Annot', Subtype: 'Highlight', Rect: [x0, 297, x1, 311], QuadPoints: [x0, 311, x1, 311, x0, 297, x1, 297], Contents: PDFHexString.fromText('Kant’s main idea'),
        }));
        page.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
      }
      return doc.save({ useObjectStreams: false });
    }

    it('makes a note of them beside the note open, a quote and its page for each', async () => {
      await openVault();
      await open(KANT, 'Kant');
      backend.vault.set(PDF, await kantPdf());
      window.__PICK__ = { open: PDF };
      await runCommand('Import Highlights from PDF…');
      const made = `${ROOT}/Critique of Practical Reason.md`;
      await until(() => backend.writes.includes(made), 10_000);
      expect(backend.vault.get(made)).toBe('> categorical imperative (kant.pdf, p. 1)\n\nKant’s main idea\n');
      await until(() => title() === 'Critique of Practical Reason');
      expect(document.getElementById('toast').textContent).toBe('1 highlight or note from kant.pdf');
      const dialog = backend.calls.find((c) => c.command === 'plugin:dialog|open' && c.payload.options.title === 'Import Highlights from PDF');
      expect(dialog.payload.options.filters).toEqual([{ name: 'PDF', extensions: ['pdf', 'PDF'] }]);
    });

    it('says so when the PDF keeps none, or is no PDF, and makes no note', async () => {
      await openVault();
      backend.vault.set(PDF, await kantPdf({ annotate: false }));
      window.__PICK__ = { open: PDF };
      await runCommand('Import Highlights from PDF…');
      await until(() => backend.messages.length > 0, 10_000);
      expect(backend.messages.pop()).toMatch(/^kant\.pdf keeps no highlights or notes as annotations\./);
      backend.vault.set(PDF, new TextEncoder().encode('just text'));
      await runCommand('Import Highlights from PDF…');
      await until(() => backend.messages.length > 0, 10_000);
      expect(backend.messages.pop()).toBe('kant.pdf: This file is not a PDF.');
      expect(backend.writes).toEqual([]);
    });
  });
});

describe('writing mode', () => {
  const surface = () => document.getElementById('surface');

  /**
   * Runs a command from Ctrl+K in the newest palette, this program's. The palettes of earlier tests' programs are closed
   * with Escape before, not after, which would close the dialog the command opens.
   */
  async function runCommand(label) {
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    await until(() => document.querySelector('.grt-palette li'));
    const mine = [...document.querySelectorAll('.grt-palette')].pop();
    const item = [...mine.querySelectorAll('li')].find((li) => li.firstChild?.textContent === label);
    item.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  }

  it('shows the note alone, counts the words of the session against a goal, and keeps the goal out of the note', async () => {
    const block = surface().querySelector('[data-block]');
    caretAt(surface(), block.dataset.block, 0);
    type(surface(), 'three words here');
    await settle();
    expect(document.getElementById('writing-goal').textContent).toBe('');

    await runCommand('Word goal…');
    await until(() => !document.getElementById('overlay').classList.contains('hidden'));
    document.querySelector('[data-field="goal"]').value = '5';
    document.getElementById('panel-confirm').click();
    await until(() => document.getElementById('writing-goal').textContent !== '');
    expect(document.getElementById('writing-goal').textContent).toBe('3 of 5 words this session');
    const stored = backend.calls.filter((c) => c.command === 'write_settings').at(-1).payload.settings;
    expect(stored.writing).toMatchObject({ goal: 5, goalOf: 'session' });

    await runCommand('Writing mode');
    expect(document.body.classList.contains('writing-mode')).toBe(true);
    expect(document.querySelector('.writing-strip')).not.toBeNull();
    caretAt(surface(), surface().querySelector('[data-block]').dataset.block, 0);
    type(surface(), 'and two ');
    await settle();
    expect(document.getElementById('writing-goal').textContent).toBe('5 of 5 words this session, goal reached');

    surface().focus();
    surface().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(document.body.classList.contains('writing-mode')).toBe(false);

    await new Promise((resolve) => { setTimeout(resolve, 900); });
    const written = [...backend.notes.values()].pop();
    expect(JSON.stringify(written.parts)).not.toMatch(/goal|writing/);
  });
});
