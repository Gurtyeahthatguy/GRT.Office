/** The old spreadsheet formats Grid opens, read only: which extensions, and the reader each file goes to. */

import { readOoo } from './ooo-xml.js';
import { readLotus, LOTUS_EXTENSIONS } from './lotus.js';
import { readQuattro, QUATTRO_EXTENSIONS } from './quattro.js';

/** Extensions only an old format has. */
export const OLD_SHEET_EXTENSIONS = ['sxc', 'stc', ...LOTUS_EXTENSIONS, ...QUATTRO_EXTENSIONS];

/** Those Open dialogs offer: the others are read, but no file made by their own programs has been tried yet. */
export const OFFERED_SHEET_EXTENSIONS = ['sxc', 'stc'];

/**
 * A file in an old format read into a Grid document.
 * @param {string} format the extension, a template's already turned into its document's
 * @param {{bytes: () => Promise<Uint8Array>, package: () => Promise<import('../package.js').Package>, name: string}} file
 * @param {{readOds: Function}} readers the readers of Grid's own formats an old one is read through
 */
export async function readOldSheet(format, file, { readOds }) {
  if (format === 'sxc') return readOoo(await file.package(), readOds);
  if (LOTUS_EXTENSIONS.includes(format)) return readLotus(await file.bytes(), { name: file.name });
  if (QUATTRO_EXTENSIONS.includes(format)) return readQuattro(await file.bytes(), { name: file.name });
  throw new Error(`GRT Grid does not open .${format} files`);
}
