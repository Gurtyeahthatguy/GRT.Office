/** Where the cursor is, in the model's own terms. */

import { itemsOf, itemIndices, isSolid } from './model.js';

/**
 * A position: a block, optionally one item of a list, and a character offset.
 */
export function point(blockId, offset = 0, itemIndex = null) {
  return { blockId, offset, itemIndex };
}

export function collapsed(at) {
  return { anchor: { ...at }, focus: { ...at } };
}

export function isCollapsed(selection) {
  return samePoint(selection?.anchor, selection?.focus);
}

export function samePoint(a, b) {
  return !!a && !!b
    && a.blockId === b.blockId
    && (a.itemIndex ?? null) === (b.itemIndex ?? null)
    && a.offset === b.offset;
}

/**
 * The selection in document order, whichever way it was made.
 * @param {Object} selection
 * @param {DocumentModel} model
 * @returns {{start: Object, end: Object}}
 */
export function normalise(selection, model) {
  const { anchor, focus } = selection;
  return isBefore(focus, anchor, model)
    ? { start: { ...focus }, end: { ...anchor } }
    : { start: { ...anchor }, end: { ...focus } };
}

export function isBefore(a, b, model) {
  const ai = model.indexOf(a.blockId);
  const bi = model.indexOf(b.blockId);
  if (ai !== bi) return ai < bi;

  const aItem = a.itemIndex ?? 0;
  const bItem = b.itemIndex ?? 0;
  if (aItem !== bItem) return aItem < bItem;

  return a.offset < b.offset;
}

/**
 * Every text container the selection touches, in order.
 * @returns {{blockId: string, itemIndex: ?number, from: number, to: number,
 */
export function containersInRange(selection, model) {
  const { start, end } = normalise(selection, model);
  const out = [];

  const startIndex = model.indexOf(start.blockId);
  const endIndex = model.indexOf(end.blockId);
  if (startIndex === -1 || endIndex === -1) return out;

  for (let i = startIndex; i <= endIndex; i += 1) {
    const block = model.blocks[i];
    const items = itemIndices(block);

    for (const itemIndex of items) {
      const isFirst = i === startIndex && (itemIndex ?? 0) === (start.itemIndex ?? 0);
      const isLast = i === endIndex && (itemIndex ?? 0) === (end.itemIndex ?? 0);

      // Items of a list block before the start, or after the end, are outside
      // the range even though their block is inside it.
      if (i === startIndex && itemIndex !== null && itemIndex < (start.itemIndex ?? 0)) continue;
      if (i === endIndex && itemIndex !== null && itemIndex > (end.itemIndex ?? 0)) continue;

      const length = lengthOf(model, block, itemIndex);
      const from = isFirst ? Math.min(start.offset, length) : 0;
      const to = isLast ? Math.min(end.offset, length) : length;

      out.push({
        blockId: block.id,
        itemIndex,
        from,
        to,
        whole: from === 0 && to === length,
      });
    }
  }

  return out;
}

export function lengthOf(model, block, itemIndex = null) {
  if (!block) return 0;
  if (isSolid(block)) return 0;
  const items = itemsOf(block);
  const runs = items
    ? items[itemIndex ?? itemIndices(block)[0] ?? 0]?.runs ?? []
    : block.runs ?? [];
  return runs.reduce((total, run) => total + run.text.length, 0);
}

/** The offset one character on or back, so the two halves of an emoji go together. */
export function besideOffset(text, offset, direction) {
  const pair = direction < 0 ? text.codePointAt(offset - 2) : text.codePointAt(offset);
  return offset + direction * (pair > 0xffff ? 2 : 1);
}

/**
 * Clamps a point to something that exists, after the document has changed.
 */
export function clamp(at, model) {
  const block = model.block(at?.blockId) ?? model.blocks[0];
  if (!block) return null;

  const indices = itemIndices(block);
  const wanted = at?.itemIndex ?? indices[0];
  // A cell covered by a merged one sends the cursor to the nearest one before it that can hold it.
  const itemIndex = indices[0] === null ? null
    : indices.includes(wanted) ? wanted : [...indices].reverse().find((i) => i < wanted) ?? indices[0];

  return {
    blockId: block.id,
    itemIndex,
    offset: Math.max(0, Math.min(at?.offset ?? 0, lengthOf(model, block, itemIndex))),
  };
}

export function clampSelection(selection, model) {
  if (!selection) return collapsed(point(model.blocks[0].id, 0));
  return {
    anchor: clamp(selection.anchor, model),
    focus: clamp(selection.focus, model),
  };
}

/**
 * The position one step forward, crossing into the next container if needed.
 */
export function forward(at, model) {
  const block = model.block(at.blockId);
  if (!block) return at;

  const length = lengthOf(model, block, at.itemIndex);
  if (at.offset < length) return { ...at, offset: at.offset + 1 };

  return startOfNext(at, model) ?? at;
}

/**
 * The position one step back, crossing into the previous container if needed.
 */
export function backward(at, model) {
  if (at.offset > 0) return { ...at, offset: at.offset - 1 };
  return endOfPrevious(at, model) ?? at;
}

export function startOfNext(at, model) {
  const block = model.block(at.blockId);
  if (!block) return null;

  const indices = itemIndices(block);
  const after = indices.find((i) => i !== null && i > (at.itemIndex ?? -1));
  if (after !== undefined) return point(block.id, 0, after);

  const next = model.blocks[model.indexOf(at.blockId) + 1];
  if (!next) return null;
  return point(next.id, 0, itemIndices(next)[0]);
}

export function endOfPrevious(at, model) {
  const block = model.block(at.blockId);
  if (!block) return null;

  const before = [...itemIndices(block)].reverse().find((i) => i !== null && i < (at.itemIndex ?? 0));
  if (before !== undefined) return point(block.id, lengthOf(model, block, before), before);

  const previous = model.blocks[model.indexOf(at.blockId) - 1];
  if (!previous) return null;

  const itemIndex = itemIndices(previous).at(-1);
  return point(previous.id, lengthOf(model, previous, itemIndex), itemIndex);
}

// Translating to and from the browser

/**
 * Reads the browser's selection into the model's terms.
 * @returns {?Object} model selection, or null when the selection is elsewhere
 */
export function fromDom(root, domSelection) {
  if (!domSelection || domSelection.rangeCount === 0) return null;

  const anchor = pointFromDom(root, domSelection.anchorNode, domSelection.anchorOffset);
  const focus = pointFromDom(root, domSelection.focusNode, domSelection.focusOffset);
  if (!anchor || !focus) return null;

  return { anchor, focus };
}

function pointFromDom(root, node, offset) {
  if (!node || !root.contains(node)) return null;

  const host = (node.nodeType === 3 ? node.parentElement : node)?.closest?.('[data-block]');
  if (!host) return null;

  const itemAttribute = host.dataset.item;
  let count = 0;

  const walker = textWalker(host);
  let current = walker.nextNode();
  while (current) {
    if (current === node) {
      count += Math.min(offset, current.nodeValue.length);
      return point(host.dataset.block, count,
        itemAttribute === undefined ? null : Number(itemAttribute));
    }
    count += current.nodeValue.length;
    current = walker.nextNode();
  }

  // The place was an element rather than a text node, as selecting a whole paragraph gives: the text before that place counts.
  if (node.nodeType !== 3) {
    const before = node.ownerDocument.createRange();
    before.setStart(host, 0);
    try { before.setEnd(node, Math.min(offset, node.childNodes.length)); } catch { return point(host.dataset.block, count, itemAttribute === undefined ? null : Number(itemAttribute)); }
    let upTo = 0;
    const inside = textWalker(host);
    for (let text = inside.nextNode(); text; text = inside.nextNode()) {
      if (before.isPointInRange(text, text.nodeValue.length)) upTo += text.nodeValue.length;
    }
    return point(host.dataset.block, upTo, itemAttribute === undefined ? null : Number(itemAttribute));
  }
  return point(host.dataset.block, offset, itemAttribute === undefined ? null : Number(itemAttribute));
}

/** Writes the model's selection back into the browser. */
export function toDom(root, selection) {
  if (!selection) return false;

  const anchor = domPositionFor(root, selection.anchor);
  const focus = domPositionFor(root, selection.focus);
  if (!anchor || !focus) return false;

  const view = root.ownerDocument.defaultView;
  const domSelection = view.getSelection();
  const range = root.ownerDocument.createRange();

  try {
    range.setStart(anchor.node, anchor.offset);
    range.setEnd(focus.node, focus.offset);
    domSelection.removeAllRanges();
    domSelection.addRange(range);

    // A backwards selection has to be rebuilt the other way round, or
    // dragging upwards snaps the wrong way on the next keystroke.
    if (!isDomForward(root, selection)) {
      domSelection.setBaseAndExtent(focus.node, focus.offset, anchor.node, anchor.offset);
    }
    return true;
  } catch {
    // The position no longer exists.
    return false;
  }
}

function isDomForward(root, selection) {
  const a = selection.anchor;
  const b = selection.focus;
  if (a.blockId !== b.blockId) {
    const blocks = [...root.querySelectorAll('[data-block]')].map((n) => n.dataset.block);
    return blocks.indexOf(a.blockId) <= blocks.indexOf(b.blockId);
  }
  if ((a.itemIndex ?? 0) !== (b.itemIndex ?? 0)) return (a.itemIndex ?? 0) < (b.itemIndex ?? 0);
  return a.offset <= b.offset;
}

/** Finds the text node and offset for a model position. */
export function domPositionFor(root, at) {
  if (!at) return null;

  const selector = at.itemIndex === null || at.itemIndex === undefined
    ? `[data-block="${at.blockId}"]:not([data-item])`
    : `[data-block="${at.blockId}"][data-item="${at.itemIndex}"]`;

  const host = root.querySelector(selector) ?? root.querySelector(`[data-block="${at.blockId}"]`);
  if (!host) return null;

  let remaining = at.offset;
  const walker = textWalker(host);

  let node = walker.nextNode();
  let last = null;
  while (node) {
    if (remaining <= node.nodeValue.length) return { node, offset: remaining };
    remaining -= node.nodeValue.length;
    last = node;
    node = walker.nextNode();
  }

  if (last) return { node: last, offset: last.nodeValue.length };
  // An empty block has no text node at all; the element its text goes in is the position.
  return { node: host.querySelector('[data-block-text]') ?? host, offset: 0 };
}

/** The text a block's caret can be in, leaving out marks drawn beside it such as a callout's icon. */
function textWalker(host) {
  return host.ownerDocument.createTreeWalker(host, 4 /** SHOW_TEXT. */, {
    acceptNode: (node) => {
      const mark = node.parentElement?.closest('[contenteditable="false"]');
      return mark && host.contains(mark) ? 3 /** FILTER_SKIP. */ : 1 /** FILTER_ACCEPT. */;
    },
  });
}
