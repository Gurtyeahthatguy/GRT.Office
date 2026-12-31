/** The old drawing formats Graphs opens, read only: which extensions, and the reader each file goes to. */

import { readOoo } from './ooo-xml.js';
import { Losses } from '../losses.js';
import { readSunRaster, readPhotoCd, pictureDrawing } from './old-rasters.js';

/** Extensions only an old format has. */
export const OLD_DRAWING_EXTENSIONS = ['sxd', 'std', 'ras', 'pcd'];

/** Those Open dialogs offer: the others are read, but no file made by their own programs has been tried yet. */
export const OFFERED_DRAWING_EXTENSIONS = ['sxd', 'std'];

/**
 * A file in an old format read into a Graphs document.
 * @param {string} format the extension, a template's already turned into its document's
 * @param {{bytes: () => Promise<Uint8Array>, package: () => Promise<import('../package.js').Package>}} file
 * @param {{readOdg: Function}} readers the readers of Graphs' own formats an old one is read through
 */
export async function readOldDrawing(format, file, { readOdg }) {
  if (format === 'sxd') return readOoo(await file.package(), readOdg);
  if (format === 'ras') return { document: await pictureDrawing(readSunRaster(await file.bytes())), losses: new Losses() };
  if (format === 'pcd') return { document: await pictureDrawing(readPhotoCd(await file.bytes())), losses: new Losses() };
  throw new Error(`GRT Graphs does not open .${format} files`);
}
