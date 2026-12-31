/** The highlights and notes kept in a PDF, read into a note: the text under each, its comment, and the page it is on. */

import { PDFDocument, PDFDict, PDFArray, PDFContext, PDFRawStream, decodePDFRawStream } from '../vendor/pdf-lib.esm.js';
import { pageGlyphs, entry, resolved, nameOf, numberOf, numbersOf, textOf } from './pdf-text.js';
import { makeBlock } from './core/editor/model.js';

/** What one PDF may cost: its size, its pages and annotations, the text kept, and what its pages unpack to in all. */
export const LIMITS = {
  fileBytes: 100 * 1024 * 1024, pages: 20_000, annotations: 5_000, visited: 50_000, perPage: 2_000, quads: 500,
  text: 10_000, title: 200, unpacked: 512 * 1024 * 1024, checks: 30_000_000, objects: 1_000_000, packed: 64 * 1024 * 1024,
};

/** Kinds that mark text, the text under them quoted. */
const MARKUP = new Set(['Highlight', 'Underline', 'StrikeOut', 'Squiggly']);
/** Kinds that are not notes a reader wrote. */
const SKIPPED = new Set(['Popup', 'Link', 'Widget', 'PrinterMark', 'TrapNet', 'Watermark', 'Screen', 'Movie', 'Sound', '3D', 'RichMedia', 'Projection']);

/** A refusal said to the person as it is. */
export class PdfRefused extends Error {}

// What pdf-lib unpacks before anything can be counted

const LATIN = new TextDecoder('latin1');
const ascii = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const [STREAM, ENDOBJ] = ['stream', 'endobj'].map(ascii);
const DELIMITERS = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
const isRegular = (b) => b > 0x20 && b < 0x7f && !DELIMITERS.has(b);
const unescaped = (raw) => raw.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const FILTERS = /^(FlateDecode|Fl|LZWDecode|LZW|RunLengthDecode|RL|ASCIIHexDecode|AHx|ASCII85Decode|A85)$/;

/** Where a run of bytes is next, from a place on. */
function find(bytes, needle, from) {
  for (let i = bytes.indexOf(needle[0], from); i !== -1 && i + needle.length <= bytes.length; i = bytes.indexOf(needle[0], i + 1)) {
    let k = 1;
    while (k < needle.length && bytes[i + k] === needle[k]) k += 1;
    if (k === needle.length) return i;
  }
  return -1;
}

/**
 * Refuses a file whose object or cross-reference streams unpack past the limit, or that holds too many objects.
 * pdf-lib unpacks those streams whole while it parses, so each is unpacked here first, by the same code, up to the limit;
 * packed data ends itself, so reading on to the end of the file measures whatever span pdf-lib takes.
 */
export function checkFile(bytes) {
  let objects = 0;
  for (let at = find(bytes, ENDOBJ, 0); at !== -1; at = find(bytes, ENDOBJ, at + ENDOBJ.length)) {
    objects += 1;
    if (objects > LIMITS.objects) throw new PdfRefused('This PDF holds more objects than GRT Notes reads.');
  }
  const scratch = PDFContext.create();
  let unpacked = 0;
  let streams = 0;
  for (let i = bytes.indexOf(0x2f); i !== -1; i = bytes.indexOf(0x2f, i + 1)) {
    let j = i + 1;
    while (j < bytes.length && j - i <= 24 && isRegular(bytes[j])) j += 1;
    const first = bytes[i + 1];
    if (j - i > 24 || j - i < 5 || (first !== 0x4f && first !== 0x58 && !bytes.subarray(i + 1, j).includes(0x23))) continue;
    const name = unescaped(LATIN.decode(bytes.subarray(i + 1, j)));
    if (name !== 'ObjStm' && name !== 'XRef') continue;

    // The stream after the name, and its dictionary from the object's start up to the stream.
    let streamAt = find(bytes, STREAM, j);
    while (streamAt > 2 && bytes[streamAt - 1] === 0x64) streamAt = find(bytes, STREAM, streamAt + 1);
    if (streamAt === -1) continue;
    streams += 1;
    if (streams > 100_000) throw new PdfRefused('This PDF holds more objects than GRT Notes reads.');
    const before = LATIN.decode(bytes.subarray(Math.max(0, i - 8192), Math.min(streamAt, j + 8192)));
    const own = before.slice(Math.max(0, before.lastIndexOf(' obj') + 1, before.lastIndexOf('\nobj') + 1));
    const count = Number(/\/N\s+(\d+)/.exec(own)?.[1] ?? 0);
    objects += Number.isSafeInteger(count) ? count : LIMITS.objects + 1;
    if (objects > LIMITS.objects) throw new PdfRefused('This PDF holds more objects than GRT Notes reads.');
    const filters = [...own.matchAll(/\/([^\s()<>[\]{}/%]+)/g)].map((m) => unescaped(m[1])).filter((n) => FILTERS.test(n));
    if (filters.length === 0) continue;

    let start = streamAt + STREAM.length;
    if (bytes[start] === 0x0d) start += 1;
    if (bytes[start] === 0x0a) start += 1;
    let size = 0;
    try {
      const stream = PDFRawStream.of(scratch.obj({ Filter: filters }), bytes.subarray(start));
      size = decodePDFRawStream(stream).getBytes(LIMITS.packed + 1).length;
    } catch {
      // What cannot be unpacked here pdf-lib cannot unpack either.
    }
    unpacked += size;
    if (size > LIMITS.packed || unpacked > LIMITS.unpacked) throw new PdfRefused('This PDF unpacks to more than GRT Notes reads.');
  }
}

// Pages and their labels

/** The pages in order, each with the resources it inherits; a tree that loops or runs too deep is cut. */
function pagesOf(context, catalog) {
  const pages = [];
  const seen = new Set();
  const walk = (node, resources, depth) => {
    if (pages.length >= LIMITS.pages || depth > 64 || !(node instanceof PDFDict) || seen.has(node)) return;
    seen.add(node);
    const own = entry(context, node, 'Resources');
    const inherited = own instanceof PDFDict ? own : resources;
    const kids = entry(context, node, 'Kids');
    if (kids instanceof PDFArray && nameOf(entry(context, node, 'Type')) !== 'Page') {
      for (const kid of kids.asArray()) {
        if (pages.length >= LIMITS.pages) break;
        walk(resolved(context, kid), inherited, depth + 1);
      }
      return;
    }
    pages.push({ dict: node, resources: inherited, contents: entry(context, node, 'Contents') });
  };
  walk(entry(context, catalog, 'Pages'), null, 0);
  return pages;
}

const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const roman = (n) => ROMAN.reduce((out, [value, letters]) => {
  let text = out;
  for (; n >= value; n -= value) text += letters;
  return text;
}, '');

/** The number a page is printed with, as the file's page labels give it: 1, iv, A-3; null when the file gives none. */
function pageLabels(context, catalog) {
  const root = entry(context, catalog, 'PageLabels');
  if (!(root instanceof PDFDict)) return null;
  const ranges = [];
  const seen = new Set();
  const walk = (node, depth) => {
    if (!(node instanceof PDFDict) || seen.has(node) || depth > 32 || ranges.length >= 10_000) return;
    seen.add(node);
    const nums = entry(context, node, 'Nums');
    if (nums instanceof PDFArray) {
      const items = nums.asArray();
      for (let k = 0; k + 1 < items.length && ranges.length < 10_000; k += 2) {
        const start = numberOf(resolved(context, items[k]));
        const dict = resolved(context, items[k + 1]);
        if (start === null || start < 0 || !(dict instanceof PDFDict)) continue;
        ranges.push({
          start,
          style: nameOf(entry(context, dict, 'S')),
          prefix: textOf(entry(context, dict, 'P'), 40),
          first: numberOf(entry(context, dict, 'St')) ?? 1,
        });
      }
    }
    const kids = entry(context, node, 'Kids');
    if (kids instanceof PDFArray) for (const kid of kids.asArray().slice(0, 1000)) walk(resolved(context, kid), depth + 1);
  };
  walk(root, 0);
  if (ranges.length === 0) return null;
  ranges.sort((a, b) => a.start - b.start);
  return (index) => {
    // The last range starting at or before the page, found by halving.
    let [low, high] = [0, ranges.length - 1];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (ranges[middle].start <= index) low = middle;
      else high = middle - 1;
    }
    const range = ranges[low].start <= index ? ranges[low] : null;
    if (!range) return null;
    const n = Math.trunc(range.first + index - range.start);
    if (!Number.isSafeInteger(n) || n < 1) return range.prefix || null;
    let number = '';
    if (range.style === 'D') number = String(n);
    else if ((range.style === 'R' || range.style === 'r') && n < 5000) number = range.style === 'R' ? roman(n).toUpperCase() : roman(n);
    else if ((range.style === 'A' || range.style === 'a') && n <= 26 * 20) {
      const letter = String.fromCharCode((range.style === 'A' ? 65 : 97) + ((n - 1) % 26));
      number = letter.repeat(Math.ceil(n / 26));
    } else if (range.style) number = String(n);
    return `${range.prefix}${number}` || null;
  };
}

// Where an annotation is

/** A quadrilateral's corners in order round it, whatever order the file wrote them in. */
function around(points) {
  const cx = points.reduce((sum, p) => sum + p[0], 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  return [...points].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
}

/** Whether a point is inside a convex polygon; on its edge counts as inside. */
function inside(polygon, x, y) {
  let sign = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const [ax, ay] = polygon[i];
    const [bx, by] = polygon[(i + 1) % polygon.length];
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (cross === 0) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return sign !== 0;
}

/** The quadrilaterals an annotation covers: its QuadPoints, or its rectangle when they are missing or broken. */
function quadsOf(context, dict, rect) {
  const numbers = numbersOf(context, entry(context, dict, 'QuadPoints'), 8 * LIMITS.quads);
  const quads = [];
  if (numbers) {
    for (let k = 0; k + 7 < numbers.length; k += 8) {
      quads.push(around([[numbers[k], numbers[k + 1]], [numbers[k + 2], numbers[k + 3]], [numbers[k + 4], numbers[k + 5]], [numbers[k + 6], numbers[k + 7]]]));
    }
  }
  if (quads.length === 0 && rect) quads.push([[rect[0], rect[1]], [rect[2], rect[1]], [rect[2], rect[3]], [rect[0], rect[3]]]);
  return quads;
}

/** A rectangle with its corners in order, or null. */
function rectOf(context, dict) {
  const r = numbersOf(context, entry(context, dict, 'Rect'), 4);
  if (!r || r.length !== 4) return null;
  return [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
}

// The text under a highlight

/** Characters grouped in bands of height, so a quadrilateral looks only at the characters near it. */
function bands(glyphs) {
  const map = new Map();
  glyphs.forEach((glyph, index) => {
    const band = Math.floor(glyph.cy / 8);
    if (!Number.isSafeInteger(band)) return;
    if (!map.has(band)) map.set(band, []);
    map.get(band).push(index);
  });
  return map;
}

/** The characters inside the quadrilaterals, in their order, each taken once. */
function glyphsUnder(glyphs, index, quads, budget) {
  const taken = new Set();
  const out = [];
  for (const quad of quads) {
    const ys = quad.map((p) => p[1]);
    const [low, high] = [Math.floor(Math.min(...ys) / 8), Math.floor(Math.max(...ys) / 8)];
    if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high) || high - low > 2000) continue;
    const found = [];
    for (let band = low; band <= high; band += 1) {
      for (const i of index.get(band) ?? []) {
        budget.checks -= 1;
        if (budget.checks < 0) return out;
        if (!taken.has(i) && inside(quad, glyphs[i].cx, glyphs[i].cy)) found.push(i);
      }
    }
    found.sort((a, b) => a - b);
    for (const i of found) {
      taken.add(i);
      out.push(glyphs[i]);
    }
  }
  return out;
}

const LIGATURES = /[\ufb00-\ufb06]/g;

/** Characters joined into text: a space where a gap is, a line end where the line changes, and a word broken at a line end mended. */
export function joinGlyphs(glyphs, max = LIMITS.text) {
  let out = '';
  let last = null;
  for (const glyph of glyphs) {
    if (last) {
      const size = Math.max(last.size, glyph.size, 1e-6);
      const length = Math.hypot(last.dx, last.dy) || 1;
      const [ux, uy] = [last.dx / length, last.dy / length];
      const [mx, my] = [glyph.cx - last.cx, glyph.cy - last.cy];
      const along = mx * ux + my * uy;
      const across = -mx * uy + my * ux;
      if (Math.abs(across) > size * 0.6) out += '\n';
      else if (along - (last.width + glyph.width) / 2 > size * 0.15 || along < -size) out += ' ';
    }
    out += glyph.text;
    last = glyph;
    if (out.length > max * 2) break;
  }
  return out
    .replace(LIGATURES, (c) => c.normalize('NFKC'))
    .replace(/(\p{L})[-\u00ad]\n(\p{Ll})/gu, '$1$2')
    .replace(/\u00ad/g, '')
    .replace(/[\s\u00a0]+/g, ' ')
    .trim()
    .slice(0, max);
}

const same = (a, b) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

// Reading

/**
 * The highlights and notes of a PDF, in page order.
 * @param {Uint8Array} bytes
 * @returns {Promise<{title: string, items: {kind: string, page: number, label: string, quote: string, comment: string, replies: string[], top: number, left: number}[], unread: number, cut: boolean}>}
 */
export async function readHighlights(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new PdfRefused('This file is empty.');
  if (bytes.length > LIMITS.fileBytes) throw new PdfRefused(`This PDF is larger than ${LIMITS.fileBytes / 1024 / 1024} MB, more than GRT Notes reads.`);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (!head.includes('%PDF-')) throw new PdfRefused('This file is not a PDF.');
  checkFile(bytes);

  let document;
  try {
    document = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  } catch {
    throw new PdfRefused('This PDF is damaged and could not be read.');
  }
  if (document.isEncrypted) throw new PdfRefused('This PDF is encrypted, so its highlights cannot be read. A copy saved without protection can be.');

  const { context } = document;
  const catalog = document.catalog;
  const pages = pagesOf(context, catalog);
  const label = pageLabels(context, catalog);
  const items = [];
  const byDict = new Map();
  const replies = [];
  const seen = new Set();
  const total = { bytes: LIMITS.unpacked };
  const budget = { checks: LIMITS.checks };
  let visited = 0;
  let unread = 0;
  let cut = false;

  for (let index = 0; index < pages.length && !cut; index += 1) {
    const page = pages[index];
    const annots = entry(context, page.dict, 'Annots');
    if (!(annots instanceof PDFArray)) continue;
    let glyphs = null;
    let bandIndex = null;
    const pageLabel = label?.(index) ?? String(index + 1);
    if (annots.size() > LIMITS.perPage) cut = true;
    for (const ref of annots.asArray().slice(0, LIMITS.perPage)) {
      visited += 1;
      if (visited > LIMITS.visited || items.length >= LIMITS.annotations) { cut = true; break; }
      const dict = resolved(context, ref);
      if (!(dict instanceof PDFDict) || seen.has(dict)) continue;
      seen.add(dict);
      const kind = nameOf(entry(context, dict, 'Subtype')) ?? '';
      if (SKIPPED.has(kind)) continue;
      // A hidden annotation is not one a reader sees.
      if ((numberOf(entry(context, dict, 'F')) ?? 0) & 2) continue;
      const comment = textOf(entry(context, dict, 'Contents'), LIMITS.text).trim();
      const parent = entry(context, dict, 'IRT');
      if (parent instanceof PDFDict) {
        if (comment) replies.push({ parent, comment, dict });
        continue;
      }
      const rect = rectOf(context, dict);
      const item = { kind, page: index, label: pageLabel, quote: '', comment, replies: [], top: rect ? rect[3] : 0, left: rect ? rect[0] : 0 };
      if (MARKUP.has(kind)) {
        const quads = quadsOf(context, dict, rect);
        if (quads.length) {
          item.top = Math.max(...quads[0].map((p) => p[1]));
          item.left = Math.min(...quads[0].map((p) => p[0]));
        }
        if (glyphs === null) {
          try {
            glyphs = await pageGlyphs(context, page, undefined, total);
          } catch {
            glyphs = [];
            unread += 1;
          }
          bandIndex = bands(glyphs);
        }
        item.quote = joinGlyphs(glyphsUnder(glyphs, bandIndex, quads, budget));
        // Some programs put the text marked into the comment as well.
        if (item.comment && item.quote && same(item.comment, item.quote)) item.comment = '';
      } else if (!comment) continue;
      if (!Number.isFinite(item.top)) item.top = 0;
      if (!Number.isFinite(item.left)) item.left = 0;
      items.push(item);
      byDict.set(dict, item);
    }
  }

  // A reply goes under what it answers, however deep the answers go.
  for (const reply of replies) {
    let parent = reply.parent;
    for (let hops = 0; hops < 32 && !byDict.has(parent); hops += 1) {
      const up = entry(context, parent, 'IRT');
      if (!(up instanceof PDFDict)) break;
      parent = up;
    }
    const owner = byDict.get(parent);
    if (owner && owner.replies.length < 200) owner.replies.push(reply.comment);
  }

  items.sort((a, b) => a.page - b.page || Math.round(b.top) - Math.round(a.top) || a.left - b.left);
  return { title: titleOf(context), items, unread, cut };
}

/** The title the file gives itself, without the name of the program that made it; '' when it gives none worth having. */
function titleOf(context) {
  const info = resolved(context, context.trailerInfo.Info);
  let title = textOf(entry(context, info, 'Title'), LIMITS.title * 2)
    .replace(/^Microsoft (Word|PowerPoint|Excel) - /, '')
    .replace(/\.(docx?|pptx?|xlsx?|odt|tex)$/i, '')
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LIMITS.title);
  if (/^(untitled|unknown|none|title|document\d*)$/i.test(title)) title = '';
  return title;
}

// The note

const run = (text, marks = {}) => ({ text, ...marks });

function paragraph(runs) {
  const block = makeBlock('paragraph');
  block.runs = runs;
  return block;
}

/** Paragraphs of a comment, a blank line between two of them. */
const paragraphsOf = (text) => text.split(/\n\s*\n/).map((piece) => piece.trim()).filter(Boolean);

/**
 * A note of what a PDF holds: each highlight a quote with where it is, then its comment and the answers to it.
 * @param {{title: string, items: any[]}} found from readHighlights
 * @param {string} fileName the PDF's name without its folder, as the citations give it
 */
export function highlightsNote(found, fileName) {
  const name = String(fileName ?? '').replace(/[\r\n]+/g, ' ').trim() || 'PDF';
  const title = found.title || name.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim() || 'Highlights';
  const blocks = [];
  for (const item of found.items) {
    const cite = run(` (${name}, p. ${item.label})`);
    const notes = [item.comment, ...item.replies].flatMap(paragraphsOf);
    if (MARKUP.has(item.kind)) {
      const quote = makeBlock('quote');
      quote.runs = item.quote
        ? [run(item.quote, item.kind === 'StrikeOut' ? { strike: true } : {}), cite]
        : [run('no text found under this highlight', { italic: true }), cite];
      blocks.push(quote);
      for (const text of notes) blocks.push(paragraph([run(text)]));
    } else {
      notes.forEach((text, i) => blocks.push(paragraph(i === notes.length - 1 ? [run(text), cite] : [run(text)])));
    }
  }
  if (blocks.length === 0) blocks.push(paragraph([run('')]));
  return { title, blocks };
}
