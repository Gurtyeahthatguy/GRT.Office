// @vitest-environment jsdom

/** View › Writing Mode: the text alone, the line kept in the middle, the other paragraphs dimmed, a word goal and the readability, all kept in the settings and none in the document. */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PaperModel } from '../src/js/core/editor/model.js';
import { EditorController } from '../src/js/core/editor/controller.js';
import { Renderer } from '../src/js/core/editor/render.js';
import { point, collapsed, toDom } from '../src/js/core/editor/selection.js';
import {
  writingMode, cleanWriting, goalProgress, goalText, readabilityText, centreDelta, WRITING_DEFAULTS, MAX_GOAL,
} from '../src/js/core/writing-mode.js';
import { languageOf } from '../src/js/core/readability.js';
import { paperMenus } from '../src/js/menus.js';
import { viewOptions } from '../src/js/view-options.js';

const PANEL = `
  <div id="overlay" class="overlay hidden"><div class="panel"><h2 id="panel-title"></h2><div id="panel-body"></div>
  <div class="panel-actions"><button id="panel-cancel">Close</button><button id="panel-confirm">OK</button></div></div></div>`;

function setup({ refuse = null, escapeFree = () => true } = {}) {
  document.body.className = '';
  document.body.innerHTML = `<nav id="menubar"></nav><section id="scroll"><div id="surface" contenteditable="true"></div></section>${PANEL}`;
  const surface = document.getElementById('surface');
  const scroll = document.getElementById('scroll');
  let model = new PaperModel({ blocks: [
    { id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: 'The first paragraph has five words.' }] },
    { id: 'p2', kind: 'paragraph', style: 'body', runs: [{ text: 'A second one.' }] },
    { id: 'l1', kind: 'list', listType: 'bullet', items: [{ level: 0, runs: [{ text: 'one' }] }, { level: 0, runs: [{ text: 'two' }] }] },
  ] });
  const editor = new EditorController(surface, new Renderer(surface));
  editor.attach(model);
  const settings = {};
  const saved = [];
  const toasts = [];
  const changes = [];
  const writing = writingMode({
    surface, scroll: () => scroll,
    settings: () => settings, save: () => saved.push(structuredClone(settings.writing)),
    document: () => model, words: () => model.counts().words, blocks: () => model.blocks,
    language: () => languageOf(model.blocks, 'en-US'),
    escapeFree, refuse: () => refuse, changed: (on) => changes.push(on), toast: (m) => toasts.push(m),
  });
  const caret = (blockId, offset, itemIndex) => {
    editor.selection = collapsed(point(blockId, offset, itemIndex));
    toDom(surface, editor.selection);
    document.dispatchEvent(new Event('selectionchange'));
  };
  const escape = (target = surface, extra = {}) => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...extra });
    target.dispatchEvent(event);
    return event;
  };
  return {
    surface, scroll, editor, settings, saved, toasts, changes, writing, caret, escape,
    model: () => model,
    open: (next) => { model = next; editor.attach(model); writing.refresh(); },
  };
}

beforeEach(() => {
  // The frame is run at once, so what it does can be looked at.
  window.requestAnimationFrame = (fn) => { fn(); return 1; };
  window.cancelAnimationFrame = () => {};
});

describe('the options', () => {
  it('start as Zettlr and FocusWriter do, with the line in the middle and nothing dimmed', () => {
    expect(cleanWriting(null)).toEqual(WRITING_DEFAULTS);
    expect(WRITING_DEFAULTS).toMatchObject({ typewriter: true, dim: false, goal: 0, goalOf: 'session' });
  });

  it('keep only what they know, each of its kind, the goal a whole number within bounds', () => {
    expect(cleanWriting({ typewriter: 'yes', dim: true, goal: 812.7, goalOf: 'week', extra: 1 })).toEqual({ ...WRITING_DEFAULTS, dim: true, goal: 812 });
    expect(cleanWriting({ goal: -5 }).goal).toBe(0);
    expect(cleanWriting({ goal: 1e12 }).goal).toBe(MAX_GOAL);
    expect(cleanWriting({ goal: 'many' }).goal).toBe(0);
    expect(cleanWriting({ goalOf: 'document' }).goalOf).toBe('document');
  });
});

describe('the goal', () => {
  it('counts the words of the session from where it started, or the whole document', () => {
    expect(goalProgress({ goal: 0 }, 500, 0)).toBeNull();
    expect(goalProgress({ goal: 100 }, 150, 120)).toEqual({ done: 30, goal: 100, of: 'session', fraction: 0.3, reached: false });
    expect(goalProgress({ goal: 100, goalOf: 'document' }, 150, 120)).toMatchObject({ done: 150, fraction: 1, reached: true });
    // Words deleted in the session do not count against it below nothing.
    expect(goalProgress({ goal: 100 }, 80, 120).done).toBe(0);
  });

  it('reads as words of the goal', () => {
    expect(goalText(goalProgress({ goal: 1000 }, 1312, 1000))).toBe('312 of 1,000 words this session');
    expect(goalText(goalProgress({ goal: 1000, goalOf: 'document' }, 1312, 0))).toBe('1,312 of 1,000 words, goal reached');
    expect(goalText(null)).toBe('');
  });
});

describe('typewriter scrolling', () => {
  it('scrolls by how far the caret line is from the middle of the view', () => {
    expect(centreDelta({ top: 500, height: 20 }, { top: 0, height: 600 })).toBe(210);
    expect(centreDelta({ top: 100, height: 20 }, { top: 50, height: 600 })).toBe(-240);
    expect(centreDelta({ top: 290, height: 20 }, { top: 0, height: 600 })).toBe(0);
    expect(centreDelta({ top: 291, height: 20 }, { top: 0, height: 600 })).toBe(0);
    expect(centreDelta(null, { top: 0, height: 600 })).toBe(0);
    expect(centreDelta({ top: 10, height: 0 }, { top: 0, height: 600 })).toBe(0);
  });

  it('keeps the line being written in the middle after a key, not after a click', () => {
    const { writing, surface, scroll, caret } = setup();
    const line = { top: 500, height: 20, bottom: 520, left: 0, right: 10, width: 10 };
    Range.prototype.getClientRects = () => [line];
    const view = vi.spyOn(scroll, 'getBoundingClientRect').mockImplementation(() => ({ top: 0, height: 600, bottom: 600, left: 0, right: 800, width: 800 }));
    // jsdom lays nothing out, so the scroll position is kept by hand.
    let top = 0;
    Object.defineProperty(scroll, 'scrollTop', { get: () => top, set: (value) => { top = value; }, configurable: true });
    writing.enter();
    top = 0;
    surface.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    caret('p1', 3);
    expect(top).toBe(0);
    surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    caret('p1', 4);
    expect(top).toBe(210);
    delete Range.prototype.getClientRects;
    view.mockRestore();
  });

  it('does nothing when turned off, and is remembered in the settings', () => {
    const { writing, settings, saved } = setup();
    expect(writing.typewriterOn()).toBe(true);
    writing.toggleTypewriter();
    expect(writing.typewriterOn()).toBe(false);
    expect(settings.writing.typewriter).toBe(false);
    expect(saved.at(-1).typewriter).toBe(false);
    writing.enter();
    expect(document.body.classList.contains('writing-typewriter')).toBe(false);
    writing.toggleTypewriter();
    expect(document.body.classList.contains('writing-typewriter')).toBe(true);
  });
});

describe('the clean screen', () => {
  it('is the text alone, the bars back with Escape', () => {
    const { writing, surface, scroll, changes, toasts, escape } = setup();
    expect(writing.enter()).toBe(true);
    expect(writing.on()).toBe(true);
    expect([...document.body.classList]).toEqual(expect.arrayContaining(['writing-mode', 'writing-typewriter']));
    expect(scroll.classList.contains('writing-scroll')).toBe(true);
    expect(document.querySelector('.writing-strip')).not.toBeNull();
    expect(toasts.at(-1)).toMatch(/Escape brings the menus/);
    const event = escape(surface);
    expect(event.defaultPrevented).toBe(true);
    expect(writing.on()).toBe(false);
    expect(document.body.classList.contains('writing-mode')).toBe(false);
    expect(document.querySelector('.writing-strip')).toBeNull();
    expect(changes).toEqual([true, false]);
  });

  it('comes back with the same command as well', () => {
    const { writing } = setup();
    writing.toggle();
    expect(writing.on()).toBe(true);
    writing.toggle();
    expect(writing.on()).toBe(false);
  });

  it('leaves Escape to a dialog, a menu, a box of its own and the program first', async () => {
    let free = false;
    const { writing, surface, escape } = setup({ escapeFree: () => free });
    writing.enter();
    escape(surface);
    expect(writing.on()).toBe(true);
    free = true;
    escape(surface, { ctrlKey: true });
    expect(writing.on()).toBe(true);
    const box = document.createElement('input');
    document.body.append(box);
    escape(box);
    expect(writing.on()).toBe(true);
    const menu = document.createElement('div');
    menu.className = 'grt-menu';
    document.body.append(menu);
    escape(surface);
    expect(writing.on()).toBe(true);
    menu.remove();
    const asked = writing.goalDialog();
    escape(surface);
    expect(writing.on()).toBe(true);
    document.getElementById('panel-cancel').click();
    await asked;
    escape(surface);
    expect(writing.on()).toBe(false);
  });

  it('is refused with the reason the program gives', () => {
    const { writing, toasts } = setup({ refuse: 'Open a note first' });
    expect(writing.enter()).toBe(false);
    expect(writing.on()).toBe(false);
    expect(toasts).toEqual(['Open a note first']);
  });
});

describe('dimming the other paragraphs', () => {
  it('marks the paragraph or item of the caret, and follows it', () => {
    const { writing, surface, caret } = setup();
    writing.toggleDim();
    writing.enter();
    caret('p1', 2);
    expect(document.body.classList.contains('writing-dim')).toBe(true);
    expect(surface.classList.contains('writing-focused')).toBe(true);
    expect([...surface.querySelectorAll('.writing-current')].map((n) => n.dataset.block)).toEqual(['p1']);
    caret('l1', 1, 1);
    const current = surface.querySelectorAll('.writing-current');
    expect(current).toHaveLength(1);
    expect(current[0].dataset.item).toBe('1');
  });

  it('marks again at once after a redraw, so nothing flickers', () => {
    const { writing, surface, editor, caret } = setup();
    writing.toggleDim();
    writing.enter();
    caret('p2', 1);
    editor.handlers.insertText('x');
    writing.refresh();
    expect(surface.querySelector('.writing-current')?.dataset.block).toBe('p2');
  });

  it('dims nothing when turned off or out of writing mode', () => {
    const { writing, surface, caret } = setup();
    writing.toggleDim();
    caret('p1', 1);
    expect(surface.querySelector('.writing-current')).toBeNull();
    writing.enter();
    caret('p1', 1);
    expect(surface.querySelector('.writing-current')).not.toBeNull();
    writing.toggleDim();
    expect(surface.querySelector('.writing-current')).toBeNull();
    expect(surface.classList.contains('writing-focused')).toBe(false);
    writing.toggleDim();
    writing.leave();
    expect(surface.querySelector('.writing-current')).toBeNull();
  });
});

describe('the word goal and the session', () => {
  it('counts the words written since the document was opened, and from a new start when asked', () => {
    const { writing, editor, caret, settings, open } = setup();
    settings.writing = { goal: 10 };
    writing.refresh();
    expect(writing.status()).toBe('0 of 10 words this session');
    caret('p2', 0);
    editor.handlers.insertText('Three more words ');
    expect(writing.status()).toBe('3 of 10 words this session');
    writing.restartSession();
    expect(writing.status()).toBe('0 of 10 words this session');
    open(new PaperModel({ blocks: [{ id: 'q', kind: 'paragraph', style: 'body', runs: [{ text: 'Another document entirely.' }] }] }));
    expect(writing.status()).toBe('0 of 10 words this session');
    settings.writing.goalOf = 'document';
    expect(writing.status()).toBe('3 of 10 words');
  });

  it('shows nothing on the status bar without a goal, and the words on the strip', async () => {
    const { writing } = setup();
    expect(writing.status()).toBe('');
    writing.enter();
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(document.querySelector('.writing-words').textContent).toBe('11 words');
    expect(document.querySelector('.writing-strip progress').hidden).toBe(true);
  });

  it('is set in its dialog, kept in the settings and never in the document', async () => {
    const { writing, settings, saved, model, changes } = setup();
    const before = JSON.stringify(model().blocks);
    const asked = writing.goalDialog();
    document.querySelector('[data-field="goal"]').value = '500';
    document.querySelector('[data-field="goalOf"][value="document"]').checked = true;
    document.querySelector('[data-field="showReadability"]').checked = false;
    document.getElementById('panel-confirm').click();
    expect(await asked).toBe(true);
    expect(settings.writing).toMatchObject({ goal: 500, goalOf: 'document', showReadability: false, showGoal: true });
    expect(saved.at(-1).goal).toBe(500);
    expect(changes.at(-1)).toBe(false);
    writing.enter();
    writing.toggleDim();
    expect(JSON.stringify(model().blocks)).toBe(before);
    expect(model().dirty).toBeFalsy();
    expect(document.querySelector('.writing-strip progress').max).toBe(500);
    expect(document.querySelector('.writing-words').textContent).toBe('11 of 500 words');
    expect(document.querySelector('.writing-readability').textContent).toBe('');
  });

  it('keeps the goal it had when the number typed is not one', async () => {
    const { writing, settings } = setup();
    settings.writing = { goal: 300 };
    const asked = writing.goalDialog();
    document.querySelector('[data-field="goal"]').value = 'abc';
    document.getElementById('panel-confirm').click();
    await asked;
    expect(settings.writing.goal).toBe(300);
  });
});

describe('the readability index', () => {
  it('names its formula for the language of the document', async () => {
    const { writing, open } = setup();
    open(new PaperModel({ blocks: [{ id: 'p', kind: 'paragraph', style: 'body', runs: [{ text: 'Il gatto dorme sul divano. La casa è calda e tranquilla. Fuori piove da ore.', lang: 'it-IT' }] }] }));
    expect(writing.readability()).toMatchObject({ formula: 'Gulpease', language: 'it-IT' });
    const shown = writing.readabilityDialog();
    expect(document.getElementById('panel-title').textContent).toBe('Readability');
    const body = document.getElementById('panel-body').textContent;
    expect(body).toContain('Italian');
    expect(body).toContain('Gulpease');
    expect(body).toContain('Letters');
    document.getElementById('panel-cancel').click();
    await shown;
    open(new PaperModel({ blocks: [{ id: 'p', kind: 'paragraph', style: 'body', runs: [{ text: 'The cat sat on the mat. The dog lay by the door. The sun was warm.' }] }] }));
    expect(readabilityText(writing.readability())).toMatch(/^Flesch reading ease \d+, /);
  });

  it('is shown on the strip while writing', async () => {
    const { writing } = setup();
    writing.enter();
    await new Promise((resolve) => { setTimeout(resolve, 1100); });
    expect(document.querySelector('.writing-readability').textContent).toMatch(/^Flesch reading ease \d+/);
  });
});

describe('the View menu', () => {
  // Any action stands in for the program's own; the views are the real ones, for Full Screen.
  const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });
  const withOwn = (own) => new Proxy(own, { get: (target, key) => (key in target ? target[key] : any) });

  it('has Writing Mode after Full Screen, and its options, each with names for the palette', () => {
    const { scroll } = setup();
    const views = viewOptions({ settings: () => ({}), save: () => {}, sheet: scroll, scroll, renderer: {}, redraw: () => {}, layoutChanged: () => {}, toast: () => {} });
    const view = paperMenus({ inTable: () => false, actions: withOwn({ views }) }).find((m) => m.label === 'View').items.filter((i) => typeof i === 'object');
    const at = view.findIndex((i) => i.label === 'Full Screen');
    expect(view[at + 1]).toMatchObject({ label: 'Writing Mode', shortcut: 'Ctrl+Alt+W' });
    expect(view[at + 1].aliases).toContain('Distraction-free mode');
    const options = view[at + 2];
    expect(options.label).toBe('Writing Mode Options');
    const items = options.items.filter((i) => typeof i === 'object');
    expect(items.map((i) => i.label)).toEqual(['Typewriter Scrolling', 'Dim Other Paragraphs', 'Word Goal…', 'Restart Session Count', 'Readability…']);
    for (const item of items) expect(item.aliases.length).toBeGreaterThan(0);
  });
});
