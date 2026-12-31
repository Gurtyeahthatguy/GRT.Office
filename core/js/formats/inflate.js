/** Deflate data unpacked at once, as RFC 1951 describes, for readers that cannot wait for the browser's; never past a limit. */

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const damaged = () => new Error('The compressed data is damaged');

/** A canonical Huffman code from its lengths: how many codes of each length, and the symbols in order. */
function code(lengths) {
  const counts = new Uint16Array(16);
  for (let i = 0; i < lengths.length; i += 1) counts[lengths[i]] += 1;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  for (let i = 1; i < 16; i += 1) offsets[i] = offsets[i - 1] + counts[i - 1];
  const symbols = new Uint16Array(lengths.length);
  for (let s = 0; s < lengths.length; s += 1) if (lengths[s]) symbols[offsets[lengths[s]]++] = s;
  return { counts, symbols };
}

const FIXED_LITERALS = code(Uint8Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)));
const FIXED_DISTANCES = code(new Uint8Array(30).fill(5));

/**
 * Deflate data unpacked.
 * @param {Uint8Array} bytes
 * @param {number} limit the most bytes it may make; past it, it stops with an error
 * @param {{zlib?: boolean}} options zlib when the data starts with zlib's two bytes
 * @returns {Uint8Array}
 */
export function inflateSync(bytes, limit, { zlib = false } = {}) {
  let pos = 0;
  if (zlib) {
    if (bytes.length < 2 || (bytes[0] & 0x0F) !== 8 || ((bytes[0] << 8) | bytes[1]) % 31 !== 0 || (bytes[1] & 0x20)) throw damaged();
    pos = 2;
  }
  let buffer = 0;
  let count = 0;
  const bits = (n) => {
    while (count < n) {
      if (pos >= bytes.length) throw damaged();
      buffer |= bytes[pos++] << count;
      count += 8;
    }
    const value = buffer & ((1 << n) - 1);
    buffer >>>= n;
    count -= n;
    return value;
  };
  const decode = (table) => {
    let c = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length < 16; length += 1) {
      c |= bits(1);
      const n = table.counts[length];
      if (c - n < first) return table.symbols[index + (c - first)];
      index += n;
      first = (first + n) << 1;
      c <<= 1;
    }
    throw damaged();
  };
  let out = new Uint8Array(Math.max(1, Math.min(limit, Math.max(4096, bytes.length * 4))));
  let n = 0;
  const room = (k) => {
    if (n + k > limit) throw new Error(`The compressed data unpacks to more than ${limit} bytes`);
    if (n + k > out.length) {
      const bigger = new Uint8Array(Math.min(limit, Math.max(out.length * 2, n + k)));
      bigger.set(out.subarray(0, n));
      out = bigger;
    }
  };
  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      // Stored: from the next whole byte, a length, its complement, and the bytes.
      buffer = 0;
      count = 0;
      if (pos + 4 > bytes.length) throw damaged();
      const length = bytes[pos] | (bytes[pos + 1] << 8);
      if ((length ^ 0xFFFF) !== (bytes[pos + 2] | (bytes[pos + 3] << 8))) throw damaged();
      pos += 4;
      if (pos + length > bytes.length) throw damaged();
      room(length);
      out.set(bytes.subarray(pos, pos + length), n);
      n += length;
      pos += length;
      continue;
    }
    if (type === 3) throw damaged();
    let literals = FIXED_LITERALS;
    let distances = FIXED_DISTANCES;
    if (type === 2) {
      const hlit = bits(5) + 257;
      const hdist = bits(5) + 1;
      const hclen = bits(4) + 4;
      if (hlit > 286 || hdist > 30) throw damaged();
      const lengthLengths = new Uint8Array(19);
      for (let i = 0; i < hclen; i += 1) lengthLengths[ORDER[i]] = bits(3);
      const lengthCode = code(lengthLengths);
      const lengths = new Uint8Array(hlit + hdist);
      for (let i = 0; i < hlit + hdist;) {
        const symbol = decode(lengthCode);
        if (symbol < 16) { lengths[i++] = symbol; continue; }
        let repeat;
        let value = 0;
        if (symbol === 16) {
          if (i === 0) throw damaged();
          value = lengths[i - 1];
          repeat = 3 + bits(2);
        } else repeat = symbol === 17 ? 3 + bits(3) : 11 + bits(7);
        if (i + repeat > hlit + hdist) throw damaged();
        lengths.fill(value, i, i + repeat);
        i += repeat;
      }
      literals = code(lengths.subarray(0, hlit));
      distances = code(lengths.subarray(hlit));
    }
    for (;;) {
      const symbol = decode(literals);
      if (symbol < 256) {
        room(1);
        out[n++] = symbol;
      } else if (symbol === 256) break;
      else {
        const s = symbol - 257;
        if (s >= 29) throw damaged();
        const length = LENGTH_BASE[s] + bits(LENGTH_EXTRA[s]);
        const ds = decode(distances);
        if (ds >= 30) throw damaged();
        const distance = DIST_BASE[ds] + bits(DIST_EXTRA[ds]);
        if (distance > n) throw damaged();
        room(length);
        for (let k = 0; k < length; k += 1) { out[n] = out[n - distance]; n += 1; }
      }
    }
  }
  return out.slice(0, n);
}
