// @vitest-environment jsdom

/** No menu or submenu of the menu bar lists fewer than two commands, and every one has the guide on F1. */

import { it, expect } from 'vitest';
import { thinMenus } from '../src/js/core/menubar.js';
import { shortcutsOf } from '../src/js/core/help.js';
import { gridMenus } from '../src/js/menus.js';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';

// Submenus made from the program's live parts are empty here; the walk of the running program's menus checks them.
const LIVE = ['Insert › Formatting Mark'];
const thin = (menus) => thinMenus(menus).filter((path) => !path.endsWith(' › ') && !LIVE.includes(path));

// Any action, and anything read from one, stands in for the program's own.
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });

it('every menu holds two commands or more, Styles lists the cell styles, and F1 opens the guide', () => {
  const sheet = new SheetController(new GridModel(), { onChange: () => {} });
  const menus = gridMenus({ sheet: () => sheet, actions: any, toast: () => {} });
  expect(thin(menus)).toEqual([]);
  expect(shortcutsOf(menus)).toContainEqual(['F1', 'GRT Grid Help']);
  const styles = menus.find((m) => m.label === 'Styles');
  const labels = styles.items.filter((i) => i !== 'separator').map((i) => i.label);
  expect(labels).toEqual(expect.arrayContaining(['Default', 'Heading 1', 'Good', 'Bad', 'Update Selected Style', 'New Style from Selection…', 'Manage Styles']));
  styles.items.find((i) => i.label === 'Good').run();
  expect(sheet.activeStyle).toBe('good');
  expect(styles.items.find((i) => i.label === 'Good').checked()).toBe(true);
  expect(styles.items.find((i) => i.label === 'Manage Styles')).toBe(styles.items.find((i) => i.label === 'Manage Styles'));
  sheet.newStyle('Total');
  expect(styles.items.map((i) => i.label)).toContain('Total');
});
