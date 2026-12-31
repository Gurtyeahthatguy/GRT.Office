// @vitest-environment jsdom
import { describe, it, expect, afterAll } from 'vitest';
import { join } from 'node:path';
import { writeFileSync, readFileSync } from 'node:fs';
import { readMathType, writeMathType, mtefFromMathml, isMathTypeFile } from '../src/js/core/formats/mathtype.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readDoc } from '../src/js/core/formats/doc.js';
import { readDocx } from '../src/js/core/formats/docx-read.js';
import { readRtf } from '../src/js/core/formats/rtf-read.js';
import { Package, encodeBlock } from '../src/js/core/package.js';
import { OBJECT } from '../src/js/core/editor/model.js';
import { oracleAvailable, scratch, cleanup, convert, writeBlock, readBlock } from '../../../scripts/oracle.mjs';

const M = (body) => `<math xmlns="http://www.w3.org/1998/Math/MathML">${body}</math>`;
/** A formula's tokens in order, and the shapes round them, which is what must come through. */
const tokens = (mathml) => {
  const doc = new DOMParser().parseFromString(mathml.replace(/<annotation[\s\S]*?<\/annotation>/g, ''), 'application/xml');
  return [...doc.getElementsByTagName('*')].filter((e) => ['mi', 'mn', 'mo', 'mtext'].includes(e.localName)).map((e) => e.textContent.trim()).join('').replace(/\s/g, '').replace(/−/g, '-');
};
const shape = (mathml) => {
  const doc = new DOMParser().parseFromString(mathml, 'application/xml');
  return [...doc.getElementsByTagName('*')].map((e) => e.localName).filter((n) => ['mfrac', 'msqrt', 'mroot', 'msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover', 'mtable'].includes(n)).join(',');
};

const SAMPLES = {
  frac: '<mfrac><mi>a</mi><mn>2</mn></mfrac><mo>+</mo><msqrt><mi>x</mi></msqrt>',
  root: '<mroot><mi>x</mi><mn>3</mn></mroot>',
  scripts: '<msubsup><mi>x</mi><mi>i</mi><mn>2</mn></msubsup><mo>=</mo><msup><mi>e</mi><mi>α</mi></msup>',
  sum: '<munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>0</mn></mrow><mi>n</mi></munderover><mi>i</mi>',
  int: '<msubsup><mo>∫</mo><mi>a</mi><mi>b</mi></msubsup><mi>f</mi><mi>d</mi><mi>x</mi>',
  fence: '<mrow><mo>(</mo><mi>a</mi><mo>+</mo><mi>b</mi><mo>)</mo></mrow>',
  matrix: '<mtable><mtr><mtd><mi>a</mi></mtd><mtd><mi>b</mi></mtd></mtr><mtr><mtd><mi>c</mi></mtd><mtd><mi>d</mi></mtd></mtr></mtable>',
  limit: '<munder><mo>lim</mo><mrow><mi>x</mi><mo>→</mo><mn>0</mn></mrow></munder><mi>f</mi>',
  nested: '<mfrac><mrow><mn>1</mn><mo>+</mo><msqrt><mfrac><mi>a</mi><mi>b</mi></mfrac></msqrt></mrow><msup><mi>e</mi><mrow><mo>-</mo><msup><mi>x</mi><mn>2</mn></msup></mrow></msup></mfrac>',
};

describe('MathType 3', () => {
  it('comes back as it went', () => {
    for (const [name, body] of Object.entries(SAMPLES)) {
      const { bytes } = writeMathType(M(body));
      expect(isMathTypeFile(bytes), name).toBe(true);
      const back = readMathType(bytes);
      expect(tokens(back), name).toBe(tokens(M(body)));
      expect(shape(back), name).toBe(shape(M(body)));
    }
  });

  it('writes accents on one letter as Equation Editor marks them, and reads them back', () => {
    const back = readMathType(writeMathType(M('<mover accent="true"><mi>a</mi><mo>^</mo></mover><mover><mi>v</mi><mo>→</mo></mover>')).bytes);
    expect(back).toContain('<mover accent="true"><mi>a</mi><mo>^</mo></mover>');
    expect(back).toContain('<mo>→</mo></mover>');
  });

  it('reads Greek and signs written in the Symbol font, as old files have them', () => {
    // Version 3 header, then a line of lower-case Greek "a" and the Symbol font's "less or equal".
    const mtef = Uint8Array.from([3, 1, 1, 3, 0, 10, 1, 2, 4 + 128, 0x61, 0, 2, 6 + 128, 0xA3, 0xF0, 2, 3 + 128, 0x78, 0, 0, 0]);
    expect(tokens(readMathType(mtef))).toBe('α≤x');
  });

  it('refuses damaged and hostile formulas without hanging', () => {
    const { mtef } = mtefFromMathml(M(SAMPLES.nested));
    // A cut formula gives what it holds, or says it ends too soon.
    try { expect(typeof readMathType(mtef.subarray(0, 20))).toBe('string'); } catch (error) { expect(error.message).toMatch(/ends too soon/); }
    const deep = [3, 1, 1, 3, 0];
    for (let i = 0; i < 200; i += 1) deep.push(1);
    expect(() => readMathType(Uint8Array.from(deep))).toThrow(/nested too deeply|ends too soon/);
    expect(readMathType(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('reads the formula of an Equation Editor object in a .docx', () => {
    const { bytes } = writeMathType(M(SAMPLES.frac));
    const text = (s) => new TextEncoder().encode(s);
    const pkg = new Package(new Map([
      ['[Content_Types].xml', text('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')],
      ['_rels/.rels', text('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')],
      ['word/_rels/document.xml.rels', text('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject1.bin"/></Relationships>')],
      ['word/document.xml', text('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:v="urn:schemas-microsoft-com:vml"><w:body><w:p><w:r><w:t xml:space="preserve">Area </w:t></w:r><w:r><w:object><v:shape id="s1"/><o:OLEObject Type="Embed" ProgID="Equation.3" ShapeID="s1" DrawAspect="Content" ObjectID="_1" r:id="rId5"/></w:object></w:r></w:p></w:body></w:document>')],
      ['word/embeddings/oleObject1.bin', bytes],
    ]));
    const back = readDocx(pkg);
    const run = back.document.blocks[0].runs.find((r) => r.text === OBJECT);
    expect(run.object.type).toBe('math');
    expect(tokens(run.object.mathml)).toBe(tokens(M(SAMPLES.frac)));
  });

  it('reads the formula of an Equation Editor object in RTF, from its OLE 1 data', () => {
    const { bytes } = writeMathType(M(SAMPLES.root));
    const name = new TextEncoder().encode('Equation.3\0');
    const ole1 = new Uint8Array(4 + 4 + 4 + name.length + 4 + 4 + 4 + bytes.length);
    const view = new DataView(ole1.buffer);
    view.setUint32(0, 0x0501, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, name.length, true);
    ole1.set(name, 12);
    let at = 12 + name.length;
    view.setUint32(at, 0, true); view.setUint32(at + 4, 0, true); view.setUint32(at + 8, bytes.length, true);
    ole1.set(bytes, at + 12);
    const hex = [...ole1].map((b) => b.toString(16).padStart(2, '0')).join('').replace(/(.{128})/g, '$1\n');
    const rtf = `{\\rtf1\\ansi{\\fonttbl{\\f0 Times;}}\\pard Root {\\object\\objemb{\\*\\objclass Equation.3}\\objw300\\objh300{\\*\\objdata ${hex}}{\\result{\\pict\\wmetafile8 0100}}} end\\par}`;
    const back = readRtf(new TextEncoder().encode(rtf));
    const runs = back.document.blocks[0].runs;
    const math = runs.find((r) => r.object?.type === 'math');
    expect(tokens(math.object.mathml)).toBe(tokens(M(SAMPLES.root)));
    expect(runs.map((r) => (r.object ? '' : r.text)).join('')).toBe('Root  end');
  });

  describe.runIf(oracleAvailable())('against LibreOffice', () => {
    const dir = scratch();
    afterAll(() => cleanup(dir));

    it('LibreOffice reads the MathType GRT writes', () => {
      for (const [name, body] of Object.entries(SAMPLES)) {
        const file = join(dir, `${name}.xxx`);
        writeFileSync(file, writeMathType(M(body)).bytes);
        const back = readFileSync(convert(file, 'mml:MathML XML (Math)', join(dir, 'lo-read'), 'MathType 3.x'), 'utf8');
        expect(tokens(back), name).toBe(tokens(M(body)));
        expect(shape(back), name).toBe(shape(M(body)));
      }
    }, 240000);

    it('GRT reads the MathType LibreOffice writes', () => {
      // LibreOffice leaves relations such as = out of the MathType it writes, so these have none outside limits.
      SAMPLES.subsup = '<msubsup><mi>x</mi><mi>i</mi><mn>2</mn></msubsup>';
      for (const name of ['frac', 'root', 'subsup', 'sum', 'matrix']) {
        const file = join(dir, `${name}.mml`);
        writeFileSync(file, M(SAMPLES[name]));
        const back = readMathType(new Uint8Array(readFileSync(convert(file, 'bin:MathType 3.x', join(dir, 'lo-write')))));
        expect(tokens(back), name).toBe(tokens(M(SAMPLES[name])));
      }
    }, 240000);

    it('reads the formulas of a .doc LibreOffice writes', () => {
      const odt = join(dir, 'formula.odt');
      const doc = { blocks: [{ kind: 'paragraph', runs: [{ text: 'Area ' }, { text: OBJECT, object: { type: 'math', mathml: M(SAMPLES.frac) } }, { text: ' end' }] }] };
      writeBlock(encodeBlock(writeOdt(doc, new Map()).entries), odt);
      const back = readDoc(new Uint8Array(readFileSync(convert(odt, 'doc:MS Word 97', join(dir, 'doc')))));
      const runs = back.document.blocks.flatMap((b) => b.runs ?? []);
      const math = runs.find((r) => r.object?.type === 'math');
      expect(math).toBeTruthy();
      expect(tokens(math.object.mathml)).toBe(tokens(M(SAMPLES.frac)));
      expect(runs.map((r) => (r.text === OBJECT ? '' : r.text)).join('')).toContain('Area');
    }, 120000);
  });
});
