// @vitest-environment jsdom
// Paper's pages of the guide and the formula editor's: every menu path they name is in the menu bar, with the key they give it.

import { it, expect } from 'vitest';
import { helpPages, searchHelp, installHelp, openHelp, closeHelp } from '../src/js/core/help.js';
import { FORMULA_PAGES } from '../src/js/core/formula-help.js';
import { editorMenus, cleanEditorPrefs, ELEMENTS, SYMBOLS, FORMULA_KEYS } from '../src/js/core/formula-dialog.js';
import { FORMATTING_MARKS } from '../src/js/core/text-case.js';
import { Tabs, withWindowMenu } from '../src/js/core/tabs.js';
import { PAPER_PAGES } from '../src/js/help-pages.js';
import { paperMenus } from '../src/js/menus.js';
import { paperDrawing } from '../src/js/drawing.js';
import { viewOptions } from '../src/js/view-options.js';

// Any action, and anything read from one, stands in for the program's own; the drawing layer, the views and the marks are the real ones.
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });
const withOwn = (own) => new Proxy(own, { get: (target, key) => (key in target ? target[key] : any) });

document.body.innerHTML = '<div id="sheet"><div id="surface"></div><div id="overlay"></div><div id="pages"></div></div>';
const el = (id) => document.getElementById(id);
const drawing = paperDrawing({ surface: el('surface'), sheet: el('sheet'), overlay: el('overlay'), pageLayer: el('pages'), model: () => ({ drawings: [], blocks: [] }), editor: {}, images: () => new Map(), toast: () => {} });
const views = viewOptions({ settings: () => ({}), save: () => {}, sheet: el('sheet'), scroll: el('sheet'), renderer: {}, redraw: () => {}, layoutChanged: () => {}, toast: () => {} });
const actions = withOwn({ drawing, views, text: withOwn({ marks: FORMATTING_MARKS }), styles: [] });
const menus = withWindowMenu(paperMenus({ inTable: () => false, actions }), new Tabs({ bridge: {}, currentPath: () => null }));

const textOf = (page) => page.body.map((b) => (typeof b === 'string' ? b : b.list ? b.list.join(' ') : '')).join(' ');
const TOP = /\b(File|Edit|View|Insert|Format|Styles|Table|Form|Tools|Window|Help) › /g;
const PAGES = [...PAPER_PAGES, ...FORMULA_PAGES];

/** Follows a path written in prose from a top menu; what it found, or the step where it was lost. */
function follow(text) {
  let level = menus;
  let rest = text;
  const path = [];
  for (;;) {
    const labels = level.filter((i) => i && typeof i === 'object' && typeof i.label === 'string');
    const starts = (label) => rest.startsWith(label) || rest.startsWith(label.replace(/…$/, ''));
    const item = labels.filter((i) => starts(i.label)).sort((a, b) => b.label.length - a.label.length)[0];
    if (!item) return { lost: `${path.join(' › ')} › ${rest.slice(0, 30)}` };
    path.push(item.label);
    rest = rest.slice(rest.startsWith(item.label) ? item.label.length : item.label.length - 1);
    if (!rest.startsWith(' › ')) return { item, path: path.join(' › '), after: rest };
    rest = rest.slice(3);
    level = item.items ?? [];
  }
}

it('names only menu paths Paper has, with their keys', () => {
  const lost = [];
  let found = 0;
  for (const page of PAGES) {
    const text = textOf(page);
    for (const match of text.matchAll(TOP)) {
      const result = follow(text.slice(match.index));
      if (result.lost) { lost.push(`${page.id}: ${result.lost}`); continue; }
      found += 1;
      const key = /^ \(([^)]+)\)/.exec(result.after)?.[1];
      if (key && (result.item.shortcut ?? result.item.keys) !== key) lost.push(`${page.id}: ${result.path} has ${result.item.shortcut}, not ${key}`);
    }
  }
  expect(lost).toEqual([]);
  expect(found).toBeGreaterThan(150);
});

it('comes before the formula pages and the shared ones, with ids of its own, and is found by search', () => {
  const pages = helpPages({ name: 'GRT Paper', about: 'word processing', pages: PAGES, menus });
  const ids = pages.map((p) => p.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.slice(0, 3)).toEqual(['start', 'text', 'find']);
  expect(ids.indexOf('formula-editor')).toBe(PAPER_PAGES.length + 1);
  expect(ids.at(-1)).toBe('keys');
  for (const page of PAGES) {
    expect(page.title.trim()).not.toBe('');
    expect(textOf(page).length).toBeGreaterThan(100);
    expect(`${page.title} ${textOf(page)}`).not.toMatch(/[—–]/);
    for (const block of page.body) if (block.see) for (const id of block.see) expect(ids).toContain(id);
  }
  expect(searchHelp(pages, 'mail merge')[0].id).toBe('merge');
  expect(searchHelp(pages, 'footnote cross-reference')[0].id).toBe('long');
  expect(searchHelp(pages, 'notes')[0].id).toBe('long');
  expect(searchHelp(pages, 'watermark').map((p) => p.id)).toContain('page');
  expect(searchHelp(pages, 'MathType')[0].id).toBe('formula-files');
  expect(searchHelp(pages, 'mot de passe')).toEqual([]);
});

it('covers every command of the formula editor\'s menus, its elements and its keys', () => {
  const text = FORMULA_PAGES.map((p) => textOf(p)).join(' ');
  const shown = editorMenus({ view: cleanEditorPrefs().view, full: false, format: {}, canImport: true, canStore: true });
  const labels = Object.values(shown).flat().filter(([id]) => id !== '-' && !/^zoom\d+$/.test(id)).map(([, label]) => label);
  expect(labels.filter((label) => !text.includes(label))).toEqual([]);
  expect([...Object.keys(ELEMENTS), ...Object.keys(SYMBOLS)].filter((group) => !text.includes(group))).toEqual([]);
  expect(Object.values(FORMULA_KEYS).filter(([label, key]) => !text.includes(label) || !text.includes(key))).toEqual([]);
});

it('opens a page another one links to', () => {
  installHelp({ name: 'GRT Paper', about: 'word processing', pages: PAGES, menus });
  openHelp('formulas');
  const article = document.querySelector('.grt-help-page');
  const links = [...article.querySelectorAll('.grt-help-see button')];
  expect(links.map((b) => b.textContent)).toEqual(FORMULA_PAGES.map((p) => p.title));
  links[2].click();
  expect(article.dataset.page).toBe('formula-tex');
  expect(article.querySelector('h2').textContent).toBe('Writing a formula in TeX');
  closeHelp();
  installHelp({ name: 'GRT Paper', about: 'word processing', pages: PAPER_PAGES, menus });
  openHelp('formulas');
  expect(document.querySelector('.grt-help-page .grt-help-see')).toBeNull();
  closeHelp();
});
