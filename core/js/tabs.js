/** Documents in tabs: a strip over the page with the window's documents, shown once there are two or more. */

import { escapeHtml } from './panel.js';

export const TABS_CHANGED = 'grt://tabs';

/** What a tab is called when its page gave no title yet. */
const UNTITLED = 'Untitled';

/**
 * The strip and the commands behind it.
 * @param {{bridge?: object, doc?: Document, pickFile?: () => Promise<string|null>, currentPath?: () => ?string, toast?: (text: string) => void}} options
 */
export class Tabs {
  constructor({ bridge = globalThis.window?.__TAURI__, doc = globalThis.document, pickFile = null, currentPath = null, toast = () => {} } = {}) {
    this.bridge = bridge;
    this.doc = doc;
    this.pickFile = pickFile;
    this.currentPath = currentPath;
    this.toast = toast;
    this.state = { tabs: [], active: null, me: null };
    this.strip = null;
  }

  invoke(command, args) {
    return this.bridge.core.invoke(command, args);
  }

  /** Puts the strip on the page, follows the other tabs and tells them this page's title. */
  async install() {
    const strip = this.doc.createElement('nav');
    strip.className = 'grt-tabs hidden';
    strip.setAttribute('role', 'tablist');
    strip.setAttribute('aria-label', 'Documents');
    this.doc.body.prepend(strip);
    this.strip = strip;
    strip.addEventListener('click', (event) => this.clicked(event));
    strip.addEventListener('auxclick', (event) => {
      const tab = event.target.closest('[data-tab]');
      if (event.button === 1 && tab) this.close(tab.dataset.tab);
    });
    this.doc.addEventListener('keydown', (event) => this.keyed(event), true);
    await this.bridge.event.listen(TABS_CHANGED, (event) => this.show({ ...event.payload, me: this.state.me }));
    this.show(await this.invoke('tab_list'));
    this.followTitle();
  }

  /** Sends the page's title to the window whenever it changes. */
  followTitle() {
    let last = null;
    const send = () => {
      const title = this.doc.title;
      if (title === last) return;
      last = title;
      this.invoke('tab_title', { title }).catch(() => {});
    };
    new MutationObserver(send).observe(this.doc.head, { subtree: true, childList: true, characterData: true });
    send();
  }

  /** Draws the strip from what the window says. */
  show(answer) {
    // A program run without the window's tabs answers nothing.
    const state = answer ?? { tabs: [], me: null };
    this.state = state;
    const strip = this.strip;
    if (!strip) return;
    const tabs = state.tabs ?? [];
    strip.classList.toggle('hidden', tabs.length < 2);
    strip.innerHTML = tabs.map(({ label, title }) => {
      const name = escapeHtml(title || UNTITLED);
      const front = label === state.me;
      return `<div class="grt-tab${front ? ' active' : ''}" role="tab" aria-selected="${front}" data-tab="${escapeHtml(label)}" title="${name}">`
        + `<span class="grt-tab-name">${name}</span>`
        + `<button type="button" class="grt-tab-close" data-close="${escapeHtml(label)}" aria-label="Close ${name}" tabindex="-1">×</button></div>`;
    }).join('') + '<button type="button" class="grt-tab-new" aria-label="New tab" title="New tab (Ctrl+T)">+</button>';
  }

  clicked(event) {
    const close = event.target.closest('[data-close]');
    if (close) { this.close(close.dataset.close); return; }
    if (event.target.closest('.grt-tab-new')) { this.open(); return; }
    const tab = event.target.closest('[data-tab]');
    if (tab && tab.dataset.tab !== this.state.me) this.invoke('tab_show', { label: tab.dataset.tab }).catch(() => {});
  }

  /** Ctrl+T, Ctrl+W, Ctrl+Tab and Ctrl+Shift+Tab, answered here so menus only show them. */
  keyed(event) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.repeat) return;
    let action = null;
    if (event.key === 'Tab' && (this.state.tabs ?? []).length > 1) action = () => this.step(!event.shiftKey);
    else if (event.code === 'KeyT' && !event.shiftKey) action = () => this.open();
    else if (event.code === 'KeyW' && !event.shiftKey) action = () => this.close();
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  }

  /** A new tab, empty or with a file. */
  async open(path = null) {
    try {
      await this.invoke('tab_open', { path });
    } catch (err) {
      this.toast(err?.message ?? String(err));
    }
  }

  /** A new tab with a file chosen now. */
  async openFile() {
    if (!this.pickFile) return this.open();
    const path = await this.pickFile();
    if (path) await this.open(path);
    return undefined;
  }

  /** Window › New Window: the same file again in a tab of its own, read from disk; saving either warns if the other saved first. */
  async sameFile() {
    const path = this.currentPath?.() ?? null;
    if (!path) { this.toast('This document is not saved yet, so the new tab starts empty'); return this.open(); }
    return this.open(path);
  }

  /** Closes a tab, this one when none is named; one with unsaved work asks first. */
  close(label = this.state.me) {
    return this.invoke('tab_close', { label }).catch((err) => this.toast(err?.message ?? String(err)));
  }

  step(forward) {
    return this.invoke('tab_step', { forward }).catch(() => {});
  }

  /** The window menu every program shows. */
  menu() {
    const many = () => (this.state.tabs ?? []).length > 1;
    return {
      label: 'Window',
      items: [
        { label: 'New Tab', keys: 'Ctrl+T', run: () => this.open(), aliases: ['New document tab'] },
        ...(this.currentPath ? [{ label: 'New Window', run: () => this.sameFile(), aliases: ['Same document again', 'Second view'] }] : []),
        { label: 'Open in New Tab…', run: () => this.openFile(), aliases: ['Open in a new window'] },
        { label: 'Close Tab', keys: 'Ctrl+W', run: () => this.close(), aliases: ['Close Window', 'Close document'] },
        'separator',
        { label: 'Next Tab', keys: 'Ctrl+Tab', run: () => this.step(true), enabled: many },
        { label: 'Previous Tab', keys: 'Ctrl+Shift+Tab', run: () => this.step(false), enabled: many },
      ],
    };
  }

  /** The same commands for a program without a menu bar. */
  commands() {
    return this.menu().items.filter((item) => item !== 'separator').map((item) => ({
      id: `tabs/${item.label}`, label: item.label, hint: item.keys ?? '', detail: 'Window',
      aliases: item.aliases ?? [], enabled: () => (item.enabled ? item.enabled() : true), run: item.run,
    }));
  }
}

/** The menus with the Window menu put before Help, as office programs place it. */
export function withWindowMenu(menus, tabs) {
  const help = menus.findIndex((menu) => menu.label === 'Help');
  const out = [...menus];
  out.splice(help < 0 ? out.length : help, 0, tabs.menu());
  return out;
}

/** The same, in place, for a program whose menus are a constant. */
export function addWindowMenu(menus, tabs) {
  const help = menus.findIndex((menu) => menu.label === 'Help');
  menus.splice(help < 0 ? menus.length : help, 0, tabs.menu());
  return menus;
}
