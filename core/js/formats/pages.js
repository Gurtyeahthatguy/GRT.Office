/** Apple Pages documents of version 5 and later, read as LibreOffice reads them through libetonyek. */

import { Losses } from '../losses.js';
import { OBJECT, pageSizeFields } from '../editor/model.js';
import { drawable, fittedSize } from '../images.js';
import { readObjects, Proto } from './iwa.js';
import { readIwaTable } from './numbers.js';
import { tidyRuns, tableBlock } from './flow.js';
import { formatCellNumber } from '../editor/table-cells.js';

const PT_MM = 25.4 / 72;
const PX_PER_PT = 96 / 72;
const MAX_TEXT = 20_000_000;
const MAX_DEPTH = 8;
const ALIGN = ['left', 'right', 'center', 'justify'];
const PICTURE_TYPES = { png: 'png', jpg: 'jpg', jpeg: 'jpg', gif: 'gif', webp: 'webp', bmp: 'bmp', tif: null, tiff: null, heic: null, pdf: null };
const safeLink = (href) => /^(https?:\/\/\S{1,2000}|mailto:\S{1,500})$/i.test(href ?? '');
const utf8 = new TextDecoder();

/** Whether a package is a Pages document of 2013 or later. */
export function isPages(pkg) {
  return pkg.names.some((n) => /^Index\/Document\.iwa$/i.test(n));
}

/** A font's PostScript name as its family, with the weight and slant it names. */
function fontOf(name) {
  const [family, face = ''] = String(name).split('-');
  const spaced = family.replace(/(PS)?MT$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return { font: spaced || family, bold: /bold|black|heavy/i.test(face), italic: /italic|oblique/i.test(face) };
}

function colorOf(m) {
  if (!m) return null;
  let r; let g; let b;
  if (m.int(1) === 3) r = g = b = m.float(11);
  else if (m.int(1) === 2) {
    const k = m.float(10);
    [r, g, b] = [m.float(7), m.float(8), m.float(9)].map((v) => (1 - v) * (1 - k));
  } else [r, g, b] = [m.float(3), m.float(4), m.float(5)];
  if (m.has(6) && m.float(6) < 0.05) return null;
  return `#${[r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** A Grid number format as one of a text table's cell formats. */
function cellFormat(code) {
  if (!code) return null;
  const decimals = (/\.(0+)/.exec(code)?.[1].length) ?? 0;
  if (/%/.test(code)) return { kind: 'percent', decimals };
  if (/E[+-]/i.test(code)) return { kind: 'scientific', decimals };
  if (/\[\$|[€$£¥]/.test(code)) return { kind: 'currency', decimals, symbol: /\[\$([^\]-]+)/.exec(code)?.[1] ?? /[€$£¥]/.exec(code)?.[0] ?? '€', ...(code.includes(',') ? { thousands: true } : {}) };
  if (/[dy]/i.test(code)) return { kind: 'date' };
  if (/h|ss/i.test(code)) return { kind: 'time' };
  if (/0/.test(code)) return { kind: 'number', decimals, ...(code.includes(',') ? { thousands: true } : {}) };
  return null;
}

/**
 * A Pages document as a text document.
 * @param {{names: string[], bytes: (name: string) => Uint8Array, has: (name: string) => boolean, damage?: boolean}} pkg
 * @returns {Promise<{document: object, images: Map<string, Uint8Array>, losses: Losses}>}
 */
export async function readPages(pkg) {
  if (pkg.names.some((n) => /^\.iwpv2$|\.iwph$/i.test(n))) throw new Error('This Pages file is protected with a password, which GRT does not open');
  if (!isPages(pkg)) {
    if (pkg.has('index.xml') || pkg.has('index.xml.gz') || pkg.has('Index.zip')) throw new Error('This Pages file is from before 2013, which GRT does not read yet');
    throw new Error('This is not a Pages document GRT can read');
  }
  const losses = new Losses();
  if (pkg.damage) losses.add('The file was damaged, and only what could still be read was opened');
  const objects = readObjects(pkg, 'Pages');
  const cache = new Map();
  const get = (id, ...types) => {
    if (id === null || id === undefined) return null;
    const found = objects.get(id);
    if (!found || (types.length && !types.includes(found.type))) return null;
    if (!cache.has(id)) cache.set(id, new Proto(found.bytes));
    return cache.get(id);
  };
  const doc = get(1, 10000) ?? get([...objects].find(([, o]) => o.type === 10000)?.[0], 10000);
  if (!doc) throw new Error("This Pages file's document is damaged");

  // Pictures by the numbers the document gives them, found in the package's Data folder.
  const dataFiles = new Map();
  for (const entry of get(2)?.msgs(4) ?? []) {
    const names = [entry.str(4), entry.str(3)].filter(Boolean).map((n) => `Data/${n}`);
    const name = names.find((n) => pkg.has(n));
    if (name) dataFiles.set(entry.int(1), name);
  }

  const page = { running: { firstDifferent: false, evenDifferent: false, header: { default: null, first: null, even: null }, footer: { default: null, first: null, even: null } } };
  const width = doc.float(30);
  const height = doc.float(31);
  if (width > 0 && height > 0) {
    Object.assign(page, pageSizeFields(width * PT_MM, height * PT_MM));
    if (width > height) page.orientation = 'landscape';
  }
  if ([32, 33, 34, 35].every((f) => doc.has(f))) {
    const mm = (f) => Math.round(doc.float(f) * PT_MM);
    page.margins = { left: mm(32), right: mm(33), top: mm(34), bottom: mm(35) };
  }
  const noteKind = get(doc.ref(7), 10012)?.int(30) ? 'end' : 'foot';

  // Styles, each with what its parents set under its own.
  const charProps = (m) => {
    const out = {};
    if (!m) return out;
    if (m.has(5)) Object.assign(out, fontOf(m.str(5)));
    if (m.has(1)) out.bold = m.bool(1);
    if (m.has(2)) out.italic = m.bool(2);
    if (m.has(3) && m.float(3) > 0) out.size = Math.round(m.float(3) * 2) / 2;
    if (m.has(7)) out.color = colorOf(m.msg(7));
    if (m.has(10)) { out.sup = m.int(10) === 1; out.sub = m.int(10) === 2; }
    if (m.has(11)) out.underline = m.int(11) !== 0;
    if (m.has(12)) out.strike = m.bool(12);
    if (m.has(13) && m.int(13) !== 0) out.caps = m.int(13);
    if (m.has(26)) out.highlight = colorOf(m.msg(26));
    return out;
  };
  const styleCache = new Map();
  const styleOf = (id, type, depth = 0) => {
    if (id === null || id === undefined) return null;
    const key = `${type}:${id}`;
    if (styleCache.has(key)) return styleCache.get(key);
    const m = get(id, type);
    if (!m || depth > MAX_DEPTH) return null;
    styleCache.set(key, null);
    const info = m.msg(1);
    const parent = styleOf(info?.ref(3), type, depth + 1);
    const style = {
      name: info?.str(1) || parent?.name || '',
      chars: { ...(parent?.chars ?? {}), ...charProps(m.msg(11)) },
      para: { ...(parent?.para ?? {}) },
    };
    const p = m.msg(12);
    if (type === 2022 && p) {
      if (p.has(1)) style.para.align = ALIGN[p.int(1)] ?? 'left';
      if (p.has(11)) style.para.indent = p.float(11);
      if (p.has(20)) style.para.spaceAfter = p.float(20);
      if (p.has(21)) style.para.spaceBefore = p.float(21);
      const spacing = p.msg(13);
      if (spacing && !spacing.has(1) && spacing.has(2)) style.para.lineHeight = spacing.float(2);
      if (p.has(14)) style.para.breakBefore = p.bool(14);
    }
    styleCache.set(key, style);
    return style;
  };
  const listCache = new Map();
  const listOf = (id) => {
    if (id === null || id === undefined) return null;
    if (listCache.has(id)) return listCache.get(id);
    const m = get(id, 2023);
    const kinds = m?.ints(11) ?? [];
    const formats = m?.ints(15) ?? [];
    const out = m ? { kinds, formats } : null;
    listCache.set(id, out);
    return out;
  };

  const images = new Map();
  const imageBlock = (m) => {
    const name = [15, 13, 11, 12].map((f) => dataFiles.get(m.ref(f))).find(Boolean);
    const ext = name ? PICTURE_TYPES[name.split('.').pop().toLowerCase()] : null;
    const bytes = name && ext ? pkg.bytes(name) : null;
    if (!bytes || !drawable(bytes)) { losses.add('Pictures that could not be read'); return null; }
    const resource = `resources/${name.slice(5).replace(/[^\w.-]+/g, '_')}`;
    images.set(resource, bytes);
    const size = m.msg(9) ?? m.msg(4);
    const w = Math.round((size?.float(1) ?? 0) * PX_PER_PT);
    const h = Math.round((size?.float(2) ?? 0) * PX_PER_PT);
    return { kind: 'image', style: 'body', resource, ...(w > 0 && h > 0 ? { w, h } : fittedSize(bytes)), align: 'center', caption: [] };
  };

  const tableOf = (infoId) => {
    const read = readIwaTable(get, infoId, losses);
    if (!read) return null;
    const { sheet, styles } = read;
    const rowCount = Math.min(sheet.rowCount, 2000);
    const colCount = Math.min(sheet.colCount, 64);
    if (sheet.rowCount > rowCount || sheet.colCount > colCount) losses.add('Tables of more than 2000 rows or 64 columns, cut');
    const spans = new Map();
    for (const m of sheet.merges ?? []) spans.set(`${m.top},${m.left}`, { rowspan: m.bottom - m.top + 1, colspan: m.right - m.left + 1 });
    const covered = new Set();
    for (const m of sheet.merges ?? []) {
      for (let r = m.top; r <= m.bottom; r += 1) for (let c = m.left; c <= m.right; c += 1) if (r !== m.top || c !== m.left) covered.add(`${r},${c}`);
    }
    const rows = [];
    for (let r = 0; r < rowCount; r += 1) {
      const cells = [];
      for (let c = 0; c < colCount; c += 1) {
        if (covered.has(`${r},${c}`)) continue;
        const cell = sheet.cells[`${r},${c}`] ?? {};
        const look = cell.s ? styles[cell.s] ?? {} : {};
        const out = { runs: [{ text: '' }], ...(spans.get(`${r},${c}`) ?? {}) };
        if (typeof cell.v === 'number') {
          // Dates are day numbers counted as a text table's cells count them.
          const format = cellFormat(look.format);
          out.value = cell.v;
          if (format) out.format = format;
          out.runs = [{ text: formatCellNumber(cell.v, format) }];
        } else if (typeof cell.v === 'boolean') out.runs = [{ text: cell.v ? 'TRUE' : 'FALSE' }];
        else if (typeof cell.v === 'string') out.runs = cell.v.split('\n').flatMap((line, i) => [...(i ? [{ text: '\n' }] : []), { text: line }]);
        if (look.bold) out.runs = out.runs.map((run) => ({ ...run, bold: true }));
        if (look.italic) out.runs = out.runs.map((run) => ({ ...run, italic: true }));
        if (look.bg) out.bg = look.bg;
        cells.push(out);
      }
      rows.push({ cells, ...(r < sheet.headerRows ? { header: true } : {}) });
    }
    if (sheet.cells && Object.values(sheet.cells).some((cell) => cell.f)) losses.add('Formulas in tables, kept as their values');
    return rows.length ? tableBlock(rows) : null;
  };

  /** The blocks of a text storage, with the pictures and tables it holds. */
  const readStorage = (id, depth = 0, { flat = false } = {}) => {
    const storage = get(id, 2001, 2005) ?? get(get(id, 6218)?.ref(1), 2001, 2005);
    if (!storage || depth > MAX_DEPTH) return [];
    const text = (storage.fields.get(3) ?? []).map(([, s, e]) => utf8.decode(storage.bytes.subarray(s, e))).join('');
    if (text.length > MAX_TEXT) throw new Error('This Pages file holds more text than GRT opens');
    const table = (field, read = (e) => e.ref(2)) => (storage.msg(field)?.msgs(1) ?? []).map((e) => [e.int(1), read(e)]).sort((a, b) => a[0] - b[0]);
    const runAt = (list) => {
      let i = -1;
      return (at) => {
        while (i + 1 < list.length && list[i + 1][0] <= at) i += 1;
        return i >= 0 ? list[i][1] : null;
      };
    };
    const paraStyle = runAt(table(5));
    const charStyle = runAt(table(8));
    const listStyle = runAt(table(7));
    const listLevel = runAt(table(6, (e) => e.int(2)));
    const linkAt = runAt(table(11));
    const attachments = new Map(table(9));
    const notes = new Map(table(16));

    const blocks = [];
    let runs = [];
    let breakNext = false;
    let paraStart = 0;
    let list = null;
    const endList = () => { if (list) { blocks.push(list); list = null; } };
    const pushRun = (run) => {
      const last = runs[runs.length - 1];
      const same = last && !last.object && !run.object && Object.keys(last).length === Object.keys(run).length
        && Object.entries(run).every(([k, v]) => k === 'text' || last[k] === v);
      if (same) last.text += run.text;
      else runs.push(run);
    };
    const marksAt = (at, style) => {
      const own = styleOf(charStyle(at), 2021);
      const heading = /^(heading|title|subtitle)/i.test(style?.name ?? '');
      const merged = { ...(heading ? {} : style?.chars ?? {}), ...(own?.chars ?? {}) };
      const marks = {};
      if (merged.font) marks.font = merged.font;
      if (merged.size) marks.size = merged.size;
      for (const k of ['bold', 'italic', 'underline', 'strike', 'sup', 'sub']) if (merged[k]) marks[k] = true;
      if (merged.color && merged.color !== '#000000') marks.color = merged.color;
      if (merged.highlight && merged.highlight !== '#ffffff') marks.highlight = merged.highlight;
      if (merged.caps) losses.add('Capitals and small capitals, kept as typed');
      const linkId = linkAt(at);
      const link = linkId !== null ? get(linkId, 2032)?.str(2) : null;
      if (link && safeLink(link)) marks.link = link;
      else if (link) losses.add('Links to files, kept as their text');
      return marks;
    };
    const endParagraph = (at) => {
      const style = styleOf(paraStyle(paraStart), 2022);
      const name = style?.name ?? '';
      const level = /^heading(?:\s*(\d))?$/i.exec(name);
      const own = tidyRuns(runs);
      runs = [];
      const block = {
        kind: 'paragraph', style: 'body', align: style?.para.align ?? 'left',
        runs: own.length ? own : [{ text: '' }],
      };
      if (level) Object.assign(block, { kind: 'heading', style: `h${Math.min(6, Number(level[1] ?? 1))}` });
      else if (/^title$/i.test(name)) Object.assign(block, { kind: 'heading', style: 'h1' });
      else if (/^subtitle$/i.test(name)) Object.assign(block, { kind: 'heading', style: 'h2' });
      const para = {};
      for (const k of ['spaceBefore', 'spaceAfter', 'lineHeight', 'indent']) if (style?.para[k]) para[k] = style.para[k];
      if (Object.keys(para).length && block.kind === 'paragraph') block.para = para;
      if (breakNext || style?.para.breakBefore) block.breakBefore = true;
      breakNext = false;
      const listInfo = listOf(listStyle(paraStart));
      const depthOfList = Math.max(0, Math.min(8, listLevel(paraStart) ?? 0));
      const kind = listInfo?.kinds[depthOfList] ?? listInfo?.kinds[0] ?? 0;
      paraStart = at + 1;
      if (!flat && block.kind === 'paragraph' && kind) {
        const listType = kind === 3 ? 'number' : 'bullet';
        if (!list || (depthOfList === 0 && list.listType !== listType)) {
          endList();
          list = { kind: 'list', style: 'body', align: 'left', listType, items: [] };
          const format = Math.floor((listInfo.formats[depthOfList] ?? 0) / 3);
          if (listType === 'number' && format) losses.add('Numbering in letters or Roman numerals, kept as numbers');
        }
        list.items.push({ level: Math.min(5, depthOfList), runs: block.runs });
        return;
      }
      endList();
      blocks.push(block);
    };

    for (let at = 0; at < text.length; at += 1) {
      const ch = text[at];
      const noteId = notes.get(at);
      if (noteId !== undefined) {
        const note = get(noteId, 2008);
        if (note) {
          const inner = readStorage(note.ref(2), depth + 1, { flat: true });
          const noteRuns = inner.flatMap((b, i) => [...(i ? [{ text: ' ' }] : []), ...(b.runs ?? [])]).filter((r) => !r.object);
          pushRun({ text: OBJECT, object: { type: 'note', kind: noteKind, runs: tidyRuns(noteRuns) } });
          continue;
        }
      }
      const attached = attachments.get(at);
      if (attached !== undefined) {
        const object = get(attached);
        const type = objects.get(attached)?.type;
        if (type === 2004) continue;
        if (type === 2043) {
          pushRun({ text: OBJECT, object: { type: 'field', field: object.msg(1)?.int(2) === 1 ? 'pages' : 'page' } });
          continue;
        }
        if (type === 2003) {
          const target = object.ref(1);
          const kindOf = objects.get(target)?.type;
          let block = null;
          if (kindOf === 3005) block = imageBlock(get(target));
          else if (kindOf === 6000) block = tableOf(target);
          else if (kindOf === 2011) {
            losses.add('Shapes and text boxes, kept as their text');
            const inner = readStorage(get(target).ref(2), depth + 1, { flat: true });
            endParagraph(at);
            blocks.push(...inner);
            paraStart = at + 1;
            continue;
          } else if (kindOf !== undefined) losses.add('Charts, groups and other drawings, left out');
          if (block) {
            if (runs.some((r) => r.text.trim())) endParagraph(at);
            else paraStart = at + 1;
            endList();
            blocks.push(block);
          }
          continue;
        }
        if (type === 2034) losses.add('Date fields, left out');
        else if (type !== undefined) losses.add('Fields GRT does not read, left out');
        continue;
      }
      if (ch === '\n' || ch === '\u2029') { endParagraph(at); continue; }
      if (ch === '\u0005') { endParagraph(at); breakNext = true; continue; }
      if (ch === '\u000c') { losses.add('Column breaks'); endParagraph(at); continue; }
      if (ch === '\u0004') { losses.add('Sections, and the columns they set'); continue; }
      if (ch === '\u2028' || ch === '\r') { pushRun({ text: '\n', ...marksAt(at, styleOf(paraStyle(paraStart), 2022)) }); continue; }
      if (ch !== '\t' && (ch < ' ' || ch === '\ufffc')) continue;
      pushRun({ text: ch, ...marksAt(at, styleOf(paraStyle(paraStart), 2022)) });
    }
    if (runs.length || breakNext || !blocks.length) endParagraph(text.length);
    endList();
    if ((storage.msg(23)?.msgs(1) ?? []).some((e) => e.has(2))) losses.add('Comments, left out');
    return blocks;
  };

  const body = readStorage(doc.ref(4));

  // Headers and footers, from the first page's master: its left, middle and right parts as one line.
  const master = get((get(doc.ref(4), 2001)?.msg(17)?.msgs(1) ?? [])[0]?.ref(2), 10011);
  const parts = get(master?.ref(25), 10143);
  if (parts) {
    for (const [field, where] of [[1, 'header'], [2, 'footer']]) {
      const texts = parts.msgs(field).map((e) => readStorage(e.int(1), 1, { flat: true })
        .map((b) => (b.runs ?? []).map((r) => (r.object?.type === 'field' ? (r.object.field === 'page' ? '{page}' : '{pages}') : r.text)).join(''))
        .join(' ').trim());
      const filled = texts.map((text, i) => ({ text, align: ['left', 'center', 'right'][i] ?? 'left' })).filter((p) => p.text);
      if (!filled.length) continue;
      if (filled.length > 1) losses.add('Headers and footers in more than one part, joined into one');
      page.running[where].default = { text: filled.map((p) => p.text).join('\t'), align: filled[0].align };
    }
    if (master.bool(28)) page.running.firstDifferent = true;
  }

  // Pictures placed on the page rather than in the text come after it.
  let placed = 0;
  for (const group of get(doc.ref(3), 10010)?.msgs(1) ?? []) {
    for (const item of group.msgs(4)) {
      const target = item.ref(1);
      if (objects.get(target)?.type === 3005) {
        const block = imageBlock(get(target));
        if (block) { body.push(block); placed += 1; }
      } else if (objects.has(target)) losses.add('Shapes and drawings placed on the page, left out');
    }
  }
  if (placed) losses.add('Pictures placed on the page, put after the text');

  const blocks = body.length ? body : [{ kind: 'paragraph', style: 'body', align: 'left', runs: [{ text: '' }] }];
  return { document: { version: 1, type: 'paper', page, blocks }, images, losses };
}

