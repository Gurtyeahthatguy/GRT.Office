// @vitest-environment jsdom
// Grid's pages of the guide and the formula editor's: every menu path they name is in the menu bar, with the key they give it.

import { it, expect } from 'vitest';
import { helpPages, searchHelp } from '../src/js/core/help.js';
import { GRID_PAGES } from '../src/js/help-pages.js';
import { gridMenus } from '../src/js/menus.js';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';

// Any action, and anything read from one, stands in for the program's own.
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });
const menus = gridMenus({ sheet: () => new SheetController(new GridModel(), { onChange: () => {} }), actions: any, toast: () => {} });
const textOf = (page) => page.body.map((b) => (typeof b === 'string' ? b : b.list ? b.list.join(' ') : '')).join(' ');
const TOP = /\b(File|Edit|View|Insert|Format|Styles|Sheet|Data|Tools|Help) › /g;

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

it('names only menu paths Grid has, with their keys', () => {
  const lost = [];
  let found = 0;
  for (const page of GRID_PAGES) {
    const text = textOf(page);
    for (const match of text.matchAll(TOP)) {
      const top = menus.find((m) => m.label === match[1]);
      const result = follow(text.slice(match.index));
      if (!top || result.lost) { lost.push(`${page.id}: ${result.lost}`); continue; }
      found += 1;
      const key = /^ \(([^)]+)\)/.exec(result.after)?.[1];
      if (key && result.item.shortcut !== key) lost.push(`${page.id}: ${result.path} has ${result.item.shortcut}, not ${key}`);
    }
  }
  expect(lost).toEqual([]);
  expect(found).toBeGreaterThan(60);
});

it('comes before the shared pages, with ids of its own, and is found by search', () => {
  const pages = helpPages({ name: 'GRT Grid', about: 'spreadsheet', pages: GRID_PAGES, menus });
  const ids = pages.map((p) => p.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.slice(0, 3)).toEqual(['start', 'cells', 'formulas']);
  expect(ids.at(-1)).toBe('keys');
  expect(searchHelp(pages, 'split window')[0].id).toBe('view');
  expect(searchHelp(pages, 'pivot')[0].id).toBe('pivot');
  expect(searchHelp(pages, 'mot de passe')).toEqual([]);
  expect(searchHelp(pages, 'formula object')).toEqual([]);
  for (const page of GRID_PAGES) expect(textOf(page)).not.toMatch(/—/);
  for (const page of pages) for (const block of page.body) if (block.see) for (const id of block.see) expect(ids).toContain(id);
});
