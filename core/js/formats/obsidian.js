/** Obsidian's Markdown to the editor's blocks and back, unchanged blocks written as they were read. */

import { markdownParser } from '../markdown.js';
import { normaliseRuns, makeBlock, normaliseTable, OBJECT, nestedTableText } from '../editor/model.js';

const HIGHLIGHT = '#fff3a8';

// Parsing

/** ==text==, Obsidian's highlight. */
export function highlightRule(state, silent) {
  const start = state.pos;
  const src = state.src;
  if (src.charCodeAt(start) !== 0x3D || src.charCodeAt(start + 1) !== 0x3D) return false;
  let end = start + 2;
  for (; end < state.posMax - 1; end += 1) {
    if (src.charCodeAt(end) === 0x5C) {
      end += 1;
    } else if (src.charCodeAt(end) === 0x3D && src.charCodeAt(end + 1) === 0x3D) break;
  }
  if (end >= state.posMax - 1 || end === start + 2) return false;
  if (/\s/.test(src[start + 2]) || /\s/.test(src[end - 1])) return false;
  if (!silent) {
    const max = state.posMax;
    state.push('mark_open', 'mark', 1).markup = '==';
    state.pos = start + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.posMax = max;
    state.push('mark_close', 'mark', -1).markup = '==';
  }
  state.pos = end + 2;
  return true;
}

/** `$x^2$` and `$$\\sum x$$`, Obsidian's formulas, as a token of their own. */
export function mathRule(state, silent) {
  const { src, pos, posMax } = state;
  if (src.charCodeAt(pos) !== 0x24) return false;
  const display = src.charCodeAt(pos + 1) === 0x24;
  const start = pos + (display ? 2 : 1);
  if (!display && (start >= posMax || /\s/.test(src[start]))) return false;
  let end = start;
  for (; end < posMax; end += 1) {
    if (src[end] === '\\') { end += 1; continue; }
    if (src[end] !== '$') continue;
    if (display ? src[end + 1] === '$' : !/\s/.test(src[end - 1]) && !/\d/.test(src[end + 1] ?? '')) break;
  }
  if (end >= posMax || end === start || end - start > 5000) return false;
  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.content = src.slice(start, end);
    token.markup = display ? '$$' : '$';
  }
  state.pos = end + (display ? 2 : 1);
  return true;
}

/** `[[Note]]` and a bare web address, whose underscores and asterisks are part of a name and never emphasis. */
function verbatimRule(state, silent) {
  const { src, pos, posMax } = state;
  const code = src.charCodeAt(pos);
  let end = 0;
  if (code === 0x5B && src.charCodeAt(pos + 1) === 0x5B) {
    const link = /^\[\[[^[\]\n]+\]\](?!\()/.exec(src.slice(pos, posMax));
    if (link) end = pos + link[0].length;
  } else if (code === 0x3A && src.startsWith('://', pos) && /https?$/i.test(src.slice(Math.max(0, pos - 5), pos))) {
    // The address stops where Markdown around it may go on, such as the bracket or the ~~ that closes it.
    const rest = /^:\/\/(?:[\w\u0080-\uffff\-.:/?#@!&',;%+]|=(?!=)|~(?!~))+/.exec(src.slice(pos, posMax));
    if (rest) end = pos + rest[0].replace(/_+$/, '').length;
  }
  if (!end) return false;
  if (!silent) state.pending += src.slice(pos, end);
  state.pos = end;
  return true;
}

/** A line's end, the two spaces or the backslash of a hard break kept as they were written. */
function lineEndRule(state, silent) {
  const { src, pos, posMax } = state;
  const code = src.charCodeAt(pos);
  if (code === 0x5C && src.charCodeAt(pos + 1) === 0x0A) {
    if (!silent) state.pending += '\\';
    state.pos = pos + 1;
    return true;
  }
  if (code !== 0x0A) return false;
  if (!silent) state.push('softbreak', 'br', 0);
  let next = pos + 1;
  while (next < posMax && (src[next] === ' ' || src[next] === '\t')) next += 1;
  state.pos = next;
  return true;
}

function parser() {
  const md = markdownParser({ html: true }).enable(['table', 'strikethrough']);
  // Addresses are written back as they were typed, not percent-encoded.
  md.normalizeLink = (url) => url;
  md.normalizeLinkText = (url) => url;
  md.inline.ruler.before('newline', 'grt_line_end', lineEndRule);
  md.inline.ruler.before('newline', 'grt_verbatim', verbatimRule);
  md.inline.ruler.before('escape', 'grt_math', mathRule);
  md.block.ruler.disable('reference');
  // Escapes and entities keep the characters they were written with.
  md.core.ruler.disable('text_join');
  md.inline.ruler.before('emphasis', 'grt_highlight', highlightRule);
  return md;
}

let shared = null;

/** A link's address and title as Markdown takes them, in angle brackets when a space or a loose bracket would end it. */
function destination(href, title) {
  let open = 0;
  let loose = href === '' && !!title;
  for (const ch of href) {
    if (ch === '(') open += 1;
    if (ch === ')') open -= 1;
    if (open < 0 || ch === ' ' || ch === '<') loose = true;
  }
  const address = loose || open !== 0 ? `<${href.replace(/[<>]/g, '\\$&')}>` : href;
  return `${address}${title ? ` "${title.replace(/"/g, '\\"')}"` : ''}`;
}

/** Code in a line with its backticks, set apart by spaces when it starts or ends with one of its own. */
function codeSpan(token) {
  const { content, markup } = token;
  const apart = /^`|`$/.test(content) || (/^ .* $/s.test(content) && content.trim() !== '');
  return apart ? `${markup} ${content} ${markup}` : `${markup}${content}${markup}`;
}

/** The runs a line of inline tokens makes, keeping what is not formatting as written. */
function inlineRuns(children) {
  const runs = [];
  const marks = {};
  const links = [];
  const add = (text) => {
    if (text !== '') runs.push({ text, ...marks });
  };
  for (const token of children ?? []) {
    switch (token.type) {
      case 'text': add(token.content); break;
      case 'text_special': add(token.markup); break;
      case 'softbreak': case 'hardbreak': add('\n'); break;
      case 'strong_open': marks.bold = true; break;
      case 'strong_close': delete marks.bold; break;
      case 'em_open': marks.italic = true; break;
      case 'em_close': delete marks.italic; break;
      case 's_open': marks.strike = true; break;
      case 's_close': delete marks.strike; break;
      case 'mark_open': marks.highlight = HIGHLIGHT; break;
      case 'mark_close': delete marks.highlight; break;
      case 'code_inline': add(codeSpan(token)); break;
      case 'math_inline':
        runs.push({ text: OBJECT, object: { type: 'math', tex: token.content.trim(), ...(token.markup === '$$' ? { display: true } : {}) } });
        break;
      case 'html_inline': add(token.content); break;
      case 'link_open':
        links.push(token);
        add(token.markup === 'autolink' ? '<' : '[');
        break;
      case 'link_close': {
        const open = links.pop();
        add(open?.markup === 'autolink' ? '>' : `](${destination(open?.attrGet('href') ?? '', open?.attrGet('title'))})`);
        break;
      }
      case 'image': {
        add(`![${token.content}](${destination(token.attrGet('src') ?? '', token.attrGet('title'))})`);
        break;
      }
      default:
        if (token.content) add(token.content);
    }
  }
  return normaliseRuns(runs);
}

/** A block's content without its identity, to see later whether it changed. */
function signature(block) {
  const { id, md, style, align, ...content } = block;
  return JSON.stringify(content);
}

/** The tokens of one top-level block: from an opening token to its close. */
function topLevel(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.level !== 0 || !token.map) continue;
    let end = i;
    if (token.nesting === 1) {
      let depth = 0;
      for (end = i; end < tokens.length; end += 1) {
        depth += tokens[end].nesting;
        if (depth === 0) break;
      }
    }
    out.push({ tokens: tokens.slice(i, end + 1), map: token.map });
    i = end;
  }
  return out;
}

/** A list's items, when every one is a line of text and each level is all numbers or all bullets; null when not. */
function simpleList(tokens) {
  const items = [];
  // Whether each level is numbered, as the lists nested in it say.
  const numbered = [];
  let depth = -1;
  let open = null;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') {
      depth += 1;
      const ordered = token.type === 'ordered_list_open';
      if ((numbered[depth] ??= ordered) !== ordered) return null;
    } else if (token.type === 'bullet_list_close' || token.type === 'ordered_list_close') depth -= 1;
    else if (token.type === 'list_item_open') {
      open = { level: depth, runs: null, paragraphs: 0 };
      items.push(open);
    } else if (token.type === 'paragraph_open') {
      if (!open || open.paragraphs > 0) return null;
      open.paragraphs += 1;
      open.runs = inlineRuns(tokens[i + 1].children);
      i += 2;
    } else if (!['list_item_close'].includes(token.type)) {
      return null;
    }
  }
  if (items.some((item) => item.level > 5)) return null;
  return { items: items.map((item) => ({ level: item.level, runs: item.runs ?? [{ text: '' }] })), numbered };
}

const TASK = /^\[([ xX])\] ?/;

/** Takes a task's checkbox off the front of its runs. */
function withoutTask(runs) {
  const first = runs[0];
  const match = TASK.exec(first?.text ?? '');
  if (!match) return null;
  return {
    done: match[1] !== ' ',
    runs: normaliseRuns([{ ...first, text: first.text.slice(match[0].length) }, ...runs.slice(1)]),
  };
}

/** The blocks one top-level piece of Markdown becomes. */
function blocksOf(piece, lines) {
  const [first] = piece.tokens;
  const source = lines.slice(piece.map[0], piece.map[1]);
  // Markdown the editor has no block for is kept as its own text, edited as lines.
  const raw = () => {
    const block = makeBlock('raw', { style: 'code' });
    block.runs = [{ text: source.join('\n') }];
    return [block];
  };

  if (first.type === 'heading_open') {
    const block = makeBlock('heading', { level: Math.min(Number(first.tag.slice(1)), 4) });
    block.level = Number(first.tag.slice(1));
    block.style = `h${Math.min(block.level, 4)}`;
    block.runs = inlineRuns(piece.tokens[1].children);
    if (first.markup === '=' || first.markup === '-') block.setext = true;
    return [block];
  }
  if (first.type === 'paragraph_open') {
    // A line that is only `![[Note]]` or `![[Note#Section]]` shows that note, or that part of it, here.
    const embed = /^!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(source.join('\n').trim());
    if (embed) return [makeBlock('embed', { extra: { target: embed[1].trim(), wiki: true } })];
    const block = makeBlock('paragraph');
    block.runs = inlineRuns(piece.tokens[1].children);
    return [block];
  }
  if (first.type === 'fence') {
    const block = makeBlock('code');
    block.runs = [{ text: first.content.replace(/\n$/, '') }];
    block.language = first.info ?? '';
    block.fence = first.markup;
    return [block];
  }
  if (first.type === 'bullet_list_open' || first.type === 'ordered_list_open') {
    const read = simpleList(piece.tokens);
    if (!read) return raw();
    const { items, numbered } = read;
    const tasks = items.map((item) => withoutTask(item.runs));
    const ordered = first.type === 'ordered_list_open';
    // A list of tasks and nothing else is a run of task blocks.
    if (!ordered && items.every((item) => item.level === 0) && tasks.every(Boolean)) {
      return tasks.map((task) => {
        const block = makeBlock('todo', { extra: { done: task.done } });
        block.runs = task.runs;
        block.marker = first.markup;
        return block;
      });
    }
    const block = makeBlock('list', { listType: ordered ? 'number' : 'bullet' });
    block.items = items;
    block.marker = first.markup;
    if (numbered.some((level) => level !== ordered)) block.numbered = numbered;
    const start = Number(first.attrGet('start') ?? 1);
    if (ordered && start !== 1) block.start = start;
    const nested = source.find((line, i) => i > 0 && /^\s+([-*+]|\d+[.)])\s/.test(line));
    if (nested) block.indent = /^(\s+)/.exec(nested)[1];
    return [block];
  }
  if (first.type === 'blockquote_open') {
    const callout = /^\s*>[ \t]?\[!([^\]]+)\]([+-]?)[ \t]*(.*)$/.exec(source[0] ?? '');
    // A callout's title is its first line: the lines under it are read alone, so a formula or code opened in the title takes none of them.
    const inner = callout ? shared.parse(source.slice(1).map((line) => line.replace(/^ {0,3}>[ \t]?/, '')).join('\n'), {}) : piece.tokens.slice(1, -1);
    const paragraphs = [];
    for (let i = 0; i < inner.length; i += 1) {
      if (inner[i].type === 'paragraph_open') {
        paragraphs.push(inlineRuns(inner[i + 1].children));
        i += 2;
      } else {
        return raw();
      }
    }
    const joined = (list) => normaliseRuns(list.flatMap((runs, i) => (i === 0 ? runs : [{ text: '\n\n' }, ...runs])));
    if (callout) {
      const block = makeBlock('callout', { extra: { tone: calloutTone(callout[1]) } });
      block.calloutType = callout[1];
      block.fold = callout[2];
      block.title = callout[3];
      block.runs = joined(paragraphs.filter((runs) => runs.length > 0 && runs.some((r) => r.text !== '')));
      return [block];
    }
    const block = makeBlock('quote');
    block.runs = joined(paragraphs);
    return [block];
  }
  if (first.type === 'table_open') {
    // Cells past the heading's are not shown by Markdown, but they are in the file: such a table is kept as it was written.
    if (source.slice(2).some((line) => cellCount(line) > cellCount(source[0]))) return raw();
    // A table's rows, the heading row first; each cell its own line of text.
    const rows = [];
    let header = false;
    for (let i = 0; i < piece.tokens.length; i += 1) {
      const token = piece.tokens[i];
      if (token.type === 'thead_open') header = true;
      if (token.type === 'tbody_open') header = false;
      if (token.type === 'tr_open') rows.push({ ...(header ? { header: true } : {}), cells: [] });
      if (token.type === 'th_open' || token.type === 'td_open') {
        const align = /text-align:(left|center|right)/.exec(token.attrGet('style') ?? '')?.[1];
        const runs = inlineRuns(piece.tokens[i + 1]?.children).map((run) => ({ ...run, text: run.text.replace(/<br\s*\/?>/gi, '\n') }));
        rows[rows.length - 1].cells.push({ runs: normaliseRuns(runs), ...(align ? { align } : {}) });
      }
    }
    if (rows.length === 0) return raw();
    const block = makeBlock('table');
    block.rows = rows;
    block.widths = [];
    return [normaliseTable(block)];
  }
  if (first.type === 'code_block') {
    const block = makeBlock('code');
    block.runs = [{ text: first.content.replace(/\n$/, '') }];
    block.indented = true;
    return [block];
  }
  return raw();
}

/** How many cells a line of a table has: the bars not escaped, without those at its two ends. */
const cellCount = (line) => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).length;

/** Obsidian's many callout types, as the three looks Notes draws. */
export function calloutTone(type) {
  const name = String(type ?? '').toLowerCase();
  if (/^(warning|caution|attention|danger|error|bug|failure|fail|missing)$/.test(name)) return 'warning';
  if (/^(tip|hint|important|success|check|done|idea|question|help|faq|example)$/.test(name)) return 'idea';
  return 'note';
}

/**
 * Takes note again of what each block holds, once the editor has filled in its defaults.
 */
export function settleSignatures(blocks) {
  for (const block of blocks) if (block.md) block.md.sig = signature(block);
  return blocks;
}

// Properties

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

function scalar(text) {
  const value = text.trim();
  if (/^".*"$/.test(value)) return { type: 'text', value: value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\') };
  if (/^'.*'$/.test(value)) return { type: 'text', value: value.slice(1, -1).replace(/''/g, "'") };
  if (value === 'true' || value === 'false') return { type: 'checkbox', value: value === 'true' };
  if (/^-?\d+(\.\d+)?$/.test(value)) return { type: 'number', value: Number(value) };
  if (DATE.test(value)) return { type: 'date', value };
  if (DATETIME.test(value)) return { type: 'datetime', value };
  return { type: 'text', value };
}

/** The items of a list written on one line, `[a, "b, c"]`: a comma between quotes divides nothing. */
function flowItems(inner) {
  const out = [];
  let from = 0;
  let quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = null;
    } else if ((ch === '"' || ch === "'") && inner.slice(from, i).trim() === '') quote = ch;
    else if (ch === ',') { out.push(inner.slice(from, i)); from = i + 1; }
  }
  return [...out, inner.slice(from)];
}

/**
 * Obsidian's properties, lines not understood kept as they are.
 * @returns {{key: string, type: string, value: any, lines: string[]}[]}
 */
export function readProperties(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const match = /^([^\s#:][^:]*?):(?:[ \t]+(.*))?$/.exec(line);
    if (!match) {
      if (out.length > 0 && out[out.length - 1].type === 'raw') out[out.length - 1].lines.push(line);
      else out.push({ key: null, type: 'raw', value: null, lines: [line] });
      continue;
    }
    const key = match[1];
    const rest = match[2] ?? '';
    const block = [line];
    while (i + 1 < lines.length && /^(\s+|-\s|-$)/.test(lines[i + 1]) && !/^[^\s#:][^:]*:/.test(lines[i + 1])) {
      i += 1;
      block.push(lines[i]);
    }
    if (block.length > 1) {
      const items = block.slice(1).map((l) => /^\s*-\s?(.*)$/.exec(l));
      if (rest === '' && items.every(Boolean)) {
        out.push({ key, type: 'list', value: items.map((m) => scalar(m[1]).value).map(String), lines: block });
      } else {
        out.push({ key, type: 'raw', value: null, lines: block });
      }
      continue;
    }
    if (rest === '') {
      out.push({ key, type: 'text', value: null, lines: block });
    } else if (/^\[.*\]$/.test(rest.trim())) {
      const inner = rest.trim().slice(1, -1).trim();
      out.push({ key, type: 'list', value: inner === '' ? [] : flowItems(inner).map((item) => String(scalar(item).value)), lines: block });
    } else if (/^[|>]/.test(rest.trim()) || /^[{&*!]/.test(rest.trim())) {
      out.push({ key, type: 'raw', value: null, lines: block });
    } else {
      const { type, value } = scalar(rest);
      out.push({ key, type, value, lines: block });
    }
  }
  return out;
}

function quoteIfNeeded(text) {
  const value = String(text ?? '');
  const ambiguous = value === '' || /^[\s>|!&*{}[\],#?%@`'"-]/.test(value) || /:(\s|$)|\s#|\s$/.test(value)
    || /^(true|false|null|~|-?\d+(\.\d+)?)$/i.test(value) || DATE.test(value) || DATETIME.test(value);
  return ambiguous ? `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : value;
}

/** A property's lines as Obsidian writes them. */
export function propertyLines(property) {
  const { key, type, value } = property;
  if (type === 'raw') return property.lines;
  if (value === null || value === undefined || (type === 'text' && value === '')) return [`${key}:`];
  if (type === 'list') {
    const items = Array.isArray(value) ? value : [];
    return items.length === 0 ? [`${key}: []`] : [`${key}:`, ...items.map((item) => `  - ${quoteIfNeeded(item)}`)];
  }
  if (type === 'checkbox') return [`${key}: ${value ? 'true' : 'false'}`];
  if (type === 'number') return [`${key}: ${Number(value)}`];
  if (type === 'date' || type === 'datetime') return [`${key}: ${value}`];
  return [`${key}: ${quoteIfNeeded(value)}`];
}

const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Reading a note

/**
 * @param {string} text the file
 * @returns {object} a note document: blocks, properties, and what writing it back needs
 */
export function readObsidianNote(text) {
  shared ??= parser();
  const source = String(text);
  const bom = source.startsWith('﻿') ? '﻿' : '';
  const body = bom ? source.slice(1) : source;
  const returns = body.split('\r\n').length - 1;
  const feeds = body.split('\n').length - 1 - returns;
  // A file with both line ends keeps each line's own: the carriage return stays with the lines that have it.
  const mixed = returns > 0 && feeds > 0;
  const eol = returns > 0 && !mixed ? '\r\n' : '\n';
  const written = body.split(mixed ? '\n' : /\r?\n/);
  // A carriage return alone is no line end here, though the parser would take it for one.
  const lines = written.map((line) => line.replace(/\r$/, '').replace(/\r/g, ' '));

  let frontmatter = null;
  let offset = 0;
  if (lines[0] === '---') {
    const close = lines.indexOf('---', 1);
    const closeDots = lines.indexOf('...', 1);
    const end = [close, closeDots].filter((n) => n > 0).sort((a, b) => a - b)[0];
    if (end) {
      frontmatter = { lines: lines.slice(1, end), open: written[0], close: written[end] };
      offset = end + 1;
    }
  }
  const content = lines.slice(offset);
  const asWritten = written.slice(offset);
  const tokens = shared.parse(content.join('\n'), {});
  const blocks = [];
  let previousEnd = 0;
  let group = 0;
  for (const piece of topLevel(tokens)) {
    let end = piece.map[1];
    while (end > piece.map[0] + 1 && content[end - 1].trim() === '') end -= 1;
    const made = blocksOf({ ...piece, map: [piece.map[0], end] }, content);
    group += 1;
    made.forEach((block, i) => {
      block.md = {
        group, size: made.length, index: i, sig: signature(block), kind: block.kind,
        ...(i === 0 ? { gap: asWritten.slice(previousEnd, piece.map[0]), source: asWritten.slice(piece.map[0], end) } : {}),
      };
      blocks.push(block);
    });
    previousEnd = end;
  }
  const properties = frontmatter ? readProperties(frontmatter.lines) : [];
  // Each property keeps its lines as the file has them.
  let at = 1;
  for (const property of properties) {
    property.lines = written.slice(at, at + property.lines.length);
    at += property.lines.length;
  }

  return {
    blocks: blocks.length > 0 ? blocks : [makeBlock('paragraph')],
    properties: properties.map((p) => ({ key: p.key, type: p.type, value: p.value, ...(p.type === 'raw' ? { lines: p.lines } : {}) })),
    markdown: {
      bom, eol,
      // Whether lines written anew end with a carriage return of their own, in a file with both line ends.
      ...(mixed && returns > feeds ? { returns: true } : {}),
      frontmatter: frontmatter ? { open: frontmatter.open, close: frontmatter.close, properties } : null,
      trailing: asWritten.slice(previousEnd),
    },
  };
}

// Writing a note

function runsToMarkdown(runs) {
  return (runs ?? []).map((run) => {
    if (run.object?.type === 'math') return run.object.display ? `$$${run.object.tex ?? ''}$$` : `$${run.object.tex ?? ''}$`;
    // A table pasted inside a cell is kept as its text, a cell's line apart by spaces.
    if (run.object?.type === 'table') return nestedTableText(run.object).replace(/[\t\n]/g, ' ').replace(/[|\\]/g, '\\$&');
    if (run.object) return '';
    let text = run.text;
    if (text === '') return '';
    const lead = /^\s*/.exec(text)[0];
    const tail = /\s*$/.exec(text.slice(lead.length))[0];
    let core = text.slice(lead.length, text.length - tail.length);
    if (core === '') return text;
    if (run.underline) core = `<u>${core}</u>`;
    if (run.sup) core = `<sup>${core}</sup>`;
    if (run.sub) core = `<sub>${core}</sub>`;
    if (run.highlight) core = `==${core}==`;
    if (run.strike) core = `~~${core}~~`;
    if (run.italic) core = `*${core}*`;
    if (run.bold) core = `**${core}**`;
    return `${lead}${core}${tail}`;
  }).join('');
}

const prefixLines = (text, first, rest = first) => text.split('\n').map((line, i) => (i === 0 ? first : rest) + line).join('\n');

function blockMarkdown(block) {
  switch (block.kind) {
    case 'heading': {
      const level = Math.max(1, Math.min(block.level ?? 1, 6));
      return `${'#'.repeat(level)} ${runsToMarkdown(block.runs).replace(/\n/g, ' ')}`;
    }
    case 'quote': return runsToMarkdown(block.runs).split('\n').map((line) => (line === '' ? '>' : `> ${line}`)).join('\n');
    case 'callout': {
      const type = block.calloutType ?? block.tone ?? 'note';
      const head = `> [!${type}]${block.fold ?? ''}${block.title ? ` ${block.title}` : ''}`;
      const text = runsToMarkdown(block.runs);
      if (text === '') return head;
      return `${head}\n${text.split('\n').map((line) => (line === '' ? '>' : `> ${line}`)).join('\n')}`;
    }
    case 'code': {
      const text = (block.runs ?? []).map((r) => r.text).join('');
      if (block.indented) return text.split('\n').map((line) => (line === '' ? '' : `    ${line}`)).join('\n');
      // The fence is made longer than any the text holds, which would end the block early.
      const mark = (block.fence ?? '```')[0];
      const inside = [...text.matchAll(mark === '~' ? /^ {0,3}(~{3,})/gm : /^ {0,3}(`{3,})/gm)].map((m) => m[1].length);
      const fence = mark.repeat(Math.max((block.fence ?? '```').length, ...inside.map((n) => n + 1)));
      return `${fence}${block.language ?? ''}\n${text}\n${fence}`;
    }
    case 'list': {
      const ordered = block.listType === 'number';
      const indent = block.indent ?? '\t';
      const counters = [];
      // Where each level starts: past the marker of the item it is in, which grows with its number.
      const pads = [''];
      return (block.items ?? []).map((item) => {
        counters.length = item.level + 1;
        counters[item.level] = (counters[item.level] ?? (item.level === 0 ? (block.start ?? 1) : 1) - 1) + 1;
        const marker = (block.numbered?.[item.level] ?? ordered) ? `${counters[item.level]}${block.marker === ')' ? ')' : '.'}` : (block.marker && /^[-*+]$/.test(block.marker) ? block.marker : '-');
        const pad = pads[Math.min(item.level, pads.length - 1)];
        pads.length = Math.min(item.level, pads.length - 1) + 1;
        pads.push(pad + (indent.includes('\t') ? indent : ' '.repeat(Math.max(indent.length, marker.length + 1))));
        return prefixLines(runsToMarkdown(item.runs), `${pad}${marker} `, `${pad}${' '.repeat(marker.length + 1)}`);
      }).join('\n');
    }
    case 'todo': {
      const marker = block.marker && /^[-*+]$/.test(block.marker) ? block.marker : '-';
      return prefixLines(runsToMarkdown(block.runs), `${marker} [${block.done ? 'x' : ' '}] `, '  ');
    }
    case 'embed': return `![[${block.target ?? ''}]]`;
    case 'table': {
      // Markdown tables have one heading row and no merged cells: the first row heads it, a merged cell's text stays in its first cell.
      const cell = (c) => runsToMarkdown(c.runs).replace(/\|/g, '\\|').replace(/\n/g, '<br>');
      const [head, ...rest] = block.rows;
      const line = (row) => `| ${row.cells.map(cell).join(' | ')} |`;
      const rule = `| ${head.cells.map((c) => ({ left: ':---', center: ':---:', right: '---:' }[c.align] ?? '---')).join(' | ')} |`;
      return [line(head), rule, ...rest.map(line)].join('\n');
    }
    case 'raw': return (block.runs ?? []).map((r) => r.text).join('');
    case 'image': return `![](${block.resource ?? ''})`;
    default: return runsToMarkdown(block.runs);
  }
}

const heads = (block) => block.kind === 'heading' && !(block.setext && untouched(block));
const fenced = (block) => block.kind === 'code' && !block.indented;

const untouched = (block) => !!block.md && block.md.sig === signature(block);

/** Whether two blocks with no blank line between them were read so, neither made something else since. */
const readTogether = (a, b) => !!a.md && !!b.md && b.md.index === 0 && b.md.group === a.md.group + 1 && a.md.index === a.md.size - 1
  && a.md.kind === a.kind && b.md.kind === b.kind;

/** Whether a block written right under another would become part of it. */
const wouldJoin = (above, below) => !(heads(above) || fenced(above) || (above.kind !== 'raw' && (heads(below) || fenced(below))));

/** Whether a fenced block as it was read has no closing fence, as the last one of a file may. */
const openFence = (block) => fenced(block) && !(block.md.source.length > 1 && /^ {0,3}(`{3,}|~{3,})[ \t]*$/.test(block.md.source.at(-1)));

const tight = (a, b) => a && b && ((a.kind === 'todo' && b.kind === 'todo') || (a.kind === 'list' && b.kind === 'list'));

const isBlank = (block) => block.kind === 'paragraph' && (block.runs ?? []).every((r) => r.text === '');

/**
 * @param {{blocks: object[], properties: object[], markdown?: object}} note
 * @returns {string}
 */
export function writeObsidianNote(note) {
  const meta = note.markdown ?? { bom: '', eol: '\n', frontmatter: null, trailing: [''] };
  const lines = [];
  const made = (list) => (meta.returns ? list.map((line) => `${line}\r`) : list);

  const original = meta.frontmatter?.properties ?? [];
  const properties = note.properties ?? [];
  if (meta.frontmatter || properties.length > 0) {
    lines.push(meta.frontmatter?.open ?? made(['---'])[0]);
    for (const property of properties) {
      const before = property.type === 'raw'
        ? original.find((p) => p.type === 'raw' && sameValue(p.lines, property.lines))
        : original.find((p) => p.key === property.key);
      if (before && before.type === property.type && sameValue(before.value, property.value)) lines.push(...before.lines);
      else lines.push(...(property.type === 'raw' ? property.lines : made(propertyLines(property))));
    }
    lines.push(meta.frontmatter?.close ?? made(['---'])[0]);
  }

  const blocks = (note.blocks ?? []).filter((block, i, all) => !(all.length === 1 && isBlank(block) && !block.md));
  let emitted = 0;
  // A block that lost its neighbour, or whose neighbour became something else, takes a blank line rather than run into it.
  const spaced = (gap, i) => (gap.length === 0 && i > 0 && !readTogether(blocks[i - 1], blocks[i]) && !tight(blocks[i - 1], blocks[i])
    && wouldJoin(blocks[i - 1], blocks[i]) ? made(['']) : gap);
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const md = block.md;
    if (md && md.index === 0) {
      // A piece of the file that came through untouched is written as it was.
      const run = blocks.slice(i, i + md.size);
      if (run.length === md.size && run.every((b, n) => b.md?.group === md.group && b.md.index === n && untouched(b))
        && !(i + md.size < blocks.length && openFence(block))) {
        lines.push(...spaced(md.gap, i), ...md.source);
        emitted += 1;
        i += md.size - 1;
        continue;
      }
    }
    const gap = md?.index === 0 ? spaced(md.gap, i) : emitted === 0 ? [] : tight(blocks[i - 1], block) ? [] : made(['']);
    lines.push(...gap, ...made(blockMarkdown(block).split('\n')));
    emitted += 1;
  }
  const trailing = meta.trailing ?? [''];
  // The last line of a file that ends without a line end has none of its own either.
  if (meta.returns && trailing.length === 0 && lines.length > 0) lines.push(lines.pop().replace(/\r$/, ''));
  lines.push(...trailing);
  return `${meta.bom ?? ''}${lines.join(meta.eol ?? '\n')}`;
}
