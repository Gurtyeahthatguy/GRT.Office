// @vitest-environment jsdom
// Parquet files built here byte by byte, read back as their writers meant; the codecs checked against the reference tools.

import { describe, it, expect } from 'vitest';
import { readParquet } from '../src/js/core/formats/parquet.js';
import { snappy, lz4Block, hadoopLz4, gunzipAll } from '../src/js/core/formats/codecs.js';
import { zstd } from '../src/js/core/formats/zstd.js';

// Thrift's compact protocol, enough to write a footer.

const TYPES = { i32: 5, i64: 6, bin: 8, struct: 12 };

function varint(n) {
  let v = BigInt(n);
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return out;
}

const zigzag = (n) => varint((BigInt(n) << 1n) ^ (BigInt(n) >> 63n));
const bytesOf = (v) => (typeof v === 'string' ? [...new TextEncoder().encode(v)] : [...v]);

function encode(type, value) {
  if (type === 'i32' || type === 'i64') return zigzag(value);
  if (type === 'bin') {
    const b = bytesOf(value);
    return [...varint(b.length), ...b];
  }
  if (type === 'struct') return struct(value);
  const item = type.slice(5);
  const head = value.length < 15 ? [(value.length << 4) | TYPES[item]] : [0xf0 | TYPES[item], ...varint(value.length)];
  return [...head, ...value.flatMap((v) => encode(item, v))];
}

function struct(fields) {
  const out = [];
  let last = 0;
  for (const [id, type, value] of fields) {
    if (value === undefined) continue;
    const code = type === 'bool' ? (value ? 1 : 2) : type.startsWith('list:') ? 9 : TYPES[type];
    const delta = id - last;
    if (delta > 0 && delta <= 15) out.push((delta << 4) | code);
    else out.push(code, ...zigzag(id));
    last = id;
    if (type !== 'bool') out.push(...encode(type, value));
  }
  out.push(0);
  return out;
}

// Values and levels as Parquet lays them.

const u32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const int32s = (values) => values.flatMap(u32);
const int64s = (values) => values.flatMap((v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(v), true); return [...b]; });
const floats = (values) => values.flatMap((v) => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return [...b]; });
const doubles = (values) => values.flatMap((v) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); return [...b]; });
const strings = (values) => values.flatMap((v) => { const b = bytesOf(v); return [...u32(b.length), ...b]; });
const booleans = (values) => {
  const out = new Array(Math.ceil(values.length / 8)).fill(0);
  values.forEach((v, i) => { if (v) out[i >> 3] |= 1 << (i & 7); });
  return out;
};

/** Values bit-packed in groups of eight, lowest bit first, with the hybrid's header. */
function packed(values, width) {
  const groups = Math.ceil(values.length / 8);
  const out = new Array(groups * width).fill(0);
  values.forEach((v, i) => { for (let b = 0; b < width; b += 1) if ((v >> b) & 1) out[(i * width + b) >> 3] |= 1 << ((i * width + b) & 7); });
  return [...varint((groups << 1) | 1), ...out];
}

const run = (value, count, width) => [...varint(count * 2), ...Array.from({ length: (width + 7) >> 3 }, (_, i) => (value >> (8 * i)) & 255)];
const levels = (values, width) => { const body = packed(values, width); return [...u32(body.length), ...body]; };

/** DELTA_BINARY_PACKED for up to 129 values: one block of 128 in four miniblocks of 32. */
function delta(values) {
  const v = values.map(BigInt);
  const out = [...varint(128), ...varint(4), ...varint(v.length), ...zigzag(v[0] ?? 0n)];
  if (v.length < 2) return out;
  const deltas = v.slice(1).map((x, i) => x - v[i]);
  const min = deltas.reduce((a, b) => (b < a ? b : a));
  const widths = [0, 1, 2, 3].map((m) => {
    const part = deltas.slice(m * 32, m * 32 + 32).map((d) => d - min);
    return part.length ? Math.max(0, ...part.map((d) => d.toString(2).length * (d > 0n ? 1 : 0))) : 0;
  });
  out.push(...zigzag(min), ...widths);
  for (let m = 0; m < 4 && m * 32 < deltas.length; m += 1) {
    const width = widths[m];
    const bits = new Array(4 * width).fill(0);
    deltas.slice(m * 32, m * 32 + 32).forEach((d, i) => {
      const x = d - min;
      for (let b = 0; b < width; b += 1) if ((x >> BigInt(b)) & 1n) bits[(i * width + b) >> 3] |= 1 << ((i * width + b) & 7);
    });
    out.push(...bits);
  }
  return out;
}

/** Page headers: a version 1 data page, a dictionary page, a version 2 data page. */
function dataPage(body, { count, encoding = 0, packedBody = body, crc }) {
  return [...struct([[1, 'i32', 0], [2, 'i32', body.length], [3, 'i32', packedBody.length], [4, 'i32', crc],
    [5, 'struct', [[1, 'i32', count], [2, 'i32', encoding], [3, 'i32', 3], [4, 'i32', 3]]]]), ...packedBody];
}
function dictionaryPage(body, count, packedBody = body) {
  return [...struct([[1, 'i32', 2], [2, 'i32', body.length], [3, 'i32', packedBody.length], [7, 'struct', [[1, 'i32', count], [2, 'i32', 0]]]]), ...packedBody];
}
function pageV2({ reps = [], defs = [], values, packedValues = values, count, nulls, rows, encoding = 0 }) {
  const size = reps.length + defs.length;
  return [...struct([[1, 'i32', 3], [2, 'i32', size + values.length], [3, 'i32', size + packedValues.length],
    [8, 'struct', [[1, 'i32', count], [2, 'i32', nulls], [3, 'i32', rows], [4, 'i32', encoding], [5, 'i32', defs.length], [6, 'i32', reps.length], [7, 'bool', packedValues !== values]]]]),
  ...reps, ...defs, ...packedValues];
}

/** A whole file: each row group's column chunks are lists of pages, a dictionary page first when there is one. */
function parquet(schema, groups) {
  const out = [...bytesOf('PAR1')];
  const rowGroups = groups.map((group) => {
    const chunks = group.columns.map((column) => {
      const start = out.length;
      for (const page of column.pages) out.push(...page);
      const data = column.dictionary ? start + column.pages[0].length : start;
      return [[2, 'i64', start], [3, 'struct', [[1, 'i32', column.type], [2, 'list:i32', [0]], [3, 'list:bin', column.path], [4, 'i32', column.codec ?? 0],
        [5, 'i64', column.values], [6, 'i64', out.length - start], [7, 'i64', out.length - start], [9, 'i64', data], [11, 'i64', column.dictionary ? start : undefined]]]];
    });
    return [[1, 'list:struct', chunks], [2, 'i64', 0], [3, 'i64', group.rows]];
  });
  const rows = groups.reduce((n, g) => n + g.rows, 0);
  const footer = struct([[1, 'i32', 1], [2, 'list:struct', schema], [3, 'i64', rows], [4, 'list:struct', rowGroups]]);
  return new Uint8Array([...out, ...footer, ...u32(footer.length), ...bytesOf('PAR1')]);
}

const root = (children) => [[4, 'bin', 'schema'], [5, 'i32', children]];
const leaf = (name, type, repetition, extra = []) => [[1, 'i32', type], [3, 'i32', repetition], [4, 'bin', name], ...extra];
const REQUIRED = 0;
const OPTIONAL = 1;
const REPEATED = 2;

async function gzip(bytes) {
  const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(bytes)); c.close(); } }).pipeThrough(new CompressionStream('gzip'));
  return [...new Uint8Array(await new Response(stream).arrayBuffer())];
}

/** Snappy with literals only, as a writer may leave short data. */
function snappyLiterals(bytes) {
  const out = varint(bytes.length);
  for (let at = 0; at < bytes.length; at += 60) {
    const part = bytes.slice(at, at + 60);
    out.push((part.length - 1) << 2, ...part);
  }
  return out;
}

const sheetOf = (document) => document.sheets[0];
const value = (document, row, col) => sheetOf(document).cells[`${row},${col}`]?.v;
const styleAt = (document, row, col) => sheetOf(document).cells[`${row},${col}`]?.s;

// The Zstandard frames below are what `zstd -19` writes for the texts the tests rebuild.
const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];
const ZSTD_TEXT = Array.from({ length: 300 }, (_, i) => `row ${i}: ${WORDS[i % 5]} ${(i * 7919) % 1000} ${WORDS[(i * 3) % 5]}\n`).join('');
const ZSTD_TEXT_FRAME = 'KLUv/WQzHAUdAKpCFAgZkCkZDoDB3lAxfoHH3UVBpEwpSZkk9l0fnI4AdQBxAMOLfOMav64t98hFfrmemWxISerptHTjpdfUVmW2qc05lZGZdapzjz9DwhIRT4ZCkRihkVdqyjliEV8sZRxZJAk9m45efPSZNjUuttp2DjWwQoPIfFa3Wt9DYQ4gSCiwIAHC8H4oCEKAgYSGAwMGDgYMBTJIQBAw1Go4YIAQYCgMQAwHBBIkHAyFGBogUBCzb1bORGYzNbN3Zs/mQpIoGZXMspmQEiIjkX1kLcUk+zl1s6fSrWF44cbVOCJn2czYLbyRO/vD7EMyYnG1RcX2DcUyJhLbxGpib6yOyWOjWFSMqlyzIiukSMpT06JrrzqdqEVCG9XopArJEEvhk+9/6Kyf7j1SHEnSSHMj44zRkTram480Ro1V24NdUBicBEuCn2AbFAf3YFCQqFw1Na4WrBHLUjM1tjbXyvRTiSZFG40+KmkiNA4teurtb/6RvqhT3d/sE34Tl/jjtZ7Y2133yWt543ENlthZupmObbjkzu9KndRsKi9TTRVZjBVpZdZIkVNci1W6qScKEVfEKjp1RCGRQow5zd1zfPJn0InuOueUfXPRF7NjSs3ZZf9myZzy2FhppVmOlJxGSy3tsi+FZjVVww+7oXAmUzL8DN3hWHgJEhIJXcIRToJCovAi7FDKmSyTP1ligleoIkjhpx6FDsJWSaS2BhJAIBAIHKaAaA725lkJqCq67FoXLElQCnrF1yPWMNTCRGCBT7Q5MaIOUEbFI6Us3HA/2ooUqQwuIfzGG5J/8ZZgYvSII9oFxQrA2oNCfupH8uEWFQzsqGhC0XNx4kFIGvIdN1GiwMaWEgILt0OjhC4Hloa+4hHhxdXnBxpBAVY3q9iBg/CBC6IjmgzUAlYhvQT9JlLo5RcWgRYtBM1/xgCJCVQC+YUngi+nHD4y4aHH+A3AX2zWYaVjeeIBhfkBTvhve6biSj9hfqrrZZbwj6YEzH4H34L714x//D52vtL2g9e7dX4qPAiNIMCaooQOhYfTJIfEI7y9BsH3YbJO8ymIQ6ZZNPyK6AEiOpUpkVmE2ZXEJHicShuoUeJaPWAqsaYGpdiD4Jm7x7pKOBEeWROchOR8dJVqoqBgpLIROjRLo3HFCUrm7uFie/bBuj4J+ojmusidLx6w5BTCD/D74nbYnvb6KbcxQJacuHC3BYMRmwL824VTrDFnyjRJHnmt5JhCBjSaCIc3Z/fL';
const ZSTD_ITEMS = Array.from({ length: 120 }, (_, i) => `item ${i % 7} ${'x'.repeat(i % 5)}`);
const ZSTD_ITEMS_FRAME = 'KLUv/WAYBSUDAJLDCxGwuQGgkCyJg+zuPisVSlPBBl9NPPNq4plXE8+8mnjm1Wc5kr9uvEyUC5l0AAAhJqgQ6AptB7DTFsYxEEFkrLVW9///M04oF9MysDWgdSBrQOtA1tkEuVfEAwU0+d720FI=';
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

describe('Parquet', () => {
  it('reads the types of a flat file in two row groups, a record on each row under the field names', async () => {
    const schema = [
      root(9),
      leaf('id', 1, REQUIRED),
      leaf('name', 6, OPTIONAL, [[6, 'i32', 0]]),
      leaf('price', 1, REQUIRED, [[6, 'i32', 5], [7, 'i32', 2], [8, 'i32', 9]]),
      leaf('day', 1, REQUIRED, [[6, 'i32', 6]]),
      leaf('at', 2, REQUIRED, [[6, 'i32', 9]]),
      leaf('ok', 0, REQUIRED),
      leaf('ratio', 4, REQUIRED),
      leaf('count', 1, REQUIRED, [[6, 'i32', 13]]),
      leaf('raw', 6, REQUIRED),
    ];
    const at = Date.UTC(2024, 0, 1, 12, 30);
    const group = (ids, names, prices, days, stamps, oks, ratios, counts, raws) => ({
      rows: ids.length,
      columns: [
        { path: ['id'], type: 1, values: ids.length, pages: [dataPage(int32s(ids), { count: ids.length })] },
        { path: ['name'], type: 6, values: names.length, pages: [dataPage([...levels(names.map((n) => (n === null ? 0 : 1)), 1), ...strings(names.filter((n) => n !== null))], { count: names.length })] },
        { path: ['price'], type: 1, values: prices.length, pages: [dataPage(int32s(prices), { count: prices.length })] },
        { path: ['day'], type: 1, values: days.length, pages: [dataPage(int32s(days), { count: days.length })] },
        { path: ['at'], type: 2, values: stamps.length, pages: [dataPage(int64s(stamps), { count: stamps.length })] },
        { path: ['ok'], type: 0, values: oks.length, pages: [dataPage(booleans(oks), { count: oks.length })] },
        { path: ['ratio'], type: 4, values: ratios.length, pages: [dataPage(floats(ratios), { count: ratios.length })] },
        { path: ['count'], type: 1, values: counts.length, pages: [dataPage(int32s(counts), { count: counts.length })] },
        { path: ['raw'], type: 6, values: raws.length, pages: [dataPage(strings(raws), { count: raws.length })] },
      ],
    });
    const file = parquet(schema, [
      group([1, 2], ['Ada', null], [1999, -5], [19723, 0], [at, 0], [true, false], [1.1, NaN], [-1, 7], ['plain', [0, 1, 2]]),
      group([3], ['Émile'], [0], [-1], [at + 86_400_000], [true], [0.1], [0], ['']),
    ]);
    const { document, losses } = await readParquet(file, { name: 'Prices' });
    const sheet = sheetOf(document);
    expect(sheet.name).toBe('Prices');
    expect(sheet.frozen).toEqual({ rows: 1, cols: 0 });
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((c) => value(document, 0, c))).toEqual(['id', 'name', 'price', 'day', 'at', 'ok', 'ratio', 'count', 'raw']);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((c) => value(document, 1, c))).toEqual([1, 'Ada', 19.99, 45292, expect.closeTo(45292 + 12.5 / 24, 9), true, 1.1, 4294967295, 'plain']);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((c) => value(document, 2, c))).toEqual([2, undefined, -0.05, 25569, 25569, false, '#NUM!', 7, '0x000102']);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((c) => value(document, 3, c))).toEqual([3, 'Émile', 0, 25568, expect.closeTo(45293 + 12.5 / 24, 9), true, 0.1, 0, undefined]);
    expect(styleAt(document, 1, 3)).toBe('data-date');
    expect(styleAt(document, 1, 4)).toBe('data-datetime');
    expect(document.styles['data-date']).toEqual({ format: 'yyyy-mm-dd' });
    expect(losses.lines()).toEqual([]);
  });

  it('reads dictionaries with runs and packed indices, gzip pages, version 2 pages and the delta and split encodings', async () => {
    const words = ['red', 'green', 'blue'];
    const indices = [0, 0, 0, 0, 1, 2, 1, 0];
    const dictionaryBody = strings(words);
    const indexBody = [2, ...run(0, 4, 2), ...packed(indices.slice(4), 2)];
    const gzipped = await gzip(indexBody);
    const numbers = [10, 7, 7, -3, 2 ** 40, 5];
    const texts = ['apple', 'apples', 'applesauce', 'banana'];
    const prefixes = [0, 5, 6, 0];
    const suffixes = texts.map((t, i) => t.slice(prefixes[i]));
    const lengths = [...delta(suffixes.map((s) => s.length)), ...suffixes.flatMap(bytesOf)];
    const splits = [1.5, -2.25, 1e300];
    const raw = doubles(splits);
    const split = [];
    for (let b = 0; b < 8; b += 1) for (let i = 0; i < splits.length; i += 1) split.push(raw[i * 8 + b]);
    const v2defs = packed([1, 0, 1, 1], 1);
    // Each encoding in a file of its own, one column of as many rows as it has values.
    const one = async (field, column) => (await readParquet(parquet([root(1), field], [{ rows: column.values, columns: [{ path: [field[2][2]], ...column }] }]))).document;
    const colour = await one(leaf('colour', 6, REQUIRED, [[6, 'i32', 0]]), { type: 6, values: 8, codec: 2, dictionary: true,
      pages: [dictionaryPage(dictionaryBody, 3, await gzip(dictionaryBody)), dataPage(indexBody, { count: 8, encoding: 8, packedBody: gzipped })] });
    const n = await one(leaf('n', 2, REQUIRED), { type: 2, values: 6, pages: [dataPage(delta(numbers), { count: 6, encoding: 5 })] });
    const word = await one(leaf('word', 6, REQUIRED, [[6, 'i32', 0]]), { type: 6, values: 4, pages: [dataPage([...delta(prefixes), ...lengths], { count: 4, encoding: 7 })] });
    const x = await one(leaf('x', 5, REQUIRED), { type: 5, values: 3, pages: [dataPage(split, { count: 3, encoding: 9 })] });
    const maybe = await one(leaf('maybe', 1, OPTIONAL), { type: 1, values: 4, codec: 2,
      pages: [pageV2({ defs: v2defs, values: int32s([4, 5, 6]), packedValues: await gzip(int32s([4, 5, 6])), count: 4, nulls: 1, rows: 4 })] });
    const column = (document, rows) => Array.from({ length: rows }, (_, r) => value(document, r + 1, 0));
    expect(column(colour, 8)).toEqual(['red', 'red', 'red', 'red', 'green', 'blue', 'green', 'red']);
    expect(column(n, 6)).toEqual(numbers);
    expect(column(word, 4)).toEqual(texts);
    expect(column(x, 3)).toEqual(splits);
    expect(column(maybe, 4)).toEqual([4, undefined, 5, 6]);
  });

  it('keeps lists and structs as their text and their fields, telling null lists from empty ones', async () => {
    // Rows: ["a", "b"], null, [], [null, "c"]; then the struct s {a, b}: {1, "x"}, null, {null, "y"}, {2, null}.
    const file = parquet(
      [root(2),
        [[3, 'i32', OPTIONAL], [4, 'bin', 'tags'], [5, 'i32', 1], [6, 'i32', 3]],
        [[3, 'i32', REPEATED], [4, 'bin', 'list'], [5, 'i32', 1]],
        leaf('element', 6, OPTIONAL, [[6, 'i32', 0]]),
        [[3, 'i32', OPTIONAL], [4, 'bin', 's'], [5, 'i32', 2]],
        leaf('a', 1, OPTIONAL),
        leaf('b', 6, OPTIONAL, [[6, 'i32', 0]])],
      [{
        rows: 4,
        columns: [
          { path: ['tags', 'list', 'element'], type: 6, values: 6, pages: [dataPage([...levels([0, 1, 0, 0, 0, 1], 1), ...levels([3, 3, 0, 1, 2, 3], 2), ...strings(['a', 'b', 'c'])], { count: 6 })] },
          { path: ['s', 'a'], type: 1, values: 4, pages: [dataPage([...levels([2, 0, 1, 2], 2), ...int32s([1, 2])], { count: 4 })] },
          { path: ['s', 'b'], type: 6, values: 4, pages: [dataPage([...levels([2, 0, 2, 1], 2), ...strings(['x', 'y'])], { count: 4 })] },
        ],
      }],
    );
    const { document, losses } = await readParquet(file);
    expect([0, 1, 2].map((c) => value(document, 0, c))).toEqual(['tags', 's.a', 's.b']);
    expect([1, 2, 3, 4].map((r) => value(document, r, 0))).toEqual(['["a", "b"]', undefined, '[]', '[null, "c"]']);
    expect([1, 2, 3, 4].map((r) => value(document, r, 1))).toEqual([1, undefined, undefined, 2]);
    expect([1, 2, 3, 4].map((r) => value(document, r, 2))).toEqual(['x', undefined, 'y', undefined]);
    expect(losses.lines()).toEqual(['Lists and maps, kept as their text']);
  });

  it('unpacks Snappy, LZ4 and Zstandard pages, and notes a page whose checksum is wrong', async () => {
    const ids = [5, 6, 7, 8];
    const body = int32s(ids);
    // Sixteen literals: fifteen in the token, one more in the byte after.
    const lz4 = [0xf0, 1, ...body];
    const chunk = (codec, packedBody, crc) => ({ rows: 4, columns: [{ path: ['id'], type: 1, values: 4, codec, pages: [dataPage(body, { count: 4, packedBody, crc })] }] });
    const file = parquet([root(1), leaf('id', 1, REQUIRED)], [
      chunk(1, snappyLiterals(body)),
      chunk(7, lz4),
      chunk(5, [...[0, 0, 0, 16], ...[0, 0, 0, lz4.length], ...lz4]),
      chunk(0, body, 12345),
    ]);
    const { document, losses } = await readParquet(file);
    expect(Array.from({ length: 16 }, (_, r) => value(document, r + 1, 0))).toEqual([...ids, ...ids, ...ids, ...ids]);
    expect(losses.lines()).toEqual(['Pages whose checksum does not match, read as they are']);
    const items = ZSTD_ITEMS;
    const page = strings(items);
    const zfile = parquet([root(1), leaf('item', 6, REQUIRED, [[6, 'i32', 0]])], [{
      rows: items.length,
      columns: [{ path: ['item'], type: 6, values: items.length, codec: 6, pages: [dataPage(page, { count: items.length, packedBody: [...fromBase64(ZSTD_ITEMS_FRAME)] })] }],
    }]);
    const read = (await readParquet(zfile)).document;
    expect(Array.from({ length: items.length }, (_, r) => value(read, r + 1, 0))).toEqual(items);
  });

  it('refuses what is not Parquet, encrypted files, and files that claim more than GRT opens', async () => {
    await expect(readParquet(new TextEncoder().encode('id,name\n1,Ada\n'))).rejects.toThrow('This is not a Parquet file');
    await expect(readParquet(new Uint8Array([...bytesOf('PAR1'), 0, 0, 0, 0, ...bytesOf('PARE')]))).rejects.toThrow('encrypted');
    const huge = parquet([root(1), leaf('id', 1, OPTIONAL)], [{ rows: 1, columns: [{ path: ['id'], type: 1, values: 1, pages: [dataPage(run(1, 1 << 30, 1), { count: 1 << 30 })] }] }]);
    await expect(readParquet(huge)).rejects.toThrow('more values than GRT opens');
    const bomb = parquet([root(1), leaf('id', 1, REQUIRED)], [{ rows: 1, columns: [{ path: ['id'], type: 1, values: 1, codec: 1,
      pages: [[...struct([[1, 'i32', 0], [2, 'i32', 300 * 1024 * 1024], [3, 'i32', 4], [5, 'struct', [[1, 'i32', 1], [2, 'i32', 0], [3, 'i32', 3], [4, 'i32', 3]]]]), 1, 2, 3, 4]] }] }]);
    await expect(readParquet(bomb)).rejects.toThrow('unpacks to more than GRT opens');
    // A footer of lists nested two hundred deep stops at the metadata, not at the stack.
    const nested = [0x19, ...new Array(200).fill(0x19), 0];
    const deep = new Uint8Array([...bytesOf('PAR1'), ...nested, ...u32(nested.length), ...bytesOf('PAR1')]);
    await expect(readParquet(deep)).rejects.toThrow('metadata is damaged');
  });
});

describe('Codecs', () => {
  it('unpacks Zstandard frames as the reference tool writes them, and refuses damaged ones', () => {
    const frame = fromBase64(ZSTD_TEXT_FRAME);
    expect(new TextDecoder().decode(zstd(frame))).toBe(ZSTD_TEXT);
    expect(() => zstd(frame, null, 1000)).toThrow('more than GRT opens');
    const damaged = frame.slice();
    damaged[frame.length >> 1] ^= 0x5a;
    expect(() => zstd(damaged.subarray(0, frame.length - 40))).toThrow();
  });

  it('unpacks Snappy and LZ4 copies of earlier bytes, and gzip members one after another', async () => {
    const text = 'abcabcabcabcxyz12';
    // Snappy: the length, "abc", a copy of nine bytes from three back, "xyz12".
    const snappyBytes = [17, 0x08, 97, 98, 99, 0x15, 3, 0x10, ...bytesOf('xyz12')];
    expect(new TextDecoder().decode(snappy(new Uint8Array(snappyBytes)))).toBe(text);
    // LZ4: "abc" then a match of nine from three back, then the last five literals.
    const lz4 = [0x35, 97, 98, 99, 3, 0, 0x50, ...bytesOf('xyz12')];
    expect(new TextDecoder().decode(lz4Block(new Uint8Array(lz4), 17))).toBe(text);
    expect(new TextDecoder().decode(hadoopLz4(new Uint8Array([0, 0, 0, 17, 0, 0, 0, lz4.length, ...lz4]), 17))).toBe(text);
    expect(() => snappy(new Uint8Array([17, 0x15, 3]))).toThrow('damaged');
    expect(() => snappy(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x08]), 1000)).toThrow('more than GRT opens');
    const twice = new Uint8Array([...(await gzip(bytesOf('first '))), ...(await gzip(bytesOf('second')))]);
    expect(new TextDecoder().decode(await gunzipAll(twice))).toBe('first second');
  });
});
