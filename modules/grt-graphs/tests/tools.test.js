// @vitest-environment jsdom

/** Draw's Tools, Edit, File, Window and Help menus in Graphs: the language tools, fields, Paste Special, forms, ImageMap, colours, media, Redact and versions. */

import { describe, it, expect, beforeEach, vi } from 'vitest';

// The program's commands, answered by each test; the shared modules take invoke as they load.
const answers = vi.hoisted(() => {
  const out = {};
  window.__TAURI__ = { core: { invoke: async (command, payload) => { if (!out[command]) throw new Error(`No ${command}`); return out[command](payload); } } };
  return out;
});

import { GraphModel } from '../src/js/model.js';
import { graphsDrawing } from '../src/js/drawing.js';
import { graphsMenus } from '../src/js/menus.js';
import { graphTools, XML_FILTERS } from '../src/js/graph-tools.js';
import { textLines, listedLines, useBreaks, toSvg, toPrintPage } from '../src/js/export.js';
import { opaqueRedactions, redacts } from '../src/js/core/draw/objects.js';
import { Renderer } from '../src/js/render.js';
import { readOdg, writeOdg } from '../src/js/core/formats/odg.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { replaceColours } from '../src/js/core/draw/image-filters.js';
import { controlProperties, formProperties, formNavigator, activationOrder } from '../src/js/core/draw/form-dialogs.js';
import { fieldMark, fieldParts } from '../src/js/core/formats/text-fields.js';
import { written } from '../src/js/core/hanja.js';
import { Tabs, addWindowMenu } from '../src/js/core/tabs.js';

const SVG = 'http://www.w3.org/2000/svg';
const noop = () => {};
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

beforeEach(() => {
  document.body.innerHTML = '<div id="overlay" class="hidden"><h2 id="panel-title"></h2><div id="panel-body"></div><div id="panel-actions"><button id="panel-cancel"></button><button id="panel-confirm"></button></div></div>';
  for (const key of Object.keys(answers)) delete answers[key];
});

const wait = () => new Promise((resolve) => { setTimeout(resolve, 0); });

/** Fills the open dialog's fields and presses its OK, or a choice's button. */
async function answer(promise, values = {}, choice = null) {
  await wait();
  for (const [key, value] of Object.entries(values)) {
    const field = document.querySelector(`#panel-body [data-field="${key}"]`);
    if (field.type === 'radio') document.querySelector(`#panel-body [data-field="${key}"][value="${value}"]`).checked = true;
    else if (field.type === 'checkbox') field.checked = value; else field.value = value;
  }
  (choice ? document.querySelector(`[data-choice="${choice}"]`) : document.getElementById('panel-confirm')).click();
  return promise;
}

function harness(extra = {}) {
  const model = new GraphModel();
  const toasts = [];
  const canvas = document.createElementNS(SVG, 'svg');
  document.body.append(canvas);
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });
  const app = {
    canvas, renderer: { toDiagram: (x, y) => ({ x, y }), view: { x: 0, y: 0, scale: 1 } }, interaction: { selection: new Set() },
    model: () => model, change: (mutate) => { const before = model.snapshot(); if (mutate() === false) model.restore(before); },
    draw: noop, refresh: noop, toast: (t) => toasts.push(t), snapshot: () => model.snapshot(), commit: noop, ...extra,
  };
  const g = graphsDrawing(app);
  return { model, g, toasts, app, canvas };
}

function tools(model, { chosen = { nodes: [], objects: [] }, editor = null, clipboard = null } = {}) {
  const toasts = [];
  const commits = [];
  const t = graphTools({
    model: () => model, change: (mutate) => mutate(), commit: (before) => commits.push(before), draw: noop, toast: (x) => toasts.push(x),
    chosen: () => chosen, editor: () => editor, language: () => 'en-US', clipboard: async () => clipboard,
    addText: (text) => model.addNode({ x: 0, y: 0, w: 160, h: 30, text, style: 'text' }),
  });
  return { t, toasts, commits };
}

const odg = (model, options) => writeOdg(model.toJSON(), options);
const entry = (written, name) => written.entries.find((e) => e.name === name)?.data;
const back = (written) => readOdg(decodeBlock(encodeBlock(written.entries)));

describe('Tools › Thesaurus and Language', () => {
  it('puts a synonym in place of the word at the caret, and of a shape holding one word', async () => {
    answers.thesaurus_lookup = ({ word }) => (word === 'quick' ? [{ pos: 'adj', words: ['fast', 'rapid'] }] : []);
    const model = new GraphModel();
    const input = document.createElement('input');
    input.value = 'a quick fox';
    input.setSelectionRange(4, 4);
    const { t } = tools(model, { editor: input });
    const done = t.thesaurus();
    await wait();
    expect(document.getElementById('panel-title').textContent).toBe('Thesaurus');
    document.querySelector('[data-th-pick="fast"]').click();
    expect(await answer(done, {}, 'replace')).toBe(true);
    expect(input.value).toBe('a fast fox');

    const node = model.addNode({ x: 0, y: 0, text: 'Quick' });
    const one = tools(model, { chosen: { nodes: [node.id], objects: [] } });
    answers.thesaurus_lookup = ({ word }) => (word === 'quick' ? [{ pos: 'adj', words: ['swift'] }] : []);
    const second = one.t.thesaurus();
    await wait();
    document.querySelector('[data-th-pick="swift"]').click();
    await answer(second, {}, 'replace');
    expect(model.node(node.id).text).toBe('Swift');
    model.addNode({ x: 0, y: 99, text: 'two words' });
    const none = tools(model);
    expect(await none.t.thesaurus()).toBe(false);
    expect(none.toasts[0]).toMatch(/one word/);
  });

  it('sets the language of all the text, which ODG keeps as Draw does', async () => {
    const model = new GraphModel();
    const { t } = tools(model);
    await answer(t.languageForAll(), { lang: 'it-IT' });
    expect(model.meta.language).toBe('it-IT');
    const written = odg(model);
    expect(entry(written, 'styles.xml')).toMatch(/<style:default-style style:family="graphic"><style:text-properties fo:language="it" fo:country="IT"\/>/);
    expect(back(written).document.meta.language).toBe('it-IT');
    await answer(t.languageForAll(), { lang: 'zxx' });
    expect(back(odg(model)).document.meta.language).toBe('zxx');
    await answer(t.languageForAll(), { lang: '' });
    expect(model.meta.language).toBeUndefined();
    expect(new GraphModel({ meta: { language: '<x>' } }).meta.language).toBeUndefined();
  });

  it('hyphenates the chosen shapes, breaking long words where the patterns allow, and ODG keeps it', () => {
    const model = new GraphModel();
    const node = model.addNode({ x: 0, y: 0, w: 50, h: 60, text: 'internationalisation' });
    const { t } = tools(model, { chosen: { nodes: [node.id], objects: [] } });
    t.hyphenation();
    expect(model.node(node.id).textLook.hyphenate).toBe(true);
    expect(t.hyphenationOn()).toBe(true);
    // Patterns read: breaks at the places they give, each line ending in a hyphen.
    useBreaks((word) => (word === 'internationalisation' ? [5, 10, 15] : []));
    expect(listedLines(model.node(node.id))).toEqual(['inter-', 'natio-', 'nalis-', 'ation']);
    // None read: a word longer than a line is cut where the line ends.
    useBreaks(null);
    expect(textLines('internationalisation', 80, { breaks: null })).toEqual(['internatio-', 'nalisation']);
    expect(textLines('a internationalisation', 80)).toEqual(['a', 'internationalisation']);
    const written = odg(model);
    expect(entry(written, 'content.xml')).toContain('fo:hyphenate="true"');
    expect(back(written).document.pages[0].nodes[0].textLook.hyphenate).toBe(true);
    t.hyphenation();
    expect(model.node(node.id).textLook.hyphenate).toBeUndefined();
  });

  it('converts Hangul to Hanja through the shared walk, kept as one step to undo', async () => {
    answers.hanja_words = ({ text }) => (text.includes('한국') ? [{ from: 0, to: 2, word: '한국', choices: [{ text: '韓國', meaning: 'Korea' }] }] : []);
    const model = new GraphModel();
    const node = model.addNode({ x: 0, y: 0, text: '한국 사람' });
    const { t, commits, toasts } = tools(model);
    const done = t.hanja();
    await answer(Promise.resolve(), { direction: 'hanja', format: 'plain' });
    await wait();
    document.querySelector('[data-choice="replace"]').click();
    expect(await done).toBe(1);
    expect(model.node(node.id).text).toBe('韓國 사람');
    expect(commits).toHaveLength(1);
    expect(toasts.at(-1)).toBe('1 word(s) converted');
    expect(written('한국', '韓國', 'before')).toBe('韓國(한국)');
  });
});

describe('Edit › Fields… and Paste Special', () => {
  it('makes a date field fixed at the day typed, and names the author', async () => {
    const model = new GraphModel();
    const node = model.addNode({ x: 0, y: 0, text: `On ${fieldMark('date')} by ${fieldMark('author', { name: 'A' })}` });
    const { t } = tools(model);
    await answer(t.editFields(), { how0: 'fixed', at0: '2024-03-05', name1: 'Ada' });
    const parts = fieldParts(model.node(node.id).text).filter((p) => p.field);
    expect(parts[0]).toMatchObject({ field: 'date' });
    expect(parts[0].value.slice(0, 10)).toBe('2024-03-05');
    expect(parts[1]).toEqual({ field: 'author', value: 'Ada' });
    await answer(t.editFields(), { how0: 'variable' });
    expect(fieldParts(model.node(node.id).text)[1]).toEqual({ field: 'date' });
    const empty = tools(new GraphModel());
    expect(await empty.t.editFields()).toBe(false);
    expect(empty.toasts[0]).toMatch(/no field/);
  });

  it('pastes the clipboard as plain text, at the caret or as a new text box, and HTML without its scripts', async () => {
    const model = new GraphModel();
    const input = document.createElement('input');
    input.value = 'ab';
    input.setSelectionRange(1, 1);
    expect(await tools(model, { editor: input, clipboard: { text: 'X\nY' } }).t.pasteUnformatted()).toBe(true);
    expect(input.value).toBe('aX Yb');
    await tools(model, { clipboard: { text: 'plain' } }).t.pasteUnformatted();
    expect(model.nodes.at(-1).text).toBe('plain');
    const special = tools(model, { clipboard: { text: 'plain', html: '<p>Bold <b>part</b><script>alert(1)</script></p>' } });
    await answer(special.t.pasteSpecial(), { as: 'html' });
    expect(model.nodes.at(-1).text).toBe('Bold part');
    expect(await tools(model, { clipboard: null }).t.pasteUnformatted()).toBe(false);
  });
});

describe('Tools › Forms', () => {
  it('asks for a list box\'s entries and fills a group box with option buttons, with Control Wizards on', async () => {
    const { model, g } = harness();
    expect(g.forms.wizards()).toBe(true);
    g.forms.insert('list');
    await answer(Promise.resolve(), { entries: 'One\nTwo\n\nThree' });
    expect(model.objects[0].control.entries).toEqual(['One', 'Two', 'Three']);
    g.forms.insert('group');
    await answer(Promise.resolve(), { label: 'Size', entries: 'Small\nLarge' });
    const radios = model.objects.filter((o) => o.control?.type === 'radio');
    expect(radios.map((o) => o.control.label)).toEqual(['Small', 'Large']);
    expect(new Set(radios.map((o) => o.control.group)).size).toBe(1);
    g.forms.toggleWizards();
    const before = model.objects.length;
    g.forms.insert('combo');
    await wait();
    expect(document.getElementById('overlay').classList.contains('hidden')).toBe(true);
    expect(model.objects.length).toBe(before + 1);
  });

  it('sets a control\'s properties, renames the form, goes through the Navigator and orders the tabs', async () => {
    const { model, g, toasts } = harness();
    g.forms.toggleWizards();
    g.forms.insert('text');
    g.forms.insert('checkbox');
    const [text, box] = model.objects;
    g.layer.select([text.id]);
    await answer(controlProperties(g.forms, noop), { name: 'Surname', default: 'Rossi', maxLength: '20' });
    expect(model.objects[0].control).toMatchObject({ name: 'Surname', default: 'Rossi' });
    await answer(formProperties(g.forms), { name0: 'Survey', action0: 'https://example.org/send', newName: 'Second' }, 'ok');
    expect(g.forms.forms().map((f) => f.name)).toEqual(['Survey', 'Second']);
    expect(model.objects.every((o) => o.control.form === 'Survey')).toBe(true);
    const written = back(odg(model));
    expect(written.document.pages[0].forms.map((f) => f.name)).toEqual(expect.arrayContaining(['Survey']));
    await answer(formNavigator(g.forms), { pick: box.id }, 'select');
    expect([...g.layer.selection]).toEqual([box.id]);
    const order = activationOrder(g.forms, noop);
    await answer(Promise.resolve(), { pick: box.id }, 'up');
    await answer(order, {}, 'ok');
    expect(model.objects.find((o) => o.id === box.id).control.tabIndex).toBe(1);
    expect(model.objects.find((o) => o.id === text.id).control.tabIndex).toBe(2);
    g.layer.select([]);
    expect(await controlProperties(g.forms, (x) => toasts.push(x))).toBe(false);
  });

  it('adds a text box bound to a field by name, with its label, and ODG keeps the field', async () => {
    const { model, g, toasts } = harness();
    const id = await answer(g.forms.addField(), { field: 'Surname' });
    const box = model.objects.find((o) => o.id === id);
    expect(box.control).toMatchObject({ type: 'text', field: 'Surname', name: 'Surname' });
    const label = model.objects.find((o) => o.control.type === 'label');
    expect(label.control.label).toBe('Surname');
    expect(label.x + label.w).toBeLessThanOrEqual(box.x);
    expect(entry(odg(model), 'content.xml')).toContain('form:data-field="Surname"');
    expect(back(odg(model)).document.pages[0].objects.find((o) => o.control.type === 'text').control.field).toBe('Surname');
    expect(await answer(g.forms.addField(), { field: ' ' })).toBeNull();
    expect(toasts.at(-1)).toBe('Type the name of a field');
  });

  it('keeps Open in Design Mode and Automatic Control Focus in ODG', () => {
    const { model, g } = harness();
    g.forms.toggleWizards();
    g.forms.insert('text');
    expect([g.forms.optionOn('openInDesign'), g.forms.optionOn('autoFocus')]).toEqual([true, false]);
    g.forms.option('openInDesign');
    g.forms.option('autoFocus');
    const written = odg(model);
    expect(entry(written, 'content.xml')).toMatch(/form:apply-design-mode="false"/);
    expect(entry(written, 'content.xml')).toMatch(/form:automatic-focus="true"/);
    expect(new GraphModel(back(written).document).meta.formOptions).toEqual({ openInDesign: false, autoFocus: true });
  });
});

describe('Tools › ImageMap, Color Replacer and Media Player', () => {
  it('finds the area under a point, through the picture\'s turn, and ODG keeps the map', () => {
    const { model, g } = harness();
    model.addObject({ kind: 'image', x: 100, y: 100, w: 200, h: 100, resource: PNG, imageMap: [
      { shape: 'rect', x: 0, y: 0, w: 50, h: 50, href: 'https://example.org/a', title: 'A' },
      { shape: 'circle', cx: 150, cy: 50, r: 20, href: 'https://example.org/b' },
      { shape: 'rect', x: 60, y: 0, w: 20, h: 20, href: 'https://example.org/off', active: false },
    ] });
    expect(g.imageMap.at({ x: 110, y: 110 }).area.title).toBe('A');
    expect(g.imageMap.at({ x: 250, y: 150 }).area.href).toBe('https://example.org/b');
    expect(g.imageMap.at({ x: 165, y: 105 })).toBeNull();
    expect(g.imageMap.at({ x: 10, y: 10 })).toBeNull();
    const kept = back(odg(model)).document.pages[0].objects[0];
    expect(kept.imageMap.map((a) => a.href)).toEqual(['https://example.org/a', 'https://example.org/b', 'https://example.org/off']);
    expect(kept.imageMap[2].active).toBe(false);
    expect(new GraphModel({ pages: [{ objects: [{ kind: 'image', x: 0, y: 0, w: 1, h: 1, resource: PNG, imageMap: [{ shape: 'star' }] }] }] }).objects[0].imageMap).toBeUndefined();
  });

  it('replaces colours within their tolerance, or makes them transparent, and fills what was transparent', () => {
    const img = { width: 4, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255, 250, 250, 250, 255, 0, 0, 0, 255, 9, 9, 9, 0]) };
    const out = replaceColours(img, [{ from: '#ffffff', to: '#ff0000', tolerance: 5 }, { from: '#000000', to: 'transparent', tolerance: 0 }], '#00ff00');
    expect([...out.data]).toEqual([255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 0, 0, 255, 0, 255]);
    expect([...img.data.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    expect([...replaceColours(img, [{ from: 'red', to: '#000000' }]).data]).toEqual([...img.data]);
  });

  it('shows a sound\'s settings, never plays it, and ODG keeps Repeat, Mute and Volume', async () => {
    const { model, g } = harness();
    const done = g.mediaPlayer();
    await answer(done, {}, 'close');
    const o = model.addObject({ kind: 'media', x: 0, y: 0, w: 100, h: 100, media: { resource: 'data:audio/mpeg;base64,AAAA', mime: 'audio/mpeg', name: 'tune.mp3' } });
    g.layer.select([o.id]);
    const shown = g.mediaPlayer();
    await wait();
    expect(document.getElementById('panel-body').textContent).toContain('tune.mp3');
    expect(document.querySelector('audio, video')).toBeNull();
    await answer(shown, { loop: true, mute: true, volume: '-6' }, 'apply');
    expect(model.objects[0].media).toMatchObject({ loop: true, mute: true, volume: -6 });
    expect(back(odg(model)).document.pages[0].objects[0].media).toMatchObject({ loop: true, mute: true, volume: -6 });
  });
});

describe('Tools › Redact', () => {
  it('draws see-through redaction shapes, named as LibreOffice names them, kept both ways', () => {
    const { model, g } = harness();
    g.redact.rectangle();
    g.layer.startDrawing({ x: 10, y: 10 }, {});
    g.layer.drawMove(g.layer.gesture, { x: 110, y: 60 }, {});
    g.layer.drawUp(g.layer.gesture, {});
    g.redact.freeform();
    g.layer.startDrawing({ x: 200, y: 10 }, {});
    for (const p of [[240, 30], [260, 80], [210, 90]]) g.layer.drawMove(g.layer.gesture, { x: p[0], y: p[1] }, {});
    g.layer.drawUp(g.layer.gesture, {});
    expect(model.objects.map((o) => [o.kind, o.name, o.redaction])).toEqual([['shape', 'RectangleRedactionShape', true], ['path', 'FreeformRedactionShape', true]]);
    expect(model.objects[0].fillLook).toEqual({ type: 'solid', color: '#000000', transparency: 50 });
    expect(g.redact.count()).toBe(2);
    const kept = back(odg(model)).document.pages[0].objects;
    expect(new GraphModel({ pages: [{ objects: kept }] }).objects.map((o) => o.redaction)).toEqual([true, true]);
  });

  it('puts redactions over the nodes they hide, on the canvas and in every export', () => {
    const cover = { kind: 'shape', shape: 'rectangle', x: 0, y: 0, w: 200, h: 100, rotation: 0, redaction: true, name: 'RectangleRedactionShape', fillLook: { type: 'solid', color: '#000000', transparency: 50 }, line: { style: 'none' } };
    const model = new GraphModel({ pages: [{
      nodes: [{ id: 'n1', x: 10, y: 10, w: 100, h: 40, text: 'Secret', shape: 'rectangle', style: 'default' }],
      objects: [{ ...cover, id: 'g1', kind: 'group', name: 'Group', redaction: undefined, children: [{ ...cover, id: 'r1' }] }],
    }] });
    expect(redacts(model.objects[0])).toBe(true);
    opaqueRedactions(model.objects, '#010203');
    const svg = toSvg(model);
    expect(svg.indexOf('Secret')).toBeGreaterThan(0);
    expect(svg.lastIndexOf('#010203')).toBeGreaterThan(svg.indexOf('Secret'));
    expect(svg).not.toContain('fill-opacity');

    const printed = toPrintPage(model).primitives.map((p) => JSON.stringify(p));
    expect(printed.findLastIndex((p) => p.includes('#010203'))).toBeGreaterThan(printed.findLastIndex((p) => p.includes('Secret')));

    const xml = odg(model).entries.find((e) => e.name === 'content.xml').data;
    expect(xml.lastIndexOf('RectangleRedactionShape')).toBeGreaterThan(xml.indexOf('Secret'));

    const canvas = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const renderer = new Renderer(canvas);
    renderer.draw(model);
    expect(renderer.layers.redactions.childNodes).toHaveLength(1);
    expect(renderer.layers.nodes.compareDocumentPosition(renderer.layers.redactions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('Edit, Tools, File, Window and Help in the menus', () => {
  // Any action, and anything read from one, stands in for the program's own.
  const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });

  it('holds Draw\'s entries in Draw\'s order, each with its aliases', () => {
    const menus = graphsMenus(any);
    const labels = (menu) => menu.items.filter((x) => x !== 'separator').map((x) => x.label);
    const find = (path) => path.reduce((at, label) => (at.items ?? at).find((x) => x?.label === label), menus);
    expect(labels(find(['File', 'Wizards']))).toContain('Document Converter…');
    expect(labels(find(['Edit', 'Paste Special']))).toEqual(['Paste Unformatted Text', 'Paste Special…']);
    const tools = labels(find(['Tools']));
    for (const label of ['Spelling…', 'Automatic Spell Checking', 'Language', 'AutoCorrect Options…', 'ImageMap', 'Color Replacer', 'Media Player', 'Forms', 'Redact', 'Development Tools', 'XML Filter Settings…', 'Customize…', 'Options…']) expect(tools).toContain(label);
    // The word lists of Thesaurus and Hanja are not in this program, so the menu does not offer them.
    expect(tools).not.toContain('Thesaurus…');
    expect(labels(find(['Tools', 'Language']))).toEqual(['For All Text…', 'Hyphenation']);
    expect(labels(find(['Tools', 'Forms']))).toEqual(['Design Mode', 'Control Wizards', 'Control Properties…', 'Form Properties…', 'Form Navigator…', 'Activation Order…', 'Add Field…', 'Open in Design Mode', 'Automatic Control Focus']);
    expect(labels(find(['Tools', 'Redact']))).toEqual(['Rectangle', 'Freeform', 'Export Redacted PDF (Black)', 'Export Redacted PDF (White)', 'Export Preview PDF']);
    expect(labels(find(['Help'])).slice(0, 3)).toEqual(['GRT Graphs Help', 'What\'s This?', 'Show Tip of the Day']);
    const edit = find(['Edit']);
    expect(edit.items.find((x) => x.label === 'Edit Mode')).toMatchObject({ shortcut: 'Ctrl+Shift+M' });
    expect(labels(edit)).toContain('Fields…');
    expect(labels(find(['File']))).toContain('Versions…');
    const walk = (items) => items.flatMap((x) => (x === 'separator' ? [] : x.items ? walk(x.items) : [x]));
    const mine = ['Versions…', 'Document Converter…', 'Paste Unformatted Text', 'Paste Special…', 'Fields…', 'Edit Mode', 'Automatic Spell Checking', 'For All Text…', 'Hyphenation',
      'AutoCorrect Options…', 'ImageMap', 'Color Replacer', 'Media Player', 'Control Wizards', 'Form Navigator…', 'Freeform', 'Export Preview PDF', 'Development Tools', 'XML Filter Settings…', 'What\'s This?', 'Show Tip of the Day'];
    for (const item of walk(menus)) if (mine.includes(item.label)) expect(item.aliases?.length, item.label).toBeGreaterThan(0);
    expect(XML_FILTERS.map((f) => f[1])).toEqual(['odg', 'fodg', 'otg', 'svg']);
  });

  it('opens the same drawing again from Window › New Window, before Help', async () => {
    const opened = [];
    answers.tab_open = (payload) => { opened.push(payload); return null; };
    const tabs = new Tabs({ currentPath: () => '/drawings/plan.odg' });
    const menus = addWindowMenu(graphsMenus(any), tabs);
    expect(menus.map((m) => m.label).slice(-2)).toEqual(['Window', 'Help']);
    const item = menus.at(-2).items.find((x) => x.label === 'New Window');
    expect(item.aliases.length).toBeGreaterThan(0);
    await item.run();
    expect(JSON.stringify(opened)).toContain('/drawings/plan.odg');
  });
});

describe('File › Versions', () => {
  it('keeps each version as a whole ODG in the file, with no name or date, and in .grt as base64', () => {
    const model = new GraphModel();
    model.addNode({ x: 0, y: 0, text: 'now' });
    const zip = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]);
    model.versions = [{ comment: 'first draft', data: zip }];
    const written = odg(model);
    const data = entry(written, 'VersionList.xml');
    const list = typeof data === 'string' ? data : new TextDecoder().decode(data);
    expect(list).toContain('VL:comment="first draft"');
    expect(list).toContain('VL:creator=""');
    expect([...entry(written, 'Versions/Version1')]).toEqual([...zip]);
    expect(back(written).document.versions).toEqual([{ comment: 'first draft', data: zip }]);
    const json = model.toJSON();
    expect(typeof json.versions[0].data).toBe('string');
    expect(new GraphModel(JSON.parse(JSON.stringify(json))).versions[0].data).toEqual(zip);
    expect(writeOdg(model.toJSON(), { flat: true }).losses.lines().join(' ')).toMatch(/Versions/);
  });
});

describe('Tools › Automatic Spell Checking', () => {
  it('marks the words a node\'s text has wrong with a wavy line', () => {
    const model = new GraphModel();
    model.addNode({ x: 0, y: 0, w: 200, text: 'A mispeled word' });
    const renderer = new Renderer(document.createElementNS(SVG, 'svg'));
    renderer.draw(model, new Set(), { misspelt: (text) => (text.includes('mispeled') ? new Set(['mispeled']) : null) });
    const marks = renderer.layers.nodes.querySelectorAll('.misspelt');
    expect([...marks].map((m) => m.textContent)).toEqual(['mispeled']);
    expect(renderer.layers.nodes.querySelector('text').textContent).toBe('A mispeled word');
    renderer.draw(model, new Set(), {});
    expect(renderer.layers.nodes.querySelector('.misspelt')).toBeNull();
  });
});
