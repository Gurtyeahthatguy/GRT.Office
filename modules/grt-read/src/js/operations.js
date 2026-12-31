/** Things drawn onto pages at save time. */

import {
  PDFDocument, StandardFonts, degrees, rgb, PDFName, PDFArray, PDFDict, PDFNumber, PDFRef, PDFStream, PDFRawStream, decodePDFRawStream, PDFHexString, PDFString,
  pushGraphicsState, popGraphicsState, beginText, endText, setFontAndSize, setTextRenderingMode, TextRenderingMode,
  setCharacterSqueeze, setTextMatrix, showText, concatTransformationMatrix, drawObject,
} from '../vendor/pdf-lib.esm.js';
import { redactContent, rectsIntersect, boundsOf, multiply, REPEATS_WORDS } from './redact.js';
import { tokenize } from './content-stream.js';
import { fontMeasure } from './font-widths.js';
import { orientationOfPicture } from './core/image-metadata.js';

/**
 * Restricts each page to the visible region the user chose.
 * @param {PDFPage[]} pages
 * @param {{crop: ?Object}[]} plan
 */
export function applyCrops(pages, plan) {
  pages.forEach((page, i) => {
    const crop = plan[i]?.crop;
    if (!crop) return;

    // Fractions rather than points, so a crop set on one page size still
    // means the same thing if applied to another; of the page as seen, so what the PDF hides stays hidden.
    const box = toUserSpace(page, { x: crop.left, y: crop.top, width: 1 - crop.left - crop.right, height: 1 - crop.top - crop.bottom });
    const width = box.x2 - box.x;
    const height = box.y2 - box.y;

    if (width <= 1 || height <= 1) return;
    page.setCropBox(box.x, box.y, width, height);
  });
}

/** What of a text the standard font can write, and how many characters it cannot. */
export function writable(font, text) {
  const supported = new Set(font.getCharacterSet());
  const kept = [...text].filter((ch) => supported.has(ch.codePointAt(0)));
  return { text: kept.join(''), dropped: [...text].length - kept.length };
}

/** The characters of a text the standard font cannot write, each once. */
export async function unwritable(text) {
  const font = await (await PDFDocument.create({ updateMetadata: false })).embedFont(StandardFonts.Helvetica);
  return [...new Set(text)].filter((ch) => writable(font, ch).dropped);
}

/**
 * Draws a diagonal text watermark across every page.
 * @param {PDFDocument} doc
 * @param {PDFPage[]} pages
 * @param {{text: string, opacity: number, size: number}} config
 * @returns {Promise<number>} how many characters the standard font could not write
 */
export async function applyWatermark(doc, pages, config) {
  if (!config.text?.trim()) return 0;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const { text, dropped } = writable(font, (config.text ?? '').trim());
  if (!text.trim()) return dropped;
  const opacity = clamp(config.opacity ?? 0.18, 0.02, 1);

  for (const page of pages) {
    const { box, turn, across: width, down: height } = seenPage(page);

    // Sized to the page rather than fixed, so the same watermark reads the
    // same on A4 and on a slide.
    const size = config.size && config.size > 0
      ? config.size
      : Math.min(width, height) / Math.max(text.length, 6) * 1.6;

    const textWidth = font.widthOfTextAtSize(text, size);
    const angle = Math.atan2(height, width);

    // Centre the string on the page's diagonal.
    const x = width / 2 - (textWidth / 2) * Math.cos(angle);
    const y = height / 2 - (textWidth / 2) * Math.sin(angle);
    const [px, py] = pagePoint(box, turn, x / width, 1 - y / height);

    page.drawText(text, {
      x: px,
      y: py,
      size,
      font,
      color: rgb(0.5, 0.5, 0.5),
      opacity,
      rotate: degrees((angle * 180) / Math.PI + turn),
    });
  }
  return dropped;
}

const NUMBER_POSITIONS = ['bottom-center', 'bottom-right', 'bottom-left', 'top-center', 'top-right', 'top-left'];

/**
 * Stamps a page number onto every page.
 * @param {PDFDocument} doc
 * @param {PDFPage[]} pages
 * @param {{start: number, position: string, format: string, size: number}} config
 * @returns {Promise<number>} how many characters of the format the standard font could not write
 */
export async function applyPageNumbers(doc, pages, config) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const size = config.size && config.size > 0 ? config.size : 10;
  const start = Number.isFinite(config.start) ? config.start : 1;
  const position = NUMBER_POSITIONS.includes(config.position)
    ? config.position
    : 'bottom-center';
  const margin = 24;
  const { text: format, dropped } = writable(font, config.format ?? '{n}');

  pages.forEach((page, i) => {
    const number = start + i;
    const label = format
      .replaceAll('{n}', String(number))
      .replaceAll('{total}', String(pages.length));

    const { box, turn, across: width, down: height } = seenPage(page);
    const textWidth = font.widthOfTextAtSize(label, size);

    const x = position.endsWith('left') ? margin
      : position.endsWith('right') ? width - margin - textWidth
        : (width - textWidth) / 2;
    const y = position.startsWith('top') ? height - margin : margin - size / 2;

    const [px, py] = pagePoint(box, turn, x / width, 1 - y / height);
    page.drawText(label, { x: px, y: py, size, font, color: rgb(0, 0, 0), rotate: degrees(turn) });
  });
  return dropped;
}

/**
 * Writes metadata the user asked for, after stripping cleared everything.
 * @param {PDFDocument} doc
 * @param {Object} metadata
 */
export function applyMetadata(doc, metadata) {
  if (!metadata) return;
  const set = (value, apply) => {
    if (typeof value === 'string' && value.trim() !== '') apply(value);
  };

  set(metadata.title, (v) => doc.setTitle(v));
  set(metadata.author, (v) => doc.setAuthor(v));
  set(metadata.subject, (v) => doc.setSubject(v));
  set(metadata.creator, (v) => doc.setCreator(v));
  set(metadata.producer, (v) => doc.setProducer(v));
  if (typeof metadata.keywords === 'string' && metadata.keywords.trim() !== '') {
    doc.setKeywords(metadata.keywords.split(',').map((k) => k.trim()).filter(Boolean));
  }
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// Marks drawn on, or cut out of, pages

/** A stream's bytes unpacked, whether it came with the file or was made here, as the answers of a form are. */
const unpacked = (stream) => (stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getUnencodedContents());

/** Reads a page's content stream, whatever shape it is stored in. */
function readPageContent(doc, page) {
  const value = doc.context.lookup(page.node.get(PDFName.of('Contents')));
  const parts = value instanceof PDFArray ? value.asArray().map((item) => doc.context.lookup(item)) : [value];
  const chunks = parts.filter((part) => part instanceof PDFStream).map(unpacked);

  // Streams in an array are concatenated with whitespace between them.
  const total = chunks.reduce((sum, c) => sum + c.length + 1, 0);
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
    joined[offset] = 0x0a;
    offset += 1;
  }
  return joined;
}

/** The box a page is shown through, as the viewer takes it: the crop box within the media box. */
export function viewBox(page) {
  const { context } = page.node;
  const read = (array) => {
    if (!(array instanceof PDFArray) || array.size() !== 4) return null;
    const n = array.asArray().map((value) => context.lookup(value));
    if (!n.every((value) => value instanceof PDFNumber)) return null;
    const [x1, y1, x2, y2] = n.map((value) => value.asNumber());
    const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
    return box.width > 0 && box.height > 0 ? box : null;
  };
  const inherited = (key) => context.lookup(page.node.getInheritableAttribute(PDFName.of(key)));
  const media = read(inherited('MediaBox')) ?? { x: 0, y: 0, width: 612, height: 792 };
  const crop = read(inherited('CropBox'));
  if (!crop) return media;
  const x = Math.max(media.x, crop.x);
  const y = Math.max(media.y, crop.y);
  const width = Math.min(media.x + media.width, crop.x + crop.width) - x;
  const height = Math.min(media.y + media.height, crop.y + crop.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : media;
}

/** How far a page is turned when shown, in quarters; the viewer ignores any other angle. */
export function turnOf(page) {
  const { angle } = page.getRotation();
  return angle % 90 === 0 ? ((angle % 360) + 360) % 360 : 0;
}

/** A page as it is seen: its box, its turn, and its size across and down. */
function seenPage(page) {
  const box = viewBox(page);
  const turn = turnOf(page);
  return { box, turn, ...seenSize(box, turn) };
}

/** A rectangle in fractions of a page as seen, from its top left, as bounds in the page's own space. */
function regionOn(box, turn, rect) {
  const [ax, ay] = pagePoint(box, turn, rect.x, rect.y);
  const [bx, by] = pagePoint(box, turn, rect.x + rect.width, rect.y + rect.height);
  return { x: Math.min(ax, bx), y: Math.min(ay, by), x2: Math.max(ax, bx), y2: Math.max(ay, by) };
}

/** Converts a mark's fractional rectangle into PDF user space. */
function toUserSpace(page, rect) {
  return regionOn(viewBox(page), turnOf(page), rect);
}

/**
 * The recognised words no redaction covers.
 * @param {Object[]} marks every mark of the page
 * @param {{box: Object, rotation: number}} seen the page as it was when recognised
 * @param {number} turn how far the page is turned as the marks were drawn
 */
export function wordsLeft(words = [], marks = [], seen, turn) {
  const regions = marks.filter((m) => m.type === 'redact').map((m) => regionOn(seen.box, turn, m.rect));
  if (!regions.length) return words;
  return words.filter((w) => {
    const place = regionOn(seen.box, seen.rotation, { x: w.x, y: w.y, width: w.w, height: w.h });
    return !regions.some((region) => rectsIntersect(place, region));
  });
}

/** What of a page repeats or remembers its content outside its content stream. */
const REMEMBERS = ['Thumb', 'PieceInfo', 'Metadata', 'AF'];
/** Forms inside forms deeper than this are taken out rather than read. */
const MAX_FORMS = 16;

/** A form's own transform and box. */
function formShape(context, form) {
  const numbers = (key, count) => {
    const array = context.lookup(form.dict.get(PDFName.of(key)));
    const list = array instanceof PDFArray ? array.asArray().map((v) => context.lookup(v)).map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN)) : [];
    return list.length === count && list.every(Number.isFinite) ? list : null;
  };
  return { matrix: numbers('Matrix', 6) ?? [1, 0, 0, 1, 0, 0], box: numbers('BBox', 4) };
}

/** A dictionary inside another, copied so a change to it touches no other page. */
function ownCopy(context, holder, key) {
  const value = context.lookup(holder.get(PDFName.of(key)));
  const copy = value instanceof PDFDict ? value.clone(context) : context.obj({});
  holder.set(PDFName.of(key), copy);
  return copy;
}

/**
 * Rewrites one stream, of a page or of a form, without what the regions cover.
 * @param {Set<PDFRef>} taken filled with the pictures and forms no longer drawn from it
 * @returns {?{bytes: Uint8Array, removed: string[], leaked: string[], pictures: number, resources: PDFDict}} null when nothing of it is covered; pictures counts those taken out whole though only part was covered
 */
function redactStream(doc, bytes, resources, regions, taken, start, depth = 0) {
  const { context } = doc;
  const list = (key) => { const found = resources ? context.lookup(resources.get(PDFName.of(key))) : null; return found instanceof PDFDict ? found : null; };
  const fonts = new Map();
  const measured = (value) => {
    if (!fonts.has(value)) fonts.set(value, value ? fontMeasure(context, value) : null);
    return fonts.get(value);
  };
  const own = resources ? resources.clone(context) : context.obj({});
  const objects = ownCopy(context, own, 'XObject');
  const inner = { removed: [], leaked: [], pictures: 0 };
  let made = 0;
  const base = start?.ctm ?? [1, 0, 0, 1, 0, 0];

  /** A form, a mask or a tile rewritten without what the regions cover: the new stream's reference, or null when nothing of it is covered. */
  const rewritten = (form, where, state) => {
    const used = context.lookup(form.dict.get(PDFName.of('Resources')));
    const done = redactStream(doc, unpacked(form), used instanceof PDFDict ? used : resources, where, taken, state, depth + 1);
    if (!done) return null;
    inner.removed.push(...done.removed);
    inner.leaked.push(...done.leaked);
    inner.pictures += done.pictures;
    const copy = context.flateStream(done.bytes);
    for (const [key, value] of form.dict.entries()) {
      if (!['Filter', 'DecodeParms', 'Length', 'Resources', ...REMEMBERS].includes(key.decodeText())) copy.dict.set(key, value);
    }
    copy.dict.set(PDFName.of('Resources'), done.resources);
    return context.register(copy);
  };
  /** Puts a value under a name of its own in one of the lists of resources. */
  const named = (holder, value) => {
    let key;
    do { made += 1; key = `GrtRedacted${made}`; } while (holder.has(PDFName.of(key)));
    holder.set(PDFName.of(key), value);
    return key;
  };
  let masks = null;
  let lettered = false;

  const result = redactContent(bytes, regions, {
    font: (name) => measured(list('Font')?.get(PDFName.of(name ?? ''))),
    state: (name) => {
      const set = context.lookup(list('ExtGState')?.get(PDFName.of(name ?? '')));
      const font = set instanceof PDFDict ? context.lookup(set.get(PDFName.of('Font'))) : null;
      return font instanceof PDFArray ? { font: measured(font.get(0)), size: context.lookup(font.get(1))?.asNumber?.() ?? 1 } : null;
    },
    mask: (name, state) => {
      const set = context.lookup(list('ExtGState')?.get(PDFName.of(name ?? '')));
      const soft = set instanceof PDFDict ? context.lookup(set.get(PDFName.of('SMask'))) : null;
      const group = soft instanceof PDFDict ? context.lookup(soft.get(PDFName.of('G'))) : null;
      if (!(group instanceof PDFStream)) return null;
      const { matrix, box } = formShape(context, group);
      const ctm = multiply(matrix, state.ctm);
      if (box && !regions.some((region) => rectsIntersect(boundsOf(ctm, box), region))) return null;
      const ref = depth >= MAX_FORMS ? undefined : rewritten(group, regions, { ctm });
      if (ref === null) return null;
      const copy = set.clone(context);
      if (ref) {
        const mask = soft.clone(context);
        mask.set(PDFName.of('G'), ref);
        copy.set(PDFName.of('SMask'), mask);
      } else copy.set(PDFName.of('SMask'), PDFName.of('None'));
      masks ??= ownCopy(context, own, 'ExtGState');
      return { name: named(masks, copy) };
    },
    form: (name, state) => {
      const form = context.lookup(list('XObject')?.get(PDFName.of(name ?? '')));
      if (!(form instanceof PDFStream) || context.lookup(form.dict.get(PDFName.of('Subtype'))) !== PDFName.of('Form')) return null;
      const { matrix, box } = formShape(context, form);
      const ctm = multiply(matrix, state.ctm);
      if (box && !regions.some((region) => rectsIntersect(boundsOf(ctm, box), region))) return { kept: true };
      if (depth >= MAX_FORMS) return { name: null };
      const ref = rewritten(form, regions, { ...state, ctm });
      return ref ? { name: named(objects, ref) } : { kept: true };
    },
  }, start);

  // A state left behind still leads to the mask as it was.
  if (masks) for (const key of masks.keys()) if (!result.states.has(key.decodeText())) masks.delete(key);

  // A tile that writes words or shows pictures, painted anywhere: without what any of its copies would put under a box.
  let tiled = false;
  for (const [key, value] of list('Pattern')?.entries() ?? []) {
    const tile = context.lookup(value);
    if (!(tile instanceof PDFStream) || !tokenize(unpacked(tile)).some((t) => t.type === 'inline-image' || (t.type === 'operator' && ['Tj', 'TJ', "'", '"', 'Do'].includes(t.value)))) continue;
    const { matrix, box } = formShape(context, tile);
    const step = (name) => Math.abs(context.lookup(tile.dict.get(PDFName.of(name)))?.asNumber?.() ?? 0);
    const ctm = multiply(matrix, base);
    const where = depth >= MAX_FORMS ? null : tilesUnder(regions, ctm, box, step('XStep'), step('YStep'));
    if (where?.length === 0) continue;
    let ref = where ? rewritten(tile, where, { ctm }) : undefined;
    if (ref === null) continue;
    if (!ref) {
      // Copies too many to follow: the tile is left empty.
      const empty = context.flateStream('');
      for (const [k, v] of tile.dict.entries()) if (!['Filter', 'DecodeParms', 'Length', 'Resources', ...REMEMBERS].includes(k.decodeText())) empty.dict.set(k, v);
      empty.dict.set(PDFName.of('Resources'), context.obj({}));
      ref = context.register(empty);
      if (tokenize(unpacked(tile)).some((t) => t.type === 'inline-image' || (t.type === 'operator' && t.value === 'Do'))) inner.pictures += 1;
    }
    if (!tiled) ownCopy(context, own, 'Pattern');
    tiled = true;
    context.lookup(own.get(PDFName.of('Pattern'))).set(key, ref);
  }

  // A Type 3 letter is a drawing: one no longer shown here goes from the font, since it may draw the word itself.
  for (const [name, { left, gone }] of result.letters) {
    const font = name ? context.lookup(list('Font')?.get(PDFName.of(name))) : null;
    if (!(font instanceof PDFDict) || context.lookup(font.get(PDFName.of('Subtype'))) !== PDFName.of('Type3')) continue;
    const codes = [...gone].filter((code) => !left.has(code));
    if (!codes.length) continue;
    const copy = font.clone(context);
    const drawings = ownCopy(context, copy, 'CharProcs');
    const encoding = context.lookup(font.get(PDFName.of('Encoding')));
    const differences = encoding instanceof PDFDict ? context.lookup(encoding.get(PDFName.of('Differences'))) : null;
    const names = new Map();
    let code = 0;
    for (const each of differences instanceof PDFArray ? differences.asArray() : []) {
      const entry = context.lookup(each);
      if (entry instanceof PDFNumber) code = entry.asNumber(); else { names.set(code, entry); code += 1; }
    }
    const stay = new Set([...left].map((c) => names.get(c)));
    for (const c of codes) if (names.has(c) && !stay.has(names.get(c))) drawings.delete(names.get(c));
    if (!lettered) ownCopy(context, own, 'Font');
    lettered = true;
    context.lookup(own.get(PDFName.of('Font'))).set(PDFName.of(name), copy);
  }

  // A passage's properties kept apart from the stream may repeat its words too.
  const properties = list('Properties');
  let repeated = false;
  if (properties) {
    const copy = ownCopy(context, own, 'Properties');
    for (const [key, value] of properties.entries()) {
      const each = context.lookup(value);
      if (!(each instanceof PDFDict) || !REPEATS_WORDS.some((entry) => each.has(PDFName.of(entry)))) continue;
      const plain = each.clone(context);
      for (const entry of REPEATS_WORDS) plain.delete(PDFName.of(entry));
      copy.set(key, plain);
      repeated = true;
    }
  }
  if (!result.changed && !repeated && !tiled) return null;

  // What is no longer drawn from here is not named here either, or it would still be in the file.
  const drawn = new Set([...result.drawn].map((name) => PDFName.of(name ?? '')));
  for (const [key, value] of list('XObject')?.entries() ?? []) {
    if (drawn.has(key)) continue;
    objects.delete(key);
    if (value instanceof PDFRef) taken.add(value);
  }
  return { bytes: result.bytes, removed: [...inner.removed, ...result.removed], leaked: [...inner.leaked, ...result.leaked], pictures: inner.pictures + result.pictures, resources: own };
}

/** The most copies of a tile followed under the boxes of a page. */
const MAX_TILES = 2000;

/** The regions as the first copy of a tile sees them, one for each copy a region touches; null when they are too many. */
function tilesUnder(regions, ctm, box, across, down) {
  const [a, b, c, d, e, f] = ctm;
  const size = a * d - b * c;
  if (!box || !across || !down || !size) return null;
  const inverse = [d / size, -b / size, -c / size, a / size, (c * f - d * e) / size, (b * e - a * f) / size];
  const [x1, y1, x2, y2] = [Math.min(box[0], box[2]), Math.min(box[1], box[3]), Math.max(box[0], box[2]), Math.max(box[1], box[3])];
  const out = [];
  for (const region of regions) {
    // Two points wider, the margin text under a box is taken with.
    const seen = boundsOf(inverse, [region.x - 2, region.y - 2, region.x2 + 2, region.y2 + 2]);
    for (let i = Math.ceil((seen.x - x2) / across); i <= Math.floor((seen.x2 - x1) / across); i += 1) {
      for (let j = Math.ceil((seen.y - y2) / down); j <= Math.floor((seen.y2 - y1) / down); j += 1) {
        if (out.length >= MAX_TILES) return null;
        const dx = i * across * a + j * down * c;
        const dy = i * across * b + j * down * d;
        out.push({ x: region.x - dx, y: region.y - dy, x2: region.x2 - dx, y2: region.y2 - dy });
      }
    }
  }
  return out;
}

/** The names a stream draws. */
function namesDrawn(bytes) {
  return new Set(tokenize(bytes).filter((t, i, all) => t.type === 'name' && all[i + 1]?.type === 'operator' && all[i + 1].value === 'Do').map((t) => PDFName.of(t.value)));
}

/**
 * Pages often share one list of resources, so one page may name a picture only another drew:
 * each page and form that names something taken without drawing it stops naming it.
 */
function forgetTaken(doc, pages, taken) {
  const { context } = doc;
  const seen = new Set();
  const clean = (holder, read, depth) => {
    const resources = context.lookup(holder.get(PDFName.of('Resources')));
    const objects = resources instanceof PDFDict ? context.lookup(resources.get(PDFName.of('XObject'))) : null;
    if (!(objects instanceof PDFDict) || depth > MAX_FORMS) return;
    const bare = [];
    for (const [, value] of objects.entries()) {
      const form = context.lookup(value);
      if (!(form instanceof PDFStream) || context.lookup(form.dict.get(PDFName.of('Subtype'))) !== PDFName.of('Form')) continue;
      if (!form.dict.has(PDFName.of('Resources'))) bare.push(form);
      if (seen.has(form)) continue;
      seen.add(form);
      clean(form.dict, () => [unpacked(form)], depth + 1);
    }
    const named = objects.entries().filter(([, value]) => value instanceof PDFRef && taken.has(value));
    if (!named.length) return;
    const drawn = new Set([...read(), ...bare.map(unpacked)].flatMap((bytes) => [...namesDrawn(bytes)]));
    if (named.every(([key]) => drawn.has(key))) return;
    const own = resources.clone(context);
    const copy = ownCopy(context, own, 'XObject');
    for (const [key] of named) if (!drawn.has(key)) copy.delete(key);
    holder.set(PDFName.of('Resources'), own);
  };
  for (const page of pages) clean(page.node, () => [readPageContent(doc, page)], 0);
}

/** Takes the annotations over the regions off a page: each carries its own words, links, answers or look. */
function dropAnnotations(doc, page, regions) {
  const { context } = doc;
  const annots = context.lookup(page.node.get(PDFName.of('Annots')));
  if (!(annots instanceof PDFArray)) return;
  const covered = (annot) => {
    const { box } = formShape(context, { dict: { get: () => annot.get(PDFName.of('Rect')) } });
    return box !== null && regions.some((region) => rectsIntersect(boundsOf([1, 0, 0, 1, 0, 0], box), region, 0));
  };
  const entries = annots.asArray().map((entry) => ({ entry, annot: context.lookup(entry) })).filter(({ annot }) => annot instanceof PDFDict);
  const gone = new Set(entries.filter(({ annot }) => covered(annot)).map(({ annot }) => annot));
  // A pop-up or a reply goes with the note it belongs to.
  for (let more = true; more;) {
    more = false;
    for (const { annot } of entries) {
      if (gone.has(annot) || !['Parent', 'IRT'].some((key) => gone.has(context.lookup(annot.get(PDFName.of(key)))))) continue;
      gone.add(annot);
      more = true;
    }
  }
  page.node.set(PDFName.of('Annots'), context.obj(entries.filter(({ annot }) => !gone.has(annot)).map(({ entry }) => entry)));
}

/**
 * Applies highlights and redactions.
 * @returns {{redacted: number, leaked: string[]}}
 */
export function applyMarks(doc, pages, plan) {
  const summary = { redacted: 0, leaked: [], pictures: [] };
  const taken = new Set();

  pages.forEach((page, i) => {
    const marks = plan[i]?.marks;
    if (!marks || marks.length === 0) return;

    const redactions = marks.filter((m) => m.type === 'redact');
    const highlights = marks.filter((m) => m.type === 'highlight');

    if (redactions.length > 0) {
      const regions = redactions.map((m) => toUserSpace(page, m.rect));
      const resources = doc.context.lookup(page.node.getInheritableAttribute(PDFName.of('Resources')));
      const result = redactStream(doc, readPageContent(doc, page), resources instanceof PDFDict ? resources : null, regions, taken);
      if (result) {
        // Written apart from the old stream, which another page may share.
        page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(result.bytes)));
        page.node.set(PDFName.of('Resources'), result.resources);
        summary.leaked.push(...result.leaked);
        if (result.pictures) summary.pictures.push({ page: i + 1, count: result.pictures });
      }
      summary.redacted += redactions.length;
      dropAnnotations(doc, page, regions);
      for (const key of REMEMBERS) page.node.delete(PDFName.of(key));

      // Only now, with nothing left underneath, is the box drawn.
      for (const region of regions) {
        page.drawRectangle({
          x: region.x,
          y: region.y,
          width: region.x2 - region.x,
          height: region.y2 - region.y,
          color: rgb(0, 0, 0),
        });
      }
    }

    for (const mark of highlights) {
      const region = toUserSpace(page, mark.rect);
      page.drawRectangle({
        x: region.x,
        y: region.y,
        width: region.x2 - region.x,
        height: region.y2 - region.y,
        color: rgb(1, 0.92, 0.23),
        opacity: 0.35,
      });
    }
  });
  if (taken.size) forgetTaken(doc, pages, taken);

  return summary;
}

/** A colour as #rrggbb, or the fallback. */
const colourOf = (hex, fallback) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? '');
  return m ? rgb(parseInt(m[1].slice(0, 2), 16) / 255, parseInt(m[1].slice(2, 4), 16) / 255, parseInt(m[1].slice(4, 6), 16) / 255) : fallback;
};

/** The bytes of a data address. */
function bytesOfDataUrl(url) {
  const m = /^data:([\w/+.-]+);base64,(.*)$/.exec(String(url ?? ''));
  if (!m) return null;
  const binary = atob(m[2]);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return { type: m[1], bytes: out };
}

/** The size of a page as seen, in points, once its box is turned. */
export function seenSize(box, rotation) {
  const turned = (((rotation % 360) + 360) % 360) % 180 !== 0;
  return turned ? { across: box.height, down: box.width } : { across: box.width, down: box.height };
}

/** A point given as fractions of the page as seen, from its top left, placed in the page's own space. */
export function pagePoint(box, rotation, fx, fy) {
  const turn = ((rotation % 360) + 360) % 360;
  const { across, down } = seenSize(box, turn);
  const dx = fx * across;
  const dy = fy * down;
  if (turn === 90) return [box.x + dy, box.y + dx];
  if (turn === 180) return [box.x + box.width - dx, box.y + dy];
  if (turn === 270) return [box.x + box.width - dy, box.y + box.height - dx];
  return [box.x + dx, box.y + box.height - dy];
}

/** The other way: a point of the page's own space as fractions of the page as seen. */
export function seenPoint(box, rotation, ux, uy) {
  const turn = ((rotation % 360) + 360) % 360;
  const { across, down } = seenSize(box, turn);
  let dx;
  let dy;
  if (turn === 90) { dx = uy - box.y; dy = ux - box.x; } else if (turn === 180) { dx = box.x + box.width - ux; dy = uy - box.y; } else if (turn === 270) { dx = box.y + box.height - uy; dy = box.x + box.width - ux; } else { dx = ux - box.x; dy = box.y + box.height - uy; }
  return [dx / across, dy / down];
}

/**
 * Recognised words as invisible text over the picture of a page, so the page can be searched and copied from.
 * The words of one recognised line are written as one line, on its baseline, each stretched to cover its own width.
 * @param {Object[]} words boxes as fractions of the page as it was seen when recognised
 * @param {{box: Object, rotation: number}} seen that page's box and turn
 * @param {{box: Object, rotation: number}} [onto] for a page made a picture: the box and turn it was drawn from, the picture filling the page
 */
export function drawWords(page, font, words = [], seen = { box: viewBox(page), rotation: 0 }, onto = null) {
  const supported = new Set(font.getCharacterSet());
  const { across, down } = seenSize(seen.box, seen.rotation);
  const size = page.getSize();
  /** A point of the page as seen, in points from its top left, placed on this page. */
  const place = (dx, dy) => {
    let [x, y] = pagePoint(seen.box, seen.rotation, dx / across, dy / down);
    if (onto) {
      const [fx, fy] = seenPoint(onto.box, onto.rotation, x, y);
      [x, y] = [fx * size.width, size.height * (1 - fy)];
    }
    return [x, y];
  };
  const turn = seen.rotation - (onto?.rotation ?? 0);

  // Words without a line, recognised before lines were kept, each stand alone.
  const lines = new Map();
  words.forEach((word, i) => {
    const key = word.l ?? `alone-${i}`;
    if (!lines.has(key)) lines.set(key, []);
    lines.get(key).push(word);
  });

  page.setFont(font);
  const operators = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)];
  for (const line of lines.values()) {
    line.sort((p, q) => p.x - q.x);
    const first = line[0];
    // The baseline as seen, in points: the line's own, or the bottom of its first word.
    const usable = Array.isArray(first.b) && first.b.length === 4 && first.b.every(Number.isFinite);
    let [bx0, by0, bx1, by1] = usable
      ? [first.b[0] * across, first.b[1] * down, first.b[2] * across, first.b[3] * down]
      : [first.x * across, (first.y + first.h * 0.85) * down, (first.x + first.w) * across, (first.y + first.h * 0.85) * down];
    if (bx1 - bx0 < 1) { bx1 = bx0 + 1; by1 = by0; }
    let slope = (by1 - by0) / (bx1 - bx0);
    // A scan a little askew keeps each line level, at its middle height: readers join text into lines by height,
    // and a tilted line would drift into the one above. A page turned on purpose keeps its slope.
    if (Math.abs(slope) <= Math.tan((3 * Math.PI) / 180)) {
      const last = line[line.length - 1];
      const middle = ((first.x + last.x + last.w) / 2) * across;
      by0 += (middle - bx0) * slope;
      slope = 0;
    }
    const tilt = Math.atan(slope) * (180 / Math.PI);
    const heights = line.map((w) => w.h * down).sort((p, q) => p - q);
    const fontSize = Math.max(1, Math.min(500, Number.isFinite(first.lh) && first.lh > 0 ? first.lh * down * 0.8 : heights[Math.floor(heights.length / 2)]));
    // Seen with y going down, a line that falls to the right turns clockwise; on the page that is the other way.
    const radians = ((turn - tilt) * Math.PI) / 180;
    const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
    operators.push(setFontAndSize(page.fontKey, fontSize));
    line.forEach((word, k) => {
      const text = [...word.text].filter((ch) => supported.has(ch.codePointAt(0))).join('');
      if (!text) return;
      // A word and the space after it reach to the next word, so copied text keeps its spaces;
      // across a wide gap, such as between two columns, the word stops at its own end.
      const following = line[k + 1];
      const next = following && (following.x - word.x - word.w) * across < 2 * fontSize ? following : null;
      const shown = next ? `${text} ` : text;
      const target = ((next ? next.x - word.x : word.w) * across) || 1;
      const natural = font.widthOfTextAtSize(shown, fontSize) || 1;
      const dx = word.x * across;
      const [x, y] = place(dx, by0 + (dx - bx0) * slope);
      operators.push(
        setCharacterSqueeze(Math.max(1, Math.min(1000, (100 * target) / natural))),
        setTextMatrix(cos, sin, -sin, cos, x, y),
        showText(font.encodeText(shown)),
      );
    });
  }
  operators.push(endText(), popGraphicsState());
  page.pushOperators(...operators);
}

/** Where the stored corners of a picture go for each orientation a camera writes, on a square of side one. */
const HELD = [null, [1, 0, 0, 1, 0, 0], [-1, 0, 0, 1, 1, 0], [-1, 0, 0, -1, 1, 1], [1, 0, 0, -1, 0, 1],
  [0, -1, -1, 0, 1, 1], [0, -1, 1, 0, 0, 1], [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, 1, 0]];

/** A line broken to a width between words, or inside a word wider than that. */
function wrapped(font, line, size, width) {
  const fits = (text) => font.widthOfTextAtSize(text, size) <= width;
  const out = [];
  let current = '';
  for (const piece of line.split(/(?<=\s)(?=\S)/)) {
    if (fits((current + piece).trimEnd())) { current += piece; continue; }
    if (current) out.push(current.trimEnd());
    current = '';
    for (const ch of piece) {
      if (current && !fits((current + ch).trimEnd())) { out.push(current); current = ''; }
      current += ch;
    }
  }
  return [...out, current.trimEnd()];
}

/**
 * What the person added on top of the pages: notes as the sticky notes every reader shows, text and pictures drawn in.
 * @returns {Promise<{dropped: number}>} how many characters the standard font could not write
 */
export async function applyAdditions(doc, pages, plan) {
  let font = null;
  let dropped = 0;
  for (const [i, page] of pages.entries()) {
    const marks = plan[i]?.marks ?? [];
    const { box, turn, across, down } = seenPage(page);
    for (const [order, mark] of marks.entries()) {
      if (!['note', 'text', 'image', 'ocr'].includes(mark.type)) continue;
      // What was added before a box was drawn over it goes with the rest; what was put on the box after stays.
      const boxes = marks.slice(order + 1).filter((m) => m.type === 'redact').map((m) => m.rect);
      const covered = (x, y, width, height) => boxes.some((r) => rectsIntersect(
        { x, y, x2: x + width, y2: y + height }, { x: r.x, y: r.y, x2: r.x + r.width, y2: r.y + r.height }, 0,
      ));
      const { rect } = mark;
      if (mark.type === 'ocr') {
        font ??= await doc.embedFont(StandardFonts.Helvetica);
        // The words were read off the page as it was before any turn given in GRT, and before any crop.
        const seen = { box, rotation: turn - (plan[i]?.rotation ?? 0) };
        drawWords(page, font, wordsLeft(mark.words, marks, seen, turn), seen);
        continue;
      }
      if (mark.type === 'note') {
        if (covered(rect.x, rect.y, rect.width, rect.height)) continue;
        // A text annotation: its icon at the place, its words shown when it is opened.
        const region = regionOn(box, turn, { x: rect.x, y: rect.y, width: 20 / across, height: 20 / down });
        const annotation = doc.context.obj({
          Type: 'Annot', Subtype: 'Text', Rect: [region.x, region.y, region.x2, region.y2],
          Contents: PDFHexString.fromText(String(mark.text ?? '').slice(0, 10000)), Name: 'Comment', C: [1, 0.85, 0.2], F: 4,
          NM: PDFString.of(`grt-note-${i}-${Math.round(region.x)}-${Math.round(region.y)}`),
        });
        const ref = doc.context.register(annotation);
        const existing = page.node.lookup(PDFName.of('Annots'));
        if (existing instanceof PDFArray) existing.push(ref);
        else page.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
      } else if (mark.type === 'text') {
        font ??= await doc.embedFont(StandardFonts.Helvetica);
        // The standard font writes Western European letters; any other is left out and counted.
        const size = Math.max(4, Math.min(200, Number(mark.size) || 12));
        const lines = String(mark.text ?? '').split('\n').flatMap((line) => {
          const kept = writable(font, line);
          dropped += kept.dropped;
          return wrapped(font, kept.text, size, Math.max(size, rect.width * across - 4));
        });
        lines.forEach((line, k) => {
          const left = rect.x + 2 / across;
          const base = rect.y + (size * (k + 1) * 1.15) / down;
          if (covered(left, base - size / down, font.widthOfTextAtSize(line, size) / across, (1.3 * size) / down)) return;
          const [x, y] = pagePoint(box, turn, left, base);
          page.drawText(line, { x, y, size, font, color: colourOf(mark.color, rgb(0, 0, 0)), rotate: degrees(turn) });
        });
      } else if (mark.type === 'image') {
        const picture = bytesOfDataUrl(mark.image);
        if (!picture || covered(rect.x, rect.y, rect.width, rect.height)) continue;
        const embedded = picture.type === 'image/png' ? await doc.embedPng(picture.bytes) : await doc.embedJpg(picture.bytes);
        // The picture keeps its proportions inside the region drawn for it.
        const width = rect.width * across;
        const height = rect.height * down;
        // A photograph is stored as the camera was held, with a note of how to turn it, which a PDF does not read.
        const held = picture.type === 'image/png' ? 1 : orientationOfPicture(picture.bytes);
        const [wide, high] = held >= 5 ? [embedded.height, embedded.width] : [embedded.width, embedded.height];
        const scale = Math.min(width / wide, height / high);
        const w = wide * scale;
        const h = high * scale;
        const [x, y] = pagePoint(box, turn, rect.x + (width - w) / 2 / across, rect.y + (height + h) / 2 / down);
        const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
        await embedded.embed();
        page.pushOperators(
          pushGraphicsState(), concatTransformationMatrix(...multiply(HELD[held], [w * cos, w * sin, -h * sin, h * cos, x, y])),
          drawObject(page.node.newXObject('Image', embedded.ref)), popGraphicsState(),
        );
      }
    }
  }
  return { dropped };
}
