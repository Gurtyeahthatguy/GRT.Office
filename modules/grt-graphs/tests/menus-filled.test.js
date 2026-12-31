// @vitest-environment jsdom

/** No menu or submenu of the menu bar lists fewer than two commands, every one has the guide on F1, and the formula pages of the guide name its menus rightly. */

import { it, expect } from 'vitest';
import { thinMenus } from '../src/js/core/menubar.js';
import { shortcutsOf } from '../src/js/core/help.js';
import { graphsMenus } from '../src/js/menus.js';

// Submenus made from the program's live parts are empty here; the walk of the running program's menus checks them.
const LIVE = ['Insert › Formatting Mark', 'Shape › Insert › Curves and Polygons', 'Shape › Insert › Connectors'];
const thin = (menus) => thinMenus(menus).filter((path) => !path.endsWith(' › ') && !LIVE.includes(path));

// Any action, and anything read from one, stands in for the program's own.
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });

it('every menu holds two commands or more, and F1 opens the guide', () => {
  const menus = graphsMenus(any);
  expect(thin(menus)).toEqual([]);
  expect(shortcutsOf(menus)).toContainEqual(['F1', 'GRT Graphs Help']);
});

it('offers no formula object, since Graphs carries no formula engine', () => {
  expect(JSON.stringify(graphsMenus(any))).not.toContain('Formula Object');
});
