/** The three blocks a note has and a document does not. */

import { Renderer, runElements, styleCss } from './core/editor/render.js';
import { runsText } from './core/editor/model.js';
import { linkParts, linkPath } from './links.js';
import { EMBED_LINE } from './block-refs.js';
import { mermaidSvg } from './core/mermaid.js';
import { drawingHolder } from './core/editor/drawings.js';
import { cleanSketch } from './core/draw/sketch.js';

/** The width a drawing is shown at, at most. */
const DRAWING_WIDTH = 720;

/** A drawing kept in the note as a code block of its own: shown as the picture, pressed to change it. */
function drawingElement(block) {
  const box = document.createElement('div');
  box.className = 'block drawing-block';
  box.dataset.block = block.id;
  box.dataset.action = 'edit-drawing';
  box.setAttribute('contenteditable', 'false');
  box.title = 'A drawing: press to change it';
  let drawing;
  try { drawing = cleanSketch(JSON.parse((block.runs ?? []).map((r) => r.text).join(''))); } catch { drawing = null; }
  if (!drawing) { box.textContent = 'A drawing that cannot be read'; return box; }
  const page = document.createElement('div');
  page.className = 'drawing-page';
  Object.assign(page.style, { width: `${drawing.w}px`, height: `${drawing.h}px`, zoom: String(Math.min(1, DRAWING_WIDTH / drawing.w)) });
  for (const o of [...drawing.objects].sort((a, b) => (a.z ?? 0) - (b.z ?? 0))) {
    const holder = drawingHolder(o, { objects: drawing.objects });
    Object.assign(holder.style, { left: `${o.x}px`, top: `${o.y}px` });
    page.append(holder);
  }
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', `A drawing of ${drawing.objects.length} object(s)`);
  box.append(page);
  return box;
}

const TONE_MARK = { note: 'i', warning: '!', idea: '*' };

/** How deep notes shown inside notes go, and how many of their blocks one drawing shows in all. */
const EMBED_DEPTH = 3;
const EMBED_BLOCKS = 2000;

/** Why a note shown here is not shown. */
const NOT_SHOWN = {
  loading: 'loading',
  missing: 'no such note',
  locked: 'in a locked notebook',
  'no-part': 'not in that note',
  cycle: 'shown inside itself, so not again',
  deep: 'too deep to show here: open it',
};

/** What a click on something shown inside a note may still do: follow a link or go to the original. */
const KEPT_ACTIONS = new Set(['open-link', 'open-embed']);

export class NotesRenderer extends Renderer {
  /**
   * @param {HTMLElement} surface
   * @param {{resolveLink?: (title: string) => (string|null)}} options
   */
  constructor(surface, options = {}) {
    super(surface);
    this.resolveLink = options.resolveLink ?? (() => null);
    // A note shown inside another: its blocks, null while it loads, or why it cannot be shown.
    this.embedContent = options.embedContent ?? (() => 'missing');
    // What an embed stands for and what the note drawn stands for, to see a note shown inside itself.
    this.embedKey = options.embedKey ?? ((target) => String(target ?? '').trim().toLowerCase());
    this.currentKey = options.currentKey ?? (() => null);
    // Whether a note has a block with an id: true, false, or null when it cannot be told.
    this.hasBlock = options.hasBlock ?? (() => null);
    this.depth = 0;
    this.trail = [];
    this.budget = EMBED_BLOCKS;
  }

  /** Starts a drawing of the whole note: no note shown yet, the whole allowance of blocks to show. */
  resetEmbeds() {
    this.depth = 0;
    this.trail = [this.currentKey()].filter(Boolean);
    this.budget = EMBED_BLOCKS;
  }

  draw(...args) {
    this.resetEmbeds();
    return super.draw(...args);
  }

  blockElement(block, model, images) {
    if (block.kind === 'embed') return this.embedElement(block, model, images);
    if (block.kind === 'code' && block.language === 'grt-drawing') return drawingElement(block);
    if (block.kind === 'raw') {
      const element = super.blockElement({ ...block, kind: 'code', style: 'code' }, model, images);
      element.classList.add('raw');
      element.title = 'Markdown kept as it was written';
      return element;
    }

    const element = block.kind === 'todo' ? this.todoElement(block, model)
      : block.kind === 'callout' ? this.calloutElement(block, model)
        : super.blockElement(block, model, images);

    // A Mermaid block shows its diagram under the source, out of the text's way.
    if (block.kind === 'code' && /^mermaid\b/i.test(block.language ?? '')) {
      const diagram = document.createElement('div');
      diagram.className = 'mermaid-diagram';
      diagram.setAttribute('contenteditable', 'false');
      diagram.innerHTML = mermaidSvg((block.runs ?? []).map((r) => r.text).join(''));
      element.append(diagram);
    }

    // Links are marked here, once, on whatever the renderer produced.
    if (block.kind !== 'code') {
      markLinks(element, this);
      markComments(element);
      markBlockIds(element);
    }

    // A line that is only `![[Note#^id]]` shows what it names under it, as it would once the note is read again.
    const line = block.kind === 'paragraph' ? EMBED_LINE.exec(runsText(block.runs ?? []).trim()) : null;
    if (line) {
      const shown = this.shownElement(line[1].trim(), model, images);
      shown.classList.add('embed-preview');
      element.append(shown);
    }

    return element;
  }

  todoElement(block, model) {
    const style = model.styles[block.style] ?? model.styles.body ?? {};

    const row = document.createElement('div');
    row.className = 'block todo';
    row.dataset.block = block.id;
    row.classList.toggle('done', Boolean(block.done));
    Object.assign(row.style, styleCss(style, model));

    // The box is not a real <input>.
    const box = document.createElement('span');
    box.className = 'todo-box';
    box.dataset.action = 'toggle-todo';
    box.dataset.block = block.id;
    box.setAttribute('role', 'checkbox');
    box.setAttribute('aria-checked', String(Boolean(block.done)));
    // The attribute, not the property.
    box.setAttribute('contenteditable', 'false');
    box.textContent = block.done ? '✓' : '';

    const text = document.createElement('span');
    text.className = 'todo-text';
    text.dataset.blockText = block.id;
    text.append(...runElements(block.runs));

    row.append(box, text);
    return row;
  }

  calloutElement(block, model) {
    const style = model.styles[block.style] ?? model.styles.body ?? {};

    const box = document.createElement('aside');
    box.className = `block callout tone-${block.tone ?? 'note'}`;
    box.dataset.block = block.id;
    Object.assign(box.style, styleCss(style, model));

    const mark = document.createElement('span');
    mark.className = 'callout-mark';
    mark.setAttribute('contenteditable', 'false');
    mark.textContent = TONE_MARK[block.tone] ?? TONE_MARK.note;

    const text = document.createElement('div');
    text.className = 'callout-text';
    text.dataset.blockText = block.id;
    text.append(...runElements(block.runs));

    box.append(mark);
    // Obsidian's callouts have a type and a title, shown above the text.
    if (block.calloutType || block.title) {
      const heading = document.createElement('div');
      heading.className = 'callout-title';
      heading.setAttribute('contenteditable', 'false');
      const type = String(block.calloutType ?? block.tone ?? 'note');
      heading.textContent = block.title || type.charAt(0).toUpperCase() + type.slice(1);
      const body = document.createElement('div');
      body.className = 'callout-body';
      body.append(heading, text);
      box.append(body);
    } else {
      box.append(text);
    }
    return box;
  }

  /** A reference to another document in the suite, or a note of the archive shown here. */
  embedElement(block, model, images) {
    const box = document.createElement('div');
    box.className = 'block embed';
    box.dataset.block = block.id;
    box.setAttribute('contenteditable', 'false');

    if (block.wiki && block.target) {
      box.classList.add('transclusion');
      box.append(this.shownElement(block.target, model, images));
      return box;
    }

    const label = document.createElement('span');
    label.className = 'embed-target';
    label.textContent = block.target || 'Nothing linked yet';

    const open = document.createElement('button');
    open.className = 'embed-open';
    open.dataset.action = 'open-embed';
    open.dataset.block = block.id;
    open.textContent = 'Open';

    box.append(label, open);
    return box;
  }

  /**
   * A note, or a heading or block of it, shown here read only under a head that goes to the original; or why it is not shown.
   * A note already being drawn is not drawn again inside itself, and nothing goes deeper than a few notes.
   */
  shownElement(target, model, images) {
    const key = this.embedKey(target);
    const content = this.depth >= EMBED_DEPTH ? 'deep'
      : key && this.trail.includes(key) ? 'cycle'
        : this.embedContent(target);

    const holder = document.createElement('div');
    holder.className = 'embed-shown';
    holder.setAttribute('contenteditable', 'false');
    const head = document.createElement('div');
    head.className = 'embed-head';
    head.dataset.target = target;
    holder.append(head);

    if (!Array.isArray(content)) {
      const reason = content === null ? 'loading' : NOT_SHOWN[content] ? content : 'missing';
      holder.classList.add(reason === 'loading' ? 'loading' : 'broken');
      head.textContent = `${target} (${NOT_SHOWN[reason]})`;
      // A note that is there is still reached from here.
      if (reason !== 'missing') {
        head.dataset.action = 'open-embed';
        head.title = 'Go to the note';
      }
      return holder;
    }

    head.textContent = target;
    head.dataset.action = 'open-embed';
    head.title = 'Go to the original';
    this.depth += 1;
    this.trail.push(key ?? `${target}`);
    try {
      for (const inner of content.slice(0, 400)) {
        if (this.budget <= 0) {
          const more = document.createElement('p');
          more.className = 'embed-more';
          more.textContent = 'More is not shown here: open the original to read it.';
          holder.append(more);
          break;
        }
        this.budget -= 1;
        holder.append(readOnly(this.blockElement(inner, model, images)));
      }
    } finally {
      this.depth -= 1;
      this.trail.pop();
    }
    return holder;
  }
}

/** A block drawn inside another note, cut off from the editor: no caret, no ticking, only links and the way back. */
function readOnly(element) {
  for (const node of [element, ...element.querySelectorAll('*')]) {
    for (const name of ['data-block', 'data-block-container', 'data-block-text', 'data-item']) node.removeAttribute(name);
    if (node.dataset.action && !KEPT_ACTIONS.has(node.dataset.action)) delete node.dataset.action;
    if (node.dataset.math !== undefined) delete node.dataset.math;
  }
  return element;
}

/** Wraps every `[[title]]` in the tree in a span; a link to a heading or a block says which, and is marked when the block is gone. */
function markLinks(root, { resolveLink, hasBlock }) {
  const walker = document.createTreeWalker(root, 4 /** NodeFilter.SHOW_TEXT. */);
  const targets = [];
  while (walker.nextNode()) {
    if (walker.currentNode.nodeValue.includes('[[')) targets.push(walker.currentNode);
  }

  for (const node of targets) {
    const pieces = String(node.nodeValue).split(/(\[\[[^\]\n]+\]\])/g);
    if (pieces.length === 1) continue;

    const fragment = document.createDocumentFragment();
    for (const piece of pieces) {
      const match = /^\[\[([^\]\n]+)\]\]$/.exec(piece);
      if (!match) {
        if (piece) fragment.append(document.createTextNode(piece));
        continue;
      }

      const { title, section, blockId } = linkParts(match[1]);
      // `[[#^id]]` and `[[#Heading]]` reach the note they are in.
      const here = !title && Boolean(section || blockId);
      const target = here || resolveLink(title);
      const gone = Boolean(target && blockId && hasBlock(title, blockId) === false);
      const link = document.createElement('span');
      link.className = !target ? 'note-link unresolved' : gone ? 'note-link broken' : 'note-link';
      link.dataset.action = 'open-link';
      link.dataset.title = title;
      link.dataset.name = linkPath(match[1]);
      if (blockId) link.dataset.blockRef = blockId;
      if (section) link.dataset.section = section;
      link.textContent = piece;
      const name = title || 'This note';
      link.title = !target ? `${title}: no note with this title yet`
        : gone ? `${name} has no block ^${blockId}`
          : blockId ? `${name}, block ^${blockId}` : section ? `${name}, ${section}` : title;
      fragment.append(link);
    }

    node.replaceWith(fragment);
  }
}

/** The text holders of a block, each ending in its own place: list items, a to-do's or a callout's text, or the block. */
function lineHolders(root) {
  if (root.matches?.('ul, ol')) return [...root.querySelectorAll('li')];
  const inner = root.querySelector?.('.todo-text, .callout-text');
  return [inner ?? root];
}

/** The `^id` that ends a block, drawn faintly: it is in the file for links to reach the block, not part of the reading. */
function markBlockIds(root) {
  for (const holder of lineHolders(root)) {
    const walker = document.createTreeWalker(holder, 4 /** NodeFilter.SHOW_TEXT. */, {
      acceptNode: (node) => (node.parentElement?.closest('[contenteditable="false"]') ? 3 : 1),
    });
    let last = null;
    while (walker.nextNode()) if (walker.currentNode.nodeValue !== '') last = walker.currentNode;
    if (!last) continue;
    const found = /(^|[ \t])(\^[A-Za-z0-9-]{1,64})[ \t]*$/.exec(last.nodeValue);
    if (!found) continue;
    const at = found.index + found[1].length;
    const mark = document.createElement('span');
    mark.className = 'block-id';
    mark.textContent = last.nodeValue.slice(at);
    const before = last.nodeValue.slice(0, at);
    last.replaceWith(...(before ? [document.createTextNode(before)] : []), mark);
  }
}

/** Obsidian's comments, `%%…%%`, shown faintly: they are in the file but not in the reading. */
function markComments(root) {
  const walker = document.createTreeWalker(root, 4 /** NodeFilter.SHOW_TEXT. */);
  const targets = [];
  while (walker.nextNode()) {
    if (walker.currentNode.nodeValue.includes('%%')) targets.push(walker.currentNode);
  }
  for (const node of targets) {
    const pieces = String(node.nodeValue).split(/(%%[^%]*%%)/g);
    if (pieces.length === 1) continue;
    const fragment = document.createDocumentFragment();
    for (const piece of pieces) {
      if (/^%%[^%]*%%$/.test(piece)) {
        const span = document.createElement('span');
        span.className = 'note-comment';
        span.textContent = piece;
        fragment.append(span);
      } else if (piece) {
        fragment.append(document.createTextNode(piece));
      }
    }
    node.replaceWith(fragment);
  }
}
