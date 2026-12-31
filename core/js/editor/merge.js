/** Mail merge: a document's merge fields filled from one record of a table, as a new document; nothing is written to disk. */

import { normaliseRuns, itemsOf } from './model.js';
import { shownValue } from '../sources.js';

/** Every list of runs a document holds, changed in place: paragraphs, items, cells, captions, notes and tables inside cells. */
function eachRuns(json, change) {
  const deep = (runs) => change(runs ?? []).map((run) => {
    const { object } = run;
    if (object?.type === 'note') return { ...run, object: { ...object, runs: deep(object.runs) } };
    if (object?.type === 'table') return { ...run, object: { ...object, rows: object.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, runs: deep(cell.runs) })) })) } };
    return run;
  });
  for (const block of json.blocks ?? []) {
    if (Array.isArray(block.runs)) block.runs = deep(block.runs);
    if (Array.isArray(block.caption)) block.caption = deep(block.caption);
    for (const item of itemsOf(block) ?? []) item.runs = deep(item.runs);
  }
  return json;
}

/** The names of the merge fields a document uses. */
export function mergeFields(json) {
  const names = new Set();
  eachRuns(structuredClone(json), (runs) => {
    for (const run of runs) if (run.object?.type === 'merge') names.add(run.object.name);
    return runs;
  });
  return [...names];
}

/**
 * The document with each merge field replaced by the value of its column in a record, in the field's look.
 * A field whose column the table lacks is left empty.
 */
export function mergeRecord(json, columns, row) {
  const at = new Map(columns.map((name, i) => [String(name).trim().toLowerCase(), i]));
  const fill = (runs) => normaliseRuns((runs ?? []).map((run) => {
    if (run.object?.type !== 'merge') return run;
    const { object, ...look } = run;
    const index = at.get(object.name.trim().toLowerCase());
    return { ...look, text: index === undefined ? '' : shownValue(row[index]) };
  }));
  return eachRuns(structuredClone(json), fill);
}
