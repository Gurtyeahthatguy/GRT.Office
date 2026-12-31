/** Whole ZIP packages (ODF, OOXML), read and written in one block of bytes. */

import { writeOver, overwriteHeader } from './disk-changed.js';

const MAGIC = 'GRTPACK1';

const utf8 = new TextDecoder('utf-8');

/** The entries of a package, in the archive's order. */
export class Package {
  /**
   * @param {Map<string, Uint8Array>} entries
   * @param {?string} damage why the archive could only be read in part
   */
  constructor(entries, damage = null, protection = null) {
    this.entries = entries;
    this.damage = damage;
    // How the file was protected when it was opened: 'office', 'odf' or null.
    this.protection = protection;
    // OOXML part names are case-insensitive.
    this.folded = new Map([...entries.keys()].map((name) => [name.toLowerCase(), name]));
  }

  get names() {
    return [...this.entries.keys()];
  }

  /** The stored name for a name in any case, or null. */
  find(name) {
    if (this.entries.has(name)) return name;
    return this.folded.get(name.toLowerCase()) ?? null;
  }

  has(name) {
    return this.find(name) !== null;
  }

  bytes(name) {
    const found = this.find(name);
    return found === null ? null : this.entries.get(found);
  }

  /** An entry as text, without a byte-order mark. */
  text(name) {
    const bytes = this.bytes(name);
    if (bytes === null) return null;
    return utf8.decode(bytes).replace(/^﻿/, '');
  }
}

const unknownShape = () => new Error('The package came back in a shape this program does not know');

/**
 * @param {?{name: string, data: Uint8Array, size: number}[]} packed where entries that came still deflated go, to be inflated;
 *   without it such an entry is refused
 * @returns {Package}
 */
export function decodeBlock(block, packed = null) {
  const bytes = block instanceof Uint8Array ? block : new Uint8Array(block);
  if (bytes.length < 12 || String.fromCharCode(...bytes.subarray(0, 8)) !== MAGIC) throw unknownShape();
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true);
  const header = JSON.parse(utf8.decode(bytes.subarray(12, 12 + length)));
  const entries = new Map();
  let at = 12 + length;
  for (const { name, size, inflated } of header.entries) {
    const data = bytes.subarray(at, at + size);
    if (inflated === undefined) entries.set(name, data);
    else if (!packed || !Number.isSafeInteger(inflated) || inflated < 0) throw unknownShape();
    else {
      // Kept in its place in the order, filled once it is inflated.
      entries.set(name, null);
      packed.push({ name, data, size: inflated });
    }
    at += size;
  }
  return new Package(entries, header.damage ?? null, header.protection ?? null);
}

/** Whether this page inflates deflated data itself, so large parts can cross from Rust still deflated. */
const INFLATES = (() => {
  try { return typeof DecompressionStream === 'function' && !!new DecompressionStream('deflate-raw'); } catch { return false; }
})();

/** Inflates entries that came still deflated, each to exactly the size Rust found when it checked it. */
export async function inflatePacked(pkg, packed) {
  for (const { name, data, size } of packed) {
    const out = new Uint8Array(size);
    let at = 0;
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    let over = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (at + value.length > size) { over = true; break; }
        out.set(value, at);
        at += value.length;
      }
    } catch {
      throw new Error(`${name} is damaged`);
    }
    if (over) reader.cancel().catch(() => {});
    if (over || at !== size) throw new Error(`${name} is not the size the archive says`);
    pkg.entries.set(name, out);
  }
  return pkg;
}

/**
 * @param {{name: string, data: string|Uint8Array, store?: boolean}[]} entries in order
 * @returns {Uint8Array}
 */
export function encodeBlock(entries) {
  const encoder = new TextEncoder();
  const data = entries.map((entry) => (typeof entry.data === 'string'
    ? encoder.encode(entry.data) : entry.data));
  const header = encoder.encode(JSON.stringify({
    entries: entries.map((entry, i) => ({
      name: entry.name, size: data[i].length, store: !!entry.store,
    })),
  }));

  const size = data.reduce((sum, bytes) => sum + bytes.length, 0);
  const out = new Uint8Array(12 + header.length + size);
  for (let i = 0; i < MAGIC.length; i += 1) out[i] = MAGIC.charCodeAt(i);
  new DataView(out.buffer).setUint32(8, header.length, true);
  out.set(header, 12);
  let at = 12 + header.length;
  for (const bytes of data) {
    out.set(bytes, at);
    at += bytes.length;
  }
  return out;
}

const invoke = (...args) => window.__TAURI__.core.invoke(...args);

/** @returns {Promise<Package>} */
export async function readPackage(path, { password = null } = {}) {
  const packed = [];
  const pkg = decodeBlock(await invoke('read_package', { path, password, packed: INFLATES }), packed);
  return packed.length ? inflatePacked(pkg, packed) : pkg;
}

/**
 * Writes a package atomically, entries in the order given, sealed when a password is given.
 * @param {{protection?: 'office'|'odf', password?: string}} seal
 */
export async function writePackage(path, entries, { protection = null, password = null } = {}) {
  const headers = { 'x-grt-path': encodeURIComponent(path) };
  if (protection && password) {
    headers['x-grt-protection'] = protection;
    headers['x-grt-password'] = encodeURIComponent(password);
  }
  const block = encodeBlock(entries);
  await writeOver(path, (overwrite) => invoke('write_package', block, { headers: { ...headers, ...overwriteHeader(overwrite) } }));
}

/** A ZIP held in memory, such as a version kept inside a document, opened with the same limits as a file. */
export async function unzipBytes(bytes) {
  return decodeBlock(await invoke('unzip_block', bytes));
}

/** The ZIP of some entries, made without writing it, for a package kept inside another. */
export async function zipEntries(entries) {
  return new Uint8Array(await invoke('zip_block', encodeBlock(entries)));
}
