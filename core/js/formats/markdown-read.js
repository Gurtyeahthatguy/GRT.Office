/** Markdown into the editor's document model, through markdown-it's tokens: GitHub's tables, task lists, footnotes and $formulas$ too. */

import { markdownParser } from '../markdown.js';
import { normaliseRuns, OBJECT } from '../editor/model.js';
import { Losses } from '../losses.js';
import { extensionOf, DRAWABLE } from './odf.js';
import { fittedSize } from '../images.js';
import { mathRule } from './obsidian.js';

/** The font inline code is shown in. */
export const CODE_FONT = 'Liberation Mono';
/** The marks a task list's items start with, as Paper keeps them. */
export const TASK_MARKS = { open: '☐', done: '☒' };

const MAX_NOTES = 2000;
const safeLink = (href) => /^(#[^\s]{1,200}|https?:\/\/[^\s]{1,2000}|mailto:[^\s]{1,500})$/i.test(href ?? '');

/** `[^name]`, a footnote's mark in the text. */
function noteRule(state, silent) {
  const { src, pos, posMax } = state;
  if (src.charCodeAt(pos) !== 0x5B || src.charCodeAt(pos + 1) !== 0x5E) return false;
  const end = src.indexOf(']', pos + 2);
  if (end < 0 || end > posMax || end - pos > 102) return false;
  const name = src.slice(pos + 2, end);
  if (!/^[^\s\]^]+$/.test(name) || !state.env.notes?.has(name)) return false;
  if (!silent) state.push('footnote_ref', '', 0).content = name;
  state.pos = end + 1;
  return true;
}

/** The footnotes' texts taken out of the Markdown, their lines going as they came. */
function takeNotes(text) {
  const notes = new Map();
  const lines = text.split('\n');
  const kept = [];
  for (let i = 0; i < lines.length; i += 1) {
    const found = /^\[\^([^\s\]^]+)\]:[ \t]?(.*)$/.exec(lines[i]);
    if (!found || notes.size >= MAX_NOTES) { kept.push(lines[i]); continue; }
    const body = [found[2]];
    while (i + 1 < lines.length && /^( {4}|\t)/.test(lines[i + 1])) body.push(lines[(i += 1)].replace(/^( {4}|\t)/, ''));
    if (!notes.has(found[1])) notes.set(found[1], body.join(' ').trim());
  }
  return { text: kept.join('\n'), notes };
}

function parser() {
  const md = markdownParser().enable(['table', 'strikethrough']);
  md.inline.ruler.before('escape', 'grt_math', mathRule);
  md.inline.ruler.before('link', 'grt_note', noteRule);
  return md;
}

/**
 * @param {string} text
 * @param {(src: string) => Promise<?Uint8Array>} readImage the bytes of a picture
 *        the text refers to by a local path, or null
 * @returns {Promise<{document: object, images: Map<string, Uint8Array>, losses: Losses}>}
 */
export async function readMarkdown(text, readImage = async () => null) {
  const md = parser();
  const { text: body, notes: noteTexts } = takeNotes(String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  const env = { notes: noteTexts };
  const tokens = md.parse(body, env);
  const losses = new Losses();
  const blocks = [];
  const images = new Map();
  const pending = [];

  let list = null;
  let depth = -1;
  let quote = 0;
  let table = null;
  let item = null;

  // A note's own text is read as a line, without notes of its own.
  const noteRuns = (name) => inline(md.parseInline(noteTexts.get(name) ?? '', { notes: new Map() })[0]?.children ?? [], false);

  function inline(children, withNotes = true) {
    const runs = [];
    const marks = {};
    for (const token of children ?? []) {
      switch (token.type) {
        // Spaces in a row show as one, as a Markdown viewer shows them.
        case 'text': runs.push({ text: token.content.replace(/ {2,}/g, ' '), ...marks }); break;
        case 'code_inline': runs.push({ text: token.content, ...marks, font: CODE_FONT }); break;
        case 'softbreak': runs.push({ text: ' ', ...marks }); break;
        case 'hardbreak': runs.push({ text: '\n', ...marks }); break;
        case 'strong_open': marks.bold = true; break;
        case 'strong_close': delete marks.bold; break;
        case 'em_open': marks.italic = true; break;
        case 'em_close': delete marks.italic; break;
        case 's_open': marks.strike = true; break;
        case 's_close': delete marks.strike; break;
        case 'link_open': {
          const href = token.attrGet('href') ?? '';
          if (safeLink(href)) marks.link = href;
          else losses.add('Links to files and other addresses, kept as their text');
          break;
        }
        case 'link_close': delete marks.link; break;
        case 'math_inline':
          runs.push({ text: OBJECT, object: { type: 'math', tex: token.content, ...(token.markup === '$$' ? { display: true } : {}) } });
          break;
        case 'footnote_ref':
          if (withNotes) runs.push({ text: OBJECT, object: { type: 'note', kind: 'foot', runs: noteRuns(token.content) } });
          break;
        case 'image':
          pending.push({ src: token.attrGet('src') ?? '', alt: token.content ?? '' });
          break;
        case 'html_inline': runs.push({ text: token.content, ...marks }); break;
        default: break;
      }
    }
    return runs;
  }

  const push = (block) => {
    if (quote > 0 && block.kind === 'paragraph') {
      block.kind = 'quote';
      block.style = 'quote';
    }
    blocks.push(block);
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    switch (token.type) {
      case 'heading_open': {
        const level = Number(token.tag.slice(1));
        if (level > 4) losses.add('Headings deeper than level 4, made level 4');
        const shown = Math.min(level, 4);
        push({ kind: 'heading', level: shown, style: `h${shown}`, align: 'left', runs: normaliseRuns(inline(tokens[i + 1].children)) });
        i += 2;
        await flushImages();
        break;
      }
      case 'paragraph_open': {
        let runs = inline(tokens[i + 1].children);
        i += 2;
        if (item) {
          // A task list's box, kept as the mark Paper shows.
          if (item.runs.length === 0 && /^\[[ xX]\]\s/.test(runs[0]?.text ?? '')) {
            const done = /^\[[xX]\]/.test(runs[0].text);
            runs = [{ ...runs[0], text: `${done ? TASK_MARKS.done : TASK_MARKS.open} ${runs[0].text.slice(4)}` }, ...runs.slice(1)];
          }
          if (item.runs.length === 0) item.runs = runs;
          else {
            losses.add('List items of several paragraphs, joined into one');
            item.runs = [...item.runs, { text: ' ' }, ...runs];
          }
        } else if (runs.some((run) => run.text.trim())) {
          push({ kind: 'paragraph', style: 'body', align: 'left', runs: normaliseRuns(runs) });
        }
        await flushImages();
        break;
      }
      case 'bullet_list_open':
      case 'ordered_list_open':
        depth += 1;
        if (depth === 0) {
          list = { kind: 'list', style: 'body', align: 'left', listType: token.type === 'ordered_list_open' ? 'number' : 'bullet', items: [] };
          const start = Number(token.attrGet('start'));
          if (token.type === 'ordered_list_open' && start > 1) list.start = start;
          blocks.push(list);
        } else if ((token.type === 'ordered_list_open') !== (list.listType === 'number')) {
          losses.add('Lists mixing bullets and numbers, shown with one kind');
        }
        break;
      case 'bullet_list_close':
      case 'ordered_list_close':
        depth -= 1;
        if (depth < 0) list = null;
        break;
      case 'list_item_open':
        if (depth > 5) losses.add('Lists nested deeper than six levels, flattened');
        item = { level: Math.min(depth, 5), runs: [] };
        list.items.push(item);
        break;
      case 'list_item_close':
        item = null;
        break;
      case 'blockquote_open': quote += 1; break;
      case 'blockquote_close': quote -= 1; break;
      case 'fence':
      case 'code_block':
        push({ kind: 'code', style: 'code', align: 'left', runs: [{ text: token.content.replace(/\n$/, '') }] });
        break;
      case 'hr':
        losses.add('Horizontal rules');
        break;
      case 'table_open':
        table = { kind: 'table', style: 'body', align: 'left', rows: [], borders: 'all' };
        break;
      case 'tr_open': table?.rows.push({ cells: [] }); break;
      case 'th_open':
      case 'td_open': {
        const align = /text-align:(left|center|right)/.exec(token.attrGet('style') ?? '')?.[1];
        const runs = normaliseRuns(inline(tokens[i + 1]?.children ?? []));
        const row = table.rows[table.rows.length - 1];
        if (token.type === 'th_open') row.header = true;
        row.cells.push({ runs, ...(align && align !== 'left' ? { align } : {}) });
        i += 1;
        break;
      }
      case 'table_close':
        if (table && table.rows.length) {
          const width = Math.max(...table.rows.map((row) => row.cells.length));
          for (const row of table.rows) while (row.cells.length < width) row.cells.push({ runs: [{ text: '' }] });
          table.widths = Array(width).fill(1);
          push(table);
        }
        table = null;
        await flushImages();
        break;
      default:
        break;
    }
  }
  await flushImages();
  for (const block of blocks) {
    if (block.kind === 'list') {
      for (const entry of block.items) entry.runs = normaliseRuns(entry.runs);
    }
  }
  if (blocks.length === 0) blocks.push({ kind: 'paragraph', style: 'body', align: 'left', runs: [{ text: '' }] });
  losses.add('Page size, margins and styles, which Markdown does not have');

  return {
    document: { version: 1, type: 'paper', blocks },
    images,
    losses,
  };

  /** Pictures found in the text just read, placed after it: in the file itself as data, or beside it. */
  async function flushImages() {
    while (pending.length > 0) {
      const { src, alt } = pending.shift();
      let bytes = null;
      let name = src.split(/[?#]/)[0].split('/').pop();
      const data = /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/i.exec(src);
      if (data) {
        try {
          bytes = Uint8Array.from(atob(data[2].replace(/\s+/g, '')), (c) => c.charCodeAt(0));
          name = `picture.${{ jpeg: 'jpg', 'svg+xml': 'svg' }[data[1].toLowerCase()] ?? data[1].toLowerCase()}`;
        } catch {
          bytes = null;
        }
      } else if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('file:')) {
        losses.add('Pictures on the web, which are not fetched');
        continue;
      } else if (DRAWABLE.has(extensionOf(name))) {
        bytes = await readImage(decodeURIComponent(src.replace(/^file:\/\//, '')));
      }
      if (!bytes) {
        losses.add('Pictures that could not be found beside the file');
        continue;
      }
      let resource = `resources/${name.replace(/[^\w.-]+/g, '_') || 'picture.png'}`;
      let n = 2;
      while (images.has(resource)) {
        resource = resource.replace(/(-\d+)?(\.[^.]*)$/, `-${n}$2`);
        n += 1;
      }
      images.set(resource, bytes);
      blocks.push({ kind: 'image', style: 'body', resource, ...fittedSize(bytes), align: 'center', caption: alt ? [{ text: alt }] : [], ...(alt ? { alt } : {}) });
    }
  }
}
