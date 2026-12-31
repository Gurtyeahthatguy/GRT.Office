// @vitest-environment jsdom

/** UOF text documents of 2007, written here with the element names the standard and LibreOffice's import stylesheet use. */

import { describe, it, expect } from 'vitest';
import { readUof } from '../src/js/core/formats/uof.js';
import { readOldText, OLD_TEXT_EXTENSIONS } from '../src/js/core/formats/old-text.js';

const uof = (body, extra = '') => `<?xml version="1.0" encoding="UTF-8"?>
<uof:UOF xmlns:uof="http://schemas.uof.org/cn/2003/uof" xmlns:字="http://schemas.uof.org/cn/2003/uof-wordproc" uof:语言="cn" uof:版本="1.0" uof:mimetype="vnd.uof.text">
<uof:字体集><uof:字体声明 uof:标识符="F1" uof:名称="Times New Roman" uof:字体族="Roman"/></uof:字体集>
${extra}<uof:文字处理><字:主体>${body}</字:主体></uof:文字处理></uof:UOF>`;

const SAMPLE = uof(`
<字:段落><字:段落属性><字:大纲级别>1</字:大纲级别></字:段落属性><字:句><字:文本串>Report</字:文本串></字:句></字:段落>
<字:段落><字:段落属性><字:对齐 字:水平对齐="center"/></字:段落属性>
  <字:句><字:句属性><字:字体 字:西文字体引用="F1" 字:字号="14"/><字:粗体 字:值="true"/></字:句属性><字:文本串>Bold</字:文本串></字:句>
  <字:句><字:空格符 字:个数="2"/><字:句属性><字:斜体 字:值="true"/><字:下划线 字:类型="single"/></字:句属性><字:文本串>italic</字:文本串><字:制表符/></字:句>
  <字:句><字:句属性><字:位置>super</字:位置><字:删除线 字:类型="single"/></字:句属性><字:文本串>2</字:文本串><字:分页符/></字:句>
</字:段落>
<字:文字表><字:行><字:单元格><字:单元格属性><字:跨列 字:值="2"/></字:单元格属性><字:段落><字:句><字:文本串>Wide</字:文本串></字:句></字:段落></字:单元格></字:行>
<字:行><字:单元格><字:段落><字:句><字:文本串>A</字:文本串></字:句></字:段落></字:单元格><字:单元格><字:段落><字:句><字:文本串>B</字:文本串></字:句></字:段落></字:单元格></字:行></字:文字表>
<字:段落><字:句><字:文本串>中文 text</字:文本串><字:换行符/><字:文本串>next line</字:文本串></字:句></字:段落>`);

describe('UOF text documents', () => {
  it('reads headings, paragraphs, runs and their looks, tables and breaks', () => {
    const { document, losses } = readUof(new TextEncoder().encode(SAMPLE));
    const [title, para, table, last] = document.blocks;
    expect(title).toMatchObject({ kind: 'heading', level: 1 });
    expect(title.runs.map((r) => r.text).join('')).toBe('Report');
    expect(para.align).toBe('center');
    expect(para.runs[0]).toEqual({ text: 'Bold', bold: true, size: 14, font: 'Times New Roman' });
    expect(para.runs.map((r) => r.text).join('')).toBe('Bold  italic\t2');
    expect(para.runs.find((r) => r.text.includes('italic'))).toMatchObject({ italic: true, underline: true });
    expect(para.runs.find((r) => r.text === '2')).toMatchObject({ sup: true, strike: true });
    expect(table.kind).toBe('table');
    expect(table.breakBefore).toBe(true);
    expect(table.rows[0].cells[0]).toMatchObject({ colspan: 2 });
    expect(table.rows[1].cells.map((c) => c.runs[0].text)).toEqual(['A', 'B']);
    expect(last.runs.map((r) => r.text).join('')).toBe('中文 text\nnext line');
    expect(losses.lines()).toEqual([]);
  });

  it('opens through the old formats', async () => {
    expect(OLD_TEXT_EXTENSIONS).toEqual(expect.arrayContaining(['uot', 'uof']));
    const bytes = new TextEncoder().encode(uof('<字:段落><字:句><字:文本串>Hi</字:文本串></字:句></字:段落>'));
    const { document } = await readOldText('uot', { bytes: async () => bytes }, { readOdt: null });
    expect(document.blocks[0].runs[0].text).toBe('Hi');
  });
});

describe('UOF files that are damaged or hostile', () => {
  it('refuses spreadsheets, packages, other XML, entities and broken XML', () => {
    const sheet = '<uof:UOF xmlns:uof="http://schemas.uof.org/cn/2003/uof"><uof:电子表格/></uof:UOF>';
    expect(() => readUof(sheet)).toThrow('UOF text documents only');
    expect(() => readUof(Uint8Array.from([0x50, 0x4b, 3, 4]))).toThrow('UOF 2 package');
    expect(() => readUof('<html/>')).toThrow('not a UOF document');
    expect(() => readUof('<!DOCTYPE x [<!ENTITY a "aaaa">]><uof:UOF xmlns:uof="http://schemas.uof.org/cn/2003/uof"/>')).toThrow('entities');
    expect(() => readUof('<uof:UOF xmlns:uof="http://schemas.uof.org/cn/2003/uof"><uof:文字处理>')).toThrow('not well-formed');
  });

  it('bounds tables inside tables and nesting', () => {
    let nested = '<字:段落><字:句><字:文本串>core</字:文本串></字:句></字:段落>';
    for (let i = 0; i < 20; i += 1) nested = `<字:文字表><字:行><字:单元格>${nested}</字:单元格></字:行></字:文字表>`;
    const { document, losses } = readUof(uof(nested));
    expect(document.blocks).toHaveLength(1);
    expect(losses.lines()[0]).toMatch(/^Tables inside tables, kept as text/);
    expect(() => readUof(uof('<字:段落>'.repeat(300) + '</字:段落>'.repeat(300)))).toThrow('nested more than');
  });
});
