/** Tools › Accessibility Check: what makes a document hard to read with a screen reader or poor sight, by Writer's own rules. */

import { runListsOf } from './fields.js';
import { runsText, OBJECT } from './model.js';

/** WCAG's relative luminance of a #rrggbb colour. */
function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? ''));
  if (!m) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast of two colours, from 1 to 21; null when either is not a plain colour. */
export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const plain = (runs) => runsText(runs ?? []).replaceAll(OBJECT, '');
const quote = (text, n = 40) => { const t = text.trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** Paragraphs that look numbered by hand: "1.", "a)", "IV." or a dash or bullet typed at the start. */
const FAKE_NUMBER = /^\s*(?:\d{1,3}[.)]|[a-z][.)]|[ivxlc]{1,5}[.)]|[-*•·–])\s+\S/i;
const FAKE_CAPTION = /^\s*(?:figure|fig\.|table|illustration|image|chart|drawing|figura|tabella|immagine|grafico)\s*\d+/i;

/**
 * Every problem found, in reading order, each with where it is and what can be done.
 * @returns {{group: string, kind: 'error'|'warning', text: string, at: Object, fix?: string}[]}
 */
export function accessibilityIssues(model) {
  const out = [];
  const add = (group, kind, text, at, fix) => out.push({ group, kind, text, at, ...(fix ? { fix } : {}) });
  const blocks = model.blocks ?? [];
  const styles = model.styles ?? {};
  let lastLevel = 0;
  let empties = 0;
  let tableCount = 0;
  let imageCount = 0;
  let chartCount = 0;
  let noteWarned = false;
  for (const [index, block] of blocks.entries()) {
    const at = { block: block.id, item: null, offset: 0 };
    const isEmpty = (block.kind === 'paragraph') && !plain(block.runs).trim() && !(block.runs ?? []).some((r) => r.object);
    empties = isEmpty ? empties + 1 : 0;
    if (empties === 2) add('Formatting', 'warning', 'Avoid using empty paragraphs to add space', at);

    if (block.kind === 'heading') {
      const level = block.level ?? 1;
      if (lastLevel === 0 && level > 1) add('Headings', 'error', `Outline levels should start with level 1, instead of level ${level}`, at, 'heading');
      else if (lastLevel && level > lastLevel + 1) add('Headings', 'error', `A heading with outline level ${level} must not follow a heading with outline level ${lastLevel}`, at, 'heading');
      lastLevel = level;
    } else if (block.kind === 'image') {
      imageCount += 1;
      if (!block.alt && !block.description) add('Alternative text', 'error', `No alt or description text for graphic Image${imageCount}`, at, 'alt');
    } else if (block.kind === 'chart') {
      chartCount += 1;
      if (!block.alt && !block.description) add('Alternative text', 'error', `No alt or description text for chart Chart${chartCount}`, at, 'alt');
    } else if (block.kind === 'table') {
      tableCount += 1;
      const merged = block.rows?.some((row) => row.cells.some((cell) => cell.covered || cell.colspan > 1 || cell.rowspan > 1));
      if (merged) add('Tables', 'warning', `Table ${block.name || `Table${tableCount}`} contains merged cells; a screen reader reads it less clearly`, { ...at, item: 0 });
      if (block.rows?.length > 1 && !block.rows[0].header) {
        add('Tables', 'warning', `Table ${block.name || `Table${tableCount}`} has no heading row`, { ...at, item: 0 });
      }
    } else if (block.kind === 'paragraph') {
      const text = plain(block.runs);
      if (FAKE_NUMBER.test(text)) add('Numbering', 'warning', `Fake numbering: "${quote(text)}"; use a list instead`, at);
      const prev = blocks[index - 1];
      if (prev && ['image', 'table', 'chart'].includes(prev.kind) && FAKE_CAPTION.test(text)) add('Captions', 'warning', `Fake caption: "${quote(text)}"; use Insert › Caption instead`, at);
    }

    for (const { runs, itemIndex, caption } of runListsOf(block)) {
      if (caption) continue;
      const base = styles[block.style] ?? styles.body ?? {};
      let offset = 0;
      let warnedSpaces = false;
      let warnedTabs = false;
      let warnedContrast = false;
      let link = null;
      for (const [i, run] of (runs ?? []).entries()) {
        const here = { block: block.id, item: itemIndex, offset };
        const textOnly = run.text.replaceAll(OBJECT, '');
        if (!warnedSpaces && / {3,}/.test(textOnly)) { warnedSpaces = true; add('Formatting', 'warning', 'Avoid using space characters for formatting', here); }
        if (!warnedTabs && /\t{2,}/.test(textOnly)) { warnedTabs = true; add('Formatting', 'warning', 'Avoid using tabs for formatting', here); }
        const fg = run.color ?? base.color ?? '#000000';
        const bg = run.highlight ?? base.highlight ?? '#ffffff';
        const ratio = textOnly.trim() ? contrast(fg, bg) : null;
        if (!warnedContrast && ratio !== null && ratio < 4.5) { warnedContrast = true; add('Text', 'error', `Text contrast is too low (${ratio.toFixed(1)} to 1, at least 4.5 to 1 is needed)`, here); }
        if (run.link && run.link !== link) {
          let words = '';
          for (const r of runs.slice(i)) { if (r.link !== run.link) break; words += r.text; }
          const shown = words.replaceAll(OBJECT, '').trim();
          if (shown && (shown === run.link || shown === run.link.replace(/^https?:\/\//, '').replace(/\/$/, ''))) add('Hyperlinks', 'warning', `Hyperlink text is the same as the link address "${quote(run.link, 60)}"`, here, 'link');
        }
        link = run.link ?? null;
        const o = run.object;
        if (o?.type === 'note' && !noteWarned) { noteWarned = true; add('Other', 'warning', 'Avoid footnotes or endnotes; a screen reader does not read them in place', here); }
        if (o?.type === 'content' && o.kind === 'picture' && !o.alias) add('Alternative text', 'warning', 'A picture content control has no title', here);
        offset += run.text.length;
      }
    }
  }
  for (const d of model.drawings ?? []) {
    if (d.kind === 'control') {
      if (!d.control?.label && !d.control?.name) add('Forms', 'warning', 'A form control has no name or label', { drawing: d.id });
      continue;
    }
    const name = d.name || (d.frame ? 'Frame' : d.kind === 'image' ? 'Image' : 'Shape');
    if (!d.title && !d.description) add('Alternative text', 'error', `No alt or description text for ${d.kind === 'image' ? 'graphic' : d.frame ? 'frame' : 'shape'} ${name}`, { drawing: d.id }, 'alt');
    if (d.frame && d.anchor?.type !== 'char' && d.text) add('Other', 'warning', `Avoid floating text: ${name} is read out of order`, { drawing: d.id });
  }
  return out;
}
