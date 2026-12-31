/** The guide: F1 opens local pages beside the document, searched as they are typed and drawn as text only. */

/**
 * A page of the guide. A block is a paragraph, a list, a table of keys, or links to other pages by their ids.
 * @typedef {{id: string, title: string, body: (string | {list: string[]} | {keys: [string, string][]} | {see: string[]})[]}} HelpPage
 */

const COMMON = [
  {
    id: 'commands',
    title: 'Finding a command',
    body: [
      'Ctrl+K opens Search Commands: type a few letters of what you want and press Enter. The names LibreOffice gives its commands find them too.',
      'F10 opens the first menu, and Alt with a menu\'s first letter opens that menu, where the program has a menu bar.',
    ],
  },
  {
    id: 'saving',
    title: 'Saving',
    body: [
      'A save replaces the file whole or not at all: if the computer stops while saving, the file on disk is the old version or the new one, never half of each.',
      'A file from another program is read as well as GRT can. When something did not come across, GRT lists it before you work on the file.',
    ],
  },
  {
    id: 'tabs',
    title: 'Documents in tabs',
    body: [
      'Ctrl+T opens a new document in a tab of the same window, and Window › Open in New Tab… opens a file there. The tabs show above the document once there are two.',
      'Ctrl+Tab and Ctrl+Shift+Tab go to the next and the previous tab; Ctrl+W closes the one in front. A tab with unsaved changes asks first, and closing the window asks each such tab in turn.',
      'If the program stops with unsaved changes in several tabs, the next start offers them back one after another, each in a tab of its own.',
    ],
  },
  {
    id: 'privacy',
    title: 'Privacy',
    body: [
      'GRT never connects to the network: it checks for no updates, sends no telemetry, and fetches no fonts or pictures.',
      'It keeps no list of recent files, and what it saves names no one.',
    ],
  },
];

let installed = null;
let pane = null;
let returnFocus = null;

/** Every shortcut of a menu bar's definitions, in menu order, once each. */
export function shortcutsOf(menus) {
  const keys = [];
  const seen = new Set();
  const walk = (items) => {
    for (const item of items ?? []) {
      if (!item || typeof item !== 'object') continue;
      if (item.shortcut && !seen.has(item.shortcut)) { seen.add(item.shortcut); keys.push([item.shortcut, item.label.replace(/…$/, '')]); }
      walk(item.items);
    }
  };
  walk(menus);
  return keys;
}

/** The keys named by palette commands, for programs without a menu bar; a hint that is not a key is left out. */
export function shortcutsOfCommands(commands) {
  const keys = [];
  const seen = new Set();
  for (const command of commands) {
    const hint = String(command.hint ?? '');
    if (!/^((Ctrl|Alt|Shift|Meta)\+.+|F\d{1,2}|[A-Z]|Delete|Escape|Home|End|Page ?(Up|Down))$/.test(hint) || seen.has(hint)) continue;
    seen.add(hint);
    keys.push([hint, command.label.replace(/…$/, '')]);
  }
  return keys;
}

/** The pages of a program: where to start, its own pages, the shared ones, then its keys from the menu bar or the palette. */
export function helpPages({ name, about = null, pages = [], menus = null, commands = null }) {
  const start = {
    id: 'start',
    title: 'Getting started',
    body: [
      `${name} is ${about ? `the ${about} program` : 'a program'} of the GRT Suite.`,
      'Search Commands (Ctrl+K) finds every command by its name. This guide opens with F1 and closes with F1 or Escape.',
    ],
  };
  const keys = menus ? shortcutsOf(typeof menus === 'function' ? menus() : menus)
    : commands ? shortcutsOfCommands(typeof commands === 'function' ? commands() : commands) : [];
  return [start, ...pages, ...COMMON, ...(keys.length ? [{ id: 'keys', title: 'Keyboard shortcuts', body: [{ keys }] }] : [])];
}

const fold = (text) => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pageText = (page) => [page.title, ...page.body.map((b) => (typeof b === 'string' ? b : b.list ? b.list.join(' ') : b.keys ? b.keys.flat().join(' ') : ''))].join(' ');

/** The pages holding every word of a query, those with it in the title first. */
export function searchHelp(pages, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return pages;
  const found = pages.filter((p) => words.every((w) => fold(pageText(p)).includes(w)));
  return found.sort((a, b) => Number(words.some((w) => fold(b.title).includes(w))) - Number(words.some((w) => fold(a.title).includes(w))));
}

function make(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

/** A page drawn as text; a link to another page of the guide opens it, and one to a page the program lacks is left out. */
function drawPage(article, page, pages = []) {
  article.replaceChildren(make('h2', { textContent: page.title }), ...page.body.map((block) => {
    if (typeof block === 'string') return make('p', { textContent: block });
    if (block.list) return make('ul', {}, block.list.map((line) => make('li', { textContent: line })));
    if (block.see) {
      const links = block.see.map((id) => pages.find((p) => p.id === id)).filter(Boolean).map((target) => {
        const button = make('button', { type: 'button', textContent: target.title });
        button.onclick = () => drawPage(article, target, pages);
        return button;
      });
      return links.length ? make('p', { className: 'grt-help-see' }, ['See also: ', ...links.flatMap((link, i) => (i ? [', ', link] : [link]))]) : null;
    }
    return make('table', {}, block.keys.map(([key, what]) => make('tr', {}, [make('td', {}, [make('kbd', { textContent: key })]), make('td', { textContent: what })])));
  }).filter(Boolean));
  article.dataset.page = page.id;
}

/** Whether the guide is on screen. */
export function isHelpOpen() {
  return !!pane?.isConnected;
}

export function closeHelp() {
  if (!pane) return;
  pane.remove();
  pane = null;
  returnFocus?.focus?.();
  returnFocus = null;
}

/**
 * Opens the guide beside the document, on a page when one is named.
 * @param {?string} topic a page's id
 */
export function openHelp(topic = null) {
  if (!installed) return;
  const pages = helpPages(installed);
  if (!pane) {
    returnFocus = document.activeElement;
    const search = make('input', { type: 'search', placeholder: 'Search the guide', className: 'grt-help-search' });
    search.setAttribute('aria-label', 'Search the guide');
    const close = make('button', { type: 'button', className: 'grt-help-close', textContent: '×', title: 'Close (Esc)' });
    close.setAttribute('aria-label', 'Close the guide');
    const list = make('ul', { className: 'grt-help-topics' });
    const article = make('article', { className: 'grt-help-page' });
    article.tabIndex = -1;
    pane = make('aside', { id: 'grt-help', className: 'grt-help' }, [
      make('header', {}, [make('h1', { textContent: `${installed.name} Help` }), close]), search, list, article,
    ]);
    pane.setAttribute('aria-label', `${installed.name} Help`);
    const show = (shown) => {
      list.replaceChildren(...shown.map((page) => {
        const button = make('button', { type: 'button', textContent: page.title });
        button.onclick = () => drawPage(article, page, pages);
        return make('li', {}, [button]);
      }));
      if (shown.length) drawPage(article, shown[0], pages);
      else article.replaceChildren(make('p', { textContent: 'No page holds those words.' }));
    };
    search.oninput = () => show(searchHelp(pages, search.value));
    close.onclick = closeHelp;
    pane.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); closeHelp(); }
    });
    show(pages);
    document.body.append(pane);
    search.focus();
  }
  const page = pages.find((p) => p.id === topic);
  if (page) drawPage(pane.querySelector('.grt-help-page'), page, pages);
}

/**
 * Makes F1 open the guide of a program.
 * @param {{name: string, about?: string, pages?: HelpPage[], menus?: Object[] | (() => Object[]), commands?: Object[] | (() => Object[])}} guide
 */
export function installHelp(guide) {
  if (!installed) {
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'F1' || event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (isHelpOpen()) closeHelp(); else openHelp();
    });
  }
  installed = guide;
}
