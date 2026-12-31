/** Tools › Thesaurus and Tools › Language › Chinese and Hangul/Hanja Conversion, on the text of Grid's cells. */

import { thesaurusChoice } from './core/proofing-ui.js';
import { askChinese, askHanja, walkHanja } from './core/cjk-conversion.js';

const LETTER = /[\p{L}\p{M}'’-]/u;

/** The word at the cursor of the formula bar while editing, or the active cell's text when it is one word. */
export function thesaurusTarget(sheet, input) {
  if (sheet.editing !== null && input) {
    const text = input.value;
    if (text.startsWith('=')) return null;
    let from = input.selectionStart ?? text.length;
    let to = input.selectionEnd ?? from;
    if (from === to) {
      while (from > 0 && LETTER.test(text[from - 1])) from -= 1;
      while (to < text.length && LETTER.test(text[to])) to += 1;
    }
    const word = text.slice(from, to);
    return word.trim() ? { editing: true, text, from, to, word } : null;
  }
  const { row, col } = sheet.active;
  const value = sheet.sheet.valueAt(row, col);
  if (sheet.sheet.formulaAt(row, col) || typeof value !== 'string') return null;
  const word = value.trim();
  return /^[\p{L}\p{M}'’-]+$/u.test(word) ? { editing: false, row, col, text: value, word } : null;
}

/** Tools › Thesaurus: a synonym chosen for the word, put in its place. */
export async function gridThesaurus({ sheet, input, lang, toast }) {
  const target = thesaurusTarget(sheet, input);
  if (!target) { toast('Choose a cell holding one word, or put the cursor in a word while editing'); return false; }
  const to = await thesaurusChoice(target.word, lang);
  if (!to) return false;
  if (target.editing) {
    const next = target.text.slice(0, target.from) + to + target.text.slice(target.to);
    input.value = next;
    sheet.updateEdit(next);
    input.focus();
    input.setSelectionRange(target.from + to.length, target.from + to.length);
  } else {
    sheet.setTexts([{ row: target.row, col: target.col, text: target.text.replace(target.word, to) }]);
  }
  return true;
}

/** The text cells of the selection, or of the whole sheet when one cell is chosen, row by row; formulas, numbers and hidden rows stay. */
export function textCells(sheet) {
  const { top, bottom, left, right } = sheet.selection;
  const whole = top === bottom && left === right;
  const out = [];
  for (const [at, cell] of sheet.sheet.cells) {
    const [row, col] = at.split(',').map(Number);
    if (!whole && (row < top || row > bottom || col < left || col > right)) continue;
    if (cell.f || typeof cell.v !== 'string' || sheet.sheet.filtered.has(row) || sheet.editRefusal(row, col)) continue;
    out.push({ row, col });
  }
  return out.sort((a, b) => (a.row - b.row) || (a.col - b.col));
}

const scope = (sheet) => {
  const { top, bottom, left, right } = sheet.selection;
  return top === bottom && left === right ? 'The text of every cell on the sheet is converted.' : 'The text of the selected cells is converted.';
};

/** Tools › Language › Chinese Conversion: the cells' text between simplified and traditional characters, as one step. */
export async function gridChinese({ sheet, toast }) {
  const convert = await askChinese(scope(sheet));
  if (!convert) return false;
  const changes = textCells(sheet).map(({ row, col }) => {
    const text = sheet.sheet.valueAt(row, col);
    return { row, col, text: convert(text), was: text };
  }).filter((c) => c.text !== c.was);
  const count = changes.length ? sheet.setTexts(changes) : 0;
  toast(count ? `${count} cell(s) converted` : 'Nothing to convert');
  return count > 0;
}

/** Tools › Language › Hangul/Hanja Conversion: each word the list knows, cell by cell, with the ways it may be written. */
export async function gridHanja({ sheet, toast }) {
  const how = await askHanja();
  if (!how) return false;
  const texts = textCells(sheet).map(({ row, col }) => ({
    text: () => { const v = sheet.sheet.valueAt(row, col); return typeof v === 'string' ? v : null; },
    set: (next) => sheet.setTexts([{ row, col, text: next }]),
  }));
  const { done, closed } = await walkHanja(texts, how);
  toast(done ? `${done} word(s) converted` : closed ? 'Nothing converted' : 'No word to convert');
  return done > 0;
}
