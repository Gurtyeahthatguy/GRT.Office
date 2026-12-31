/** Text recognised in pictures of pages, by Tesseract running here: nothing leaves the computer, nothing is kept after. */

/** The languages Read carries, by Tesseract's names. */
export const OCR_LANGUAGES = { ita: 'Italiano', eng: 'English' };

const vendor = new URL('../vendor/tesseract/', import.meta.url).href;
let library = null;

/** wasm-feature-detect's SIMD test: a function that returns a 128-bit vector. */
const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

/**
 * Which of the two cores Read carries this webview can run. Left to itself, Tesseract would ask for a relaxed-SIMD
 * core Read does not carry as soon as a webview offered relaxed SIMD.
 */
export function coreFile(validate = (bytes) => WebAssembly.validate(bytes)) {
  let simd = false;
  try { simd = validate(SIMD_TEST); } catch { /* no WebAssembly validation: the plain core */ }
  return simd ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js';
}

/**
 * A recogniser for some languages; close it when done.
 * @param {string[]} languages
 * @param {(progress: number) => void} onProgress
 */
export async function recogniser(languages, onProgress = () => {}) {
  library ??= await import('../vendor/tesseract/tesseract.esm.js');
  const create = library.createWorker ?? library.default?.createWorker;
  return create(languages.join('+'), 1, {
    workerPath: `${vendor}worker.js`,
    corePath: `${vendor}${coreFile()}`,
    langPath: vendor.replace(/\/$/, ''),
    gzip: false,
    // A worker from the program's own file, and no copy of the language data stored in the browser's database.
    workerBlobURL: false,
    cacheMethod: 'none',
    logger: (m) => { if (m.status === 'recognizing text') onProgress(m.progress); },
  });
}

/**
 * The words of one page picture, each with its box as fractions of the page.
 * @param {Object} worker from recogniser()
 * @param {HTMLCanvasElement} canvas the page drawn at a good resolution
 * @returns {Promise<{text: string, x: number, y: number, w: number, h: number, l: number, b?: number[], lh?: number}[]>} l is the line, b its baseline, lh its height
 */
export async function wordsOf(worker, canvas) {
  const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
  const words = [];
  const fx = (v) => v / canvas.width;
  const fy = (v) => v / canvas.height;
  let lineNumber = 0;
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        lineNumber += 1;
        // The line's baseline and height, so its words are written as one line of text that can be selected whole.
        const base = line.baseline && line.baseline.has_baseline !== false ? line.baseline : null;
        const height = line.rowAttributes?.row_height ?? (line.bbox ? line.bbox.y1 - line.bbox.y0 : 0);
        for (const word of line.words ?? []) {
          const text = String(word.text ?? '').trim();
          if (!text || word.confidence < 30) continue;
          const { x0, y0, x1, y1 } = word.bbox;
          const entry = { text: text.slice(0, 200), x: fx(x0), y: fy(y0), w: fx(x1 - x0), h: fy(y1 - y0), l: lineNumber };
          if (base) entry.b = [fx(base.x0), fy(base.y0), fx(base.x1), fy(base.y1)];
          if (height > 0) entry.lh = fy(height);
          words.push(entry);
          if (words.length >= 20000) return words;
        }
      }
    }
  }
  return words;
}
