// @vitest-environment jsdom

/** Documents in tabs: the strip, its keys and its commands, against a stand-in for the window. */

import { describe, it, expect, beforeEach } from 'vitest';
import { Tabs, TABS_CHANGED } from '../src/js/core/tabs.js';

/** A window with tabs as the backend keeps them, answering the strip's commands. */
function fakeWindow(me = 'main') {
  const calls = [];
  const listeners = [];
  const state = { tabs: [{ label: 'main', title: '' }], active: 'main' };
  const tell = () => listeners.forEach((fn) => fn({ payload: structuredClone(state) }));
  const handlers = {
    tab_list: () => ({ ...structuredClone(state), me }),
    tab_title: ({ title }) => { state.tabs.find((t) => t.label === me).title = title; tell(); },
    tab_open: ({ path }) => { state.tabs.push({ label: `tab-${state.tabs.length}`, title: path ?? '' }); tell(); },
    tab_show: ({ label }) => { state.active = label; tell(); },
    tab_step: () => {},
    tab_close: () => {},
  };
  const bridge = {
    core: { invoke: async (command, args = {}) => { calls.push([command, args]); return handlers[command]?.(args); } },
    event: { listen: async (name, fn) => { if (name === TABS_CHANGED) listeners.push(fn); } },
  };
  return { bridge, calls, state, tell };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const press = (init) => document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, ...init }));

describe('the tab strip', () => {
  let win;
  let tabs;
  beforeEach(async () => {
    document.head.innerHTML = '<title>Letter.odt - GRT Paper</title>';
    document.body.innerHTML = '<main>document</main>';
    win = fakeWindow();
    tabs = new Tabs({ bridge: win.bridge, doc: document });
    await tabs.install();
    await settle();
  });

  it('stays hidden with one document and tells the window its title', () => {
    expect(document.body.firstElementChild.classList.contains('grt-tabs')).toBe(true);
    expect(document.querySelector('.grt-tabs').classList.contains('hidden')).toBe(true);
    expect(win.calls).toContainEqual(['tab_title', { title: 'Letter.odt - GRT Paper' }]);
  });

  it('shows every document once there are two, this one marked, and names are text not markup', async () => {
    await tabs.open('<img src=x onerror=alert(1)>.odt');
    await settle();
    const strip = document.querySelector('.grt-tabs');
    expect(strip.classList.contains('hidden')).toBe(false);
    const names = [...strip.querySelectorAll('.grt-tab-name')].map((n) => n.textContent);
    expect(names).toEqual(['Letter.odt - GRT Paper', '<img src=x onerror=alert(1)>.odt']);
    expect(strip.querySelector('img')).toBeNull();
    expect(strip.querySelector('.grt-tab.active').dataset.tab).toBe('main');
    expect(strip.querySelector('[aria-selected="true"]').dataset.tab).toBe('main');
  });

  it('follows a title change of the page', async () => {
    document.title = 'Report.odt - GRT Paper';
    await settle();
    expect(win.calls).toContainEqual(['tab_title', { title: 'Report.odt - GRT Paper' }]);
  });

  it('brings a tab to the front on a click, and closes one by its cross or the middle button', async () => {
    await tabs.open('/d/b.odt');
    await settle();
    document.querySelector('[data-tab="tab-1"] .grt-tab-name').click();
    expect(win.calls).toContainEqual(['tab_show', { label: 'tab-1' }]);
    document.querySelector('[data-close="tab-1"]').click();
    expect(win.calls).toContainEqual(['tab_close', { label: 'tab-1' }]);
    document.querySelector('[data-tab="main"]').dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(win.calls).toContainEqual(['tab_close', { label: 'main' }]);
    document.querySelector('.grt-tab-new').click();
    expect(win.calls.filter(([c]) => c === 'tab_open')).toHaveLength(2);
  });

  it('answers Ctrl+T, Ctrl+W, and Ctrl+Tab both ways only when there is somewhere to go', async () => {
    press({ key: 'Tab' });
    expect(win.calls.some(([c]) => c === 'tab_step')).toBe(false);
    press({ key: 't', code: 'KeyT' });
    await settle();
    expect(win.calls.filter(([c]) => c === 'tab_open')).toHaveLength(1);
    press({ key: 'Tab' });
    press({ key: 'Tab', shiftKey: true });
    expect(win.calls.filter(([c]) => c === 'tab_step').map(([, a]) => a.forward)).toEqual([true, false]);
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 'w', code: 'KeyW' });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(win.calls).toContainEqual(['tab_close', { label: 'main' }]);
  });

  it('offers the same commands as a Window menu and as palette entries', () => {
    const menu = tabs.menu();
    expect(menu.label).toBe('Window');
    const labels = menu.items.filter((i) => i !== 'separator').map((i) => i.label);
    expect(labels).toEqual(['New Tab', 'Open in New Tab…', 'Close Tab', 'Next Tab', 'Previous Tab']);
    expect(menu.items.every((i) => i === 'separator' || !i.shortcut)).toBe(true);
    const commands = tabs.commands();
    expect(commands.map((c) => c.label)).toEqual(labels);
    expect(commands.find((c) => c.label === 'Next Tab').enabled()).toBe(false);
  });

  it('opens a chosen file in a new tab, and nothing when the choice is cancelled', async () => {
    const picks = ['/d/c.odt', null];
    tabs.pickFile = async () => picks.shift();
    await tabs.openFile();
    await tabs.openFile();
    expect(win.calls.filter(([c]) => c === 'tab_open')).toEqual([['tab_open', { path: '/d/c.odt' }]]);
  });
});
