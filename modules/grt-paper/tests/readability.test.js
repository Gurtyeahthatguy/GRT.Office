/** The readability index of writing mode: Flesch reading ease for English, Gulpease for Italian, by the language of the text. */

import { describe, it, expect } from 'vitest';
import {
  syllables, measures, fleschReadingEase, gulpease, readabilityOf, languageOf, paragraphsOf, MIN_WORDS, FORMULAS,
} from '../src/js/core/readability.js';
import { OBJECT } from '../src/js/core/editor/model.js';

describe('English syllables', () => {
  it('are guessed from the vowels, the silent e and the endings', () => {
    const cases = {
      the: 1, cat: 1, make: 1, makes: 1, jumped: 1, liked: 1, goes: 1,
      table: 2, simple: 2, people: 2, agree: 2, wanted: 2, boxes: 2, pages: 2, wishes: 2, hello: 2, yellow: 2, happy: 2,
      syllable: 3, beautiful: 3, readability: 5,
    };
    for (const [word, count] of Object.entries(cases)) expect([word, syllables(word)]).toEqual([word, count]);
  });

  it('are at least one for any word, and none for no letters', () => {
    expect(syllables('rhythm')).toBe(1);
    expect(syllables('Über')).toBe(2);
    expect(syllables('')).toBe(0);
    expect(syllables('123')).toBe(0);
  });
});

describe('what is counted', () => {
  it('counts words, letters and sentences, a paragraph closing one without a mark', () => {
    expect(measures(['The cat sat. A dog ran!', 'A heading without a stop'])).toEqual({ words: 11, sentences: 3, syllables: 13, letters: 36 });
  });

  it('takes an apostrophe inside a word as part of it, in both languages', () => {
    expect(measures(["Don't go."]).words).toBe(2);
    expect(measures(["L'acqua è fresca."])).toMatchObject({ words: 3, letters: 13, sentences: 1 });
  });

  it('does not end a sentence at an abbreviation, a decimal point or a run of dots', () => {
    expect(measures(['Bring tools, e.g. a hammer. Then rest.']).sentences).toBe(2);
    expect(measures(['It costs 3.50 today. Fine.']).sentences).toBe(2);
    expect(measures(['Wait... What?! Yes.']).sentences).toBe(3);
    expect(measures(['"Go home." She went.']).sentences).toBe(2);
    expect(measures(['.... ?!']).sentences).toBe(0);
  });

  it('reads nothing from what is not text', () => {
    expect(measures([])).toEqual({ words: 0, sentences: 0, syllables: 0, letters: 0 });
    expect(measures([null, 42, '', '   ', '123 456'])).toEqual({ words: 0, sentences: 0, syllables: 0, letters: 0 });
  });
});

describe('the formulas', () => {
  it('Flesch reading ease is 206.835 - 1.015 words per sentence - 84.6 syllables per word', () => {
    expect(fleschReadingEase({ words: 100, sentences: 5, syllables: 150 })).toBeCloseTo(59.635, 6);
    expect(fleschReadingEase({ words: 100, sentences: 4, syllables: 140 })).toBeCloseTo(206.835 - 25.375 - 118.44, 6);
  });

  it('Gulpease is 89 + (300 sentences - 10 letters) / words', () => {
    expect(gulpease({ words: 100, sentences: 5, letters: 500 })).toBe(54);
    expect(gulpease({ words: 50, sentences: 4, letters: 260 })).toBe(89 + (1200 - 2600) / 50);
  });

  it('keep the score between 0 and 100, and give none without words or sentences', () => {
    expect(fleschReadingEase({ words: 10, sentences: 10, syllables: 10 })).toBe(100);
    expect(fleschReadingEase({ words: 10, sentences: 1, syllables: 60 })).toBe(0);
    expect(gulpease({ words: 10, sentences: 0, letters: 50 })).toBeNull();
    expect(fleschReadingEase({ words: 0, sentences: 0, syllables: 0 })).toBeNull();
  });

  it('are named for the language they were made for', () => {
    expect(FORMULAS.en.name).toBe('Flesch reading ease');
    expect(FORMULAS.it.name).toBe('Gulpease');
  });
});

describe('the index of a text', () => {
  const plain = ['The cat sat on the mat. The dog lay by the door. The sun was warm and the day was long.'];
  const hard = ['Notwithstanding considerable institutional reluctance, the administrative reorganisation necessitated comprehensive consultation with representatives of numerous international organisations, whose recommendations fundamentally contradicted preliminary governmental expectations.'];

  it('is Flesch for English, higher for plain text than for hard text', () => {
    const easy = readabilityOf(plain, 'en-GB');
    const difficult = readabilityOf(hard, 'en-US');
    expect(easy).toMatchObject({ formula: 'Flesch reading ease', language: 'en-GB', reason: null, words: 21, sentences: 3 });
    expect(easy.score).toBeGreaterThan(90);
    expect(easy.band).toBe('very easy');
    expect(difficult.score).toBe(0);
    expect(difficult.band).toBe('very difficult');
  });

  it('is Gulpease for Italian, worked out from words, sentences and letters', () => {
    const text = ['Il gatto dorme sul divano. La casa è calda e tranquilla. Fuori piove da ore.'];
    const r = readabilityOf(text, 'it-IT');
    expect(r).toMatchObject({ formula: 'Gulpease', words: 15, sentences: 3, letters: 59, score: 100, band: 'easy with primary school' });
    const long = readabilityOf(['La riorganizzazione amministrativa richiede una consultazione approfondita con i rappresentanti delle organizzazioni internazionali, le cui raccomandazioni contraddicono le aspettative governative.'], 'it');
    expect(long).toMatchObject({ formula: 'Gulpease', words: 20, sentences: 1 });
    expect(long.score).toBe(Math.round(89 + (300 * long.sentences - 10 * long.letters) / long.words));
    expect(long.score).toBeLessThan(40);
    expect(long.band).toBe('difficult even with high school');
  });

  it('is none for another language, or for too little text, and says why', () => {
    const french = readabilityOf(['Le chat dort sur le canapé, la maison est chaude et calme ce soir.'], 'fr-FR');
    expect(french).toMatchObject({ formula: null, score: null });
    expect(french.reason).toMatch(/only for English and Italian/);
    const short = readabilityOf(['Too short.'], 'en-US');
    expect(short).toMatchObject({ formula: 'Flesch reading ease', score: null });
    expect(short.reason).toContain(String(MIN_WORDS));
  });

  it('takes a language it cannot read as English', () => {
    expect(readabilityOf(plain, 'not a tag').formula).toBe('Flesch reading ease');
    expect(readabilityOf(plain, null).language).toBe('en');
  });
});

describe('the text and the language of a document', () => {
  const blocks = [
    { id: 'h', kind: 'heading', runs: [{ text: 'Titolo' }] },
    { id: 'p', kind: 'paragraph', runs: [{ text: 'Una frase ' }, { text: OBJECT, object: { type: 'bookmark' } }, { text: 'qui.', lang: 'it-IT' }] },
    { id: 'c', kind: 'code', runs: [{ text: 'const x = 1; // code is not prose' }] },
    { id: 'l', kind: 'list', items: [{ level: 0, runs: [{ text: 'first item' }] }, { level: 0, runs: [{ text: '' }] }] },
    { id: 't', kind: 'table', rows: [{ cells: [{ runs: [{ text: 'cell' }] }, { runs: [{ text: 'covered' }], covered: true }] }] },
    { id: 'i', kind: 'image', caption: [{ text: 'Figure 1' }] },
    { id: 'e', kind: 'paragraph', runs: [{ text: 'English words here', lang: 'en-GB' }] },
  ];

  it('is the prose of paragraphs, items and cells, without code, captions or objects', () => {
    expect(paragraphsOf(blocks)).toEqual(['Titolo', 'Una frase  qui.', 'first item', 'cell', 'English words here']);
    expect(paragraphsOf(null)).toEqual([]);
  });

  it('is the language most of the characters are in, text naming none being in the fallback', () => {
    expect(languageOf(blocks, 'it-IT')).toBe('it-IT');
    expect(languageOf([{ kind: 'paragraph', runs: [{ text: 'short', lang: 'it-IT' }, { text: 'a much longer English text', lang: 'en-GB' }] }], 'it-IT')).toBe('en-GB');
  });

  it('leaves out text marked as no language, and falls back when nothing is left', () => {
    expect(languageOf([{ kind: 'paragraph', runs: [{ text: 'skip this long text', lang: 'zxx' }, { text: 'ciao', lang: 'it' }] }], 'en-US')).toBe('it');
    expect(languageOf([], 'it-IT')).toBe('it-IT');
    expect(languageOf([{ kind: 'paragraph', runs: [{ text: 'x', lang: 'zxx' }] }], 'bogus')).toBe('en-US');
  });

  it('reads a very long document only up to its limit, and at once', () => {
    const sentence = 'The quick brown fox jumps over the lazy dog. ';
    const many = Array.from({ length: 120_000 }, (_, i) => ({ id: `b${i}`, kind: 'paragraph', runs: [{ text: sentence }] }));
    const started = Date.now();
    const paragraphs = paragraphsOf(many);
    expect(paragraphs.length).toBeLessThan(many.length);
    expect(paragraphs.join('').length).toBeLessThanOrEqual(4_000_000);
    expect(readabilityOf(paragraphs, 'en-US').score).toBeGreaterThan(80);
    expect(Date.now() - started).toBeLessThan(8000);
  });
});
