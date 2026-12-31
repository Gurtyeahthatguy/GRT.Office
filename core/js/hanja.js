/** Tools › Language › Hangul/Hanja Conversion: Korean words between Hangul and Hanja, the words looked up by the program. */

import { showPanel, showChoice, readFields, escapeHtml } from './panel.js';

const { invoke } = window.__TAURI__?.core ?? {};

const FORMATS = [
  ['plain', 'Only the new script'],
  ['after', 'The word, then the new script in brackets'],
  ['before', 'The new script, then the word in brackets'],
];

/** How a converted word is written, by the format chosen. */
export function written(word, choice, format) {
  if (format === 'after') return `${word}(${choice})`;
  if (format === 'before') return `${choice}(${word})`;
  return choice;
}

/** Asks which way to convert between Hangul and Hanja and how to write it; null when cancelled. */
export async function askHanja() {
  const confirmed = await showPanel('Hangul/Hanja Conversion', `
    <label>Direction<select data-field="direction"><option value="hanja">Hangul to Hanja</option><option value="hangul">Hanja to Hangul</option></select></label>
    <label>Write it as<select data-field="format">${FORMATS.map(([id, name]) => `<option value="${id}">${escapeHtml(name)}</option>`).join('')}</select></label>`, 'Start');
  if (!confirmed) return null;
  const { direction, format } = readFields();
  return { toHanja: direction === 'hanja', format };
}

/**
 * Goes through texts word by word, each word the list knows asked about with the ways it may be written.
 * @param {Iterable<{text: () => ?string, set: (next: string) => void}>} texts a text of null is left alone
 * @returns {Promise<{done: number, closed: boolean}>}
 */
export async function walkHanja(texts, { toHanja, format }) {
  const skipped = new Set();
  const always = new Map();
  let done = 0;
  for (const container of texts) {
    // The words are found again after each change, since a change moves the ones after it.
    for (let guard = 0; guard < 2000; guard += 1) {
      const text = container.text();
      if (text === null) break;
      const words = (await invoke('hanja_words', { text, toHanja }).catch(() => [])).filter((w) => w.choices.length && !skipped.has(`${w.from}:${w.word}`));
      const word = words[0];
      if (!word) break;
      let choice = always.get(word.word);
      if (choice === undefined) {
        const answer = showChoice('Hangul/Hanja Conversion', `
          <p class="spelling-context">${escapeHtml(text.slice(Math.max(0, word.from - 30), word.from))}<mark>${escapeHtml(word.word)}</mark>${escapeHtml(text.slice(word.to, word.to + 30))}</p>
          <div class="template-list" role="radiogroup" aria-label="Ways to write it">${word.choices.map((x, i) => `<label class="inline"><input type="radio" name="hanja" value="${i}"${i === 0 ? ' checked' : ''}> ${escapeHtml(x.text)} <span class="hint">${escapeHtml(x.meaning)}</span></label>`).join('')}</div>`,
        [{ id: 'close', label: 'Close' }, { id: 'ignore', label: 'Ignore' }, { id: 'all', label: 'Replace All' }, { id: 'replace', label: 'Replace', primary: true }]);
        const panel = document.getElementById('panel-body');
        const result = await answer;
        const picked = word.choices[Number(panel.querySelector('input[name="hanja"]:checked')?.value ?? 0)]?.text;
        if (result === 'close' || result === null) return { done, closed: true };
        if (result === 'ignore' || !picked) { skipped.add(`${word.from}:${word.word}`); continue; }
        choice = picked;
        if (result === 'all') always.set(word.word, picked);
      }
      container.set(text.slice(0, word.from) + written(word.word, choice, format) + text.slice(word.to));
      done += 1;
      // The word kept in brackets is not looked at again.
      if (format !== 'plain') for (let i = word.from; i < word.from + written(word.word, choice, format).length; i += 1) skipped.add(`${i}:${word.word}`);
    }
  }
  return { done, closed: false };
}

