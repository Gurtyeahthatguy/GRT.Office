/**
 * What a font inside a document is called and what kind it is, read from its own tables by bounded code.
 * The font itself is never handed to the platform: its family names a font of this computer instead.
 */

/** A font larger than this is not read. */
export const MAX_FONT = 32 * 1024 * 1024;

/** An obfuscated XPS font made plain: its first 32 bytes are XORed with the GUID in its part name (ECMA-388, 9.1.7.3). */
export function deobfuscate(bytes, partName) {
  const name = String(partName ?? '').split('/').pop();
  const hex = name.replace(/[^0-9a-f]/gi, '').slice(0, 32);
  if (hex.length !== 32 || bytes.length < 32) return null;
  const key = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) key[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const out = bytes.slice();
  for (let i = 0; i < 16; i += 1) {
    out[i] ^= key[15 - i];
    out[i + 16] ^= key[15 - i];
  }
  return out;
}

/** The tables of the first font in an OpenType or TrueType file, or a collection. */
function tables(bytes) {
  if (bytes.length < 12 || bytes.length > MAX_FONT) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let base = 0;
  if (view.getUint32(0) === 0x74746366) {
    // A collection: its first font.
    if (bytes.length < 16) return null;
    base = view.getUint32(12);
    if (base + 12 > bytes.length) return null;
  }
  const version = view.getUint32(base);
  if (![0x00010000, 0x4f54544f, 0x74727565].includes(version)) return null;
  const count = view.getUint16(base + 4);
  if (count > 256 || base + 12 + count * 16 > bytes.length) return null;
  const out = new Map();
  for (let i = 0; i < count; i += 1) {
    const at = base + 12 + i * 16;
    const tag = String.fromCharCode(...bytes.subarray(at, at + 4));
    const offset = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    if (offset + length <= bytes.length) out.set(tag, { offset, length });
  }
  return { view, out };
}

/** The family name from the name table, preferring the typographic family and English. */
function familyName(bytes, view, table) {
  if (!table || table.length < 6) return '';
  const { offset } = table;
  const count = view.getUint16(offset + 2);
  const strings = offset + view.getUint16(offset + 4);
  let best = '';
  let bestScore = -1;
  for (let i = 0; i < Math.min(count, 1000); i += 1) {
    const at = offset + 6 + i * 12;
    if (at + 12 > offset + table.length) break;
    const platform = view.getUint16(at);
    const language = view.getUint16(at + 4);
    const id = view.getUint16(at + 6);
    const length = view.getUint16(at + 8);
    const start = strings + view.getUint16(at + 10);
    if ((id !== 1 && id !== 16) || start + length > bytes.length || length > 512) continue;
    let text = '';
    if (platform === 3 || platform === 0) {
      for (let k = 0; k + 1 < length; k += 2) text += String.fromCharCode(view.getUint16(start + k));
    } else if (platform === 1) {
      text = String.fromCharCode(...bytes.subarray(start, start + length));
    } else continue;
    const score = (id === 16 ? 4 : 0) + (platform === 3 && language === 0x409 ? 2 : 0) + (platform === 1 ? 1 : 0);
    if (score > bestScore) { best = text; bestScore = score; }
  }
  return best;
}

/**
 * @returns {{family: string, generic: string, weight: number, italic: boolean}} the family cleaned to plain words
 */
export function fontLook(bytes) {
  const plain = { family: '', generic: 'serif', weight: 400, italic: false };
  const found = bytes ? tables(bytes) : null;
  if (!found) return plain;
  const { view, out } = found;
  const family = familyName(bytes, view, out.get('name')).replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 64);
  const look = { ...plain, family };
  const os2 = out.get('OS/2');
  if (os2 && os2.length >= 64) {
    const weight = view.getUint16(os2.offset + 4);
    if (weight >= 100 && weight <= 900) look.weight = Math.round(weight / 100) * 100;
    look.italic = (view.getUint16(os2.offset + 62) & 1) === 1;
    // The IBM family class, and the PANOSE serif style when the class says nothing.
    const family = view.getUint8(os2.offset + 30);
    const serifStyle = view.getUint8(os2.offset + 33);
    if (family === 8 || (family === 0 && serifStyle >= 11 && serifStyle <= 13)) look.generic = 'sans-serif';
    if (family === 10) look.generic = 'cursive';
  }
  const post = out.get('post');
  if (post && post.length >= 16 && view.getUint32(post.offset + 12) !== 0) look.generic = 'monospace';
  if (!os2 && /sans|arial|helvetica|verdana|tahoma|calibri|segoe/i.test(family)) look.generic = 'sans-serif';
  return look;
}

/** The value of a font-family, the document's own font first, if this computer has it. */
export function familyValue(look) {
  const family = String(look?.family ?? '').replace(/[^\p{L}\p{N} _-]/gu, '').replace(/\s+/g, ' ').trim();
  return family ? `"${family}", ${look.generic}` : look?.generic ?? 'serif';
}
