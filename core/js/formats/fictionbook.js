/** FictionBook 2, the e-book format of Russian libraries, read: sections, poems, notes and the pictures it carries. */

import { parseXml } from '../xml.js';
import { Losses } from '../losses.js';
import { OBJECT } from '../editor/model.js';
import { fittedSize, drawable } from '../images.js';
import { namedEntities, withoutDoctype, inlineRuns, tidyRuns, paragraph, heading, tableBlock } from './flow.js';
import { CODE_FONT } from './markdown-read.js';

const XLINK = 'http://www.w3.org/1999/xlink';
const MAX_PICTURE = 32 * 1024 * 1024;
const PICTURE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp' };
const safeLink = (href) => /^(https?:\/\/\S{1,2000}|mailto:\S{1,500})$/i.test(href ?? '');
const children = (el, name) => [...(el?.children ?? [])].filter((c) => !name || c.localName === name);
const hrefOf = (el) => el.getAttributeNS(XLINK, 'href') ?? el.getAttribute('l:href') ?? el.getAttribute('xlink:href') ?? el.getAttribute('href') ?? '';

/** The text of a FictionBook file, in the character set its XML declaration names. */
export function fictionBookText(bytes) {
  if (typeof bytes === 'string') return bytes;
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const named = /encoding\s*=\s*["']([\w.-]+)["']/i.exec(head)?.[1];
  let decoder;
  try { decoder = new TextDecoder(named ?? 'utf-8'); } catch { decoder = new TextDecoder('utf-8'); }
  return decoder.decode(bytes).replace(/^\uFEFF/, '');
}

/** Whether these bytes are a FictionBook document. */
export const isFictionBook = (text) => /<FictionBook[\s>]/.test(String(text).slice(0, 2000));

function base64Bytes(text) {
  const clean = text.replace(/\s+/g, '');
  if (clean.length > MAX_PICTURE * 1.4) return null;
  try {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch { return null; }
}

/**
 * @param {Uint8Array|string} source the .fb2 file
 * @returns {{document: Object, images: Map<string, Uint8Array>, losses: Losses}}
 */
export function readFictionBook(source) {
  const losses = new Losses();
  const doc = parseXml(namedEntities(withoutDoctype(fictionBookText(source))), 'The FictionBook file');
  const root = doc.documentElement;
  if (root.localName !== 'FictionBook') throw new Error('This is not a FictionBook document');
  const blocks = [];
  const images = new Map();
  const pictures = new Map();
  let pending = [];

  // The pictures, which the book carries as base64 at its end.
  for (const binary of children(root, 'binary')) {
    const id = binary.getAttribute('id');
    const ext = PICTURE_TYPES[(binary.getAttribute('content-type') ?? '').toLowerCase()];
    if (!id || !ext) { if (id) losses.add('Pictures of kinds Paper cannot show'); continue; }
    const bytes = base64Bytes(binary.textContent);
    if (!bytes || !drawable(bytes)) { losses.add('Pictures that could not be read'); continue; }
    pictures.set(id, { bytes, resource: `resources/${id.replace(/[^\w.-]+/g, '_').replace(/\.[^.]*$/, '')}.${ext}` });
  }

  const bodies = children(root, 'body');
  const main = bodies.find((b) => !b.getAttribute('name')) ?? bodies[0];
  // Notes live in a body of their own, a section each, which the text points to.
  const notes = new Map();
  for (const body of bodies) {
    if (body === main) continue;
    for (const section of body.getElementsByTagName('section')) {
      const id = section.getAttribute('id');
      if (id) notes.set(id, section);
    }
  }

  const rule = (el, marks) => {
    switch (el.localName) {
      case 'strong': return { marks: { ...marks, bold: true } };
      case 'emphasis': return { marks: { ...marks, italic: true } };
      case 'strikethrough': return { marks: { ...marks, strike: true } };
      case 'sup': return { marks: { ...marks, sup: true } };
      case 'sub': return { marks: { ...marks, sub: true } };
      case 'code': return { marks: { ...marks, font: CODE_FONT } };
      case 'image': pending.push(el); return { skip: true };
      case 'a': {
        const href = hrefOf(el);
        const note = href.startsWith('#') ? notes.get(href.slice(1)) : null;
        if (note) {
          const runs = children(note).filter((c) => c.localName !== 'title').flatMap((c, i) => [...(i ? [{ text: ' ' }] : []), ...inlineRuns(c, rule)]);
          return { runs: [{ text: OBJECT, object: { type: 'note', kind: 'foot', runs: tidyRuns(runs.filter((r) => !r.object)) } }] };
        }
        if (safeLink(href)) return { marks: { ...marks, link: href } };
        if (href) losses.add('Links inside the book, kept as their text');
        return { marks };
      }
      default: return { marks };
    }
  };
  const runsOf = (el) => inlineRuns(el, rule);

  const picture = (el) => {
    const found = pictures.get(hrefOf(el).replace(/^#/, ''));
    if (!found) { losses.add('Pictures the book names but does not carry'); return; }
    images.set(found.resource, found.bytes);
    const alt = el.getAttribute('alt') ?? el.getAttribute('title') ?? '';
    blocks.push({ kind: 'image', style: 'body', resource: found.resource, ...fittedSize(found.bytes), align: 'center', caption: [], ...(alt ? { alt } : {}) });
  };
  const push = (block) => {
    blocks.push(block);
    const waiting = pending;
    pending = [];
    waiting.forEach(picture);
  };

  const quoteOf = (block, align = 'left') => ({ ...block, kind: 'quote', style: 'quote', align });

  function flow(el, depth, as = null) {
    for (const child of children(el)) {
      switch (child.localName) {
        case 'title': {
          const lines = children(child, 'p');
          if (as) lines.forEach((p) => push(as(paragraph(runsOf(p).map((r) => ({ ...r, bold: true }))))));
          else push(heading(depth, lines.flatMap((p, i) => [...(i ? [{ text: ' ' }] : []), ...runsOf(p)])));
          if (depth > 4) losses.add('Sections deeper than four levels, kept as level 4 headings');
          break;
        }
        case 'section': flow(child, depth + 1); break;
        case 'p': push(as ? as(paragraph(runsOf(child))) : paragraph(runsOf(child))); break;
        case 'subtitle': push(paragraph(runsOf(child).map((r) => ({ ...r, bold: true })), { align: 'center' })); break;
        case 'empty-line': push(paragraph([{ text: '' }])); break;
        case 'image': picture(child); break;
        case 'poem': flow(child, depth, (b) => quoteOf(b)); break;
        case 'stanza': flow(child, depth, (b) => quoteOf(b)); push(quoteOf(paragraph([{ text: '' }]))); break;
        case 'v': push(quoteOf(paragraph(runsOf(child)))); break;
        case 'cite': flow(child, depth, (b) => quoteOf(b)); break;
        case 'epigraph': flow(child, depth, (b) => quoteOf(b, 'right')); break;
        case 'text-author': push(quoteOf(paragraph(runsOf(child).map((r) => ({ ...r, italic: true }))), 'right')); break;
        case 'date': push(quoteOf(paragraph(runsOf(child)), 'right')); break;
        case 'annotation': flow(child, depth, (b) => quoteOf(b)); break;
        case 'table': {
          const rows = children(child, 'tr').map((tr) => ({
            header: children(tr).every((c) => c.localName === 'th'),
            cells: children(tr).filter((c) => c.localName === 'td' || c.localName === 'th').map((c) => ({ runs: runsOf(c), colspan: Number(c.getAttribute('colspan')) || 1, rowspan: Number(c.getAttribute('rowspan')) || 1 })),
          }));
          if (rows.length) push(tableBlock(rows));
          break;
        }
        default:
          if (child.textContent.trim()) push(paragraph(runsOf(child)));
      }
    }
  }

  // The book's title and authors stay in its description, as LibreOffice leaves them; the text has its own.
  if (main) flow(main, 1);
  if (!blocks.length) blocks.push(paragraph([{ text: '' }]));
  losses.add('Page size, margins and styles, which an e-book leaves to the reader');
  return { document: { version: 1, type: 'paper', blocks }, images, losses };
}
