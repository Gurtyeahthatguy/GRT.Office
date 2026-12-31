/** Active content taken out of a PDF being saved: scripts and programs always, files and links that lead outside when a clean copy is asked for. */

import { PDFDocument, PDFName, PDFDict, PDFArray, PDFRef, PDFStream, PDFString, PDFHexString, StandardFonts } from '../vendor/pdf-lib.esm.js';
import { stripMetadata } from './core/metadata.js';
import { drawWords, wordsLeft, pagePoint, seenPoint } from './operations.js';

/** Actions that run something: never kept. */
const RUNS = new Set(['JavaScript', 'Launch', 'Rendition', 'RichMediaExecute']);
/** Actions that lead outside the file: left out of a clean copy. */
const OUTSIDE = new Set(['URI', 'GoToR', 'GoToE', 'SubmitForm', 'ImportData']);
/** Annotations that carry a file or media: left out of a clean copy. */
const CARRIES = new Set(['FileAttachment', 'Sound', 'Movie', 'Screen', 'RichMedia', '3D']);

const name = (doc, dict, key) => {
  const value = doc.context.lookup(dict.get(PDFName.of(key)));
  return value instanceof PDFName ? value.decodeText() : null;
};

/**
 * Takes active content out of a document whose pages are all in place.
 * @param {import('pdf-lib').PDFDocument} doc
 * @param {{clean?: boolean}} [options] clean also takes out attached files and links that lead outside
 * @returns {{scripts: number, links: number, files: number}} what was taken out
 */
export function removeActiveContent(doc, { clean = false } = {}) {
  const count = { scripts: 0, links: 0, files: 0 };
  const lookup = (value) => doc.context.lookup(value);

  /** Whether an action, and every action it leads on to, may stay; one that may not is counted. */
  const allowed = (action, seen = new Set()) => {
    const dict = lookup(action);
    if (!(dict instanceof PDFDict) || seen.has(dict)) return true;
    seen.add(dict);
    const kind = name(doc, dict, 'S');
    if (RUNS.has(kind)) { count.scripts += 1; return false; }
    if (clean && OUTSIDE.has(kind)) { count.links += 1; return false; }
    const next = lookup(dict.get(PDFName.of('Next')));
    const following = next instanceof PDFArray ? next.asArray() : next ? [next] : [];
    return following.every((each) => allowed(each, seen));
  };

  /** An additional-actions dictionary is a list of events that run something: all of it goes. */
  const dropAdditional = (dict) => {
    if (dict.has(PDFName.of('AA'))) { dict.delete(PDFName.of('AA')); count.scripts += 1; }
  };

  const catalog = doc.catalog;
  dropAdditional(catalog);
  const opening = lookup(catalog.get(PDFName.of('OpenAction')));
  if (opening instanceof PDFDict && !allowed(opening)) catalog.delete(PDFName.of('OpenAction'));
  const names = lookup(catalog.get(PDFName.of('Names')));
  if (names instanceof PDFDict) {
    if (names.has(PDFName.of('JavaScript'))) { names.delete(PDFName.of('JavaScript')); count.scripts += 1; }
    if (clean && names.has(PDFName.of('EmbeddedFiles'))) { names.delete(PDFName.of('EmbeddedFiles')); count.files += 1; }
  }
  const form = lookup(catalog.get(PDFName.of('AcroForm')));
  if (form instanceof PDFDict) {
    // XFA forms carry their own scripts.
    if (form.has(PDFName.of('XFA'))) { form.delete(PDFName.of('XFA')); count.scripts += 1; }
    const fields = lookup(form.get(PDFName.of('Fields')));
    const walk = (list, depth = 0) => {
      if (!(list instanceof PDFArray) || depth > 32) return;
      for (const each of list.asArray()) {
        const field = lookup(each);
        if (!(field instanceof PDFDict)) continue;
        dropAdditional(field);
        walk(lookup(field.get(PDFName.of('Kids'))), depth + 1);
      }
    };
    walk(fields);
  }

  // Bookmarks can run an action when chosen.
  const outlines = lookup(catalog.get(PDFName.of('Outlines')));
  const seenItems = new Set();
  const visit = (item, depth = 0) => {
    for (let node = lookup(item); node instanceof PDFDict && !seenItems.has(node) && depth < 64; node = lookup(node.get(PDFName.of('Next')))) {
      seenItems.add(node);
      const action = node.get(PDFName.of('A'));
      if (action && !allowed(action)) node.delete(PDFName.of('A'));
      visit(node.get(PDFName.of('First')), depth + 1);
    }
  };
  if (outlines instanceof PDFDict) visit(outlines.get(PDFName.of('First')));

  for (const page of doc.getPages()) {
    dropAdditional(page.node);
    const annots = lookup(page.node.get(PDFName.of('Annots')));
    if (!(annots instanceof PDFArray)) continue;
    const kept = [];
    for (const entry of annots.asArray()) {
      const annot = lookup(entry);
      if (!(annot instanceof PDFDict)) continue;
      const subtype = name(doc, annot, 'Subtype');
      if (clean && CARRIES.has(subtype)) { count.files += 1; continue; }
      dropAdditional(annot);
      const action = annot.get(PDFName.of('A'));
      if (action && !allowed(action)) {
        // A link with nothing left to do goes; any other annotation keeps its look.
        if (subtype === 'Link') continue;
        annot.delete(PDFName.of('A'));
      }
      kept.push(entry);
    }
    if (kept.length !== annots.size()) page.node.set(PDFName.of('Annots'), doc.context.obj(kept));
  }
  // Files can hang from any part of a document, not only from its list of attachments.
  if (clean) eachDict(doc, (dict) => { if (dict.has(PDFName.of('AF'))) { dict.delete(PDFName.of('AF')); count.files += 1; } });
  return count;
}

/** Calls back with every dictionary of the document, those written inside others included. */
function eachDict(doc, visit) {
  const walk = (value, depth) => {
    if (depth > 32) return;
    if (value instanceof PDFStream) walk(value.dict, depth);
    else if (value instanceof PDFDict) {
      visit(value);
      for (const [, each] of value.entries()) walk(each, depth + 1);
    } else if (value instanceof PDFArray) for (const each of value.asArray()) walk(each, depth + 1);
  };
  for (const [, value] of doc.context.enumerateIndirectObjects()) walk(value, 0);
}

/** Pages, pictures and passages carry metadata of their own, and private data of the program that made them, beside the document's. */
export function stripPartMetadata(doc) {
  eachDict(doc, (dict) => {
    if (doc.context.lookup(dict.get(PDFName.of('Metadata'))) instanceof PDFStream) dict.delete(PDFName.of('Metadata'));
    for (const key of ['PieceInfo', 'LastModified']) dict.delete(PDFName.of(key));
  });
}

const HIDDEN = 'GRTHidden';

/** Marks the layers a PDF keeps hidden, whose list stays behind when its pages are copied. */
export function markLayers(doc) {
  const { context } = doc;
  const properties = context.lookup(doc.catalog.get(PDFName.of('OCProperties')));
  if (!(properties instanceof PDFDict)) return;
  const layers = (holder, key) => {
    const list = holder instanceof PDFDict ? context.lookup(holder.get(PDFName.of(key))) : null;
    return list instanceof PDFArray ? list.asArray().map((ref) => context.lookup(ref)).filter((layer) => layer instanceof PDFDict) : [];
  };
  const usual = context.lookup(properties.get(PDFName.of('D')));
  const shown = new Set(layers(usual, 'ON'));
  const hidden = usual instanceof PDFDict && name(doc, usual, 'BaseState') === 'OFF'
    ? layers(properties, 'OCGs').filter((layer) => !shown.has(layer)) : layers(usual, 'OFF');
  for (const layer of hidden) layer.set(PDFName.of(HIDDEN), PDFName.of('Yes'));
}

/** Lists the layers copied with the pages, those marked still hidden: without a list every layer shows. */
export function listLayers(doc) {
  const { context } = doc;
  const all = [];
  const off = [];
  for (const [ref, value] of context.enumerateIndirectObjects()) {
    if (!(value instanceof PDFDict) || name(doc, value, 'Type') !== 'OCG') continue;
    all.push(ref);
    if (value.has(PDFName.of(HIDDEN))) { off.push(ref); value.delete(PDFName.of(HIDDEN)); }
  }
  if (all.length) doc.catalog.set(PDFName.of('OCProperties'), context.obj({ OCGs: all, D: { Order: all, OFF: off } }));
}

/**
 * Gives the links of some pages the place itself where they give its name, since the list of names is not copied with a page.
 * @param {import('pdf-lib').PDFPage[]} pages
 * @returns {(value: any) => ?PDFArray} the place a destination leads to, written out or by name
 */
export function placeNamedLinks(doc, pages) {
  const { context } = doc;
  const nameOf = (value) => {
    if (value instanceof PDFName) return value.decodeText();
    return value instanceof PDFString || value instanceof PDFHexString ? String.fromCharCode(...value.asBytes()) : null;
  };
  let places = null;
  const read = () => {
    places = new Map();
    const add = (key, value) => {
      const found = context.lookup(value);
      const place = found instanceof PDFDict ? context.lookup(found.get(PDFName.of('D'))) : found;
      if (key !== null && place instanceof PDFArray && !places.has(key)) places.set(key, place);
    };
    const old = context.lookup(doc.catalog.get(PDFName.of('Dests')));
    if (old instanceof PDFDict) for (const [key, value] of old.entries()) add(nameOf(key), value);
    const names = context.lookup(doc.catalog.get(PDFName.of('Names')));
    const seen = new Set();
    const stack = [names instanceof PDFDict ? context.lookup(names.get(PDFName.of('Dests'))) : null];
    while (stack.length) {
      const node = stack.pop();
      if (!(node instanceof PDFDict) || seen.has(node)) continue;
      seen.add(node);
      const kids = context.lookup(node.get(PDFName.of('Kids')));
      if (kids instanceof PDFArray) for (const kid of kids.asArray()) stack.push(context.lookup(kid));
      const list = context.lookup(node.get(PDFName.of('Names')));
      if (list instanceof PDFArray) for (let i = 0; i + 1 < list.size(); i += 2) add(nameOf(context.lookup(list.get(i))), list.get(i + 1));
    }
  };
  const place = (holder, key) => {
    const wanted = nameOf(context.lookup(holder.get(PDFName.of(key))));
    if (wanted === null) return;
    if (!places) read();
    if (places.has(wanted)) holder.set(PDFName.of(key), places.get(wanted).clone(context));
  };
  for (const page of pages) {
    const annots = context.lookup(page.node.get(PDFName.of('Annots')));
    for (const entry of annots instanceof PDFArray ? annots.asArray() : []) {
      const annot = context.lookup(entry);
      if (!(annot instanceof PDFDict)) continue;
      place(annot, 'Dest');
      const action = context.lookup(annot.get(PDFName.of('A')));
      if (action instanceof PDFDict && name(doc, action, 'S') === 'GoTo') place(action, 'D');
    }
  }
  return (value) => {
    if (value instanceof PDFArray) return value;
    const wanted = nameOf(value);
    if (wanted === null) return null;
    if (!places) read();
    return places.get(wanted) ?? null;
  };
}

/**
 * Deletes every object no longer reached from the document's catalog or information,
 * so nothing taken out of a page is still written to the file.
 * @param {import('pdf-lib').PDFDocument} doc
 * @returns {number} objects deleted
 */
export function dropUnreachable(doc) {
  const { context } = doc;
  const reached = new Set();
  const stack = [context.trailerInfo.Root, context.trailerInfo.Info];
  while (stack.length) {
    const value = stack.pop();
    if (value instanceof PDFRef) {
      const key = value.toString();
      if (reached.has(key)) continue;
      reached.add(key);
      stack.push(context.lookup(value));
    } else if (value instanceof PDFDict) {
      for (const [, each] of value.entries()) stack.push(each);
    } else if (value instanceof PDFArray) {
      stack.push(...value.asArray());
    } else if (value instanceof PDFStream) {
      stack.push(value.dict);
    }
  }
  let deleted = 0;
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reached.has(ref.toString())) { context.delete(ref); deleted += 1; }
  }
  return deleted;
}

/**
 * Points links at the pages of this document: copying a page that links to a page copies that page a second time,
 * outside the page list, with everything it carried. A link to a page that was not kept goes.
 * @param {import('pdf-lib').PDFDocument} doc
 * @returns {number} links that lost their page
 */
export function relinkPages(doc) {
  const { context } = doc;
  const pages = doc.getPages();
  const inTree = new Set(pages.map((page) => page.ref.toString()));
  // A second copy shares the content, the resources and the annotations of the page it copies.
  const lookOf = (node) => ['Contents', 'Resources', 'Annots'].map((key) => node.get(PDFName.of(key))?.toString() ?? '').join('|');
  const byLook = new Map(pages.map((page) => [lookOf(page.node), page.ref]));
  const target = (ref) => {
    if (!(ref instanceof PDFRef) || inTree.has(ref.toString())) return ref;
    const node = context.lookup(ref);
    if (!(node instanceof PDFDict) || name(doc, node, 'Type') !== 'Page') return ref;
    return byLook.get(lookOf(node)) ?? null;
  };
  /** Fixes a destination in place; false when its page is gone. */
  const fix = (holder, key) => {
    const dest = context.lookup(holder.get(PDFName.of(key)));
    if (!(dest instanceof PDFArray) || dest.size() === 0) return true;
    const ref = target(dest.get(0));
    if (ref === null) return false;
    dest.set(0, ref);
    return true;
  };
  let lost = 0;
  for (const page of pages) {
    const annots = context.lookup(page.node.get(PDFName.of('Annots')));
    if (!(annots instanceof PDFArray)) continue;
    const kept = [];
    for (const entry of annots.asArray()) {
      const annot = context.lookup(entry);
      if (!(annot instanceof PDFDict)) continue;
      if (annot.has(PDFName.of('P'))) annot.set(PDFName.of('P'), page.ref);
      let ok = fix(annot, 'Dest');
      for (let action = context.lookup(annot.get(PDFName.of('A'))), steps = 0; ok && action instanceof PDFDict && steps < 32; steps += 1) {
        if (name(doc, action, 'S') === 'GoTo') ok = fix(action, 'D');
        action = context.lookup(action.get(PDFName.of('Next')));
      }
      if (ok) kept.push(entry); else lost += 1;
    }
    if (kept.length !== annots.size()) page.node.set(PDFName.of('Annots'), context.obj(kept));
  }
  return lost;
}

/**
 * Cuts what still leads from a page kept to what was taken out: the groups of a form, the threads of articles,
 * the pop-ups and replies of notes, and the second copies of pages they all lead to.
 * @param {import('pdf-lib').PDFDocument} doc
 */
export function cutLooseEnds(doc) {
  const { context } = doc;
  const N = (key) => PDFName.of(key);
  const pages = doc.getPages();
  const inTree = new Set(pages.map((page) => page.ref.toString()));
  const alive = new Set();
  for (const page of pages) {
    // The beads of an article lead from page to page, and the list of articles itself is not kept.
    page.node.delete(N('B'));
    const annots = context.lookup(page.node.get(N('Annots')));
    for (const entry of annots instanceof PDFArray ? annots.asArray() : []) {
      const annot = context.lookup(entry);
      if (annot instanceof PDFDict) alive.add(annot);
    }
  }
  const groups = new Set();
  for (const annot of [...alive]) {
    for (const key of ['Popup', 'IRT', ...(name(doc, annot, 'Subtype') === 'Popup' ? ['Parent'] : [])]) {
      if (annot.has(N(key)) && !alive.has(context.lookup(annot.get(N(key))))) annot.delete(N(key));
    }
    for (let field = context.lookup(annot.get(N('Parent'))); field instanceof PDFDict && !alive.has(field) && !groups.has(field); field = context.lookup(field.get(N('Parent')))) groups.add(field);
  }
  for (const group of groups) {
    const list = context.lookup(group.get(N('Kids')));
    if (list instanceof PDFArray) group.set(N('Kids'), context.obj(list.asArray().filter((kid) => { const field = context.lookup(kid); return alive.has(field) || groups.has(field); })));
  }
  for (const [ref, value] of context.enumerateIndirectObjects()) {
    if (value instanceof PDFDict && name(doc, value, 'Type') === 'Page' && !inTree.has(ref.toString())) context.delete(ref);
  }
}

/** The recognised words of a page that no redaction covers. */
export function recognisedWords(step, seen) {
  const ocr = step?.marks?.find((m) => m.type === 'ocr');
  return ocr && seen ? wordsLeft(ocr.words, step.marks, seen, seen.rotation + step.rotation) : [];
}

/** Whether a word's middle is on the page drawn: one cropped away is not written beside the picture. */
function onPage(word, seen, onto) {
  const [x, y] = seenPoint(onto.box, onto.rotation, ...pagePoint(seen.box, seen.rotation, word.x + word.w / 2, word.y + word.h / 2));
  return x >= 0 && x <= 1 && y >= 0 && y <= 1;
}

/**
 * A PDF made only of pictures of pages: nothing hidden in the original survives, only what is seen.
 * @param {{bytes: Uint8Array, width: number, height: number, words?: Object[], seen?: Object, onto?: Object}[]} pictures JPEG pages, sizes in points;
 *   recognised words with the box and turn of the page they were read from, and of the page the picture was drawn from
 * @returns {Promise<Uint8Array>}
 */
export async function picturePdf(pictures) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  let font = null;
  for (const picture of pictures) {
    const page = doc.addPage([picture.width, picture.height]);
    const image = await doc.embedJpg(picture.bytes);
    page.drawImage(image, { x: 0, y: 0, width: picture.width, height: picture.height });
    if (picture.words?.length && picture.seen && picture.onto) {
      font ??= await doc.embedFont(StandardFonts.Helvetica);
      drawWords(page, font, picture.words.filter((word) => onPage(word, picture.seen, picture.onto)), picture.seen, picture.onto);
    }
  }
  stripMetadata(doc);
  return doc.save({ useObjectStreams: true, addDefaultPage: false });
}
