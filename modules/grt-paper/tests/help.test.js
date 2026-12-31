// @vitest-environment jsdom

/** The guide: F1 opens it beside the document, its pages are searched, and nothing in them is read as markup. */

import { describe, it, expect, beforeEach } from 'vitest';
import { installHelp, openHelp, closeHelp, isHelpOpen, helpPages, searchHelp, shortcutsOf, shortcutsOfCommands } from '../src/js/core/help.js';
import { paperMenus } from '../src/js/menus.js';

const press = (key, extra = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
// Any action, and anything read from one, stands in for the program's own.
const any = new Proxy(() => {}, { get: () => any, apply: () => any });
const menus = () => paperMenus({ inTable: () => false, actions: any });

describe('the guide', () => {
  beforeEach(() => { closeHelp(); installHelp({ name: 'GRT Paper', about: 'word processing', menus }); });

  it('opens and closes with F1, and closes with Escape, giving the focus back', () => {
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    press('F1');
    expect(isHelpOpen()).toBe(true);
    expect(document.querySelector('#grt-help h1').textContent).toBe('GRT Paper Help');
    expect(document.activeElement.className).toBe('grt-help-search');
    press('F1');
    expect(isHelpOpen()).toBe(false);
    expect(document.activeElement).toBe(field);
    openHelp();
    document.querySelector('#grt-help input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(isHelpOpen()).toBe(false);
  });

  it('lists the program\'s shortcuts from its menus, once each', () => {
    const keys = shortcutsOf(menus());
    expect(keys).toContainEqual(['Ctrl+K', 'Search Commands']);
    expect(new Set(keys.map(([k]) => k)).size).toBe(keys.length);
    expect(helpPages({ name: 'GRT Paper', menus }).map((p) => p.id)).toEqual(['start', 'commands', 'saving', 'tabs', 'privacy', 'keys']);
    expect(helpPages({ name: 'GRT Dates' }).map((p) => p.id)).not.toContain('keys');
  });

  it('finds pages by every word typed, accents or not, titles first', () => {
    const pages = helpPages({ name: 'GRT Paper', menus });
    expect(searchHelp(pages, 'NETWORK').map((p) => p.id)).toEqual(['privacy']);
    expect(searchHelp(pages, 'savíng').map((p) => p.id)[0]).toBe('saving');
    expect(searchHelp(pages, 'network nothingatall')).toEqual([]);
    openHelp();
    const search = document.querySelector('#grt-help input');
    search.value = 'telemetry';
    search.dispatchEvent(new Event('input'));
    expect([...document.querySelectorAll('.grt-help-topics button')].map((b) => b.textContent)).toEqual(['Privacy']);
    expect(document.querySelector('.grt-help-page h2').textContent).toBe('Privacy');
  });

  it('opens on a page when one is named, and draws its text as text', () => {
    installHelp({ name: 'GRT Paper', about: 'word processing', pages: [{ id: 'odd', title: '<img src=x onerror=alert(1)>', body: ['<b>bold</b>', { list: ['<i>a</i>'] }] }] });
    openHelp('odd');
    const page = document.querySelector('.grt-help-page');
    expect(page.dataset.page).toBe('odd');
    expect(page.querySelector('img, b, i')).toBeNull();
    expect(page.textContent).toContain('<b>bold</b>');
  });
});

describe('a program without a menu bar', () => {
  it('lists the keys its palette names, and nothing that is not a key', () => {
    const commands = [
      { label: 'Help', hint: 'F1' }, { label: 'New event', hint: 'Ctrl+N' }, { label: 'Month view', hint: 'M' },
      { label: 'Save a smaller copy…', hint: 'Compress' }, { label: 'Recognise text (OCR)…', hint: 'OCR' }, { label: 'Settings' },
    ];
    expect(shortcutsOfCommands(commands)).toEqual([['F1', 'Help'], ['Ctrl+N', 'New event'], ['M', 'Month view']]);
    const pages = helpPages({ name: 'GRT Dates', commands: () => commands });
    expect(pages.at(-1).id).toBe('keys');
  });
});
