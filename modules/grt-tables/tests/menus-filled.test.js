// @vitest-environment jsdom

/** No menu or submenu of the menu bar lists fewer than two commands, and every one has the guide on F1. */

import { it, expect } from 'vitest';
import { thinMenus } from '../src/js/core/menubar.js';
import { shortcutsOf } from '../src/js/core/help.js';
import { tablesMenus } from '../src/js/menus.js';

// Any action, and anything read from one, stands in for the program's own.
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });

it('every menu holds two commands or more, Tools has Base\'s, and F1 opens the guide', () => {
  const menus = tablesMenus({ actions: any, view: () => 'data', has: any });
  expect(thinMenus(menus)).toEqual([]);
  expect(shortcutsOf(menus)).toContainEqual(['F1', 'GRT Tables Help']);
  expect(menus.find((m) => m.label === 'Tools').items.filter((i) => i !== 'separator').map((i) => i.label)).toEqual(['Relationships…', 'Table Filter…', 'SQL…', 'Digital Signature…', 'Customize…', 'Options…']);
});
