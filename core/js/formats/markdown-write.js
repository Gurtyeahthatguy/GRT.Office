/** A document as Markdown, GitHub's kind: tables, task lists, footnotes and $formulas$; what Markdown cannot hold is listed. */

import { OBJECT, flattenNestedTables, withoutDeletions } from '../editor/model.js';
import { Losses } from '../losses.js';
import { fieldText } from '../editor/doc-fields.js';
import { CODE_FONT, TASK_MARKS } from './markdown-read.js';

const MEDIA = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
const isCode = (run) => run.font === CODE_FONT || /mono|courier|consol/i.test(run.font ?? '');

/** Text with the characters Markdown would read as marks written as themselves. */
const escape = (text) => text.replace(/([\\`*_[\]<>$|~])/g, '\\$1');

/** A line made safe to start with: a hash, a quote mark or a list mark at its start is escaped. */
const safeStart = (line) => line.replace(/^(\s*)([#>+-]|\d+[.)])(?=\s|$)/, (_, space, mark) => `${space}${mark.length === 1 ? `\\${mark}` : mark.replace(/([.)])$/, '\\$1')}`);

function base64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * @param {{blocks: Object[]}} document the document's JSON
 * @param {Map<string, Uint8Array>} images the pictures' bytes by resource
 * @param {{shown?: (object: Object) => ?string}} options what a field or control shows, as the program works it out
 * @returns {{text: string, losses: Losses}}
 */
export function writeMarkdown(given, images = new Map(), { shown = null } = {}) {
  // A table inside a cell is kept as its text, which this format holds.
  const { document, found: tablesInCells } = flattenNestedTables(withoutDeletions(given));
  const losses = new Losses();
  if (tablesInCells) losses.add('Tables inside tables, kept as text');
  const notes = [];

  const runs = (list, { inTable = false } = {}) => {
    let out = '';
    for (const run of list ?? []) {
      if (run.text === OBJECT) {
        const object = run.object;
        const own = shown?.(object);
        if (typeof own === 'string') { out += escape(own); continue; }
        if (object?.type === 'math') out += object.display ? `$$${object.tex ?? ''}$$` : `$${object.tex ?? ''}$`;
        else if (object?.type === 'note') {
          if (object.kind === 'end') losses.add('Endnotes, written as footnotes');
          notes.push(object);
          out += `[^${notes.length}]`;
        } else if (object?.type === 'field') {
          try { out += escape(fieldText(object) ?? ''); } catch { /* a field that cannot be shown is left out */ }
        } else if (object?.type === 'ruby') out += escape(object.base ?? '');
        else if (object?.type === 'drawing') losses.add('Drawings in the text');
        else if (object && !['bookmark', 'index', 'comment'].includes(object.type)) losses.add('Fields, citations and controls, kept as their text where they have one');
        continue;
      }
      if (run.text === '') continue;
      if (run.underline) losses.add('Underlining');
      if (run.sup || run.sub) losses.add('Superscript and subscript');
      if (run.color || run.highlight) losses.add('Text colour and highlighting');
      if (run.size || (run.font && !isCode(run))) losses.add('Fonts and sizes');
      const text = isCode(run) ? run.text : escape(run.text);
      const lead = /^\s*/.exec(text)[0];
      const tail = /\s*$/.exec(text.slice(lead.length))[0];
      let core = text.slice(lead.length, text.length - tail.length);
      if (core === '') { out += text; continue; }
      if (isCode(run)) {
        const ticks = '`'.repeat(Math.max(1, ...(core.match(/`+/g) ?? []).map((m) => m.length + 1)));
        core = `${ticks}${ticks.length > 1 ? ' ' : ''}${core}${ticks.length > 1 ? ' ' : ''}${ticks}`;
      }
      if (run.strike) core = `~~${core}~~`;
      if (run.italic) core = `*${core}*`;
      if (run.bold) core = `**${core}**`;
      if (run.link) core = `[${core}](${run.link.replace(/[()\s]/g, encodeURIComponent)})`;
      out += `${lead}${core}${tail}`;
    }
    // A line break inside a paragraph is Markdown's hard break, a backslash at the end of the line; a table cell has none.
    return inTable ? out.replace(/\n/g, ' ') : out.replace(/\n/g, '\\\n');
  };

  const picture = (block) => {
    const bytes = images.get(block.resource);
    const ext = String(block.resource ?? '').split('.').pop().toLowerCase();
    if (!bytes || !MEDIA[ext]) {
      losses.add('Images whose file is missing');
      return '';
    }
    const alt = (block.alt ?? (block.caption ?? []).map((r) => r.text).join('')).replace(/[[\]\n]/g, ' ');
    // A Markdown file is one file, so the picture goes in it, as data.
    return `![${alt}](data:${MEDIA[ext]};base64,${base64(bytes)})`;
  };

  const table = (block) => {
    const rows = block.rows ?? [];
    if (!rows.length) return '';
    if (rows.some((row) => row.cells.some((cell) => cell.covered || cell.colspan > 1 || cell.rowspan > 1))) losses.add('Merged table cells, written apart');
    if (rows.slice(1).some((row) => row.header)) losses.add('Table heading rows after the first');
    const line = (row) => `| ${row.cells.map((cell) => (cell.covered ? '' : runs(cell.runs, { inTable: true }).replace(/\|/g, '\\|'))).join(' | ')} |`;
    const rule = `| ${rows[0].cells.map((cell) => ({ center: ':---:', right: '---:' }[cell.align] ?? '---')).join(' | ')} |`;
    return [line(rows[0]), rule, ...rows.slice(1).map(line)].join('\n');
  };

  const list = (block) => {
    const counters = [];
    const indents = [0];
    return (block.items ?? []).map((item) => {
      const level = item.level ?? 0;
      counters.length = level + 1;
      counters[level] = (counters[level] ?? ((level === 0 ? block.start ?? 1 : 1) - 1)) + 1;
      let text = runs(item.runs);
      let marker = block.listType === 'number' ? `${counters[level]}.` : '-';
      // A task's box, as Paper shows it, is written as GitHub's.
      const task = new RegExp(`^(${TASK_MARKS.open}|${TASK_MARKS.done}) `).exec(text);
      if (task && block.listType !== 'number') { marker = `- [${task[1] === TASK_MARKS.done ? 'x' : ' '}]`; text = text.slice(2); }
      indents.length = level + 1;
      const pad = ' '.repeat(indents[level] ?? 0);
      indents[level + 1] = (indents[level] ?? 0) + (block.listType === 'number' ? `${counters[level]}.`.length + 1 : 2);
      return `${pad}${marker} ${text.split('\n').join(`\n${' '.repeat(indents[level + 1])}`)}`;
    }).join('\n');
  };

  const pieces = [];
  for (const block of document.blocks ?? []) {
    if (block.breakBefore || block.pageBreak) losses.add('Page breaks');
    switch (block.kind) {
      case 'heading': pieces.push(`${'#'.repeat(Math.max(1, Math.min(block.level ?? 1, 6)))} ${runs(block.runs).replace(/\\\n/g, ' ')}`); break;
      case 'quote': pieces.push(runs(block.runs).split('\n').map((line) => `> ${line}`).join('\n')); break;
      case 'code': {
        const text = (block.runs ?? []).map((r) => r.text).join('');
        const fence = '`'.repeat(Math.max(3, ...(text.match(/`{3,}/g) ?? []).map((m) => m.length + 1)));
        pieces.push(`${fence}\n${text}\n${fence}`);
        break;
      }
      case 'list': pieces.push(list(block)); break;
      case 'table': pieces.push(table(block)); break;
      case 'image': { const p = picture(block); if (p) pieces.push(p); break; }
      case 'chart': losses.add('Charts'); break;
      case 'toc': case 'index': losses.add('Tables of contents and indexes'); break;
      case 'section': if ((block.columns ?? 1) > 1) losses.add('Columns'); break;
      default: {
        if (!Array.isArray(block.runs)) break;
        if (block.align && block.align !== 'left' && block.align !== 'justify') losses.add('Paragraph alignment');
        const text = runs(block.runs);
        if (text.trim() !== '') pieces.push(text.split('\n').map(safeStart).join('\n'));
      }
    }
  }
  if (notes.length) {
    pieces.push(notes.map((note, i) => `[^${i + 1}]: ${runs(note.runs).replace(/\\\n/g, ' ')}`).join('\n'));
  }
  losses.add('Page size, margins and styles, which Markdown does not have');
  return { text: `${pieces.join('\n\n')}\n`, losses };
}
