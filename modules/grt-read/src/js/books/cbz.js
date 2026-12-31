/** Comic books in CBZ: the pictures of a ZIP in the order of their names, each checked before it is drawn. */

import { parseXml } from '../core/xml.js';
import { pictureType, pictureSize } from './pictures.js';

/** More pages than this, and the comic is refused. */
export const MAX_PAGES = 10_000;

const PICTURE = /\.(jpe?g|png|gif|webp|bmp)$/i;
const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Whether an entry is one of the comic's pages rather than a file a system left behind. */
const isPage = (name) => PICTURE.test(name) && !name.startsWith('__MACOSX/') && !name.split('/').pop().startsWith('.');

/**
 * @param {import('./zip.js').Zip} zip
 */
export async function readCbz(zip) {
  const names = zip.names.filter(isPage).sort((a, b) => order.compare(a, b));
  if (!names.length) throw new Error('The comic has no pictures to show');
  if (names.length > MAX_PAGES) throw new Error(`The comic has more than ${MAX_PAGES} pages, more than GRT Read opens`);

  const pages = [];
  for (const path of names) {
    // Only the header is unpacked here, for the page's shape.
    const head = await zip.head(path);
    const size = head && pictureType(head) ? pictureSize(head) : null;
    pages.push({ path, width: size?.w || 0, height: size?.h || 0 });
  }
  // A page whose shape cannot be read takes the shape of the first that can.
  const known = pages.find((p) => p.width > 0 && p.height > 0) ?? { width: 1000, height: 1500 };
  for (const page of pages) if (!(page.width > 0 && page.height > 0)) Object.assign(page, { width: known.width, height: known.height });

  let title = '';
  const info = zip.names.find((n) => /(^|\/)comicinfo\.xml$/i.test(n));
  if (info) {
    try {
      const doc = parseXml(await zip.text(info, 1024 * 1024), 'the comic information');
      const field = (name) => doc.getElementsByTagNameNS('*', name)[0]?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? '';
      title = [field('Series'), field('Number') && `#${field('Number')}`, field('Title')].filter(Boolean).join(' ');
    } catch {
      // The information is extra; the pages are what matter.
    }
  }
  return { kind: 'cbz', zip, pages, title, count: pages.length };
}
