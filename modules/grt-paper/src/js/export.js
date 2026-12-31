/** PDF, Markdown, HTML and plain text. */

import { contentShown } from './core/editor/content-controls.js';
import { writeMarkdown } from './core/formats/markdown-write.js';
import { runsText, pageDimensions, slotFor, nestedTableText, withoutDeletions } from './core/editor/model.js';
import { documentFields, referenceText, runListsOf } from './core/editor/fields.js';
import { mathmlWithTex } from './core/formats/math-ml.js';
import { texToMathml } from './core/math.js';
import { fieldText } from './core/editor/doc-fields.js';

const escapeHtml = (value) => String(value ?? '')
  .replace(/[<>&"']/g, (c) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;',
  }[c]));

const MM_TO_PT = 72 / 25.4;

/**
 * The document with each object of the text turned into what it reads as, so no object character reaches a web page or a text file.
 * @param {(object: Object, fields: Object, visit: Function) => ?{text: string, html?: string}} [show] what an object reads as where it is not the plain text
 */
export function readable(model, show = null) {
  const context = documentFields(model).context;
  const { blocks } = withoutDeletions({ blocks: structuredClone(model.blocks) });
  const fields = show ? { ...documentFields(Object.assign(Object.create(Object.getPrototypeOf(model)), model, { blocks })), context } : null;
  const visit = (runs) => {
    for (const run of runs) {
      if (!run.object) continue;
      // A table inside a cell stays a table, its own cells made readable in turn.
      if (run.object.type === 'table') { for (const row of run.object.rows) for (const cell of row.cells) visit(cell.runs); continue; }
      const own = show?.(run.object, fields, visit);
      if (own) { Object.assign(run, own); delete run.object; continue; }
      run.text = run.object.type === 'field' ? fieldText(run.object, context) ?? '' : run.object.type === 'ruby' ? run.object.base : run.object.type === 'content' ? contentShown(run.object) : '';
      delete run.object;
    }
  };
  for (const block of blocks) for (const { runs } of runListsOf(block)) visit(runs);
  return Object.assign(Object.create(Object.getPrototypeOf(model)), model, { blocks });
}

// Markdown

/** What each field and control of the document shows, for writers that keep the other objects. */
export function shownBy(model) {
  const context = documentFields(model).context;
  return (object) => (object?.type === 'field' ? fieldText(object, context) ?? ''
    : object?.type === 'content' ? contentShown(object) : object?.type === 'ruby' ? object.base : null);
}

/**
 * The document as GitHub's Markdown, and what Markdown cannot hold.
 * @param {PaperModel} model
 * @param {Map<string, Uint8Array>} [images] the pictures' bytes by resource
 * @returns {{text: string, lost: string[]}}
 */
export function toMarkdown(model, images = new Map()) {
  const { text, losses } = writeMarkdown(model.toJSON(), images, { shown: shownBy(model) });
  return { text, lost: losses.lines() };
}

// HTML

/** A self-contained page, images inlined. */
export function toHtml(source, images = new Map()) {
  const notes = [];
  const model = readable(source, (object, fields, visit) => {
    switch (object.type) {
      case 'note': {
        const label = String(fields.notes.get(object)?.label ?? notes.length + 1);
        const note = { label, runs: object.runs ?? [] };
        notes.push(note);
        visit(note.runs);
        const n = notes.indexOf(note) + 1;
        return { text: label, html: `<a href="#note${n}" id="note${n}-ref">${escapeHtml(label)}</a>`, sup: true };
      }
      case 'ref': return { text: referenceText(object, fields) };
      case 'seq': return { text: String(fields.seqs.get(object.id)?.number ?? '') };
      case 'cite': return { text: `[${object.key}]` };
      case 'merge': return { text: `«${object.name}»` };
      case 'math': {
        const mathml = object.mathml ?? (object.tex ? texToMathml(object.tex, !!object.display) : null);
        return { text: object.tex ?? '', html: mathml ? mathmlWithTex({ ...object, mathml }) : escapeHtml(object.tex ?? '') };
      }
      default: return null;
    }
  });
  const body = [
    ...model.blocks.map((block) => blockHtml(block, model, images)),
    ...(notes.length ? [`<section class="notes">\n${notes.map((note, i) => `<p id="note${i + 1}"><a href="#note${i + 1}-ref">${escapeHtml(note.label)}</a> ${runsHtml(note.runs)}</p>`).join('\n')}\n</section>`] : []),
  ].join('\n');
  const box = model.pageBox();

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Document</title>
<style>
body{margin:0;background:#f4f4f5;font-family:Georgia,"Times New Roman",serif;color:#1a1a1a}
main{max-width:${Math.round(box.contentWidth)}mm;margin:24px auto;padding:${box.height > box.width ? '24mm' : '18mm'};
  background:#fff;box-shadow:0 1px 8px rgba(0,0,0,.15)}
h1,h2,h3,h4{font-family:system-ui,sans-serif}
blockquote{margin:0 0 1em 20px;font-style:italic}
pre{white-space:pre-wrap;font-family:ui-monospace,monospace;font-size:.9em}
figure{margin:1em 0;text-align:center}
figure img{max-width:100%}
figcaption{font-size:.85em;color:#555;margin-top:.4em}
table{border-collapse:collapse;width:100%;table-layout:fixed;margin:.5em 0}
td,th{padding:2px 6px;vertical-align:top;text-align:left}
.notes{border-top:1px solid #bbb;margin-top:2em;font-size:.9em}
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

function blockHtml(block, model, images) {
  const align = block.align && block.align !== 'left'
    ? ` style="text-align:${block.align}"` : '';

  if (block.kind === 'image') {
    const source = images.get(block.resource);
    const picture = source
      ? `<img src="${source}" alt="${escapeHtml(block.alt ?? '')}" style="width:${block.w}px">`
      : '<div style="border:2px dashed #bbb;height:120px"></div>';
    const caption = runsText(block.caption) !== ''
      ? `<figcaption>${runsHtml(block.caption)}</figcaption>` : '';
    return `<figure>${picture}${caption}</figure>`;
  }

  if (block.kind === 'list') {
    const tag = block.listType === 'number' ? 'ol' : 'ul';
    const items = block.items
      .map((item) => `<li style="margin-left:${item.level * 24}px">${runsHtml(item.runs)}</li>`)
      .join('');
    return `<${tag}>${items}</${tag}>`;
  }

  if (block.kind === 'heading') {
    const level = Math.min(block.level ?? 1, 6);
    return `<h${level}${align}>${runsHtml(block.runs)}</h${level}>`;
  }
  if (block.kind === 'table') return tableHtml(block);
  if (block.kind === 'quote') return `<blockquote${align}>${runsHtml(block.runs)}</blockquote>`;
  if (block.kind === 'code') return `<pre>${escapeHtml(runsText(block.runs))}</pre>`;

  return `<p${align}>${runsHtml(block.runs)}</p>`;
}

/** A table with its columns in proportion, merged cells spanned, lines as the table has them, and the tables inside its cells. */
function tableHtml(table) {
  const total = table.widths.reduce((a, b) => a + b, 0) || 1;
  const line = '1px solid #000';
  const cols = table.widths.map((w) => `<col style="width:${((w / total) * 100).toFixed(2)}%">`).join('');
  const rows = table.rows.map((row, r) => `<tr>${row.cells.map((cell) => {
    if (cell.covered) return '';
    const tag = row.header ? 'th' : 'td';
    const style = [
      table.borders === 'all' || (table.borders === 'rows' && r > 0) ? `border${table.borders === 'rows' ? '-top' : ''}:${line}` : '',
      cell.bg ? `background:${escapeHtml(cell.bg)}` : '',
      cell.align ? `text-align:${escapeHtml(cell.align)}` : '',
      cell.valign ? `vertical-align:${escapeHtml(cell.valign)}` : '',
    ].filter(Boolean).join(';');
    const spans = `${cell.colspan > 1 ? ` colspan="${cell.colspan}"` : ''}${cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : ''}`;
    return `<${tag}${spans}${style ? ` style="${style}"` : ''}>${runsHtml(cell.runs)}</${tag}>`;
  }).join('')}</tr>`).join('');
  return `<table${table.borders === 'outer' ? ` style="border:${line}"` : ''}><colgroup>${cols}</colgroup>${rows}</table>`;
}

function runsHtml(runs) {
  return (runs ?? []).map((run) => {
    if (run.object?.type === 'table') return tableHtml(run.object);
    // A line break inside a paragraph stays one.
    let html = run.html ?? escapeHtml(run.text).replace(/\n/g, '<br>');
    if (run.bold) html = `<strong>${html}</strong>`;
    if (run.italic) html = `<em>${html}</em>`;
    if (run.underline) html = `<u>${html}</u>`;
    if (run.strike) html = `<s>${html}</s>`;
    if (run.sup) html = `<sup>${html}</sup>`;
    if (run.sub) html = `<sub>${html}</sub>`;
    if (/^(https?:|mailto:|#)/i.test(run.link ?? '')) html = `<a href="${escapeHtml(run.link)}">${html}</a>`;
    if (run.color || run.highlight || run.size) {
      const styles = [
        run.size ? `font-size:${Number(run.size)}pt` : '',
        run.color ? `color:${escapeHtml(run.color)}` : '',
        run.highlight ? `background:${escapeHtml(run.highlight)}` : '',
      ].filter(Boolean).join(';');
      html = `<span style="${styles}">${html}</span>`;
    }
    return html;
  }).join('');
}

// Plain text

export function toPlainText(source) {
  return readable(source).blocks.map((block) => {
    if (block.kind === 'list') {
      return block.items
        .map((item, i) => `${'  '.repeat(item.level)}`
          + `${block.listType === 'number' ? `${i + 1}. ` : '- '}${runsText(item.runs)}`)
        .join('\n');
    }
    if (block.kind === 'image') return '';
    // A table a line a row, its cells apart by tabs, a table inside a cell as its text.
    if (block.kind === 'table') {
      const cell = (runs) => runs.map((run) => (run.object?.type === 'table' ? nestedTableText(run.object).replace(/\n/g, ' ') : run.text)).join('').replace(/[\t\n]/g, ' ');
      return block.rows.map((row) => row.cells.filter((c) => !c.covered).map((c) => cell(c.runs)).join('\t')).join('\n');
    }
    return runsText(block.runs);
  }).filter((line) => line !== '').join('\n\n') + '\n';
}

// PDF

/**
 * The document as pages of primitives for the shared print engine.
 * @param {PaperModel} model
 * @param {Map<string, Uint8Array>} [imageBytes] resource path to the file's
 * @returns {{width: number, height: number, primitives: Object[]}[]}
 */
export function toPrintPages(model, imageBytes = new Map()) {
  const size = pageDimensions(model.page);
  const portrait = model.page.orientation !== 'landscape';
  const width = (portrait ? size.w : size.h) * MM_TO_PT;
  const height = (portrait ? size.h : size.w) * MM_TO_PT;

  const margins = model.page.margins;
  const left = margins.left * MM_TO_PT;
  const top = margins.top * MM_TO_PT;
  const contentWidth = width - (margins.left + margins.right) * MM_TO_PT;
  const contentHeight = height - (margins.top + margins.bottom) * MM_TO_PT;

  const pages = [];
  let primitives = [];
  let y = top;
  // A title page shows the first page's header and footer; its text going on past it goes on a plain page.
  let title = Boolean(model.blocks[0]?.titlePage);

  const newPage = () => {
    pages.push({ width, height, primitives, title });
    primitives = [];
    y = top;
    title = false;
  };

  for (const block of model.blocks) {
    const style = model.styles[block.style] ?? model.styles.body ?? {};
    const size_ = style.size ?? 11;
    const leading = size_ * (style.lineHeight ?? 1.5);
    const indent = (style.indent ?? 0) + (block.kind === 'list' ? 12 : 0);

    if (block.breakBefore === true && primitives.length > 0) { newPage(); title = Boolean(block.titlePage); }
    y += style.spaceBefore ?? 0;

    const paragraphs = block.kind === 'list'
      ? block.items.map((item, i) => ({
        prefix: block.listType === 'number' ? `${i + 1}. ` : '• ',
        indent: indent + item.level * 14,
        runs: item.runs,
      }))
      : [{ prefix: '', indent, runs: block.runs ?? [] }];

    for (const paragraph of paragraphs) {
      const usable = contentWidth - paragraph.indent;
      const lines = wrapText(
        paragraph.prefix + runsText(paragraph.runs), usable, size_,
      );

      for (const line of lines) {
        if (y + leading > top + contentHeight) newPage();
        primitives.push({
          type: 'text',
          x: left + paragraph.indent + (block.align === 'center' ? (usable) / 2 : 0),
          y,
          text: line,
          size: size_,
          align: block.align === 'center' ? 'center' : 'left',
          fill: style.color ?? '#111111',
        });
        y += leading;
      }
    }

    if (block.kind === 'image') {
      // Pixels to points, then fitted to the text column.
      const naturalWidth = block.w * 0.75;
      const naturalHeight = block.h * 0.75;
      const fit = Math.min(1, contentWidth / naturalWidth, contentHeight / naturalHeight);
      const boxWidth = naturalWidth * fit;
      const boxHeight = naturalHeight * fit;

      // An image that does not fit in what is left drops to the next page
      // whole.
      if (y + boxHeight > top + contentHeight) newPage();

      const bytes = imageBytes.get(block.resource);
      primitives.push(bytes
        ? {
          type: 'image', bytes,
          x: left + (contentWidth - boxWidth) / 2, y, w: boxWidth, h: boxHeight,
        }
        : {
          type: 'rect',
          x: left + (contentWidth - boxWidth) / 2, y, w: boxWidth, h: boxHeight,
          stroke: '#cccccc', strokeWidth: 1,
        });
      y += boxHeight;

      const caption = runsText(block.caption ?? []);
      if (caption) {
        y += 4;
        for (const line of wrapText(caption, contentWidth, size_ * 0.85)) {
          primitives.push({
            type: 'text', x: left + contentWidth / 2, y, text: line,
            size: size_ * 0.85, align: 'center', fill: '#555555',
          });
          y += size_ * 1.1;
        }
      }
    }

    y += style.spaceAfter ?? 0;
  }

  pages.push({ width, height, primitives, title });
  addRunning(pages, model, left, contentWidth);
  return pages;
}

/** Headers and footers, drawn in the margins once the number of pages is known. */
function addRunning(pages, model, left, contentWidth) {
  const running = model.page.running;
  const margins = model.page.margins;
  const size = (model.styles.body?.size ?? 11) * 0.85;
  pages.forEach((page, index) => {
    for (const part of ['header', 'footer']) {
      const slot = slotFor(running, part, index + 1, pages.length, index + 1, page.title);
      if (!slot) continue;
      const x = slot.align === 'center' ? left + contentWidth / 2
        : slot.align === 'right' ? left + contentWidth : left;
      const y = part === 'header'
        ? margins.top * 0.4 * MM_TO_PT
        : page.height - margins.bottom * 0.4 * MM_TO_PT - size;
      page.primitives.push({ type: 'text', x, y, text: slot.text, size, align: slot.align, fill: '#333333' });
    }
  });
}

/** Wraps a line by character count. */
export function wrapText(text, width, size) {
  if (!text) return [''];
  const perLine = Math.max(Math.floor(width / (size * 0.5)), 8);
  const lines = [];

  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      if (line && (`${line} ${word}`).length > perLine) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    lines.push(line);
  }

  return lines;
}

/** Headings, for the table of contents asks for. */
export function outline(model) {
  return model.blocks
    .filter((block) => block.kind === 'heading')
    .map((block) => ({
      id: block.id,
      level: block.level ?? 1,
      text: runsText(block.runs),
    }));
}
