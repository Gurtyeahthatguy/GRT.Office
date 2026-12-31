/** DocBook, as Writer's DocBook filter: read in its 4 and 5 kinds, written as DocBook 4.5, which LibreOffice reads back. */

import { parseXml, escapeText, escapeAttr } from '../xml.js';
import { Losses } from '../losses.js';
import { OBJECT, normaliseRuns, flattenNestedTables, withoutDeletions } from '../editor/model.js';
import { fittedSize } from '../images.js';
import { extensionOf, DRAWABLE } from './odf.js';
import { namedEntities, withoutDoctype, inlineRuns, tidyRuns, paragraph, heading, tableBlock } from './flow.js';
import { CODE_FONT } from './markdown-read.js';

const MATHML = 'http://www.w3.org/1998/Math/MathML';
const XLINK = 'http://www.w3.org/1999/xlink';
const ROOTS = new Set(['article', 'book', 'chapter', 'part', 'preface', 'appendix', 'section', 'sect1', 'refentry', 'set']);
const SECTIONS = new Set(['part', 'chapter', 'preface', 'appendix', 'section', 'sect1', 'sect2', 'sect3', 'sect4', 'sect5', 'simplesect', 'refsect1', 'refsect2', 'refsect3', 'colophon', 'dedication', 'glossary', 'bibliography', 'index']);
const CODE = new Set(['literal', 'code', 'command', 'filename', 'option', 'varname', 'userinput', 'computeroutput', 'systemitem', 'envar', 'function', 'parameter', 'replaceable', 'classname', 'methodname', 'constant', 'markup', 'tag', 'prompt', 'keycap', 'sgmltag', 'uri']);
const ITALIC = new Set(['citetitle', 'firstterm', 'foreignphrase', 'glossterm', 'wordasword']);
const ADMONITIONS = { note: 'Note', tip: 'Tip', warning: 'Warning', caution: 'Caution', important: 'Important' };
const safeLink = (href) => /^(https?:\/\/[^\s]{1,2000}|mailto:[^\s]{1,500}|#[^\s]{1,200})$/i.test(href ?? '');

/** Whether an XML file is DocBook rather than Word 2003's XML. */
export function isDocbook(text) {
  const head = String(text).slice(0, 4000);
  if (/<w:wordDocument|schemas-microsoft-com:office:word/.test(head)) return false;
  if (/-\/\/OASIS\/\/DTD DocBook|http:\/\/docbook\.org\/ns\/docbook/.test(head)) return true;
  const root = /<([A-Za-z][\w.-]*)[\s>]/.exec(head.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/g, ''))?.[1];
  return ROOTS.has(root);
}

/**
 * @param {string} text
 * @param {(src: string) => Promise<?Uint8Array>} readImage a picture's bytes from beside the file, or null
 * @returns {Promise<{document: Object, images: Map<string, Uint8Array>, losses: Losses}>}
 */
export async function readDocbook(text, readImage = async () => null) {
  const losses = new Losses();
  const doc = parseXml(namedEntities(withoutDoctype(String(text).replace(/^\uFEFF/, ''))), 'The DocBook file');
  const root = doc.documentElement;
  if (!ROOTS.has(root.localName)) throw new Error('This is not a DocBook document');
  const blocks = [];
  const images = new Map();
  const pictures = [];

  const rule = (el, marks) => {
    const name = el.localName;
    if (el.namespaceURI === MATHML && name === 'math') {
      return { runs: [{ text: OBJECT, object: { type: 'math', mathml: new XMLSerializer().serializeToString(el) } }] };
    }
    switch (name) {
      case 'emphasis': return { marks: { ...marks, ...(/^(bold|strong)$/i.test(el.getAttribute('role') ?? '') ? { bold: true } : { italic: true }) } };
      case 'superscript': return { marks: { ...marks, sup: true } };
      case 'subscript': return { marks: { ...marks, sub: true } };
      case 'footnote': {
        const runs = [...el.children].flatMap((child, i) => [...(i ? [{ text: ' ' }] : []), ...inlineRuns(child, rule, {})]);
        return { runs: [{ text: OBJECT, object: { type: 'note', kind: 'foot', runs: tidyRuns(runs.filter((r) => !r.object)) } }] };
      }
      case 'ulink': case 'link': case 'email': case 'olink': {
        const href = name === 'email' ? `mailto:${el.textContent.trim()}` : el.getAttribute('url') ?? el.getAttributeNS(XLINK, 'href') ?? (el.getAttribute('linkend') ? `#${el.getAttribute('linkend')}` : '');
        if (!safeLink(href)) { if (href) losses.add('Links to files, kept as their text'); return { marks }; }
        if (!el.textContent.trim()) return { runs: [{ text: href.replace(/^mailto:/, ''), ...marks, link: href }] };
        return { marks: { ...marks, link: href } };
      }
      case 'xref': return { runs: [{ text: el.getAttribute('endterm') ?? el.getAttribute('linkend') ?? '', ...marks }] };
      case 'quote': return { runs: [{ text: '“', ...marks }, ...inlineRuns(el, rule, marks), { text: '”', ...marks }] };
      case 'inlinemediaobject': case 'inlinegraphic': case 'mediaobject':
        pictures.push(el);
        return { skip: true };
      case 'indexterm': case 'remark': case 'anchor': case 'info': case 'title': return { skip: true };
      case 'inlineequation': return { marks };
      default:
        if (CODE.has(name)) return { marks: { ...marks, font: CODE_FONT } };
        if (ITALIC.has(name)) return { marks: { ...marks, italic: true } };
        return { marks };
    }
  };

  const runsOf = (el) => inlineRuns(el, rule);
  const titleOf = (el) => [...el.children].find((c) => c.localName === 'title') ?? [...el.children].find((c) => /info$/.test(c.localName))?.querySelector?.('title') ?? null;

  async function flushPictures() {
    while (pictures.length) {
      const el = pictures.shift();
      const data = [...el.getElementsByTagName('*')].find((c) => c.localName === 'imagedata' || c.localName === 'graphic') ?? (/graphic$/.test(el.localName) ? el : null);
      const src = data?.getAttribute('fileref') ?? data?.getAttribute('entityref') ?? '';
      if (!src) continue;
      if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('file:')) { losses.add('Pictures on the web, which are not fetched'); continue; }
      const bytes = DRAWABLE.has(extensionOf(src)) ? await readImage(decodeURIComponent(src.replace(/^file:\/\//, ''))) : null;
      if (!bytes) { losses.add('Pictures that could not be found beside the file'); continue; }
      let resource = `resources/${src.split('/').pop().replace(/[^\w.-]+/g, '_')}`;
      for (let n = 2; images.has(resource); n += 1) resource = resource.replace(/(-\d+)?(\.[^.]*)$/, `-${n}$2`);
      images.set(resource, bytes);
      const alt = [...el.getElementsByTagName('*')].find((c) => c.localName === 'phrase' || c.localName === 'alt')?.textContent.trim() ?? '';
      blocks.push({ kind: 'image', style: 'body', resource, ...fittedSize(bytes), align: 'center', caption: [], ...(alt ? { alt } : {}) });
    }
  }

  const push = async (block) => {
    blocks.push(block);
    await flushPictures();
  };

  async function list(el, type, level, into) {
    for (const item of [...el.children].filter((c) => c.localName === 'listitem' || c.localName === 'member')) {
      const entry = { level: Math.min(level, 5), runs: [] };
      into.items.push(entry);
      for (const part of item.localName === 'member' ? [item] : [...item.children]) {
        if (part.localName === 'itemizedlist' || part.localName === 'orderedlist') await list(part, part.localName === 'orderedlist' ? 'number' : 'bullet', level + 1, into);
        else {
          const runs = runsOf(part);
          if (entry.runs.length && runs.length) { entry.runs.push({ text: ' ' }); losses.add('List items of several paragraphs, joined into one'); }
          entry.runs.push(...runs);
        }
      }
      entry.runs = tidyRuns(entry.runs);
    }
    if (level === 0) await push(into);
    else if ((type === 'number') !== (into.listType === 'number')) losses.add('Lists mixing bullets and numbers, shown with one kind');
  }

  function table(el) {
    const rows = [];
    const html = [...el.getElementsByTagName('*')].some((c) => c.localName === 'tr');
    if (html) {
      for (const tr of [...el.getElementsByTagName('*')].filter((c) => c.localName === 'tr')) {
        const cells = [...tr.children].filter((c) => c.localName === 'td' || c.localName === 'th');
        rows.push({ header: tr.parentElement?.localName === 'thead' || cells.every((c) => c.localName === 'th'), cells: cells.map((c) => ({ runs: runsOf(c), colspan: Number(c.getAttribute('colspan')) || 1, rowspan: Number(c.getAttribute('rowspan')) || 1 })) });
      }
    } else {
      for (const group of [...el.children].filter((c) => c.localName === 'tgroup')) {
        const names = [...group.children].filter((c) => c.localName === 'colspec').map((c, i) => [c.getAttribute('colname') ?? `c${i + 1}`, i]);
        const column = new Map(names);
        for (const part of [...group.children].filter((c) => ['thead', 'tbody', 'tfoot'].includes(c.localName))) {
          for (const row of [...part.children].filter((c) => c.localName === 'row')) {
            rows.push({
              header: part.localName === 'thead',
              cells: [...row.children].filter((c) => c.localName === 'entry' || c.localName === 'entrytbl').map((entry) => {
                const from = column.get(entry.getAttribute('namest'));
                const to = column.get(entry.getAttribute('nameend'));
                return { runs: [...entry.children].length && [...entry.children].every((c) => c.localName === 'para' || c.localName === 'simpara') ? [...entry.children].flatMap((p, i) => [...(i ? [{ text: ' ' }] : []), ...runsOf(p)]) : runsOf(entry), colspan: from !== undefined && to !== undefined ? to - from + 1 : 1, rowspan: (Number(entry.getAttribute('morerows')) || 0) + 1 };
              }),
            });
          }
        }
      }
    }
    return rows.length ? tableBlock(rows) : null;
  }

  async function walk(el, depth) {
    for (const child of el.children) {
      const name = child.localName;
      if (SECTIONS.has(name)) {
        const title = titleOf(child);
        if (title) await push(heading(depth + 1, runsOf(title)));
        if (depth + 1 > 4) losses.add('Sections deeper than four levels, kept as level 4 headings');
        await walk(child, depth + 1);
      } else if (name === 'title' || name === 'subtitle' || name === 'titleabbrev') {
        if (el === root && name === 'title') await push(heading(1, runsOf(child)));
      } else if (/info$/.test(name)) {
        const title = [...child.children].find((c) => c.localName === 'title');
        if (title && el === root) await push(heading(1, runsOf(title)));
      } else if (name === 'para' || name === 'simpara' || name === 'formalpara') {
        // A paragraph holding a list or a table is read as its parts.
        const inner = [...child.children].filter((c) => ['itemizedlist', 'orderedlist', 'informaltable', 'table', 'programlisting', 'screen', 'blockquote', 'variablelist'].includes(c.localName));
        if (name === 'formalpara') {
          const title = titleOf(child);
          const body = [...child.children].find((c) => c.localName === 'para');
          await push(paragraph([...(title ? runsOf(title).map((r) => ({ ...r, bold: true })) : []), { text: ' ' }, ...(body ? runsOf(body) : [])]));
        } else if (inner.length) {
          const runs = inlineRuns(child, (c, m) => (inner.includes(c) ? { skip: true } : rule(c, m)));
          if (runs.some((r) => r.text.trim() || r.object)) await push(paragraph(runs));
          await walk({ children: inner }, depth);
        } else await push(paragraph(runsOf(child)));
      } else if (name === 'itemizedlist' || name === 'orderedlist' || name === 'simplelist') {
        await list(child, name === 'orderedlist' ? 'number' : 'bullet', 0, { kind: 'list', style: 'body', align: 'left', listType: name === 'orderedlist' ? 'number' : 'bullet', items: [] });
      } else if (name === 'variablelist') {
        for (const entry of [...child.children].filter((c) => c.localName === 'varlistentry')) {
          const terms = [...entry.children].filter((c) => c.localName === 'term');
          await push(paragraph(terms.flatMap((t, i) => [...(i ? [{ text: ', ' }] : []), ...runsOf(t).map((r) => ({ ...r, bold: true }))])));
          const item = [...entry.children].find((c) => c.localName === 'listitem');
          if (item) await walk(item, depth);
        }
      } else if (name === 'programlisting' || name === 'screen' || name === 'literallayout' || name === 'synopsis') {
        await push({ kind: 'code', style: 'code', align: 'left', runs: [{ text: child.textContent.replace(/^\n/, '').replace(/\s+$/, '') }] });
      } else if (name === 'blockquote' || name === 'epigraph') {
        for (const part of child.children) if (part.localName !== 'attribution') await push({ ...paragraph(runsOf(part)), kind: 'quote', style: 'quote' });
        const by = [...child.children].find((c) => c.localName === 'attribution');
        if (by) await push({ ...paragraph([{ text: '— ' }, ...runsOf(by)]), kind: 'quote', style: 'quote', align: 'right' });
      } else if (ADMONITIONS[name]) {
        const title = titleOf(child);
        await push(paragraph([{ text: title ? title.textContent.trim() : ADMONITIONS[name], bold: true }]));
        await walk(child, depth);
      } else if (name === 'informaltable' || name === 'table') {
        const title = titleOf(child);
        const block = table(child);
        if (block) await push(block);
        if (title) await push({ ...paragraph(runsOf(title)), style: 'caption' });
      } else if (name === 'figure' || name === 'informalfigure' || name === 'mediaobject' || name === 'example' || name === 'informalexample' || name === 'sidebar' || name === 'procedure' || name === 'step' || name === 'abstract' || name === 'partintro' || name === 'legalnotice') {
        if (name === 'mediaobject') { pictures.push(child); await flushPictures(); continue; }
        if (name === 'figure' || name === 'example') {
          await walk(child, depth);
          const title = titleOf(child);
          if (title) await push({ ...paragraph(runsOf(title)), style: 'caption' });
        } else await walk(child, depth);
      } else if (name === 'equation' || name === 'informalequation') {
        const math = [...child.getElementsByTagNameNS(MATHML, 'math')][0];
        if (math) await push(paragraph([{ text: OBJECT, object: { type: 'math', mathml: new XMLSerializer().serializeToString(math), display: true } }], { align: 'center' }));
        else losses.add('Equations given only as pictures');
      } else if (name === 'bridgehead') {
        await push(heading(Math.min(4, depth + 2), runsOf(child)));
      } else if (name === 'indexterm' || name === 'remark' || name === 'anchor') {
        // Not shown in the text.
      } else if (name === 'toc' || name === 'lot') {
        losses.add('Tables of contents written into the file, which Paper makes itself');
      } else if (child.children.length) {
        await walk(child, depth);
      } else if (child.textContent.trim()) {
        losses.add(`DocBook elements Paper does not know, kept as text (${name})`);
        await push(paragraph(runsOf(child)));
      }
    }
  }

  await walk(root, 0);
  await flushPictures();
  if (!blocks.length) blocks.push(paragraph([{ text: '' }]));
  losses.add('Page size, margins and styles, which DocBook leaves to the program that shows it');
  for (const block of blocks) if (block.kind === 'list') for (const item of block.items) item.runs = normaliseRuns(item.runs);
  return { document: { version: 1, type: 'paper', blocks }, images, losses };
}

// Writing

const isCode = (run) => run.font === CODE_FONT || /mono|courier|consol/i.test(run.font ?? '');

/**
 * The document as DocBook 4.5: headings make the sections, footnotes stay footnotes, formulas go as MathML.
 * @param {{blocks: Object[]}} document
 * @param {{shown?: (object: Object) => ?string}} options what a field or control shows
 * @returns {{text: string, losses: Losses}}
 */
export function writeDocbook(given, { shown = null } = {}) {
  // A table inside a cell is kept as its text, which this format holds.
  const { document, found: tablesInCells } = flattenNestedTables(withoutDeletions(given));
  const losses = new Losses();
  if (tablesInCells) losses.add('Tables inside tables, kept as text');
  const inline = (runs) => (runs ?? []).map((run) => {
    if (run.text === OBJECT) {
      const object = run.object;
      const own = shown?.(object);
      if (typeof own === 'string') return escapeText(own);
      if (object?.type === 'note') {
        if (object.kind === 'end') losses.add('Endnotes, written as footnotes');
        return `<footnote><para>${inline(object.runs)}</para></footnote>`;
      }
      if (object?.type === 'math') {
        if (!object.mathml) { losses.add('Formulas without MathML, written as their TeX'); return `<literal>${escapeText(object.tex ?? '')}</literal>`; }
        const math = object.mathml.replace(/^<math\b(?![^>]*xmlns=)/, `<math xmlns="${MATHML}"`).replace(/^<math\b/, '<mml:math').replace(/<\/math>\s*$/, '</mml:math>');
        return `<inlineequation>${math.replace(/<(\/?)(?!mml:)([A-Za-z][\w.-]*)/g, '<$1mml:$2').replace(/ xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML"/, ` xmlns:mml="${MATHML}"`)}</inlineequation>`;
      }
      if (object?.type === 'bookmark') return `<anchor id="${escapeAttr(String(object.name).replace(/[^\w.-]/g, '_'))}"/>`;
      if (object?.type === 'drawing') losses.add('Drawings in the text');
      return '';
    }
    if (run.text === '') return '';
    if (run.text.includes('\n')) losses.add('Line breaks inside paragraphs, written as spaces');
    let text = escapeText(run.text.replace(/\n/g, ' '));
    if (run.underline) losses.add('Underlining');
    if (run.color || run.highlight) losses.add('Text colour and highlighting');
    if (isCode(run)) text = `<literal>${text}</literal>`;
    if (run.sup) text = `<superscript>${text}</superscript>`;
    if (run.sub) text = `<subscript>${text}</subscript>`;
    if (run.italic) text = `<emphasis>${text}</emphasis>`;
    if (run.bold) text = `<emphasis role="bold">${text}</emphasis>`;
    if (run.strike) text = `<emphasis role="strikethrough">${text}</emphasis>`;
    if (run.link) text = run.link.startsWith('#') ? `<link linkend="${escapeAttr(run.link.slice(1).replace(/[^\w.-]/g, '_'))}">${text}</link>` : `<ulink url="${escapeAttr(run.link)}">${text}</ulink>`;
    return text;
  }).join('');

  const out = [];
  const open = [];
  const close = (to) => { while (open.length > to) out.push(`</sect${open.pop()}>`); };
  // A section holds its text before any section inside it, so text after a deeper one opens nothing new.
  const body = (xml) => out.push(xml);

  const list = (block) => {
    const ordered = block.listType === 'number';
    const tag = ordered ? 'orderedlist' : 'itemizedlist';
    const parts = [`<${tag}>`];
    let level = 0;
    const items = block.items ?? [];
    items.forEach((item, i) => {
      const want = item.level ?? 0;
      while (level < want) { parts.push(`<${tag}>`); level += 1; }
      while (level > want) { parts.push(`</listitem></${tag}>`); level -= 1; }
      if (i > 0 && (items[i - 1].level ?? 0) >= want) parts.push('</listitem>');
      parts.push(`<listitem><para>${inline(item.runs)}</para>`);
    });
    while (level > 0) { parts.push(`</listitem></${tag}>`); level -= 1; }
    if (items.length) parts.push('</listitem>');
    parts.push(`</${tag}>`);
    return parts.join('');
  };

  const table = (block) => {
    const rows = block.rows ?? [];
    const width = Math.max(1, ...rows.map((r) => r.cells.length));
    const head = rows.filter((r, i) => r.header && rows.slice(0, i).every((x) => x.header));
    const rest = rows.slice(head.length);
    const row = (r) => `<row>${r.cells.map((cell, c) => {
      if (cell.covered) return '';
      const span = cell.colspan > 1 ? ` namest="c${c + 1}" nameend="c${c + cell.colspan}"` : '';
      const more = cell.rowspan > 1 ? ` morerows="${cell.rowspan - 1}"` : '';
      return `<entry${span}${more}><para>${inline(cell.runs)}</para></entry>`;
    }).join('')}</row>`;
    return `<informaltable><tgroup cols="${width}">${Array.from({ length: width }, (_, i) => `<colspec colname="c${i + 1}"/>`).join('')}${head.length ? `<thead>${head.map(row).join('')}</thead>` : ''}<tbody>${(rest.length ? rest : [{ cells: Array(width).fill({ runs: [] }) }]).map(row).join('')}</tbody></tgroup></informaltable>`;
  };

  for (const block of document.blocks ?? []) {
    switch (block.kind) {
      case 'heading': {
        const level = Math.max(1, Math.min(5, block.level ?? 1));
        close(open.findLastIndex((l) => l < level) + 1);
        while ((open[open.length - 1] ?? 0) < level - 1) { const next = (open[open.length - 1] ?? 0) + 1; open.push(next); out.push(`<sect${next}><title></title>`); }
        open.push(level);
        out.push(`<sect${level}><title>${inline(block.runs)}</title>`);
        break;
      }
      case 'list': body(list(block)); break;
      case 'table': body(table(block)); break;
      case 'code': body(`<programlisting>${escapeText((block.runs ?? []).map((r) => r.text).join(''))}</programlisting>`); break;
      case 'quote': body(`<blockquote><para>${inline(block.runs)}</para></blockquote>`); break;
      case 'image': losses.add('Pictures, which a DocBook file keeps in files of their own'); break;
      case 'chart': losses.add('Charts'); break;
      case 'toc': case 'index': losses.add('Tables of contents and indexes, which DocBook tools make themselves'); break;
      default:
        if (Array.isArray(block.runs)) {
          const text = inline(block.runs);
          if (text.trim()) body(`<para>${text}</para>`);
        }
    }
  }
  close(0);
  losses.add('Page size, margins and styles, which DocBook leaves to the program that shows it');
  const content = out.join('\n') || '<para></para>';
  return {
    text: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE article PUBLIC "-//OASIS//DTD DocBook XML V4.5//EN" "http://www.oasis-open.org/docbook/xml/4.5/docbookx.dtd">\n<article>\n${content}\n</article>\n`,
    losses,
  };
}
