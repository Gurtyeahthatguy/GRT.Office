/** The two large files of the baseline measures, made the same every time: a 300-page .docx and a 100,000-row .xlsx. */
// Usage: node large-files.mjs <folder>; needs soffice and pdfinfo.

import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const PAGES = 300;
export const ROWS = 100000;

const WORDS = ('the of and to in is that for it as with was on be by this are from or have an they which one you were all we can there '
  + 'paper sheet column table chapter value report total number market season letter river garden window morning question answer '
  + 'carta foglio colonna tabella capitolo valore totale numero mercato stagione lettera fiume giardino finestra mattina domanda risposta').split(' ');
const CITIES = ['Torino', 'Milano', 'Genova', 'Napoli', 'Roma', 'Palermo', 'Trieste', 'Verona'];

/** A small seeded generator, so the files are the same on every machine. */
function random(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const escapeXml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function sentence(next) {
  const n = 8 + Math.floor(next() * 10);
  const words = Array.from({ length: n }, () => WORDS[Math.floor(next() * WORDS.length)]);
  return `${words.join(' ').replace(/^./, (c) => c.toUpperCase())}.`;
}

/** A flat ODF text of one chapter a page: a heading and paragraphs that fit the page, then a break. */
function longText() {
  const next = random(2026);
  const body = [];
  for (let page = 1; page <= PAGES; page += 1) {
    body.push(`<text:h text:style-name="${page === 1 ? 'First' : 'Chapter'}" text:outline-level="1">Chapter ${page}</text:h>`);
    for (let p = 0; p < 5; p += 1) body.push(`<text:p text:style-name="Body">${escapeXml(Array.from({ length: 4 }, () => sentence(next)).join(' '))}</text:p>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.text">
<office:automatic-styles>
<style:style style:name="First" style:family="paragraph" style:parent-style-name="Heading_20_1"/>
<style:style style:name="Chapter" style:family="paragraph" style:parent-style-name="Heading_20_1"><style:paragraph-properties fo:break-before="page"/></style:style>
<style:style style:name="Body" style:family="paragraph" style:parent-style-name="Text_20_body"/>
</office:automatic-styles>
<office:body><office:text>
${body.join('\n')}
</office:text></office:body></office:document>
`;
}

/** Rows of an order list: numbers, dates, text and a total. */
function longSheet() {
  const next = random(2027);
  const lines = ['Order,Date,Customer,City,Quantity,Price,Total,Note'];
  for (let row = 1; row <= ROWS; row += 1) {
    const day = new Date(Date.UTC(2026, 0, 1) + Math.floor(next() * 365) * 86400000).toISOString().slice(0, 10);
    const quantity = 1 + Math.floor(next() * 50);
    const price = Math.round(next() * 20000) / 100;
    lines.push([row, day, `Customer ${1 + Math.floor(next() * 5000)}`, CITIES[Math.floor(next() * CITIES.length)], quantity, price, (quantity * price).toFixed(2), WORDS[Math.floor(next() * WORDS.length)]].join(','));
  }
  return `${lines.join('\n')}\n`;
}

function soffice(args, out) {
  const profile = join(out, 'lo-profile');
  const result = spawnSync('soffice', [`-env:UserInstallation=file://${profile}`, '--headless', '--norestore', ...args, '--outdir', out],
    { encoding: 'utf8', timeout: 600000, env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } });
  if (result.status !== 0) throw new Error(`soffice failed: ${result.stderr || result.stdout}`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const out = process.argv[2];
  if (!out) throw new Error('Usage: node large-files.mjs <folder>');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'long-text.fodt'), longText());
  writeFileSync(join(out, 'long-sheet.csv'), longSheet());
  soffice(['--convert-to', 'docx', join(out, 'long-text.fodt')], out);
  soffice(['--infilter=CSV:44,34,76,1', '--convert-to', 'xlsx', join(out, 'long-sheet.csv')], out);
  soffice(['--convert-to', 'pdf', join(out, 'long-text.docx')], out);
  const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [join(out, 'long-text.pdf')], { encoding: 'utf8' }))?.[1]);
  for (const name of ['long-text.docx', 'long-sheet.xlsx']) if (!existsSync(join(out, name))) throw new Error(`${name} was not made`);
  console.log(`long-text.docx: ${pages} pages in LibreOffice; long-sheet.xlsx: ${ROWS} rows`);
}
