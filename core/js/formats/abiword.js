/** AbiWord's documents, .abw and the gzipped .zabw, read: styles, lists, tables, notes, pictures, formulas, headers and the page. */

import { parseXml } from '../xml.js';
import { Losses } from '../losses.js';
import { OBJECT, PAGE_SIZES } from '../editor/model.js';
import { fittedSize, drawable } from '../images.js';
import { gunzip } from './codecs.js';
import { namedEntities, withoutDoctype, inlineRuns, tidyRuns, paragraph, heading, tableBlock } from './flow.js';
import { CODE_FONT } from './markdown-read.js';

const XLINK = 'http://www.w3.org/1999/xlink';
const PICTURE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/svg+xml': 'svg' };
const NUMBERED = /numbered|lower case|upper case|roman|arabic|hebrew/i;
const safeLink = (href) => /^(https?:\/\/\S{1,2000}|mailto:\S{1,500}|#\S{1,200})$/i.test(href ?? '');
const children = (el, name) => [...(el?.children ?? [])].filter((c) => !name || c.localName === name);

/** An AbiWord props attribute, "font-weight:bold; color:ff0000", as a map. */
export function abiProps(text) {
  const out = new Map();
  for (const part of String(text ?? '').split(';')) {
    const at = part.indexOf(':');
    if (at > 0) out.set(part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim());
  }
  return out;
}

/** A length such as "1.0in", "2.5cm" or "12pt", in millimetres. */
function millimetres(value) {
  const match = /^(-?[\d.]+)\s*(in|cm|mm|pt|pi|px)?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const n = Number(match[1]);
  return { in: 25.4, cm: 10, mm: 1, pt: 25.4 / 72, pi: 25.4 / 6, px: 25.4 / 96 }[match[2] ?? 'in'] * n;
}
const pixels = (value) => { const mm = millimetres(value); return mm === null ? null : Math.round(mm * 96 / 25.4); };
const colour = (value) => (/^#?[0-9a-f]{6}$/i.test(value ?? '') && !/^#?(transparent)$/i.test(value) ? `#${value.replace('#', '').toLowerCase()}` : null);

/** Whether these bytes are gzip, as .zabw files are. */
const isGzip = (bytes) => bytes?.[0] === 0x1F && bytes?.[1] === 0x8B;

/**
 * @param {Uint8Array|string} source the .abw or .zabw file
 * @returns {Promise<{document: Object, images: Map<string, Uint8Array>, losses: Losses}>}
 */
export async function readAbiword(source) {
  let bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source;
  if (isGzip(bytes)) bytes = await gunzip(bytes);
  const losses = new Losses();
  const doc = parseXml(namedEntities(withoutDoctype(new TextDecoder().decode(bytes).replace(/^\uFEFF/, ''))), 'The AbiWord file');
  const root = doc.documentElement;
  if (root.localName !== 'abiword') throw new Error('This is not an AbiWord document');

  // Data items: pictures and formulas, by name.
  const data = new Map();
  for (const d of root.getElementsByTagName('d')) {
    const name = d.getAttribute('name');
    if (!name) continue;
    const text = d.textContent;
    let value = text;
    if (d.getAttribute('base64') !== 'no') {
      try {
        const binary = atob(text.replace(/\s+/g, ''));
        value = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) value[i] = binary.charCodeAt(i);
      } catch { continue; }
    }
    data.set(name, { mime: (d.getAttribute('mime-type') ?? '').toLowerCase(), value });
  }

  // Styles by name, each with the props of its own and those it is based on.
  const styles = new Map();
  for (const s of root.getElementsByTagName('s')) styles.set(s.getAttribute('name'), s);
  const styleProps = (name, depth = 0) => {
    const s = styles.get(name);
    if (!s || depth > 10) return new Map();
    return new Map([...styleProps(s.getAttribute('basedon'), depth + 1), ...abiProps(s.getAttribute('props'))]);
  };
  const lists = new Map();
  for (const l of root.getElementsByTagName('l')) lists.set(l.getAttribute('id'), l);

  const images = new Map();
  const imageBlock = (id, props) => {
    const item = data.get(id);
    const ext = PICTURE_TYPES[item?.mime];
    if (!item || !ext || !(item.value instanceof Uint8Array) || !drawable(item.value)) { losses.add('Pictures that could not be read'); return null; }
    const resource = `resources/${id.replace(/[^\w.-]+/g, '_')}.${ext}`;
    images.set(resource, item.value);
    const w = pixels(props.get('width'));
    const h = pixels(props.get('height'));
    return { kind: 'image', style: 'body', resource, ...(w && h ? { w, h } : fittedSize(item.value)), align: 'center', caption: [] };
  };

  let pending = [];
  const marksOf = (props, marks) => {
    const out = { ...marks };
    const weight = props.get('font-weight');
    if (weight) out.bold = weight === 'bold';
    const style = props.get('font-style');
    if (style) out.italic = style === 'italic';
    const decoration = props.get('text-decoration');
    if (decoration) {
      out.underline = /underline/.test(decoration);
      out.strike = /line-through/.test(decoration);
      out.overline = /overline/.test(decoration);
    }
    const position = props.get('text-position');
    if (position) { out.sup = position === 'superscript'; out.sub = position === 'subscript'; }
    const c = colour(props.get('color'));
    if (c && c !== '#000000') out.color = c;
    const bg = colour(props.get('bgcolor'));
    if (bg && bg !== '#ffffff') out.highlight = bg;
    const font = props.get('font-family');
    if (font && font !== 'Times New Roman') out.font = font;
    const size = /^([\d.]+)pt$/.exec(props.get('font-size') ?? '')?.[1];
    if (size && Number(size) !== 12) out.size = Number(size);
    if (props.get('display') === 'none') out.hidden = true;
    return out;
  };

  const rule = (el, marks) => {
    switch (el.localName) {
      case 'c': {
        const marked = marksOf(new Map([...styleProps(el.getAttribute('style')), ...abiProps(el.getAttribute('props'))]), marks);
        if (marked.hidden) return { skip: true };
        return { marks: marked };
      }
      case 'a': {
        const href = el.getAttributeNS(XLINK, 'href') ?? el.getAttribute('xlink:href') ?? '';
        if (safeLink(href)) return { marks: { ...marks, link: href } };
        if (href) losses.add('Links to files, kept as their text');
        return { marks };
      }
      case 'br': return { runs: [{ text: '\n', ...marks }] };
      case 'cbr': losses.add('Column breaks'); return { runs: [{ text: '\n', ...marks }] };
      case 'pbr': return { runs: [{ text: '\f' }] };
      case 'tab': return { runs: [{ text: '\t', ...marks }] };
      case 'image': {
        const block = imageBlock(el.getAttribute('dataid') ?? '', abiProps(el.getAttribute('props')));
        if (block) pending.push(block);
        return { skip: true };
      }
      case 'math': {
        const mathml = data.get(el.getAttribute('dataid') ?? '')?.value;
        const tex = data.get(el.getAttribute('latexid') ?? '')?.value;
        const object = { type: 'math', ...(typeof mathml === 'string' && /<math[\s>]/.test(mathml) ? { mathml: mathml.trim() } : {}), ...(typeof tex === 'string' ? { tex: tex.trim() } : {}) };
        if (!object.mathml && !object.tex) { losses.add('Formulas whose data is missing'); return { skip: true }; }
        return { runs: [{ text: OBJECT, object }] };
      }
      case 'foot': case 'endnote': {
        const runs = children(el, 'p').flatMap((p, i) => [...(i ? [{ text: ' ' }] : []), ...inlineRuns(p, rule)]);
        return { runs: [{ text: OBJECT, object: { type: 'note', kind: el.localName === 'foot' ? 'foot' : 'end', runs: tidyRuns(runs.filter((r) => !r.object)) } }] };
      }
      case 'field': {
        const type = el.getAttribute('type') ?? '';
        if (/^(footnote|endnote)_(ref|anchor)$/.test(type)) return { skip: true };
        if (type === 'page_number') return { runs: [{ text: OBJECT, object: { type: 'field', field: 'page' } }] };
        if (type === 'page_count') return { runs: [{ text: OBJECT, object: { type: 'field', field: 'pages' } }] };
        losses.add('Fields, kept as the text AbiWord last showed');
        return { runs: [{ text: el.textContent || '', ...marks }] };
      }
      case 'bookmark': case 'annotate': case 'ann': return { skip: true };
      case 'textbox': case 'frame': losses.add('Text boxes and frames'); return { skip: true };
      default: return { marks };
    }
  };

  const blocks = [];
  let breakNext = false;
  const push = (block) => {
    if (breakNext) { block.breakBefore = true; breakNext = false; }
    blocks.push(block);
    const waiting = pending;
    pending = [];
    blocks.push(...waiting);
  };

  // A paragraph's runs, split where a page break stands among them.
  const paragraphs = (p) => {
    const all = inlineRuns(p, rule);
    const parts = [[]];
    for (const run of all) {
      if (run.text === '\f') parts.push([]);
      else parts[parts.length - 1].push(run);
    }
    return parts;
  };

  let list = null;
  const endList = () => { if (list) { push(list); list = null; } };

  const para = (p) => {
    const styleName = p.getAttribute('style') ?? 'Normal';
    const props = new Map([...styleProps(styleName), ...abiProps(p.getAttribute('props'))]);
    const own = marksOf(props, {});
    delete own.hidden;
    const parts = paragraphs(p).map((runs) => runs.map((r) => ({ ...own, ...r })));
    const align = { center: 'center', right: 'right', justify: 'justify' }[props.get('text-align')] ?? 'left';
    const listId = p.getAttribute('listid');
    if (listId && listId !== '0') {
      const l = lists.get(listId);
      const type = NUMBERED.test(props.get('list-style') ?? styleName) || l?.getAttribute('type') === '0' ? 'number' : 'bullet';
      const level = Math.max(0, Math.min(5, (Number(p.getAttribute('level')) || 1) - 1));
      if (!list || (level === 0 && list.listType !== type)) {
        endList();
        list = { kind: 'list', style: 'body', align: 'left', listType: type, items: [] };
        const start = Number(l?.getAttribute('start-value'));
        if (type === 'number' && start > 1) list.start = start;
      }
      list.items.push({ level, runs: tidyRuns(parts.flat()) });
      return;
    }
    endList();
    // A picture in a paragraph comes after it, as a block of its own.
    const pictures = pending;
    pending = [];
    const level = /^Heading ([1-9])$/.exec(styleName)?.[1];
    parts.forEach((runs, i) => {
      if (i > 0) breakNext = true;
      if (level) push(heading(Number(level), runs.map(({ bold, size, ...r }) => r)));
      else if (styleName === 'Block Text') push({ ...paragraph(runs), kind: 'quote', style: 'quote' });
      else if (styleName === 'Plain Text') push({ kind: 'code', style: 'code', align: 'left', runs: [{ text: runs.map((r) => r.text).join('') }] });
      else push(paragraph(runs.map((r) => (r.font === 'Courier New' ? { ...r, font: CODE_FONT } : r)), { align }));
    });
    blocks.push(...pictures);
  };

  const table = (el) => {
    const cells = children(el, 'cell').map((cell) => {
      const props = abiProps(cell.getAttribute('props'));
      const at = (key) => Number(props.get(key)) || 0;
      return {
        top: at('top-attach'), left: at('left-attach'),
        colspan: Math.max(1, at('right-attach') - at('left-attach')), rowspan: Math.max(1, at('bot-attach') - at('top-attach')),
        runs: children(cell, 'p').flatMap((p, i) => [...(i ? [{ text: ' ' }] : []), ...paragraphs(p).flat()]),
        bg: colour(props.get('background-color')) ?? undefined,
      };
    });
    if (children(el).some((c) => c.localName === 'cell' && c.getElementsByTagName('table').length)) losses.add('Tables inside tables, kept as text');
    const rows = [];
    for (const cell of cells.sort((a, b) => a.top - b.top || a.left - b.left)) {
      while (rows.length <= cell.top) rows.push({ cells: [] });
      const { top, left, bg, ...rest } = cell;
      rows[top].cells.push({ ...rest, ...(bg ? { bg } : {}) });
    }
    return rows.length ? tableBlock(rows.slice(0, 2000)) : null;
  };

  const page = { running: { firstDifferent: false, evenDifferent: false, header: { default: null, first: null, even: null }, footer: { default: null, first: null, even: null } } };
  const pagesize = root.getElementsByTagName('pagesize')[0];
  if (pagesize) {
    const type = pagesize.getAttribute('pagetype') ?? '';
    const size = Object.keys(PAGE_SIZES).find((k) => k.toLowerCase() === type.toLowerCase());
    if (size) page.size = size;
    if (pagesize.getAttribute('orientation') === 'landscape') page.orientation = 'landscape';
  }

  const runningText = (section) => {
    const runs = children(section, 'p').flatMap((p, i) => [...(i ? [{ text: ' ' }] : []), ...inlineRuns(p, rule)]);
    const text = runs.map((r) => (r.object?.type === 'field' ? (r.object.field === 'page' ? '{page}' : '{pages}') : r.text)).join('').trim();
    const align = { center: 'center', right: 'right' }[abiProps(children(section, 'p')[0]?.getAttribute('props')).get('text-align')] ?? 'left';
    return text ? { text, align } : null;
  };

  const sections = children(root, 'section');
  const runningIds = new Map();
  for (const section of sections) {
    for (const [attr, place] of [['header', 'header.default'], ['header-first', 'header.first'], ['header-even', 'header.even'], ['footer', 'footer.default'], ['footer-first', 'footer.first'], ['footer-even', 'footer.even']]) {
      const id = section.getAttribute(attr);
      if (id) runningIds.set(id, place);
    }
  }
  let first = true;
  for (const section of sections) {
    const id = section.getAttribute('id');
    if (section.getAttribute('type') && id && runningIds.has(id)) {
      const [part, which] = runningIds.get(id).split('.');
      page.running[part][which] = runningText(section);
      if (which === 'first') page.running.firstDifferent = true;
      if (which === 'even') page.running.evenDifferent = true;
      continue;
    }
    if (section.getAttribute('type')) continue;
    if (first) {
      const props = abiProps(section.getAttribute('props'));
      const margins = {};
      for (const side of ['top', 'right', 'bottom', 'left']) {
        const mm = millimetres(props.get(`page-margin-${side}`));
        if (mm !== null) margins[side] = Math.round(mm);
      }
      if (Object.keys(margins).length === 4) page.margins = margins;
      if (Number(props.get('columns')) > 1) losses.add('Columns');
      first = false;
    } else breakNext = true;
    for (const child of children(section)) {
      if (child.localName === 'p') para(child);
      else if (child.localName === 'table') { endList(); const t = table(child); if (t) push(t); }
      else if (child.localName === 'frame' || child.localName === 'textbox') { endList(); losses.add('Text boxes and frames'); }
      else if (child.localName === 'toc') { endList(); push({ kind: 'toc', style: 'body', align: 'left', runs: [] }); }
    }
    endList();
  }
  if (!blocks.length) blocks.push(paragraph([{ text: '' }]));
  return { document: { version: 1, type: 'paper', page, blocks }, images, losses };
}
