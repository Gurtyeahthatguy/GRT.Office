/** Apache Parquet read into one sheet as LibreOffice lays it out: the field names across the top, a record on each row. */

import { Losses } from '../losses.js';
import { ROWS, COLS, MAX_CELLS } from './flat-sheet.js';
import { tabulate, sheetOf } from './data-documents.js';
import { gunzipAll, snappy, lz4Block, hadoopLz4, MAX_UNPACKED } from './codecs.js';
import { zstd } from './zstd.js';

const broken = (what = 'layout') => new Error(`This Parquet file's ${what} is damaged`);

// Thrift's compact protocol, in which Parquet writes its metadata.

class Thrift {
  constructor(bytes, at = 0) {
    this.bytes = bytes;
    this.at = at;
    this.depth = 0;
  }

  byte() {
    if (this.at >= this.bytes.length) throw broken('metadata');
    return this.bytes[this.at++];
  }

  varint() {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const b = this.byte();
      value |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return value;
    }
    throw broken('metadata');
  }

  zigzag() {
    const v = this.varint();
    return Number((v >> 1n) ^ -(v & 1n));
  }

  value(type) {
    switch (type) {
      case 1: return true;
      case 2: return false;
      case 3: { const b = this.byte(); return b > 127 ? b - 256 : b; }
      case 4: case 5: case 6: return this.zigzag();
      case 7: {
        if (this.at + 8 > this.bytes.length) throw broken('metadata');
        const v = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.at, 8).getFloat64(0, true);
        this.at += 8;
        return v;
      }
      case 8: {
        const length = Number(this.varint());
        if (this.at + length > this.bytes.length) throw broken('metadata');
        const v = this.bytes.subarray(this.at, this.at + length);
        this.at += length;
        return v;
      }
      case 9: case 10: case 11: case 12: {
        if ((this.depth += 1) > 64) throw broken('metadata');
        const v = type === 11 ? this.map() : type === 12 ? this.struct() : this.list();
        this.depth -= 1;
        return v;
      }
      default: throw broken('metadata');
    }
  }

  list() {
    const header = this.byte();
    let size = header >> 4;
    const type = header & 15;
    if (size === 15) size = Number(this.varint());
    if (size > this.bytes.length - this.at + 1) throw broken('metadata');
    const out = [];
    for (let i = 0; i < size; i += 1) out.push(type === 1 || type === 2 ? this.byte() === 1 : this.value(type));
    return out;
  }

  map() {
    const size = Number(this.varint());
    if (!size) return new Map();
    if (size > this.bytes.length - this.at) throw broken('metadata');
    const types = this.byte();
    const out = new Map();
    for (let i = 0; i < size; i += 1) out.set(this.value(types >> 4), this.value(types & 15));
    return out;
  }

  struct() {
    const fields = {};
    let last = 0;
    for (;;) {
      const header = this.byte();
      if (header === 0) break;
      const type = header & 15;
      const delta = header >> 4;
      const id = delta ? last + delta : this.zigzag();
      last = id;
      fields[id] = this.value(type);
    }
    return fields;
  }
}

/** Items added to a list one by one, since spreading a million of them would overflow the stack. */
function append(list, items) {
  for (let i = 0; i < items.length; i += 1) list.push(items[i]);
}

/** Bytes from any realm, since a stream may hand back another window's arrays. */
const isBytes = (value) => ArrayBuffer.isView(value);

const text = (bytes) => (isBytes(bytes) ? new TextDecoder('utf-8').decode(bytes) : bytes ?? '');

// The schema

const REQUIRED = 0;
const REPEATED = 2;
const TYPE = { BOOLEAN: 0, INT32: 1, INT64: 2, INT96: 3, FLOAT: 4, DOUBLE: 5, BYTE_ARRAY: 6, FIXED: 7 };

/** The schema's flat list as a tree, each leaf knowing its levels and the levels where its lists begin. */
function schemaTree(elements) {
  let at = 0;
  const node = (depth) => {
    if (depth > 64 || at >= elements.length) throw broken('schema');
    const e = elements[at++];
    const out = {
      name: text(e[4]), type: e[1] ?? null, typeLength: e[2] ?? 0, repetition: e[3] ?? REQUIRED,
      converted: e[6] ?? null, scale: e[7] ?? 0, precision: e[8] ?? 0, logical: e[10] ?? null, children: [],
    };
    for (let i = 0; i < (e[5] ?? 0); i += 1) out.children.push(node(depth + 1));
    return out;
  };
  const root = node(0);
  const leaves = [];
  const walk = (n, path, def, rep, repDefs, parents) => {
    for (const c of n.children) {
      const d = def + (c.repetition === REQUIRED ? 0 : 1);
      const r = rep + (c.repetition === REPEATED ? 1 : 0);
      const defs = c.repetition === REPEATED ? [...repDefs, d] : repDefs;
      const line = [...parents, c];
      if (c.children.length) walk(c, [...path, c.name], d, r, defs, line);
      else leaves.push({ ...c, path: [...path, c.name], maxDef: d, maxRep: r, repDefs: defs, title: titleOf(line) });
    }
  };
  walk(root, [], 0, 0, [], [root]);
  return leaves;
}

/** A column's name as a sheet shows it: the wrappers lists and maps put around their items left out. */
function titleOf(line) {
  const kept = [];
  for (let i = 1; i < line.length; i += 1) {
    const n = line[i];
    const parent = line[i - 1];
    if (n.repetition === REPEATED && n.children.length) continue;
    if (parent.repetition === REPEATED && parent.children.length === 1 && i > 1) continue;
    kept.push(n.name);
  }
  return kept.length ? kept.join('.') : line[line.length - 1].name;
}

// Levels and values

/** Values one page may hold, and values decoded in a whole file, before it is refused as too large. */
const MAX_PAGE_VALUES = 1 << 24;
const MAX_FILE_VALUES = 1 << 26;
/** List items kept across a file; lists past them are left out. */
const MAX_LIST_ITEMS = 1 << 22;

const tooLarge = () => new Error('The file holds more values than GRT opens');

/** Parquet's run-length and bit-packed hybrid: runs of one value and groups of eight packed values, into an array of count. */
function hybrid(bytes, at, end, width, count, Kind = Uint8Array) {
  if (width > 32) throw broken('data');
  const out = new Kind(count);
  const size = (width + 7) >> 3;
  let n = 0;
  while (n < count && at < end) {
    let header = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= end || shift > 28) throw broken('data');
      const b = bytes[at++];
      header += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) break;
    }
    if (header % 2 === 0) {
      const run = Math.min(header / 2, count - n);
      let value = 0;
      for (let i = 0; i < size; i += 1) value += (bytes[at + i] ?? 0) * 2 ** (8 * i);
      at += size;
      out.fill(value, n, n + run);
      n += run;
    } else {
      const groups = Math.floor(header / 2);
      const take = Math.min(groups * 8, count - n);
      let bit = at * 8;
      for (let i = 0; i < take; i += 1) {
        let value = 0;
        for (let b = 0; b < width; b += 1, bit += 1) value += (((bytes[bit >> 3] ?? 0) >> (bit & 7)) & 1) * 2 ** b;
        out[n++] = value;
      }
      at += groups * width;
    }
  }
  return out;
}

/** The old way of writing levels: packed from the highest bit down, with no runs. */
function bitPacked(bytes, at, width, count) {
  const out = new Uint8Array(count);
  let bit = at * 8;
  for (let i = 0; i < count; i += 1) {
    let value = 0;
    for (let b = 0; b < width; b += 1, bit += 1) value = value * 2 + (((bytes[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1);
    out[i] = value;
  }
  return { values: out, end: at + Math.ceil((count * width) / 8) };
}

const widthOf = (max) => (max === 0 ? 0 : Math.ceil(Math.log2(max + 1)));

/** DELTA_BINARY_PACKED: a first value, then blocks of differences packed in miniblocks, as many values as the page holds. */
function deltaPacked(bytes, at, count, wide) {
  const reader = new Thrift(bytes, at);
  const blockSize = Number(reader.varint());
  const miniblocks = Number(reader.varint());
  const total = Number(reader.varint());
  let value = BigInt(reader.zigzag());
  if (!blockSize || blockSize % 128 || blockSize > 1 << 16 || !miniblocks || blockSize % miniblocks || (blockSize / miniblocks) % 32) throw broken('data');
  if (total > count) throw broken('data');
  const perMini = blockSize / miniblocks;
  const out = total ? [value] : [];
  while (out.length < total) {
    const zig = reader.varint();
    const minDelta = (zig >> 1n) ^ -(zig & 1n);
    const widths = [];
    for (let i = 0; i < miniblocks; i += 1) widths.push(reader.byte());
    for (let m = 0; m < miniblocks && out.length < total; m += 1) {
      const width = widths[m];
      if (width > 64) throw broken('data');
      let bit = reader.at * 8;
      for (let i = 0; i < perMini && out.length < total; i += 1) {
        let low = 0;
        let high = 0;
        for (let b = 0; b < width; b += 1, bit += 1) {
          const on = ((bytes[bit >> 3] ?? 0) >> (bit & 7)) & 1;
          if (b < 32) low += on * 2 ** b;
          else high += on * 2 ** (b - 32);
        }
        value = BigInt.asIntN(wide ? 64 : 32, value + minDelta + (high ? (BigInt(high) << 32n) + BigInt(low) : BigInt(low)));
        out.push(value);
      }
      reader.at += (perMini * width) / 8;
    }
  }
  return { values: wide ? out : out.map(Number), end: reader.at };
}

function deltaLengths(bytes, at, count) {
  const lengths = deltaPacked(bytes, at, count, false);
  let pos = lengths.end;
  const out = [];
  for (const length of lengths.values) {
    if (length < 0 || pos + length > bytes.length) throw broken('data');
    out.push(bytes.subarray(pos, pos + length));
    pos += length;
  }
  return { values: out, end: pos };
}

/** DELTA_BYTE_ARRAY: each value as how much it shares with the one before, and the rest. */
function deltaStrings(bytes, at, count, budget) {
  const prefixes = deltaPacked(bytes, at, count, false);
  const suffixes = deltaLengths(bytes, prefixes.end, count);
  const out = [];
  let last = new Uint8Array(0);
  suffixes.values.forEach((suffix, i) => {
    const prefix = prefixes.values[i] ?? 0;
    if (prefix < 0 || prefix > last.length) throw broken('data');
    if ((budget.bytes -= prefix) < 0) throw new Error('The file unpacks to more than GRT opens');
    const value = new Uint8Array(prefix + suffix.length);
    value.set(last.subarray(0, prefix));
    value.set(suffix, prefix);
    out.push(value);
    last = value;
  });
  return out;
}

/** Values written one after another, as their type lays them. */
function plain(bytes, at, type, count, typeLength) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  const need = (n) => { if (at + n > bytes.length) throw broken('data'); };
  if (type === TYPE.FIXED && typeLength < 1) throw broken('schema');
  for (let i = 0; i < count; i += 1) {
    switch (type) {
      case TYPE.BOOLEAN: if (at + (i >> 3) >= bytes.length) throw broken('data'); out.push(((bytes[at + (i >> 3)] >> (i & 7)) & 1) === 1); break;
      case TYPE.INT32: need(4); out.push(view.getInt32(at, true)); at += 4; break;
      case TYPE.INT64: need(8); out.push(view.getBigInt64(at, true)); at += 8; break;
      case TYPE.INT96: need(12); out.push(bytes.subarray(at, at + 12)); at += 12; break;
      case TYPE.FLOAT: need(4); out.push(view.getFloat32(at, true)); at += 4; break;
      case TYPE.DOUBLE: need(8); out.push(view.getFloat64(at, true)); at += 8; break;
      case TYPE.BYTE_ARRAY: {
        need(4);
        const length = view.getUint32(at, true);
        need(4 + length);
        out.push(bytes.subarray(at + 4, at + 4 + length));
        at += 4 + length;
        break;
      }
      case TYPE.FIXED: need(typeLength); out.push(bytes.subarray(at, at + typeLength)); at += typeLength; break;
      default: throw broken('data');
    }
  }
  return out;
}

/** BYTE_STREAM_SPLIT: the first bytes of every value, then the second bytes, and on. */
function streamSplit(bytes, at, type, count, typeLength) {
  const width = { [TYPE.FLOAT]: 4, [TYPE.DOUBLE]: 8, [TYPE.INT32]: 4, [TYPE.INT64]: 8 }[type] ?? typeLength;
  if (width < 1 || at + width * count > bytes.length) throw broken('data');
  const joined = new Uint8Array(width * count);
  for (let i = 0; i < count; i += 1) for (let b = 0; b < width; b += 1) joined[i * width + b] = bytes[at + b * count + i];
  return plain(joined, 0, type, count, typeLength);
}

// Pages

async function unpack(codec, bytes, size, losses, budget) {
  if (size < 0 || (budget.bytes -= size) < 0) throw new Error('The file unpacks to more than GRT opens');
  switch (codec) {
    case 0: return bytes;
    case 1: return snappy(bytes, size);
    case 2: return gunzipAll(bytes, size);
    case 5: return hadoopLz4(bytes, size);
    case 6: return zstd(bytes, size, size);
    case 7: return lz4Block(bytes, size);
    default:
      losses.add(`Columns compressed with ${{ 3: 'LZO', 4: 'Brotli' }[codec] ?? 'an unknown method'}, which GRT does not read, left empty`);
      return null;
  }
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let c = -1;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) | 0;
}

function joined(parts) {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** One column of one row group, up to the rows wanted: its values, and the levels saying where nulls and lists are. */
async function readChunk(file, chunk, leaf, losses, budget, rowsWanted) {
  const meta = chunk[3];
  if (!meta) throw broken('column');
  if (chunk[1] && text(chunk[1])) {
    losses.add('Columns kept in other files, left empty');
    return null;
  }
  const codec = meta[4] ?? 0;
  const dataOffset = Number(meta[9]);
  const dictOffset = meta[11] === undefined ? null : Number(meta[11]);
  let at = dictOffset && dictOffset > 0 && dictOffset < dataOffset ? dictOffset : dataOffset;
  if (!(at >= 4 && at < file.length)) throw broken('column');
  const end = Math.min(file.length, at + Number(meta[7]));
  let dictionary = null;
  const values = [];
  const defs = [];
  const reps = [];
  let rows = 0;
  while (rows < rowsWanted && at < end) {
    const reader = new Thrift(file, at);
    const header = reader.struct();
    const bodyStart = reader.at;
    const packedSize = header[3] ?? 0;
    const size = header[2] ?? 0;
    if (packedSize < 0 || bodyStart + packedSize > file.length) throw broken('data');
    const body = file.subarray(bodyStart, bodyStart + packedSize);
    at = bodyStart + packedSize;
    if (header[4] !== undefined && crc32(body) !== header[4]) losses.add('Pages whose checksum does not match, read as they are');
    const type = header[1];
    if (type === 2) {
      const count = (header[7] ?? {})[1] ?? 0;
      if (count < 0 || count > MAX_PAGE_VALUES || (budget.values -= count) < 0) throw tooLarge();
      const raw = await unpack(codec, body, size, losses, budget);
      if (!raw) return null;
      dictionary = plain(raw, 0, leaf.type, count, leaf.typeLength);
      continue;
    }
    if (type !== 0 && type !== 3) continue;
    const v2 = type === 3;
    const page = (v2 ? header[8] : header[5]) ?? {};
    const count = page[1] ?? 0;
    if (count < 0 || count > MAX_PAGE_VALUES || (budget.values -= count) < 0) throw tooLarge();
    const encoding = v2 ? page[4] : page[2];
    let raw;
    let pos = 0;
    let pageReps = null;
    let pageDefs = null;
    if (v2) {
      const repLength = page[6] ?? 0;
      const defLength = page[5] ?? 0;
      if (repLength < 0 || defLength < 0 || repLength + defLength > body.length) throw broken('data');
      if (leaf.maxRep) pageReps = hybrid(body, 0, repLength, widthOf(leaf.maxRep), count);
      if (leaf.maxDef) pageDefs = hybrid(body, repLength, repLength + defLength, widthOf(leaf.maxDef), count);
      const rest = body.subarray(repLength + defLength);
      raw = page[7] === false || !rest.length ? rest : await unpack(codec, rest, size - repLength - defLength, losses, budget);
    } else {
      raw = await unpack(codec, body, size, losses, budget);
      if (raw) {
        const levels = (max, kind) => {
          if (!max) return null;
          const width = widthOf(max);
          if (kind === 4) {
            const packed = bitPacked(raw, pos, width, count);
            pos = packed.end;
            return packed.values;
          }
          if (pos + 4 > raw.length) throw broken('data');
          const length = new DataView(raw.buffer, raw.byteOffset + pos, 4).getUint32(0, true);
          const out = hybrid(raw, pos + 4, Math.min(raw.length, pos + 4 + length), width, count);
          pos += 4 + length;
          return out;
        };
        pageReps = levels(leaf.maxRep, page[4]);
        pageDefs = levels(leaf.maxDef, page[3]);
      }
    }
    if (!raw) return null;
    let present = count;
    if (pageDefs) {
      present = 0;
      for (let i = 0; i < count; i += 1) if (pageDefs[i] === leaf.maxDef) present += 1;
    }
    let decoded;
    if (encoding === 0) decoded = plain(raw, pos, leaf.type, present, leaf.typeLength);
    else if (encoding === 2 || encoding === 8) {
      if (!dictionary) throw broken('dictionary');
      const indices = present ? hybrid(raw, pos + 1, raw.length, raw[pos], present, Uint32Array) : [];
      decoded = new Array(present);
      for (let i = 0; i < present; i += 1) {
        if (indices[i] >= dictionary.length) throw broken('dictionary');
        decoded[i] = dictionary[indices[i]];
      }
    } else if (encoding === 3 && leaf.type === TYPE.BOOLEAN) {
      if (pos + 4 > raw.length) throw broken('data');
      const length = new DataView(raw.buffer, raw.byteOffset + pos, 4).getUint32(0, true);
      decoded = Array.from(hybrid(raw, pos + 4, Math.min(raw.length, pos + 4 + length), 1, present), (b) => b === 1);
    } else if (encoding === 5 && (leaf.type === TYPE.INT32 || leaf.type === TYPE.INT64)) decoded = deltaPacked(raw, pos, present, leaf.type === TYPE.INT64).values;
    else if (encoding === 6 && leaf.type === TYPE.BYTE_ARRAY) decoded = deltaLengths(raw, pos, present).values;
    else if (encoding === 7) decoded = deltaStrings(raw, pos, present, budget);
    else if (encoding === 9) decoded = streamSplit(raw, pos, leaf.type, present, leaf.typeLength);
    else {
      losses.add('Columns in an encoding GRT does not read, left empty');
      return null;
    }
    // Rows past those wanted are left out, a list row whole.
    let cut = count;
    if (leaf.maxRep) {
      for (let i = 0; i < count; i += 1) {
        if (pageReps[i] !== 0) continue;
        if (rows === rowsWanted) { cut = i; break; }
        rows += 1;
      }
      if ((budget.items -= cut) < 0) {
        losses.add('Lists past four million items, left out');
        break;
      }
    } else {
      cut = Math.min(count, rowsWanted - rows);
      rows += cut;
    }
    let kept = present;
    if (cut < count) {
      kept = 0;
      for (let i = 0; i < cut; i += 1) if (!pageDefs || pageDefs[i] === leaf.maxDef) kept += 1;
    }
    append(values, kept < decoded.length ? decoded.slice(0, kept) : decoded);
    defs.push(pageDefs ? pageDefs.subarray(0, cut) : new Uint8Array(cut).fill(leaf.maxDef));
    reps.push(pageReps ? pageReps.subarray(0, cut) : new Uint8Array(cut));
  }
  return { values, defs: joined(defs), reps: joined(reps) };
}

// Values as cells

const EPOCH_DAYS = 25569;

/** A value as the sheet keeps it: a number, text, true or false, or a date with its style. */
function cellValue(raw, leaf) {
  const logical = leaf.logical ?? {};
  const converted = leaf.converted;
  const big = typeof raw === 'bigint';
  if (isBytes(raw) && leaf.type === TYPE.INT96) {
    const view = new DataView(raw.buffer, raw.byteOffset, 12);
    const nanos = view.getBigInt64(0, true);
    const day = view.getInt32(8, true);
    return [day - 2440588 + EPOCH_DAYS + Number(nanos) / 864e11, 'data-datetime'];
  }
  if (logical[5] || converted === 5) {
    const scale = logical[5]?.[1] ?? leaf.scale ?? 0;
    const unscaled = isBytes(raw) ? signedBig(raw) : BigInt(raw);
    return [Number(unscaled) / 10 ** scale, null];
  }
  if (logical[6] || converted === 6) return [Number(raw) + EPOCH_DAYS, 'data-date'];
  if (logical[8] || converted === 9 || converted === 10) {
    const unit = logical[8]?.[2] ?? { [converted === 9 ? 1 : 2]: {} };
    const perDay = unit[1] ? 864e5 : unit[2] ? 864e8 : 864e11;
    return [Number(raw) / perDay + EPOCH_DAYS, 'data-datetime'];
  }
  if (logical[7] || converted === 7 || converted === 8) {
    const unit = logical[7]?.[2] ?? { [converted === 7 ? 1 : 2]: {} };
    const perDay = unit[1] ? 864e5 : unit[2] ? 864e8 : 864e11;
    return [Number(raw) / perDay, 'data-time'];
  }
  if (logical[15] && isBytes(raw) && raw.length === 2) return [finite(half(raw[0] | (raw[1] << 8))), null];
  if (logical[14] && isBytes(raw) && raw.length === 16) {
    const hex = [...raw].map((b) => b.toString(16).padStart(2, '0')).join('');
    return [`${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`, null];
  }
  const integer = logical[10];
  const unsigned = (integer && integer[2] === false) || (converted >= 11 && converted <= 14);
  if (big) return [Number(unsigned ? BigInt.asUintN(64, raw) : raw), null];
  if (typeof raw === 'number') {
    if (unsigned && leaf.type === TYPE.INT32) return [raw >>> 0, null];
    return [finite(leaf.type === TYPE.FLOAT ? shortest(raw) : raw), null];
  }
  if (typeof raw === 'boolean') return [raw, null];
  if (isBytes(raw)) {
    const stringy = logical[1] || logical[4] || logical[12] || converted === 0 || converted === 4 || converted === 19;
    if (stringy) return [new TextDecoder('utf-8').decode(raw), null];
    if (leaf.type === TYPE.BYTE_ARRAY) {
      try {
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(raw);
        if (!/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(decoded)) return [decoded, null];
      } catch {
        // Bytes that are not text are shown in hexadecimal.
      }
    }
    return [`0x${[...raw].map((b) => b.toString(16).padStart(2, '0')).join('')}`, null];
  }
  return [null, null];
}

const finite = (n) => (Number.isFinite(n) ? n : '#NUM!');

/** A single-precision number as the fewest digits that read back as it, so 1.1 stays 1.1. */
function shortest(n) {
  if (!Number.isFinite(n) || n === 0) return n;
  for (let digits = 1; digits <= 9; digits += 1) {
    const near = Number(n.toPrecision(digits));
    if (Math.fround(near) === n) return near;
  }
  return n;
}

function signedBig(bytes) {
  let value = 0n;
  for (const b of bytes) value = (value << 8n) | BigInt(b);
  return bytes.length && bytes[0] & 0x80 ? value - (1n << BigInt(bytes.length * 8)) : value;
}

function half(bits) {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

/** A list's text, its items as JSON writes them, dates as ISO dates. */
function listText(value, leaf) {
  if (value === null) return null;
  const item = (v) => {
    if (Array.isArray(v)) return `[${v.map(item).join(', ')}]`;
    if (v === null) return 'null';
    const [cell, style] = cellValue(v, leaf);
    if (style && typeof cell === 'number') return JSON.stringify(isoText(cell, style));
    return JSON.stringify(cell);
  };
  return item(value);
}

function isoText(serial, style) {
  const date = new Date(Math.round((serial - EPOCH_DAYS) * 864e5));
  const iso = date.toISOString();
  if (style === 'data-date') return iso.slice(0, 10);
  if (style === 'data-time') return iso.slice(11, 19);
  return iso.slice(0, 19).replace('T', ' ');
}

/** The rows of a column with lists in it: each row's nested lists, built from where the repetition and definition levels say they begin. */
function assemble({ values, defs, reps }, leaf) {
  const rows = [];
  let lists = null;
  let v = 0;
  for (let i = 0; i < defs.length; i += 1) {
    const d = defs[i];
    const r = reps[i];
    if (r === 0) {
      const top = [];
      rows.push(d < leaf.repDefs[0] - 1 ? null : top);
      lists = [top];
    }
    for (let k = Math.max(r, 1); k <= leaf.maxRep; k += 1) {
      if (d < leaf.repDefs[k - 1]) break;
      if (k === leaf.maxRep) lists[k - 1].push(d === leaf.maxDef ? values[v++] : null);
      else if (d < leaf.repDefs[k] - 1) {
        lists[k - 1].push(null);
        break;
      } else {
        const inner = [];
        lists[k - 1].push(inner);
        lists[k] = inner;
      }
    }
  }
  return rows;
}

/**
 * @param {Uint8Array} bytes a .parquet file
 * @param {{name?: string}} [options]
 * @returns {Promise<{document: Object, losses: Losses}>}
 */
export async function readParquet(bytes, { name = 'Sheet1' } = {}) {
  const tail = new TextDecoder('latin1').decode(bytes.subarray(bytes.length - 4));
  if (bytes.length < 12 || new TextDecoder('latin1').decode(bytes.subarray(0, 4)) !== 'PAR1' || tail !== 'PAR1') {
    if (tail === 'PARE') throw new Error('This Parquet file is encrypted, which GRT does not read');
    throw new Error('This is not a Parquet file');
  }
  const length = new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 8, 4).getUint32(0, true);
  if (length + 12 > bytes.length) throw broken('footer');
  const meta = new Thrift(bytes, bytes.length - 8 - length).struct();
  const losses = new Losses();
  const all = schemaTree(meta[2] ?? []);
  if (!all.length) throw new Error('This Parquet file has no columns');
  if (all.length > COLS) losses.add('Fields past the last column of a sheet');
  const leaves = all.slice(0, COLS);
  const total = Number(meta[3] ?? 0);
  // Records past what a sheet holds are not even unpacked.
  const limit = Math.min(ROWS - 1, Math.floor(MAX_CELLS / leaves.length));
  if (total > limit) losses.add(limit < ROWS - 1 ? 'Records past two million cells' : 'Records past the last row of a sheet');
  if (leaves.some((leaf) => leaf.maxRep > 0)) losses.add('Lists and maps, kept as their text');
  const budget = { bytes: MAX_UNPACKED, values: MAX_FILE_VALUES, items: MAX_LIST_ITEMS };
  const columns = leaves.map(() => []);
  let rowCount = 0;
  for (const group of meta[4] ?? []) {
    if (rowCount >= limit) break;
    const chunks = group[1] ?? [];
    const groupRows = Math.min(Number(group[3] ?? 0), limit - rowCount);
    if (!(groupRows >= 0)) throw broken();
    for (let c = 0; c < leaves.length; c += 1) {
      const leaf = leaves[c];
      const chunk = chunks[c] ? await readChunk(bytes, chunks[c], leaf, losses, budget, groupRows) : null;
      let rows = [];
      if (chunk && leaf.maxRep) rows = assemble(chunk, leaf).map((list) => (list === null ? null : [listText(list, leaf), null]));
      else if (chunk) {
        let v = 0;
        for (const d of chunk.defs) rows.push(d === leaf.maxDef ? cellValue(chunk.values[v++], leaf) : null);
      }
      for (let r = 0; r < groupRows; r += 1) columns[c].push(rows[r] ?? null);
    }
    rowCount += groupRows;
  }
  const paths = leaves.map((leaf) => leaf.path.join('/'));
  function* records() {
    for (let r = 0; r < Math.max(rowCount, 1); r += 1) {
      yield leaves.map((leaf, c) => {
        const cell = columns[c][r];
        return [paths[c], leaf.title, cell ? cell[0] : null, cell ? cell[1] : null];
      });
    }
  }
  return { document: sheetOf(name, tabulate(records(), name, losses)), losses };
}
