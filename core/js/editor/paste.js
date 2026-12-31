/** Turning whatever the clipboard holds into the model. */

import { normaliseRuns, makeBlock, MARKS, normaliseTable, TABLE_LIMITS, OBJECT } from './model.js';

/** Elements that turn into blocks of their own. */
const BLOCK_TAGS = {
  p: { kind: 'paragraph' },
  div: { kind: 'paragraph' },
  h1: { kind: 'heading', level: 1 },
  h2: { kind: 'heading', level: 2 },
  h3: { kind: 'heading', level: 3 },
  h4: { kind: 'heading', level: 4 },
  h5: { kind: 'heading', level: 4 },
  h6: { kind: 'heading', level: 4 },
  blockquote: { kind: 'quote' },
  pre: { kind: 'code' },
};

/** Elements that add a mark to the text inside them. */
const MARK_TAGS = {
  b: 'bold', strong: 'bold',
  i: 'italic', em: 'italic',
  u: 'underline',
  s: 'strike', del: 'strike', strike: 'strike',
  sup: 'sup', sub: 'sub',
  code: null,        // recognised, but it is the block that carries code style.
  mark: 'highlight',
};

/** Never walked into, whatever they contain. */
const IGNORED = new Set(['script', 'style', 'noscript', 'head', 'meta', 'link', 'template',
  'iframe', 'object', 'embed', 'svg', 'canvas', 'form', 'input', 'button', 'select']);

/**
 * Converts pasted HTML into blocks.
 * @param {string} html
 * @param {Document} document the parsing document (the page's own will do)
 * @param {{lineBreaks?: boolean}} options whether a line may break inside a paragraph; without, a break is a space
 * @returns {{blocks: Object[], dropped: string[]}}
 */
export function blocksFromHtml(html, document, { lineBreaks = false } = {}) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const dropped = new Set();
  const blocks = [];

  let current = null;
  const open = (kind, options = {}) => {
    current = makeBlock(kind, options);
    if (kind !== 'list' && kind !== 'image') current.runs = [];
    blocks.push(current);
    return current;
  };
  const ensure = () => current ?? open('paragraph');

  const addRun = (text, marks) => {
    if (text === '') return;
    const block = ensure();
    const target = block.kind === 'list'
      ? block.items[block.items.length - 1].runs
      : block.runs;
    target.push({ text, ...marks });
  };

  const walk = (node, marks, listContext, inPre = false) => {
    if (node.nodeType === 3) {
      // Code keeps its lines and spaces as they were.
      if (inPre) {
        addRun(node.nodeValue.replace(/\r\n?/g, '\n'), marks);
        return;
      }
      // Collapse whitespace the way HTML does, or a pasted page arrives full
      // of the newlines and indentation of its source.
      const text = node.nodeValue.replace(/\s+/g, ' ');
      if (text.trim() === '' && text !== ' ') return;
      addRun(text, marks);
      return;
    }
    if (node.nodeType !== 1) return;

    const tag = node.nodeName.toLowerCase();

    if (IGNORED.has(tag)) {
      dropped.add(tag);
      return;
    }

    if (tag === 'br') {
      addRun(inPre || lineBreaks ? '\n' : ' ', marks);
      return;
    }

    if (tag === 'img') {
      // An image from a web page points at a URL this program will not fetch.
      dropped.add('images');
      return;
    }

    if (tag === 'table') {
      // Each cell's content is walked like a small document of its own, then becomes the cell's lines.
      const rows = [];
      [...node.rows].slice(0, TABLE_LIMITS.rows).forEach((tr, r) => {
        rows[r] ??= { cells: [] };
        let c = 0;
        const allHeads = [...tr.cells].every((td) => td.nodeName.toLowerCase() === 'th');
        if (allHeads && rows.slice(0, r).every((row) => row.header)) rows[r].header = true;
        for (const td of tr.cells) {
          while (rows[r].cells[c]) c += 1;
          const from = blocks.length;
          current = null;
          open('paragraph');
          for (const child of td.childNodes) walk(child, marks, null);
          const inner = blocks.splice(from);
          // A table inside the cell stays one, on a line of its own; the table's cleaning cleans the cell's text too.
          const lines = inner.flatMap((b) => (b.kind === 'list' ? b.items.map((item) => item.runs)
            : b.kind === 'table' ? [[{ text: OBJECT, object: { type: 'table', rows: b.rows, widths: b.widths, borders: b.borders } }]]
              : b.runs ? [b.runs] : []));
          const cell = { runs: lines.flatMap((runs, i) => (i ? [{ text: '\n' }, ...runs] : runs)) };
          const colspan = Math.max(1, Math.min(td.colSpan || 1, TABLE_LIMITS.cols));
          const rowspan = Math.max(1, Math.min(td.rowSpan || 1, 100));
          if (colspan > 1) cell.colspan = colspan;
          if (rowspan > 1) cell.rowspan = rowspan;
          for (let dr = 0; dr < rowspan; dr += 1) {
            rows[r + dr] ??= { cells: [] };
            for (let dc = 0; dc < colspan; dc += 1) rows[r + dr].cells[c + dc] = dr || dc ? { runs: [{ text: '' }] } : cell;
          }
          c += colspan;
        }
      });
      for (const row of rows) for (let i = 0; i < row.cells.length; i += 1) row.cells[i] ??= { runs: [{ text: '' }] };
      const table = makeBlock('table');
      table.rows = rows.filter(Boolean);
      table.widths = [];
      blocks.push(normaliseTable(table));
      current = null;
      return;
    }

    if (tag === 'ul' || tag === 'ol') {
      // A list inside an item adds deeper items to the same list.
      const outer = listContext?.block ?? null;
      const block = outer ?? open('list', { listType: tag === 'ol' ? 'number' : 'bullet' });
      if (!outer) block.items = [];
      const level = Math.min((listContext?.level ?? -1) + 1, 5);

      for (const child of node.children) {
        // Google Docs and older Word put a deeper list beside the items, not inside one.
        if (['ul', 'ol'].includes(child.nodeName.toLowerCase())) { walk(child, marks, { block, level }); continue; }
        if (child.nodeName.toLowerCase() !== 'li') continue;
        block.items.push({ level, runs: [] });
        walk(child, marks, { block, level });
      }

      if (outer) return;
      if (block.items.length === 0) block.items.push({ level: 0, runs: [{ text: '' }] });
      current = null;
      return;
    }

    if (tag === 'li') {
      for (const child of node.childNodes) walk(child, marks, listContext);
      return;
    }

    const asBlock = BLOCK_TAGS[tag];
    if (asBlock && listContext && current === listContext.block) {
      // A paragraph inside an item is its text, and a second one a line below it.
      const { runs } = current.items[current.items.length - 1];
      if (runs.some((run) => run.text.trim())) runs.push({ text: lineBreaks ? '\n' : ' ' });
      for (const child of node.childNodes) walk(child, marks, listContext, inPre || tag === 'pre');
      return;
    }
    if (asBlock) {
      open(asBlock.kind, asBlock);
      for (const child of node.childNodes) walk(child, marks, listContext, inPre || tag === 'pre');
      current = null;
      return;
    }

    const mark = MARK_TAGS[tag];
    const next = mark === undefined
      ? marks
      : { ...marks, ...(mark ? { [mark]: mark === 'highlight' ? '#ffee88' : true } : {}) };

    if (mark === undefined && !['span', 'a', 'font', 'small', 'big', 'label', 'time',
      'abbr', 'cite', 'q', 'kbd', 'samp', 'var', 'dfn', 'ins'].includes(tag)) {
      // An element nobody recognised: its text is kept, its identity is not.
      dropped.add(tag);
    }

    for (const child of node.childNodes) walk(child, next, listContext, inPre);
  };

  for (const child of parsed.body.childNodes) walk(child, {}, null);

  const cleaned = blocks
    .map((block) => {
      if (block.kind === 'table') return block;
      if (block.kind === 'list') {
        block.items = block.items
          .map((item) => ({ level: item.level, runs: normaliseRuns(tidyLines(item.runs)) }))
          .filter((item) => item.runs.some((run) => run.text.trim() !== ''));
        return block.items.length > 0 ? block : null;
      }
      block.runs = normaliseRuns(block.kind === 'code' ? block.runs : tidyLines(block.runs));
      return block.runs.some((run) => run.text.trim() !== '') ? block : null;
    })
    .filter(Boolean);

  return { blocks: cleaned, dropped: [...dropped].sort() };
}

/** Runs without the breaks and spaces at the end of a block, and without a space beside a break, as a page shows them. */
function tidyLines(runs) {
  if (!runs.some((run) => run.text === '\n')) return runs;
  const out = runs.map((run) => ({ ...run }));
  out.forEach((run, i) => {
    if (run.text !== '\n') return;
    if (out[i - 1] && out[i - 1].text !== '\n') out[i - 1].text = out[i - 1].text.replace(/ +$/, '');
    if (out[i + 1] && out[i + 1].text !== '\n') out[i + 1].text = out[i + 1].text.replace(/^ +/, '');
  });
  const kept = out.filter((run) => run.text !== '' || run.object);
  while (kept.length && !kept.at(-1).object && kept.at(-1).text.trim() === '') kept.pop();
  return kept;
}

/** Converts plain text into blocks, one paragraph per line. */
export function blocksFromText(text) {
  return String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const block = makeBlock('paragraph');
      block.runs = [{ text: line }];
      return block;
    });
}

/** Checks that nothing outside the model's vocabulary survived. */
export function isRepresentable(blocks) {
  const allowedRunKeys = new Set(['text', 'color', 'highlight', 'size', ...MARKS]);
  const allowedKinds = new Set(['paragraph', 'heading', 'list', 'quote', 'code', 'image']);

  for (const block of blocks) {
    if (!allowedKinds.has(block.kind)) return false;

    const runLists = block.kind === 'list'
      ? block.items.map((item) => item.runs)
      : [block.runs ?? []];

    for (const runs of runLists) {
      for (const run of runs) {
        for (const key of Object.keys(run)) {
          if (!allowedRunKeys.has(key)) return false;
        }
        if (typeof run.text !== 'string') return false;
      }
    }
  }

  return true;
}
