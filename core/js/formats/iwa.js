/** The archive of Apple's iWork documents since 2013: snappy-packed .iwa parts holding protocol buffer objects. */

import { snappy, MAX_UNPACKED } from './codecs.js';

const MAX_OBJECTS = 2_000_000;
const utf8 = new TextDecoder();
const damaged = (what) => new Error(`This file's ${what} is damaged`);

// Protocol buffers

/** A protocol buffer message: its fields found once, each read in the kind its schema gives. */
export class Proto {
  constructor(bytes) {
    this.bytes = bytes;
    this.fields = new Map();
    let at = 0;
    while (at < bytes.length) {
      const [key, next] = varint(bytes, at);
      at = next;
      const field = Math.floor(key / 8);
      const wire = key % 8;
      const start = at;
      if (wire === 0) at = varint(bytes, at)[1];
      else if (wire === 1) at += 8;
      else if (wire === 5) at += 4;
      else if (wire === 2) {
        const [size, from] = varint(bytes, at);
        at = from + size;
      } else throw damaged('data');
      if (at > bytes.length) throw damaged('data');
      let list = this.fields.get(field);
      if (!list) this.fields.set(field, (list = []));
      list.push(wire === 2 ? [wire, varint(bytes, start)[1], at] : [wire, start, at]);
    }
  }

  has(n) { return this.fields.has(n); }
  last(n) { const list = this.fields.get(n); return list ? list[list.length - 1] : null; }

  /** A whole number, as far as a double keeps it. */
  int(n, fallback = 0) {
    const found = this.last(n);
    if (!found) return fallback;
    const [wire, start] = found;
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + start);
    if (wire === 0) return varint(this.bytes, start)[0];
    if (wire === 5) return view.getUint32(0, true);
    if (wire === 1) return view.getUint32(0, true) + view.getUint32(4, true) * 2 ** 32;
    return fallback;
  }

  /** Every number of a repeated field, packed or not. */
  ints(n) {
    const out = [];
    for (const [wire, start, end] of this.fields.get(n) ?? []) {
      if (wire === 0) out.push(varint(this.bytes, start)[0]);
      else if (wire === 2) for (let at = start; at < end;) { const [v, next] = varint(this.bytes, at); out.push(v); at = next; }
    }
    return out;
  }

  /** A whole number of sixty-four bits, kept whole. */
  big(n) {
    const found = this.last(n);
    if (!found) return 0n;
    const [wire, start] = found;
    if (wire === 1) return new DataView(this.bytes.buffer, this.bytes.byteOffset + start).getBigUint64(0, true);
    let value = 0n;
    for (let at = start, shift = 0n; at < this.bytes.length && shift < 70n; at += 1, shift += 7n) {
      value |= BigInt(this.bytes[at] & 0x7f) << shift;
      if (!(this.bytes[at] & 0x80)) break;
    }
    return value & 0xffffffffffffffffn;
  }

  sint(n) { const v = this.int(n); return v % 2 ? -(v + 1) / 2 : v / 2; }
  bool(n, fallback = false) { return this.has(n) ? this.int(n) !== 0 : fallback; }

  float(n, fallback = 0) {
    const found = this.last(n);
    if (!found) return fallback;
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + found[1]);
    return found[0] === 5 ? view.getFloat32(0, true) : found[0] === 1 ? view.getFloat64(0, true) : fallback;
  }

  raw(n) { const found = this.last(n); return found && found[0] === 2 ? this.bytes.subarray(found[1], found[2]) : null; }
  str(n, fallback = '') { const raw = this.raw(n); return raw ? utf8.decode(raw) : fallback; }
  msg(n) { const raw = this.raw(n); return raw ? new Proto(raw) : null; }
  msgs(n) { return (this.fields.get(n) ?? []).filter(([wire]) => wire === 2).map(([, start, end]) => new Proto(this.bytes.subarray(start, end))); }
  ref(n) { return this.msg(n)?.int(1) ?? null; }
  refs(n) { return this.msgs(n).map((m) => m.int(1)); }
}

export function varint(bytes, at) {
  let value = 0;
  let scale = 1;
  for (let i = 0; i < 10; i += 1) {
    if (at >= bytes.length) throw damaged('data');
    const b = bytes[at++];
    value += (b & 0x7f) * scale;
    if (!(b & 0x80)) return [value, at];
    scale *= 128;
  }
  throw damaged('data');
}

// The archive

/** Every object of the document's .iwa parts, by its number: its type and its bytes. */
export function readObjects(pkg, name = 'iWork') {
  const objects = new Map();
  let unpacked = 0;
  for (const name of pkg.names) {
    if (!/^Index\/.*\.iwa$/i.test(name)) continue;
    const data = pkg.bytes(name);
    const chunks = [];
    for (let at = 0; at < data.length;) {
      if (at + 4 > data.length || data[at] !== 0) throw damaged('archive');
      const size = data[at + 1] | (data[at + 2] << 8) | (data[at + 3] << 16);
      const chunk = snappy(data.subarray(at + 4, at + 4 + size), MAX_UNPACKED - unpacked);
      unpacked += chunk.length;
      chunks.push(chunk);
      at += 4 + size;
    }
    const all = chunks.length === 1 ? chunks[0] : join(chunks);
    for (let at = 0; at < all.length;) {
      const [size, from] = varint(all, at);
      if (from + size > all.length) throw damaged('archive');
      const info = new Proto(all.subarray(from, from + size));
      at = from + size;
      const id = info.int(1);
      let first = true;
      for (const message of info.msgs(2)) {
        const length = message.int(3);
        if (at + length > all.length) throw damaged('archive');
        // Later messages of an object change the first, as edits do; the first holds what was saved.
        if (first && !objects.has(id)) objects.set(id, { type: message.int(1), bytes: all.subarray(at, at + length) });
        if (objects.size > MAX_OBJECTS) throw new Error(`This ${name} file holds more than GRT opens`);
        first = false;
        at += length;
      }
    }
  }
  return objects;
}

export function join(chunks) {
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
