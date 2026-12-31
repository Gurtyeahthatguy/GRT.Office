/** Format › Asian Phonetic Guide: reading guides set over words of the text, each word and its guide a row, as in Writer. */

import { OBJECT, normaliseRuns, splitRuns, runsLength, RUBY_ALIGNS, cleanRuby } from './core/editor/model.js';
import { point, isCollapsed } from './core/editor/selection.js';
import { showPanel, readFields, escapeHtml } from './core/panel.js';

const ROW_LIMIT = 50;
const ALIGN_LABELS = { left: 'Left', center: 'Center', right: 'Right', 'distribute-letter': '0 1 0', 'distribute-space': '1 2 1' };

/** A run's look without its text and object. */
function lookOf(run) {
  const { text, object, ...look } = run;
  void text; void object;
  return look;
}

/** The chosen stretch as rows: each word, or each guide there already, with the spaces between kept as they are. */
export function phoneticParts(runs) {
  const parts = [];
  for (const run of runs) {
    if (run.object?.type === 'ruby') { parts.push({ base: run.object.base, text: run.object.text, look: lookOf(run), object: run.object }); continue; }
    if (run.object) { parts.push({ keep: run }); continue; }
    for (const piece of run.text.split(/(\s+)/)) {
      if (!piece) continue;
      parts.push(/^\s+$/.test(piece) ? { keep: { ...run, text: piece } } : { base: piece, text: '', look: lookOf(run) });
    }
  }
  return parts;
}

/** The runs the rows make: a word with a guide becomes one character holding both, a word without one stays text. */
export function phoneticRuns(parts, { position = 'above', align = 'center' } = {}) {
  return normaliseRuns(parts.map((part) => {
    if (part.keep) return part.keep;
    const ruby = part.text.trim() ? cleanRuby({ type: 'ruby', base: part.base, text: part.text, position, align }) : null;
    return ruby ? { ...part.look, text: OBJECT, object: ruby } : { ...part.look, text: part.base };
  }));
}

/** Where the dialog works: the selection within one paragraph, or the word or guide at the cursor. */
export function phoneticRange(model, selection) {
  const { anchor, focus } = selection;
  if (anchor.blockId !== focus.blockId || (anchor.itemIndex ?? null) !== (focus.itemIndex ?? null)) return null;
  const runs = model.runsOf(anchor.blockId, anchor.itemIndex);
  const text = runs.map((run) => (run.object ? OBJECT : run.text)).join('');
  let from = Math.min(anchor.offset, focus.offset);
  let to = Math.max(anchor.offset, focus.offset);
  if (isCollapsed(selection)) {
    const objectAt = (offset) => {
      let seen = 0;
      for (const run of runs) { if (run.object?.type === 'ruby' && seen === offset) return true; seen += run.text.length; }
      return false;
    };
    if (objectAt(from)) to = from + 1;
    else if (from > 0 && objectAt(from - 1)) from -= 1;
    else {
      while (from > 0 && !/\s/.test(text[from - 1]) && text[from - 1] !== OBJECT) from -= 1;
      while (to < text.length && !/\s/.test(text[to]) && text[to] !== OBJECT) to += 1;
    }
  }
  if (from === to) return null;
  return { blockId: anchor.blockId, itemIndex: anchor.itemIndex ?? null, from, to };
}

/**
 * @param {{model: () => Object, editor: Object, toast: (m: string) => void}} app
 */
export function phoneticGuide(app) {
  return async function open() {
    app.editor.readSelection();
    const selection = app.editor.selection;
    const model = app.model();
    const range = selection && phoneticRange(model, selection);
    if (!range) { app.toast('Choose words within one paragraph to give them a phonetic guide'); return; }
    const runs = model.runsOf(range.blockId, range.itemIndex);
    const [, rest] = splitRuns(runs, range.from);
    const [middle] = splitRuns(rest, range.to - range.from);
    const parts = phoneticParts(middle);
    const rows = parts.filter((p) => !p.keep);
    if (!rows.length) { app.toast('Choose words to give them a phonetic guide'); return; }
    if (rows.length > ROW_LIMIT) { app.toast(`Choose at most ${ROW_LIMIT} words at a time`); return; }
    const first = rows.find((r) => r.object)?.object;
    const html = `<div class="phonetic-rows">
      <div class="phonetic-head"><span>Base text</span><span>Ruby text</span></div>
      ${rows.map((r, i) => `<div class="phonetic-row"><input type="text" data-field="base${i}" value="${escapeHtml(r.base)}" maxlength="200" aria-label="Base text ${i + 1}"><input type="text" data-field="ruby${i}" value="${escapeHtml(r.text)}" maxlength="200" aria-label="Ruby text ${i + 1}"></div>`).join('')}
      </div><div class="form-grid">
      <label class="field"><span>Alignment</span><select data-field="align">${RUBY_ALIGNS.map((a) => `<option value="${a}"${a === (first?.align ?? 'center') ? ' selected' : ''}>${ALIGN_LABELS[a]}</option>`).join('')}</select></label>
      <label class="field"><span>Position</span><select data-field="position"><option value="above"${first?.position !== 'below' ? ' selected' : ''}>Top</option><option value="below"${first?.position === 'below' ? ' selected' : ''}>Bottom</option></select></label></div>
      <p class="hint">A word whose ruby text is empty stays plain text.</p>`;
    if (!(await showPanel('Asian Phonetic Guide', html, 'Apply'))) return;
    const f = readFields();
    rows.forEach((r, i) => {
      const base = String(f[`base${i}`] ?? '').replaceAll(OBJECT, '');
      r.base = base.trim() ? base : r.base;
      r.text = String(f[`ruby${i}`] ?? '');
    });
    const made = phoneticRuns(parts, { position: f.position === 'below' ? 'below' : 'above', align: RUBY_ALIGNS.includes(f.align) ? f.align : 'center' });
    app.editor.edit(() => {
      const current = model.runsOf(range.blockId, range.itemIndex);
      const [before, after] = splitRuns(current, range.from);
      const [, tail] = splitRuns(after, range.to - range.from);
      model.setRuns(range.blockId, [...before, ...made, ...tail], range.itemIndex);
      const end = point(range.blockId, range.from + runsLength(made), range.itemIndex);
      return { anchor: point(range.blockId, range.from, range.itemIndex), focus: end };
    }, { read: false });
  };
}
