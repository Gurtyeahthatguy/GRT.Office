/** Tools › Language: Chinese between simplified and traditional characters, and Korean between Hangul and Hanja. */

import { showPanel, readFields, escapeHtml } from './panel.js';
import { editsBetween, applyEdits } from './autocorrect.js';
import { normaliseRuns, runsText, itemIndices, OBJECT } from './editor/model.js';
import { blocksInRange } from './editor/commands.js';
import { isCollapsed } from './editor/selection.js';
import { askHanja, walkHanja } from './hanja.js';

// The Hangul and Hanja steps live apart, so a program without the Chinese tables can have them.
export { written, askHanja, walkHanja } from './hanja.js';

/** The conversions offered, as OpenCC names its locales. */
export const CHINESE = [
  ['cn:t', 'Simplified to traditional'],
  ['cn:tw', 'Simplified to traditional, Taiwan characters'],
  ['cn:twp', 'Simplified to traditional, Taiwan characters and common terms'],
  ['cn:hk', 'Simplified to traditional, Hong Kong characters'],
  ['t:cn', 'Traditional to simplified'],
  ['tw:cn', 'Traditional (Taiwan) to simplified'],
  ['twp:cn', 'Traditional (Taiwan) to simplified, with common terms'],
  ['hk:cn', 'Traditional (Hong Kong) to simplified'],
];

let opencc = null;
async function converterFor(code) {
  opencc ??= (await import('../../vendor/opencc-full.js')).default;
  const [from, to] = code.split(':');
  return opencc.Converter({ from, to });
}

/** Every container of text the selection touches, or all of them, skipping code. */
function* containersOf(model, selection) {
  const ids = selection && !isCollapsed(selection) ? new Set(blocksInRange(model, selection)) : null;
  for (const block of model.blocks) {
    if ((ids && !ids.has(block.id)) || ['code', 'raw', 'toc', 'index', 'image', 'chart'].includes(block.kind)) continue;
    for (const itemIndex of itemIndices(block)) yield { blockId: block.id, itemIndex, runs: model.runsOf(block.id, itemIndex) ?? [] };
  }
}

/** Text changed piece by piece, each run keeping its look; objects and text with changes not settled stay as they are. */
export function convertRuns(runs, convert) {
  if (runs.some((r) => r.ins || r.del)) return null;
  const old = runsText(runs);
  // Objects are kept apart so the conversion cannot move them.
  const next = old.split(OBJECT).map(convert).join(OBJECT);
  if (next === old) return null;
  return normaliseRuns(applyEdits(runs, editsBetween(old, next)));
}

/** Asks which Chinese conversion to make; gives back its converter, or null. */
export async function askChinese(hint) {
  const confirmed = await showPanel('Chinese Conversion', `
    <label>Conversion<select data-field="code">${CHINESE.map(([code, name]) => `<option value="${code}">${escapeHtml(name)}</option>`).join('')}</select></label>
    <p class="hint">${escapeHtml(hint)} The tables are OpenCC's, inside the program.</p>`, 'OK');
  return confirmed ? converterFor(readFields().code) : null;
}

/** Chinese conversion over the selection or the whole text, as one step Ctrl+Z takes back. */
export async function chineseConversion({ editor, model, toast }) {
  const convert = await askChinese(editor.selection && !isCollapsed(editor.selection) ? 'The selected paragraphs are converted.' : 'All the text is converted.');
  if (!convert) return;
  let changed = 0;
  editor.edit(() => {
    for (const c of [...containersOf(model(), editor.selection)]) {
      const runs = convertRuns(c.runs, convert);
      if (!runs) continue;
      model().setRuns(c.blockId, runs, c.itemIndex);
      changed += 1;
    }
    return editor.selection;
  }, { read: false });
  toast(changed ? `${changed} paragraph(s) converted` : 'Nothing to convert');
}

/** Hangul/Hanja conversion: each word the list knows, one at a time, with the ways it may be written. */
export async function hangulHanjaConversion({ editor, model, toast }) {
  const how = await askHanja();
  if (!how) return;
  const texts = [...containersOf(model(), editor.selection)].map((c) => {
    const runs = () => model().runsOf(c.blockId, c.itemIndex) ?? [];
    return {
      text: () => (runs().some((r) => r.ins || r.del) ? null : runsText(runs())),
      set: (next) => editor.edit(() => {
        model().setRuns(c.blockId, normaliseRuns(applyEdits(runs(), editsBetween(runsText(runs()), next))), c.itemIndex);
        return editor.selection;
      }, { read: false }),
    };
  });
  const { done, closed } = await walkHanja(texts, how);
  toast(done ? `${done} word(s) converted` : closed ? 'Nothing converted' : 'No word to convert');
}
