/** The old word processor formats Paper opens, read only: which extensions, and the reader each file goes to. */

import { readOoo } from './ooo-xml.js';
import { readWrite, isWrite } from './ms-write.js';
import { readPalm } from './palm.js';
import { readUof, UOF_TEXT_EXTENSIONS } from './uof.js';

/** Extensions only an old format has. */
export const OLD_TEXT_EXTENSIONS = ['sxw', 'stw', 'wri', 'pdb', ...UOF_TEXT_EXTENSIONS];

/** Those Open dialogs offer: the others are read, but no file made by their own programs has been tried yet. */
export const OFFERED_TEXT_EXTENSIONS = ['sxw', 'stw'];

/** Extensions an old format shares with Word's own, told apart by their bytes. */
export const SHARED_TEXT_EXTENSIONS = [];

/**
 * A file in an old format read into a Paper document; null when its bytes are of none of them.
 * @param {string} format the extension, a template's already turned into its document's
 * @param {{bytes: () => Promise<Uint8Array>, package: () => Promise<import('../package.js').Package>}} file
 * @param {{readOdt: Function}} readers the readers of Paper's own formats an old one is read through
 */
export async function readOldText(format, file, { readOdt }) {
  if (format === 'sxw') return readOoo(await file.package(), readOdt);
  if (format === 'wri') return readWrite(await file.bytes());
  if (format === 'pdb') return readPalm(await file.bytes());
  if (UOF_TEXT_EXTENSIONS.includes(format)) return readUof(await file.bytes());
  if (format === 'doc') {
    const bytes = await file.bytes();
    if (isWrite(bytes)) return readWrite(bytes, { dos: true });
  }
  return null;
}
