/**
 * Unified Office Format text documents (.uot, .uof), China's office standard of 2007, read only:
 * paragraphs, headings by outline level, alignment, tables, and runs' bold, italic, underline, strike-through,
 * raised and lowered letters, size and font. The names of its elements are Chinese, as the standard writes them.
 */

import { parseXml, kids, kid } from '../xml.js';
import { Losses } from '../losses.js';
import { paragraph, heading, tableBlock } from './flow.js';

export const UOF_TEXT_EXTENSIONS = ['uot', 'uof'];

const UOF = 'http://schemas.uof.org/cn/2003/uof';
const WP = 'http://schemas.uof.org/cn/2003/uof-wordproc';
const MAX_BLOCKS = 500_000;
const MAX_DEPTH = 8;

const wp = (element, name) => element?.getAttributeNS(WP, name) ?? null;
const yes = (element) => ['true', '1'].includes(wp(element, '值'));

/** Reads a UOF text document, its bytes or its text, into a Paper document. */
export function readUof(source) {
  if (typeof source !== 'string' && source[0] === 0x50 && source[1] === 0x4b) throw new Error('This is a UOF 2 package, which GRT does not open: GRT opens the single-file UOF of 2007');
  const text = typeof source === 'string' ? source : new TextDecoder('utf-8').decode(source);
  const doc = parseXml(text, 'This UOF document');
  const root = doc.documentElement;
  if (root.namespaceURI !== UOF || root.localName !== 'UOF') throw new Error('This is not a UOF document');
  const body = kid(kid(root, UOF, '文字处理'), WP, '主体');
  if (!body) throw new Error('This UOF document holds no text: GRT opens UOF text documents only');
  const losses = new Losses();
  const fonts = new Map(kids(kid(root, UOF, '字体集'), UOF, '字体声明').map((f) => [f.getAttributeNS(UOF, '标识符'), f.getAttributeNS(UOF, '名称')]));

  const marksOf = (props) => {
    const marks = {};
    if (!props) return marks;
    const font = kid(props, WP, '字体');
    const size = Number(wp(font, '字号'));
    if (size > 0 && size < 400) marks.size = size;
    const face = wp(font, '西文字体引用');
    if (face) marks.font = fonts.get(face) || face.replace(/_/g, ' ');
    if (yes(kid(props, WP, '粗体'))) marks.bold = true;
    if (yes(kid(props, WP, '斜体'))) marks.italic = true;
    const under = wp(kid(props, WP, '下划线'), '类型');
    if (under && under !== 'none') marks.underline = true;
    const strike = wp(kid(props, WP, '删除线'), '类型');
    if (strike && strike !== 'none') marks.strike = true;
    const position = kid(props, WP, '位置')?.textContent.trim() ?? '';
    if (/^super/.test(position) || Number.parseFloat(position) > 0) marks.sup = true;
    if (/^sub/.test(position) || Number.parseFloat(position) < 0) marks.sub = true;
    if (wp(props, '式样引用')) losses.add('Character styles of UOF documents, their own looks kept');
    return marks;
  };

  let breakNext = false;
  const runsOf = (para) => {
    const runs = [];
    for (const run of kids(para, WP, '句')) {
      const marks = marksOf(kid(run, WP, '句属性'));
      for (const part of kids(run)) {
        if (part.namespaceURI !== WP) continue;
        switch (part.localName) {
          case '文本串': runs.push({ text: part.textContent, ...marks }); break;
          case '空格符': runs.push({ text: ' '.repeat(Math.max(1, Math.min(1000, Number(wp(part, '个数')) || 1))), ...marks }); break;
          case '制表符': runs.push({ text: '\t', ...marks }); break;
          case '换行符': runs.push({ text: '\n', ...marks }); break;
          case '分页符': breakNext = true; break;
          case '锚点': losses.add('Pictures and drawings of UOF documents, left out'); break;
          case '脚注': case '尾注': losses.add('Footnotes and endnotes of UOF documents, left out'); break;
          default: break;
        }
      }
    }
    return runs;
  };

  const paragraphBlock = (para) => {
    const props = kid(para, WP, '段落属性');
    const level = Number(kid(props, WP, '大纲级别')?.textContent);
    const align = { right: 'right', center: 'center', justified: 'justify', distributed: 'justify' }[wp(kid(props, WP, '对齐'), '水平对齐')] ?? 'left';
    const runs = runsOf(para);
    const block = level >= 1 && level <= 9 ? heading(Math.min(level, 6), runs.map(({ bold, size, ...r }) => r)) : paragraph(runs, { align });
    if (kid(props, WP, '自动编号信息')) losses.add('Numbering of UOF paragraphs, left out');
    return block;
  };

  const cellRuns = (cell, depth) => kids(cell).flatMap((child, i) => {
    const gap = i ? [{ text: ' ' }] : [];
    if (child.namespaceURI === WP && child.localName === '段落') return [...gap, ...runsOf(child)];
    if (child.namespaceURI === WP && child.localName === '文字表') {
      if (depth >= MAX_DEPTH) return [];
      losses.add('Tables inside tables, kept as text');
      return [...gap, ...kids(child, WP, '行').flatMap((row) => kids(row, WP, '单元格').flatMap((c) => [{ text: ' ' }, ...cellRuns(c, depth + 1)]))];
    }
    return [];
  });

  const blocks = [];
  const push = (block) => {
    if (blocks.length >= MAX_BLOCKS) { losses.add('Paragraphs past half a million, left out'); return; }
    if (breakNext && blocks.length) block.breakBefore = true;
    breakNext = false;
    blocks.push(block);
  };
  const walk = (parent, depth) => {
    for (const child of kids(parent)) {
      if (child.namespaceURI !== WP) continue;
      if (child.localName === '段落') {
        const before = breakNext;
        const block = paragraphBlock(child);
        // A break inside a paragraph moves what follows it to the next page.
        const after = breakNext;
        breakNext = before;
        push(block);
        breakNext = after;
      } else if (child.localName === '文字表') {
        const rows = kids(child, WP, '行').map((row) => ({
          cells: kids(row, WP, '单元格').map((cell) => ({
            runs: cellRuns(cell, 0),
            colspan: Number(wp(kid(kid(cell, WP, '单元格属性'), WP, '跨列'), '值')) || 1,
          })),
        }));
        if (rows.length) push(tableBlock(rows));
      } else if (child.localName === '分节' && depth < MAX_DEPTH) walk(child, depth + 1);
    }
  };
  walk(body, 0);
  if (!blocks.length) blocks.push(paragraph([]));
  return { document: { version: 1, type: 'paper', blocks }, images: new Map(), losses };
}
