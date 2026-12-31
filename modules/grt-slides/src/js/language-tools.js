/** Tools in Slides: Automatic Spell Checking, Language, Chinese and Hangul/Hanja Conversion, AutoCorrect while typing. */

import { askLanguage, NAMES } from './core/language.js';
import { autocorrectSettings, autocorrectOptions } from './core/autocorrect-ui.js';
import { correctOnType, editsBetween, applyEdits } from './core/autocorrect.js';
import { normaliseRuns, runsText, OBJECT } from './core/editor/model.js';
import { parasFor } from './paragraphs.js';

// The conversions are loaded when asked for, with the tables they need.
const cjk = () => import('./core/cjk-conversion.js');

/** Runs with their text converted piece by piece, each keeping its look; fields stay where they are. */
function convertRuns(runs, convert) {
  const old = runsText(runs);
  const next = old.split(OBJECT).map(convert).join(OBJECT);
  return next === old ? null : normaliseRuns(applyEdits(runs, editsBetween(old, next)));
}

const plain = (element) => (element.content ?? []).map((r) => r.text).join('');

/** Every piece of text of the presentation, as Spelling goes through it: boxes, table cells and notes, slide after slide. */
export function textItems(model) {
  // The presentation's own language, when it has one, is the one its words are checked in.
  const lang = model.language ? { lang: model.language } : {};
  return model.slides.flatMap((slide, n) => [
    ...(slide.elements ?? []).flatMap((element) => (element.kind === 'text'
      ? [{ key: `t|${slide.id}|${element.id}`, label: `Slide ${n + 1}`, text: plain(element), ...lang }]
      : element.kind === 'table'
        ? element.cells.flatMap((row, r) => row.map((cell, c) => ({ key: `c|${slide.id}|${element.id}|${r}|${c}`, label: `Slide ${n + 1}, table`, text: String(cell ?? ''), ...lang })))
        : [])),
    { key: `n|${slide.id}`, label: `Slide ${n + 1}, notes`, text: slide.notes ?? '', ...lang },
  ]);
}

/** Puts `text` in place of `from`-`to` of the piece a key names. */
export function replaceInItem(model, key, from, to, text) {
  const [kind, slideId, id, row, col] = key.split('|');
  const slide = model.slides.find((s) => s.id === slideId);
  if (!slide) return;
  if (kind === 'n') model.setNotes(slideId, (slide.notes ?? '').slice(0, from) + text + (slide.notes ?? '').slice(to));
  const element = slide.elements?.find((e) => e.id === id);
  if (kind === 't' && element) model.setContent(slideId, id, applyEdits(element.content ?? [], [{ from, to, text }]), element.paras ?? null);
  if (kind === 'c' && element) {
    const cell = String(element.cells[Number(row)][Number(col)] ?? '');
    model.setCell(slideId, id, Number(row), Number(col), cell.slice(0, from) + text + cell.slice(to));
  }
}

/** The text of a piece a key names, as it is now. */
export function itemText(model, key) {
  return textItems(model).find((item) => item.key === key)?.text ?? null;
}

/** The pieces Chinese Conversion and Hangul/Hanja Conversion change: those of the boxes and tables chosen, or all of them. */
export function itemsToConvert(model, chosen) {
  const ids = new Set(chosen.filter((e) => e.kind === 'text' || e.kind === 'table').map((e) => e.id));
  return textItems(model).filter((item) => (ids.size ? ids.has(item.key.split('|')[2]) : true));
}

/** A piece's text converted, the looks of a box's runs kept; true when it changed. */
export function convertItem(model, key, convert) {
  const [kind, slideId, id] = key.split('|');
  if (kind === 't') {
    const element = model.element(slideId, id);
    const next = element ? convertRuns(element.content ?? [], convert) : null;
    if (!next) return false;
    model.setContent(slideId, id, next, parasFor(element));
    return true;
  }
  const old = itemText(model, key) ?? '';
  const next = convert(old);
  if (next === old) return false;
  replaceInItem(model, key, 0, old.length, next);
  return true;
}

/** Offsets of a node's text turned into DOM ranges, for words the checker gave back. */
export function rangesIn(node, words) {
  const walker = node.ownerDocument.createTreeWalker(node, 4);
  const texts = [];
  let at = 0;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    texts.push({ node: t, from: at });
    at += t.data.length;
  }
  // A start lies in the piece it begins, an end in the piece it closes.
  const place = (offset, end) => {
    for (const t of texts) {
      const length = t.node.data.length;
      if (end ? offset > t.from && offset <= t.from + length : offset >= t.from && offset < t.from + length) return { node: t.node, offset: offset - t.from };
    }
    return null;
  };
  const out = [];
  for (const w of words) {
    const start = place(w.from, false);
    const end = place(w.to, true);
    if (!start || !end) continue;
    const range = node.ownerDocument.createRange();
    try {
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
    } catch { continue; }
    out.push(range);
  }
  return out;
}

/**
 * Tools, Automatic Spell Checking: the words of the boxes shown that the dictionary does not know, under a wavy line.
 * What the dictionary said about each text is kept, and asked for a few texts at a time.
 * @param {{checker: Object, language: () => ?string, on: () => boolean, surface: () => ?HTMLElement}} host
 */
export function autoSpelling(host) {
  const found = new Map();
  const wanted = new Set();
  let timer = null;
  const supported = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

  async function ask() {
    const lang = host.language();
    if (found.size > 20_000) found.clear();
    for (const text of [...wanted].slice(0, 200)) {
      wanted.delete(text);
      found.set(`${lang}|${text}`, await host.checker.misspelled(text, lang).catch(() => []));
    }
    draw();
    if (wanted.size) timer = setTimeout(ask, 0);
  }

  /** The text boxes on the slide, with what is known of their words. */
  function boxes() {
    const surface = host.surface();
    if (!surface) return [];
    return [...surface.querySelectorAll('.el.text[data-id]:not(.editing)')].map((node) => ({ node, text: node.textContent ?? '' }));
  }

  function draw() {
    const lang = host.language();
    const ranges = [];
    if (host.on() && lang && lang !== 'zxx') {
      for (const box of boxes()) {
        if (!box.text.trim() || box.text.length > 4000) continue;
        const words = found.get(`${lang}|${box.text}`);
        if (words) ranges.push(...rangesIn(box.node, words));
        else if (wanted.size < 2000) wanted.add(box.text);
      }
      if (wanted.size) { clearTimeout(timer); timer = setTimeout(ask, 150); }
    }
    if (supported()) CSS.highlights.set('grt-spelling', new Highlight(...ranges));
    return ranges;
  }

  return { draw, forget: () => found.clear() };
}

/**
 * Tools, AutoCorrect while typing in a box: the character typed, and what it ends, put right as Impress does.
 * @returns {boolean} whether the typing was taken over
 */
export function correctTyping(event, settings, box) {
  const { options, table } = settings;
  if (!options.whileTyping || event.inputType !== 'insertText' || typeof event.data !== 'string' || [...event.data].length !== 1) return false;
  const selection = box.ownerDocument.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return false;
  let { startContainer: node, startOffset: offset } = selection.getRangeAt(0);
  if (!box.contains(node)) return false;
  // The paragraph's text up to the caret, which says where a sentence starts and what a word is.
  const paragraph = (node.nodeType === 1 ? node : node.parentElement)?.closest('.para') ?? box;
  const reach = box.ownerDocument.createRange();
  reach.setStart(paragraph, 0);
  reach.setEnd(node, offset);
  const before = reach.toString();
  const fix = correctOnType(before, event.data, options, table);
  if (!fix) return false;
  if (node.nodeType !== 3) {
    if (fix.remove) return false;
    const fresh = box.ownerDocument.createTextNode('');
    const range = selection.getRangeAt(0);
    range.insertNode(fresh);
    node = fresh;
    offset = 0;
  }
  // What is replaced has to lie in one piece of text; a word split by a change of look is left as typed.
  if (fix.remove > offset) return false;
  event.preventDefault();
  node.data = node.data.slice(0, offset - fix.remove) + fix.insert + node.data.slice(offset);
  selection.collapse(node, offset - fix.remove + fix.insert.length);
  return true;
}

/**
 * The Tools entries that work on the presentation's words.
 * @param {{model: () => Object, chosen: () => Object[], change: Function, toast: Function, settings: () => Object, update: Function}} app
 */
export function languageTools(app) {
  const model = () => app.model();

  /** Tools, Language, For All Text: the language of all the text, kept in the file for spelling and hyphenation. */
  async function forAllText() {
    const tag = await askLanguage('all', model().language ?? '');
    if (tag === null) return;
    app.change(() => {
      if ((model().language ?? '') === tag) return false;
      model().language = tag || null;
      return true;
    });
    app.toast(tag ? `All the text is in ${NAMES.get(tag) ?? tag}` : 'The text uses the program\'s language again');
  }

  const boxes = () => app.chosen().filter((e) => e.kind === 'text');
  const hyphenationOn = () => boxes().length > 0 && boxes().every((e) => e.hyphenate);

  /** Tools, Language, Hyphenation: the chosen boxes' words broken at the ends of lines, or not. */
  function hyphenation() {
    const list = boxes();
    if (!list.length) { app.toast('Choose a text box'); return; }
    const on = !hyphenationOn();
    app.change(() => { for (const e of list) { if (on) e.hyphenate = true; else delete e.hyphenate; } });
  }

  /** Tools, Language, Chinese Conversion: the text of the chosen boxes and tables, or of the whole presentation, as one step. */
  async function chinese() {
    const items = itemsToConvert(model(), app.chosen());
    let convert = null;
    try {
      convert = await (await cjk()).askChinese(app.chosen().length ? 'The text of the boxes and tables chosen is converted.' : 'All the text of the presentation is converted, notes included.');
    } catch {
      app.toast('The Chinese conversion tables are not in this copy of Slides');
      return;
    }
    if (!convert) return;
    let count = 0;
    app.change(() => {
      for (const item of items) if (convertItem(model(), item.key, convert)) count += 1;
      return count > 0;
    });
    app.toast(count ? `${count} piece(s) of text converted` : 'Nothing to convert');
  }

  /** Tools, Language, Hangul/Hanja Conversion: each word the list knows, piece by piece, with the ways it may be written. */
  async function hanja() {
    const { askHanja, walkHanja } = await cjk();
    const how = await askHanja();
    if (!how) return;
    const texts = itemsToConvert(model(), app.chosen()).map((item) => ({
      text: () => itemText(model(), item.key),
      set: (next) => app.change(() => {
        const old = itemText(model(), item.key) ?? '';
        const [kind, slideId, id] = item.key.split('|');
        if (kind === 't') {
          const element = model().element(slideId, id);
          model().setContent(slideId, id, applyEdits(element.content ?? [], editsBetween(old, next)), parasFor(element));
        } else replaceInItem(model(), item.key, 0, old.length, next);
      }),
    }));
    const { done, closed } = await walkHanja(texts, how);
    app.toast(done ? `${done} word(s) converted` : closed ? 'Nothing converted' : 'No word to convert');
  }

  /** Tools, AutoCorrect Options: what typing puts right, kept with the program's settings. */
  async function options() {
    const next = await autocorrectOptions(autocorrectSettings(app.settings().autocorrect));
    if (next) await app.update({ autocorrect: next });
  }

  return { forAllText, hyphenation, hyphenationOn, chinese, hanja, options, autocorrect: () => autocorrectSettings(app.settings().autocorrect) };
}
