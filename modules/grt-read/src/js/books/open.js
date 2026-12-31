/** Which kind of book a file is, told from its bytes, and the book opened from them. */

import { readZip } from './zip.js';
import { readEpub } from './epub.js';
import { readXps } from './xps.js';
import { readCbz } from './cbz.js';

/** The extensions opened as books, to read only. */
export const BOOK_EXTENSIONS = ['epub', 'xps', 'oxps', 'cbz'];

/** Whether a path names a book rather than a PDF. */
export function isBookPath(path) {
  const extension = /\.([a-z0-9]+)$/i.exec(String(path ?? ''))?.[1]?.toLowerCase();
  return BOOK_EXTENSIONS.includes(extension) || extension === 'cbr' || extension === 'cb7';
}

/**
 * The book in the bytes, whatever its name says.
 * @returns {Promise<import('./epub.js').EpubBook|import('./xps.js').XpsDocument|Object>}
 */
export async function openBook(bytes) {
  const starts = (...values) => values.every((v, i) => bytes[i] === v);
  if (starts(0x52, 0x61, 0x72, 0x21)) throw new Error('This comic is a RAR archive, which GRT Read does not open; a CBZ opens');
  if (starts(0x37, 0x7a, 0xbc, 0xaf)) throw new Error('This comic is a 7-Zip archive, which GRT Read does not open; a CBZ opens');
  const zip = readZip(bytes);
  if (zip.has('META-INF/container.xml')) return readEpub(zip);
  if (zip.names.some((n) => /\.fdseq$/i.test(n))) return readXps(zip);
  return readCbz(zip);
}
