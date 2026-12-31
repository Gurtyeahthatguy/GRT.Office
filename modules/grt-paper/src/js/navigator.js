/** View › Navigator: everything in the document by kind, as Writer's Navigator lists it, each one a click away. */

import { runListsOf } from './core/editor/fields.js';
import { runsText, OBJECT } from './core/editor/model.js';
import { FIELD_LABELS } from './core/editor/doc-fields.js';
import { CONTROL_TYPES } from './core/draw/controls.js';

const CATEGORIES = [
  ['headings', 'Headings'], ['tables', 'Tables'], ['frames', 'Frames'], ['images', 'Images'], ['objects', 'OLE Objects'], ['bookmarks', 'Bookmarks'],
  ['sections', 'Sections'], ['links', 'Hyperlinks'], ['references', 'References'], ['indexes', 'Indexes'], ['comments', 'Comments'],
  ['drawings', 'Drawing Objects'], ['controls', 'Form Controls'], ['fields', 'Fields'], ['footnotes', 'Footnotes'], ['endnotes', 'Endnotes'],
];

const plain = (runs) => runsText(runs ?? []).replaceAll(OBJECT, '').trim();
const short = (text, n = 60) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/**
 * The document's parts by kind, each with where it is: a block and an offset in it, or a drawing.
 * @returns {{key: string, label: string, items: {label: string, block?: string, item?: ?number, offset?: number, drawing?: string, level?: number}[]}[]}
 */
export function navigatorItems(model) {
  const lists = Object.fromEntries(CATEGORIES.map(([key]) => [key, []]));
  const counts = { table: 0, image: 0, chart: 0, section: 0, formula: 0 };
  for (const block of model.blocks ?? []) {
    const at = { block: block.id, item: null, offset: 0 };
    if (block.kind === 'heading') lists.headings.push({ ...at, label: short(plain(block.runs)) || '(untitled)', level: block.level ?? 1 });
    else if (block.kind === 'table') lists.tables.push({ ...at, item: 0, label: block.name || `Table${++counts.table}` });
    else if (block.kind === 'image') lists.images.push({ ...at, label: block.name || block.title || `Image${++counts.image}` });
    else if (block.kind === 'chart') lists.objects.push({ ...at, label: block.title || `Chart${++counts.chart}` });
    else if (block.kind === 'section') lists.sections.push({ ...at, label: `Section${++counts.section}${block.columns > 1 ? `, ${block.columns} columns` : ''}` });
    else if (block.kind === 'toc' || block.kind === 'index') lists.indexes.push({ ...at, label: block.title || (block.kind === 'toc' ? 'Table of Contents' : 'Alphabetical Index') });
    for (const { runs, itemIndex, caption } of runListsOf(block)) {
      if (caption) continue;
      let offset = 0;
      let link = null;
      for (const run of runs ?? []) {
        const here = { block: block.id, item: itemIndex, offset };
        if (run.link && run.link !== link) lists.links.push({ ...here, label: short(run.text.replaceAll(OBJECT, '').trim() || run.link) });
        link = run.link ?? null;
        const o = run.object;
        if (o) {
          if (o.type === 'bookmark') lists.bookmarks.push({ ...here, label: o.name });
          else if (o.type === 'ref') lists.references.push({ ...here, label: o.target.replace(/^heading:/, 'Heading ') });
          else if (o.type === 'note') lists[o.kind === 'end' ? 'endnotes' : 'footnotes'].push({ ...here, label: short(plain(o.runs)) || '(empty)' });
          else if (o.type === 'comment') lists.comments.push({ ...here, label: short(String(o.text ?? '').trim()) || '(empty)' });
          else if (o.type === 'field') lists.fields.push({ ...here, label: FIELD_LABELS[o.field] ?? o.field });
          else if (o.type === 'merge') lists.fields.push({ ...here, label: `Mail merge: ${o.name}` });
          else if (o.type === 'cite') lists.fields.push({ ...here, label: `Citation: ${o.key}` });
          else if (o.type === 'content') lists.fields.push({ ...here, label: `Content control: ${o.alias || o.kind}` });
          else if (o.type === 'math') lists.objects.push({ ...here, label: `Formula${++counts.formula}` });
        }
        offset += run.text.length;
      }
    }
  }
  for (const d of model.drawings ?? []) {
    const label = d.name || d.title || '';
    if (d.kind === 'control') lists.controls.push({ drawing: d.id, label: `${d.control?.name || 'Control'} (${CONTROL_TYPES[d.control?.type] ?? 'Control'})` });
    else if (d.frame) lists.frames.push({ drawing: d.id, label: label || 'Frame' });
    else if (d.kind === 'image') lists.images.push({ drawing: d.id, label: label || 'Image' });
    else lists.drawings.push({ drawing: d.id, label: label || (d.kind === 'shape' ? d.shape ?? 'Shape' : d.kind) });
  }
  return CATEGORIES.map(([key, label]) => ({ key, label, items: lists[key] })).filter((c) => c.items.length);
}

/** The kinds left open, kept while the deck is drawn again. */
const open = new Set(['headings']);

/** A click on a kind's title folds or opens it, and the deck remembers. */
export function navigatorToggle(event) {
  const group = event.target.closest?.('summary')?.parentElement?.dataset.navGroup;
  if (!group) return;
  if (open.has(group)) open.delete(group); else open.add(group);
}

/** Where a button of a deck points: a place in the text or a drawing. */
export function targetOf(button) {
  if (!button) return null;
  if (button.dataset.navDrawing) return { drawing: button.dataset.navDrawing };
  return { block: button.dataset.navBlock, item: button.dataset.navItem === '' ? null : Number(button.dataset.navItem), offset: Number(button.dataset.navOffset) || 0 };
}

/** The data attributes that point a button at a part. */
export const targetAttrs = (x, esc) => (x.drawing ? `data-nav-drawing="${esc(x.drawing)}"` : `data-nav-block="${esc(x.block)}" data-nav-item="${x.item ?? ''}" data-nav-offset="${x.offset ?? 0}"`);

/** The Navigator's deck: the kinds as a tree, headings open, each part a button that goes to it. */
export function navigatorHtml(model, esc) {
  const groups = navigatorItems(model);
  if (!groups.length) return '<p class="empty">Headings, tables, pictures and the rest appear here as you write them.</p>';
  const button = (x) => `<li><button type="button" ${targetAttrs(x, esc)}${x.level ? ` style="padding-left:${8 + (x.level - 1) * 12}px"` : ''}>${esc(x.label)}</button></li>`;
  return groups.map((g) => `<details class="nav-group" data-nav-group="${g.key}"${open.has(g.key) ? ' open' : ''}><summary>${esc(g.label)} <span class="nav-count">${g.items.length}</span></summary><ul class="deck-list">${g.items.map(button).join('')}</ul></details>`).join('');
}
