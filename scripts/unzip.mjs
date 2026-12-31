/** The files of a zip, read through its central directory: for tests, which have no other zip reader in Node. */

import { inflateRawSync } from 'node:zlib';

export function unzip(bytes) {
  const b = Buffer.from(bytes);
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const files = new Map();
  let at = b.readUInt32LE(end + 16);
  for (let n = b.readUInt16LE(end + 10); n > 0; n -= 1) {
    const method = b.readUInt16LE(at + 10);
    const size = b.readUInt32LE(at + 20);
    const nameLength = b.readUInt16LE(at + 28);
    const name = b.toString('utf8', at + 46, at + 46 + nameLength);
    const local = b.readUInt32LE(at + 42);
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(start, start + size);
    files.set(name, new Uint8Array(method === 8 ? inflateRawSync(raw) : raw));
    at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return files;
}

/** The text parts of a zip by name, as a program's read_grt hands them over. */
export function textParts(bytes) {
  return Object.fromEntries([...unzip(bytes)].map(([name, data]) => [name, new TextDecoder().decode(data)]));
}
