/**
 * How easy a text is to read, by the formula made for its language:
 * Flesch reading ease for English (Rudolf Flesch, 1948) and the Gulpease index
 * for Italian (Lucisano and Piemontese, 1988). Other languages get no index,
 * since a formula tuned on one language misleads on another.
 */

import { runListsOf } from './editor/fields.js';
import { runsText, OBJECT, cleanLang } from './editor/model.js';

/** Fewer words than this give a number that says nothing. */
export const MIN_WORDS = 10;
/** The most text read, so a very long document still answers at once. */
const MAX_CHARS = 4_000_000;

/** Blocks whose text is code or markup, not prose. */
const NOT_PROSE = new Set(['code', 'raw', 'math', 'formula']);

/** A word: letters, with apostrophes inside, as in don't and l'acqua read as one. */
const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;
const HAS_WORD = /\p{L}/u;
/** Where a sentence ends: its mark, and closing quotes or brackets after it. */
const SENTENCE_END = /[.!?…]+["'”’»)\]]*(?=\s|$)/gu;

/** The prose of a document's blocks, one string per paragraph, list item or table cell, captions and code left out. */
export function paragraphsOf(blocks) {
  const out = [];
  let size = 0;
  for (const block of blocks ?? []) {
    if (NOT_PROSE.has(block?.kind)) continue;
    for (const list of runListsOf(block)) {
      if (list.caption) continue;
      const text = runsText(list.runs).replaceAll(OBJECT, ' ');
      if (!text.trim()) continue;
      size += text.length;
      if (size > MAX_CHARS) return out;
      out.push(text);
    }
  }
  return out;
}

/**
 * English syllables, guessed from the spelling: groups of vowels, less a silent
 * final e and the e of -es and -ed where it is not said. Right for most words, as
 * any rule without a dictionary can be.
 */
export function syllables(word) {
  let w = String(word).normalize('NFD').toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  // The e of -es is said after a hissing sound (boxes, pages), that of -ed after t or d (wanted).
  if (/[^aeiouy]es$/.test(w) && !/(?:[sxz]|[cs]h|[cg])es$/.test(w)) w = w.slice(0, -2);
  else if (/[^aeiouy]ed$/.test(w) && !/[td]ed$/.test(w)) w = w.slice(0, -2);
  // A final e is silent (make), except in a consonant and le (table) or a double e (agree).
  else if (/[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w)) w = w.slice(0, -1);
  // A y at the start is a consonant (yellow).
  w = w.replace(/^y/, '');
  const groups = w.match(/[aeiouy]+/g)?.length ?? 0;
  return Math.max(1, groups);
}

/** The sentences of a paragraph: each ends at a mark followed by a space or the end, and so does the paragraph itself. */
function sentencesIn(text) {
  let count = 0;
  let last = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    const after = text.slice(match.index + match[0].length).trimStart();
    // A full stop before a small letter is an abbreviation, as in e.g. or approx.
    if (match[0].startsWith('.') && !match[0].startsWith('..') && /^\p{Ll}/u.test(after)) continue;
    // Marks with no words before them, as in a line of dots, end nothing.
    if (!HAS_WORD.test(text.slice(last, match.index))) continue;
    count += 1;
    last = match.index + match[0].length;
  }
  return count + (HAS_WORD.test(text.slice(last)) ? 1 : 0);
}

/**
 * What the formulas count: words, sentences, English syllables and letters.
 * @param {string[]} paragraphs
 * @returns {{words: number, sentences: number, syllables: number, letters: number}}
 */
export function measures(paragraphs) {
  const out = { words: 0, sentences: 0, syllables: 0, letters: 0 };
  for (const text of paragraphs ?? []) {
    if (typeof text !== 'string' || !text) continue;
    for (const [word] of text.matchAll(WORD)) {
      out.words += 1;
      out.letters += word.replace(/['’\p{M}]/gu, '').length;
      out.syllables += syllables(word);
    }
    out.sentences += sentencesIn(text);
  }
  return out;
}

const clamp = (n) => Math.max(0, Math.min(100, n));

/**
 * Flesch reading ease: 206.835 - 1.015 x (words / sentences) - 84.6 x (syllables / words),
 * kept between 0 and 100. Higher is easier; plain English is about 60 to 70.
 */
export function fleschReadingEase({ words, sentences, syllables: syl }) {
  if (!words || !sentences) return null;
  return clamp(206.835 - 1.015 * (words / sentences) - 84.6 * (syl / words));
}

/**
 * Gulpease: 89 + (300 x sentences - 10 x letters) / words, kept between 0 and 100.
 * Below 80 is hard for readers with primary school, below 60 with middle school, below 40 with high school.
 */
export function gulpease({ words, sentences, letters }) {
  if (!words || !sentences) return null;
  return clamp(89 + (300 * sentences - 10 * letters) / words);
}

/** What a Flesch score means, by Flesch's own table. */
function fleschBand(score) {
  if (score >= 90) return 'very easy';
  if (score >= 80) return 'easy';
  if (score >= 70) return 'fairly easy';
  if (score >= 60) return 'plain';
  if (score >= 50) return 'fairly difficult';
  if (score >= 30) return 'difficult';
  return 'very difficult';
}

/** What a Gulpease score means, by the schooling a reader needs to find the text easy. */
function gulpeaseBand(score) {
  if (score >= 80) return 'easy with primary school';
  if (score >= 60) return 'easy with middle school';
  if (score >= 40) return 'easy with high school';
  return 'difficult even with high school';
}

/** The formulas, by the primary language they were made for. */
export const FORMULAS = {
  en: { name: 'Flesch reading ease', score: fleschReadingEase, band: fleschBand },
  it: { name: 'Gulpease', score: gulpease, band: gulpeaseBand },
};

/**
 * The readability of a text in a language.
 * @param {string[]} paragraphs
 * @param {string} language a tag such as en-GB or it-IT
 * @returns {{formula: ?string, score: ?number, band: ?string, language: string, reason: ?string, words: number, sentences: number, syllables: number, letters: number}}
 */
export function readabilityOf(paragraphs, language) {
  const tag = cleanLang(language) ?? 'en';
  const primary = tag.split('-')[0];
  const counted = measures(paragraphs);
  const formula = FORMULAS[primary] ?? null;
  const out = { ...counted, language: tag, formula: formula?.name ?? null, score: null, band: null, reason: null };
  if (!formula) out.reason = 'There is a readability index only for English and Italian text';
  else if (counted.words < MIN_WORDS) out.reason = `Too little text: at least ${MIN_WORDS} words are needed`;
  else {
    out.score = Math.round(formula.score(counted));
    out.band = formula.band(out.score);
  }
  return out;
}

/**
 * The language most of a document's text is in, by its characters; text marked as no language does not count.
 * @param {Object[]} blocks
 * @param {string} fallback the language of text that names none
 */
export function languageOf(blocks, fallback = 'en-US') {
  const chars = new Map();
  let seen = 0;
  for (const block of blocks ?? []) {
    for (const list of runListsOf(block)) {
      for (const run of list.runs ?? []) {
        const length = typeof run?.text === 'string' ? run.text.length : 0;
        seen += length;
        if (seen > MAX_CHARS) break;
        const tag = cleanLang(run.lang) ?? cleanLang(fallback) ?? 'en-US';
        if (tag === 'zxx' || !length) continue;
        chars.set(tag, (chars.get(tag) ?? 0) + length);
      }
    }
  }
  let best = cleanLang(fallback) ?? 'en-US';
  let most = 0;
  for (const [tag, count] of chars) if (count > most) { best = tag; most = count; }
  return best;
}
