/** Lossless WebP, written here because the webview encodes only PNG and JPEG: Huffman codes and runs copied from the left or above. */

const ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const MAX_RUN = 4096;

/** Bits written from the lowest up, as WebP reads them. */
class Bits {
  constructor() { this.out = new Uint8Array(1 << 16); this.size = 0; this.acc = 0; this.n = 0; }

  put(value, count) {
    if (count === 0) return;
    this.acc |= value << this.n;
    this.n += count;
    while (this.n >= 8) {
      if (this.size === this.out.length) { const bigger = new Uint8Array(this.out.length * 2); bigger.set(this.out); this.out = bigger; }
      this.out[this.size++] = this.acc & 0xff;
      this.acc >>>= 8;
      this.n -= 8;
    }
  }

  bytes() {
    if (this.n > 0) this.put(0, 8 - this.n);
    return this.out.subarray(0, this.size);
  }
}

/** Code lengths of a Huffman code for these counts, none longer than `limit`; at least two symbols are given one. */
function codeLengths(counts, limit) {
  const used = [];
  counts.forEach((c, i) => { if (c > 0) used.push(i); });
  for (let extra = 0; used.length < 2; extra += 1) if (!used.includes(extra)) used.push(extra);
  used.sort((a, b) => a - b);
  let weights = used.map((s) => Math.max(1, counts[s]));
  for (;;) {
    const depth = new Array(used.length).fill(0);
    let nodes = used.map((_, i) => ({ w: weights[i], leaves: [i] }));
    while (nodes.length > 1) {
      nodes.sort((a, b) => a.w - b.w || a.leaves[0] - b.leaves[0]);
      const [a, b] = nodes;
      for (const leaf of [...a.leaves, ...b.leaves]) depth[leaf] += 1;
      nodes = [{ w: a.w + b.w, leaves: [...a.leaves, ...b.leaves] }, ...nodes.slice(2)];
    }
    if (Math.max(...depth) <= limit) {
      const lengths = new Uint8Array(counts.length);
      used.forEach((s, i) => { lengths[s] = depth[i]; });
      return lengths;
    }
    weights = weights.map((w) => Math.max(1, w >> 1));
  }
}

/** Canonical codes for the lengths, bit-reversed to be written from the lowest bit. */
function canonical(lengths) {
  const max = Math.max(...lengths);
  const count = new Array(max + 1).fill(0);
  for (const l of lengths) if (l) count[l] += 1;
  const next = new Array(max + 1).fill(0);
  let code = 0;
  for (let bits = 1; bits <= max; bits += 1) { next[bits] = code; code = (code + count[bits]) << 1; }
  return Array.from(lengths, (l) => {
    if (!l) return 0;
    let c = next[l]++;
    let r = 0;
    for (let i = 0; i < l; i += 1) { r = (r << 1) | (c & 1); c >>= 1; }
    return r;
  });
}

/** Runs of code lengths as the codes 0 to 15 and the repeats 16, 17 and 18. */
function runs(lengths) {
  const out = [];
  for (let i = 0; i < lengths.length;) {
    const l = lengths[i];
    let run = 1;
    while (i + run < lengths.length && lengths[i + run] === l) run += 1;
    i += run;
    if (l === 0) {
      while (run >= 11) { const n = Math.min(run, 138); out.push([18, 7, n - 11]); run -= n; }
      if (run >= 3) { out.push([17, 3, run - 3]); run = 0; }
      while (run-- > 0) out.push([0, 0, 0]);
      continue;
    }
    out.push([l, 0, 0]);
    run -= 1;
    while (run >= 3) { const n = Math.min(run, 6); out.push([16, 2, n - 3]); run -= n; }
    while (run-- > 0) out.push([l, 0, 0]);
  }
  return out;
}

/** Writes one prefix code, giving back its lengths and codes for the symbols. */
function writeCode(bits, counts) {
  const used = [];
  counts.forEach((c, i) => { if (c > 0) used.push(i); });
  if (used.length === 0) used.push(0);
  if (used.length <= 2 && used.every((s) => s < 256)) {
    bits.put(1, 1);
    bits.put(used.length - 1, 1);
    const wide = used[0] > 1 ? 1 : 0;
    bits.put(wide, 1);
    bits.put(used[0], wide ? 8 : 1);
    if (used.length === 2) bits.put(used[1], 8);
    const lengths = new Uint8Array(counts.length);
    const codes = new Array(counts.length).fill(0);
    if (used.length === 2) {
      lengths[used[0]] = 1;
      lengths[used[1]] = 1;
      codes[Math.max(used[0], used[1])] = 1;
    }
    return { lengths, codes };
  }
  const lengths = codeLengths(counts, 15);
  const tokens = runs(lengths);
  const tally = new Array(19).fill(0);
  for (const [symbol] of tokens) tally[symbol] += 1;
  const small = codeLengths(tally, 7);
  const smallCodes = canonical(small);
  let n = 19;
  while (n > 4 && small[ORDER[n - 1]] === 0) n -= 1;
  bits.put(0, 1);
  bits.put(n - 4, 4);
  for (let i = 0; i < n; i += 1) bits.put(small[ORDER[i]], 3);
  bits.put(0, 1);
  for (const [symbol, extra, value] of tokens) {
    bits.put(smallCodes[symbol], small[symbol]);
    bits.put(value, extra);
  }
  return { lengths, codes: canonical(lengths) };
}

/** A length or distance as WebP's prefix and the extra bits after it. */
function prefixOf(value) {
  const n = value - 1;
  if (n < 4) return [n, 0, 0];
  const high = 31 - Math.clz32(n);
  const second = (n >> (high - 1)) & 1;
  return [2 * high + second, high - 1, n & ((1 << (high - 1)) - 1)];
}

/**
 * Pixels as a lossless WebP file.
 * @param {{width: number, height: number, data: Uint8ClampedArray|Uint8Array}} img RGBA pixels
 * @returns {Uint8Array}
 */
export function encodeWebp(img) {
  const { width, height, data } = img;
  if (width < 1 || height < 1 || width > 16384 || height > 16384) throw new Error('A WebP picture is at most 16384 pixels across and down');
  const count = width * height;
  const argb = new Uint32Array(count);
  let alpha = false;
  for (let i = 0; i < count; i += 1) {
    const a = data[i * 4 + 3];
    if (a !== 255) alpha = true;
    argb[i] = ((a << 24) | (data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2]) >>> 0;
  }
  // Each pixel is a literal, or a run copied from the pixel to its left (distance code 2) or above it (code 1).
  const tokens = [];
  const green = new Array(256 + 24).fill(0);
  const red = new Array(256).fill(0);
  const blue = new Array(256).fill(0);
  const alphas = new Array(256).fill(0);
  const distance = new Array(40).fill(0);
  const runFrom = (p, d) => {
    if (p < d) return 0;
    let run = 0;
    while (run < MAX_RUN && p + run < count && argb[p + run] === argb[p + run - d]) run += 1;
    return run;
  };
  for (let p = 0; p < count;) {
    const left = runFrom(p, 1);
    const above = runFrom(p, width);
    const run = Math.max(left, above);
    if (run >= 3) {
      const code = above >= left ? 1 : 2;
      const [lp, lx, lv] = prefixOf(run);
      const [dp, dx, dv] = prefixOf(code);
      tokens.push(-1, lp, lx, lv, dp, dx, dv);
      green[256 + lp] += 1;
      distance[dp] += 1;
      p += run;
      continue;
    }
    const v = argb[p];
    tokens.push(v);
    green[(v >>> 8) & 0xff] += 1;
    red[(v >>> 16) & 0xff] += 1;
    blue[v & 0xff] += 1;
    alphas[v >>> 24] += 1;
    p += 1;
  }

  const bits = new Bits();
  bits.put(0x2f, 8);
  bits.put(width - 1, 14);
  bits.put(height - 1, 14);
  bits.put(alpha ? 1 : 0, 1);
  bits.put(0, 3);
  bits.put(0, 1); // no transform
  bits.put(0, 1); // no colour cache
  bits.put(0, 1); // one set of prefix codes for the whole picture
  const g = writeCode(bits, green);
  const r = writeCode(bits, red);
  const b = writeCode(bits, blue);
  const a = writeCode(bits, alphas);
  const d = writeCode(bits, distance);
  for (let i = 0; i < tokens.length;) {
    const v = tokens[i];
    if (v === -1) {
      const [lp, lx, lv, dp, dx, dv] = tokens.slice(i + 1, i + 7);
      bits.put(g.codes[256 + lp], g.lengths[256 + lp]);
      bits.put(lv, lx);
      bits.put(d.codes[dp], d.lengths[dp]);
      bits.put(dv, dx);
      i += 7;
      continue;
    }
    const gv = (v >>> 8) & 0xff;
    const rv = (v >>> 16) & 0xff;
    const bv = v & 0xff;
    const av = v >>> 24;
    bits.put(g.codes[gv], g.lengths[gv]);
    bits.put(r.codes[rv], r.lengths[rv]);
    bits.put(b.codes[bv], b.lengths[bv]);
    bits.put(a.codes[av], a.lengths[av]);
    i += 1;
  }
  const body = bits.bytes();
  const padded = body.length + (body.length & 1);
  const out = new Uint8Array(20 + padded);
  const view = new DataView(out.buffer);
  out.set([82, 73, 70, 70], 0);
  view.setUint32(4, 12 + padded, true);
  out.set([87, 69, 66, 80, 86, 80, 56, 76], 8);
  view.setUint32(16, body.length, true);
  out.set(body, 20);
  return out;
}
