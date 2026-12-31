/** Block references as Obsidian writes them: `^id` ends a block, `[[Note#^id]]` links to it and `![[Note#^id]]` shows it. */

import { runsText, normaliseRuns, makeBlock } from './core/editor/model.js';

/** An id Obsidian accepts: Latin letters, digits and dashes. */
const ID = /^[A-Za-z0-9-]{1,64}$/;
const TRAILING = /(^|[ \t])\^([A-Za-z0-9-]{1,64})[ \t]*$/;
const ALONE = /^\s*\^([A-Za-z0-9-]{1,64})\s*$/;

/** The kinds whose text an id may end; code and raw Markdown are text that only looks like it. */
const CARRIERS = new Set(['paragraph', 'heading', 'quote', 'callout', 'todo']);

/** The kinds an id is written at the end of; the others take it on a line of its own after them, as Obsidian asks. */
const INLINE = new Set(['paragraph', 'todo']);

/** A whole line that shows another note, or a part of one, here. */
export const EMBED_LINE = /^!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]$/;

export const isBlockId = (id) => ID.test(String(id ?? ''));

/** The id a piece of text ends with, or null. */
export function blockIdOf(text) {
  return TRAILING.exec(String(text ?? ''))?.[2] ?? null;
}

/** The id a paragraph holding nothing else gives the block before it, or null. */
export function loneIdOf(block) {
  return block?.kind === 'paragraph' ? ALONE.exec(runsText(block.runs ?? []))?.[1] ?? null : null;
}

const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

/**
 * Where an id stands in a note.
 * @returns {?{block: object, index: number, itemIndex: ?number}} the block it names, and the list item when it ends one
 */
export function findBlock(blocks, id) {
  if (!isBlockId(id) || !Array.isArray(blocks)) return null;
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block?.kind === 'list') {
      const at = (block.items ?? []).findIndex((item) => same(blockIdOf(runsText(item.runs ?? [])), id));
      if (at !== -1) return { block, index: i, itemIndex: at };
      continue;
    }
    const lone = loneIdOf(block);
    if (lone) {
      if (same(lone, id)) return i > 0 ? { block: blocks[i - 1], index: i - 1, itemIndex: null } : { block, index: i, itemIndex: null };
      continue;
    }
    if (CARRIERS.has(block?.kind) && same(blockIdOf(runsText(block.runs ?? [])), id)) return { block, index: i, itemIndex: null };
  }
  return null;
}

/** Runs cut to their first characters. */
function headOf(runs, length) {
  const out = [];
  let at = 0;
  for (const run of runs ?? []) {
    if (at >= length) break;
    const text = String(run.text ?? '');
    out.push(at + text.length <= length ? { ...run } : { ...run, text: text.slice(0, length - at) });
    at += text.length;
  }
  return normaliseRuns(out.length ? out : [{ text: '' }]);
}

/** Runs without the id they end with. */
export function withoutId(runs) {
  const text = runsText(runs ?? []);
  const found = TRAILING.exec(text);
  return found ? headOf(runs, found.index) : structuredClone(runs ?? [{ text: '' }]);
}

/** What an embed of a block shows: a copy of it without its id; a list item comes with the items under it. */
export function blockContent(blocks, id) {
  const found = findBlock(blocks, id);
  if (!found) return null;
  const { block, itemIndex } = found;
  if (itemIndex !== null) {
    const items = block.items;
    const head = items[itemIndex];
    const out = [{ ...structuredClone(head), level: 0, runs: withoutId(head.runs) }];
    for (let k = itemIndex + 1; k < items.length && items[k].level > head.level; k += 1) {
      out.push({ ...structuredClone(items[k]), level: items[k].level - head.level });
    }
    return [{ ...structuredClone(block), items: out }];
  }
  const copy = structuredClone(block);
  if (Array.isArray(copy.runs)) copy.runs = withoutId(copy.runs);
  return [copy];
}

/** The line of a note's text that ends with an id, for a preview; the line before a lone id. */
export function lineWithId(text, id) {
  if (!isBlockId(id)) return null;
  const lines = String(text ?? '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const lone = ALONE.exec(lines[i])?.[1];
    if (lone && same(lone, id)) return i > 0 ? lines[i - 1] : '';
    if (same(blockIdOf(lines[i]), id)) return lines[i].replace(TRAILING, '');
  }
  return null;
}

/** Every id a note already uses. */
function idsIn(blocks) {
  const ids = new Set();
  for (const block of blocks ?? []) {
    const texts = block?.kind === 'list' ? (block.items ?? []).map((item) => runsText(item.runs ?? [])) : [runsText(block?.runs ?? [])];
    for (const text of texts) {
      const id = ALONE.exec(text)?.[1] ?? blockIdOf(text);
      if (id) ids.add(id.toLowerCase());
    }
  }
  return ids;
}

/** Six random letters and digits, as Obsidian makes them, unused in the note. */
export function newBlockId(blocks, random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const taken = idsIn(blocks);
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  for (let tries = 0; tries < 100; tries += 1) {
    const id = [...random(6)].map((b) => letters[b % letters.length]).join('');
    if (!taken.has(id)) return id;
  }
  throw new Error('No free block id');
}

/** A heading is reached by its text, when its text can stand in a link. */
const linkableHeading = (block) => {
  const text = runsText(block.runs ?? []).replace(/\s+/g, ' ').trim();
  return text && !/[#|[\]^]/.test(text) ? text : null;
};

/**
 * What the block at the caret is reached by, without changing the note.
 * @returns {?{id?: string, heading?: string}} null when it has no id yet
 */
export function existingTarget(blocks, blockId, itemIndex = null) {
  const index = blocks.findIndex((b) => b.id === blockId);
  if (index === -1) return null;
  const block = blocks[index];
  const lone = loneIdOf(block);
  if (lone && index > 0) return { id: lone };
  if (block.kind === 'heading' && linkableHeading(block)) return { heading: linkableHeading(block) };
  if (block.kind === 'list') {
    const item = block.items?.[itemIndex ?? 0];
    const id = item ? blockIdOf(runsText(item.runs ?? [])) : null;
    return id ? { id } : null;
  }
  const inline = CARRIERS.has(block.kind) ? blockIdOf(runsText(block.runs ?? [])) : null;
  if (inline) return { id: inline };
  const next = loneIdOf(blocks[index + 1]);
  return next ? { id: next } : null;
}

/** Whether the block at the caret can take an id: an empty paragraph or list item has nothing to name. */
export function canTakeId(blocks, blockId, itemIndex = null) {
  const block = blocks.find((b) => b.id === blockId);
  if (!block) return false;
  if (block.kind === 'list') return runsText(block.items?.[itemIndex ?? 0]?.runs ?? []).trim() !== '';
  if (INLINE.has(block.kind)) return runsText(block.runs ?? []).trim() !== '';
  return true;
}

/** The ids a note's text gives its blocks, lower-cased, as a set to look in. */
export function idsInText(text) {
  const ids = new Set();
  const lines = String(text ?? '').split('\n');
  for (const line of lines) {
    const id = blockIdOf(line);
    if (id) ids.add(id.toLowerCase());
  }
  return ids;
}

/**
 * Gives the block at the caret an id: at the end of its text, or on a line of its own after it.
 * @returns {?{id: string}} null when the block cannot take one, such as an empty paragraph
 */
export function addBlockId(note, blockId, itemIndex = null, random) {
  const blocks = note.blocks;
  const index = blocks.findIndex((b) => b.id === blockId);
  if (index === -1) return null;
  const block = blocks[index];
  const id = newBlockId(blocks, random);
  const append = (runs) => {
    const text = runsText(runs ?? []);
    if (text.trim() === '') return null;
    return normaliseRuns([...(runs ?? []), { text: /[ \t]$/.test(text) ? `^${id}` : ` ^${id}` }]);
  };
  if (block.kind === 'list') {
    const item = block.items?.[itemIndex ?? 0];
    const runs = item ? append(item.runs) : null;
    if (!runs) return null;
    item.runs = runs;
  } else if (INLINE.has(block.kind)) {
    const runs = append(block.runs);
    if (!runs) return null;
    block.runs = runs;
  } else {
    const marker = makeBlock('paragraph');
    marker.runs = [{ text: `^${id}` }];
    blocks.splice(index + 1, 0, marker);
  }
  note.dirty = true;
  return { id };
}

/** The link that reaches a block, or a heading, of a note. */
export function referenceText(title, target, { embed = false } = {}) {
  const part = target.id ? `^${target.id}` : target.heading;
  return `${embed ? '!' : ''}[[${title}#${part}]]`;
}
