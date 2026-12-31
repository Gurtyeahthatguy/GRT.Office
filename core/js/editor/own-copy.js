/** What a window copied, kept beside the clipboard's HTML so a paste in the same document brings back notes, links, sizes and objects whole. */

import { itemsOf } from './model.js';
import { makeId } from './ids.js';
import { freshId } from './review.js';

/** Objects a document holds once by name, so a second copy of one is left out. */
const NAMED = new Set(['bookmark', 'drawing']);

/** Goes through every list of runs in some blocks, those of notes and of tables inside cells too, each given back as `change` returns it. */
function eachRuns(blocks, change) {
  const inside = (runs) => change(runs ?? []).map((run) => {
    if (run.object?.type === 'note') return { ...run, object: { ...run.object, runs: inside(run.object.runs) } };
    if (run.object?.type === 'table') return { ...run, object: { ...run.object, rows: run.object.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, runs: inside(cell.runs) })) })) } };
    return run;
  });
  for (const block of blocks) {
    if (Array.isArray(block.runs)) block.runs = inside(block.runs);
    if (Array.isArray(block.caption)) block.caption = inside(block.caption);
    for (const item of itemsOf(block) ?? []) item.runs = inside(item.runs);
  }
}

/** The ids and names of the objects in some blocks. */
function namesIn(blocks) {
  const out = new Set();
  eachRuns(blocks, (runs) => {
    for (const { object } of runs) if (object) for (const key of [object.id, object.type === 'bookmark' ? object.name : null]) if (key) out.add(key);
    return runs;
  });
  return out;
}

/** Copied blocks ready to go into a document: recorded changes settled, and new ids where the document still has the old ones. */
function readied(copied, model) {
  const blocks = structuredClone(copied);
  const taken = namesIn(structuredClone(model.blocks));
  const renamed = new Map();
  const anew = (id, prefix) => {
    if (!taken.has(id)) return id;
    if (!renamed.has(id)) renamed.set(id, freshId(prefix));
    return renamed.get(id);
  };
  for (const block of blocks) {
    block.id = makeId('b');
    for (const key of ['breakBefore', 'pageNumber', 'titlePage']) delete block[key];
  }
  eachRuns(blocks, (runs) => runs
    .filter((run) => !run.del && !(NAMED.has(run.object?.type) && (taken.has(run.object.id) || taken.has(run.object.name) || (run.object.type === 'drawing' && !model.drawings?.some((d) => d.id === run.object.id)))))
    .map(({ ins: _i, chgnote: _n, ...run }) => ({
      ...run,
      ...(run.cmt ? { cmt: anew(run.cmt, 'c') } : {}),
      ...(run.object?.id && !NAMED.has(run.object.type) ? { object: { ...run.object, id: anew(run.object.id, run.object.type[0]) } } : {}),
    })));
  // A reference copied with the number it points at follows the copy.
  eachRuns(blocks, (runs) => runs.map((run) => (run.object?.type === 'ref' && renamed.has(run.object.target) ? { ...run, object: { ...run.object, target: renamed.get(run.object.target) } } : run)));
  return blocks;
}

/** A window's last copy: `keep` marks its HTML, `take` knows the mark again when it is pasted. */
export function ownCopies() {
  let held = null;
  return {
    keep(data, blocks, model) {
      const token = makeId('copy', 20);
      const html = data?.html?.replace(/<(main|p|h[1-6]|ul|ol|table|blockquote|pre|div)\b/, `<$1 data-grt-copy="${token}"`);
      if (!html || html === data.html) return data;
      held = { token, model, blocks: structuredClone(blocks) };
      return { ...data, html };
    },
    take(html, model) {
      if (!held || held.model !== model || !html.includes(`data-grt-copy="${held.token}"`)) return null;
      return readied(held.blocks, model);
    },
  };
}
