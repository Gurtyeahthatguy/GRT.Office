/** Large parts that cross from Rust still deflated are inflated to exactly the size Rust checked, or refused. */

import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { decodeBlock, inflatePacked } from '../src/js/core/package.js';

/** A block as Rust builds it, each entry plain or deflated with the size it inflates to. */
function block(entries) {
  const header = new TextEncoder().encode(JSON.stringify({
    entries: entries.map(({ name, data, inflated }) => ({ name, size: data.length, ...(inflated === undefined ? {} : { inflated }) })),
    damage: null,
    protection: null,
  }));
  const size = entries.reduce((sum, { data }) => sum + data.length, 0);
  const out = new Uint8Array(12 + header.length + size);
  out.set(new TextEncoder().encode('GRTPACK1'));
  new DataView(out.buffer).setUint32(8, header.length, true);
  out.set(header, 12);
  let at = 12 + header.length;
  for (const { data } of entries) { out.set(data, at); at += data.length; }
  return out;
}

const text = new TextEncoder().encode('<row r="1"><c r="A1"><v>1</v></c></row>'.repeat(20000));

describe('parts that cross still deflated', () => {
  it('are inflated in their place in the order', async () => {
    const packed = [];
    const pkg = decodeBlock(block([
      { name: 'a.xml', data: new TextEncoder().encode('<a/>') },
      { name: 'sheet.xml', data: deflateRawSync(text), inflated: text.length },
      { name: 'z.xml', data: new TextEncoder().encode('<z/>') },
    ]), packed);
    expect(packed.map((p) => p.name)).toEqual(['sheet.xml']);
    await inflatePacked(pkg, packed);
    expect([...pkg.entries.keys()]).toEqual(['a.xml', 'sheet.xml', 'z.xml']);
    expect(pkg.entries.get('sheet.xml')).toEqual(text);
    expect(pkg.text('a.xml')).toBe('<a/>');
  });

  it('are refused when they inflate to more or less than Rust found, or are damaged', async () => {
    for (const [data, inflated, message] of [
      [deflateRawSync(text), text.length - 1, /not the size/],
      [deflateRawSync(text), text.length + 1, /not the size/],
      [deflateRawSync(text).subarray(0, 100), text.length, /damaged|not the size/],
      [new Uint8Array([0xff, 0xff, 0xff, 0xff]), 10, /damaged/],
    ]) {
      const packed = [];
      const pkg = decodeBlock(block([{ name: 'sheet.xml', data, inflated }]), packed);
      await expect(inflatePacked(pkg, packed)).rejects.toThrow(message);
    }
  });

  it('are refused by a reader that does not inflate them', () => {
    expect(() => decodeBlock(block([{ name: 'sheet.xml', data: deflateRawSync(text), inflated: text.length }]))).toThrow(/shape/);
    expect(() => decodeBlock(block([{ name: 'sheet.xml', data: deflateRawSync(text), inflated: -1 }]), [])).toThrow(/shape/);
  });
});
