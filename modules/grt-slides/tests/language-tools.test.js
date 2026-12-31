// @vitest-environment jsdom

/** Tools: Spelling's pieces of text, Automatic Spell Checking, Thesaurus, Language, AutoCorrect, and the rest of the menu. */

import { describe, it, expect, vi } from 'vitest';

// The program's own conversion tables are not part of the tests; the dialogs are what is replaced.
vi.mock('../src/js/core/cjk-conversion.js', () => ({
  askChinese: vi.fn(async () => (text) => text.replaceAll('汉', '漢').replaceAll('语', '語')),
  askHanja: vi.fn(async () => ({ toHanja: true, format: 'plain' })),
  walkHanja: vi.fn(async (texts) => { texts[0].set('Il 漢語 e teh'); return { done: 1, closed: false }; }),
}));
vi.mock('../src/js/core/language.js', async (original) => ({ ...(await original()), askLanguage: vi.fn(async () => 'it-IT') }));
vi.mock('../src/js/core/autocorrect-ui.js', async (original) => ({
  ...(await original()),
  autocorrectOptions: vi.fn(async (current) => ({ ...current, options: { ...current.options, quotes: false } })),
}));

const { SlidesModel } = await import('../src/js/model.js');
const { slidesMenus } = await import('../src/js/menus.js');
const { textTools } = await import('../src/js/text-tools.js');
const { textBoxCss } = await import('../src/js/export.js');
const { readOdp, writeOdp } = await import('../src/js/core/formats/odp.js');
const { readPptx } = await import('../src/js/core/formats/pptx-read.js');
const { writePptx } = await import('../src/js/core/formats/pptx-write.js');
const { decodeBlock, encodeBlock } = await import('../src/js/core/package.js');
const { autocorrectSettings } = await import('../src/js/core/autocorrect-ui.js');
const {
  textItems, replaceInItem, itemsToConvert, convertItem, rangesIn, autoSpelling, correctTyping, languageTools,
} = await import('../src/js/language-tools.js');

const through = (entries) => decodeBlock(encodeBlock(entries));
const partText = (entries, name) => { const d = entries.find((e) => e.name === name).data; return typeof d === 'string' ? d : new TextDecoder().decode(d); };
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });

function deck() {
  const model = new SlidesModel();
  const slide = model.slides[0];
  const box = model.addElement(slide.id, { kind: 'text', x: 10, y: 10, w: 400, h: 100, content: [{ text: 'Il ' }, { text: '汉语', bold: true }, { text: ' e teh' }] });
  const table = model.addElement(slide.id, { kind: 'table', x: 10, y: 200, w: 400, h: 100, rows: 1, cols: 2 });
  model.setCell(slide.id, table.id, 0, 1, '汉 cell');
  model.setNotes(slide.id, 'Notes 汉');
  return { model, slide, box, table };
}

describe('the Tools menu', () => {
  it('has Impress\'s entries, each running its own action and with aliases', () => {
    const calls = [];
    const record = (name) => (...args) => { calls.push(name); return args; };
    const named = (prefix) => new Proxy({}, { get: (_, key) => (key === 'marks' ? [] : record(`${prefix}.${String(key)}`)) });
    const a = new Proxy({
      text: named('text'), objects: named('objects'), language: named('language'),
      drawing: { act: named('draw'), menus: new Proxy({}, { get: (_, key) => (key === 'nameItems' ? () => [] : () => ({ label: 'X', items: [] })) }) },
      spelling: record('spelling'), toggleAutoSpelling: record('toggleAutoSpelling'), autoSpellingOn: () => true, thesaurus: record('thesaurus'),
      redact: record('redact'), autoRedact: record('autoRedact'), customize: record('customize'), settings: record('settings'), signatures: record('signatures'),
    }, { get: (target, key) => target[key] ?? any });
    const menus = slidesMenus({ a, has: any });
    const tools = menus.find((m) => m.label === 'Tools').items;
    const find = (path) => path.reduce((items, label) => (items.items ?? items).find((i) => i?.label === label), tools);
    for (const [path, name] of [
      [['Spelling…'], 'spelling'], [['Automatic Spell Checking'], 'toggleAutoSpelling'],
      [['Language', 'For All Text…'], 'language.forAllText'], [['Language', 'Hyphenation'], 'language.hyphenation'],
      [['AutoCorrect Options…'], 'language.options'], [['Redact'], 'redact'], [['Auto-Redact…'], 'autoRedact'],
      [['Customize…'], 'customize'], [['Options…'], 'settings'],
    ]) {
      const item = find(path);
      expect(item, path.join(' › ')).toBeTruthy();
      expect(item.aliases?.length).toBeGreaterThan(0);
      calls.length = 0;
      item.run();
      expect(calls).toEqual([name]);
    }
    expect(tools.map((i) => i?.label ?? i).slice(0, 5)).toEqual(['Spelling…', 'Automatic Spell Checking', 'Language', 'AutoCorrect Options…', 'separator']);
    // Their word lists are not in this program, so the menu does not offer them.
    expect(find(['Language']).items.map((i) => i?.label ?? i)).toEqual(['For All Text…', 'separator', 'Hyphenation']);
    expect(find(['Automatic Spell Checking']).checked()).toBe(true);
    // Macros' Digital Signature is the file's own, found under File.
    const file = menus.find((m) => m.label === 'File').items;
    const signatures = file.find((i) => i?.label === 'Digital Signatures');
    expect(signatures.items[0].aliases).toContain('Digital Signature… (macros)');
  });
});

describe('the pieces of text Spelling goes through', () => {
  it('are the boxes, the cells and the notes, each put right where it is', () => {
    const { model, slide, box, table } = deck();
    const items = textItems(model);
    expect(items.map((i) => i.text)).toEqual(['Il 汉语 e teh', '', '汉 cell', 'Notes 汉']);
    expect(items[0].lang).toBeUndefined();
    replaceInItem(model, items[0].key, 8, 11, 'the');
    expect(model.element(slide.id, box.id).content.map((r) => r.text).join('')).toBe('Il 汉语 e the');
    // The run the word was in keeps its look.
    expect(model.element(slide.id, box.id).content.find((r) => r.bold).text).toBe('汉语');
    replaceInItem(model, items[2].key, 2, 6, 'cella');
    expect(model.element(slide.id, table.id).cells[0][1]).toBe('汉 cella');
    replaceInItem(model, items[3].key, 0, 5, 'Note');
    expect(model.slide(slide.id).notes).toBe('Note 汉');
    model.language = 'it-IT';
    expect(textItems(model).every((i) => i.lang === 'it-IT')).toBe(true);
  });
});

describe('Chinese Conversion and Hangul/Hanja Conversion', () => {
  it('convert the chosen boxes and tables, or everything, keeping the looks', () => {
    const { model, slide, box, table } = deck();
    const convert = (t) => t.replaceAll('汉', '漢').replaceAll('语', '語');
    expect(itemsToConvert(model, [box]).map((i) => i.key)).toEqual([`t|${slide.id}|${box.id}`]);
    expect(itemsToConvert(model, [])).toHaveLength(4);
    for (const item of itemsToConvert(model, [])) convertItem(model, item.key, convert);
    expect(model.element(slide.id, box.id).content.find((r) => r.bold).text).toBe('漢語');
    expect(model.element(slide.id, table.id).cells[0][1]).toBe('漢 cell');
    expect(model.slide(slide.id).notes).toBe('Notes 漢');
    expect(convertItem(model, `t|${slide.id}|${box.id}`, convert)).toBe(false);
  });

  it('runs as one step that Undo takes back', async () => {
    const { model, slide, box } = deck();
    const steps = [];
    const tools = languageTools({ model: () => model, chosen: () => [box], change: (fn) => { steps.push(fn()); }, toast: () => {}, settings: () => ({}), update: async () => {} });
    await tools.chinese();
    expect(steps).toEqual([true]);
    expect(model.element(slide.id, box.id).content.map((r) => r.text).join('')).toBe('Il 漢語 e teh');
    expect(model.slide(slide.id).notes).toBe('Notes 汉');
    steps.length = 0;
    await tools.hanja();
    expect(steps).toHaveLength(1);
  });
});

describe('Language: For All Text and Hyphenation', () => {
  it('keeps the presentation\'s language in OpenDocument and PowerPoint', async () => {
    const { model, box } = deck();
    const tools = languageTools({ model: () => model, chosen: () => [box], change: (fn) => fn(), toast: () => {}, settings: () => ({}), update: async () => {} });
    await tools.forAllText();
    expect(model.language).toBe('it-IT');
    const json = model.toJSON();
    expect(new SlidesModel(json).language).toBe('it-IT');
    const packed = writeOdp(json);
    const styles = partText(packed.entries, 'styles.xml');
    expect(styles).toContain('<style:default-style style:family="graphic"><style:text-properties fo:language="it" fo:country="IT"/>');
    expect(readOdp(through(packed.entries)).document.language).toBe('it-IT');
    expect(readOdp(writeOdp(json, new Map(), { flat: true }).text).document.language).toBe('it-IT');
    const pptx = writePptx(json);
    const presentation = partText(pptx.entries, 'ppt/presentation.xml');
    expect(presentation).toContain('<p:defaultTextStyle><a:defPPr><a:defRPr lang="it-IT"/></a:defPPr></p:defaultTextStyle>');
    expect(readPptx(through(pptx.entries)).document.language).toBe('it-IT');
    // A tag that is not one is dropped.
    expect(new SlidesModel({ ...json, language: 'it-IT"><x' }).language).toBeNull();
  });

  it('breaks the chosen boxes\' words, drawn so and kept in OpenDocument', () => {
    const { model, slide, box } = deck();
    const tools = languageTools({ model: () => model, chosen: () => [model.element(slide.id, box.id)], change: (fn) => fn(), toast: () => {}, settings: () => ({}), update: async () => {} });
    expect(tools.hyphenationOn()).toBe(false);
    tools.hyphenation();
    expect(tools.hyphenationOn()).toBe(true);
    expect(textBoxCss(model.element(slide.id, box.id))).toContain('hyphens:auto');
    const json = new SlidesModel(model.toJSON()).toJSON();
    const content = partText(writeOdp(json).entries, 'content.xml');
    expect(content).toContain('fo:hyphenate="true"');
    const back = readOdp(through(writeOdp(json).entries)).document.slides[0].elements.find((e) => e.kind === 'text');
    expect(back.hyphenate).toBe(true);
    expect(writePptx(json).losses.lines()).toContain('Hyphenation, which PowerPoint does not do');
    tools.hyphenation();
    expect(model.element(slide.id, box.id).hyphenate).toBeUndefined();
  });
});

describe('Thesaurus', () => {
  it('puts the synonym picked in place of a box\'s one word', async () => {
    const model = new SlidesModel();
    const slide = model.slides[0];
    const box = model.addElement(slide.id, { kind: 'text', content: [{ text: 'happy', italic: true }] });
    const app = { model: () => model, slideId: () => slide.id, editing: () => null, chosen: () => [model.element(slide.id, box.id)], change: (fn) => fn(), toast: vi.fn() };
    const tools = textTools(app);
    const asked = [];
    expect(await tools.thesaurus(async (word) => { asked.push(word); return 'glad'; })).toBe(true);
    expect(asked).toEqual(['happy']);
    expect(model.element(slide.id, box.id).content).toEqual([{ text: 'glad', italic: true }]);
    app.chosen = () => [];
    expect(await tools.thesaurus(async () => 'x')).toBe(false);
    expect(app.toast).toHaveBeenCalled();
  });
});

describe('Automatic Spell Checking', () => {
  it('finds the words across the pieces of a box\'s text', () => {
    const node = document.createElement('div');
    node.innerHTML = '<div class="para"><span>Helo </span><span>wo</span><span>rld</span></div>';
    const ranges = rangesIn(node, [{ from: 0, to: 4 }, { from: 5, to: 10 }]);
    expect(ranges.map((r) => r.toString())).toEqual(['Helo', 'world']);
  });

  it('asks the dictionary about the boxes shown, once each, and marks what it said', async () => {
    const surface = document.createElement('div');
    surface.innerHTML = '<div class="el text" data-id="e1"><div class="para">Ciao mondoo</div></div><div class="el text editing" data-id="e2">skipped</div>';
    const asked = [];
    let on = true;
    const checker = { misspelled: async (text, lang) => { asked.push([text, lang]); return [{ from: 5, to: 11, word: 'mondoo' }]; } };
    const marks = autoSpelling({ checker, language: () => 'it-IT', on: () => on, surface: () => surface });
    expect(marks.draw()).toEqual([]);
    await new Promise((resolve) => { setTimeout(resolve, 250); });
    expect(asked).toEqual([['Ciao mondoo', 'it-IT']]);
    expect(marks.draw().map((r) => r.toString())).toEqual(['mondoo']);
    expect(asked).toHaveLength(1);
    on = false;
    expect(marks.draw()).toEqual([]);
  });
});

describe('AutoCorrect while typing', () => {
  const typed = (box, data) => {
    const event = { inputType: 'insertText', data, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    return { done: correctTyping(event, autocorrectSettings({}), box), event };
  };
  const boxWith = (html) => {
    const box = document.createElement('div');
    box.contentEditable = 'true';
    box.innerHTML = html;
    document.body.append(box);
    return box;
  };
  const caretAtEnd = (node) => window.getSelection().collapse(node, node.nodeType === 3 ? node.data.length : node.childNodes.length);

  it('replaces from the table, capitalises a sentence and makes quotes typographic', () => {
    const box = boxWith('<div class="para"><span>teh</span></div>');
    caretAtEnd(box.querySelector('span').firstChild);
    const { done, event } = typed(box, ' ');
    expect(done).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(box.textContent).toBe('The ');
    const empty = boxWith('<div class="para"></div>');
    caretAtEnd(empty.querySelector('.para'));
    expect(typed(empty, '"').done).toBe(true);
    expect(empty.textContent).toBe('“');
    // A letter typed in a word changes nothing.
    const word = boxWith('<div class="para"><span>wor</span></div>');
    caretAtEnd(word.querySelector('span').firstChild);
    expect(typed(word, 'd').done).toBe(false);
  });

  it('is off when the options say so, and its options are kept with the settings', async () => {
    const box = boxWith('<div class="para"><span>teh</span></div>');
    caretAtEnd(box.querySelector('span').firstChild);
    const event = { inputType: 'insertText', data: ' ', preventDefault() {} };
    expect(correctTyping(event, autocorrectSettings({ options: { whileTyping: false } }), box)).toBe(false);
    let stored = {};
    const tools = languageTools({ model: () => null, chosen: () => [], change: () => {}, toast: () => {}, settings: () => ({ autocorrect: stored }), update: async (patch) => { stored = patch.autocorrect; } });
    await tools.options();
    expect(stored.options.quotes).toBe(false);
    expect(tools.autocorrect().options.quotes).toBe(false);
  });
});
