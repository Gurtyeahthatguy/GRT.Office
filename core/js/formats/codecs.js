/** The compressions data files use: gzip and raw deflate through the platform, Snappy and LZ4 written out here. */

/** Unpacked larger than this, a stream is refused. */
export const MAX_UNPACKED = 256 * 1024 * 1024;

const refuse = () => {
  throw new Error('The file unpacks to more than GRT opens');
};
const broken = (what) => {
  throw new Error(`The file's ${what} data is damaged`);
};

/** Bytes of a gzip or deflate stream unpacked, refused past the limit. */
export async function gunzip(bytes, limit = MAX_UNPACKED, format = 'gzip') {
  const source = new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  const reader = source.pipeThrough(new DecompressionStream(format)).getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      refuse();
    }
    parts.push(value);
  }
  return join(parts, size);
}

/** gzip members one after another, as some writers leave them, unpacked as one. */
export async function gunzipAll(bytes, limit = MAX_UNPACKED) {
  const parts = [];
  let size = 0;
  let at = 0;
  while (at < bytes.length) {
    if (bytes[at] !== 0x1f || bytes[at + 1] !== 0x8b) break;
    const end = memberEnd(bytes, at);
    const part = await gunzip(bytes.subarray(at, end), limit - size);
    parts.push(part);
    size += part.length;
    at = end;
  }
  return join(parts, size);
}

/** Where a gzip member ends: its deflate data walked block by block, then the eight bytes after. */
function memberEnd(bytes, start) {
  const flags = bytes[start + 3];
  let at = start + 10;
  if (flags & 4) at += 2 + (bytes[at] | (bytes[at + 1] << 8));
  if (flags & 8) while (at < bytes.length && bytes[at++] !== 0);
  if (flags & 16) while (at < bytes.length && bytes[at++] !== 0);
  if (flags & 2) at += 2;
  const end = inflateEnd(bytes, at);
  return end === null ? bytes.length : end + 8;
}

/** Where raw deflate data ends, found by decoding its codes without keeping the output; null when it cannot tell. */
function inflateEnd(bytes, start) {
  let pos = start * 8;
  const bit = () => {
    const b = (bytes[pos >> 3] >> (pos & 7)) & 1;
    pos += 1;
    return b;
  };
  const bits = (n) => {
    let v = 0;
    for (let i = 0; i < n; i += 1) v |= bit() << i;
    return v;
  };
  const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const table = (lengths) => {
    const counts = new Array(16).fill(0);
    for (const l of lengths) counts[l] += 1;
    counts[0] = 0;
    const offsets = [0];
    for (let i = 1; i < 16; i += 1) offsets[i] = offsets[i - 1] + counts[i - 1];
    const symbols = [];
    lengths.forEach((l, s) => { if (l) symbols[offsets[l]++] = s; });
    return { counts, symbols };
  };
  const decode = ({ counts, symbols }) => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len += 1) {
      code |= bit();
      const count = counts[len];
      if (code - count < first) return symbols[index + (code - first)];
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    return -1;
  };
  for (let guard = 0; guard < 1_000_000; guard += 1) {
    if (pos > bytes.length * 8) return null;
    const last = bit();
    const type = bits(2);
    if (type === 0) {
      pos = (pos + 7) & ~7;
      const len = bytes[pos >> 3] | (bytes[(pos >> 3) + 1] << 8);
      pos += 32 + len * 8;
    } else if (type === 1 || type === 2) {
      let lit;
      let dist;
      if (type === 1) {
        lit = table([...new Array(144).fill(8), ...new Array(112).fill(9), ...new Array(24).fill(7), ...new Array(8).fill(8)]);
        dist = table(new Array(30).fill(5));
      } else {
        const hlit = bits(5) + 257;
        const hdist = bits(5) + 1;
        const hclen = bits(4) + 4;
        const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
        const cl = new Array(19).fill(0);
        for (let i = 0; i < hclen; i += 1) cl[order[i]] = bits(3);
        const clTable = table(cl);
        const lengths = [];
        while (lengths.length < hlit + hdist) {
          const sym = decode(clTable);
          if (sym < 0) return null;
          if (sym < 16) lengths.push(sym);
          else if (sym === 16) { const prev = lengths[lengths.length - 1] ?? 0; for (let n = 3 + bits(2); n > 0; n -= 1) lengths.push(prev); }
          else if (sym === 17) for (let n = 3 + bits(3); n > 0; n -= 1) lengths.push(0);
          else for (let n = 11 + bits(7); n > 0; n -= 1) lengths.push(0);
        }
        lit = table(lengths.slice(0, hlit));
        dist = table(lengths.slice(hlit));
      }
      for (;;) {
        const sym = decode(lit);
        if (sym < 0 || pos > bytes.length * 8) return null;
        if (sym === 256) break;
        if (sym > 256) {
          bits(LEN_EXTRA[sym - 257] ?? 0);
          const d = decode(dist);
          if (d < 0) return null;
          bits(DIST_EXTRA[d] ?? 0);
        }
      }
    } else return null;
    if (last) return (pos + 7) >> 3;
  }
  return null;
}

function join(parts, size) {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A Snappy block: its length first, then literals and copies of what came before. */
export function snappy(bytes, limit = MAX_UNPACKED) {
  let at = 0;
  let length = 0;
  for (let shift = 0; ; shift += 7) {
    if (at >= bytes.length || shift > 35) broken('Snappy');
    const b = bytes[at++];
    length += (b & 0x7f) * 2 ** shift;
    if (!(b & 0x80)) break;
  }
  if (length > limit) refuse();
  const out = new Uint8Array(length);
  let o = 0;
  while (at < bytes.length) {
    const tag = bytes[at++];
    const kind = tag & 3;
    if (kind === 0) {
      let len = tag >> 2;
      if (len >= 60) {
        const extra = len - 59;
        len = 0;
        for (let i = 0; i < extra; i += 1) len |= bytes[at++] << (8 * i);
        len >>>= 0;
      }
      len += 1;
      if (at + len > bytes.length || o + len > length) broken('Snappy');
      out.set(bytes.subarray(at, at + len), o);
      at += len;
      o += len;
      continue;
    }
    let len;
    let offset;
    if (kind === 1) {
      len = 4 + ((tag >> 2) & 7);
      offset = ((tag >> 5) << 8) | bytes[at++];
    } else if (kind === 2) {
      len = 1 + (tag >> 2);
      offset = bytes[at] | (bytes[at + 1] << 8);
      at += 2;
    } else {
      len = 1 + (tag >> 2);
      offset = (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
      at += 4;
    }
    if (!offset || offset > o || o + len > length) broken('Snappy');
    for (let i = 0; i < len; i += 1, o += 1) out[o] = out[o - offset];
  }
  if (o !== length) broken('Snappy');
  return out;
}

/** An LZ4 block of known unpacked size: literals and matches, nothing around them. */
export function lz4Block(bytes, size, limit = MAX_UNPACKED) {
  if (size > limit) refuse();
  const out = new Uint8Array(size);
  let at = 0;
  let o = 0;
  while (at < bytes.length) {
    const token = bytes[at++];
    let literals = token >> 4;
    if (literals === 15) {
      for (let b = 255; b === 255 && at < bytes.length;) { b = bytes[at++]; literals += b; }
    }
    if (at + literals > bytes.length || o + literals > size) broken('LZ4');
    out.set(bytes.subarray(at, at + literals), o);
    at += literals;
    o += literals;
    if (at >= bytes.length) break;
    const offset = bytes[at] | (bytes[at + 1] << 8);
    at += 2;
    let match = (token & 15) + 4;
    if ((token & 15) === 15) {
      for (let b = 255; b === 255 && at < bytes.length;) { b = bytes[at++]; match += b; }
    }
    if (!offset || offset > o || o + match > size) broken('LZ4');
    for (let i = 0; i < match; i += 1, o += 1) out[o] = out[o - offset];
  }
  if (o !== size) broken('LZ4');
  return out;
}

/** Hadoop's LZ4: blocks each led by its unpacked and packed sizes, big-endian; a bare block when it is not that. */
export function hadoopLz4(bytes, size, limit = MAX_UNPACKED) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    const parts = [];
    let total = 0;
    let at = 0;
    while (at + 8 <= bytes.length) {
      const unpacked = view.getUint32(at);
      at += 4;
      let left = unpacked;
      while (left > 0 && at + 4 <= bytes.length) {
        const packed = view.getUint32(at);
        at += 4;
        if (at + packed > bytes.length) broken('LZ4');
        const chunk = Math.min(left, size - total);
        // Each block says only its packed size, so its unpacked size is what is left of the frame, at most.
        const part = lz4Prefix(bytes.subarray(at, at + packed), chunk);
        parts.push(part);
        total += part.length;
        left -= part.length;
        at += packed;
      }
    }
    if (total !== size || at !== bytes.length) broken('LZ4');
    return join(parts, total);
  } catch {
    return lz4Block(bytes, size, limit);
  }
}

/** An LZ4 block that unpacks to at most this many bytes, as much as it gives. */
function lz4Prefix(bytes, most) {
  // A byte of LZ4 stands for at most 255 bytes unpacked.
  const out = new Uint8Array(Math.min(most, bytes.length * 255 + 16));
  most = out.length;
  let at = 0;
  let o = 0;
  while (at < bytes.length) {
    const token = bytes[at++];
    let literals = token >> 4;
    if (literals === 15) for (let b = 255; b === 255 && at < bytes.length;) { b = bytes[at++]; literals += b; }
    if (at + literals > bytes.length || o + literals > most) broken('LZ4');
    out.set(bytes.subarray(at, at + literals), o);
    at += literals;
    o += literals;
    if (at >= bytes.length) break;
    const offset = bytes[at] | (bytes[at + 1] << 8);
    at += 2;
    let match = (token & 15) + 4;
    if ((token & 15) === 15) for (let b = 255; b === 255 && at < bytes.length;) { b = bytes[at++]; match += b; }
    if (!offset || offset > o || o + match > most) broken('LZ4');
    for (let i = 0; i < match; i += 1, o += 1) out[o] = out[o - offset];
  }
  return out.subarray(0, o);
}
