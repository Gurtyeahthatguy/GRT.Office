/** Redaction in a text document: stretches marked to be covered, and a copy in which they are gone for good. */

import { normaliseRuns, splitRuns, itemsOf } from './model.js';
import { containersInRange } from './selection.js';
import { containers } from './review.js';
import { findSensitive, REDACTED } from '../sensitive.js';

const runsAt = (model, c) => model.runsOf(c.blockId, c.itemIndex) ?? [];

/** What stands in the text without showing any of it, so there is nothing to cover: comments never reach the copy, and a bookmark is only a name. */
const UNCOVERED = new Set(['comment', 'bookmark']);

/** A run marked to be covered, words and objects such as fields and notes alike. */
const cover = (run) => (UNCOVERED.has(run.object?.type) ? run : { ...run, redact: true });

/** Marks the selection to be covered, or uncovers it when it all is. */
export function toggleRedact(model, selection) {
  const parts = containersInRange(selection, model);
  const covered = parts.every((c) => {
    const [, rest] = splitRuns(runsAt(model, c), c.from);
    const [middle] = splitRuns(rest, c.to - c.from);
    return middle.every((run) => run.redact || run.text === '' || UNCOVERED.has(run.object?.type));
  });
  for (const c of parts) {
    const [before, rest] = splitRuns(runsAt(model, c), c.from);
    const [middle, after] = splitRuns(rest, c.to - c.from);
    const changed = middle.map((run) => {
      if (covered) {
        const { redact: _r, ...plain } = run;
        return plain;
      }
      return cover(run);
    });
    model.setRuns(c.blockId, normaliseRuns([...before, ...changed, ...after]), c.itemIndex);
  }
  model.dirty = true;
  return selection;
}

/** The words an object shows in the line or carries with it, or an empty text. */
function objectWords(object) {
  switch (object?.type) {
    case 'content': return [object.text, ...(object.items ?? []).flatMap((i) => [i.display, i.value])].filter(Boolean).join('\n');
    case 'ruby': return `${object.base}\n${object.text}`;
    case 'index': return `${object.term}\n${object.sub ?? ''}`;
    case 'cite': return [object.key, object.author, object.title, object.publisher, object.url].filter(Boolean).join('\n');
    case 'field': return [object.text, object.hint, object.then, object.else, ...(object.items ?? [])].filter((t) => typeof t === 'string').join('\n');
    default: return '';
  }
}

/** Marks every stretch the finder finds, in every paragraph, item and cell, the notes and tables inside them included; how many it marked. */
export function autoRedact(model, kinds, extra = []) {
  let count = 0;
  /** Marks what is found inside the objects of some runs, and the objects whose own words hold it. */
  const inside = (runs) => runs.map((run) => {
    const { object } = run;
    if (!object || run.redact) return run;
    if (object.type === 'note') return { ...run, object: { ...object, runs: mark(object.runs) } };
    if (object.type === 'table') return { ...run, object: { ...object, rows: object.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, runs: mark(cell.runs) })) })) } };
    if (findSensitive(objectWords(object), kinds, extra).length === 0) return run;
    count += 1;
    return { ...run, redact: true };
  });
  const mark = (runs) => {
    let out = inside(runs ?? []);
    for (const hit of findSensitive(out.map((r) => r.text).join(''), kinds, extra)) {
      const [before, rest] = splitRuns(out, hit.from);
      const [middle, after] = splitRuns(rest, hit.to - hit.from);
      out = normaliseRuns([...before, ...middle.map(cover), ...after]);
      count += 1;
    }
    return out;
  };
  for (const c of containers(model)) {
    const before = count;
    const out = mark(runsAt(model, c));
    if (count > before) model.setRuns(c.blockId, out, c.itemIndex);
  }
  for (const block of model.blocks) if (Array.isArray(block.caption)) block.caption = mark(block.caption);
  if (count) model.dirty = true;
  return count;
}

/** Goes through runs and those of the notes and tables inside them. */
function eachRun(runs, visit) {
  for (const run of runs ?? []) {
    visit(run);
    eachRun(run.object?.runs, visit);
    for (const row of run.object?.rows ?? []) for (const cell of row.cells) eachRun(cell.runs, visit);
  }
}

/** The words covered or taken out in some runs, each stretch in one piece. */
function hiddenWords(runs, out = [], hides = (run) => run.redact || run.del) {
  let open = '';
  const close = () => { if (open.trim().length > 1) out.push(open.trim().toLowerCase()); open = ''; };
  for (const run of runs ?? []) {
    if (hides(run) && !run.object) open += run.text;
    else if (!run.object) close();
    if (run.object?.runs) hiddenWords(run.object.runs, out, hides);
    for (const row of run.object?.rows ?? []) for (const cell of row.cells) hiddenWords(cell.runs, out, hides);
  }
  close();
  return out;
}

/** A cell of a redacted copy: its number, formula and the text the formula showed go with the text they stand for. */
function cleanCell(cell, hidden) {
  if (cell.runs?.some((run) => run.redact || run.del)) for (const key of ['value', 'formula', 'shown', 'format']) delete cell[key];
  cell.runs = cleanRuns(cell.runs, hidden);
  return cell;
}

/** Runs as a redacted copy has them: covered text replaced, the same mark every time, and nothing left to give it away. */
function cleanRuns(runs, hidden = []) {
  const out = [];
  for (const run of runs ?? []) {
    // Text taken out by a recorded change is still in a file; in a copy to share it goes.
    if (run.del) continue;
    const { ins: _i, chgnote: _n, cmt: _c, ...rest } = run;
    if (rest.object?.type === 'comment') continue;
    // An index entry names what it stands beside, and does not show in the text.
    if (rest.object?.type === 'index' && hidden.some((w) => [rest.object.term, rest.object.sub].some((t) => t && (w.includes(t.toLowerCase()) || t.toLowerCase().includes(w))))) continue;
    if (rest.object?.type === 'note' && !rest.redact) {
      out.push({ ...rest, object: { ...rest.object, runs: cleanRuns(rest.object.runs, hidden) } });
      continue;
    }
    if (rest.object?.type === 'table' && !rest.redact) {
      out.push({ ...rest, object: { ...rest.object, rows: rest.object.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => cleanCell({ ...cell }, hidden)) })) } });
      continue;
    }
    if (rest.redact) {
      // A link's address tells what its covered words said.
      const { redact: _r, link: _l, ...look } = rest;
      const last = out[out.length - 1];
      // Covered stretches side by side stand for one, so their number tells nothing either.
      if (!(last?.text === REDACTED && last.redacted)) out.push({ ...look, object: undefined, text: REDACTED, redacted: true });
      continue;
    }
    out.push(rest);
  }
  return normaliseRuns(out.map(({ redacted: _x, ...run }) => run));
}

/**
 * The document as a copy to share: covered text replaced by blocks, tracked deletions and comments gone,
 * insertions kept as plain text. The document itself is left as it is.
 * @param {Object[]} [outside] texts of `outsideTexts` to cover as well
 */
export function redactedCopy(json, outside = []) {
  const copy = structuredClone(json);
  // What stands outside the text is covered whole, where the person said so.
  for (const { path } of outside) {
    const holder = path.slice(0, -1).reduce((o, key) => o?.[key], copy);
    if (typeof holder?.[path.at(-1)] === 'string') holder[path.at(-1)] = REDACTED;
  }
  // The versions kept in the file are the whole document as it was, nothing covered.
  delete copy.versions;
  const hidden = [];
  const covered = new Set();
  const fields = [];
  const coveredWords = [];
  for (const block of copy.blocks ?? []) {
    for (const runs of [block.runs, block.caption, ...(itemsOf(block) ?? []).map((item) => item.runs)]) {
      hiddenWords(runs, hidden);
      // Words only taken out may be ordinary ones, and stay elsewhere.
      hiddenWords(runs, coveredWords, (run) => run.redact);
      eachRun(runs, (run) => {
        if (!run.redact && !run.del) return;
        if (run.object?.type === 'drawing') covered.add(run.object.id);
        if (run.object?.type === 'field' && run.object.field === 'user') fields.push(run.object.name);
      });
    }
  }
  for (const block of copy.blocks ?? []) {
    if (Array.isArray(block.runs)) block.runs = cleanRuns(block.runs, hidden);
    if (Array.isArray(block.caption)) block.caption = cleanRuns(block.caption, hidden);
    for (const item of itemsOf(block) ?? []) cleanCell(item, hidden);
  }
  // A drawing standing in the line as a character goes with the text it was covered in.
  if (covered.size && copy.drawings) copy.drawings = copy.drawings.filter((d) => !covered.has(d.id));
  // A covered user field has its value in a list of its own, which other places may show too.
  for (const name of fields) if (copy.userFields?.[name] !== undefined) copy.userFields[name] = REDACTED;
  const words = [...new Set([...coveredWords, ...fields.map((name) => json.userFields?.[name]).filter((v) => String(v ?? '').trim().length > 1).map((v) => String(v).trim().toLowerCase())])].sort((a, b) => b.length - a.length);
  if (words.length) {
    // What was covered in the text goes from the headers, the drawn shapes and the watermark as well.
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
    if (copy.page) for (const key of ['running', 'watermark']) if (copy.page[key]) copy.page[key] = coverWords(copy.page[key], pattern);
    for (const key of ['drawings', 'userFields']) if (copy[key]) copy[key] = coverWords(copy[key], pattern);
    for (const block of copy.blocks ?? []) for (const key of ['alt', 'description', 'title']) if (typeof block[key] === 'string') block[key] = coverWords(block[key], pattern);
  }
  if (copy.review) copy.review = { recording: false, protect: null };
  return copy;
}

/** Every text a drawing, a header or a watermark holds, with the covered words taken out of it; names, addresses and colours that hold none stay. */
function coverWords(value, pattern) {
  if (typeof value === 'string') return value.replace(pattern, REDACTED);
  if (Array.isArray(value)) return value.map((v) => coverWords(v, pattern));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, STRUCTURE.has(key) ? v : coverWords(v, pattern)]));
}
/** What says how something is made, which must stay as it is whatever is covered. */
const STRUCTURE = new Set(['id', 'kind', 'shape', 'type', 'resource', 'anchor', 'block', 'color', 'fill', 'stroke', 'font', 'align', 'field']);

/**
 * The texts that stand outside the document's own, where nothing can be marked: headers, footers, the watermark, drawn shapes and what pictures say of themselves.
 * @returns {{where: string, text: string, path: (string|number)[], sensitive: boolean}[]}
 */
export function outsideTexts(json, kinds = undefined) {
  const out = [];
  const add = (where, path) => {
    const text = path.reduce((o, key) => o?.[key], json);
    if (typeof text === 'string' && text.trim() && !/^[\s\d/|.-]*(?:\{pages?\}[\s\d/|.-]*)+$/.test(text)) out.push({ where, text, path, sensitive: findSensitive(text, kinds).length > 0 });
  };
  const names = { default: '', first: ' of the first page', even: ' of the even pages' };
  for (const part of ['header', 'footer']) for (const which of Object.keys(names)) add(`${part === 'header' ? 'Header' : 'Footer'}${names[which]}`, ['page', 'running', part, which, 'text']);
  add('Watermark', ['page', 'watermark', 'text']);
  const shapes = (list, path) => (list ?? []).forEach((o, i) => {
    for (const [key, where] of [['text', 'Shape'], ['name', 'Name of a shape'], ['title', 'Title of a shape'], ['description', 'Description of a shape']]) add(where, [...path, i, key]);
    shapes(o.children, [...path, i, 'children']);
  });
  shapes(json.drawings, ['drawings']);
  (json.blocks ?? []).forEach((block, i) => { if (block.kind === 'image') for (const key of ['alt', 'title', 'description']) add('What a picture says of itself', ['blocks', i, key]); });
  return out.slice(0, 200);
}

/** How many stretches are covered in a document. */
export function redactedCount(model) {
  let count = 0;
  const visit = (runs) => {
    let open = false;
    for (const run of runs ?? []) {
      if (run.redact && !open) count += 1;
      open = Boolean(run.redact);
      if (open) continue;
      if (run.object?.type === 'note') visit(run.object.runs);
      if (run.object?.type === 'table') for (const row of run.object.rows) for (const cell of row.cells) visit(cell.runs);
    }
  };
  for (const c of containers(model)) visit(runsAt(model, c));
  for (const block of model.blocks) if (Array.isArray(block.caption)) visit(block.caption);
  return count;
}
