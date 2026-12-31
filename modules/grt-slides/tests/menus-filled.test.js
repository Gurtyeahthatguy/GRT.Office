// @vitest-environment jsdom

/** No menu or submenu of the menu bar lists fewer than two commands, every one has the guide on F1, and the formula pages of the guide name its menus rightly. */

import { it, expect } from 'vitest';
import { thinMenus } from '../src/js/core/menubar.js';
import { shortcutsOf } from '../src/js/core/help.js';
import { FORMULA_PAGES } from '../src/js/core/formula-help.js';
import { slidesMenus } from '../src/js/menus.js';

// Submenus made from the program's live parts are empty here; the walk of the running program's menus checks them.
const LIVE = ['Insert › Formatting Mark'];
const thin = (menus) => thinMenus(menus).filter((path) => !path.endsWith(' › ') && !LIVE.includes(path));

// Any action, and anything read from one, stands in for the program's own.
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });

it('every menu holds two commands or more, and F1 opens the guide', () => {
  const menus = slidesMenus({ a: any, has: any });
  expect(thin(menus)).toEqual([]);
  expect(shortcutsOf(menus)).toContainEqual(['F1', 'GRT Slides Help']);
});

/** The item a path written in prose leads to from the top menus, or null. */
function follow(menus, text) {
  let level = menus;
  let rest = text;
  for (;;) {
    const item = level.filter((i) => typeof i?.label === 'string' && (rest.startsWith(i.label) || rest.startsWith(i.label.replace(/…$/, '')))).sort((a, b) => b.label.length - a.label.length)[0];
    if (!item) return null;
    rest = rest.slice(rest.startsWith(item.label) ? item.label.length : item.label.length - 1);
    if (!rest.startsWith(' › ')) return item;
    rest = rest.slice(3);
    level = item.items ?? [];
  }
}

it('has every menu path the formula editor\'s pages of the guide name', () => {
  const menus = slidesMenus({ a: any, has: any });
  const top = new RegExp(`\\b(${menus.map((m) => m.label).join('|')}) › `, 'g');
  const text = FORMULA_PAGES.flatMap((p) => p.body.map((b) => (typeof b === 'string' ? b : b.list ? b.list.join(' ') : ''))).join(' ');
  const paths = [...text.matchAll(top)].map((m) => text.slice(m.index, m.index + 60));
  expect(paths.length).toBeGreaterThan(0);
  expect(paths.filter((path) => !follow(menus, path))).toEqual([]);
});
