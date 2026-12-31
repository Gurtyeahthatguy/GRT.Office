/** Zstandard frames unpacked, as RFC 8878 describes them: raw, repeated and compressed blocks, Huffman literals and FSE sequences. */

import { MAX_UNPACKED } from './codecs.js';

const fail = () => {
  throw new Error("The file's Zstandard data is damaged");
};

/** Bits read from the end of a stream back to its start, the last byte's top set bit marking where they begin. */
class Backward {
  constructor(bytes, start, end) {
    if (end <= start) fail();
    this.bytes = bytes;
    this.start = start;
    const last = bytes[end - 1];
    if (!last) fail();
    this.pos = (end - start) * 8 - (8 - (31 - Math.clz32(last)));
  }

  bit(i) {
    return i < 0 ? 0 : (this.bytes[this.start + (i >> 3)] >> (i & 7)) & 1;
  }

  peek(n) {
    if (n === 0) return 0;
    const p = this.pos - n;
    if (p >= 0 && n <= 24) {
      const at = this.start + (p >> 3);
      const b = this.bytes;
      const word = b[at] | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16) | ((b[at + 3] ?? 0) << 24);
      return (word >>> (p & 7)) & ((1 << n) - 1);
    }
    let v = 0;
    for (let j = n - 1; j >= 0; j -= 1) v = v * 2 + this.bit(p + j);
    return v;
  }

  read(n) {
    if (n > 24) {
      const high = this.read(n - 24);
      return high * 2 ** 24 + this.read(24);
    }
    const v = this.peek(n);
    this.pos -= n;
    return v;
  }
}

/** Bits read from the start of a stream onward, lowest first. */
class Forward {
  constructor(bytes, at, end) {
    this.bytes = bytes;
    this.at = at;
    this.end = end;
    this.pos = 0;
  }

  read(n) {
    let v = 0;
    for (let j = 0; j < n; j += 1, this.pos += 1) {
      const byte = this.at + (this.pos >> 3);
      if (byte >= this.end) fail();
      v += ((this.bytes[byte] >> (this.pos & 7)) & 1) * 2 ** j;
    }
    return v;
  }

  peek(n) {
    const keep = this.pos;
    const v = this.read(n);
    this.pos = keep;
    return v;
  }

  get used() {
    return (this.pos + 7) >> 3;
  }
}

// FSE

/** An FSE table's normalized counts, read from its description; returns them and how many bytes they took. */
function readCounts(bytes, at, end, maxSymbol, maxLog) {
  const bits = new Forward(bytes, at, end);
  const log = bits.read(4) + 5;
  if (log > maxLog) fail();
  let remaining = (1 << log) + 1;
  let threshold = 1 << log;
  let width = log + 1;
  const counts = [];
  let previousZero = false;
  while (remaining > 1 && counts.length <= maxSymbol) {
    if (previousZero) {
      let zeros = 0;
      let two;
      while ((two = bits.read(2)) === 3) zeros += 3;
      zeros += two;
      for (let i = 0; i < zeros; i += 1) counts.push(0);
      if (counts.length > maxSymbol) break;
    }
    const max = 2 * threshold - 1 - remaining;
    let count;
    const low = bits.peek(width - 1);
    if (low < max) {
      count = low;
      bits.read(width - 1);
    } else {
      count = bits.read(width);
      if (count >= threshold) count -= max;
    }
    count -= 1;
    remaining -= Math.abs(count);
    counts.push(count);
    previousZero = count === 0;
    while (remaining < threshold) {
      width -= 1;
      threshold >>= 1;
    }
  }
  if (remaining !== 1 || counts.length > maxSymbol + 1) fail();
  return { counts, log, used: bits.used };
}

/** The decoding table of normalized counts: each state's symbol, how many bits it reads, and the state it starts from. */
function fseTable(counts, log) {
  const size = 1 << log;
  const symbol = new Uint8Array(size);
  const bits = new Uint8Array(size);
  const base = new Int32Array(size);
  const next = [];
  let high = size - 1;
  counts.forEach((c, s) => {
    if (c === -1) {
      symbol[high] = s;
      high -= 1;
      next[s] = 1;
    } else next[s] = c;
  });
  const step = (size >> 1) + (size >> 3) + 3;
  const mask = size - 1;
  let pos = 0;
  counts.forEach((c, s) => {
    for (let i = 0; i < c; i += 1) {
      symbol[pos] = s;
      do pos = (pos + step) & mask; while (pos > high);
    }
  });
  if (pos !== 0) fail();
  for (let u = 0; u < size; u += 1) {
    const s = symbol[u];
    const state = next[s]++;
    const n = log - (31 - Math.clz32(state));
    bits[u] = n;
    base[u] = (state << n) - size;
  }
  return { symbol, bits, base, log };
}

function rleTable(value) {
  return { symbol: new Uint8Array([value]), bits: new Uint8Array([0]), base: new Int32Array([0]), log: 0 };
}

// Huffman literals

/** The Huffman table of a literals section, from its weights; returns it and how many bytes its description took. */
function huffmanTable(bytes, at, end) {
  const header = bytes[at];
  const weights = [];
  let used;
  if (header >= 128) {
    const count = header - 127;
    used = 1 + Math.ceil(count / 2);
    if (at + used > end) fail();
    for (let i = 0; i < count; i += 1) {
      const b = bytes[at + 1 + (i >> 1)];
      weights.push(i % 2 === 0 ? b >> 4 : b & 15);
    }
  } else {
    used = 1 + header;
    if (at + used > end) fail();
    const { counts, log, used: tableBytes } = readCounts(bytes, at + 1, at + 1 + header, 255, 6);
    const table = fseTable(counts, log);
    const stream = new Backward(bytes, at + 1 + tableBytes, at + 1 + header);
    let s1 = stream.read(log);
    let s2 = stream.read(log);
    for (;;) {
      weights.push(table.symbol[s1]);
      s1 = table.base[s1] + stream.read(table.bits[s1]);
      if (stream.pos < 0) { weights.push(table.symbol[s2]); break; }
      weights.push(table.symbol[s2]);
      s2 = table.base[s2] + stream.read(table.bits[s2]);
      if (stream.pos < 0) { weights.push(table.symbol[s1]); break; }
      if (weights.length > 255) fail();
    }
  }
  let total = 0;
  for (const w of weights) if (w) total += 1 << (w - 1);
  if (!total) fail();
  const maxBits = 32 - Math.clz32(total);
  const left = (1 << maxBits) - total;
  if (left & (left - 1)) fail();
  weights.push(32 - Math.clz32(left));
  if (maxBits > 11) fail();
  const ranks = new Array(maxBits + 2).fill(0);
  for (const w of weights) ranks[w] += 1;
  const start = [];
  let next = 0;
  for (let w = 1; w <= maxBits; w += 1) {
    start[w] = next;
    next += ranks[w] << (w - 1);
  }
  const size = 1 << maxBits;
  const symbol = new Uint8Array(size);
  const bits = new Uint8Array(size);
  weights.forEach((w, s) => {
    if (!w) return;
    const length = (1 << w) >> 1;
    for (let i = start[w]; i < start[w] + length; i += 1) {
      symbol[i] = s;
      bits[i] = maxBits + 1 - w;
    }
    start[w] += length;
  });
  return { table: { symbol, bits, maxBits }, used };
}

function huffmanStream(bytes, start, end, table, count, out, at) {
  const stream = new Backward(bytes, start, end);
  for (let i = 0; i < count; i += 1) {
    const index = stream.peek(table.maxBits);
    out[at + i] = table.symbol[index];
    stream.pos -= table.bits[index];
  }
  if (stream.pos !== 0) fail();
}

// Sequences

const LL_BASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
const LL_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const ML_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34,
  35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539];
const ML_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const LL_DEFAULT = fseTable([4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1], 6);
const ML_DEFAULT = fseTable([1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1], 6);
const OF_DEFAULT = fseTable([1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1], 5);

/** One of the three tables a sequences section names: the default, a single symbol, one described there, or the last one used. */
function sequenceTable(mode, bytes, at, end, defaults, maxSymbol, maxLog, previous) {
  if (mode === 0) return { table: defaults, used: 0 };
  if (mode === 1) {
    if (at >= end) fail();
    return { table: rleTable(bytes[at]), used: 1 };
  }
  if (mode === 2) {
    const { counts, log, used } = readCounts(bytes, at, end, maxSymbol, maxLog);
    return { table: fseTable(counts, log), used };
  }
  if (!previous) fail();
  return { table: previous, used: 0 };
}

/**
 * @param {Uint8Array} bytes one or more Zstandard frames
 * @param {number} [expected] how large the result should be, when known
 * @returns {Uint8Array}
 */
export function zstd(bytes, expected = null, limit = MAX_UNPACKED) {
  const parts = [];
  let total = 0;
  let at = 0;
  while (at + 4 <= bytes.length) {
    const magic = (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
    at += 4;
    if ((magic & 0xfffffff0) === 0x184d2a50) {
      const size = (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
      at += 4 + size;
      continue;
    }
    if (magic !== 0xfd2fb528) fail();
    const frame = decodeFrame(bytes, at, limit - total);
    parts.push(frame.out);
    total += frame.out.length;
    at = frame.end;
  }
  const out = parts.length === 1 ? parts[0] : new Uint8Array(total);
  if (parts.length !== 1) {
    let o = 0;
    for (const part of parts) {
      out.set(part, o);
      o += part.length;
    }
  }
  if (expected !== null && out.length !== expected) fail();
  return out;
}

function decodeFrame(bytes, start, limit) {
  let at = start;
  const descriptor = bytes[at++];
  const sizeFlag = descriptor >> 6;
  const single = (descriptor >> 5) & 1;
  const checksum = (descriptor >> 2) & 1;
  const dictFlag = descriptor & 3;
  if (descriptor & 8) fail();
  if (!single) at += 1;
  const dictBytes = [0, 1, 2, 4][dictFlag];
  let dictionary = 0;
  for (let i = 0; i < dictBytes; i += 1) dictionary += bytes[at + i] * 2 ** (8 * i);
  at += dictBytes;
  if (dictionary) throw new Error('This Zstandard data needs a dictionary, which GRT does not have');
  const sizeBytes = [single ? 1 : 0, 2, 4, 8][sizeFlag];
  let size = null;
  if (sizeBytes) {
    size = 0;
    for (let i = 0; i < sizeBytes; i += 1) size += bytes[at + i] * 2 ** (8 * i);
    if (sizeBytes === 2) size += 256;
    at += sizeBytes;
  }
  if (size !== null && size > limit) throw new Error('The file unpacks to more than GRT opens');
  let out = new Uint8Array(size ?? Math.min(limit, 1 << 20));
  let o = 0;
  const grow = (need) => {
    if (o + need <= out.length) return;
    if (o + need > limit) throw new Error('The file unpacks to more than GRT opens');
    const bigger = new Uint8Array(Math.min(limit, Math.max(out.length * 2, o + need)));
    bigger.set(out.subarray(0, o));
    out = bigger;
  };
  const state = { reps: [1, 4, 8], huffman: null, ll: null, of: null, ml: null };
  for (;;) {
    if (at + 3 > bytes.length) fail();
    const header = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
    at += 3;
    const last = header & 1;
    const type = (header >> 1) & 3;
    const blockSize = header >> 3;
    if (type === 0) {
      if (at + blockSize > bytes.length) fail();
      grow(blockSize);
      out.set(bytes.subarray(at, at + blockSize), o);
      o += blockSize;
      at += blockSize;
    } else if (type === 1) {
      grow(blockSize);
      out.fill(bytes[at], o, o + blockSize);
      o += blockSize;
      at += 1;
    } else if (type === 2) {
      if (at + blockSize > bytes.length) fail();
      const result = decodeBlock(bytes, at, at + blockSize, state, out, o, grow, () => out);
      o = result;
      at += blockSize;
    } else fail();
    if (last) break;
  }
  if (checksum) at += 4;
  if (size !== null && o !== size) fail();
  return { out: out.subarray(0, o), end: at };
}

function decodeBlock(bytes, start, end, state, firstOut, firstAt, grow, current) {
  let at = start;
  // Literals
  const b0 = bytes[at];
  const kind = b0 & 3;
  const format = (b0 >> 2) & 3;
  let literals;
  if (kind === 0 || kind === 1) {
    let size;
    if (format === 0 || format === 2) { size = b0 >> 3; at += 1; }
    else if (format === 1) { size = (b0 >> 4) + (bytes[at + 1] << 4); at += 2; }
    else { size = (b0 >> 4) + (bytes[at + 1] << 4) + (bytes[at + 2] << 12); at += 3; }
    if (kind === 0) {
      if (at + size > end) fail();
      literals = bytes.subarray(at, at + size);
      at += size;
    } else {
      literals = new Uint8Array(size).fill(bytes[at]);
      at += 1;
    }
  } else {
    let regenerated;
    let compressed;
    let streams = 4;
    if (format === 0 || format === 1) {
      const v = b0 | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
      regenerated = (v >> 4) & 0x3ff;
      compressed = (v >> 14) & 0x3ff;
      if (format === 0) streams = 1;
      at += 3;
    } else if (format === 2) {
      const v = (b0 | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
      regenerated = (v >>> 4) & 0x3fff;
      compressed = (v >>> 18) & 0x3fff;
      at += 4;
    } else {
      const v = (b0 | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
      regenerated = (v >>> 4) & 0x3ffff;
      compressed = ((v >>> 22) | (bytes[at + 4] << 10)) & 0x3ffff;
      at += 5;
    }
    const sectionEnd = at + compressed;
    if (sectionEnd > end) fail();
    if (kind === 2) {
      const { table, used } = huffmanTable(bytes, at, sectionEnd);
      state.huffman = table;
      at += used;
    } else if (!state.huffman) fail();
    literals = new Uint8Array(regenerated);
    if (streams === 1) huffmanStream(bytes, at, sectionEnd, state.huffman, regenerated, literals, 0);
    else {
      const s1 = bytes[at] | (bytes[at + 1] << 8);
      const s2 = bytes[at + 2] | (bytes[at + 3] << 8);
      const s3 = bytes[at + 4] | (bytes[at + 5] << 8);
      const begin = at + 6;
      const per = Math.ceil(regenerated / 4);
      const bounds = [begin, begin + s1, begin + s1 + s2, begin + s1 + s2 + s3, sectionEnd];
      if (bounds[3] > sectionEnd) fail();
      for (let i = 0; i < 4; i += 1) {
        const count = i < 3 ? per : regenerated - 3 * per;
        if (count < 0) fail();
        huffmanStream(bytes, bounds[i], bounds[i + 1], state.huffman, count, literals, i * per);
      }
    }
    at = sectionEnd;
  }

  // Sequences
  let count = bytes[at++];
  if (count >= 128) {
    if (count < 255) count = ((count - 128) << 8) + bytes[at++];
    else {
      count = bytes[at] + (bytes[at + 1] << 8) + 0x7f00;
      at += 2;
    }
  }
  let o = firstAt;
  const put = (source, from, length) => {
    grow(length);
    current().set(source.subarray(from, from + length), o);
    o += length;
  };
  if (count === 0) {
    put(literals, 0, literals.length);
    return o;
  }
  const modes = bytes[at++];
  if (modes & 3) fail();
  const ll = sequenceTable(modes >> 6, bytes, at, end, LL_DEFAULT, 35, 9, state.ll);
  at += ll.used;
  const of = sequenceTable((modes >> 4) & 3, bytes, at, end, OF_DEFAULT, 31, 8, state.of);
  at += of.used;
  const ml = sequenceTable((modes >> 2) & 3, bytes, at, end, ML_DEFAULT, 52, 9, state.ml);
  at += ml.used;
  state.ll = ll.table;
  state.of = of.table;
  state.ml = ml.table;

  const stream = new Backward(bytes, at, end);
  let sLL = stream.read(ll.table.log);
  let sOF = stream.read(of.table.log);
  let sML = stream.read(ml.table.log);
  let lit = 0;
  const reps = state.reps;
  for (let i = 0; i < count; i += 1) {
    const ofCode = of.table.symbol[sOF];
    const mlCode = ml.table.symbol[sML];
    const llCode = ll.table.symbol[sLL];
    if (ofCode > 31 || mlCode > 52 || llCode > 35) fail();
    const offsetValue = 2 ** ofCode + stream.read(ofCode);
    const matchLength = ML_BASE[mlCode] + stream.read(ML_BITS[mlCode]);
    const literalLength = LL_BASE[llCode] + stream.read(LL_BITS[llCode]);
    let offset;
    if (offsetValue > 3) {
      offset = offsetValue - 3;
      reps[2] = reps[1];
      reps[1] = reps[0];
      reps[0] = offset;
    } else {
      const index = offsetValue - 1 + (literalLength === 0 ? 1 : 0);
      if (index === 0) offset = reps[0];
      else {
        offset = index === 3 ? reps[0] - 1 : reps[index];
        if (index > 1) reps[2] = reps[1];
        reps[1] = reps[0];
        reps[0] = offset;
      }
    }
    if (lit + literalLength > literals.length) fail();
    put(literals, lit, literalLength);
    lit += literalLength;
    if (!offset || offset > o) fail();
    grow(matchLength);
    const out = current();
    for (let k = 0; k < matchLength; k += 1, o += 1) out[o] = out[o - offset];
    if (i < count - 1) {
      sLL = ll.table.base[sLL] + stream.read(ll.table.bits[sLL]);
      sML = ml.table.base[sML] + stream.read(ml.table.bits[sML]);
      sOF = of.table.base[sOF] + stream.read(of.table.bits[sOF]);
    }
  }
  if (stream.pos !== 0) fail();
  put(literals, lit, literals.length - lit);
  return o;
}
