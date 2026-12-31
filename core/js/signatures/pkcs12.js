/**
 * A .p12 (PKCS #12) file opened with its password: the private key, imported so it cannot be read back, and its certificates.
 * Locks read: PBES2 with AES or Triple DES, and the older Triple DES and RC2 of PKCS #12; the file's MAC is checked first.
 */

import { parseDer, content, octets, oid } from './asn1.js';
import { parseCertificate } from './crypto.js';
import { tripleDesDecrypt, rc2Decrypt } from './legacy-ciphers.js';

const subtle = globalThis.crypto?.subtle;
const MAX_FILE = 1024 * 1024;
const MAX_ITERATIONS = 10_000_000;

const ID = {
  data: '1.2.840.113549.1.7.1', encryptedData: '1.2.840.113549.1.7.6',
  keyBag: '1.2.840.113549.1.12.10.1.1', shroudedKeyBag: '1.2.840.113549.1.12.10.1.2', certBag: '1.2.840.113549.1.12.10.1.3',
  x509: '1.2.840.113549.1.9.22.1', localKeyId: '1.2.840.113549.1.9.21',
  pbes2: '1.2.840.113549.1.5.13', pbkdf2: '1.2.840.113549.1.5.12',
  rsa: '1.2.840.113549.1.1.1', ec: '1.2.840.10045.2.1',
};
const HASHES = { '1.3.14.3.2.26': ['SHA-1', 20], '2.16.840.1.101.3.4.2.1': ['SHA-256', 32], '2.16.840.1.101.3.4.2.2': ['SHA-384', 48], '2.16.840.1.101.3.4.2.3': ['SHA-512', 64] };
const PRFS = { '1.2.840.113549.2.7': 'SHA-1', '1.2.840.113549.2.9': 'SHA-256', '1.2.840.113549.2.10': 'SHA-384', '1.2.840.113549.2.11': 'SHA-512' };
const AES = { '2.16.840.1.101.3.4.1.2': 16, '2.16.840.1.101.3.4.1.22': 24, '2.16.840.1.101.3.4.1.42': 32 };
const DES3 = '1.2.840.113549.3.7';
// PKCS #12's own locks: key length, and how to decrypt.
const PKCS12_PBE = {
  '1.2.840.113549.1.12.1.3': [24, (data, key, iv) => tripleDesDecrypt(data, key, iv)],
  '1.2.840.113549.1.12.1.5': [16, (data, key, iv) => rc2Decrypt(data, key, iv, 128)],
  '1.2.840.113549.1.12.1.6': [5, (data, key, iv) => rc2Decrypt(data, key, iv, 40)],
};
const CURVES = { '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521' };

/** An error that says what went wrong in the person's terms. */
const refuse = (message) => Object.assign(new Error(message), { grt: true });
const WRONG = 'grt:wrong-password';

const number = (node) => { let v = 0; for (const b of content(node)) v = v * 256 + b; return v; };
const iterationsOf = (node) => {
  const n = node ? number(node) : 1;
  if (n < 1 || n > MAX_ITERATIONS) throw refuse('The key file asks for an unreasonable amount of work to open');
  return n;
};
const explicit = (node) => node.children?.[0];

/** The password as PKCS #12 hashes it: UTF-16 big-endian, ended by two zero bytes. */
function bmpPassword(password) {
  const out = new Uint8Array((password.length + 1) * 2);
  for (let i = 0; i < password.length; i += 1) { out[2 * i] = password.charCodeAt(i) >> 8; out[2 * i + 1] = password.charCodeAt(i) & 0xff; }
  return out;
}

/** PKCS #12's key derivation (RFC 7292, appendix B), for keys, IVs (id 2) and MAC keys (id 3). */
async function pkcs12Kdf(hash, u, password, salt, id, iterations, size) {
  const v = 64;
  const fill = (bytes) => { const n = v * Math.ceil(bytes.length / v); return Uint8Array.from({ length: n }, (_, i) => bytes[i % bytes.length]); };
  const s = salt.length ? fill(salt) : new Uint8Array(0);
  const p = password.length ? fill(password) : new Uint8Array(0);
  const input = new Uint8Array(s.length + p.length);
  input.set(s);
  input.set(p, s.length);
  const d = new Uint8Array(v).fill(id);
  const out = new Uint8Array(size);
  for (let made = 0, round = 0; made < size; round += 1) {
    let a = new Uint8Array(v + input.length);
    a.set(d);
    a.set(input, v);
    for (let r = 0; r < iterations; r += 1) a = new Uint8Array(await subtle.digest(hash, a));
    out.set(a.subarray(0, Math.min(u, size - made)), made);
    made += u;
    if (made >= size) break;
    const b = Uint8Array.from({ length: v }, (_, i) => a[i % u]);
    for (let j = 0; j < input.length; j += v) {
      let carry = 1;
      for (let k = v - 1; k >= 0; k -= 1) {
        const sum = input[j + k] + b[k] + carry;
        input[j + k] = sum & 0xff;
        carry = sum >> 8;
      }
    }
  }
  return out;
}

/** Decrypts what a lock's algorithm identifier says, with the password. */
async function unlock(algorithmNode, data, password) {
  const name = oid(algorithmNode.children[0]);
  const params = algorithmNode.children[1];
  if (name === ID.pbes2) {
    const [kdf, scheme] = params.children;
    if (oid(kdf.children[0]) !== ID.pbkdf2) throw refuse('The key file is locked with a key derivation GRT does not know');
    const kdfParams = kdf.children[1].children;
    const salt = content(kdfParams[0]);
    const iterations = iterationsOf(kdfParams[1]);
    const prfNode = kdfParams.find((n, i) => i >= 2 && n.tag === 0x10);
    const prf = prfNode ? PRFS[oid(prfNode.children[0])] : 'SHA-1';
    if (!prf) throw refuse('The key file is locked with a hash GRT does not know');
    const cipher = oid(scheme.children[0]);
    const iv = content(scheme.children[1]);
    const length = AES[cipher] ?? (cipher === DES3 ? 24 : null);
    if (!length) throw refuse('The key file is locked with a cipher GRT does not know');
    const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const key = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: prf }, base, length * 8));
    if (cipher === DES3) return tripleDesDecrypt(data, key, iv);
    try {
      const aes = await subtle.importKey('raw', key, 'AES-CBC', false, ['decrypt']);
      return new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv }, aes, data));
    } catch {
      throw new Error(WRONG);
    }
  }
  const pbe = PKCS12_PBE[name];
  if (!pbe) throw refuse('The key file is locked with a cipher GRT does not know');
  const salt = content(params.children[0]);
  const iterations = iterationsOf(params.children[1]);
  const bmp = bmpPassword(password);
  const key = await pkcs12Kdf('SHA-1', 20, bmp, salt, 1, iterations, pbe[0]);
  const iv = await pkcs12Kdf('SHA-1', 20, bmp, salt, 2, iterations, 8);
  return pbe[1](data, key, iv);
}

/** Checks the MAC over the file's contents, which tells a wrong password before anything is decrypted. */
async function checkMac(macData, signed, password) {
  const [digestInfo, saltNode, iterationsNode] = macData.children;
  const hashOid = oid(digestInfo.children[0].children[0]);
  const expected = octets(digestInfo.children[1]);
  const salt = content(saltNode);
  const iterations = iterationsOf(iterationsNode);
  if (hashOid === '1.2.840.113549.1.5.14') throw refuse('The key file is sealed with PBMAC1, which GRT does not read yet');
  const hash = HASHES[hashOid];
  if (!hash) throw refuse('The key file is sealed with a hash GRT does not know');
  const macKey = await pkcs12Kdf(hash[0], hash[1], bmpPassword(password), salt, 3, iterations, hash[1]);
  const key = await subtle.importKey('raw', macKey, { name: 'HMAC', hash: hash[0] }, false, ['verify']);
  if (!(await subtle.verify('HMAC', key, expected, signed))) throw new Error(WRONG);
}

/** The local key id of a bag, which ties a key to its certificate. */
function localKeyId(bag) {
  for (const attribute of bag.children[2]?.children ?? []) {
    if (oid(attribute.children[0]) === ID.localKeyId) return Array.from(octets(attribute.children[1].children[0])).join(',');
  }
  return null;
}

/** How WebCrypto should take a private key, from its PKCS #8 algorithm. */
function keyAlgorithm(pkcs8) {
  const info = parseDer(pkcs8);
  const alg = info.children[1];
  const name = oid(alg.children[0]);
  if (name === ID.rsa) return { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  if (name === ID.ec) {
    const curve = CURVES[oid(alg.children[1])];
    if (!curve) throw refuse('The key is on an elliptic curve GRT does not know');
    return { name: 'ECDSA', namedCurve: curve };
  }
  throw refuse('The key is of a kind GRT cannot sign with: RSA and elliptic curve keys are');
}

/**
 * Opens a .p12 file with its password.
 * @param {Uint8Array} bytes
 * @param {string} password
 * @returns {Promise<{key: CryptoKey, algorithm: Object, certificate: Uint8Array, chain: Uint8Array[], signer: string}>}
 */
export async function openP12(bytes, password) {
  if (bytes.length > MAX_FILE) throw refuse('That file is too large to be a key file');
  let pfx;
  try { pfx = parseDer(bytes); } catch { throw refuse('That is not a .p12 key file'); }
  const [, authSafe, macData] = pfx.children ?? [];
  if (!authSafe || oid(authSafe.children?.[0]) !== ID.data) throw refuse('That is not a .p12 key file GRT can read');
  const signed = octets(explicit(authSafe.children[1]));
  // What decryption gives is wiped once read, so no copy of the key outlives the call.
  const wipe = [];
  const keys = [];
  try {
    if (macData) await checkMac(macData, signed, password);
    const certs = [];
    for (const info of parseDer(signed).children) {
      const type = oid(info.children[0]);
      let safe;
      if (type === ID.data) safe = octets(explicit(info.children[1]));
      else if (type === ID.encryptedData) {
        const encrypted = explicit(info.children[1]).children[1];
        safe = await unlock(encrypted.children[1], octets(encrypted.children[2]), password);
        wipe.push(safe);
      } else continue;
      for (const bag of parseDer(safe).children) {
        const bagType = oid(bag.children[0]);
        const value = explicit(bag.children[1]);
        if (bagType === ID.keyBag) keys.push({ pkcs8: Uint8Array.from(value.bytes), id: localKeyId(bag) });
        else if (bagType === ID.shroudedKeyBag) keys.push({ pkcs8: await unlock(value.children[0], octets(value.children[1]), password), id: localKeyId(bag) });
        else if (bagType === ID.certBag && oid(value.children[0]) === ID.x509) certs.push({ der: Uint8Array.from(octets(explicit(value.children[1]))), id: localKeyId(bag) });
      }
    }
    if (!keys.length) throw refuse('The key file holds no private key');
    if (!certs.length) throw refuse('The key file holds no certificate');
    const chosen = keys[0];
    const parsed = certs.map((c) => ({ ...c, cert: parseCertificate(c.der) }));
    // The key's own certificate: the one with its id, else the one no other certificate in the file was issued by.
    const own = parsed.find((c) => chosen.id && c.id === chosen.id)
      ?? parsed.find((c) => !parsed.some((o) => o !== c && o.cert.issuer.text === c.cert.subject.text && o.cert.subject.text !== c.cert.subject.text))
      ?? parsed[0];
    const algorithm = keyAlgorithm(chosen.pkcs8);
    const key = await subtle.importKey('pkcs8', chosen.pkcs8, algorithm, false, ['sign']);
    return { key, algorithm, certificate: own.der, chain: parsed.filter((c) => c !== own).map((c) => c.der), signer: own.cert.subject.common || own.cert.subject.text };
  } catch (error) {
    if (String(error?.message) === WRONG) throw refuse('The password is wrong, or the file is damaged');
    if (error?.grt) throw error;
    throw refuse('That .p12 file could not be read');
  } finally {
    for (const bytes of wipe) bytes.fill(0);
    for (const k of keys) k.pkcs8.fill(0);
  }
}
