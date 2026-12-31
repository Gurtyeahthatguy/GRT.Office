/** The ZIP inside an EPUB, XPS or CBZ file, read in the page with limits checked before anything is inflated. */

import { gunzip } from '../core/formats/codecs.js';

/** Larger than this, a file is not opened. */
export const MAX_ARCHIVE = 512 * 1024 * 1024;
/** More entries than this, and the archive is refused. */
export const MAX_ENTRIES = 10_000;
/** No entry is inflated past this. */
export const MAX_ENTRY = 128 * 1024 * 1024;
/** What all the entries together may say they hold. */
export const MAX_TOTAL = 2 * 1024 * 1024 * 1024;
/** An entry that grows more than this many times when inflated is a bomb, past the size below. */
export const MAX_RATIO = 100;
/** Entries this small may grow as they like: a page of spaces compresses a thousand times. */
const RATIO_FROM = 1024 * 1024;

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;

const utf8 = new TextDecoder('utf-8');

const refuse = (why) => { throw new Error(why); };

/** A 64-bit little-endian number, refused when JavaScript cannot hold it exactly. */
function u64(view, at) {
  const value = view.getBigUint64(at, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) refuse('The archive gives a size no file can have');
  return Number(value);
}

/** Where the end record starts, looked for in the last 64 KB as the format allows. */
function findEnd(view) {
  const last = view.byteLength - 22;
  for (let at = last; at >= Math.max(0, last - 0xffff); at -= 1) {
    if (view.getUint32(at, true) === END) return at;
  }
  return refuse('This is not a ZIP archive, or its end is missing');
}

/** The ZIP64 sizes of an entry that needs them, in the order the format gives them. */
function zip64(view, from, to, entry) {
  for (let at = from; at + 4 <= to;) {
    const id = view.getUint16(at, true);
    const size = view.getUint16(at + 2, true);
    if (id === 0x0001) {
      let field = at + 4;
      const take = () => {
        if (field + 8 > at + 4 + size) refuse('The archive lists an entry it does not finish describing');
        const value = u64(view, field);
        field += 8;
        return value;
      };
      if (entry.size === 0xffffffff) entry.size = take();
      if (entry.packed === 0xffffffff) entry.packed = take();
      if (entry.offset === 0xffffffff) entry.offset = take();
      return;
    }
    at += 4 + size;
  }
}

/** A name as the book refers to it: forward slashes, no leading slash. */
export function cleanName(name) {
  return String(name).replace(/\\/g, '/').replace(/^\/+/, '');
}

/**
 * The entries of an archive, read from its central directory; nothing is inflated yet.
 * @param {Uint8Array} bytes
 */
export function readZip(source) {
  if (!ArrayBuffer.isView(source)) refuse('The file could not be read');
  const bytes = source instanceof Uint8Array ? source : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  if (bytes.length > MAX_ARCHIVE) refuse(`The file is larger than ${MAX_ARCHIVE / 1024 / 1024} MB, more than GRT Read opens`);
  if (bytes.length < 22) refuse('This is not a ZIP archive');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEnd(view);
  if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0) refuse('The archive is split across several files');
  let count = view.getUint16(end + 10, true);
  let directorySize = view.getUint32(end + 12, true);
  let directory = view.getUint32(end + 16, true);
  if ((count === 0xffff || directory === 0xffffffff || directorySize === 0xffffffff) && end >= 20
    && view.getUint32(end - 20, true) === LOCATOR64) {
    const record = u64(view, end - 12);
    if (record + 56 > bytes.length || view.getUint32(record, true) !== END64) refuse('The archive is damaged at its end');
    count = u64(view, record + 32);
    directorySize = u64(view, record + 40);
    directory = u64(view, record + 48);
  }
  if (count > MAX_ENTRIES) refuse(`The archive has ${count} entries, more than the ${MAX_ENTRIES} GRT Read opens`);
  if (directory + directorySize > bytes.length) refuse('The archive is damaged: its list of entries is missing');

  const entries = new Map();
  const ranges = [];
  let total = 0;
  let at = directory;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== CENTRAL) refuse('The archive is damaged: an entry in its list is missing');
    const flags = view.getUint16(at + 8, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > bytes.length) refuse('The archive is damaged: an entry in its list is cut short');
    const entry = {
      name: cleanName(utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength))),
      method: view.getUint16(at + 10, true),
      encrypted: (flags & 1) !== 0,
      packed: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
      data: 0,
    };
    zip64(view, at + 46 + nameLength, at + 46 + nameLength + extraLength, entry);
    at = next;
    if (entry.name.endsWith('/') || entry.name === '') continue;

    if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== LOCAL) refuse(`The archive is damaged: ${entry.name} is not where its list says`);
    entry.data = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
    if (entry.data + entry.packed > bytes.length) refuse(`The archive is damaged: ${entry.name} is cut short`);
    if (entry.method === 0 && entry.packed !== entry.size) refuse(`The archive is damaged: ${entry.name} is not the size it says`);
    if (entry.size > RATIO_FROM && entry.size > entry.packed * MAX_RATIO) refuse(`${entry.name} grows more than ${MAX_RATIO} times when unpacked: the archive is built to fill the memory`);
    total += entry.size;
    if (total > MAX_TOTAL) refuse('The archive unpacks to more than GRT Read opens');
    // The first of two entries with one name is the one read, as most readers do.
    if (!entries.has(entry.name)) entries.set(entry.name, entry);
    ranges.push([entry.offset, entry.data + entry.packed]);
  }

  // Entries that share their bytes are how a small archive pretends to hold a great deal.
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i += 1) {
    if (ranges[i][0] < ranges[i - 1][1]) refuse('The archive is built with entries over one another, as bombs are');
  }
  return new Zip(bytes, entries);
}

/** An archive whose entries are inflated one at a time, when asked for. */
export class Zip {
  constructor(bytes, entries) {
    this.source = bytes;
    this.entries = entries;
    // Names looked up without regard to case, since books are not careful.
    this.folded = new Map();
    for (const name of entries.keys()) if (!this.folded.has(name.toLowerCase())) this.folded.set(name.toLowerCase(), name);
  }

  get names() {
    return [...this.entries.keys()];
  }

  /** The stored entry for a name, matched exactly first and then in any case. */
  entry(name) {
    const clean = cleanName(name);
    return this.entries.get(clean) ?? this.entries.get(this.folded.get(clean.toLowerCase())) ?? null;
  }

  has(name) {
    return this.entry(name) !== null;
  }

  /** The size an entry says it unpacks to, or -1 when there is none. */
  size(name) {
    return this.entry(name)?.size ?? -1;
  }

  /**
   * An entry's bytes, refused past the limit or when they are not the size the archive says.
   * @returns {Promise<?Uint8Array>}
   */
  async bytes(name, limit = MAX_ENTRY) {
    const entry = this.entry(name);
    if (!entry) return null;
    if (entry.encrypted) refuse(`${entry.name} is locked with a password`);
    if (entry.size > limit) refuse(`${entry.name} is larger than GRT Read opens`);
    const packed = this.source.subarray(entry.data, entry.data + entry.packed);
    if (entry.method === 0) return packed.slice();
    if (entry.method !== 8) refuse(`${entry.name} is compressed in a way GRT Read does not read`);
    let out;
    try {
      out = await gunzip(packed, entry.size, 'deflate-raw');
    } catch {
      refuse(`${entry.name} is damaged, or larger than the archive says`);
    }
    if (out.length !== entry.size) refuse(`${entry.name} is not the size the archive says`);
    return out;
  }

  /** The first bytes of an entry, enough for a picture's header, inflating no more than that. */
  async head(name, length = 256 * 1024) {
    const entry = this.entry(name);
    if (!entry || entry.encrypted) return null;
    const packed = this.source.subarray(entry.data, entry.data + entry.packed);
    // A view, not a copy: a comic's every page is looked at once when it opens.
    if (entry.method === 0) return packed.subarray(0, length);
    if (entry.method !== 8) return null;
    const source = new ReadableStream({ start(controller) { controller.enqueue(packed); controller.close(); } });
    const reader = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const parts = [];
    let size = 0;
    try {
      while (size < length) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        size += value.length;
      }
    } catch {
      return null;
    } finally {
      reader.cancel().catch(() => {});
    }
    const out = new Uint8Array(Math.min(size, length));
    let at = 0;
    for (const part of parts) {
      const piece = part.subarray(0, out.length - at);
      out.set(piece, at);
      at += piece.length;
      if (at >= out.length) break;
    }
    return out;
  }

  /** An entry as text, without its byte-order mark, refused past the limit. */
  async text(name, limit = 32 * 1024 * 1024) {
    const bytes = await this.bytes(name, limit);
    if (bytes === null) return null;
    return decodeText(bytes);
  }
}

/** Text in UTF-8, or in UTF-16 when its byte-order mark says so. */
export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  return utf8.decode(bytes).replace(/^\uFEFF/, '');
}

/** Resolves a reference inside the archive against the entry it is written in; null when it leads outside. */
export function resolveIn(base, href) {
  let raw = String(href ?? '').trim();
  if (!raw || raw.length > 2048) return null;
  const hash = raw.indexOf('#');
  const fragment = hash >= 0 ? raw.slice(hash + 1) : '';
  raw = hash >= 0 ? raw.slice(0, hash) : raw;
  raw = raw.replace(/\?.*$/, '');
  // A scheme, or two slashes, leads out of the archive.
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return null;
  let decoded;
  try { decoded = decodeURIComponent(raw); } catch { decoded = raw; }
  const parts = decoded.startsWith('/') ? [] : cleanName(base).split('/').slice(0, -1);
  if (!raw) parts.push(...cleanName(base).split('/').slice(-1));
  for (const part of decoded.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  let cleanFragment;
  try { cleanFragment = decodeURIComponent(fragment); } catch { cleanFragment = fragment; }
  return { path: parts.join('/'), fragment: cleanFragment };
}
