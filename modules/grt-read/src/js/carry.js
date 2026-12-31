/** What belongs to a PDF as a whole and is not copied with its pages: the form, bookmarks, page labels, language and attached files. */

import { PDFDict, PDFArray, PDFName, PDFNumber, PDFRef, PDFString, PDFHexString } from '../vendor/pdf-lib.esm.js';

const N = (key) => PDFName.of(key);
const MAX_ITEMS = 20000;
const MAX_DEPTH = 32;

const textOf = (value) => (value instanceof PDFString || value instanceof PDFHexString || value instanceof PDFName ? value.decodeText() : null);
const inside = (doc, holder, key, Kind) => {
  const value = holder instanceof PDFDict ? doc.context.lookup(holder.get(N(key))) : null;
  return value instanceof Kind ? value : null;
};

/** The pairs of a tree of names or numbers. */
function pairs(doc, root, key) {
  const out = [];
  const seen = new Set();
  const stack = [root];
  while (stack.length && out.length < MAX_ITEMS) {
    const node = stack.pop();
    if (!(node instanceof PDFDict) || seen.has(node)) continue;
    seen.add(node);
    const list = inside(doc, node, key, PDFArray)?.asArray() ?? [];
    for (let i = 0; i + 1 < list.length; i += 2) out.push([doc.context.lookup(list[i]), list[i + 1]]);
    stack.push(...(inside(doc, node, 'Kids', PDFArray)?.asArray() ?? []).map((kid) => doc.context.lookup(kid)).reverse());
  }
  return out;
}

/**
 * @param {import('pdf-lib').PDFDocument} output whose pages are all in place
 * @param {{doc: import('pdf-lib').PDFDocument, copier: Object, places: Map<number, number>}[]} parts each source, what copied its pages, and the first place in the output of each page of it kept
 * @param {{files?: boolean, words?: boolean}} keep files: attached files; words: bookmarks, which repeat what a page says
 */
export function carryOver(output, parts, { files = true, words = true } = {}) {
  const lang = parts.map(({ doc }) => textOf(doc.context.lookup(doc.catalog.get(N('Lang'))))).find(Boolean);
  if (lang) output.catalog.set(N('Lang'), PDFHexString.fromText(lang));
  if (words) bookmarks(output, parts);
  if (files) attachments(output, parts);
}

/** What a save that keeps neither would leave behind of these sources. */
export function leftBehind(parts) {
  const of = (doc, key) => inside(doc, doc.catalog, key, PDFDict);
  return {
    bookmarks: parts.some(({ doc }) => doc.context.lookup(of(doc, 'Outlines')?.get(N('First'))) instanceof PDFDict),
    files: parts.reduce((n, { doc }) => n + pairs(doc, inside(doc, of(doc, 'Names'), 'EmbeddedFiles', PDFDict), 'Names').length, 0),
  };
}

/** Bookmarks made again, each leading to its page where that now is; one whose page is gone stays only to hold others. */
function bookmarks(output, parts) {
  const { context } = output;
  const pages = output.getPages();
  let count = 0;
  const build = (part, first, depth) => {
    const { doc, places } = part;
    const items = [];
    const seen = new Set();
    for (let node = doc.context.lookup(first); node instanceof PDFDict && !seen.has(node) && depth < MAX_DEPTH && count < MAX_ITEMS; node = doc.context.lookup(node.get(N('Next')))) {
      seen.add(node);
      count += 1;
      const action = inside(doc, node, 'A', PDFDict);
      const kind = textOf(doc.context.lookup(action?.get(N('S'))));
      const goal = part.place(doc.context.lookup(node.get(N('Dest')) ?? (kind === 'GoTo' ? action.get(N('D')) : undefined)));
      // Some programs write the number of the page instead of the page.
      const page = goal?.get(0);
      const index = page instanceof PDFNumber ? page.asNumber() : page ? doc.getPages().findIndex((each) => each.ref === page) : -1;
      const kids = build(part, node.get(N('First')), depth + 1);
      const made = context.obj({ Title: PDFHexString.fromText(textOf(doc.context.lookup(node.get(N('Title')))) ?? '') });
      for (const key of ['C', 'F']) if (node.has(N(key))) made.set(N(key), part.copier.copy(doc.context.lookup(node.get(N(key)))));
      if (places.has(index)) made.set(N('Dest'), context.obj([pages[places.get(index)].ref, ...goal.asArray().slice(1).map((v) => doc.context.lookup(v)).map((v) => v?.clone?.() ?? null)]));
      else if (kind === 'URI') made.set(N('A'), context.obj({ S: 'URI', URI: PDFString.of(textOf(doc.context.lookup(action.get(N('URI')))) ?? '') }));
      else if (!kids.length) continue;
      items.push({ made, ref: context.register(made), kids, open: (doc.context.lookup(node.get(N('Count')))?.asNumber?.() ?? 0) > 0 });
    }
    return items;
  };
  /** Ties a list of items together under their parent; the number that shows when it is open. */
  const tie = (items, parent, holder) => {
    if (!items.length) return 0;
    let shown = items.length;
    items.forEach((item, i) => {
      item.made.set(N('Parent'), parent);
      if (i > 0) item.made.set(N('Prev'), items[i - 1].ref);
      if (i + 1 < items.length) item.made.set(N('Next'), items[i + 1].ref);
      const below = tie(item.kids, item.ref, item.made);
      if (below) item.made.set(N('Count'), PDFNumber.of(item.open ? below : -below));
      if (item.open) shown += below;
    });
    holder.set(N('First'), items[0].ref);
    holder.set(N('Last'), items[items.length - 1].ref);
    return shown;
  };
  const items = parts.flatMap((part) => build(part, inside(part.doc, part.doc.catalog, 'Outlines', PDFDict)?.get(N('First')), 0));
  if (!items.length) return;
  const root = context.obj({ Type: 'Outlines' });
  const ref = context.register(root);
  root.set(N('Count'), PDFNumber.of(tie(items, ref, root)));
  output.catalog.set(N('Outlines'), ref);
}

/** The label each page had, as rules that start at every page where the count breaks. */
export function carryLabels(output, parts, plan) {
  const rules = parts.map(({ doc }) => {
    const root = inside(doc, doc.catalog, 'PageLabels', PDFDict);
    return root ? pairs(doc, root, 'Nums').map(([at, rule]) => ({ at: at?.asNumber?.() ?? 0, rule: doc.context.lookup(rule) })).sort((a, b) => a.at - b.at) : null;
  });
  if (rules.every((list) => !list?.length)) return;
  const nums = [];
  let last = null;
  plan.forEach((step, position) => {
    const at = parts.findIndex((part) => part.sourceId === step.sourceId);
    const found = rules[at]?.filter((r) => r.at <= step.originalIndex).at(-1);
    const { doc } = parts[at];
    const get = (key) => (found?.rule instanceof PDFDict ? doc.context.lookup(found.rule.get(N(key))) : undefined);
    const label = found
      ? { style: textOf(get('S')), prefix: textOf(get('P')) ?? '', number: (get('St')?.asNumber?.() ?? 1) + step.originalIndex - found.at }
      : { style: 'D', prefix: '', number: position + 1 };
    if (!last || last.style !== label.style || last.prefix !== label.prefix || label.number !== last.number + 1) {
      const rule = output.context.obj({ St: Math.max(1, label.number) });
      if (label.style) rule.set(N('S'), N(label.style));
      if (label.prefix) rule.set(N('P'), PDFHexString.fromText(label.prefix));
      nums.push(PDFNumber.of(position), rule);
    }
    last = label;
  });
  output.catalog.set(N('PageLabels'), output.context.obj({ Nums: nums }));
}

/** Attached files, without the dates written beside them; two with one name keep both. */
function attachments(output, parts) {
  const list = new Map();
  for (const { doc, copier } of parts) {
    const names = inside(doc, doc.catalog, 'Names', PDFDict);
    for (const [name, spec] of pairs(doc, inside(doc, names, 'EmbeddedFiles', PDFDict), 'Names')) {
      let key = textOf(name) ?? 'file';
      for (let n = 2; list.has(key); n += 1) key = `${textOf(name)} (${n})`;
      const copy = output.context.lookup(copier.copy(spec));
      if (!(copy instanceof PDFDict)) continue;
      const params = [...(inside(output, copy, 'EF', PDFDict)?.values() ?? [])].map((file) => output.context.lookup(output.context.lookup(file)?.dict?.get(N('Params'))));
      for (const each of params) if (each instanceof PDFDict) for (const date of ['CreationDate', 'ModDate']) each.delete(N(date));
      list.set(key, output.context.register(copy));
    }
  }
  if (!list.size) return;
  const sorted = [...list].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([key, ref]) => [PDFHexString.fromText(key), ref]);
  output.catalog.set(N('Names'), output.context.obj({ EmbeddedFiles: { Names: sorted } }));
}

/**
 * The form of the pages kept: its fields are the ones their boxes belong to. A place signed is left out, since the copy carries no signature.
 * Called when the pages are as they will be written, so a field covered by a redaction is not among them.
 */
export function carryForm(output, parts) {
  const { context } = output;
  const roots = new Map();
  for (const page of output.getPages()) {
    for (const entry of inside(output, page.node, 'Annots', PDFArray)?.asArray() ?? []) {
      const annot = context.lookup(entry);
      if (!(annot instanceof PDFDict) || textOf(context.lookup(annot.get(N('Subtype')))) !== 'Widget' || !(entry instanceof PDFRef)) continue;
      let ref = entry;
      let field = annot;
      let kind = textOf(context.lookup(field.get(N('FT'))));
      for (let depth = 0; depth < MAX_DEPTH && field.get(N('Parent')) instanceof PDFRef && context.lookup(field.get(N('Parent'))) instanceof PDFDict; depth += 1) {
        ref = field.get(N('Parent'));
        field = context.lookup(ref);
        kind ??= textOf(context.lookup(field.get(N('FT'))));
      }
      if (kind === 'Sig') { field.delete(N('V')); continue; }
      roots.set(ref, field);
    }
  }
  if (!roots.size) return;
  // Two fields of one name in one form would be one field: the later is given another.
  const taken = new Set();
  for (const field of roots.values()) {
    const name = textOf(context.lookup(field.get(N('T')))) ?? '';
    let own = name;
    for (let n = 2; taken.has(own); n += 1) own = `${name}_${n}`;
    taken.add(own);
    if (own !== name) field.set(N('T'), PDFHexString.fromText(own));
  }
  const form = context.obj({ Fields: [...roots.keys()] });
  const fonts = context.obj({});
  for (const { doc, copier } of parts) {
    const old = inside(doc, doc.catalog, 'AcroForm', PDFDict);
    if (!old) continue;
    for (const key of ['DA', 'Q', 'NeedAppearances']) if (old.has(N(key)) && !form.has(N(key))) form.set(N(key), copier.copy(doc.context.lookup(old.get(N(key)))));
    for (const [key, font] of inside(doc, inside(doc, old, 'DR', PDFDict), 'Font', PDFDict)?.entries() ?? []) if (!fonts.has(key)) fonts.set(key, copier.copy(font));
  }
  form.set(N('DR'), context.obj({ Font: fonts }));
  output.catalog.set(N('AcroForm'), context.register(form));
}
