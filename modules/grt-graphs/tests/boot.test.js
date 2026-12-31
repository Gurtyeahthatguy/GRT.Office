// @vitest-environment jsdom

/** Start the actual program and use it. */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const indexHtml = readFileSync(join(here, '..', 'src', 'index.html'), 'utf8');

function installPage() {
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(indexHtml)[1]
    .replace(/<script[\s\S]*?<\/script>/g, '');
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

async function boot() {
  vi.resetModules();
  installPage();
  await import('../scripts/preview-stub.js');
  await import('../src/js/main.js');
  await ready();
}

const commands = () => (window.__TAURI_CALLS__ ?? []).map((c) => c.command);
const el = (id) => document.getElementById(id);
const nodes = () => el('canvas').querySelectorAll('g.node');
const edges = () => el('canvas').querySelectorAll('path.edge');

/** A whole drag: press on `target`, move by (dx, dy), release. */
async function drag(target, dx, dy, from = { x: 400, y: 300 }) {
  target.dispatchEvent(new window.MouseEvent('mousedown', {
    bubbles: true, button: 0, clientX: from.x, clientY: from.y,
  }));
  await settle();

  // More than one move, because the model applies each as a delta against
  // what it has already applied, and one move would never exercise that.
  for (const step of [0.5, 1]) {
    window.dispatchEvent(new window.MouseEvent('mousemove', {
      bubbles: true, clientX: from.x + dx * step, clientY: from.y + dy * step,
    }));
  }
  window.dispatchEvent(new window.MouseEvent('mouseup', {
    bubbles: true, clientX: from.x + dx, clientY: from.y + dy,
  }));
  await settle();
}

/** Drags from a port to a node, which is how a link is made. */
async function connect(port, target) {
  port.dispatchEvent(new window.MouseEvent('mousedown', {
    bubbles: true, button: 0, clientX: 100, clientY: 100,
  }));
  window.dispatchEvent(new window.MouseEvent('mousemove', {
    bubbles: true, clientX: 300, clientY: 300,
  }));

  const real = document.elementFromPoint;
  document.elementFromPoint = () => target;
  try {
    window.dispatchEvent(new window.MouseEvent('mouseup', {
      bubbles: true, clientX: 300, clientY: 300,
    }));
    await settle();
  } finally {
    document.elementFromPoint = real;
  }
}

beforeEach(async () => { await boot(); });

describe('the program starts', () => {
  it('asks the backend who it is', () => {
    expect(commands()).toContain('runtime_info');
  });

  it('says the diagram is empty, and says so on the canvas too', () => {
    expect(el('status').textContent).toMatch(/0 nodes • 0 links/);
    expect(el('empty-state').classList.contains('hidden')).toBe(false);
  });

  it('CANARY: an empty diagram draws no nodes', () => {
    expect(nodes().length).toBe(0);
  });
});

describe('nodes', () => {
  it('adds one, and it reaches the canvas', async () => {
    el('btn-add').click();
    await settle();

    expect(nodes().length).toBe(1);
    expect(el('status').textContent).toMatch(/1 node • 0 links/);
    expect(el('empty-state').classList.contains('hidden')).toBe(true);
  });

  it('selects what it has just added', async () => {
    el('btn-add').click();
    await settle();

    expect(el('status').textContent).toMatch(/1 selected/);
    expect(el('btn-delete').disabled).toBe(false);
    expect(nodes()[0].classList.contains('selected')).toBe(true);
  });

  it('deletes the selection', async () => {
    el('btn-add').click();
    await settle();
    el('btn-delete').click();
    await settle();

    expect(nodes().length).toBe(0);
  });

  it('is not deletable with nothing selected', () => {
    expect(el('btn-delete').disabled).toBe(true);
  });
});

describe('the drag that did nothing', () => {
  it('moves a node, and the node ends up somewhere else', async () => {
    el('btn-add').click();
    await settle();

    const x = nodes()[0].querySelector('path').getAttribute('d');

    await drag(nodes()[0], 120, 90);

    const moved = nodes()[0].querySelector('path').getAttribute('d');
    expect(moved).not.toBe(x);
    expect(el('status').textContent).toMatch(/unsaved changes/);
  });

  it('is ONE entry in the undo stack, not one per mouse event', async () => {
    el('btn-add').click();
    await settle();

    const before = nodes()[0].querySelector('rect, ellipse, polygon, path');
    const start = before.getAttribute('x') ?? before.getAttribute('cx');

    await drag(nodes()[0], 120, 90);
    el('btn-undo').click();
    await settle();

    const back = nodes()[0].querySelector('rect, ellipse, polygon, path');
    expect(back.getAttribute('x') ?? back.getAttribute('cx')).toBe(start);
  });

  it('a click that does not move the node records nothing', async () => {
    el('btn-add').click();
    await settle();
    el('btn-undo').click();      // undo the node itself.
    await settle();
    el('btn-redo').click();
    await settle();

    const node = nodes()[0];
    node.dispatchEvent(new window.MouseEvent('mousedown', {
      bubbles: true, button: 0, clientX: 400, clientY: 300,
    }));
    window.dispatchEvent(new window.MouseEvent('mouseup', {
      bubbles: true, clientX: 400, clientY: 300,
    }));
    await settle();

    // Nothing was moved, so redo must still be spent and undo must still hold
    // only the node's creation.
    el('btn-undo').click();
    await settle();
    expect(nodes().length).toBe(0);
  });
});

describe('sizing with the pointer', () => {
  const press = (node, x, y) => node.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: x, clientY: y }));
  const drop = (x, y) => {
    for (const kind of ['mousemove', 'mouseup']) window.dispatchEvent(new window.MouseEvent(kind, { bubbles: true, clientX: x, clientY: y }));
  };

  it('gives a node handles on its sides as well as its corners, apart from the ports', async () => {
    el('btn-add').click();
    await settle();
    const names = [...el('canvas').querySelectorAll('.handle')].map((h) => h.dataset.handle).sort();
    expect(names).toEqual(['e', 'n', 'ne', 'nw', 's', 'se', 'sw', 'w']);
    const side = el('canvas').querySelector('.handle[data-handle="e"]');
    const port = el('canvas').querySelector('.port[data-port="right"]');
    expect(Number(port.getAttribute('cx')) - Number(side.getAttribute('x'))).toBeGreaterThan(15);
    const right = Number(side.getAttribute('x'));
    press(side, right + 5, 100);
    drop(right + 65, 100);
    await settle();
    expect(Number(el('canvas').querySelector('.handle[data-handle="e"]').getAttribute('x'))).toBeGreaterThan(right + 30);
  });

  it('passes the presses on the handles over the canvas to the drawing layer', async () => {
    const handle = document.createElement('div');
    handle.className = 'handle handle-se';
    Object.assign(handle.dataset, { handle: 'se', id: 'nothing' });
    el('draw-overlay').append(handle);
    let landed = null;
    const { DrawLayer } = await import('../src/js/core/draw/layer.js');
    const down = DrawLayer.prototype.down;
    DrawLayer.prototype.down = function seen(event) { landed = event.target; };
    try { press(handle, 5, 5); } finally { DrawLayer.prototype.down = down; handle.remove(); }
    expect(landed).toBe(handle);
  });
});

describe('connecting two nodes', () => {
  it('drags from a port to another node and makes a link', async () => {
    el('btn-add').click();
    await settle();
    el('btn-add').click();
    await settle();
    expect(nodes().length).toBe(2);

    const port = el('canvas').querySelector('.port');
    expect(port).toBeTruthy();

    await connect(port, nodes()[0]);

    expect(el('status').textContent).toMatch(/1 link/);
    expect(edges().length).toBe(1);
  });

  it('deleting a node takes its links with it, and undo brings both back', async () => {
    el('btn-add').click();
    await settle();
    el('btn-add').click();
    await settle();

    await connect(el('canvas').querySelector('.port'), nodes()[0]);
    expect(edges().length).toBe(1);

    nodes()[0].dispatchEvent(new window.MouseEvent('mousedown', {
      bubbles: true, button: 0, clientX: 300, clientY: 300,
    }));
    window.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    await settle();
    el('btn-delete').click();
    await settle();

    expect(nodes().length).toBe(1);
    expect(edges().length).toBe(0);

    el('btn-undo').click();
    await settle();
    expect(nodes().length).toBe(2);
    expect(edges().length).toBe(1);
  });
});

describe('adding nodes', () => {
  it('a second node does not land on top of the first', async () => {
    el('btn-add').click();
    await settle();
    el('btn-add').click();
    await settle();
    const [a, b] = [...nodes()].map((n) => n.querySelector('path')?.getAttribute('d'));
    expect(nodes().length).toBe(2);
    expect(a).not.toBe(b);
  });
});

describe('text in a node', () => {
  it('a double-click opens the editor over the node', async () => {
    el('btn-add').click();
    await settle();

    nodes()[0].dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
    await settle();

    expect(el('text-editor').classList.contains('hidden')).toBe(false);
  });

  it('opens on the second press alone, which is all WebKitGTK sends after a redraw', async () => {
    el('btn-add').click();
    await settle();

    for (const detail of [1, 2]) {
      nodes()[0].dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0, detail }));
      window.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, button: 0, detail }));
      await settle();
    }

    expect(el('text-editor').classList.contains('hidden')).toBe(false);
  });

  it('a double-click on empty canvas makes one node, even when dblclick follows', async () => {
    const canvas = el('canvas');
    for (const detail of [1, 2]) {
      canvas.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0, detail }));
      window.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, button: 0, detail }));
      await settle();
    }
    canvas.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    await settle();

    expect(nodes().length).toBe(1);
  });

  it('Enter keeps what was typed and closes the editor', async () => {
    el('btn-add').click();
    await settle();

    nodes()[0].dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
    await settle();

    const input = el('text-editor');
    input.value = 'Decision';
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();

    expect(input.classList.contains('hidden')).toBe(true);
    expect(el('canvas').textContent).toContain('Decision');
  });

  it('Escape throws it away', async () => {
    el('btn-add').click();
    await settle();

    nodes()[0].dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
    await settle();

    const input = el('text-editor');
    input.value = 'Never typed';
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();

    expect(input.classList.contains('hidden')).toBe(true);
    expect(el('canvas').textContent).not.toContain('Never typed');
  });
});

describe('zoom', () => {
  it('reports the level, and changes it', async () => {
    expect(el('zoom-label').textContent).toBe('100%');

    el('btn-zoom-in').click();
    await settle();
    expect(el('zoom-label').textContent).not.toBe('100%');

    el('btn-zoom-out').click();
    await settle();
    expect(el('zoom-label').textContent).toBe('100%');
  });
});

describe('undo', () => {
  it('is disabled with nothing to undo', () => {
    expect(el('btn-undo').disabled).toBe(true);
    expect(el('btn-redo').disabled).toBe(true);
  });

  it('takes an added node back, and puts it forward again', async () => {
    el('btn-add').click();
    await settle();

    el('btn-undo').click();
    await settle();
    expect(nodes().length).toBe(0);

    el('btn-redo').click();
    await settle();
    expect(nodes().length).toBe(1);
  });
});

describe('saving', () => {
  it('CANARY: nothing is written before anything changes', () => {
    expect(commands()).not.toContain('write_grt');
  });

  it('asks where to put a diagram that has never been saved', async () => {
    el('btn-add').click();
    await settle();

    el('btn-save').click();
    await until(() => commands().some((c) => c.includes('save') || c === 'write_grt'));

    expect(commands().some((c) => c.includes('save') || c === 'write_grt')).toBe(true);
  });
});

describe('keeping unsaved work', () => {
  const closeRequested = () => window.__TAURI_LISTENERS__['grt://close-requested']();
  const dialogOpen = () => !el('overlay').classList.contains('hidden');
  const choose = (id) => document.querySelector(`[data-choice="${id}"]`).click();
  const called = (command) => window.__TAURI_CALLS__.filter((call) => call.command === command);

  afterEach(() => {
    delete window.__TAURI_ORPHANS__;
    delete window.__TAURI_SEED__;
  });

  it('CANARY: a diagram nobody touched closes without asking', async () => {
    await closeRequested();
    expect(commands()).toContain('close_window');
  });

  it('asks before New drops a change, and Cancel keeps it', async () => {
    el('btn-add').click();
    await settle();
    el('btn-new').click();
    await until(dialogOpen);
    expect(el('panel-title').textContent).toBe('Save changes to “Untitled”?');
    choose('cancel');
    await until(() => !dialogOpen());
    expect(nodes().length).toBe(1);
  });

  it('asks before closing, and Don’t save closes', async () => {
    el('btn-add').click();
    await settle();
    const closing = closeRequested();
    await until(dialogOpen);
    choose('discard');
    await closing;
    expect(commands()).toContain('recovery_discard');
    expect(commands()).toContain('close_window');
  });

  it('writes a recovery copy after a pause', async () => {
    el('btn-add').click();
    await until(() => called('recovery_saved').length > 0, 4000);
    const copy = called('write_grt').find((call) => call.payload.path.startsWith('/recovery/'));
    expect(JSON.parse(copy.payload.parts['content/main.json']).nodes).toHaveLength(1);
  }, 15000);

  it('offers back the work of a run that crashed', async () => {
    const { GraphModel } = await import('../src/js/model.js');
    const graph = new GraphModel();
    graph.addNode({ x: 0, y: 0, text: 'one' });
    graph.addNode({ x: 300, y: 0, text: 'two' });
    const orphan = {
      id: 'fedcba9876543210',
      path: '/recovery/fedcba9876543210.grt',
      meta: { path: '/docs/plan.grt', name: 'plan.grt' },
    };
    window.__TAURI_ORPHANS__ = [orphan];
    window.__TAURI_SEED__ = { [orphan.path]: { 'content/main.json': JSON.stringify(graph.toJSON()) } };

    await boot();
    await until(dialogOpen);
    expect(el('panel-title').textContent).toBe('Recover “plan.grt”?');
    choose('recover');
    await until(() => called('recovery_remove').length > 0);
    expect(nodes().length).toBe(2);
    expect(el('status').textContent).toMatch(/unsaved changes/);
  });
});

describe('other programs’ diagrams, and printing', () => {
  const dialogOpen = () => !el('overlay').classList.contains('hidden');
  const preview = () => document.getElementById('print-view');
  const canvasFile = '{\n\t"nodes":[\n'
    + '\t\t{"id":"a1","type":"text","text":"From Obsidian","x":0,"y":0,"width":250,"height":60},\n'
    + '\t\t{"id":"b2","type":"text","text":"Next","x":400,"y":0,"width":250,"height":60}\n'
    + '\t],\n\t"edges":[\n\t\t{"id":"e1","fromNode":"a1","toNode":"b2"}\n\t]\n}';

  it('opens a canvas, saves it back unchanged, and saves it as an OpenDocument drawing', async () => {
    window.__TAURI_FILES__ = { '/tmp/ideas.canvas': canvasFile };
    window.__TAURI_PICK__ = { open: '/tmp/ideas.canvas' };
    el('btn-open').click();
    await until(() => document.title.includes('ideas.canvas'));
    expect(el('canvas').textContent).toContain('From Obsidian');

    el('btn-save').click();
    await until(() => window.__TAURI_WRITTEN__?.['/tmp/ideas.canvas']);
    expect(new TextDecoder().decode(window.__TAURI_WRITTEN__['/tmp/ideas.canvas'])).toBe(canvasFile);
    await until(() => el('toast').textContent.startsWith('Saved'));
    await tick();

    window.__TAURI_PICK__ = { save: '/tmp/ideas.odg' };
    el('btn-save-as').click();
    await until(dialogOpen);
    document.querySelector('[data-field="format"]').value = 'odg';
    el('panel-confirm').click();
    await until(() => window.__TAURI_WRITTEN__?.['/tmp/ideas.odg']);
    const { decodeBlock } = await import('../src/js/core/package.js');
    const { readOdg } = await import('../src/js/core/formats/odg.js');
    const drawing = readOdg(decodeBlock(window.__TAURI_WRITTEN__['/tmp/ideas.odg'])).document;
    expect(drawing.nodes.map((n) => n.text)).toEqual(['From Obsidian', 'Next']);
    expect(drawing.edges).toHaveLength(1);
  });

  it('prints on one page, or at full size across pages', async () => {
    window.__TAURI_FILES__ = { '/tmp/wide.canvas': canvasFile.replace('"x":400', '"x":3000') };
    window.__TAURI_PICK__ = { open: '/tmp/wide.canvas' };
    el('btn-open').click();
    await until(() => document.title.includes('wide.canvas'));
    el('btn-print').click();
    await until(() => preview()?.querySelector('.print-page'));
    expect(preview().querySelectorAll('.print-page')).toHaveLength(1);
    const mode = preview().querySelector('[data-print-field="mode"]');
    mode.value = 'tiled';
    mode.dispatchEvent(new window.Event('change', { bubbles: true }));
    await until(() => preview().querySelectorAll('.print-page').length === 4);
    expect(preview().querySelector('.print-footer').textContent).toBe('Row 1 of 1, column 1 of 4');
    preview().querySelector('[data-print="go"]').click();
    await until(() => commands().includes('print_page'));
    expect(window.__TAURI_CALLS__.find((c) => c.command === 'print_page').payload).toEqual({ width: 297, height: 210 });
  });
});

describe('the View menu in the program', () => {
  const key = (k, extra = {}) => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }));

  it('shows the rulers with Ctrl+Shift+R and the Styles deck with F11, and hides the sidebar with Ctrl+F5', async () => {
    // jsdom draws on no canvas; the ruler is made all the same.
    vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    key('R', { code: 'KeyR', ctrlKey: true, shiftKey: true });
    await until(() => el('ruler-h'));
    expect(el('ruler-h').classList.contains('hidden')).toBe(false);
    key('F11');
    await until(() => el('properties').querySelector('[data-deck="styles"][aria-selected="true"]'));
    expect(el('properties').querySelector('[data-deck-style="accent"]')).not.toBeNull();
    key('F5', { ctrlKey: true });
    await until(() => el('properties').classList.contains('hidden'));
    expect(el('properties').classList.contains('hidden')).toBe(true);
    vi.restoreAllMocks();
  });
});

describe('the Insert menu in the program', () => {
  /** Runs a menu entry through this program's own menu bar; a program of an earlier test still answers keys. */
  const menu = (path) => {
    const [top, ...rest] = path;
    [...el('menubar').children].find((b) => b.textContent === top).dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
    for (const label of rest) {
      const row = [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].find((r) => r.firstChild.textContent === label);
      row.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
    }
  };

  it('puts a table in from Insert › Table… and shows the layer tabs', async () => {
    await until(() => el('layer-tabs').children.length === 3);
    expect([...el('layer-tabs').children].map((t) => t.textContent)).toEqual(['Layout', 'Controls', 'Dimension Lines']);
    menu(['Insert', 'Table…']);
    await until(() => el('panel-title').textContent === 'Insert Table');
    el('panel-body').querySelector('[data-field="cols"]').value = '2';
    el('panel-body').querySelector('[data-field="rows"]').value = '3';
    el('panel-confirm').click();
    await until(() => el('canvas').querySelectorAll('.draw-object rect[data-row]').length === 6);
    expect(el('canvas').querySelectorAll('.draw-object rect[data-row]').length).toBe(6);
  });

  it('edits the master in View › Master, and gives the page a paper and a colour from Page › Page Properties…', async () => {
    menu(['View', 'Master']);
    await until(() => el('page-count').textContent === 'Master: Default');
    expect(el('pages-pane').querySelector('.current').title).toBe('Default');
    menu(['View', 'Normal']);
    await until(() => el('page-count').textContent.endsWith('(1 of 1)'));
    menu(['Page', 'Page Properties…']);
    await until(() => el('panel-title').textContent === 'Page Properties');
    el('panel-body').querySelector('[data-field="paper"]').value = 'A5';
    el('panel-body').querySelector('[data-field="fill"]').value = 'solid';
    el('panel-body').querySelector('[data-field="color"]').value = '#ffeedd';
    el('panel-confirm').click();
    await until(() => el('canvas').querySelector('.page-paper')?.getAttribute('fill') === '#ffeedd');
    expect(Math.round(Number(el('canvas').querySelector('.page-paper').getAttribute('width')) / (96 / 25.4))).toBe(148);
  });

  it('makes the drawing read-only from Edit › Edit Mode, and editable again', async () => {
    menu(['Edit', 'Edit Mode']);
    el('btn-add').click();
    await settle();
    expect(nodes().length).toBe(0);
    expect(el('toast').textContent).toMatch(/read-only/);
    menu(['Edit', 'Edit Mode']);
    el('btn-add').click();
    await until(() => nodes().length === 1);
    expect(nodes().length).toBe(1);
    menu(['Tools', 'Redact', 'Export Redacted PDF (White)']);
    await until(() => el('toast').textContent.startsWith('Draw over what to hide first'));
    expect(commands()).not.toContain('plugin:dialog|save');
  });

  it('puts right what is typed, and marks words spelled wrong once Automatic Spell Checking is on', async () => {
    window.__TAURI_ANSWERS__ = { spell_check: ({ words }) => words.map((w) => w !== 'Wrnog'), spell_added: () => [] };
    el('btn-add').click();
    await settle();
    nodes()[0].dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
    await settle();
    const input = el('text-editor');
    // A key AutoCorrect has nothing to do with is left to the text box; a straight quote becomes a typographic one.
    input.value = 'Wrnog ';
    input.setSelectionRange(6, 6);
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true }));
    expect(input.value).toBe('Wrnog ');
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: '"', bubbles: true, cancelable: true }));
    expect(input.value).toBe('Wrnog “');
    // Leaving the box keeps the text; Enter would reach the programs of earlier tests too.
    input.value = 'Wrnog word';
    input.blur();
    await settle();
    expect(el('canvas').textContent).toContain('Wrnog word');
    menu(['Tools', 'Automatic Spell Checking']);
    await until(() => el('canvas').querySelector('.misspelt'), 3000);
    expect(el('canvas').querySelector('.misspelt').textContent).toBe('Wrnog');
    menu(['Tools', 'Automatic Spell Checking']);
    await until(() => !el('canvas').querySelector('.misspelt'));
    expect(el('canvas').querySelector('.misspelt')).toBeNull();
    delete window.__TAURI_ANSWERS__;
  });

  it('keeps a version from File › Versions…, and has Draw\'s Window and Help entries', async () => {
    window.__TAURI_ANSWERS__ = { zip_block: () => [0x50, 0x4b, 3, 4, 0, 0] };
    menu(['File', 'Versions…']);
    await until(() => el('panel-title').textContent === 'Versions');
    document.querySelector('[data-choice="new"]').click();
    await until(() => el('panel-title').textContent === 'Insert Version Comment');
    el('panel-body').querySelector('[data-field="comment"]').value = 'before the review';
    el('panel-confirm').click();
    await until(() => el('toast').textContent.startsWith('Version 1 kept'));
    expect(commands()).toContain('zip_block');
    await until(() => el('panel-title').textContent === 'Versions' && !el('overlay').classList.contains('hidden'));
    expect(el('panel-body').textContent).toContain('Version 1: before the review');
    document.querySelector('[data-choice="close"]').click();
    delete window.__TAURI_ANSWERS__;
    menu(['Help', 'Show Tip of the Day']);
    await until(() => el('panel-title').textContent === 'Tip of the Day');
    document.querySelector('[data-choice="ok"]').click();
    expect([...el('menubar').children].map((b) => b.textContent).slice(-2)).toEqual(['Window', 'Help']);
  });

  it('writes a drawing again as ODG from File › Wizards › Document Converter…', async () => {
    window.__TAURI_FILES__ = { '/in/plan.canvas': JSON.stringify({ nodes: [{ id: 'a', type: 'text', x: 0, y: 0, width: 200, height: 60, text: 'Kitchen' }], edges: [] }) };
    menu(['File', 'Wizards', 'Document Converter…']);
    await until(() => el('panel-title').textContent === 'Document Converter');
    window.__TAURI_PICK__ = { open: ['/in/plan.canvas'] };
    el('panel-body').querySelector('[data-pick="files"]').click();
    await until(() => el('panel-body').querySelector('.converter-files').textContent.includes('plan.canvas'));
    window.__TAURI_PICK__ = { open: '/out' };
    el('panel-body').querySelector('[data-pick="folder"]').click();
    await until(() => el('panel-body').querySelector('.converter-folder').textContent === '/out');
    el('panel-confirm').click();
    await until(() => window.__TAURI_WRITTEN__?.['/out/plan.odg']);
    expect(window.__TAURI_WRITTEN__['/out/plan.odg']).toBeTruthy();
    await until(() => el('panel-body').textContent.includes('1 of 1 written'));
    expect(el('panel-body').textContent).toContain('1 of 1 written into /out');
    delete window.__TAURI_PICK__;
    delete window.__TAURI_FILES__;
  });
});
