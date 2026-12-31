/** How alike two PDFs are, page by page: where the ink lies, drawn small in grey and counted cell by cell, and which words each page holds. */
// Usage: node score.mjs <grt.pdf> <libreoffice.pdf> prints the score of the file and of each page.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/** Dots per inch of the drawn pages, and the cells a page is cut into: coarse enough that a line moved by a few points still counts. */
export const DPI = 40;
export const CELLS = { across: 24, down: 34 };

/** A PGM image as width, height and grey bytes. */
export function readPgm(bytes) {
  const header = [];
  let at = 0;
  while (header.length < 4) {
    while (/\s/.test(String.fromCharCode(bytes[at]))) at += 1;
    if (bytes[at] === 0x23) { while (bytes[at] !== 0x0a) at += 1; continue; }
    let token = '';
    while (!/\s/.test(String.fromCharCode(bytes[at]))) token += String.fromCharCode(bytes[at++]);
    header.push(token);
  }
  if (header[0] !== 'P5' || header[3] !== '255') throw new Error('not an 8-bit PGM');
  return { width: Number(header[1]), height: Number(header[2]), grey: bytes.subarray(at + 1) };
}

/** The ink of each cell of a page, from 0 for white to 1 for black, with the page's size beside it. */
export function inkGrid({ width, height, grey }) {
  const ink = new Float64Array(CELLS.across * CELLS.down);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(CELLS.down - 1, Math.floor((y * CELLS.down) / height));
    for (let x = 0; x < width; x += 1) {
      ink[row * CELLS.across + Math.min(CELLS.across - 1, Math.floor((x * CELLS.across) / width))] += (255 - grey[y * width + x]) / 255;
    }
  }
  const area = (width * height) / ink.length;
  return { ink: spread(ink.map((v) => v / area)), width, height };
}

/** Each cell's ink shared with its neighbours, so content moved by about a centimetre still meets itself. */
function spread(ink) {
  const out = new Float64Array(ink.length);
  for (let row = 0; row < CELLS.down; row += 1) {
    for (let col = 0; col < CELLS.across; col += 1) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const r = row + dy;
          const c = col + dx;
          if (r >= 0 && r < CELLS.down && c >= 0 && c < CELLS.across) { sum += ink[r * CELLS.across + c]; n += 1; }
        }
      }
      out[row * CELLS.across + col] = sum / n;
    }
  }
  return out;
}

/** 1 when two pages put the same ink in the same places, 0 when they share none; a page against a missing one is 0. */
export function pageScore(a, b) {
  if (!a || !b) return 0;
  // A page of another shape, A4 against Letter or 4:3 against 16:9, is not the same page however alike its ink.
  if (Math.abs(a.width / a.height - b.width / b.height) > 0.02 * (b.width / b.height)) return 0;
  let same = 0;
  let total = 0;
  for (let i = 0; i < a.ink.length; i += 1) {
    same += Math.min(a.ink[i], b.ink[i]);
    total += Math.max(a.ink[i], b.ink[i]);
  }
  return total === 0 ? 1 : same / total;
}

/** Every page of a PDF as an ink grid. */
export function pdfInk(pdf) {
  const dir = mkdtempSync(join(process.env.GRT_SCRATCH ?? tmpdir(), 'grt-fidelity-'));
  try {
    execFileSync('pdftoppm', ['-gray', '-r', String(DPI), pdf, join(dir, 'p')], { timeout: 120000 });
    return readdirSync(dir).filter((n) => n.endsWith('.pgm')).sort().map((n) => inkGrid(readPgm(readFileSync(join(dir, n)))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The words of each page of a PDF, counted, as pdftotext reads them. */
export function pdfWords(pdf) {
  const text = execFileSync('pdftotext', ['-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 28 });
  return text.split('\f').map((page) => {
    const counts = new Map();
    for (const word of page.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) counts.set(word, (counts.get(word) ?? 0) + 1);
    return counts;
  });
}

/** 1 when two pages hold the same words as often, 0 when they share none; null when neither has any. */
export function wordScore(a, b) {
  if (!a?.size && !b?.size) return null;
  let same = 0;
  let total = 0;
  for (const word of new Set([...(a ?? new Map()).keys(), ...(b ?? new Map()).keys()])) {
    same += Math.min(a?.get(word) ?? 0, b?.get(word) ?? 0);
    total += Math.max(a?.get(word) ?? 0, b?.get(word) ?? 0);
  }
  return same / total;
}

/** A page of a PDF read both ways: where its ink lies and which words it holds. */
export function pdfPages(pdf) {
  const ink = pdfInk(pdf);
  const words = pdfWords(pdf);
  return ink.map((grid, i) => ({ ...grid, words: words[i] }));
}

/** A page's score: the mean of the ink and the words, or the ink alone on a page without words. */
export function bothScore(a, b) {
  const ink = pageScore(a, b);
  const words = a && b ? wordScore(a.words, b.words) : 0;
  return words === null ? ink : (ink + words) / 2;
}

/** The score of a file: its pages' scores averaged over the longer of the two, so a missing or extra page counts as 0. */
export function fileScore(grt, libreoffice) {
  const pages = Array.from({ length: Math.max(grt.length, libreoffice.length) }, (_, i) => bothScore(grt[i], libreoffice[i]));
  return { score: pages.length ? pages.reduce((s, p) => s + p, 0) / pages.length : 1, pages, grtPages: grt.length, libreofficePages: libreoffice.length };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const [grt, libreoffice] = process.argv.slice(2);
  console.log(JSON.stringify(fileScore(pdfPages(grt), pdfPages(libreoffice))));
}
