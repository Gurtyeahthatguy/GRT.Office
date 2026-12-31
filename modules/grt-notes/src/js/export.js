/** Markdown, one note or the whole archive. */

import { runsText } from './core/editor/model.js';
import { slugify } from './tree.js';

const escapeMarkdown = (text) => String(text ?? '').replace(/([\\`*_[\]])/g, '\\$1');

function runsToMarkdown(runs, lost) {
  return (runs ?? []).map((run) => {
    if (run.object?.type === 'math') return run.object.display ? `$$${run.object.tex ?? ''}$$` : `$${run.object.tex ?? ''}$`;
    if (run.object) { lost.add('objects inside the text'); return ''; }
    let text = escapeMarkdown(run.text);
    if (run.italic) text = `*${text}*`;
    if (run.bold) text = `**${text}**`;
    if (run.strike) text = `~~${text}~~`;
    if (run.underline) lost.add('underlining');
    if (run.color || run.highlight) lost.add('text colour and highlighting');
    if (run.sup || run.sub) lost.add('superscript and subscript');
    return text;
  }).join('');
}

const quoted = (text) => text.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');

/**
 * One note as Markdown.
 * @returns {{text: string, lost: string[]}}
 */
export function noteToMarkdown(note) {
  const lost = new Set();
  const lines = [];

  if (note.title) lines.push(`# ${escapeMarkdown(note.title)}`, '');
  if (note.tags?.length) lines.push(note.tags.map((tag) => `#${tag}`).join(' '), '');

  for (const block of note.blocks ?? []) {
    switch (block.kind) {
      case 'heading':
        lines.push(`${'#'.repeat(Math.min((block.level ?? 1) + 1, 6))} ${runsToMarkdown(block.runs, lost)}`, '');
        break;

      case 'quote':
        lines.push(quoted(runsToMarkdown(block.runs, lost)), '');
        break;

      case 'table': {
        const cell = (c) => runsToMarkdown(c.runs, lost).replace(/\|/g, '\\|').replace(/\n/g, '<br>');
        if (block.rows.some((row) => row.cells.some((c) => c.covered))) lost.add('merged cells');
        const [head, ...rest] = block.rows.map((row) => `| ${row.cells.map(cell).join(' | ')} |`);
        lines.push(head, `|${' --- |'.repeat(block.rows[0].cells.length)}`, ...rest, '');
        break;
      }

      case 'raw':
        lines.push(runsText(block.runs), '');
        break;

      case 'code':
        lines.push('```', runsText(block.runs), '```', '');
        break;

      case 'list':
        block.items.forEach((item, i) => {
          const marker = block.listType === 'number' ? `${i + 1}.` : '-';
          lines.push(`${'  '.repeat(item.level)}${marker} ${runsToMarkdown(item.runs, lost)}`);
        });
        lines.push('');
        break;

      case 'todo':
        lines.push(`- [${block.done ? 'x' : ' '}] ${runsToMarkdown(block.runs, lost)}`, '');
        break;

      case 'callout':
        // A blockquote with the tone named.
        lost.add('callout styling, which becomes a quotation');
        lines.push(`> **${(block.tone ?? 'note').toUpperCase()}**`, quoted(runsToMarkdown(block.runs, lost)), '');
        break;

      case 'embed':
        lost.add('embedded documents, which become a path');
        lines.push(`\`${block.target ?? ''}\``, '');
        break;

      case 'image':
        lost.add('images, which are referenced rather than embedded');
        lines.push(`![](${block.resource ?? ''})`, '');
        break;

      default:
        lines.push(runsToMarkdown(block.runs, lost), '');
    }
  }

  if ((note.blocks ?? []).some((b) => runsText(b.runs ?? []).includes('[['))) {
    lost.add('links between notes, which stay as [[title]] text');
  }

  return {
    text: `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`,
    lost: [...lost],
  };
}

/**
 * The whole archive as a list of files to write.
 * @returns {{files: {path: string, text: string}[], lost: string[]}}
 */
export function archiveToMarkdown(entries) {
  const lost = new Set();
  const files = [];
  const used = new Set();

  for (const entry of entries) {
    const { text, lost: theseLost } = noteToMarkdown(entry.note);
    for (const item of theseLost) lost.add(item);

    const folders = [entry.notebook, entry.section].filter(Boolean).map(folderPart);
    const base = slugify(entry.note.title || entry.file || 'note');

    let relative = [...folders, `${base}.md`].join('/');
    let n = 2;
    while (used.has(relative.toLowerCase())) {
      relative = [...folders, `${base}-${n}.md`].join('/');
      n += 1;
    }
    used.add(relative.toLowerCase());

    files.push({ path: relative, text });
  }

  return { files, lost: [...lost] };
}

/** Folder names keep their shape but lose anything a filesystem dislikes. */
function folderPart(name) {
  return String(name).replace(/[/\\:*?"<>|]/g, '').trim() || 'Untitled';
}

/**
 * One note as a text document, for the OpenDocument and Word writers: its
 * title first, then its blocks as a word processor has them.
 * @returns {{document: object, lost: string[]}}
 */
export function noteToDocument(note) {
  const lost = new Set();
  const blocks = [];
  if (note.title) {
    blocks.push({ id: 'title', kind: 'heading', level: 1, style: 'h1', align: 'left', runs: [{ text: note.title }] });
  }
  if (note.tags?.length) {
    blocks.push({ id: 'tags', kind: 'paragraph', style: 'body', align: 'left', runs: [{ text: note.tags.map((t) => `#${t}`).join(' '), italic: true }] });
  }
  for (const block of note.blocks ?? []) {
    switch (block.kind) {
      case 'todo':
        blocks.push({ ...block, kind: 'paragraph', style: 'body', runs: [{ text: block.done ? '☑ ' : '☐ ' }, ...(block.runs ?? [])] });
        break;
      case 'callout': {
        const label = block.title || String(block.calloutType ?? block.tone ?? 'note').toUpperCase();
        blocks.push({ ...block, kind: 'quote', style: 'quote', runs: [{ text: `${label}: `, bold: true }, ...(block.runs ?? [])] });
        break;
      }
      case 'embed':
        lost.add('links to other documents, kept as their path');
        blocks.push({ ...block, kind: 'paragraph', style: 'body', runs: [{ text: String(block.target ?? '') }] });
        break;
      case 'raw':
        blocks.push({ ...block, kind: 'code', style: 'code' });
        break;
      case 'heading':
        blocks.push({ ...block, level: Math.min((block.level ?? 1) + 1, 6), style: `h${Math.min((block.level ?? 1) + 1, 4)}` });
        break;
      default:
        blocks.push(block);
    }
  }
  return {
    document: { version: 1, type: 'paper', page: note.page, styles: note.styles, fonts: note.fonts ?? [], blocks },
    lost: [...lost],
  };
}
