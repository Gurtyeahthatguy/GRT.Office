/** Every change the document can undergo. */

import {
  normaliseRuns, splitRuns, sliceRuns, formatRuns, runsLength, runsText, makeBlock, itemIndices, itemsOf, isSolid, OBJECT,
} from './model.js';
import {
  point, collapsed, normalise, containersInRange, isCollapsed, lengthOf,
  endOfPrevious, besideOffset,
} from './selection.js';
import { trackedDeleteRange, trackedInsert, freshId } from './review.js';
import { changeCase, stepSize } from '../text-case.js';

/** A letter or digit of a word, apostrophes inside it included. */
const WORD = /[\p{L}\p{N}'’]/u;

/** Clears the way for what goes in: the selected text goes, or is marked as taken out while changes are recorded. */
function cleared(model, selection) {
  if (isCollapsed(selection)) return selection;
  return collapsed(model.review?.recording ? trackedDeleteRange(model, selection) : deleteRange(model, selection));
}

/**
 * Inserts text at a collapsed selection, or over a range.
 * @param {DocumentModel} model
 * @param {Object} selection
 * @param {string} text
 * @param {Object} [marks] formatting for the inserted text
 * @returns {Object} the selection afterwards
 */
export function insertText(model, selection, text, marks = {}) {
  let at = selection;
  if (!isCollapsed(at)) at = collapsed(deleteRange(model, at));

  const where = model.textPlace(at.anchor);
  const runs = model.runsOf(where.blockId, where.itemIndex);
  const [before, after] = splitRuns(runs, where.offset);

  model.setRuns(
    where.blockId,
    [...before, { text, ...marks }, ...after],
    where.itemIndex,
  );

  return collapsed(point(where.blockId, where.offset + text.length, where.itemIndex));
}

/** Puts an object in the text at the cursor, such as a note or a bookmark, and the cursor after it. */
export function insertObject(model, selection, object) {
  const where = model.textPlace(cleared(model, selection).anchor);
  const [before, after] = splitRuns(model.runsOf(where.blockId, where.itemIndex), where.offset);
  model.setRuns(where.blockId, [...before, { text: OBJECT, object }, ...after], where.itemIndex);
  return collapsed(point(where.blockId, where.offset + 1, where.itemIndex));
}

/** The object at a position of the text, if the character there is one. */
export function objectAt(model, at) {
  let seen = 0;
  for (const run of model.runsOf(at.blockId, at.itemIndex)) {
    if (at.offset >= seen && at.offset < seen + run.text.length) return run.object ?? null;
    seen += run.text.length;
  }
  return null;
}

/**
 * Deletes everything the selection covers.
 * @returns {Object} the position the cursor ends at
 */
export function deleteRange(model, selection) {
  if (isCollapsed(selection)) return selection.anchor;

  const { start, end } = normalise(selection, model);
  const containers = containersInRange(selection, model);
  if (containers.length === 0) return start;

  // Within one container it is a straight cut.
  if (containers.length === 1) {
    const only = containers[0];
    const runs = model.runsOf(only.blockId, only.itemIndex);
    const [before] = splitRuns(runs, only.from);
    const [, after] = splitRuns(runs, only.to);
    model.setRuns(only.blockId, [...before, ...after], only.itemIndex);
    return point(only.blockId, only.from, only.itemIndex);
  }

  const first = containers[0];
  const last = containers[containers.length - 1];

  const head = splitRuns(model.runsOf(first.blockId, first.itemIndex), first.from)[0];
  const tail = splitRuns(model.runsOf(last.blockId, last.itemIndex), last.to)[1];

  // Blocks strictly between the ends go entirely.
  const startIndex = model.indexOf(start.blockId);
  const endIndex = model.indexOf(end.blockId);
  const doomed = model.blocks.slice(startIndex + 1, endIndex).map((b) => b.id);

  const firstBlock = model.block(first.blockId);
  const lastBlock = model.block(last.blockId);

  // A table keeps its shape: the text in the cells the range touches goes, the cells stay.
  if (firstBlock?.kind === 'table' || lastBlock?.kind === 'table') {
    for (const container of containers) {
      const runs = model.runsOf(container.blockId, container.itemIndex);
      model.setRuns(container.blockId, [...splitRuns(runs, container.from)[0], ...splitRuns(runs, container.to)[1]], container.itemIndex);
    }
    for (const id of doomed) model.removeBlock(id);
    model.dirty = true;
    return point(first.blockId, first.from, first.itemIndex);
  }

  // A picture or a contents the range starts on goes with it, and the text after the range keeps its paragraph.
  if (isSolid(firstBlock)) {
    for (const id of doomed) model.removeBlock(id);
    if (isSolid(lastBlock)) model.insertBlock(makeBlock('paragraph'), model.indexOf(lastBlock.id) + 1);
    else {
      if (lastBlock.kind === 'list') lastBlock.items.splice(0, last.itemIndex ?? 0);
      model.setRuns(lastBlock.id, tail, 0);
    }
    const next = isSolid(lastBlock) ? model.blocks[model.indexOf(lastBlock.id) + 1] : lastBlock;
    model.removeBlock(firstBlock.id);
    if (next !== lastBlock) model.removeBlock(lastBlock.id);
    return point(next.id, 0, itemIndices(next)[0]);
  }

  if (firstBlock?.kind === 'list' && lastBlock === firstBlock) {
    // Inside one list: keep the first item, drop the ones the range
    // swallowed.
    firstBlock.items[first.itemIndex].runs = normaliseRuns([...head, ...tail]);
    firstBlock.items.splice(first.itemIndex + 1, last.itemIndex - first.itemIndex);
  } else {
    model.setRuns(first.blockId, [...head, ...tail], first.itemIndex);
    // The range goes on past the list, so its items after the first are in it.
    if (firstBlock?.kind === 'list') firstBlock.items.splice((first.itemIndex ?? 0) + 1);

    for (const id of doomed) model.removeBlock(id);
    if (lastBlock && lastBlock !== firstBlock) {
      // The tail has been carried into the first block, so the last one goes.
      if (lastBlock.kind === 'list' && lastBlock.items.length > (last.itemIndex ?? 0) + 1) {
        lastBlock.items.splice(0, (last.itemIndex ?? 0) + 1);
      } else {
        model.removeBlock(lastBlock.id);
      }
    }
  }

  model.dirty = true;
  return point(first.blockId, first.from, first.itemIndex);
}

/** Deletes one character backwards, or the selection if there is one. */
export function deleteBackward(model, selection) {
  if (!isCollapsed(selection)) return collapsed(deleteRange(model, selection));

  const at = selection.anchor;
  if (at.offset > 0) {
    const from = point(at.blockId, besideOffset(runsText(model.runsOf(at.blockId, at.itemIndex)), at.offset, -1), at.itemIndex);
    return collapsed(deleteRange(model, { anchor: from, focus: at }));
  }

  const previous = endOfPrevious(at, model);
  if (!previous) return selection;

  // Cells never merge; an empty paragraph after a table goes, and the cursor ends in its last cell.
  const current = model.block(at.blockId);
  if (current?.kind === 'table') return selection;
  if (model.block(previous.blockId)?.kind === 'table') {
    if (current.kind !== 'list' && lengthOf(model, current, at.itemIndex) === 0 && model.blocks.length > 1) {
      model.removeBlock(current.id);
      return collapsed(previous);
    }
    return selection;
  }

  return collapsed(mergeBackward(model, at, previous));
}

/** Deletes one character forwards, or the selection. */
export function deleteForward(model, selection) {
  if (!isCollapsed(selection)) return collapsed(deleteRange(model, selection));

  const at = selection.anchor;
  const block = model.block(at.blockId);
  const length = lengthOf(model, block, at.itemIndex);

  if (at.offset < length) {
    const to = point(at.blockId, besideOffset(runsText(model.runsOf(at.blockId, at.itemIndex)), at.offset, 1), at.itemIndex);
    return collapsed(deleteRange(model, { anchor: at, focus: to }));
  }

  // On a picture or a contents it is that which goes, not the text after it.
  if (isSolid(block)) {
    const next = model.blocks[model.indexOf(block.id) + 1] ?? model.insertBlock(makeBlock('paragraph'));
    model.removeBlock(block.id);
    return collapsed(point(next.id, 0, itemIndices(next)[0]));
  }

  // At the end: pull the next container up into this one.
  const runs = model.runsOf(at.blockId, at.itemIndex);
  const nextBlock = model.blocks[model.indexOf(at.blockId) + 1];

  if (block?.kind === 'list' && (at.itemIndex ?? 0) < block.items.length - 1) {
    const next = block.items[at.itemIndex + 1];
    block.items[at.itemIndex].runs = normaliseRuns([...runs, ...next.runs]);
    block.items.splice(at.itemIndex + 1, 1);
    model.dirty = true;
    return selection;
  }

  if (!nextBlock || isSolid(nextBlock) || nextBlock.kind === 'table' || block?.kind === 'table') return selection;

  const nextRuns = nextBlock.kind === 'list'
    ? nextBlock.items[0].runs
    : nextBlock.runs;

  model.setRuns(at.blockId, [...runs, ...nextRuns], at.itemIndex);

  if (nextBlock.kind === 'list' && nextBlock.items.length > 1) nextBlock.items.shift();
  else model.removeBlock(nextBlock.id);

  return selection;
}

/**
 * Joins a container into the one before it, leaving the cursor at the seam.
 */
function mergeBackward(model, at, previous) {
  const block = model.block(at.blockId);
  const runs = model.runsOf(at.blockId, at.itemIndex);

  if (block?.kind === 'list' && (at.itemIndex ?? 0) > 0) {
    const target = block.items[at.itemIndex - 1];
    const seam = runsLength(target.runs);
    target.runs = normaliseRuns([...target.runs, ...runs]);
    block.items.splice(at.itemIndex, 1);
    model.dirty = true;
    return point(block.id, seam, at.itemIndex - 1);
  }

  const previousBlock = model.block(previous.blockId);
  if (!previousBlock) return at;

  // Backspace at the start of a paragraph that follows an image removes the
  // image rather than trying to merge text into it.
  if (isSolid(previousBlock)) {
    model.removeBlock(previousBlock.id);
    return point(at.blockId, 0, at.itemIndex);
  }

  const seam = lengthOf(model, previousBlock, previous.itemIndex);
  const previousRuns = model.runsOf(previous.blockId, previous.itemIndex);
  model.setRuns(previous.blockId, [...previousRuns, ...runs], previous.itemIndex);

  if (block.kind === 'list' && block.items.length > 1) block.items.splice(at.itemIndex, 1);
  else model.removeBlock(block.id);

  return point(previous.blockId, seam, previous.itemIndex);
}

/** Splits a block at the cursor. */
export function splitBlock(model, selection) {
  const at = cleared(model, selection);

  const where = at.anchor;
  const block = model.block(where.blockId);
  if (!block) return at;

  // Enter in a cell starts a new line in it.
  if (block.kind === 'table') return model.review?.recording ? trackedInsert(model, at, '\n') : insertText(model, at, '\n');
  if (isSolid(block)) return collapsed(model.textPlace(where));

  const runs = model.runsOf(where.blockId, where.itemIndex);
  const [before, after] = splitRuns(runs, where.offset);

  if (block.kind === 'list') {
    block.items[where.itemIndex].runs = normaliseRuns(before);
    block.items.splice(where.itemIndex + 1, 0, {
      level: block.items[where.itemIndex].level,
      runs: normaliseRuns(after),
    });
    model.dirty = true;
    return collapsed(point(block.id, 0, where.itemIndex + 1));
  }

  model.setRuns(block.id, before, null);

  const kind = block.kind === 'heading' ? 'paragraph' : block.kind;
  const created = model.insertBlock(
    { ...makeBlock(kind), style: kind === block.kind ? block.style : 'body', align: block.align },
    model.indexOf(block.id) + 1,
  );
  created.runs = normaliseRuns(after);

  return collapsed(point(created.id, 0));
}

/** Applies or toggles a mark across the selection. */
/** Marks that are one choice with another, as in LibreOffice: turning one on turns its partner off. */
export const PARTNER_MARKS = { sup: 'sub', sub: 'sup', underline: 'double', double: 'underline' };

export function applyFormat(model, selection, mark, value = null) {
  if (isCollapsed(selection)) return selection;

  // Decided once for the whole range.
  const containers = containersInRange(selection, model);
  const decided = value !== null ? value : !containers.every((c) => {
    const runs = sliceRuns(model.runsOf(c.blockId, c.itemIndex), c.from, c.to);
    return runs.every((run) => !!run[mark]);
  });

  for (const container of containers) {
    if (container.from === container.to) continue;
    let runs = model.runsOf(container.blockId, container.itemIndex);
    if (decided && PARTNER_MARKS[mark]) runs = formatRuns(runs, container.from, container.to, PARTNER_MARKS[mark], false);
    model.setRuns(
      container.blockId,
      formatRuns(runs, container.from, container.to, mark, decided),
      container.itemIndex,
    );
  }

  return selection;
}

/** Whether every character in the selection already carries a mark. */
export function hasFormat(model, selection, mark) {
  if (isCollapsed(selection)) return false;
  return containersInRange(selection, model).every((c) => {
    if (c.from === c.to) return true;
    const runs = sliceRuns(model.runsOf(c.blockId, c.itemIndex), c.from, c.to);
    return runs.every((run) => !!run[mark]);
  });
}

/** Sets the kind and style of every block the selection touches. */
export function setBlockKind(model, selection, kind, options = {}) {
  const touched = blocksInRange(model, selection);
  const lists = new Map(touched.map((id) => [id, model.block(id)]).filter(([, b]) => b?.kind === 'list').map(([id, b]) => [id, b.items.map((item) => runsLength(item.runs))]));
  for (const id of touched) model.setBlockKind(id, kind, options);
  if (kind !== 'list' && lists.size) {
    // The caret stays in its item, now a paragraph of its own or a line of the code.
    const settle = (p) => {
      const lengths = lists.get(p.blockId);
      if (!lengths || model.block(p.blockId)?.kind === 'list') return p;
      const item = p.itemIndex ?? 0;
      if (kind === 'code') return point(p.blockId, p.offset + lengths.slice(0, item).reduce((a, b) => a + b + 1, 0));
      return point(model.blocks[model.indexOf(p.blockId) + item]?.id ?? p.blockId, p.offset);
    };
    return { anchor: settle(selection.anchor), focus: settle(selection.focus) };
  }
  if (kind !== 'list' || touched.length < 2) return selection;
  // Paragraphs made a list together become one list, not a list each, so it counts on and its items move among themselves.
  const moved = new Map();
  let into = null;
  for (const id of touched) {
    const block = model.block(id);
    const previous = model.blocks[model.indexOf(id) - 1];
    if (into && previous === into && block?.kind === 'list' && block.listType === into.listType) {
      moved.set(id, { id: into.id, offset: into.items.length });
      into.items.push(...block.items);
      model.removeBlock(id);
    } else into = block?.kind === 'list' ? block : null;
  }
  const map = (p) => {
    const to = moved.get(p.blockId);
    return to ? point(to.id, p.offset, to.offset + (p.itemIndex ?? 0)) : p;
  };
  model.dirty = true;
  return { anchor: map(selection.anchor), focus: map(selection.focus) };
}

export function setBlockStyle(model, selection, style) {
  for (const id of blocksInRange(model, selection)) model.setBlockStyle(id, style);
  return selection;
}

export function setAlign(model, selection, align) {
  for (const id of blocksInRange(model, selection)) model.setAlign(id, align);
  return selection;
}

export function blocksInRange(model, selection) {
  const { start, end } = normalise(selection, model);
  const from = model.indexOf(start.blockId);
  const to = model.indexOf(end.blockId);
  if (from === -1 || to === -1) return [];
  return model.blocks.slice(from, to + 1).map((b) => b.id);
}

/** Indents or outdents list items in the selection. */
export function indentList(model, selection, delta) {
  for (const container of containersInRange(selection, model)) {
    const block = model.block(container.blockId);
    if (block?.kind !== 'list') continue;
    const item = block.items[container.itemIndex ?? 0];
    if (item) item.level = Math.max(0, Math.min(item.level + delta, 5));
  }
  model.dirty = true;
  return selection;
}

/** Inserts a block that is not text. */
export function insertBlockAt(model, selection, block, { enter = false } = {}) {
  const at = cleared(model, selection).anchor;
  const index = model.indexOf(at.blockId);
  const current = model.block(at.blockId);

  const created = model.insertBlock(block, index + 1);
  // A block meant for typing takes the place of the empty paragraph it was asked for in.
  if (enter && current?.kind === 'paragraph' && runsLength(current.runs ?? []) === 0) {
    model.removeBlock(current.id);
  }
  // Something to type in after a last block that is not itself a paragraph.
  if (model.indexOf(created.id) === model.blocks.length - 1 && created.kind !== 'paragraph') {
    model.insertBlock(makeBlock('paragraph'), model.blocks.length);
  }

  if (enter) return collapsed(point(created.id, 0, itemIndices(created)[0]));
  const next = model.blocks[model.indexOf(created.id) + 1];
  return collapsed(point(next ? next.id : created.id, 0));
}

/** Pasted blocks marked as text put in, while changes are recorded. */
function recordedBlocks(blocks) {
  const id = freshId('i');
  const mark = (runs) => (runs ?? []).map((run) => (run.object?.type === 'comment' ? run : { ...run, ins: id }));
  return structuredClone(blocks).map((block) => {
    for (const item of itemsOf(block) ?? []) if (!item.covered) item.runs = mark(item.runs);
    if (block.runs) block.runs = mark(block.runs);
    return block;
  });
}

/** Pasted text and tables as the lines of a cell, or null when a picture or the like is among them. */
function cellRuns(blocks) {
  const out = [];
  for (const block of blocks) {
    if (isSolid(block)) return null;
    const lines = block.kind === 'table' ? [[{ text: OBJECT, object: { type: 'table', rows: block.rows, widths: block.widths, borders: block.borders } }]]
      : block.kind === 'list' ? block.items.map((item) => item.runs) : [block.runs ?? []];
    for (const runs of lines) out.push(...(out.length ? [{ text: '\n' }] : []), ...runs);
  }
  return out;
}

/** How a list looks, for its second half once split. */
const keptList = (list) => Object.fromEntries(['style', 'align', 'para', 'format', 'bullet'].filter((key) => list[key] !== undefined).map((key) => [key, structuredClone(list[key])]));

/** Pastes into a list: paragraphs and lists as items where the cursor is, anything else between the list's two halves. */
function insertIntoList(model, where, blocks) {
  const list = model.block(where.blockId);
  const item = list.items[where.itemIndex ?? 0];
  const [before, after] = splitRuns(item.runs, where.offset);
  const head = list.items.slice(0, where.itemIndex ?? 0);
  const rest = list.items.slice((where.itemIndex ?? 0) + 1);
  if (runsLength(before) > 0) head.push({ ...item, runs: normaliseRuns(before) });
  if (runsLength(after) > 0) rest.unshift({ level: item.level, runs: normaliseRuns(after) });
  model.dirty = true;

  if (blocks.every((block) => block.kind === 'paragraph' || block.kind === 'list')) {
    const added = blocks.flatMap((block) => (block.kind === 'list' ? block.items : [{ level: item.level, runs: normaliseRuns(block.runs) }]));
    list.items = [...head, ...structuredClone(added), ...rest];
    const last = head.length + added.length - 1;
    return collapsed(point(list.id, runsLength(list.items[last].runs), last));
  }

  let index = model.indexOf(list.id) + 1;
  let last = null;
  for (const block of blocks) {
    last = model.insertBlock(structuredClone(block), index);
    index += 1;
  }
  if (rest.length) model.insertBlock({ ...makeBlock('list', { listType: list.listType }), ...keptList(list), items: rest }, index);
  if (head.length) list.items = head;
  else model.removeBlock(list.id);
  const next = model.blocks[model.indexOf(last.id) + 1] ?? model.insertBlock(makeBlock('paragraph'));
  return collapsed(point(next.id, 0, itemIndices(next)[0]));
}

/** Replaces the selection with pasted content. */
export function insertBlocks(model, selection, pasted) {
  if (pasted.length === 0) return selection;

  const at = cleared(model, selection);
  const blocks = model.review?.recording ? recordedBlocks(pasted) : pasted;

  // A single paragraph pastes as text, so pasting mid-sentence does not break
  // the paragraph in two.
  if (blocks.length === 1 && blocks[0].kind === 'paragraph') {
    return insertRuns(model, at, blocks[0].runs);
  }

  const where = at.anchor;
  const into = model.block(where.blockId);
  if (into?.kind === 'list') return insertIntoList(model, where, blocks);
  if (into?.kind === 'table') {
    const runs = cellRuns(blocks);
    if (runs) return insertRuns(model, at, runs);
    // A cell holds no picture, so all of it goes after the table.
    let index = model.indexOf(into.id) + 1;
    let last = null;
    for (const block of blocks) {
      last = model.insertBlock(structuredClone(block), index);
      index += 1;
    }
    return collapsed(point(last.id, isSolid(last) ? 0 : runsLength(model.runsOf(last.id)), itemIndices(last)[0]));
  }

  const tailSelection = splitBlock(model, at);
  let index = model.indexOf(tailSelection.anchor.blockId);
  let last = null;

  for (const block of blocks) {
    last = model.insertBlock(structuredClone(block), index);
    index += 1;
  }

  // The split left an empty block behind if the cursor was at the very start.
  const original = model.block(where.blockId);
  if (original && runsLength(original.runs ?? []) === 0 && original.kind === 'paragraph') {
    model.removeBlock(original.id);
  }

  return collapsed(point(last.id, runsLength(last.runs ?? [])));
}

/** Inserts formatted runs at a collapsed selection. */
export function insertRuns(model, selection, runs) {
  const where = model.textPlace(selection.anchor);
  const existing = model.runsOf(where.blockId, where.itemIndex);
  const [before, after] = splitRuns(existing, where.offset);
  const added = normaliseRuns(runs);

  model.setRuns(where.blockId, [...before, ...added, ...after], where.itemIndex);

  return collapsed(point(
    where.blockId,
    where.offset + runsLength(added),
    where.itemIndex,
  ));
}

/**
 * Changes the case of the selected text, each run keeping its formatting; a change that alters
 * the length, such as ß to SS, is made run by run.
 * @returns {Object} the selection afterwards, covering the changed text
 */
export function transformCase(model, selection, mode) {
  // With nothing chosen the word at the caret changes, as in Writer, and the caret stays where it was.
  if (isCollapsed(selection)) {
    const at = selection.focus;
    const runs = model.runsOf(at.blockId, at.itemIndex);
    const text = (runs ?? []).map((run) => (run.object ? OBJECT : run.text)).join('');
    let from = at.offset;
    let to = at.offset;
    while (from > 0 && WORD.test(text[from - 1])) from -= 1;
    while (to < text.length && WORD.test(text[to])) to += 1;
    if (from === to) return selection;
    transformCase(model, { anchor: { ...at, offset: from }, focus: { ...at, offset: to } }, mode);
    return selection;
  }
  const { start, end } = normalise(selection, model);
  let endOffset = end.offset;
  for (const container of containersInRange(selection, model)) {
    if (container.from === container.to) continue;
    const runs = model.runsOf(container.blockId, container.itemIndex);
    const [before, rest] = splitRuns(runs, container.from);
    const [middle, after] = splitRuns(rest, container.to - container.from);
    const text = middle.map((run) => (run.object ? '' : run.text)).join('');
    const whole = changeCase(text, mode);
    let changed;
    if (whole.length === text.length) {
      let at = 0;
      changed = middle.map((run) => {
        if (run.object) return run;
        const piece = whole.slice(at, at + run.text.length);
        at += run.text.length;
        return { ...run, text: piece };
      });
    } else changed = middle.map((run) => (run.object ? run : { ...run, text: changeCase(run.text, mode) }));
    const grown = runsLength(changed) - runsLength(middle);
    model.setRuns(container.blockId, normaliseRuns([...before, ...changed, ...after]), container.itemIndex);
    if (container.blockId === end.blockId && (container.itemIndex ?? null) === (end.itemIndex ?? null)) endOffset += grown;
  }
  return { anchor: start, focus: { ...end, offset: endOffset } };
}

/** Steps the size of the selected text up or down LibreOffice's list of sizes. */
export function resizeText(model, selection, direction, sizeOfStyle = () => 11) {
  if (isCollapsed(selection)) return selection;
  for (const container of containersInRange(selection, model)) {
    if (container.from === container.to) continue;
    const runs = model.runsOf(container.blockId, container.itemIndex);
    const [before, rest] = splitRuns(runs, container.from);
    const [middle, after] = splitRuns(rest, container.to - container.from);
    const base = sizeOfStyle(model.block(container.blockId));
    const changed = middle.map((run) => ({ ...run, size: stepSize(run.size ?? base, direction) }));
    model.setRuns(container.blockId, normaliseRuns([...before, ...changed, ...after]), container.itemIndex);
  }
  return selection;
}
