/** DER written: the few kinds of value a signature needs. */

/** Byte arrays joined. */
export function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function lengthBytes(n) {
  if (n < 0x80) return [n];
  const bytes = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

/** A value of a tag around its content. */
export const tlv = (tag, body) => join([Uint8Array.of(tag, ...lengthBytes(body.length)), body]);

export const seq = (...items) => tlv(0x30, join(items));

const compare = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};

/** A SET OF, its members in the order DER asks: by their encodings. */
export const set = (...items) => tlv(0x31, join([...items].sort(compare)));

/** A context tag, [n], around content: constructed for EXPLICIT and IMPLICIT constructed values. */
export const ctx = (n, body, constructed = true) => tlv((constructed ? 0xa0 : 0x80) | n, body);

export const octetString = (bytes) => tlv(0x04, bytes);
export const nul = () => Uint8Array.of(0x05, 0x00);
export const utf8String = (text) => tlv(0x0c, new TextEncoder().encode(text));

/** An unsigned integer from its big-endian bytes, or from a small number. */
export function integer(value) {
  let bytes = typeof value === 'number' ? (() => { const b = []; let v = value; do { b.unshift(v & 0xff); v = Math.floor(v / 256); } while (v > 0); return Uint8Array.from(b); })() : Uint8Array.from(value);
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0 && !(bytes[start + 1] & 0x80)) start += 1;
  bytes = bytes.subarray(start);
  return tlv(0x02, bytes[0] & 0x80 ? join([Uint8Array.of(0), bytes]) : bytes);
}

/** An object identifier from its dotted text. */
export function objectId(dotted) {
  const parts = dotted.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (const part of parts.slice(2)) {
    const chunk = [];
    let v = part;
    do { chunk.unshift(v & 0x7f); v = Math.floor(v / 128); } while (v > 0);
    for (let i = 0; i < chunk.length - 1; i += 1) chunk[i] |= 0x80;
    out.push(...chunk);
  }
  return tlv(0x06, Uint8Array.from(out));
}

/** An AlgorithmIdentifier, with parameters when given. */
export const algorithm = (dotted, params = null) => (params ? seq(objectId(dotted), params) : seq(objectId(dotted)));
